import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { assetRefs, canInterrupt, isOutdated } from '../lib/version';
import { makeKidTexts } from '../text/kid';

const CHECK_MS = 5 * 60 * 1000;
const loaded = assetRefs(document.documentElement.outerHTML);
const kid = makeKidTexts({ grade: 0 }).ui;

/** アプリが更新されたのに古い画面が開いたままのとき、読み込み直しをすすめる。 */
export function UpdateNotice() {
  const { pathname } = useLocation();
  const [outdated, setOutdated] = useState(false);
  useEffect(() => {
    if (outdated) return;
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const res = await fetch('/', { cache: 'no-store' });
        if (res.ok && isOutdated(loaded, await res.text())) setOutdated(true);
      } catch {
        /* つながらないだけなら、次の確認を待つ */
      }
    };
    const t = setInterval(check, CHECK_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', check);
    };
  }, [outdated]);
  if (!outdated || !canInterrupt(pathname)) return null;
  const parent = pathname.startsWith('/parent');
  return (
    <div className="kd-update" role="status">
      <span>{parent ? 'アプリが新しくなりました。' : kid.newVersion}</span>
      <button type="button" onClick={() => window.location.reload()}>
        {parent ? '読み込み直す' : kid.reload}
      </button>
    </div>
  );
}
