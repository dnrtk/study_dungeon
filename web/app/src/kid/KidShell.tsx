import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post, type KidView, type UsageStatus } from '../api';
import { makeKidTexts } from '../text/kid';
import { KidTextProvider } from '../text/KidTextContext';
import { BackButton } from '../components/BackButton';
import { useToast } from '../components/Toast';
import { play, setSoundEnabled, soundEnabled, type SoundName } from '../lib/sound';

export type Mode = 'study' | 'fun' | 'idle';

interface KidCtx {
  today: KidView;
  refresh: () => Promise<unknown>;
  setMode: (m: Mode) => void;
  setBusy: (b: boolean) => void;
  sound: (n: SoundName) => void;
  /** live remaining seconds (null = no limit today) */
  left: { study: number | null; fun: number | null };
  backRef: RefObject<(() => void) | null>;
}

const Ctx = createContext<KidCtx | null>(null);

export function useKid(): KidCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useKid outside KidShell');
  return c;
}

/** ヘッダーの「もどる」を画面側で受け取る（null なら通常どおり一つ上の画面へ）。 */
export function useBackHandler(fn: (() => void) | null): void {
  const { backRef } = useKid();
  useEffect(() => {
    backRef.current = fn;
    return () => {
      backRef.current = null;
    };
  });
}

const INACTIVE_MS = 3 * 60 * 1000;

