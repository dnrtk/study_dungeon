import { useCallback, useEffect, useRef } from 'react';
import type { InputPoint, InputStroke, KanjiTemplate } from '@kd/judge';

export interface WritingPadProps {
  size: number;
  strokes: InputStroke[];
  onStrokesChange: (s: InputStroke[]) => void;
  /** Called when a stroke is finished; return false to reject it (e.g. wrong trace). */
  onStrokeEnd?: (stroke: InputStroke, index: number) => boolean | void;
  /** performance.now() when the question started; point times are relative to it. */
  startTime: number;
  showGrid?: boolean;
  allowFinger?: boolean;
  allowMouse?: boolean;
  template?: KanjiTemplate | null;
  /** none: blank, faint: model shown lightly, trace: model + next stroke highlighted */
  model?: 'none' | 'faint' | 'trace';
  traceIndex?: number;
  /** template stroke indices to mark (result view) */
  highlight?: number[];
  disabled?: boolean;
  onPenDown?: () => void;
  label?: string;
  /** Reports every pointerdown (for the parent's input check). */
  onPointerInfo?: (info: PointerInfo) => void;
}

export interface PointerInfo {
  type: string;
  width: number;
  height: number;
  pressure: number;
  verdict: InputVerdict;
}

const PEN_SEEN_KEY = 'kd-pen-seen';
/** Contacts wider than this (CSS px) are treated as a palm when touch input is accepted. */
const PALM_PX = 60;

export type InputVerdict = 'pen' | 'mouse' | 'mouse-off' | 'finger-allowed' | 'palm-rejected' | 'touch' | 'too-large';

/** Whether a pointerdown should draw (pure; see the WritingPad comment for the rules). */
export function inputVerdict(type: string, width: number, height: number, o: { allowFinger: boolean; allowMouse: boolean; penSeen: boolean }): InputVerdict {
  if (type === 'pen') return 'pen';
  if (type === 'mouse') return o.allowMouse ? 'mouse' : 'mouse-off';
  if (o.allowFinger) return 'finger-allowed';
  if (o.penSeen) return 'palm-rejected';
  return Math.max(width, height) <= PALM_PX ? 'touch' : 'too-large';
}

const DRAWS: ReadonlySet<InputVerdict> = new Set(['pen', 'mouse', 'finger-allowed', 'touch']);

