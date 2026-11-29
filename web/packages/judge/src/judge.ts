import {
  angleDiff,
  bbox,
  bc,
  bh,
  bw,
  centroid,
  hungarian,
  meanDistance,
  polylineLength,
  resample,
  strokeAngle,
  type BBox,
} from './geometry.ts';
import type {
  Direction,
  InputStroke,
  Issue,
  JudgeConfig,
  JudgeResult,
  KanjiTemplate,
  PairDebug,
  Strictness,
  TraceResult,
  Vec,
} from './types.ts';

export const JUDGE_VERSION = '1.0.0';
const KVG = 109;

export const PRIORITY = {
  count: 1,
  shape: 2,
  'length-relation': 3,
  order: 4,
  direction: 4.5,
  'group-size': 5,
  'group-position': 5.2,
  'too-small': 5.4,
  'off-center': 5.5,
  aspect: 5.6,
  'stroke-length': 6,
  'stroke-position': 6.2,
} as const;

export interface JudgeInput {
  strokes: InputStroke[];
  /** side length of the writing box in the same units as the input points */
  boxSize: number;
  template: KanjiTemplate;
  config: JudgeConfig;
  strictness: Strictness;
}

function toKvg(strokes: InputStroke[], boxSize: number): { pts: Vec[]; duration: number }[] {
  const k = KVG / boxSize;
  return strokes
    .filter((s) => s.points.length > 0)
    .map((s) => ({
      pts: s.points.map((p) => [p.x * k, p.y * k] as Vec),
      duration: s.points[s.points.length - 1].t - s.points[0].t,
    }));
}

function dirOf(dx: number, dy: number): Direction {
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}

/** Pre-process: drop accidental touches, resample. Exposed for the judge lab. */
export function preprocess(
  strokes: InputStroke[],
  boxSize: number,
  template: KanjiTemplate,
  config: JudgeConfig,
): { strokes: Vec[][]; dropped: number } {
  const c = config.common;
  const hasDot = template.strokes.some((s) => s.length < c.dotLength);
  const raw = toKvg(strokes, boxSize);
  let dropped = 0;
  const kept: Vec[][] = [];
  for (const s of raw) {
    const len = polylineLength(s.pts);
    if (!hasDot && len < KVG * c.mistouchLengthRatio && s.duration < c.mistouchMs) {
      dropped++;
      continue;
    }
    kept.push(resample(s.pts, c.resamplePoints));
  }
  return { strokes: kept, dropped };
}

function groupLabel(position: string): string {
  return position.replace(/\d$/, '');
}

