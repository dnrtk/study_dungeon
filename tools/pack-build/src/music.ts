// 音楽パック（楽譜と鍵盤）を作る。音の並びから機械的に作るので、問題の下書き確認はいらない。
// Usage: node tools/pack-build/src/music.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { LETTERS, parseNote, type Clef, type MusicData } from '../../../web/packages/item-types/src/music/theory.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const NAME = { C: 'ド', D: 'レ', E: 'ミ', F: 'ファ', G: 'ソ', A: 'ラ', B: 'シ' };
const TREBLE = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5', 'E5', 'F5', 'G5'];
// ヘ音記号は、目印の まんなかのド と ファの線 から広げる
const BASS = ['C4', 'B3', 'A3', 'G3', 'F3', 'E3', 'D3', 'C3', 'B2', 'A2', 'G2', 'F2'];
const SHARPS = { t: ['F#4', 'C#5', 'G#4', 'D#5', 'A#4'], b: ['F#3', 'C#3', 'G#3', 'D#3', 'A#2'] };
const FLATS = { t: ['Bb4', 'Eb5', 'Ab4', 'Db5', 'Gb4'], b: ['Bb2', 'Eb3', 'Ab3', 'Db3', 'Gb3'] };

type Kind = 'k' | 't' | 'b';
interface Unit {
  id: string;
  title: string;
  skills: [Kind, string][];
}
const both = (x: { t: string[]; b: string[] }): [Kind, string][] => [...x.t.map((n): [Kind, string] => ['t', n]), ...x.b.map((n): [Kind, string] => ['b', n])];

const units: Unit[] = [
  { id: 'music-u01', title: '鍵盤の場所（ドレミ）', skills: LETTERS.map((l) => ['k', `${l}4`]) },
  { id: 'music-u02', title: 'ト音記号の音', skills: TREBLE.map((n) => ['t', n]) },
  { id: 'music-u03', title: 'ヘ音記号の音', skills: BASS.map((n) => ['b', n]) },
  { id: 'music-u04', title: 'シャープ（♯）', skills: both(SHARPS) },
  { id: 'music-u05', title: 'フラット（♭）', skills: both(FLATS) },
  {
    id: 'music-u06',
    title: '2つの音（2和音）',
    skills: both({ t: ['C4-E4', 'D4-F4', 'E4-G4', 'F4-A4', 'G4-B4', 'C4-G4'], b: ['C3-E3', 'F3-A3', 'G3-B3', 'C3-G3'] }),
  },
  {
    id: 'music-u07',
    title: '3つの音（3和音）',
    skills: both({ t: ['C4-E4-G4', 'F4-A4-C5', 'G4-B4-D5', 'A4-C5-E5', 'D4-F4-A4', 'E4-G4-B4'], b: ['C3-E3-G3', 'F2-A2-C3', 'G2-B2-D3'] }),
  },
  { id: 'music-u08', title: '3和音（♯・♭つき）', skills: [['t', 'D4-F#4-A4'], ['t', 'E4-G#4-B4'], ['t', 'G4-Bb4-D5'], ['t', 'C4-Eb4-G4']] },
];

const nameOf = (n: string) => NAME[parseNote(n).letter] + { '': '', '#': '♯', b: '♭' }[parseNote(n).acc];
const step = (n: string, d: number): string => {
  const p = parseNote(n);
  const i = p.octave * 7 + LETTERS.indexOf(p.letter) + d;
  return `${LETTERS[i % 7]}${Math.floor(i / 7)}`;
};

function labelOf(kind: Kind, notes: string[]): string {
  const base = notes.map(nameOf).join('・');
  if (kind === 'k' || notes.length > 1 || parseNote(notes[0]).acc) return base;
  if (notes[0] === 'C4') return `まんなかの${base}`;
  const o = parseNote(notes[0]).octave;
  return kind === 't' && o === 5 ? `たかい${base}` : kind === 'b' && o === 2 ? `ひくい${base}` : base;
}

