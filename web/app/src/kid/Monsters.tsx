import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ApiError, get, post, put, type GameView, type MonsterView } from '../api';
import { useKid } from './KidShell';
import { PageHead } from './PageHead';
import { useKidText } from '../text/KidTextContext';
import { MonsterArt } from '../components/Art';
import { useGameData } from '../lib/gamedata';
import { useToast } from '../components/Toast';

const KANA = [
  'あいうえお', 'かきくけこ', 'さしすせそ', 'たちつてと', 'なにぬねの', 'はひふへほ', 'まみむめも', 'や ゆ よ', 'らりるれろ', 'わ を ん',
  'がぎぐげご', 'ざじずぜぞ', 'だぢづでど', 'ばびぶべぼ', 'ぱぴぷぺぽ', 'ぁぃぅぇぉ', 'ゃゅょっー',
];

function KanaKeyboard({ initial, onDone, onCancel }: { initial: string; onDone: (s: string) => void; onCancel: () => void }) {
  const { ui } = useKidText();
  const [v, setV] = useState(initial);
  return (
    <div className="kd-overlay" role="dialog" aria-modal="true" aria-label={ui.nickname}>
      <div className="kd-kana">
        <div className="kd-kana-value" aria-live="polite">
          {v || '　'}
        </div>
        <div className="kd-kana-grid">
          {KANA.map((row, r) => (
            <div key={r} className="kd-kana-row">
              {[...row].map((ch, i) =>
                ch === ' ' ? (
                  <span key={i} />
                ) : (
                  <button type="button" key={i} disabled={[...v].length >= 8} onClick={() => setV(v + ch)}>
                    {ch}
                  </button>
                ),
              )}
            </div>
          ))}
        </div>
        <div className="kd-row">
          <button type="button" className="kd-btn is-soft" onClick={onCancel}>
            {ui.nameCancel}
          </button>
          <button type="button" className="kd-btn is-sub" onClick={() => setV([...v].slice(0, -1).join(''))}>
            {ui.nameErase}
          </button>
          <button type="button" className="kd-btn is-main" onClick={() => onDone(v)}>
            {ui.nameOk}
          </button>
        </div>
      </div>
    </div>
  );
}

/** モンスター小屋: partner, party (3), feeding and nicknames. */
export function Monsters() {
  const { today, setMode, refresh, sound } = useKid();
  const { ui, reasonText, typeName, eventText } = useKidText();
  const toast = useToast();
  const gd = useGameData();
  useEffect(() => setMode('fun'), [setMode]);
  const q = useQuery({ queryKey: ['game'], queryFn: () => get<GameView>('/kid/game') });
  const [naming, setNaming] = useState<MonsterView | null>(null);
  const [sel, setSel] = useState<number | null>(null);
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
  if (!q.data || !gd.data) return <div className="kd-loading">{ui.loading}</div>;
  const g = q.data;
  const party = g.monsters.filter((m) => m.partySlot >= 0).sort((a, b) => a.partySlot - b.partySlot);
  const current = g.monsters.find((m) => m.id === sel) ?? g.monsters[0];
  const foods = gd.data.shop.filter((s) => s.kind === 'food' && (g.inventory[s.id] ?? 0) > 0);

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      sound('tap');
      await q.refetch();
      await refresh();
    } catch (e) {
      toast(e instanceof ApiError ? ui.error : ui.error, 'warn');
    }
  };

  const toggleParty = (m: MonsterView) =>
    act(async () => {
      const ids = party.map((p) => p.id);
      const next = ids.includes(m.id) ? ids.filter((i) => i !== m.id) : [...ids, m.id].slice(-3);
      if (next.length === 0) return;
      await put('/kid/party', { ids: next });
    });

  return (
    <div className="kd-monsters">
      <PageHead icon="🏠" title={ui.monsters} />
      <div className="kd-monster-layout">
        <div className="kd-monster-list">
          {g.monsters.map((m) => (
            <button type="button" key={m.id} className={`kd-monster-tile type-${m.type}${m.id === current?.id ? ' is-on' : ''}`} onClick={() => setSel(m.id)}>
              <MonsterArt species={m.species} stage={m.stage} size={84} />
              <span>{m.nickname || m.name}</span>
              <span className="kd-small">
                Lv.{m.level} {m.isPartner && '💛'}
                {m.partySlot >= 0 && '⚔️'}
              </span>
            </button>
          ))}
        </div>
        {current && (
          <section className={`kd-card kd-monster-detail type-${current.type}`}>
            <MonsterArt species={current.species} stage={current.stage} size={190} />
            <h2>
              {current.nickname || current.name} <span className="kd-type-badge">{typeName[current.type]}</span>
            </h2>
            {current.nickname && <p className="kd-muted">{current.name}</p>}
            <p>
              {ui.level} {current.level}
            </p>
            <div className="kd-progress is-thin" aria-label="けいけんち">
              <div className="kd-progress-bar" style={{ width: `${(100 * current.exp) / current.expToNext}%` }} />
            </div>
            <table className="kd-stats">
              <tbody>
                <tr>
                  <th>HP</th>
                  <td>{current.stats.hp}</td>
                  <th>{ui.statAtk}</th>
                  <td>{current.stats.atk}</td>
                </tr>
                <tr>
                  <th>{ui.statDef}</th>
                  <td>{current.stats.def}</td>
                  <th>{ui.statSpd}</th>
                  <td>{current.stats.spd}</td>
                </tr>
              </tbody>
            </table>
            <p className="kd-small">
              {ui.skillOf(current.skillName)}
              {current.bonus > 0 && (
                <>
                  <br />
                  {ui.goldBonus(gd.data.types[current.type]?.radicalLabel ?? '', g.goldByType[current.type] ?? 0, Math.round(current.bonus * 100))}
                </>
              )}
            </p>
            <div className="kd-row is-wrap">
              {!current.isPartner && (
                <button type="button" className="kd-btn is-sub" onClick={() => act(() => put('/kid/partner', { id: current.id }))}>
                  💛 {ui.setPartner}
                </button>
              )}
              <button type="button" className="kd-btn is-sub" onClick={() => toggleParty(current)}>
                ⚔️ {current.partySlot >= 0 ? ui.outParty : ui.inParty}
              </button>
              <button type="button" className="kd-btn is-sub" onClick={() => setNaming(current)}>
                ✏️ {ui.nickname}
              </button>
              {foods.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className="kd-btn is-fun"
                  onClick={() =>
                    act(async () => {
                      const r = await post<{ events: { type: string; params?: Record<string, unknown> }[] }>(`/kid/monsters/${current.id}/feed`, { item: f.id });
                      r.events.forEach((e) => {
                        const t = eventText(e);
                        if (t) toast(t, 'good');
                      });
                    })
                  }
                >
                  🍙 {f.name}（{g.inventory[f.id]}）
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
      {naming && (
        <KanaKeyboard
          initial={naming.nickname}
          onCancel={() => setNaming(null)}
          onDone={(v) => {
            const id = naming.id;
            setNaming(null);
            void act(() => put(`/kid/monsters/${id}/nickname`, { name: v }));
          }}
        />
      )}
    </div>
  );
}
