import { useEffect } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ApiError, get, post, type GameView } from '../api';
import { useKid } from './KidShell';
import { PageHead } from './PageHead';
import { useKidText } from '../text/KidTextContext';
import { useGameData } from '../lib/gamedata';
import { useToast } from '../components/Toast';

const ICON: Record<string, string> = { onigiri: '🍙', genki: '🧃', hane: '🪶', food: '🥕', gochisou: '🍰' };

/** おみせ: coins buy healing items and monster food. No gacha, no limited-time offers. */
export function Shop() {
  const { today, setMode, refresh, sound } = useKid();
  const { ui, reasonText } = useKidText();
  const toast = useToast();
  const gd = useGameData();
  useEffect(() => setMode('fun'), [setMode]);
  const q = useQuery({ queryKey: ['game'], queryFn: () => get<GameView>('/kid/game') });
  if (!today.status.fun.open) {
    return (
      <div className="kd-timeup">
        <p>🔒 {reasonText[today.status.fun.reason ?? 'fun_locked']}</p>
        <Link className="kd-btn is-main" to="/kid">
          {ui.backHome}
        </Link>
      </div>
    );
  }
  if (!gd.data || !q.data) return <div className="kd-loading">{ui.loading}</div>;
  return (
    <div className="kd-shop">
      <PageHead icon="🛒" title={ui.shop} />
      <div className="kd-shop-grid">
        {gd.data.shop.map((it) => (
          <div key={it.id} className="kd-card kd-shop-item">
            <div className="kd-shop-icon" aria-hidden="true">
              {ICON[it.id] ?? '🎁'}
            </div>
            <h2>{it.name}</h2>
            <p className="kd-small">{it.desc}</p>
            <p className="kd-small">
              {ui.have}: {q.data.inventory[it.id] ?? 0}
            </p>
            <button
              type="button"
              className="kd-btn is-main"
              disabled={q.data.coins < it.price}
              onClick={async () => {
                try {
                  await post('/kid/shop/buy', { item: it.id, qty: 1 });
                  sound('ok');
                  toast(ui.bought, 'good');
                  await q.refetch();
                  await refresh();
                } catch (e) {
                  toast(e instanceof ApiError && e.code === 'not_enough_coins' ? ui.notEnough : ui.error, 'warn');
                }
              }}
            >
              🪙 {it.price} {ui.buy}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
