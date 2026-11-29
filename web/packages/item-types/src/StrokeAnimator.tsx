import { useEffect, useState } from 'react';
import type { InputStroke, KanjiTemplate } from '@kd/judge';

export interface StrokeAnimatorProps {
  template: KanjiTemplate;
  size: number;
  /** seconds per stroke */
  speed?: number;
  numbers?: boolean;
  onDone?: () => void;
  /** change to replay */
  replayKey?: number;
  /** strokes to draw in red (mistakes) */
  highlight?: number[];
}

/** 筆順アニメ: draws the KanjiVG strokes one by one (SVG + CSS). */
export function StrokeAnimator({ template, size, speed = 0.7, numbers = true, onDone, replayKey = 0, highlight }: StrokeAnimatorProps) {
  const [run, setRun] = useState(0);
  useEffect(() => {
    setRun((r) => r + 1);
    if (!onDone) return;
    const t = setTimeout(onDone, (template.strokes.length * speed + 0.3) * 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template, replayKey]);
  return (
    <svg key={run} viewBox="0 0 109 109" width={size} height={size} className="kd-stroke-anim" role="img" aria-label={`${template.char} の かきじゅん`}>
      <title>{template.char}</title>
      <rect x="0.5" y="0.5" width="108" height="108" rx="6" fill="#fffdf7" stroke="rgba(220,120,90,.35)" />
      <path d="M54.5 0 V109 M0 54.5 H109" stroke="rgba(220,120,90,.3)" strokeDasharray="3 3" />
      {template.strokes.map((s, i) => (
        <path key={`bg${i}`} d={s.d} fill="none" stroke="rgba(120,130,150,.18)" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {template.strokes.map((s, i) => (
        <path
          key={`fg${i}`}
          d={s.d}
          pathLength={1}
          fill="none"
          stroke={highlight?.includes(i) ? '#eb4034' : '#23305a'}
          strokeWidth={5}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ strokeDasharray: 1, strokeDashoffset: 1, opacity: 0, animation: `kd-draw ${speed}s ease-in-out ${i * speed}s forwards` }}
        />
      ))}
      {numbers &&
        template.strokes.map((s, i) => (
          <text
            key={`n${i}`}
            x={s.points[0][0] - 4}
            y={s.points[0][1] - 3}
            fontSize={8}
            fill="#e4572e"
            style={{ opacity: 0, animation: `kd-fade 0.2s linear ${i * speed}s forwards` }}
          >
            {i + 1}
          </text>
        ))}
      <style>{'@keyframes kd-draw{from{opacity:1;stroke-dashoffset:1}to{opacity:1;stroke-dashoffset:0}}@keyframes kd-fade{to{opacity:1}}'}</style>
    </svg>
  );
}

/** Small static picture of handwritten strokes (box thumbnails, history). */
export function StrokePreview({ strokes, boxSize, size, color = '#23305a' }: { strokes: InputStroke[]; boxSize: number; size: number; color?: string }) {
  const k = size / boxSize;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
      {strokes.map((s, i) =>
        s.points.length === 1 ? (
          <circle key={i} cx={s.points[0].x * k} cy={s.points[0].y * k} r={Math.max(1.5, size * 0.03)} fill={color} />
        ) : (
          <polyline
            key={i}
            points={s.points.map((p) => `${(p.x * k).toFixed(1)},${(p.y * k).toFixed(1)}`).join(' ')}
            fill="none"
            stroke={color}
            strokeWidth={Math.max(2, size * 0.045)}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ),
      )}
    </svg>
  );
}
