// 楽譜と鍵盤の計算（DOM に依存しない純粋関数）。音は "C4" "F#4" "Bb3" の形で書く。

export type Clef = 'treble' | 'bass';
export type Letter = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';

export interface Note {
  letter: Letter;
  acc: '' | '#' | 'b';
  octave: number;
}

/** items.data of the music.* formats. */
export interface MusicData {
  /** 五線の記号。なし = 鍵盤だけの問題（どのオクターブでも正解） */
  clef?: Clef;
  notes: string[];
  /** 問題として見せるもの */
  show: 'staff' | 'name' | 'key';
  /** 選択肢（正解も含む）。なし = ドレミ 7 つから選ぶ */
  choices?: string[][];
}

export const LETTERS: Letter[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const SEMITONE: Record<Letter, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const MIDDLE_C = 60;

export function parseNote(s: string): Note {
  const m = /^([A-G])([#b]?)(\d)$/.exec(s);
  if (!m) throw new Error(`bad note: ${s}`);
  return { letter: m[1] as Letter, acc: m[2] as Note['acc'], octave: Number(m[3]) };
}

export function midiOf(s: string): number {
  const n = parseNote(s);
  return (n.octave + 1) * 12 + SEMITONE[n.letter] + (n.acc === '#' ? 1 : n.acc === 'b' ? -1 : 0);
}

/** 五線の下の線を 0、線と間を 1 つずつ数えた高さ（上の線 = 8）。 */
export function staffPosition(s: string, clef: Clef): number {
  const n = parseNote(s);
  const bottom = clef === 'treble' ? 4 * 7 + 2 : 2 * 7 + 4; // E4 / G2
  return n.octave * 7 + LETTERS.indexOf(n.letter) - bottom;
}

/** 加線の高さ（五線の外にはみ出す音だけ）。 */
export function ledgerPositions(pos: number): number[] {
  const out: number[] = [];
  for (let p = -2; p >= pos; p -= 2) out.push(p);
  for (let p = 10; p <= pos; p += 2) out.push(p);
  return out;
}

export interface PianoKey {
  midi: number;
  black: boolean;
  /** 白鍵: 左から何番目か。黒鍵: 右どなりの白鍵の番号（境目に置く） */
  at: number;
}

export const isBlack = (midi: number) => [1, 3, 6, 8, 10].includes(midi % 12);

/** 画面に出す鍵盤の範囲。ト音記号は まんなかのド から上、ヘ音記号は まんなかのド まで。 */
export function keyboardRange(clef?: Clef): [number, number] {
  return clef === 'bass' ? [36, 60] : [60, 83];
}

export function pianoKeys([from, to]: [number, number]): PianoKey[] {
  const out: PianoKey[] = [];
  let white = 0;
  for (let m = from; m <= to; m++) {
    const black = isBlack(m);
    out.push({ midi: m, black, at: white });
    if (!black) white++;
  }
  return out;
}

export type KeyVerdict = 'ok' | 'octave' | 'ng';

/** おした鍵盤の正誤。octave = 音の名前は合っているが高さがちがう。 */
export function gradeKeys(notes: string[], picked: number[], anyOctave: boolean): KeyVerdict {
  const want = notes.map(midiOf).sort((a, b) => a - b);
  const got = [...picked].sort((a, b) => a - b);
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (same(want, got)) return 'ok';
  const pc = (xs: number[]) => xs.map((x) => x % 12).sort((a, b) => a - b);
  if (same(pc(want), pc(got))) return anyOctave ? 'ok' : 'octave';
  return 'ng';
}

const sameNotes = (a: string[], b: string[]) => a.join() === b.join();

/** 選択肢の中の正解か（音の名前だけで比べ、オクターブは見ない）。 */
export function sameNames(a: string[], b: string[]): boolean {
  const strip = (xs: string[]) => xs.map((x) => x.replace(/\d$/, ''));
  return sameNotes(strip(a), strip(b));
}

/** スキル ID（music:k:C4 / music:t:F#4 / music:b:C3-E3-G3）から記号と音を取り出す。 */
export function parseMusicSkill(id: string): { clef?: Clef; notes: string[] } | null {
  const m = /^music:([ktb]):(.+)$/.exec(id);
  if (!m) return null;
  return { clef: m[1] === 't' ? 'treble' : m[1] === 'b' ? 'bass' : undefined, notes: m[2].split('-') };
}