/** まちがえやすい選択肢（正解も含めて 4 つ。音の名前はすべて違う）。 */
function choicesOf(notes: string[], clef: Clef): string[][] {
  const acc = notes.some((n) => parseNote(n).acc);
  const shift = (d: number) => notes.map((n) => step(n, d));
  if (notes.length === 1) {
    const [n] = notes;
    const mark = parseNote(n).acc;
    if (!mark) return [notes, shift(1), shift(-1), shift(clef === 'bass' && n === 'C4' ? -2 : 2)];
    const list = mark === '#' ? ['C', 'D', 'F', 'G', 'A'] : ['D', 'E', 'G', 'A', 'B'];
    const p = parseNote(n);
    const i = list.indexOf(p.letter) + 1;
    const other = `${list[i % list.length]}${mark}${p.octave + (i === list.length ? 1 : 0)}`;
    return [notes, shift(0), [other], shift(mark === '#' ? 1 : -1)];
  }
  const top = [...notes.slice(0, -1), step(notes[notes.length - 1], 1)];
  return [notes, shift(1), shift(-1), acc ? shift(0) : top];
}

const skills: Record<string, unknown>[] = [];
const items: Record<string, unknown>[] = [];
for (const u of units) {
  for (const [kind, joined] of u.skills) {
    const id = `music:${kind}:${joined}`;
    const notes = joined.split('-');
    const label = labelOf(kind, notes);
    skills.push({ id, char: label, grade: 1, readings: { on: [], kun: [] } });
    const clef: Clef | undefined = kind === 't' ? 'treble' : kind === 'b' ? 'bass' : undefined;
    const add = (suffix: string, type: string, data: Omit<MusicData, 'clef' | 'notes'> & { notes?: string[] }) =>
      items.push({ id: `m-${kind}-${joined}-${suffix}`, type, skills: [id], prompt: '', answer: [notes.map(nameOf).join('・')], data: { ...(clef ? { clef } : {}), notes, ...data }, reviewed: true });
    if (!clef) {
      add('learn', 'music.learn', { show: 'key' });
      add('key', 'music.key', { show: 'name' });
      add('name1', 'music.name', { show: 'key' });
      add('name2', 'music.name', { show: 'key', notes: notes.map((n) => n.replace('4', '5')) });
      continue;
    }
    const plain = notes.length === 1 && !parseNote(notes[0]).acc;
    add('learn', 'music.learn', { show: 'staff' });
    add('key', 'music.key', { show: 'staff' });
    add('name', 'music.name', plain ? { show: 'staff' } : { show: 'staff', choices: choicesOf(notes, clef) });
    add('staff', 'music.staff', { show: 'name', choices: choicesOf(notes, clef) });
    add('staff-key', 'music.staff', { show: 'key', choices: choicesOf(notes, clef) });
  }
}

// 新しい音はスキルの並び順に出る。鍵盤の ド のすぐ後に楽譜の ド、のように 1 日目から楽譜も覚える
const order = new Map(units.flatMap((u) => u.skills.map(([k, n], i): [string, number] => [`music:${k}:${n}`, u.id === 'music-u01' ? i * 2 : u.id === 'music-u02' && i < LETTERS.length ? i * 2 + 1 : 100])));
skills.sort((a, b) => order.get(a.id as string)! - order.get(b.id as string)!);

const pack = {
  pack: 'music',
  version: 2,
  subject: 'music',
  subject_title: '音楽',
  course: { id: 'music', grade: 1, title: 'ピアノの楽譜' },
  units: units.map((u) => ({ id: u.id, title: u.title, skills: u.skills.map(([k, n]) => `music:${k}:${n}`) })),
  skills,
  items,
};
const dir = join(ROOT, 'content/packs/music');
mkdirSync(dir, { recursive: true });
const header = '# かんじダンジョン コンテンツパック music（ピアノの楽譜と鍵盤）\n# tools/pack-build/src/music.ts で生成。音は C4 = まんなかのド、# = シャープ、b = フラット。\n';
writeFileSync(join(dir, 'pack.yaml'), header + YAML.stringify(pack, { aliasDuplicateObjects: false, lineWidth: 0, flowCollectionPadding: false }));
console.log(`wrote music/pack.yaml: ${skills.length} skills, ${items.length} items`);
