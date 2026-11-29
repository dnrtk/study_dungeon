// tools/rejudge — re-judge saved answers after the judge logic or thresholds changed (3.4).
//
// Usage:
//   node tools/rejudge/src/main.ts [--db data/kanji-dungeon.sqlite] [--apply] [--export-labeled DIR]
//
//   (default)          report how many answers would change
//   --apply            write the new results; the server then replays the memory schedule of
//                      every affected skill (recalc_queue). Parent overrides always win.
//   --export-labeled   write answers that a parent overrode as labeled fixtures for the judge tests
//                      (default DIR: web/packages/judge/test/fixtures/labeled)
//
// Stop the server or run while it is idle; SQLite handles the locking.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, defaultConfig, JUDGE_VERSION, type InputStroke, type KanjiTemplate, type Strictness } from '../../../web/packages/judge/src/index.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const opt = (n: string, d?: string) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d;
};
const dbPath = resolve(opt('--db', join(ROOT, 'data/kanji-dungeon.sqlite'))!);
const apply = args.includes('--apply');
const exportDir = args.includes('--export-labeled') ? resolve(opt('--export-labeled', join(ROOT, 'web/packages/judge/test/fixtures/labeled'))!) : null;

if (!existsSync(dbPath)) {
  console.error(`database not found: ${dbPath}`);
  process.exit(1);
}
const db = new DatabaseSync(dbPath);
db.exec('PRAGMA busy_timeout = 10000');

const tplCache = new Map<string, KanjiTemplate>();
function template(ch: string): KanjiTemplate {
  let t = tplCache.get(ch);
  if (!t) {
    const code = ch.codePointAt(0)!.toString(16).padStart(5, '0');
    t = JSON.parse(readFileSync(join(ROOT, 'content/kanjivg', `${code}.json`), 'utf8')) as KanjiTemplate;
    tplCache.set(ch, t);
  }
  return t;
}

const strictnessOf = new Map<number, Strictness>();
for (const r of db.prepare('SELECT child_id, data FROM child_settings').all() as { child_id: number; data: string }[]) {
  try {
    strictnessOf.set(Number(r.child_id), (JSON.parse(r.data).strictness ?? 'easy') as Strictness);
  } catch {
    /* default */
  }
}

interface BoxDetail {
  skillId: string;
  strokes: InputStroke[];
}
const attempts = db.prepare("SELECT id, child_id, detail, item_type, dont_know FROM attempts WHERE item_type IN ('kanji.write','kanji.learn') ORDER BY id").all() as {
  id: number;
  child_id: number;
  detail: string;
  item_type: string;
  dont_know: number;
}[];
const boxRows = db.prepare('SELECT pos, skill_id, correct, override FROM attempt_skills WHERE attempt_id = ? ORDER BY pos');
const updBox = db.prepare('UPDATE attempt_skills SET correct = ?, score = ?, stars = ?, issues = ? WHERE attempt_id = ? AND pos = ?');
const updAttempt = db.prepare('UPDATE attempts SET correct = ?, score = ?, stars = ?, judge_version = ? WHERE id = ?');
const enqueue = db.prepare('INSERT OR IGNORE INTO recalc_queue (child_id, skill_id) VALUES (?, ?)');

let total = 0;
let changed = 0;
let labeled = 0;
let agree = 0;
const affected = new Set<string>();
if (apply) db.exec('BEGIN');
try {
  for (const a of attempts) {
    let detail: { boxSize?: number; boxes?: BoxDetail[] };
    try {
      detail = JSON.parse(a.detail);
    } catch {
      continue;
    }
    if (!detail.boxes?.length) continue;
    const rows = boxRows.all(a.id) as { pos: number; skill_id: string; correct: number; override: number }[];
    const strictness = strictnessOf.get(Number(a.child_id)) ?? 'easy';
    let allOk = true;
    let minScore = 100;
    let minStars = 3;
    let anyChange = false;
    for (const row of rows) {
      const box = detail.boxes[row.pos];
      if (!box) continue;
      total++;
      const ch = row.skill_id.replace(/^kanji:/, '');
      const r = judge({ strokes: box.strokes, boxSize: detail.boxSize || 300, template: template(ch), config: defaultConfig, strictness });
      const ok = r.correct && !a.dont_know;
      if (Number(row.correct) !== (ok ? 1 : 0)) {
        changed++;
        anyChange = true;
        affected.add(`${a.child_id}|${row.skill_id}`);
      }
      if (Number(row.override) >= 0) {
        labeled++;
        if ((ok ? 1 : 0) === Number(row.override)) agree++;
        if (exportDir) {
          mkdirSync(exportDir, { recursive: true });
          writeFileSync(join(exportDir, `attempt-${a.id}-${row.pos}.json`), JSON.stringify({ char: ch, boxSize: detail.boxSize || 300, strictness, label: Number(row.override) === 1, strokes: box.strokes }));
        }
      }
      allOk &&= ok;
      minScore = Math.min(minScore, r.score);
      minStars = Math.min(minStars, r.stars);
      if (apply) updBox.run(ok ? 1 : 0, r.score, r.stars, JSON.stringify(r.issues.map((i) => i.code)), a.id, row.pos);
    }
    if (apply && rows.length) {
      updAttempt.run(allOk ? 1 : 0, allOk ? minScore : 0, allOk ? minStars : 1, JUDGE_VERSION, a.id);
      if (anyChange) for (const row of rows) enqueue.run(a.child_id, row.skill_id);
    }
  }
  if (apply) db.exec('COMMIT');
} catch (e) {
  if (apply) db.exec('ROLLBACK');
  throw e;
}

console.log(`judge ${JUDGE_VERSION}: ${total} boxes, ${changed} would change (${affected.size} skills)`);
if (labeled) console.log(`parent-labeled answers: ${labeled}, agreement with the new judge: ${((100 * agree) / labeled).toFixed(1)}%`);
if (apply) console.log('applied; the server replays the schedules of the affected skills within a minute.');
if (exportDir) console.log(`exported labeled fixtures to ${exportDir}`);
