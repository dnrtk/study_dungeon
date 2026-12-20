// tools/pack-build — 四字熟語パックの生成（初回生成用）
// content/yoji/yoji.txt から content/packs/yoji-g{3..6}/pack.yaml を作る。
// 熟語1つ = 1スキル（yoji:<熟語>）。学年は「熟語として習う学年」で、漢字を習う学年ではない。
// 問題の種類: yoji.learn / yoji.write（意味→書く）/ yoji.fill ×2（穴埋め 1字・2字）/ yoji.meaning（意味を選ぶ）
//
// Usage: node tools/pack-build/src/yoji.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const UNIT_SIZE = 10;
const DISTRACTORS = 3;

interface Row {
  grade: number;
  idiom: string;
  reading: string;
  meaning: string;
  example: string;
}

const kanjiGrade = new Map<string, number>(
  (JSON.parse(readFileSync(join(ROOT, 'content/kanji/education-kanji.json'), 'utf8')).kanji as { char: string; grade: number }[]).map((k) => [k.char, k.grade]),
);
/** その学年の子が読める文か（習っていない漢字を含まない）。 */
const readable = (text: string, grade: number): boolean => [...text].every((ch) => !/[一-鿿々]/u.test(ch) || (kanjiGrade.get(ch) ?? 99) <= grade);

const rows: Row[] = readFileSync(join(ROOT, 'content/yoji/yoji.txt'), 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => {
    const [g, idiom, reading, meaning, example] = l.split('|');
    if (!g || !idiom || !reading || !meaning || !example) throw new Error(`bad line: ${l}`);
    return { grade: parseInt(g, 10), idiom, reading, meaning, example };
  });

/** 決まった順序で、同じ熟語から同じ穴あきパターンを作る（再生成しても変わらない）。 */
export function blankPatterns(n: number): [number[], number[]] {
  const one = [n % 4];
  const two = [(n + 1) % 4, (n + 3) % 4].sort((a, b) => a - b);
  return [one, two];
}

/** 間違いの選択肢は、ほかの熟語の意味から決まった順で選ぶ（再生成しても変わらない）。 */
export function distractorsFor(i: number, all: Row[]): string[] {
  const me = all[i];
  const pool = all.filter((r) => r !== me && r.grade <= me.grade && r.meaning !== me.meaning && readable(r.meaning, me.grade));
  const out: string[] = [];
  for (let step = 1; out.length < DISTRACTORS && step <= pool.length; step++) {
    const m = pool[(i * 5 + step * 7) % pool.length].meaning;
    if (!out.includes(m)) out.push(m);
  }
  return out;
}

const grades = [...new Set(rows.map((r) => r.grade))].sort();
for (const grade of grades) {
  const packId = `yoji-g${grade}`;
  const mine = rows.filter((r) => r.grade === grade);
  const items: Record<string, unknown>[] = [];
  for (const r of mine) {
    const i = rows.indexOf(r);
    const skill = `yoji:${r.idiom}`;
    const base = { skills: [skill], answer: [r.idiom] };
    items.push({ id: `y${grade}-${r.idiom}-learn`, type: 'yoji.learn', ...base, prompt: '', data: { reading: r.reading, meaning: r.meaning, example: r.example }, reviewed: true });
    items.push({ id: `y${grade}-${r.idiom}-write`, type: 'yoji.write', ...base, prompt: r.meaning, data: { reading: r.reading }, reviewed: false });
    const [one, two] = blankPatterns(i);
    items.push({ id: `y${grade}-${r.idiom}-fill1`, type: 'yoji.fill', ...base, prompt: r.meaning, data: { reading: r.reading, blanks: one }, reviewed: false });
    items.push({ id: `y${grade}-${r.idiom}-fill2`, type: 'yoji.fill', ...base, prompt: r.meaning, data: { reading: r.reading, blanks: two }, reviewed: false });
    items.push({ id: `y${grade}-${r.idiom}-meaning`, type: 'yoji.meaning', ...base, prompt: '', data: { reading: r.reading, meaning: r.meaning, distractors: distractorsFor(i, rows) }, reviewed: false });
  }
  const units = [];
  for (let k = 0; k < mine.length; k += UNIT_SIZE) {
    const n = k / UNIT_SIZE + 1;
    units.push({ id: `y${grade}-u${String(n).padStart(2, '0')}`, title: `たんげん ${n}`, skills: mine.slice(k, k + UNIT_SIZE).map((r) => `yoji:${r.idiom}`) });
  }
  const pack = {
    pack: packId,
    version: 1,
    subject: 'yoji',
    subject_title: '四字熟語',
    course: { id: packId, grade, title: `${grade}ねんせいの よじじゅくご` },
    units,
    skills: mine.map((r) => ({ id: `yoji:${r.idiom}`, char: r.idiom, grade, readings: { on: [], kun: [] } })),
    items,
  };
  const dir = join(ROOT, 'content/packs', packId);
  mkdirSync(dir, { recursive: true });
  const header = `# かんじダンジョン コンテンツパック ${packId}（四字熟語）\n# 意味・つかい方・学年は Claude Code の下書き。問題は reviewed: false（保護者が管理画面で確認する）。\n# 学年は「熟語として習う学年」の目安。学校の教科書に合わせて直してよい。\n`;
  writeFileSync(join(dir, 'pack.yaml'), header + YAML.stringify(pack, { lineWidth: 0, flowCollectionPadding: false }));
  console.log(`wrote ${packId}/pack.yaml: ${mine.length} skills, ${items.length} items`);
}
