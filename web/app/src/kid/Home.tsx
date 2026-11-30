import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { post, type MonsterView } from '../api';
import { useKid } from './KidShell';
import { useKidText } from '../text/KidTextContext';
import { EggArt, MonsterArt } from '../components/Art';
import { useGameData } from '../lib/gamedata';

function StarterChooser() {
  const { refresh, sound } = useKid();
  const { ui, typeName } = useKidText();
  const { data } = useGameData();
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  return (
    <section className="kd-card kd-starter">
      <h2>{ui.chooseStarter}</h2>
      <div className="kd-starter-grid">
        {Object.entries(data.starters).map(([type, id]) => (
          <button
            type="button"
            key={type}
            className={`kd-starter-btn type-${type}`}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              sound('fanfare');
              await post('/kid/starter', { type });
              await refresh();
            }}
          >
            <MonsterArt species={id} stage={0} size={110} />
            <span className="kd-starter-name">{data.byId[id].names[0]}</span>
            <span className="kd-type-badge">{typeName[type]}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function Partner({ m, line, mood }: { m: MonsterView | null; line?: string; mood?: 'happy' | 'cheer' | 'idle' }) {
  if (!m) return null;
  return (
    <div className={`kd-partner is-${mood ?? 'idle'}`}>
      {line && (
        <div className="kd-bubble" role="status" aria-live="polite">
          {line}
        </div>
      )}
      <MonsterArt species={m.species} stage={m.stage} size={120} />
      <div className="kd-partner-name">
        {m.nickname || m.name} <span className="kd-muted">Lv.{m.level}</span>
      </div>
    </div>
  );
}

export function KidHome() {
  const { today, refresh, setMode, sound } = useKid();
  const { ui, partnerLines, reasonText, typeName } = useKidText();
  const nav = useNavigate();
  const [hatched, setHatched] = useState<MonsterView | null>(null);
  const [line, setLine] = useState(partnerLines.idle[0]);
  useEffect(() => setMode('idle'), [setMode]);
  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const st = today.status;
  const p = today.progress;
  const funOpen = st.fun.open;
  return (
    <div className="kd-home">
      {today.needsStarter && <StarterChooser />}
      {!today.needsStarter && (
        <div className="kd-home-grid">
          <section className="kd-card kd-home-partner" onClick={() => setLine(partnerLines.idle[Math.floor(Math.random() * partnerLines.idle.length)])}>
            <Partner m={today.partner} line={line} />
          </section>

          <section className="kd-card kd-quest-card">
            <h2>{ui.quest}</h2>
            <div className="kd-progress" role="progressbar" aria-valuemin={0} aria-valuemax={p.target} aria-valuenow={p.done} aria-label={ui.quest}>
              <div className="kd-progress-bar" style={{ width: `${p.target ? (100 * p.done) / p.target : 0}%` }} />
              <span className="kd-progress-text">
                {p.done} / {p.target}
              </span>
            </div>
            {!st.study.open ? (
              <p className="kd-note">{reasonText[st.study.reason ?? ''] ?? ui.timeUpStudy}</p>
            ) : (
              <button
                type="button"
                className="kd-btn is-main is-big"
                onClick={() => {
                  sound('tap');
                  nav('/kid/quest');
                }}
              >
                {p.achieved ? ui.questMore : ui.questStart}
              </button>
            )}
            {p.achieved && <p className="kd-done-badge">⭐ {ui.questDone}</p>}
          </section>

          <section className="kd-card kd-fun-card">
            <h2>{ui.play}</h2>
            {funOpen ? (
              <div className="kd-fun-buttons">
                <Link to="/kid/dungeon" className="kd-btn is-fun is-big">
                  ⚔️ {ui.dungeon}
                </Link>
                <Link to="/kid/monsters" className="kd-btn is-fun">
                  🏠 {ui.monsters}
                </Link>
                <Link to="/kid/shop" className="kd-btn is-fun">
                  🛒 {ui.shop}
                </Link>
              </div>
            ) : (
              <p className="kd-note">🔒 {reasonText[st.fun.reason ?? 'fun_locked']}</p>
            )}
          </section>

          <section className="kd-card kd-cards-card">
            <h2>{ui.cards}</h2>
            <p className="kd-muted">
              {ui.cardStats(today.counts.mastered ?? 0, (today.counts.review ?? 0) + (today.counts.learning ?? 0))}
            </p>
            <Link to="/kid/cards" className="kd-btn is-sub">
              📖 {ui.openCards}
            </Link>
          </section>

          {today.eggs.length > 0 && (
            <section className="kd-card kd-eggs-card">
              <h2>{ui.eggs}</h2>
              <div className="kd-eggs">
                {today.eggs.map((e) => (
                  <div key={e.id} className={`kd-egg${e.ready ? ' is-ready' : ''}`}>
                    <EggArt type={e.type} rare={e.rare} progress={e.steps / e.stepsNeeded} size={84} />
                    <span className="kd-type-badge">{typeName[e.type]}</span>
                    {e.ready ? (
                      <button
                        type="button"
                        className="kd-btn is-main"
                        onClick={async () => {
                          sound('egg');
                          const m = await post<MonsterView>(`/kid/eggs/${e.id}/hatch`);
                          setHatched(m);
                          await refresh();
                        }}
                      >
                        {ui.hatch}
                      </button>
                    ) : (
                      <span className="kd-muted kd-small">{ui.eggSteps(e.steps, e.stepsNeeded)}</span>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
      {hatched && (
        <div className="kd-overlay" role="dialog" aria-modal="true" onClick={() => setHatched(null)}>
          <div className="kd-celebrate">
            <MonsterArt species={hatched.species} stage={0} size={200} className="kd-pop" />
            <h2>{ui.hatched(hatched.name)}</h2>
            <button type="button" className="kd-btn is-main">
              {ui.hooray}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
