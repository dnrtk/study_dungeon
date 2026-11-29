import { mulberry32 } from './geometry.ts';
import type { InputStroke, KanjiTemplate } from './types.ts';

export interface SynthOptions {
  boxSize?: number;
  /** uniform scale around the box center (1 = as in the model) */
  scale?: number;
  /** translation in box pixels */
  dx?: number;
  dy?: number;
  /** gaussian-ish jitter amplitude in box pixels */
  noise?: number;
  seed?: number;
  /** stroke order to write (template indices); defaults to the correct order */
  order?: number[];
  /** strokes to write backwards */
  reverse?: number[];
  msPerPoint?: number;
}

/** Produce pen input that "writes" the model character. Used by tests, E2E and the judge lab. */
export function synthesize(template: KanjiTemplate, opts: SynthOptions = {}): InputStroke[] {
  const box = opts.boxSize ?? 300;
  const k = box / 109;
  const scale = opts.scale ?? 1;
  const rnd = mulberry32(opts.seed ?? 1);
  const noise = opts.noise ?? 0;
  const order = opts.order ?? template.strokes.map((_, i) => i);
  const ms = opts.msPerPoint ?? 12;
  const jitter = () => (rnd() + rnd() + rnd() - 1.5) * noise;
  let t = 0;
  return order.map((j) => {
    let pts = template.strokes[j].points;
    if (opts.reverse?.includes(j)) pts = [...pts].reverse();
    const points = pts.map(([x, y]) => {
      const px = (x * k - box / 2) * scale + box / 2 + (opts.dx ?? 0) + jitter();
      const py = (y * k - box / 2) * scale + box / 2 + (opts.dy ?? 0) + jitter();
      t += ms;
      return { x: px, y: py, t, p: 0.5 };
    });
    t += 300;
    return { points };
  });
}