function fmt(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`;
}

/** Layout for every child screen: header, heartbeat (2.3), break reminder, time warnings. */
export function KidShell() {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const backRef = useRef<(() => void) | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['kid-today'], queryFn: () => get<KidView>('/kid/today'), retry: false, refetchOnWindowFocus: true });
  const [mode, setMode] = useState<Mode>('idle');
  const [busy, setBusy] = useState(false);
  const [snd, setSnd] = useState(soundEnabled());
  const [left, setLeft] = useState<{ study: number | null; fun: number | null }>({ study: null, fun: null });
  const lastInput = useRef(Date.now());
  const warned = useRef<{ study: boolean; fun: boolean }>({ study: false, fun: false });
  const [breakLeft, setBreakLeft] = useState<number | null>(null);
  const grade = q.data?.child.grade ?? 0;
  const { ui } = useMemo(() => makeKidTexts({ grade }), [grade]);

  useEffect(() => {
    if (q.error instanceof ApiError && q.error.status === 401) nav('/login', { replace: true });
  }, [q.error, nav]);

  // remember the last interaction (3 minutes idle = not counted)
  useEffect(() => {
    const on = () => (lastInput.current = Date.now());
    window.addEventListener('pointerdown', on, { passive: true });
    window.addEventListener('keydown', on);
    return () => {
      window.removeEventListener('pointerdown', on);
      window.removeEventListener('keydown', on);
    };
  }, []);

  const applyStatus = (st: UsageStatus) => {
    qc.setQueryData<KidView>(['kid-today'], (v) => (v ? { ...v, status: st } : v));
    setLeft({ study: st.study.remainingSec, fun: st.fun.remainingSec });
  };

  useEffect(() => {
    if (q.data) setLeft({ study: q.data.status.study.remainingSec, fun: q.data.status.fun.remainingSec });
  }, [q.data]);

  // heartbeat every 15 seconds
  useEffect(() => {
    const beat = async () => {
      const active = document.visibilityState === 'visible' && Date.now() - lastInput.current < INACTIVE_MS;
      try {
        const r = await post<{ status: UsageStatus }>('/kid/heartbeat', { mode, active });
        applyStatus(r.status);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) nav('/login', { replace: true });
      }
    };
    void beat();
    const t = setInterval(beat, 15000);
    const vis = () => document.visibilityState === 'visible' && void beat();
    document.addEventListener('visibilitychange', vis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // local countdown between heartbeats + 3-minute warning
  useEffect(() => {
    const t = setInterval(() => {
      const active = document.visibilityState === 'visible' && Date.now() - lastInput.current < INACTIVE_MS;
      if (!active || (mode !== 'study' && mode !== 'fun')) return;
      setLeft((l) => {
        const cur = l[mode];
        if (cur === null) return l;
        const next = Math.max(0, cur - 1);
        const warnAt = q.data?.status.warnBeforeSec ?? 180;
        if (cur > warnAt && next <= warnAt && !warned.current[mode]) {
          warned.current[mode] = true;
          toast(ui.warn3min, 'warn');
        }
        return { ...l, [mode]: next };
      });
    }, 1000);
    return () => clearInterval(t);
  }, [mode, q.data, toast, ui]);

  // めを やすめよう
  const breakDue = q.data?.status.breakDue ?? false;
  useEffect(() => {
    if (breakDue && !busy && breakLeft === null) setBreakLeft(20);
  }, [breakDue, busy, breakLeft]);
  useEffect(() => {
    if (breakLeft === null || breakLeft <= 0) return;
    const t = setTimeout(() => setBreakLeft(breakLeft - 1), 1000);
    return () => clearTimeout(t);
  }, [breakLeft]);

  const soundOn = q.data?.prefs.sound ?? true;
  const sound = useCallback((n: SoundName) => play(n, soundOn), [soundOn]);
  const refetch = q.refetch;
  const refresh = useCallback(() => refetch(), [refetch]);
  if (!q.data) {
    return <div className="kd-loading">{q.error ? ui.error : ui.loading}</div>;
  }
  const today = q.data;
  const st = today.status;
  const showFun = mode === 'fun';
  const special = showFun ? st.fun.special : st.study.special;
  const remaining = showFun ? left.fun : left.study;

  const goBack = async () => {
    if (backRef.current) return backRef.current();
    if (pathname.replace(/\/+$/, '') !== '/kid') return nav('/kid');
    // ホームの一つ上は「だれが遊ぶ？」。別の子に替われるようにログアウトする
    try {
      await post('/auth/logout', { role: 'kid' });
      nav('/login');
      qc.removeQueries({ queryKey: ['me'] });
    } catch {
      toast(ui.error, 'warn');
    }
  };

  const ctx: KidCtx = { today, refresh, setMode, setBusy, sound, left, backRef };
  return (
    <Ctx.Provider value={ctx}>
      <KidTextProvider grade={grade}>
      <div className={`kd-kid mode-${mode}`}>
        <header className="kd-kid-header">
          <BackButton label={ui.back} onClick={() => void goBack()} />
          <Link to="/kid" className="kd-home-link" aria-label={ui.home}>
            <span className="kd-avatar-small" aria-hidden="true">
              {avatarEmoji(today.child.avatar)}
            </span>
            <span className="kd-kid-name">{today.child.name}</span>
          </Link>
          <div className="kd-chips">
            <span className="kd-chip" title={ui.coins}>
              <span aria-hidden="true">🪙</span> {today.coins}
            </span>
            <span className="kd-chip" title={ui.mana}>
              <span aria-hidden="true">✨</span> {today.mana}
            </span>
            {today.streak.current > 0 && (
              <span className="kd-chip" title={ui.streak}>
                <span aria-hidden="true">🔥</span> {today.streak.current}
              </span>
            )}
          </div>
          <div className={`kd-timer${remaining !== null && remaining <= (st.warnBeforeSec ?? 180) ? ' is-warn' : ''}`} aria-live="off">
            {special ? (
              <span className="kd-special">{ui.special}</span>
            ) : remaining === null ? null : (
              <>
                <span className="kd-timer-label">{showFun ? ui.funLeft : ui.studyLeft}</span>
                <span className="kd-timer-value">{fmt(remaining)}</span>
              </>
            )}
          </div>
          <button
            type="button"
            className="kd-icon-btn"
            aria-label={ui.sound}
            aria-pressed={snd}
            onClick={() => {
              setSoundEnabled(!snd);
              setSnd(!snd);
            }}
          >
            {snd ? '🔊' : '🔈'}
          </button>
        </header>
        <main className="kd-kid-main">
          <Outlet />
        </main>
        {breakLeft !== null && (
          <div className="kd-overlay" role="dialog" aria-modal="true" aria-labelledby="kd-break-title">
            <div className="kd-break">
              <div className="kd-break-eyes" aria-hidden="true">
                👀
              </div>
              <h2 id="kd-break-title">{ui.breakTitle}</h2>
              <p>{ui.breakBody}</p>
              {breakLeft > 0 ? (
                <p className="kd-break-count" aria-live="polite">
                  {breakLeft}
                </p>
              ) : (
                <button
                  type="button"
                  className="kd-btn is-main"
                  onClick={async () => {
                    await post('/kid/break-done');
                    setBreakLeft(null);
                    await q.refetch();
                  }}
                >
                  {ui.breakDone}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      </KidTextProvider>
    </Ctx.Provider>
  );
}

export const AVATARS: Record<string, string> = {
  fox: '🦊',
  cat: '🐱',
  dog: '🐶',
  rabbit: '🐰',
  bear: '🐻',
  panda: '🐼',
  frog: '🐸',
  penguin: '🐧',
  lion: '🦁',
  owl: '🦉',
  dino: '🦕',
  octopus: '🐙',
};

export function avatarEmoji(a: string): string {
  return AVATARS[a] ?? '🙂';
}
