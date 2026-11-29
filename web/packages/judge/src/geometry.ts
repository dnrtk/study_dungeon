import type { Vec } from './types.ts';

export function polylineLength(pts: Vec[]): number {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}

/** Resample into n points equally spaced along the arc length. */
export function resample(pts: Vec[], n: number): Vec[] {
  if (pts.length === 0) return [];
  const total = polylineLength(pts);
  if (total === 0 || pts.length === 1) return Array.from({ length: n }, () => [pts[0][0], pts[0][1]] as Vec);
  const step = total / (n - 1);
  const out: Vec[] = [[pts[0][0], pts[0][1]]];
  let acc = 0;
  let target = step;
  for (let i = 1; i < pts.length && out.length < n - 1; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const seg = Math.hypot(x1 - x0, y1 - y0);
    while (seg > 0 && acc + seg >= target && out.length < n - 1) {
      const r = (target - acc) / seg;
      out.push([x0 + (x1 - x0) * r, y0 + (y1 - y0) * r]);
      target += step;
    }
    acc += seg;
  }
  const last = pts[pts.length - 1];
  while (out.length < n) out.push([last[0], last[1]]);
  return out;
}

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function bbox(strokes: Vec[][]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes)
    for (const [x, y] of s) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

export const bw = (b: BBox): number => b.maxX - b.minX;
export const bh = (b: BBox): number => b.maxY - b.minY;
export const bc = (b: BBox): Vec => [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];

/** Mean point-to-point distance between two equally sampled strokes. */
export function meanDistance(a: Vec[], b: Vec[], reversed = false): number {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = reversed ? b[n - 1 - i] : b[i];
    s += Math.hypot(a[i][0] - q[0], a[i][1] - q[1]);
  }
  return n ? s / n : Infinity;
}

export function centroid(pts: Vec[]): Vec {
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p[0];
    y += p[1];
  }
  return [x / pts.length, y / pts.length];
}

/** Angle of the start→end vector in degrees (-180..180]. */
export function strokeAngle(pts: Vec[]): number {
  const a = pts[0];
  const b = pts[pts.length - 1];
  return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
}

export function angleDiff(a: number, b: number): number {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

/**
 * Hungarian algorithm (Kuhn–Munkres) for a rectangular cost matrix.
 * Returns assignment[row] = column or -1 when the row is left unmatched.
 */
export function hungarian(cost: number[][]): number[] {
  const rows = cost.length;
  const cols = rows ? cost[0].length : 0;
  const n = Math.max(rows, cols);
  if (n === 0) return [];
  const BIG = 1e6;
  const a: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i < rows && j < cols ? cost[i][j] : BIG)),
  );
  const u = new Array(n + 1).fill(0);
  const v = new Array(n + 1).fill(0);
  const p = new Array(n + 1).fill(0);
  const way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(Infinity);
    const used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = a[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const assign = new Array(rows).fill(-1);
  for (let j = 1; j <= n; j++) {
    const i = p[j] - 1;
    if (i < rows && j - 1 < cols) assign[i] = j - 1;
  }
  return assign;
}

/** Small deterministic PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
