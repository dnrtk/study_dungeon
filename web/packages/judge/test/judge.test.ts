import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  judge,
  judgeTraceStroke,
  synthesize,
  defaultConfig,
  hungarian,
  type KanjiTemplate,
  type Strictness,
} from '../src/index.ts';

const KVG_DIR = resolve(__dirname, '../../../../content/kanjivg');
const load = (ch: string): KanjiTemplate =>
  JSON.parse(readFileSync(join(KVG_DIR, `${ch.codePointAt(0)!.toString(16).padStart(5, '0')}.json`), 'utf8'));

const G3 = ['湯', '題', '宿', '練', '習', '国', '整', '鉄', '島', '鼻', '口', '丁', '式', '区', '世'];
const BOX = 300;
const run = (t: KanjiTemplate, strokes = synthesize(t, { boxSize: BOX }), s: Strictness = 'normal') =>
  judge({ strokes, boxSize: BOX, template: t, config: defaultConfig, strictness: s });

describe('hungarian', () => {
  it('finds the minimum assignment', () => {
    expect(hungarian([[4, 1, 3], [2, 0, 5], [3, 2, 2]])).toEqual([1, 0, 2]);
    expect(hungarian([[1, 9], [9, 1], [5, 5]])).toEqual([0, 1, -1]);
  });
});

describe('(a) KanjiVG model itself is a perfect answer', () => {
  for (const ch of [...G3, '土', '士', '未', '末']) {
    it(ch, () => {
      const t = load(ch);
      for (const s of ['easy', 'normal', 'strict'] as const) {
        const r = run(t, undefined, s);
        expect(r.correct, `${ch} ${s} ${JSON.stringify(r.issues)}`).toBe(true);
        expect(r.score).toBeGreaterThanOrEqual(98);
        expect(r.stars).toBe(3);
        expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
      }
    });
  }
});

describe('(b) noise, scaling and translation are still correct', () => {
  const variants = [
    { scale: 0.8, dx: 10, dy: -8, noise: 2, seed: 1 },
    { scale: 0.65, dx: -25, dy: 15, noise: 3, seed: 2 },
    { scale: 1.05, dx: 0, dy: 5, noise: 4, seed: 3 },
  ];
  for (const ch of G3) {
    it(ch, () => {
      const t = load(ch);
      for (const v of variants) {
        const r = run(t, synthesize(t, { boxSize: BOX, ...v }));
        expect(r.correct, `${ch} ${JSON.stringify(v)} ${JSON.stringify(r.issues)}`).toBe(true);
        expect(r.issues.some((i) => i.code === 'order' || i.code === 'direction' || i.code === 'count')).toBe(false);
      }
    });
  }
  it('small, off-center writing gets advice but stays correct', () => {
    const t = load('湯');
    const r = run(t, synthesize(t, { boxSize: BOX, scale: 0.4, dx: -80, dy: -80 }));
    expect(r.correct).toBe(true);
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['too-small', 'off-center']));
  });
});

describe('(c) swapped strokes are detected as stroke-order mistakes', () => {
  for (const ch of ['湯', '国', '世', '式', '区', '練']) {
    it(ch, () => {
      const t = load(ch);
      const order = t.strokes.map((_, i) => i);
      const a = Math.floor(order.length / 2) - 1;
      [order[a], order[a + 1]] = [order[a + 1], order[a]];
      const strokes = synthesize(t, { boxSize: BOX, order, noise: 1, seed: 5 });
      const normal = run(t, strokes, 'normal');
      expect(normal.issues.some((i) => i.code === 'order')).toBe(true);
      expect(normal.correct).toBe(true); // ふつう: 指摘のみ
      const strict = run(t, strokes, 'strict');
      expect(strict.correct).toBe(false); // きびしい: 不正解
      expect(strict.issues.find((i) => i.code === 'order')!.strokes).toEqual([a]);
    });
  }
  it('a reversed stroke is detected', () => {
    const t = load('世');
    const strokes = synthesize(t, { boxSize: BOX, reverse: [0] });
    expect(run(t, strokes, 'easy').correct).toBe(true);
    const r = run(t, strokes, 'normal');
    expect(r.correct).toBe(false);
    expect(r.issues.some((i) => i.code === 'direction')).toBe(true);
  });
});

