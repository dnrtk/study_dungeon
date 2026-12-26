// Thin JSON client for /api (7.3) plus the shapes the server returns.
import type { QuestionLike, ItemResult } from '@kd/item-types';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api<T>(method: string, path: string, body?: unknown, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined && !(typeof body === 'string') ? { 'Content-Type': 'application/json' } : init?.headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    ...init,
  });
  if (!res.ok) {
    let code = 'http_' + res.status;
    let message = res.statusText;
    try {
      const j = await res.json();
      code = j.error ?? code;
      message = j.message ?? message;
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, code, message);
  }
  return (await res.json()) as T;
}

export const get = <T>(p: string) => api<T>('GET', p);
export const post = <T>(p: string, b?: unknown) => api<T>('POST', p, b ?? {});
export const put = <T>(p: string, b?: unknown) => api<T>('PUT', p, b ?? {});
export const del = <T>(p: string) => api<T>('DELETE', p);

// ------------------------------------------------------------------ shapes

export interface Me {
  setupRequired: boolean;
  parent: { id: number; name: string } | null;
  child: { id: number; name: string; avatar: string; grade: number } | null;
  day: string;
}

export interface Part {
  usedSec: number;
  limitSec: number | null;
  remainingSec: number | null;
  open: boolean;
  reason?: string;
  special: boolean;
  unlocked: boolean;
}

export interface UsageStatus {
  day: string;
  windowStart: string;
  windowEnd: string;
  insideWindow: boolean;
  study: Part;
  fun: Part;
  breakDue: boolean;
  breakEverySec: number;
  continuousSec: number;
  warnBeforeSec: number;
}

export interface Progress {
  done: number;
  target: number;
  achieved: boolean;
  answered: number;
}

export interface MonsterView {
  id: number;
  species: string;
  name: string;
  nickname: string;
  type: string;
  rare: boolean;
  level: number;
  exp: number;
  expToNext: number;
  stage: number;
  isPartner: boolean;
  partySlot: number;
  stats: { hp: number; atk: number; def: number; spd: number };
  skillName: string;
  skillPower: number;
  bonus: number;
}

export interface EggView {
  id: number;
  type: string;
  rare: boolean;
  steps: number;
  stepsNeeded: number;
  ready: boolean;
}

export interface GameEvent {
  type: string;
  params?: Record<string, unknown>;
}

export interface BossView {
  hp: number;
  maxHp: number;
  done: boolean;
}

export interface KidView {
  child: { id: number; name: string; avatar: string; grade: number };
  day: string;
  status: UsageStatus;
  progress: Progress;
  coins: number;
  tickets: number;
  medals: number;
  mana: number;
  streak: { current: number; best: number; alive: boolean };
  partner: MonsterView | null;
  needsStarter: boolean;
  eggs: EggView[];
  prefs: { showGrid: boolean; allowFinger: boolean; strictness: 'easy' | 'normal' | 'strict'; sound: boolean };
  boss?: BossView;
  counts: Record<string, number>;
}

export interface Question extends QuestionLike {
  source: string;
  chars: (QuestionLike['chars'][number] & { cardRank: string; rusty: boolean; fled: boolean })[];
}

/** 音楽の問題は 5 問で 1 セット（漢字 1 問ぶん）。marks はこのセットで答えた分の正誤。 */
export interface SetView {
  size: number;
  marks: boolean[];
}

export interface NextResult {
  kind: 'question' | 'boss' | 'celebrate' | 'done';
  question?: Question;
  progress: Progress;
  boss?: BossView;
  set?: SetView;
  events?: GameEvent[];
  perfect?: boolean;
}

export interface AttemptResult {
  attemptId: number;
  correct: boolean;
  reward: { coins: number; exp: number; mana: number; eggSteps: number; funMin: number };
  events: GameEvent[];
  progress: Progress;
  boss?: BossView;
  set?: SetView;
  bossHit: boolean;
  critical: boolean;
}

export interface CardView {
  skillId: string;
  char: string;
  code: string;
  courseId: string;
  grade: number;
  rank: 'silhouette' | 'bronze' | 'silver' | 'gold' | 'legend';
  rusty: boolean;
  fled: boolean;
  status: string;
  r: number;
  threeStars: number;
  type: string;
}

export interface GameView {
  monsters: MonsterView[];
  eggs: EggView[];
  inventory: Record<string, number>;
  coins: number;
  medals: number;
  tickets: number;
  mana: number;
  deepest: number;
  resume: number;
  checkpoints: number[];
  goldByType: Record<string, number>;
  starters: Record<string, string>;
}

export interface RunStart {
  runId: number;
  seed: number;
  startFloor: number;
  party: MonsterView[];
  mana: number;
  inventory: Record<string, number>;
}

export interface FloorResult {
  coins: number;
  exp: number;
  items: Record<string, number>;
  deepest: number;
  nextFloor: number;
  status: string;
  events: GameEvent[];
}

export function attemptBody(q: QuestionLike, r: ItemResult) {
  return { token: q.token, itemId: q.item.id, ...r };
}
