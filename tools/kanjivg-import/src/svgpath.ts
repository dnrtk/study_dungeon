// Minimal SVG path parser and sampler for KanjiVG stroke paths.
// Supports M/m L/l H/h V/v C/c S/s Q/q T/t Z/z (KanjiVG uses M, C, c, S, s).

export type Pt = [number, number];

function tokenize(d: string): (string | number)[] {
  const out: (string | number)[] = [];
  const re = /([MmLlHhVvCcSsQqTtZz])|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d)) !== null) {
    if (m[1]) out.push(m[1]);
    else out.push(parseFloat(m[2]));
  }
  return out;
}

function cubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt, n: number, out: Pt[]): void {
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
}

/** Convert a path into a dense polyline. */
export function pathToPolyline(d: string, stepsPerCurve = 24): Pt[] {
  const tk = tokenize(d);
  const pts: Pt[] = [];
  let i = 0;
  let cmd = '';
  let cur: Pt = [0, 0];
  let start: Pt = [0, 0];
  let lastCtrl: Pt | null = null;
  let lastQ: Pt | null = null;
  const num = (): number => {
    const v = tk[i++];
    if (typeof v !== 'number') throw new Error(`bad path near token ${i}: ${d}`);
    return v;
  };
  while (i < tk.length) {
    if (typeof tk[i] === 'string') cmd = tk[i++] as string;
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? cur[0] : 0;
    const oy = rel ? cur[1] : 0;
    switch (C) {
      case 'M': {
        cur = [ox + num(), oy + num()];
        start = cur;
        pts.push(cur);
        cmd = rel ? 'l' : 'L';
        lastCtrl = lastQ = null;
        break;
      }
      case 'L': {
        cur = [ox + num(), oy + num()];
        pts.push(cur);
        lastCtrl = lastQ = null;
        break;
      }
      case 'H': {
        cur = [(rel ? cur[0] : 0) + num(), cur[1]];
        pts.push(cur);
        lastCtrl = lastQ = null;
        break;
      }
      case 'V': {
        cur = [cur[0], (rel ? cur[1] : 0) + num()];
        pts.push(cur);
        lastCtrl = lastQ = null;
        break;
      }
      case 'C': {
        const p1: Pt = [ox + num(), oy + num()];
        const p2: Pt = [ox + num(), oy + num()];
        const p3: Pt = [ox + num(), oy + num()];
        cubic(cur, p1, p2, p3, stepsPerCurve, pts);
        lastCtrl = p2;
        lastQ = null;
        cur = p3;
        break;
      }
      case 'S': {
        const p1: Pt = lastCtrl ? [2 * cur[0] - lastCtrl[0], 2 * cur[1] - lastCtrl[1]] : cur;
        const p2: Pt = [ox + num(), oy + num()];
        const p3: Pt = [ox + num(), oy + num()];
        cubic(cur, p1, p2, p3, stepsPerCurve, pts);
        lastCtrl = p2;
        lastQ = null;
        cur = p3;
        break;
      }
      case 'Q': {
        const q: Pt = [ox + num(), oy + num()];
        const p3: Pt = [ox + num(), oy + num()];
        const p1: Pt = [cur[0] + (2 / 3) * (q[0] - cur[0]), cur[1] + (2 / 3) * (q[1] - cur[1])];
        const p2: Pt = [p3[0] + (2 / 3) * (q[0] - p3[0]), p3[1] + (2 / 3) * (q[1] - p3[1])];
        cubic(cur, p1, p2, p3, stepsPerCurve, pts);
        lastQ = q;
        lastCtrl = null;
        cur = p3;
        break;
      }
      case 'T': {
        const q: Pt = lastQ ? [2 * cur[0] - lastQ[0], 2 * cur[1] - lastQ[1]] : cur;
        const p3: Pt = [ox + num(), oy + num()];
        const p1: Pt = [cur[0] + (2 / 3) * (q[0] - cur[0]), cur[1] + (2 / 3) * (q[1] - cur[1])];
        const p2: Pt = [p3[0] + (2 / 3) * (q[0] - p3[0]), p3[1] + (2 / 3) * (q[1] - p3[1])];
        cubic(cur, p1, p2, p3, stepsPerCurve, pts);
        lastQ = q;
        lastCtrl = null;
        cur = p3;
        break;
      }
      case 'Z': {
        cur = start;
        pts.push(cur);
        lastCtrl = lastQ = null;
        break;
      }
      default:
        throw new Error(`unsupported command ${cmd} in ${d}`);
    }
  }
  return pts;
}

export function polylineLength(pts: Pt[]): number {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}

/** Resample a polyline into n points equally spaced along its arc length. */
export function resample(pts: Pt[], n: number): Pt[] {
  if (pts.length === 0) return [];
  const total = polylineLength(pts);
  if (total === 0 || pts.length === 1) return Array.from({ length: n }, () => [pts[0][0], pts[0][1]] as Pt);
  const step = total / (n - 1);
  const out: Pt[] = [[pts[0][0], pts[0][1]]];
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
  out.push([last[0], last[1]]);
  while (out.length < n) out.push([last[0], last[1]]);
  return out;
}
