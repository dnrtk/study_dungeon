// 四字熟語の出題形式 (yoji.learn / yoji.write / yoji.fill / yoji.meaning)。
// 熟語1つが1スキル。サーバへは常に1つの box（スキル = 熟語）を返す。
import { useMemo, useRef, useState } from 'react';
import { judge, JUDGE_VERSION, type InputStroke, type JudgeResult } from '@kd/judge';
import { WritingPad } from './WritingPad.tsx';
import { StrokeAnimator, StrokePreview } from './StrokeAnimator.tsx';
import { TracePractice } from './parts.tsx';
import { judgeSummary, understandingOf } from './KanjiWrite.tsx';
import type { BoxResult, ItemPlugin, ItemPluginProps, ItemResult } from './types.ts';

export interface YojiData {
  reading: string;
  meaning?: string;
  example?: string;
  /** yoji.fill: indexes (0-3) of the characters to write */
  blanks?: number[];
  /** yoji.meaning: wrong meanings */
  distractors?: string[];
}

const dataOf = (p: ItemPluginProps): YojiData => ({ reading: '', ...(p.question.item.data as Partial<YojiData> | undefined) });

/** The types that need no KanjiVG templates (no handwriting). */
export const noTemplateTypes = ['yoji.meaning', 'yoji.learn'];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Deterministic shuffle so a reload shows the same order. */
export function shuffled<T>(xs: T[], seed: string): T[] {
  const out = [...xs];
  let s = hash(seed) || 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function flatBox(skillId: string, results: JudgeResult[], boxes: InputStroke[][], dk: boolean): BoxResult {
  return {
    skillId,
    correct: !dk && results.every((r) => r.correct),
    score: dk ? 0 : Math.min(...results.map((r) => r.score)),
    stars: dk ? 0 : Math.min(...results.map((r) => r.stars)),
    issues: results.flatMap((r) => r.issues.map((x) => x.code)),
    strokes: boxes.flat(),
    judge: results.map(judgeSummary),
  };
}

type Phase = 'pre-trace' | 'write' | 'result' | 'anim' | 'fix' | 'done';

/** 意味 → 四字熟語を書く / 穴埋め（1〜2字）で書く。 */
export function YojiWrite(props: ItemPluginProps) {
  const { question, templates, prefs, config, text, boxSize, onResult, onFinish, onBusy, partner, sound } = props;
  const data = dataOf(props);
  const idiom = useMemo(() => [...question.item.answer.join('')], [question]);
  const blanks = useMemo(() => (question.item.type === 'yoji.fill' && data.blanks?.length ? data.blanks : idiom.map((_, i) => i)), [question, data.blanks, idiom]);
  const chars = blanks.map((b) => idiom[b]);
  const skillId = question.item.skills[0];
  const [phase, setPhase] = useState<Phase>(question.practice ? 'pre-trace' : 'write');
  const [boxes, setBoxes] = useState<InputStroke[][]>(() => chars.map(() => []));
  const [active, setActive] = useState(0);
  const [hint, setHint] = useState(false);
  const [results, setResults] = useState<JudgeResult[] | null>(null);
  const [dontKnow, setDontKnow] = useState(false);
  const [fixIndex, setFixIndex] = useState(0);
  const flags = useRef({ hintUsed: false, rewrote: false });
  const start = useRef(performance.now());
  const firstStroke = useRef<number | null>(null);

  const setActiveStrokes = (s: InputStroke[]) => {
    setBoxes((b) => b.map((x, i) => (i === active ? s : x)));
    onBusy?.(true);
  };

  const submit = (dk: boolean) => {
    const duration = Math.round(performance.now() - start.current);
    const rs = chars.map((ch, i) => judge({ strokes: boxes[i], boxSize, template: templates[ch], config, strictness: prefs.strictness }));
    const box = flatBox(skillId, rs, boxes, dk);
    const res: ItemResult = {
      correct: box.correct,
      score: box.score,
      understanding: 0,
      hintUsed: flags.current.hintUsed,
      rewrote: flags.current.rewrote,
      dontKnow: dk,
      durationMs: duration,
      firstStrokeMs: firstStroke.current ?? duration,
      judgeVersion: JUDGE_VERSION,
      boxSize,
      boxes: [box],
    };
    res.understanding = understandingOf(res);
    setResults(rs);
    setDontKnow(dk);
    sound?.(box.correct ? 'ok' : 'ng');
    void onResult(res);
    onBusy?.(false);
    if (dk) {
      setFixIndex(0);
      setPhase('anim');
    } else setPhase('result');
  };

  const allOk = !!results && !dontKnow && results.every((r) => r.correct);
  const wrongBoxes = results ? results.map((r, i) => (!r.correct || dontKnow ? i : -1)).filter((i) => i >= 0) : [];
  const allFilled = boxes.every((b) => b.length > 0);
  const nextEmpty = boxes.findIndex((b, i) => i > active && b.length === 0);
  const reveal = phase !== 'write' && phase !== 'pre-trace';

  return (
    <div className="kd-q kd-yoji" data-phase={phase}>
      <p className="kd-q-guide">{question.item.type === 'yoji.fill' ? text.yojiFillQ : text.yojiWriteQ}</p>
      <div className="kd-yoji-meaning">
        <span className="kd-tag">{text.yojiMeaning}</span> {question.item.prompt}
        {data.reading && (
          <span className="kd-yoji-reading">
            <span className="kd-tag">{text.yojiReading}</span> {data.reading}
          </span>
        )}
      </div>
      <div className="kd-yoji-cells" aria-label="よじじゅくご">
        {idiom.map((ch, i) => {
          const k = blanks.indexOf(i);
          if (k < 0) {
            return (
              <span key={i} className="kd-box kd-box-given" lang="ja">
                <span className="kd-box-char">{ch}</span>
              </span>
            );
          }
          const r = results ? results[k].correct && !dontKnow : undefined;
          return (
            <button
              type="button"
              key={i}
              className={`kd-box${k === active && phase === 'write' ? ' is-active' : ''}${r === true ? ' is-ok' : r === false ? ' is-ng' : ''}`}
              onClick={() => phase === 'write' && setActive(k)}
              aria-label={`${k + 1}ばんめの マス`}
            >
              {reveal ? <span className="kd-box-char">{ch}</span> : <StrokePreview strokes={boxes[k] ?? []} boxSize={boxSize} size={56} />}
            </button>
          );
        })}
      </div>
      <div className="kd-q-row">
        <div className="kd-q-pad">
          {phase === 'pre-trace' && (
            <>
              <p className="kd-q-guide">{text.practiceTrace}</p>
              <TracePractice
                template={templates[chars[0]]}
                size={boxSize}
                prefs={prefs}
                config={config}
                text={text}
                onDone={() => {
                  start.current = performance.now();
                  firstStroke.current = null;
                  setPhase('write');
                }}
                sound={sound}
              />
            </>
          )}
          {phase === 'write' && (
            <WritingPad
              size={boxSize}
              strokes={boxes[active]}
              onStrokesChange={setActiveStrokes}
              startTime={start.current}
              showGrid={prefs.showGrid}
              allowFinger={prefs.allowFinger}
              template={templates[chars[active]]}
              model={hint ? 'faint' : 'none'}
              onPenDown={() => {
                if (firstStroke.current === null) firstStroke.current = Math.round(performance.now() - start.current);
                sound?.('stroke');
              }}
              label={`${active + 1}ばんめの マスに かく`}
            />
          )}
          {phase === 'anim' && (
            <>
              <p className="kd-q-guide">{text.watchModel}</p>
              <StrokeAnimator template={templates[chars[wrongBoxes[fixIndex] ?? 0]]} size={boxSize} onDone={() => setTimeout(() => setPhase('fix'), 600)} />
            </>
          )}
          {phase === 'fix' && (
            <>
              <p className="kd-q-guide">{text.traceModel}</p>
              <TracePractice
                key={fixIndex}
                template={templates[chars[wrongBoxes[fixIndex] ?? 0]]}
                size={boxSize}
                prefs={prefs}
                config={config}
                text={text}
                sound={sound}
                onDone={() => {
                  if (fixIndex + 1 < wrongBoxes.length) {
                    setFixIndex(fixIndex + 1);
                    setPhase('anim');
                  } else setPhase('done');
                }}
              />
            </>
          )}
        </div>
        <div className="kd-q-side">
          {partner}
          {phase === 'write' && (
            <div className="kd-q-buttons">
              <button type="button" className="kd-btn is-sub" disabled={boxes[active].length === 0} onClick={() => setActiveStrokes(boxes[active].slice(0, -1))}>
                {text.undo}
              </button>
              <button
                type="button"
                className="kd-btn is-sub"
                disabled={boxes[active].length === 0}
                onClick={() => {
                  flags.current.rewrote = true;
                  setActiveStrokes([]);
                }}
              >
                {text.clearAll}
              </button>
              <button
                type="button"
                className="kd-btn is-sub"
                onClick={() => {
                  flags.current.hintUsed = true;
                  setHint(true);
                  setTimeout(() => setHint(false), 1500);
                }}
              >
                {text.hint}
              </button>
              {!allFilled && nextEmpty >= 0 && boxes[active].length > 0 ? (
                <button type="button" className="kd-btn is-main" onClick={() => setActive(nextEmpty)}>
                  {text.nextBox}
                </button>
              ) : (
                <button type="button" className="kd-btn is-main" disabled={!allFilled} onClick={() => submit(false)}>
                  {text.check}
                </button>
              )}
              <button type="button" className="kd-btn is-soft" onClick={() => submit(true)}>
                {text.dontKnow}
              </button>
            </div>
          )}
        </div>
      </div>
      {phase === 'result' && results && (
        <div className={`kd-feedback ${allOk ? 'is-ok' : 'is-ng'}`} role="status" aria-live="polite">
          <div className="kd-feedback-mark" aria-hidden="true">
            {allOk ? '⭕' : '❌'}
          </div>
          <div className="kd-feedback-body">
            <p className="kd-feedback-title">{allOk ? text.correct : text.wrong}</p>
            {allOk && <p>{text.praise(Math.min(...results.map((r) => r.stars)))}</p>}
          </div>
          {wrongBoxes.length > 0 ? (
            <button type="button" className="kd-btn is-main" onClick={() => setPhase('anim')}>
              {text.again}
            </button>
          ) : (
            <button type="button" className="kd-btn is-main" autoFocus onClick={onFinish}>
              {text.next}
            </button>
          )}
        </div>
      )}
      {phase === 'done' && (
        <div className="kd-feedback is-soft" role="status">
          <p className="kd-feedback-title">{text.praise(2)}</p>
          <button type="button" className="kd-btn is-main" autoFocus onClick={onFinish}>
            {text.next}
          </button>
        </div>
      )}
    </div>
  );
}

/** 四字熟語 → 正しい意味を選ぶ（選択式）。 */
export function YojiMeaning(props: ItemPluginProps) {
  const { question, text, onResult, onFinish, partner, sound } = props;
  const data = dataOf(props);
  const skillId = question.item.skills[0];
  const correctText = data.meaning ?? '';
  const choices = useMemo(() => shuffled([correctText, ...(data.distractors ?? [])], question.token), [correctText, data.distractors, question.token]);
  const [picked, setPicked] = useState<number | 'dk' | null>(null);
  const start = useRef(performance.now());

  const answer = async (i: number | 'dk') => {
    if (picked !== null) return;
    const dk = i === 'dk';
    const ok = !dk && choices[i] === correctText;
    const duration = Math.round(performance.now() - start.current);
    setPicked(i);
    sound?.(ok ? 'ok' : 'ng');
    const res: ItemResult = {
      correct: ok,
      score: ok ? 100 : 0,
      understanding: dk ? 0 : ok ? 3 : 1,
      hintUsed: false,
      rewrote: false,
      dontKnow: dk,
      durationMs: duration,
      firstStrokeMs: duration,
      judgeVersion: 'choice-1',
      boxSize: 0,
      // 選択式は当てずっぽうでも正解になるので ★2 まで（Easy にしない）
      boxes: [{ skillId, correct: ok, score: ok ? 100 : 0, stars: ok ? 2 : 0, issues: [], strokes: [] }],
      detail: { choice: dk ? null : choices[i] },
    };
    await onResult(res);
  };

  const ok = picked !== null && picked !== 'dk' && choices[picked] === correctText;
  return (
    <div className="kd-q kd-yoji" data-phase={picked === null ? 'choose' : 'result'}>
      <p className="kd-q-guide">{text.yojiChoiceQ}</p>
      <div className="kd-yoji-idiom" lang="ja">
        <ruby>
          {question.item.answer.join('')}
          <rt>{data.reading}</rt>
        </ruby>
      </div>
      <div className="kd-q-row">
        <div className="kd-yoji-choices" role="group" aria-label="えらぶ">
          {choices.map((c, i) => (
            <button
              type="button"
              key={i}
              disabled={picked !== null}
              className={`kd-btn is-choice${picked !== null && c === correctText ? ' is-ok' : ''}${picked === i && !ok ? ' is-ng' : ''}`}
              onClick={() => void answer(i)}
            >
              {c}
            </button>
          ))}
          {picked === null && (
            <button type="button" className="kd-btn is-soft" onClick={() => void answer('dk')}>
              {text.dontKnow}
            </button>
          )}
        </div>
        <div className="kd-q-side">{partner}</div>
      </div>
      {picked !== null && (
        <div className={`kd-feedback ${ok ? 'is-ok' : 'is-ng'}`} role="status" aria-live="polite">
          <div className="kd-feedback-mark" aria-hidden="true">
            {ok ? '⭕' : '❌'}
          </div>
          <div className="kd-feedback-body">
            <p className="kd-feedback-title">{ok ? text.correct : text.wrong}</p>
            <p>
              <span className="kd-tag">{text.yojiMeaning}</span> {correctText}
            </p>
          </div>
          <button type="button" className="kd-btn is-main" autoFocus onClick={onFinish}>
            {text.next}
          </button>
        </div>
      )}
    </div>
  );
}

/** はじめて出会う四字熟語: 読み・意味・使い方を見て「おぼえた！」。 */
export function YojiLearn(props: ItemPluginProps) {
  const { question, text, onResult, onFinish, partner, sound } = props;
  const data = dataOf(props);
  const start = useRef(performance.now());
  const [busy, setBusy] = useState(false);
  const done = async () => {
    if (busy) return;
    setBusy(true);
    sound?.('ok');
    const d = Math.round(performance.now() - start.current);
    await onResult({
      correct: true,
      score: 100,
      understanding: 2,
      hintUsed: true, // the answer was shown
      rewrote: false,
      dontKnow: false,
      durationMs: d,
      firstStrokeMs: d,
      judgeVersion: 'learn-1',
      boxSize: 0,
      boxes: [{ skillId: question.item.skills[0], correct: true, score: 100, stars: 2, issues: [], strokes: [] }],
    });
    onFinish();
  };
  return (
    <div className="kd-q kd-yoji kd-learn" data-phase="learn">
      <div className="kd-yoji-idiom" lang="ja">
        <ruby>
          {question.item.answer.join('')}
          <rt>{data.reading}</rt>
        </ruby>
      </div>
      <div className="kd-q-row">
        <div className="kd-yoji-card">
          <p>
            <span className="kd-tag">{text.yojiMeaning}</span> {data.meaning}
          </p>
          {data.example && <p className="kd-yoji-example">{data.example}</p>}
          <button type="button" className="kd-btn is-main is-big" autoFocus disabled={busy} onClick={() => void done()}>
            {text.yojiRemember}
          </button>
        </div>
        <div className="kd-q-side">{partner}</div>
      </div>
    </div>
  );
}

export const yojiWrite: ItemPlugin = { type: 'yoji.write', Component: YojiWrite };
export const yojiFill: ItemPlugin = { type: 'yoji.fill', Component: YojiWrite };
export const yojiMeaning: ItemPlugin = { type: 'yoji.meaning', Component: YojiMeaning };
export const yojiLearn: ItemPlugin = { type: 'yoji.learn', Component: YojiLearn };
