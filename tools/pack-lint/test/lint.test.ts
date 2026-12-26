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

describe('yoji packs (四字熟語)', () => {
  const grades = [3, 4, 5, 6];
  const load = (g: number) => YAML.parse(readFileSync(join(ROOT, `content/packs/yoji-g${g}/pack.yaml`), 'utf8')) as Pack;
  it.each(grades)('yoji-g%i passes pack-lint without errors', (g) => {
    const pack = load(g);
    expect(pack.skills.length).toBeGreaterThan(0);
    expect(lintPack(pack, kanji).filter((f) => f.level === 'error')).toEqual([]);
    // 4 question formats per idiom: learn, write, fill ×2, meaning
    expect(pack.items.length).toBe(pack.skills.length * 5);
  });
  it('flags an idiom whose kanji are learned after the idiom grade, and leaked answers', () => {
    const pack = load(3);
    const bad: Pack = {
      ...pack,
      skills: [...pack.skills, { id: 'yoji:天下無敵', char: '天下無敵', grade: 3 }],
      items: pack.items.map((it) => (it.id === 'y3-一石二鳥-write' ? { ...it, prompt: '一つの ことで 二つの とくを する' } : it)),
    };
    const msgs = lintPack(bad, kanji).filter((f) => f.level === 'error').map((f) => `${f.where}: ${f.message}`);
    expect(msgs.some((m) => m.startsWith('yoji:天下無敵') && m.includes('敵'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('y3-一石二鳥-write') && m.includes('答えの熟語'))).toBe(true);
  });
});

describe('music pack (楽譜と鍵盤)', () => {
  const pack = YAML.parse(readFileSync(join(ROOT, 'content/packs/music/pack.yaml'), 'utf8')) as Pack;
  it('passes pack-lint without errors and covers clefs, accidentals and chords', () => {
    expect(lintPack(pack, kanji)).toEqual([]);
    const ids = pack.skills.map((s) => s.id);
    for (const id of ['music:k:C4', 'music:t:G4', 'music:b:F3', 'music:t:F#4', 'music:b:Bb2', 'music:t:C4-E4', 'music:t:C4-E4-G4']) expect(ids).toContain(id);
  });
  it('teaches the keyboard and the treble staff side by side from the first day', () => {
    expect(pack.skills.slice(0, 5).map((s) => s.id)).toEqual(['music:k:C4', 'music:t:C4', 'music:k:D4', 'music:t:D4', 'music:k:E4']);
  });
  it('flags enharmonic choices when the key is shown', () => {
    const items = pack.items.map((it) => (it.id === 'm-t-F#4-staff-key' ? { ...it, data: { ...it.data, choices: [['F#4'], ['Gb4'], ['A4']] } } : it));
    expect(lintPack({ ...pack, items }, kanji).map((f) => f.where)).toEqual(['m-t-F#4-staff-key']);
  });
  it('flags wrong notes and ambiguous choices', () => {
    const items = pack.items.map((it) =>
      it.id === 'm-t-G4-key' ? { ...it, data: { ...it.data, notes: ['A4'] } } : it.id === 'm-t-C4-staff' ? { ...it, data: { ...it.data, choices: [['C4'], ['C5'], ['D4']] } } : it,
    );
    const where = lintPack({ ...pack, items }, kanji).map((f) => f.where);
    expect(where).toContain('m-t-G4-key');
    expect(where).toContain('m-t-C4-staff');
  });
});
