import { useRef, useState } from 'react';
import { judge, JUDGE_VERSION, type InputStroke, type JudgeResult } from '@kd/judge';
import { WritingPad } from './WritingPad.tsx';
import { StrokeAnimator } from './StrokeAnimator.tsx';
import { TracePractice } from './parts.tsx';
import { judgeSummary, understandingOf } from './KanjiWrite.tsx';
import type { ItemPlugin, ItemPluginProps, ItemResult } from './types.ts';

type Step = 'watch' | 'trace' | 'write' | 'result' | 'anim' | 'fix' | 'done';

function kunLabel(k: string): string {
  const [stem, oku] = k.replace(/^-|-$/g, '').split('.');
  return oku ? `${stem}（${oku}）` : stem;
}

/** まなぶ: watch the stroke order → trace the model → write without the model (2.2). */
export function KanjiLearn(props: ItemPluginProps) {
  const { question, templates, prefs, config, text, boxSize, onResult, onFinish, onBusy, partner, sound } = props;
  const info = question.chars[0];
  const tpl = templates[info.char];
  const [step, setStep] = useState<Step>('watch');
  const [replay, setReplay] = useState(0);
  const [strokes, setStrokes] = useState<InputStroke[]>([]);
  const [result, setResult] = useState<JudgeResult | null>(null);
  const start = useRef(performance.now());
  const firstStroke = useRef<number | null>(null);
  const rewrote = useRef(false);

  const submit = () => {
    const duration = Math.round(performance.now() - start.current);
    const r = judge({ strokes, boxSize, template: tpl, config, strictness: prefs.strictness });
    const res: ItemResult = {
      correct: r.correct,
      score: r.score,
      understanding: 0,
      hintUsed: true, // the model was just shown
      rewrote: rewrote.current,
      dontKnow: false,
      durationMs: duration,
      firstStrokeMs: firstStroke.current ?? duration,
      judgeVersion: JUDGE_VERSION,
      boxSize,
      boxes: [{ skillId: info.skillId, correct: r.correct, score: r.score, stars: r.stars, issues: r.issues.map((i) => i.code), strokes, judge: judgeSummary(r) }],
    };
    res.understanding = understandingOf(res);
    setResult(r);
    sound?.(r.correct ? 'ok' : 'ng');
    void onResult(res);
    onBusy?.(false);
    setStep('result');
  };

  const steps: [Step[], string][] = [
    [['watch'], text.learnWatch],
    [['trace'], text.learnTrace],
    [['write', 'result', 'anim', 'fix', 'done'], text.learnWrite],
  ];

  return (
    <div className="kd-q kd-learn" data-phase={step}>
      <ol className="kd-steps" aria-label="まなぶ じゅんばん">
        {steps.map(([ss, label], i) => (
          <li key={i} className={ss.includes(step) ? 'is-now' : ''}>
            {label}
          </li>
        ))}
      </ol>
      <div className="kd-q-row">
        <div className="kd-q-pad">
          {step === 'watch' && <StrokeAnimator template={tpl} size={boxSize} replayKey={replay} />}
          {step === 'trace' && <TracePractice template={tpl} size={boxSize} prefs={prefs} config={config} text={text} sound={sound} onDone={() => {
            start.current = performance.now();
            setStep('write');
          }} />}
          {step === 'write' && (
            <WritingPad
              size={boxSize}
              strokes={strokes}
              onStrokesChange={(s) => {
                setStrokes(s);
                onBusy?.(true);
              }}
              startTime={start.current}
              showGrid={prefs.showGrid}
              allowFinger={prefs.allowFinger}
              onPenDown={() => {
                if (firstStroke.current === null) firstStroke.current = Math.round(performance.now() - start.current);
                sound?.('stroke');
              }}
            />
          )}
          {(step === 'result' || step === 'done') && result && (
            <WritingPad size={boxSize} strokes={strokes} onStrokesChange={() => {}} startTime={0} showGrid={prefs.showGrid} template={tpl} model="faint" highlight={result.feedback.flatMap((f) => f.strokes)} disabled />
          )}
          {step === 'anim' && <StrokeAnimator template={tpl} size={boxSize} onDone={() => setTimeout(() => setStep('fix'), 500)} />}
          {step === 'fix' && <TracePractice template={tpl} size={boxSize} prefs={prefs} config={config} text={text} sound={sound} onDone={() => setStep('done')} />}
        </div>
        <div className="kd-q-side">
          <div className="kd-learn-info">
            <div className="kd-learn-char" lang="ja">
              {info.char}
            </div>
            <p>{text.strokeCount(tpl.strokeCount)}</p>
            {info.kun.length > 0 && (
              <p>
                <span className="kd-tag">{text.readingsKun}</span> {info.kun.slice(0, 3).map(kunLabel).join('、')}
              </p>
            )}
            {info.on.length > 0 && (
              <p>
                <span className="kd-tag">{text.readingsOn}</span> {info.on.slice(0, 3).join('、')}
              </p>
            )}
            {question.example && <p className="kd-learn-example">{question.example.replace(/\{\{([^}]*)\}\}/g, `【${info.char}】`)}</p>}
          </div>
          {partner}
          {step === 'watch' && (
            <div className="kd-q-buttons">
              <button type="button" className="kd-btn is-sub" onClick={() => setReplay(replay + 1)}>
                {text.again}
              </button>
              <button type="button" className="kd-btn is-main" onClick={() => setStep('trace')}>
                {text.next}
              </button>
            </div>
          )}
          {step === 'write' && (
            <div className="kd-q-buttons">
              <button type="button" className="kd-btn is-sub" disabled={!strokes.length} onClick={() => setStrokes(strokes.slice(0, -1))}>
                {text.undo}
              </button>
              <button
                type="button"
                className="kd-btn is-sub"
                disabled={!strokes.length}
                onClick={() => {
                  rewrote.current = true;
                  setStrokes([]);
                }}
              >
                {text.clearAll}
              </button>
              <button type="button" className="kd-btn is-main" disabled={!strokes.length} onClick={submit}>
                {text.check}
              </button>
            </div>
          )}
        </div>
      </div>
      {step === 'result' && result && (
        <div className={`kd-feedback ${result.correct ? 'is-ok' : 'is-ng'}`} role="status" aria-live="polite">
          <div className="kd-feedback-mark" aria-hidden="true">
            {result.correct ? '⭕' : '❌'}
          </div>
          <div className="kd-feedback-body">
            <p className="kd-feedback-title">{result.correct ? text.correct : text.wrong}</p>
            {result.correct && (
              <p className="kd-stars" aria-label={`きれいさ ${result.stars}`}>
                {'★'.repeat(result.stars)}
                <span className="kd-stars-empty">{'★'.repeat(3 - result.stars)}</span>
              </p>
            )}
            <ul className="kd-advice">
              {result.feedback.map((f, i) => (
                <li key={i}>{text.issue(f, info.char)}</li>
              ))}
              {result.feedback.length === 0 && <li>{text.praise(result.stars)}</li>}
            </ul>
          </div>
          {result.correct ? (
            <button type="button" className="kd-btn is-main" autoFocus onClick={onFinish}>
              {text.next}
            </button>
          ) : (
            <button type="button" className="kd-btn is-main" onClick={() => setStep('anim')}>
              {text.again}
            </button>
          )}
        </div>
      )}
      {step === 'done' && (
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

export const kanjiLearn: ItemPlugin = { type: 'kanji.learn', Component: KanjiLearn };
