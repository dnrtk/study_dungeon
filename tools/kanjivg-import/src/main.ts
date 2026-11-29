// tools/kanjivg-import
// Converts KanjiVG SVGs for the 1026 education kanji into compact JSON templates
// and builds content/kanji/education-kanji.json from KANJIDIC2.
//
// Usage: node tools/kanjivg-import/src/main.ts [--cache tools/.cache]
//   Expects <cache>/kvg/kanji/*.svg (unzipped kanjivg-*-main.zip) and <cache>/kanjidic2.xml.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToPolyline, resample, polylineLength, type Pt } from './svgpath.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const cacheIdx = args.indexOf('--cache');
const CACHE = resolve(cacheIdx >= 0 ? args[cacheIdx + 1] : join(ROOT, 'tools/.cache'));
const OUT_KVG = join(ROOT, 'content/kanjivg');
const OUT_META = join(ROOT, 'content/kanji');
export const SAMPLE_POINTS = 32;

export interface KanjiMeta {
  char: string;
  code: string;
  grade: number;
  on: string[];
  kun: string[];
  radical: string;
  radicalNo: number;
  strokeCount: number;
  parts: string[];
}

interface RawGroup {
  id: string;
  element?: string;
  position?: string;
  radical?: string;
  part?: string;
  depth: number;
  parent: string | null;
  strokes: number[];
}

// Classical radical numbers that matter for monster types, plus a few common ones.
const RADICAL_CHARS: Record<number, string> = { 75: '木', 86: '火', 32: '土', 167: '金', 85: '水' };

