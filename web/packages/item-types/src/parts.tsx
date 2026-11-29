import { useRef, useState } from 'react';
import { judgeTraceStroke, type InputStroke, type JudgeConfig, type KanjiTemplate } from '@kd/judge';
import { WritingPad } from './WritingPad.tsx';
import { StrokePreview } from './StrokeAnimator.tsx';
import type { KidText, Prefs } from './types.ts';

export interface Segment {
  text: string;
  answer?: string;
  reading?: string;
  firstBox?: number;
}

/** Split "お{{ゆ}}が わく" + ["湯"] into segments; each answer char is one box. */
export function parsePrompt(prompt: string, answer: string[]): Segment[] {
  const out: Segment[] = [];
  const re = /\{\{([^}]*)\}\}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  let box = 0;
  while ((m = re.exec(prompt)) !== null) {
    if (m.index > last) out.push({ text: prompt.slice(last, m.index) });
    const ans = answer[i++] ?? '';
    out.push({ text: '', reading: m[1], answer: ans, firstBox: box });
    box += [...ans].length;
    last = m.index + m[0].length;
  }
  if (last < prompt.length) out.push({ text: prompt.slice(last) });
  return out;
}

export interface PromptProps {
  prompt: string;
  answer: string[];
  active: number;
  boxes: InputStroke[][];
  boxSize: number;
  reveal?: boolean;
  results?: (boolean | undefined)[];
  onSelect?: (box: number) => void;
}

/** The sentence with answer boxes; the reading is shown above the boxes as ruby. */
export function Prompt({ prompt, answer, active, boxes, boxSize, reveal, results, onSelect }: PromptProps) {
  const segs = parsePrompt(prompt, answer);
  return (
    <div className="kd-prompt" aria-label="もんだい">
      {segs.map((s, i) =>
        s.answer === undefined ? (
          <span key={i} className="kd-prompt-text">
            {s.text}
          </span>
        ) : (
          <span key={i} className="kd-prompt-seg">
            <span className="kd-prompt-ruby">{s.reading}</span>
            <span className="kd-prompt-boxes">
              {[...s.answer].map((ch, k) => {
                const b = (s.firstBox ?? 0) + k;
                const r = results?.[b];
                return (
                  <button
                    type="button"
                    key={k}
                    className={`kd-box${b === active ? ' is-active' : ''}${r === true ? ' is-ok' : r === false ? ' is-ng' : ''}`}
                    onClick={() => onSelect?.(b)}
                    aria-label={`${b + 1}ばんめの マス`}
                  >
                    {reveal ? <span className="kd-box-char">{ch}</span> : <StrokePreview strokes={boxes[b] ?? []} boxSize={boxSize} size={56} />}
                  </button>
                );
              })}
            </span>
          </span>
        ),
      )}
    </div>
  );
}

export interface TraceProps {
  template: KanjiTemplate;
  size: number;
  prefs: Prefs;
  config: JudgeConfig;
  text: KidText;
  /** trace: model inside the box; copy: model shown next to an empty box */
  mode?: 'trace' | 'copy';
  onDone: (strokes: InputStroke[]) => void;
  sound?: (name: 'ok' | 'ng' | 'stroke' | 'tap') => void;
}

/**
 * なぞり書き: each stroke is judged right after it is drawn (3.4). A wrong stroke is removed
 * with a gentle hint; after three tries the stroke is accepted so nobody gets stuck.
 */
export function TracePractice({ template, size, prefs, config, text, mode = 'trace', onDone, sound }: TraceProps) {
  const [strokes, setStrokes] = useState<InputStroke[]>([]);
  const [msg, setMsg] = useState('');
  const fails = useRef(0);
  const start = useRef(performance.now());
  const done = mode === 'trace' && strokes.length >= template.strokeCount;
  const onStrokeEnd = (s: InputStroke, idx: number) => {
    if (mode === 'copy') {
      sound?.('stroke');
      return true;
    }
    const r = judgeTraceStroke(s, size, template, idx, config);
    if (r.ok || fails.current >= 2) {
      fails.current = 0;
      setMsg('');
      sound?.('stroke');
      return true;
    }
    fails.current++;
    setMsg(text.traceOops(r, idx + 1));
    sound?.('ng');
    return false;
  };
  const change = (s: InputStroke[]) => {
    setStrokes(s);
    if (mode === 'trace' && s.length >= template.strokeCount) setTimeout(() => onDone(s), 450);
  };
  return (
    <div className="kd-trace">
      <div className="kd-trace-row">
        {mode === 'copy' && (
          <div className="kd-copy-model" aria-label="おてほん">
            <svg viewBox="0 0 109 109" width={size * 0.42} height={size * 0.42}>
              <rect x="0.5" y="0.5" width="108" height="108" rx="6" fill="#fffdf7" stroke="rgba(220,120,90,.35)" />
              {template.strokes.map((s, i) => (
                <path key={i} d={s.d} fill="none" stroke="#23305a" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
              ))}
            </svg>
          </div>
        )}
        <WritingPad
          size={size}
          strokes={strokes}
          onStrokesChange={change}
          onStrokeEnd={onStrokeEnd}
          startTime={start.current}
          showGrid={prefs.showGrid}
          allowFinger={prefs.allowFinger}
          template={template}
          model={mode === 'trace' ? 'trace' : 'none'}
          traceIndex={strokes.length}
          disabled={done}
        />
      </div>
      <p className="kd-trace-msg" role="status" aria-live="polite">
        {msg || ' '}
      </p>
      {mode === 'copy' && strokes.length > 0 && (
        <div className="kd-row">
          <button type="button" className="kd-btn is-sub" onClick={() => setStrokes(strokes.slice(0, -1))}>
            {text.undo}
          </button>
          <button type="button" className="kd-btn is-main" onClick={() => onDone(strokes)}>
            {text.next}
          </button>
        </div>
      )}
    </div>
  );
}
