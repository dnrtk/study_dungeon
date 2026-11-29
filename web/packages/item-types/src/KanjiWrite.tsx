import { useMemo, useRef, useState } from 'react';
import { judge, JUDGE_VERSION, type InputStroke, type Issue, type JudgeResult } from '@kd/judge';
import { WritingPad } from './WritingPad.tsx';
import { StrokeAnimator } from './StrokeAnimator.tsx';
import { Prompt, TracePractice } from './parts.tsx';
import type { BoxResult, ItemPlugin, ItemPluginProps, ItemResult } from './types.ts';

type Phase = 'pre-trace' | 'pre-copy' | 'write' | 'result' | 'anim' | 'fix' | 'done';

/** Compact judge summary stored with the answer (debug data stays small). */
export function judgeSummary(r: JudgeResult) {
  return {
    version: r.version,
    correct: r.correct,
    score: r.score,
    stars: r.stars,
    strokeCount: r.strokeCount,
    issues: r.issues.map((i) => ({ code: i.code, severity: i.severity, strokes: i.strokes, params: i.params, position: i.position })),
    pairs: r.debug.pairs.map((p) => [p.written, p.template, Math.round(p.distance * 10) / 10, p.reversed ? 1 : 0]),
    penalties: Object.fromEntries(Object.entries(r.debug.penalties).map(([k, v]) => [k, Math.round(v * 10) / 10])),
  };
}

export function understandingOf(r: { correct: boolean; dontKnow: boolean; hintUsed: boolean; rewrote: boolean }): number {
  if (r.dontKnow) return 0;
  if (!r.correct) return 1;
  return r.hintUsed || r.rewrote ? 2 : 3;
}

