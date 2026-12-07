// Question format plugins (6.1). Each plugin shows the question, takes the answer and grades it,
// returning the common ItemResult. kanji.read (読み) is reserved for Phase 3: schema only.
import type { ItemPlugin } from './types.ts';
import { kanjiWrite } from './KanjiWrite.tsx';
import { kanjiLearn } from './KanjiLearn.tsx';
import { yojiWrite, yojiFill, yojiMeaning, yojiLearn } from './Yoji.tsx';

export * from './types.ts';
export { WritingPad, inputVerdict, penSeen, type WritingPadProps, type PointerInfo, type InputVerdict } from './WritingPad.tsx';
export { StrokeAnimator, StrokePreview } from './StrokeAnimator.tsx';
export { Prompt, TracePractice, parsePrompt } from './parts.tsx';
export { noTemplateTypes, type YojiData } from './Yoji.tsx';
export { judgeSummary, understandingOf } from './KanjiWrite.tsx';

export const plugins: Record<string, ItemPlugin> = {
  [kanjiWrite.type]: kanjiWrite,
  [kanjiLearn.type]: kanjiLearn,
  [yojiWrite.type]: yojiWrite,
  [yojiFill.type]: yojiFill,
  [yojiMeaning.type]: yojiMeaning,
  [yojiLearn.type]: yojiLearn,
};

/** Reserved types whose data can already be stored but which have no UI yet. */
export const reservedTypes = ['kanji.read'];

export function pluginFor(type: string): ItemPlugin | undefined {
  return plugins[type];
}
