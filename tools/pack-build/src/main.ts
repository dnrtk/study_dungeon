// tools/pack-build
// One-off generator: builds content/packs/<pack>/pack.yaml from education-kanji.json and the
// sentence drafts in sentences.txt. After generation, pack.yaml is the source of truth
// (parents edit items in the app; re-imports keep IDs stable).
//
// Usage: node tools/pack-build/src/main.ts [--grade 3] [--unit-size 10]

import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const opt = (name: string, def: string): string => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const grade = parseInt(opt('--grade', '3'), 10);
const unitSize = parseInt(opt('--unit-size', '10'), 10);
const packId = `kanji-g${grade}`;
const packDir = join(ROOT, 'content/packs', packId);

interface Meta {
  char: string;
  code: string;
  grade: number;
  on: string[];
  kun: string[];
  radical: string;
  strokeCount: number;
  parts: string[];
}
const meta: Meta[] = JSON.parse(readFileSync(join(ROOT, 'content/kanji/education-kanji.json'), 'utf8')).kanji;
const chars = meta.filter((m) => m.grade === grade);

const RADICAL_TYPES: Record<string, string> = { 木: 'moku', 火: 'hi', 土: 'do', 金: 'kin', 水: 'sui' };

const lines = readFileSync(join(packDir, 'sentences.txt'), 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'));

const counters = new Map<string, number>();
const items: Record<string, unknown>[] = [];
for (const c of chars) {
  items.push({
    id: `g${grade}-${c.char}-learn`,
    type: 'kanji.learn',
    skills: [`kanji:${c.char}`],
    prompt: '',
    answer: [c.char],
    reviewed: true,
  });
}
for (const line of lines) {
  const [answer, prompt] = line.split('|');
  if (!answer || !prompt) throw new Error(`bad line: ${line}`);
  const n = (counters.get(answer) ?? 0) + 1;
  counters.set(answer, n);
  items.push({
    id: `g${grade}-${answer}-${String(n).padStart(3, '0')}`,
    type: 'kanji.write',
    skills: [...answer].map((ch) => `kanji:${ch}`),
    prompt,
    answer: [answer],
    reviewed: false,
  });
}

const units = [];
for (let i = 0; i < chars.length; i += unitSize) {
  const n = i / unitSize + 1;
  units.push({
    id: `g${grade}-u${String(n).padStart(2, '0')}`,
    title: `たんげん ${n}`,
    skills: chars.slice(i, i + unitSize).map((c) => `kanji:${c.char}`),
  });
}

const kataToHira = (s: string): string => s.replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));

const pack = {
  pack: packId,
  version: 1,
  subject: 'kanji',
  subject_title: 'かんじ',
  course: { id: packId, grade, title: `${grade}ねんせいの かんじ` },
  radical_types: RADICAL_TYPES,
  units,
  skills: chars.map((c) => ({
    id: `kanji:${c.char}`,
    char: c.char,
    grade: c.grade,
    radical: c.radical,
    readings: { on: c.on.map(kataToHira), kun: c.kun },
    stroke_data: `kanjivg:${c.code}`,
    strokes: c.strokeCount,
    parts: c.parts,
  })),
  items,
};

const header = `# かんじダンジョン コンテンツパック ${packId}\n# 例文は Claude Code の下書き (reviewed: false)。保護者が管理画面で確認する。\n# 読み: KANJIDIC2 (EDRDG, CC BY-SA 4.0) / 筆順データ: KanjiVG (CC BY-SA 3.0)\n`;
writeFileSync(join(packDir, 'pack.yaml'), header + YAML.stringify(pack, { lineWidth: 0, flowCollectionPadding: false }));
console.log(`wrote ${packId}/pack.yaml: ${chars.length} skills, ${items.length} items, ${units.length} units`);