export function judge(input: JudgeInput): JudgeResult {
  const { template, config, strictness } = input;
  const level = config.levels[strictness];
  const c = config.common;
  const { strokes: written, dropped } = preprocess(input.strokes, input.boxSize, template, config);
  const tStrokes = template.strokes.map((s) => s.points);
  const tBox = bbox(tStrokes);
  const issues: Issue[] = [];
  const penalties: Record<string, number> = {};

  if (written.length === 0) {
    const issue: Issue = {
      code: 'count',
      severity: 'error',
      priority: PRIORITY.count,
      strokes: [],
      params: { expected: template.strokeCount, actual: 0 },
    };
    return {
      version: JUDGE_VERSION,
      char: template.char,
      correct: false,
      score: 0,
      stars: 1,
      issues: [issue],
      feedback: [issue],
      strokeCount: { expected: template.strokeCount, actual: 0 },
      debug: {
        strictness,
        droppedStrokes: dropped,
        sizeRatio: 0,
        centerOffset: [0, 0],
        transform: { scale: 1, dx: 0, dy: 0 },
        pairs: [],
        missing: template.strokes.map((_, i) => i),
        extra: [],
        normalized: [],
        penalties,
      },
    };
  }

  // --- measure box usage before normalization
  const wBox = bbox(written);
  const tSize = bw(tBox) + bh(tBox);
  const wSize = bw(wBox) + bh(wBox);
  const sizeRatio = tSize > 0 ? wSize / tSize : 1;
  const wc = bc(wBox);
  const tc = bc(tBox);
  const centerOffset: Vec = [(wc[0] - tc[0]) / KVG, (wc[1] - tc[1]) / KVG];

  // --- normalize: uniform scale so the bounding boxes match, align centers
  const scale = wSize > 0 ? tSize / wSize : 1;
  const norm: Vec[][] = written.map((s) => s.map(([x, y]) => [(x - wc[0]) * scale + tc[0], (y - wc[1]) * scale + tc[1]] as Vec));

  // --- stroke correspondence (Hungarian on min(forward, reversed) distance)
  const fwd = norm.map((w) => tStrokes.map((t) => meanDistance(w, t)));
  const rev = norm.map((w) => tStrokes.map((t) => meanDistance(w, t, true)));
  const cost = fwd.map((row, i) => row.map((d, j) => Math.min(d, rev[i][j])));
  const assign = hungarian(cost);
  const pairs: PairDebug[] = [];
  const matchedT = new Set<number>();
  const extra: number[] = [];
  assign.forEach((j, i) => {
    if (j < 0) {
      extra.push(i);
      return;
    }
    matchedT.add(j);
    const tLen = template.strokes[j].length;
    const reversed = tLen >= c.minDirectionLength && rev[i][j] < fwd[i][j] * c.reverseRatio;
    pairs.push({ written: i, template: j, distance: fwd[i][j], reversedDistance: rev[i][j], reversed });
  });
  const missing = template.strokes.map((_, j) => j).filter((j) => !matchedT.has(j));

  // --- 1. stroke count
  const diff = written.length - template.strokeCount;
  if (diff !== 0) {
    issues.push({
      code: 'count',
      severity: Math.abs(diff) > level.strokeCountTolerance ? 'error' : 'note',
      priority: PRIORITY.count,
      strokes: missing,
      params: { expected: template.strokeCount, actual: written.length },
    });
  }

  // --- 2. shape
  for (const p of pairs) {
    const d = Math.min(p.distance, p.reversedDistance);
    if (d > level.shapeThreshold) {
      issues.push({
        code: 'shape',
        severity: 'error',
        priority: PRIORITY.shape + p.template / 100,
        strokes: [p.template],
        params: { stroke: p.template + 1, distance: Math.round(d * 10) / 10 },
      });
    }
  }

  // --- 3. important length relations (土/士)
  const byT = new Map<number, PairDebug>();
  for (const p of pairs) byT.set(p.template, p);
  for (const [longI, shortI] of template.lengthPairs) {
    const pl = byT.get(longI);
    const ps = byT.get(shortI);
    if (!pl || !ps) continue;
    const wl = polylineLength(norm[pl.written]);
    const ws = polylineLength(norm[ps.written]);
    if (ws > 0 && wl / ws < level.lengthRelationRatio) {
      issues.push({
        code: 'length-relation',
        severity: 'error',
        priority: PRIORITY['length-relation'],
        strokes: [longI, shortI],
        params: { long: longI + 1, short: shortI + 1 },
      });
    }
  }

  // --- 4. stroke order
  const sortedPairs = [...pairs].sort((a, b) => a.written - b.written);
  const order = sortedPairs.map((p) => p.template);
  const expectedOrder = [...order].sort((a, b) => a - b);
  const k = order.findIndex((j, i) => j !== expectedOrder[i]);
  if (k >= 0) {
    issues.push({
      code: 'order',
      severity: level.orderIsError ? 'error' : 'note',
      priority: PRIORITY.order,
      strokes: [expectedOrder[k]],
      params: { stroke: expectedOrder[k] + 1, position: k + 1, written: order[k] + 1 },
    });
  }

  // --- 4b. direction
  for (const p of pairs) {
    if (!p.reversed) continue;
    issues.push({
      code: 'direction',
      severity: level.directionIsError ? 'error' : 'note',
      priority: PRIORITY.direction + p.template / 100,
      strokes: [p.template],
      params: { stroke: p.template + 1 },
    });
  }

  // --- 5. balance (きれいさ)
  const b = c.beauty;
  const h = c.hints;
  // shape closeness
  const meanDist = pairs.length ? pairs.reduce((s, p) => s + Math.min(p.distance, p.reversedDistance), 0) / pairs.length : 0;
  penalties.shape = b.shapeWeight * Math.max(0, meanDist - 2);

  // per stroke
  let centerSum = 0;
  let lenSum = 0;
  let angSum = 0;
  let angN = 0;
  const strokeHints: Issue[] = [];
  for (const p of pairs) {
    const w = p.reversed ? [...norm[p.written]].reverse() : norm[p.written];
    const t = tStrokes[p.template];
    const cw = centroid(w);
    const ct = centroid(t);
    const off = Math.hypot(cw[0] - ct[0], cw[1] - ct[1]);
    centerSum += off;
    const lw = polylineLength(w);
    const lt = template.strokes[p.template].length;
    const lr = lt > 0 && lw > 0 ? Math.log(lw / lt) : 0;
    if (lt >= c.dotLength) lenSum += Math.abs(lr);
    if (lt >= c.minDirectionLength) {
      angSum += angleDiff(strokeAngle(w), strokeAngle(t));
      angN++;
    }
    if (lt >= c.dotLength && Math.abs(lr) > h.strokeLengthLog) {
      strokeHints.push({
        code: 'stroke-length',
        severity: 'note',
        priority: PRIORITY['stroke-length'] - Math.min(Math.abs(lr), 1) / 10,
        strokes: [p.template],
        params: { stroke: p.template + 1, want: lr < 0 ? 'longer' : 'shorter' },
      });
    } else if (off > h.strokeOffset) {
      strokeHints.push({
        code: 'stroke-position',
        severity: 'note',
        priority: PRIORITY['stroke-position'] - Math.min(off / 100, 0.09),
        strokes: [p.template],
        // advise moving opposite to the deviation
        params: { stroke: p.template + 1, dir: dirOf(ct[0] - cw[0], ct[1] - cw[1]) },
      });
    }
  }
  const np = Math.max(1, pairs.length);
  penalties.strokeCenter = (b.strokeCenterWeight * (centerSum / np)) / KVG;
  penalties.strokeLength = b.strokeLengthWeight * (lenSum / np);
  penalties.strokeAngle = angN ? (b.strokeAngleWeight * (angSum / angN)) / 90 : 0;
  strokeHints.sort((a, z) => a.priority - z.priority);
  issues.push(...strokeHints.slice(0, 2));

  // per component (KanjiVG groups directly under the character)
  let gSize = 0;
  let gCenter = 0;
  let gN = 0;
  for (const g of template.groups) {
    if (g.depth !== 1 || !g.position || g.strokes.length === 0) continue;
    const ws = g.strokes.map((j) => byT.get(j)).filter((p): p is PairDebug => !!p);
    if (ws.length !== g.strokes.length) continue;
    const gw: BBox = bbox(ws.map((p) => norm[p.written]));
    const gt: BBox = bbox(g.strokes.map((j) => tStrokes[j]));
    const st = bw(gt) + bh(gt);
    const sw = bw(gw) + bh(gw);
    if (st <= 0 || sw <= 0) continue;
    const sr = Math.log(sw / st);
    const cw = bc(gw);
    const ct = bc(gt);
    const off = Math.hypot(cw[0] - ct[0], cw[1] - ct[1]);
    gSize += Math.abs(sr);
    gCenter += off;
    gN++;
    const pos = groupLabel(g.position);
    if (Math.abs(sr) > h.groupSizeLog) {
      issues.push({
        code: 'group-size',
        severity: 'note',
        priority: PRIORITY['group-size'],
        strokes: g.strokes,
        position: pos,
        params: { position: pos, is: sr > 0 ? 'big' : 'small' },
      });
    } else if (off > h.groupOffset) {
      issues.push({
        code: 'group-position',
        severity: 'note',
        priority: PRIORITY['group-position'],
        strokes: g.strokes,
        position: pos,
        params: { position: pos, dir: dirOf(cw[0] - ct[0], cw[1] - ct[1]) },
      });
    }
  }
  penalties.groupSize = gN ? b.groupSizeWeight * (gSize / gN) : 0;
  penalties.groupCenter = gN ? (b.groupCenterWeight * (gCenter / gN)) / KVG : 0;

  // whole character: aspect ratio and how the box is used
  const tw = bw(tBox);
  const th = bh(tBox);
  const ww = bw(wBox);
  const wh = bh(wBox);
  penalties.aspect = 0;
  if (tw >= 25 && th >= 25 && ww > 0 && wh > 0) {
    const ar = Math.log(ww / wh / (tw / th));
    penalties.aspect = b.aspectWeight * Math.abs(ar);
    if (Math.abs(ar) > h.aspectLog) {
      issues.push({
        code: 'aspect',
        severity: 'note',
        priority: PRIORITY.aspect,
        strokes: [],
        params: { is: ar > 0 ? 'wide' : 'tall' },
      });
    }
  }
  penalties.tooSmall = 0;
  if (sizeRatio < h.tooSmall) {
    penalties.tooSmall = (b.tooSmallWeight * (h.tooSmall - sizeRatio)) / h.tooSmall;
    issues.push({ code: 'too-small', severity: 'note', priority: PRIORITY['too-small'], strokes: [], params: {} });
  }
  const offMag = Math.hypot(centerOffset[0], centerOffset[1]);
  penalties.offCenter = 0;
  if (offMag > h.offCenter) {
    penalties.offCenter = b.offCenterWeight * (offMag - h.offCenter);
    issues.push({
      code: 'off-center',
      severity: 'note',
      priority: PRIORITY['off-center'],
      strokes: [],
      params: { dir: dirOf(-centerOffset[0], -centerOffset[1]) },
    });
  }

  const totalPenalty = Object.values(penalties).reduce((s, v) => s + v, 0);
  const score = Math.max(0, Math.min(100, Math.round(100 - totalPenalty)));
  const stars: 1 | 2 | 3 = score >= c.stars.three ? 3 : score >= c.stars.two ? 2 : 1;

  let correct = !issues.some((i) => i.severity === 'error');
  if (correct && level.minBeauty > 0 && score < level.minBeauty) correct = false;

  issues.sort((a, z) => a.priority - z.priority);
  return {
    version: JUDGE_VERSION,
    char: template.char,
    correct,
    score,
    stars,
    issues,
    feedback: issues.slice(0, 2),
    strokeCount: { expected: template.strokeCount, actual: written.length },
    debug: {
      strictness,
      droppedStrokes: dropped,
      sizeRatio,
      centerOffset,
      transform: { scale, dx: tc[0] - wc[0] * scale, dy: tc[1] - wc[1] * scale },
      pairs,
      missing,
      extra,
      normalized: norm,
      penalties,
    },
  };
}