function parseKanjidic(xml: string): Map<string, Omit<KanjiMeta, 'parts' | 'radical'> & { radical?: string }> {
  const out = new Map<string, Omit<KanjiMeta, 'parts' | 'radical'> & { radical?: string }>();
  const chars = xml.split('<character>').slice(1);
  for (const c of chars) {
    const grade = /<grade>(\d+)<\/grade>/.exec(c);
    if (!grade) continue;
    const g = parseInt(grade[1], 10);
    if (g < 1 || g > 6) continue;
    const literal = /<literal>(.+?)<\/literal>/.exec(c)![1];
    const sc = parseInt(/<stroke_count>(\d+)<\/stroke_count>/.exec(c)![1], 10);
    const rad = parseInt(/<rad_value rad_type="classical">(\d+)<\/rad_value>/.exec(c)![1], 10);
    const on = [...c.matchAll(/<reading r_type="ja_on">(.+?)<\/reading>/g)].map((m) => m[1]);
    const kun = [...c.matchAll(/<reading r_type="ja_kun">(.+?)<\/reading>/g)].map((m) => m[1]);
    out.set(literal, {
      char: literal,
      code: literal.codePointAt(0)!.toString(16).padStart(5, '0'),
      grade: g,
      on,
      kun,
      radicalNo: rad,
      radical: RADICAL_CHARS[rad],
      strokeCount: sc,
    });
  }
  return out;
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : undefined;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export interface TemplateOut {
  char: string;
  code: string;
  strokeCount: number;
  strokes: { d: string; type: string; points: Pt[]; length: number }[];
  groups: { element: string; position?: string; radical?: string; depth: number; strokes: number[] }[];
  lengthPairs: [number, number][];
}

export function convertSvg(svg: string, char: string, code: string): TemplateOut {
  const body = svg.slice(svg.indexOf('<g id="kvg:StrokePaths'));
  const end = body.indexOf('<g id="kvg:StrokeNumbers');
  const src = end >= 0 ? body.slice(0, end) : body;
  const tagRe = /<(\/?)(g|path)\b([^>]*?)(\/?)>/g;
  const stack: RawGroup[] = [];
  const groups: RawGroup[] = [];
  const strokes: TemplateOut['strokes'] = [];
  let m: RegExpExecArray | null;
  let gid = 0;
  while ((m = tagRe.exec(src)) !== null) {
    const [, closing, tag, attrs, selfClosing] = m;
    if (tag === 'g') {
      if (closing) {
        stack.pop();
        continue;
      }
      const g: RawGroup = {
        id: `g${gid++}`,
        element: attr(attrs, 'kvg:element'),
        position: attr(attrs, 'kvg:position'),
        radical: attr(attrs, 'kvg:radical'),
        part: attr(attrs, 'kvg:part'),
        depth: stack.length - 1, // StrokePaths wrapper is depth -1, char root is 0
        parent: stack.length ? stack[stack.length - 1].id : null,
        strokes: [],
      };
      groups.push(g);
      if (!selfClosing) stack.push(g);
    } else if (tag === 'path') {
      const d = attr(attrs, 'd');
      if (!d) continue;
      const type = attr(attrs, 'kvg:type') ?? '';
      const idx = strokes.length;
      const poly = pathToPolyline(d);
      const pts = resample(poly, SAMPLE_POINTS).map(([x, y]) => [round1(x), round1(y)] as Pt);
      strokes.push({ d, type, points: pts, length: round1(polylineLength(poly)) });
      for (const g of stack) g.strokes.push(idx);
    }
  }
  // Merge split parts (kvg:part) of the same element under the same parent.
  const merged = new Map<string, RawGroup>();
  for (const g of groups) {
    if (!g.element || g.depth < 0) continue;
    const key = g.part ? `${g.parent}|${g.element}` : g.id;
    const prev = merged.get(key);
    if (prev) {
      prev.strokes = [...new Set([...prev.strokes, ...g.strokes])].sort((a, b) => a - b);
      prev.position = prev.position ?? g.position;
      prev.radical = prev.radical ?? g.radical;
    } else merged.set(key, { ...g, strokes: [...g.strokes] });
  }
  const outGroups = [...merged.values()]
    .filter((g) => g.strokes.length > 0)
    .map((g) => ({
      element: g.element!,
      ...(g.position ? { position: g.position } : {}),
      ...(g.radical ? { radical: g.radical } : {}),
      depth: g.depth,
      strokes: g.strokes,
    }));
  return { char, code, strokeCount: strokes.length, strokes, groups: outGroups, lengthPairs: findLengthPairs(strokes) };
}

/**
 * Pairs of parallel straight strokes (both horizontal or both vertical) whose lengths differ
 * by >= 1.2x and which overlap in projection. Used to catch 土/士, 未/末 style confusions.
 * Returns [longer, shorter] stroke indices.
 */
export function findLengthPairs(strokes: TemplateOut['strokes']): [number, number][] {
  const pairs: [number, number][] = [];
  const info = strokes.map((s) => {
    const a = s.points[0];
    const b = s.points[s.points.length - 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const ang = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI);
    const kind = s.type.startsWith('㇐') && (ang < 20 || ang > 160) ? 'h' : s.type.startsWith('㇑') && ang > 70 && ang < 110 ? 'v' : null;
    const xs = s.points.map((p) => p[0]);
    const ys = s.points.map((p) => p[1]);
    return { kind, len: Math.hypot(dx, dy), minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  });
  for (let i = 0; i < info.length; i++) {
    for (let j = i + 1; j < info.length; j++) {
      const a = info[i];
      const b = info[j];
      if (!a.kind || a.kind !== b.kind) continue;
      const [lo, hi] = a.len >= b.len ? [j, i] : [i, j];
      if (info[hi].len < info[lo].len * 1.2 || info[lo].len < 8) continue;
      const overlap =
        a.kind === 'h'
          ? Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)
          : Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
      if (overlap < info[lo].len * 0.5) continue;
      pairs.push([hi, lo]);
    }
  }
  return pairs;
}

function kataToHira(s: string): string {
  return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

function sortKey(k: { on: string[]; kun: string[] }): string {
  if (k.on.length) return kataToHira(k.on[0]);
  const kun = k.kun[0] ?? '';
  return kun.replace(/^-/, '').split('.')[0];
}

function main(): void {
  const dicPath = join(CACHE, 'kanjidic2.xml');
  const kvgDir = join(CACHE, 'kvg/kanji');
  if (!existsSync(dicPath) || !existsSync(kvgDir)) {
    console.error(`missing inputs in ${CACHE}: need kanjidic2.xml and kvg/kanji/*.svg`);
    process.exit(1);
  }
  const dic = parseKanjidic(readFileSync(dicPath, 'utf8'));
  mkdirSync(OUT_KVG, { recursive: true });
  mkdirSync(OUT_META, { recursive: true });
  const metas: KanjiMeta[] = [];
  const mismatches: string[] = [];
  for (const k of dic.values()) {
    const svgPath = join(kvgDir, `${k.code}.svg`);
    if (!existsSync(svgPath)) {
      console.error(`missing KanjiVG for ${k.char} (${k.code})`);
      process.exit(1);
    }
    const t = convertSvg(readFileSync(svgPath, 'utf8'), k.char, k.code);
    if (t.strokeCount !== k.strokeCount) mismatches.push(`${k.char}: kanjivg=${t.strokeCount} kanjidic=${k.strokeCount}`);
    writeFileSync(join(OUT_KVG, `${k.code}.json`), JSON.stringify(t));
    const radGroup = t.groups.find((g) => g.radical === 'general') ?? t.groups.find((g) => g.radical);
    const parts = [...new Set(t.groups.filter((g) => g.depth >= 1).map((g) => g.element))];
    metas.push({ ...k, radical: k.radical ?? radGroup?.element ?? '', parts });
  }
  metas.sort((a, b) => a.grade - b.grade || sortKey(a).localeCompare(sortKey(b), 'ja') || a.code.localeCompare(b.code));
  writeFileSync(
    join(OUT_META, 'education-kanji.json'),
    JSON.stringify(
      {
        source: 'KANJIDIC2 (EDRDG, CC BY-SA 4.0) + KanjiVG (Ulrich Apel, CC BY-SA 3.0)',
        note: 'grade = 学年別漢字配当表 (2020). Order within a grade approximates the table (by first reading).',
        kanji: metas,
      },
      null,
      0,
    ).replace(/\},\{/g, '},\n{'),
  );
  const counts = [1, 2, 3, 4, 5, 6].map((g) => metas.filter((m) => m.grade === g).length);
  console.log(`converted ${metas.length} kanji; per grade: ${counts.join(', ')}`);
  if (mismatches.length) console.log(`stroke count mismatches (${mismatches.length}):\n  ${mismatches.join('\n  ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