/** 書き取り / 熟語の書き取り: write the kanji for the hiragana part of a sentence. */
export function KanjiWrite(props: ItemPluginProps) {
  const { question, templates, prefs, config, text, boxSize, onResult, onFinish, onBusy, partner, sound } = props;
  const chars = useMemo(() => question.item.answer.join('').split(''), [question]);
  const practiceChar = question.chars.find((c) => c.skillId === question.skillId)?.char ?? chars[0];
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

  const startWriting = () => {
    start.current = performance.now();
    firstStroke.current = null;
    setPhase('write');
  };

  const setActiveStrokes = (s: InputStroke[]) => {
    setBoxes((b) => b.map((x, i) => (i === active ? s : x)));
    onBusy?.(true);
  };

  const submit = (dk: boolean) => {
    const duration = Math.round(performance.now() - start.current);
    const rs = chars.map((ch, i) => judge({ strokes: boxes[i], boxSize, template: templates[ch], config, strictness: prefs.strictness }));
    const boxResults: BoxResult[] = rs.map((r, i) => ({
      skillId: question.item.skills[i],
      correct: r.correct && !dk,
      score: dk ? 0 : r.score,
      stars: dk ? 0 : r.stars,
      issues: r.issues.map((x) => x.code),
      strokes: boxes[i],
      judge: judgeSummary(r),
    }));
    const correct = !dk && rs.every((r) => r.correct);
    const res: ItemResult = {
      correct,
      score: Math.min(...boxResults.map((b) => b.score)),
      understanding: 0,
      hintUsed: flags.current.hintUsed,
      rewrote: flags.current.rewrote,
      dontKnow: dk,
      durationMs: duration,
      firstStrokeMs: firstStroke.current ?? duration,
      judgeVersion: JUDGE_VERSION,
      boxSize,
      boxes: boxResults,
    };
    res.understanding = understandingOf(res);
    setResults(rs);
    setDontKnow(dk);
    sound?.(correct ? 'ok' : 'ng');
    void onResult(res);
    onBusy?.(false);
    if (dk) {
      setFixIndex(0);
      setPhase('anim');
    } else setPhase('result');
  };

  const wrongBoxes = results ? results.map((r, i) => (!r.correct || dontKnow ? i : -1)).filter((i) => i >= 0) : [];
  const allFilled = boxes.every((b) => b.length > 0);
  const nextEmpty = boxes.findIndex((b, i) => i > active && b.length === 0);

  const feedback: { char: string; issue: Issue }[] = [];
  if (results) {
    results.forEach((r, i) => r.feedback.forEach((f) => feedback.push({ char: chars[i], issue: f })));
  }

  const pad = (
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
  );

  return (
    <div className="kd-q" data-phase={phase}>
      <Prompt
        prompt={question.item.prompt}
        answer={question.item.answer}
        active={phase === 'write' ? active : -1}
        boxes={boxes}
        boxSize={boxSize}
        reveal={phase !== 'write' && phase !== 'pre-trace' && phase !== 'pre-copy'}
        results={results ? results.map((r) => r.correct && !dontKnow) : undefined}
        onSelect={(b) => phase === 'write' && setActive(b)}
      />
      <div className="kd-q-row">
        <div className="kd-q-pad">
          {phase === 'pre-trace' && (
            <>
              <p className="kd-q-guide">{text.practiceTrace}</p>
              <TracePractice template={templates[practiceChar]} size={boxSize} prefs={prefs} config={config} text={text} onDone={() => setPhase('pre-copy')} sound={sound} />
            </>
          )}
          {phase === 'pre-copy' && (
            <>
              <p className="kd-q-guide">{text.practiceCopy}</p>
              <TracePractice template={templates[practiceChar]} size={boxSize} prefs={prefs} config={config} text={text} mode="copy" onDone={startWriting} sound={sound} />
            </>
          )}
          {phase === 'write' && (
            <>
              {question.practice && <p className="kd-q-guide">{text.practiceNow}</p>}
              {pad}
            </>
          )}
          {(phase === 'result' || phase === 'done') && results && (
            <div className="kd-result-boxes">
              {chars.map((ch, i) => (
                <WritingPad
                  key={i}
                  size={chars.length > 1 ? boxSize * 0.62 : boxSize}
                  strokes={boxes[i].map((s) => ({ points: s.points.map((p) => ({ ...p, x: (p.x * (chars.length > 1 ? 0.62 : 1)), y: (p.y * (chars.length > 1 ? 0.62 : 1)) })) }))}
                  onStrokesChange={() => {}}
                  startTime={0}
                  showGrid={prefs.showGrid}
                  template={templates[ch]}
                  model="faint"
                  highlight={results[i].feedback.flatMap((f) => f.strokes)}
                  disabled
                  label={`${ch} の こたえ`}
                />
              ))}
            </div>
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
        <div className={`kd-feedback ${results.every((r) => r.correct) ? 'is-ok' : 'is-ng'}`} role="status" aria-live="polite">
          <div className="kd-feedback-mark" aria-hidden="true">
            {results.every((r) => r.correct) ? '⭕' : '❌'}
          </div>
          <div className="kd-feedback-body">
            <p className="kd-feedback-title">{results.every((r) => r.correct) ? text.correct : text.wrong}</p>
            {results.every((r) => r.correct) && (
              <p className="kd-stars" aria-label={`きれいさ ${Math.min(...results.map((r) => r.stars))}`}>
                {'★'.repeat(Math.min(...results.map((r) => r.stars)))}
                <span className="kd-stars-empty">{'★'.repeat(3 - Math.min(...results.map((r) => r.stars)))}</span>
              </p>
            )}
            <ul className="kd-advice">
              {feedback.slice(0, 2).map((f, i) => (
                <li key={i}>{text.issue(f.issue, f.char)}</li>
              ))}
              {feedback.length === 0 && <li>{text.praise(Math.min(...results.map((r) => r.stars)))}</li>}
            </ul>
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

export const kanjiWrite: ItemPlugin = { type: 'kanji.write', Component: KanjiWrite };
