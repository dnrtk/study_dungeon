import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const meta = JSON.parse(readFileSync(join(ROOT, 'content/kanji/education-kanji.json'), 'utf8')).kanji as {
  char: string; code: string; grade: number; strokeCount: number;
}[];

describe('education kanji (学年別漢字配当表 2020)', () => {
  it('has 1026 kanji with the official per-grade counts', () => {
    expect(meta.length).toBe(1026);
    const counts = [1, 2, 3, 4, 5, 6].map((g) => meta.filter((m) => m.grade === g).length);
    expect(counts).toEqual([80, 160, 200, 202, 193, 191]);
    expect(new Set(meta.map((m) => m.char)).size).toBe(1026);
  });
  it('every kanji has a KanjiVG template whose stroke count matches the dictionary', () => {
    for (const m of meta) {
      const p = join(ROOT, 'content/kanjivg', `${m.code}.json`);
      expect(existsSync(p), m.char).toBe(true);
      const t = JSON.parse(readFileSync(p, 'utf8'));
      expect(t.strokeCount, m.char).toBe(m.strokeCount);
      for (const s of t.strokes) expect(s.points.length).toBe(32);
    }
  }, 60_000); // reads 1026 files; slow when every workspace test runs in parallel
  it('detects the 土/士 length relation', () => {
    const tsuchi = JSON.parse(readFileSync(join(ROOT, 'content/kanjivg/0571f.json'), 'utf8'));
    const samurai = JSON.parse(readFileSync(join(ROOT, 'content/kanjivg/058eb.json'), 'utf8'));
    expect(tsuchi.lengthPairs).toContainEqual([2, 0]);
    expect(samurai.lengthPairs).toContainEqual([0, 2]);
  });
});
