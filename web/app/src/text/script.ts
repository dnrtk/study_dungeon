import { GRADE_KANJI } from './gradeKanji';

/**
 * 子ども向け文言の表記切り替え。
 * 文言は `{漢字|かな}` で書き、語に含まれる漢字がすべて子どもの学年までに習う字なら漢字、
 * そうでなければかなで出す。`hide` に入っている字（出題中の答え）を含む語は必ずかなにする。
 */
export interface ScriptOpts {
  /** 子どもの学年（0 = すべてかな） */
  grade: number;
  /** かなで出す字（クエストで出題中の答えなど） */
  hide?: ReadonlySet<string>;
}

const gradeOf = new Map<string, number>();
GRADE_KANJI.forEach((chars, g) => {
  for (const c of chars) gradeOf.set(c, g);
});

/** その字を習う学年（教育漢字以外は 7 = 小学校では習わない）。 */
export function kanjiGrade(c: string): number {
  return gradeOf.get(c) ?? 7;
}

const isKanji = (c: string) => /\p{Script=Han}/u.test(c);

export function canUse(word: string, o: ScriptOpts): boolean {
  for (const c of word) {
    if (!isKanji(c)) continue;
    if (kanjiGrade(c) > o.grade) return false;
    if (o.hide?.has(c)) return false;
  }
  return true;
}

const MARK = /\{([^{}|]+)\|([^{}|]+)\}/g;

export function toScript(text: string, o: ScriptOpts): string {
  return text.replace(MARK, (_, kanji: string, kana: string) => (canUse(kanji, o) ? kanji : kana));
}

/** 文字列・配列・オブジェクト・関数（戻り値の文字列）を再帰的に変換する。 */
export function resolveTexts<T>(v: T, o: ScriptOpts): T {
  if (typeof v === 'string') return toScript(v, o) as T;
  if (typeof v === 'function') {
    const f = v as unknown as (...a: unknown[]) => unknown;
    return ((...a: unknown[]) => resolveTexts(f(...a), o)) as T;
  }
  if (Array.isArray(v)) return v.map((x) => resolveTexts(x, o)) as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = resolveTexts(x, o);
    return out as T;
  }
  return v;
}
