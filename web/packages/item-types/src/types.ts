import type { ReactNode, FC } from 'react';
import type { InputStroke, Issue, JudgeConfig, KanjiTemplate, Strictness, TraceResult } from '@kd/judge';
import type { Clef, Note } from './music/theory.ts';

/** One answer character as served by the API. */
export interface CharInfo {
  skillId: string;
  char: string;
  code: string;
  on: string[];
  kun: string[];
  strokes: number;
}

/** The question as served by POST /kid/study/next. */
export interface QuestionLike {
  token: string;
  slot: string;
  practice: boolean;
  skillId: string;
  item: { id: string; type: string; prompt: string; answer: string[]; skills: string[]; data?: Record<string, unknown> };
  chars: CharInfo[];
  example?: string;
}

export interface BoxResult {
  skillId: string;
  correct: boolean;
  score: number;
  stars: number;
  issues: string[];
  strokes: InputStroke[];
  judge?: unknown;
}

/** The common result every item type returns (6.1). */
export interface ItemResult {
  correct: boolean;
  score: number;
  /** 0..3 理解度 */
  understanding: number;
  hintUsed: boolean;
  rewrote: boolean;
  dontKnow: boolean;
  durationMs: number;
  firstStrokeMs: number;
  judgeVersion: string;
  boxSize: number;
  boxes: BoxResult[];
  detail?: unknown;
}

export interface Prefs {
  showGrid: boolean;
  allowFinger: boolean;
  strictness: Strictness;
}

/** Words of the music formats (楽譜と鍵盤). */
export interface MusicText {
  note: (n: Note) => string;
  tapKey: (n: number) => string;
  findKey: (name: string) => string;
  whatName: (n: number) => string;
  whichStaff: (name: string) => string;
  staffOfKey: (n: number) => string;
  more: (n: number) => string;
  fixKey: (n: number) => string;
  fixChoice: string;
  octave: string;
  learnTap: (n: number) => string;
  learned: (name: string) => string;
  tip: (clef: Clef | undefined, notes: string[]) => string;
  /** 答えるまでの時間（秒） */
  seconds: (sec: number) => string;
  listen: string;
  middleC: string;
  keyboard: string;
  staffLabel: string;
  choices: string;
}

/** Child-facing words come from the app (web/app/src/text/kid.ts). */
export interface KidText {
  check: string;
  undo: string;
  clearAll: string;
  dontKnow: string;
  hint: string;
  next: string;
  nextBox: string;
  again: string;
  correct: string;
  wrong: string;
  watchModel: string;
  traceModel: string;
  copyModel: string;
  writeAlone: string;
  practiceTrace: string;
  practiceCopy: string;
  practiceNow: string;
  learnWatch: string;
  learnTrace: string;
  learnWrite: string;
  readingsOn: string;
  readingsKun: string;
  yojiWriteQ: string;
  yojiFillQ: string;
  yojiChoiceQ: string;
  yojiReading: string;
  yojiMeaning: string;
  yojiRemember: string;
  yojiAnswer: string;
  traceOops: (r: TraceResult, strokeNo: number) => string;
  issue: (i: Issue, char: string) => string;
  praise: (stars: number) => string;
  strokeCount: (n: number) => string;
  music: MusicText;
}

export interface ItemPluginProps {
  question: QuestionLike;
  templates: Record<string, KanjiTemplate>;
  prefs: Prefs;
  config: JudgeConfig;
  text: KidText;
  /** Size of the writing box in CSS px. */
  boxSize: number;
  /** Store the result (the app sends it to the server and shows rewards). */
  onResult: (r: ItemResult) => void | Promise<void>;
  /** Move on to the next question. */
  onFinish: () => void;
  /** Writing started / ended (used to delay the break reminder). */
  onBusy?: (busy: boolean) => void;
  partner?: ReactNode;
  /** Plays sounds (optional). */
  sound?: (name: 'ok' | 'ng' | 'stroke' | 'tap') => void;
  /** Plays piano notes by MIDI number (optional). */
  playNotes?: (midis: number[]) => void;
}

/** A question format plugin: shows the question, takes the answer, grades it. */
export interface ItemPlugin {
  type: string;
  Component: FC<ItemPluginProps>;
}
