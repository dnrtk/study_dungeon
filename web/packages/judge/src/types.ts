export type Vec = [number, number];

/** One sampled input point. Coordinates are in the writing box's own pixels. */
export interface InputPoint {
  x: number;
  y: number;
  /** milliseconds since the answer started */
  t: number;
  /** pen pressure 0..1 (0.5 when unknown) */
  p: number;
}

export interface InputStroke {
  points: InputPoint[];
}

export interface TemplateStroke {
  d: string;
  /** kvg:type, e.g. ㇐ ㇑ ㇒ ㇔ */
  type: string;
  /** 32 equally spaced points in the 109x109 KanjiVG coordinate system */
  points: Vec[];
  length: number;
}

export interface TemplateGroup {
  element: string;
  position?: string;
  radical?: string;
  depth: number;
  strokes: number[];
}

export interface KanjiTemplate {
  char: string;
  code: string;
  strokeCount: number;
  strokes: TemplateStroke[];
  groups: TemplateGroup[];
  /** [longer, shorter] stroke index pairs whose length relation must be kept */
  lengthPairs: [number, number][];
}

export type Strictness = 'easy' | 'normal' | 'strict';

export interface LevelConfig {
  strokeCountTolerance: number;
  orderIsError: boolean;
  directionIsError: boolean;
  lengthRelationRatio: number;
  shapeThreshold: number;
  minBeauty: number;
}

export interface JudgeConfig {
  version: number;
  common: {
    resamplePoints: number;
    mistouchLengthRatio: number;
    mistouchMs: number;
    dotLength: number;
    reverseRatio: number;
    minDirectionLength: number;
    traceThreshold: number;
    traceStartTolerance: number;
    stars: { three: number; two: number };
    beauty: {
      shapeWeight: number;
      strokeCenterWeight: number;
      strokeLengthWeight: number;
      strokeAngleWeight: number;
      groupSizeWeight: number;
      groupCenterWeight: number;
      aspectWeight: number;
      tooSmallWeight: number;
      offCenterWeight: number;
    };
    hints: {
      strokeLengthLog: number;
      strokeOffset: number;
      groupSizeLog: number;
      groupOffset: number;
      tooSmall: number;
      offCenter: number;
      aspectLog: number;
    };
  };
  levels: Record<Strictness, LevelConfig>;
}

export type IssueCode =
  | 'count'
  | 'shape'
  | 'length-relation'
  | 'order'
  | 'direction'
  | 'group-size'
  | 'group-position'
  | 'stroke-length'
  | 'stroke-position'
  | 'too-small'
  | 'off-center'
  | 'aspect';

export type Direction = 'left' | 'right' | 'up' | 'down';

export interface Issue {
  code: IssueCode;
  /** error makes the answer wrong; note is advice only */
  severity: 'error' | 'note';
  /** lower = more important (画数 > 形 > 長さの関係 > 筆順 > 部品 > 画ごと) */
  priority: number;
  /** template stroke indices (0-based) to highlight */
  strokes: number[];
  /** group position (left/right/top/bottom/...) for group issues */
  position?: string;
  params: Record<string, number | string>;
}

export interface PairDebug {
  written: number;
  template: number;
  distance: number;
  reversedDistance: number;
  reversed: boolean;
}

export interface JudgeResult {
  version: string;
  char: string;
  correct: boolean;
  /** きれいさ 0..100 */
  score: number;
  stars: 1 | 2 | 3;
  issues: Issue[];
  /** top 2 issues to show to the child */
  feedback: Issue[];
  strokeCount: { expected: number; actual: number };
  debug: {
    strictness: Strictness;
    droppedStrokes: number;
    sizeRatio: number;
    centerOffset: Vec;
    transform: { scale: number; dx: number; dy: number };
    pairs: PairDebug[];
    missing: number[];
    extra: number[];
    /** normalized written strokes in 109 space, in written order */
    normalized: Vec[][];
    penalties: Record<string, number>;
  };
}

export interface TraceResult {
  ok: boolean;
  reason?: 'shape' | 'direction' | 'start' | 'empty';
  distance: number;
}
