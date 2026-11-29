import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { lintPack, matchesReading, parsePrompt, readingVariants, baseReadings, type KanjiMeta, type Pack } from '../src/lint.ts';

const ROOT = resolve(__dirname, '../../..');
const all: KanjiMeta[] = JSON.parse(readFileSync(join(ROOT, 'content/kanji/education-kanji.json'), 'utf8')).kanji;
const kanji = new Map(all.map((k) => [k.char, k]));
const rd = (ch: string) => readingVariants(baseReadings(kanji.get(ch)!));

describe('reading rules', () => {
  it('parses prompts', () => {
    expect(parsePrompt('お{{ゆ}}が わく')).toEqual({ text: 'おゆが わく', segments: [{ reading: 'ゆ', start: 1 }] });
  });
  it('matches kun stems, on readings, rendaku and sokuon', () => {
    expect(matchesReading('ゆ', ['湯'], rd)).toBe(true);
    expect(matchesReading('はし', ['橋'], rd)).toBe(true);
    expect(matchesReading('ぎし', ['岸'], rd)).toBe(true);
    expect(matchesReading('しゅくだい', ['宿', '題'], rd)).toBe(true);
    expect(matchesReading('はっぴょう', ['発', '表'], rd)).toBe(true);
    expect(matchesReading('てっきょう', ['鉄', '橋'], rd)).toBe(true);
    expect(matchesReading('やま', ['湯'], rd)).toBe(false);
    expect(matchesReading('しゅくだ', ['宿', '題'], rd)).toBe(false);
  });
});

describe('kanji-g3 pack', () => {
  const pack = YAML.parse(readFileSync(join(ROOT, 'content/packs/kanji-g3/pack.yaml'), 'utf8')) as Pack;
  it('has exactly the 200 grade-3 kanji of 学年別漢字配当表', () => {
    const official = all.filter((k) => k.grade === 3).map((k) => k.char).sort();
    expect(pack.skills.map((s) => s.char).sort()).toEqual(official);
    expect(pack.skills.every((s) => s.grade === 3)).toBe(true);
  });
  it('passes pack-lint without errors (3+ sentences per kanji)', () => {
    const errs = lintPack(pack, kanji).filter((f) => f.level === 'error');
    expect(errs).toEqual([]);
  });
  it('flags kanji above the grade and wrong readings', () => {
    const bad: Pack = { ...pack, items: [...pack.items, { id: 'x', type: 'kanji.write', skills: ['kanji:湯'], prompt: '{{ゆ}}を 飲む 勇者', answer: ['湯'] }, { id: 'y', type: 'kanji.write', skills: ['kanji:湯'], prompt: '{{みず}}を のむ', answer: ['湯'] }] };
    const errs = lintPack(bad, kanji).filter((f) => f.level === 'error');
    expect(errs.some((e) => e.where === 'x' && e.message.includes('勇'))).toBe(true);
    expect(errs.some((e) => e.where === 'y')).toBe(true);
  });
});