export function penSeen(): boolean {
  try {
    return localStorage.getItem(PEN_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markPenSeen() {
  try {
    localStorage.setItem(PEN_SEEN_KEY, '1');
  } catch {
    /* storage unavailable */
  }
}

const INK = '#23305a';
const MODEL = 'rgba(120, 130, 150, 0.28)';
const NEXT = 'rgba(64, 156, 255, 0.55)';
const MARK = 'rgba(235, 64, 52, 0.85)';

/**
 * Handwriting canvas (Pointer Events, touch-action: none + getCoalescedEvents()).
 * Input rules:
 * - an active pen (pointerType "pen") always draws, and once one has been used on this device
 *   touches are ignored (palm rejection) unless the parent allows fingers;
 * - on a device that has never reported a pen, touches draw too: passive (rubber/disc tip)
 *   styluses are reported as "touch". Large contacts are still ignored as palms.
 * Each point records x, y, t (ms) and pressure.
 */
export function WritingPad(props: WritingPadProps) {
  const {
    size,
    strokes,
    onStrokesChange,
    onStrokeEnd,
    startTime,
    showGrid = true,
    allowFinger = false,
    allowMouse = true,
    template,
    model = 'none',
    traceIndex,
    highlight,
    disabled,
    onPenDown,
    label,
    onPointerInfo,
  } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const current = useRef<InputPoint[] | null>(null);
  const pointerId = useRef<number | null>(null);
  const latest = useRef({ strokes, onStrokesChange, onStrokeEnd });
  // keep the newest strokes even before React re-renders (fast writers finish strokes quickly)
  const pending = useRef<InputStroke[] | null>(null);
  if (pending.current && pending.current.length === strokes.length) pending.current = null;
  latest.current = { strokes: pending.current ?? strokes, onStrokesChange, onStrokeEnd };

  const lineWidth = Math.max(4, size * 0.042);

  const drawStroke = (ctx: CanvasRenderingContext2D, pts: InputPoint[], color = INK) => {
    if (pts.length === 0) return;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = lineWidth;
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  };

  const redraw = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(size * dpr)) {
      cv.width = Math.round(size * dpr);
      cv.height = Math.round(size * dpr);
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#fffdf7';
    ctx.fillRect(0, 0, size, size);
    if (showGrid) {
      ctx.strokeStyle = 'rgba(220, 120, 90, 0.35)';
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      ctx.strokeRect(1, 1, size - 2, size - 2);
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.moveTo(size / 2, 0);
      ctx.lineTo(size / 2, size);
      ctx.moveTo(0, size / 2);
      ctx.lineTo(size, size / 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (template && (model !== 'none' || (highlight && highlight.length))) {
      const k = size / 109;
      ctx.save();
      ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      template.strokes.forEach((s, i) => {
        const p = new Path2D(s.d);
        const isNext = model === 'trace' && i === traceIndex;
        const isMark = highlight?.includes(i);
        if (model === 'none' && !isMark) return;
        ctx.strokeStyle = isMark ? MARK : isNext ? NEXT : MODEL;
        ctx.lineWidth = isNext || isMark ? 6 : 5;
        ctx.stroke(p);
      });
      if (model === 'trace' && traceIndex !== undefined && template.strokes[traceIndex]) {
        const [x, y] = template.strokes[traceIndex].points[0];
        ctx.fillStyle = 'rgba(235, 64, 52, 0.9)';
        ctx.beginPath();
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    for (const s of latest.current.strokes) drawStroke(ctx, s.points);
    if (current.current) drawStroke(ctx, current.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, showGrid, template, model, traceIndex, highlight, strokes, lineWidth]);

  useEffect(() => {
    redraw();
  }, [redraw]);

  const accept = (e: PointerEvent | React.PointerEvent) => {
    if (e.pointerType === 'pen') markPenSeen();
    return inputVerdict(e.pointerType, e.width || 0, e.height || 0, { allowFinger, allowMouse, penSeen: penSeen() });
  };

  const toPoint = (e: { clientX: number; clientY: number; pressure: number; pointerType?: string }, rect: DOMRect): InputPoint => ({
    x: ((e.clientX - rect.left) * size) / rect.width,
    y: ((e.clientY - rect.top) * size) / rect.height,
    t: Math.round(performance.now() - startTime),
    p: e.pressure > 0 ? Math.round(e.pressure * 1000) / 1000 : 0.5,
  });

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const verdict = accept(e);
    onPointerInfo?.({ type: e.pointerType || '(empty)', width: Math.round(e.width || 0), height: Math.round(e.height || 0), pressure: Math.round((e.pressure || 0) * 100) / 100, verdict });
    if (disabled || !DRAWS.has(verdict) || pointerId.current !== null) return;
    e.preventDefault();
    const cv = canvasRef.current!;
    try {
      cv.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events in tests cannot be captured */
    }
    pointerId.current = e.pointerId;
    current.current = [toPoint(e, cv.getBoundingClientRect())];
    onPenDown?.();
    redraw();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointerId.current !== e.pointerId || !current.current) return;
    e.preventDefault();
    const rect = canvasRef.current!.getBoundingClientRect();
    const native = e.nativeEvent;
    const evs = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [];
    const list = evs.length ? evs : [native];
    const ctx = canvasRef.current!.getContext('2d');
    const before = current.current[current.current.length - 1];
    for (const ev of list) current.current.push(toPoint(ev, rect));
    if (ctx && before) drawStroke(ctx, [before, ...current.current.slice(-list.length)]);
  };

  const finish = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointerId.current !== e.pointerId) return;
    pointerId.current = null;
    const pts = current.current;
    current.current = null;
    if (!pts || pts.length === 0) return;
    const stroke: InputStroke = { points: pts };
    const { strokes: cur, onStrokesChange: change, onStrokeEnd: end } = latest.current;
    const ok = end ? end(stroke, cur.length) : true;
    if (ok === false) {
      redraw();
      return;
    }
    const next = [...cur, stroke];
    pending.current = next;
    latest.current = { ...latest.current, strokes: next };
    change(next);
  };

  return (
    <canvas
      ref={canvasRef}
      className="kd-writing-pad"
      role="img"
      aria-label={label ?? 'かく ところ'}
      style={{ width: size, height: size, touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', display: 'block', borderRadius: 12 }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onContextMenu={(e) => e.preventDefault()}
    />
  );
}