/**
 * なぞり書き (tracing) check for a single stroke, done right after the stroke is drawn.
 * No normalization: the child traces on top of the model at its real position.
 */
export function judgeTraceStroke(
  stroke: InputStroke,
  boxSize: number,
  template: KanjiTemplate,
  expectedIndex: number,
  config: JudgeConfig,
): TraceResult {
  const c = config.common;
  const t = template.strokes[expectedIndex];
  if (!t || stroke.points.length === 0) return { ok: false, reason: 'empty', distance: Infinity };
  const k = KVG / boxSize;
  const pts = resample(
    stroke.points.map((p) => [p.x * k, p.y * k] as Vec),
    c.resamplePoints,
  );
  const fwd = meanDistance(pts, t.points);
  const rev = meanDistance(pts, t.points, true);
  if (t.length >= c.minDirectionLength && rev < fwd * c.reverseRatio && rev <= c.traceThreshold) {
    return { ok: false, reason: 'direction', distance: fwd };
  }
  const start = Math.hypot(pts[0][0] - t.points[0][0], pts[0][1] - t.points[0][1]);
  if (fwd > c.traceThreshold) return { ok: false, reason: 'shape', distance: fwd };
  if (start > c.traceStartTolerance) return { ok: false, reason: 'start', distance: fwd };
  return { ok: true, distance: fwd };
}
