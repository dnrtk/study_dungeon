import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';

interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'good' | 'warn';
}

const Ctx = createContext<(text: string, kind?: Toast['kind']) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const id = useRef(0);
  const push = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const t = { id: ++id.current, text, kind };
    setToasts((ts) => [...ts.slice(-3), t]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== t.id)), 4200);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="kd-toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`kd-toast is-${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