describe('(d) writing 士 for 土 is wrong (and vice versa)', () => {
  for (const s of ['easy', 'normal', 'strict'] as const) {
    it(s, () => {
      const r1 = run(load('土'), synthesize(load('士'), { boxSize: BOX }), s);
      expect(r1.correct).toBe(false);
      expect(r1.issues.some((i) => i.code === 'length-relation')).toBe(true);
      const r2 = run(load('士'), synthesize(load('土'), { boxSize: BOX }), s);
      expect(r2.correct).toBe(false);
      const r3 = run(load('末'), synthesize(load('未'), { boxSize: BOX }), s);
      expect(r3.correct).toBe(false);
    });
  }
});

describe('other mistakes', () => {
  it('missing strokes: note on easy when only one stroke is missing, wrong otherwise', () => {
    const t = load('湯');
    const order = t.strokes.map((_, i) => i).filter((i) => i !== 7);
    const strokes = synthesize(t, { boxSize: BOX, order });
    const easy = run(t, strokes, 'easy');
    expect(easy.issues[0].code).toBe('count');
    expect(easy.correct).toBe(true);
    expect(run(t, strokes, 'normal').correct).toBe(false);
    const two = synthesize(t, { boxSize: BOX, order: order.filter((i) => i !== 3) });
    expect(run(t, two, 'easy').correct).toBe(false);
  });
  it('a different character is wrong', () => {
    expect(run(load('湯'), synthesize(load('温'), { boxSize: BOX })).correct).toBe(false);
    expect(run(load('題'), synthesize(load('頭'), { boxSize: BOX })).correct).toBe(false);
  });
  it('empty answer is wrong', () => {
    const r = run(load('湯'), []);
    expect(r.correct).toBe(false);
    expect(r.feedback[0].code).toBe('count');
  });
  it('feedback is limited to two items sorted by priority', () => {
    const t = load('湯');
    const order = t.strokes.map((_, i) => i).filter((i) => i !== 7);
    const r = run(t, synthesize(t, { boxSize: BOX, order, scale: 0.4, dx: -80, dy: -80, noise: 3 }), 'easy');
    expect(r.feedback.length).toBeLessThanOrEqual(2);
    expect(r.feedback[0].code).toBe('count');
  });
  it('accidental tiny touches are dropped', () => {
    const t = load('世');
    const strokes = synthesize(t, { boxSize: BOX });
    strokes.splice(2, 0, { points: [{ x: 10, y: 10, t: 0, p: 0.5 }, { x: 11, y: 10, t: 10, p: 0.5 }] });
    const r = run(t, strokes);
    expect(r.debug.droppedStrokes).toBe(1);
    expect(r.correct).toBe(true);
  });
  it('dots are kept when the model has dots', () => {
    const r = run(load('湯'));
    expect(r.debug.droppedStrokes).toBe(0);
  });
});

describe('tracing (まなぶ)', () => {
  it('accepts a traced stroke and rejects a wrong or reversed one', () => {
    const t = load('湯');
    const strokes = synthesize(t, { boxSize: BOX, noise: 1 });
    expect(judgeTraceStroke(strokes[0], BOX, t, 0, defaultConfig).ok).toBe(true);
    expect(judgeTraceStroke(strokes[5], BOX, t, 3, defaultConfig).ok).toBe(false);
    const rev = synthesize(t, { boxSize: BOX, reverse: [3] });
    expect(judgeTraceStroke(rev[3], BOX, t, 3, defaultConfig)).toMatchObject({ ok: false, reason: 'direction' });
  });
});

describe('(e) labeled real handwriting', () => {
  const dir = resolve(__dirname, 'fixtures/labeled');
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
  it.skipIf(files.length === 0)('agreement with parent labels is reported', () => {
    let agree = 0;
    for (const f of files) {
      const fx = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      const r = run(load(fx.char), fx.strokes, fx.strictness ?? 'easy');
      if (r.correct === fx.label) agree++;
    }
    console.log(`labeled agreement: ${agree}/${files.length}`);
    expect(agree / files.length).toBeGreaterThanOrEqual(0.8);
  });
});
