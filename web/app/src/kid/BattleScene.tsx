import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { BattleState, Command, Fighter, LogEntry, TypeId } from '@kd/battle';
import { MonsterArt } from '../components/Art';
import type { AllGameData } from '../lib/gamedata';
import type { SoundName } from '../lib/sound';
import { useKidText } from '../text/KidTextContext';

/**
 * Animated battle: the engine resolves a whole turn at once, and this component replays its log
 * one action at a time (lunge → effect → hit flash → damage number → HP drain), then reports the
 * settled state. Commands are locked while the turn is playing.
 */

const TYPE_CHAR: Record<TypeId, string> = { moku: '木', hi: '火', do: '土', kin: '金', sui: '水' };
const TYPE_PARTICLE: Record<TypeId, string[]> = {
  moku: ['🍃', '🌿', '🍀'],
  hi: ['🔥', '💥', '🔥'],
  do: ['🪨', '💫', '🪨'],
  kin: ['✨', '⭐', '💎'],
  sui: ['💧', '🫧', '💦'],
};
const TYPE_COLOR: Record<TypeId, string> = { moku: '#5fd16b', hi: '#ff7043', do: '#c9955c', kin: '#ffd54a', sui: '#4fc3f7' };

type FighterAnim = 'enter' | 'boss-enter' | 'lunge' | 'cast' | 'hurt' | 'dodge' | 'faint' | 'switch-in' | 'flee' | '';

interface Fx {
  id: number;
  key: string; // fighter key
  kind: 'dmg' | 'text' | 'slash' | 'burst' | 'heal';
  text?: string;
  strong?: boolean;
  type?: TypeId;
}

interface Props {
  g: AllGameData;
  state: BattleState;
  floor: number;
  /** characters the child knows well, used for the kanji magic */
  magicChars: string[];
  onCommand: (c: Command) => void;
  onSettled: (s: BattleState) => void;
  sound: (n: SoundName) => void;
}

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function BattleScene({ g, state, floor, magicChars, onCommand, onSettled, sound }: Props) {
  const { ui, typeName, battleLine } = useKidText();
  const all = [...state.party, ...state.enemies];
  // what is on screen (lags behind `state` while the turn plays)
  const [hp, setHp] = useState<Record<string, number>>(() => Object.fromEntries(all.map((f) => [f.key, f.hp])));
  const [activeKey, setActiveKey] = useState(state.party[state.active].key);
  const [anim, setAnim] = useState<Record<string, FighterAnim>>(() => Object.fromEntries(state.enemies.map((e) => [e.key, e.boss ? 'boss-enter' : 'enter'])));
  const [fx, setFx] = useState<Fx[]>([]);
  const [line, setLine] = useState(state.enemies.some((e) => e.boss) ? ui.bossAppears : ui.enemyAppears);
  const [banner, setBanner] = useState<{ text: string; kind: 'strong' | 'weak' | 'win' | 'lose' | 'boss' } | null>(null);
  const [magic, setMagic] = useState<{ char: string; type: TypeId } | null>(null);
  const [shake, setShake] = useState<'' | 'small' | 'big'>('');
  const [flash, setFlash] = useState<'' | 'white' | 'red'>('');
  const [busy, setBusy] = useState(true);
  const [swap, setSwap] = useState(false);
  const shown = useRef<BattleState>(state);
  const fxId = useRef(0);
  const alive = useRef(true);
  const speed = reduced() ? 0.5 : 1;
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms * speed));

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const addFx = (f: Omit<Fx, 'id'>, ms = 1100) => {
    const id = ++fxId.current;
    setFx((xs) => [...xs, { ...f, id }]);
    setTimeout(() => alive.current && setFx((xs) => xs.filter((x) => x.id !== id)), ms * speed);
  };
  const setA = (key: string | undefined, a: FighterAnim) => key && setAnim((m) => ({ ...m, [key]: a }));
  const doShake = (k: 'small' | 'big') => {
    setShake(k);
    setTimeout(() => alive.current && setShake(''), (k === 'big' ? 500 : 300) * speed);
  };
  const doFlash = (k: 'white' | 'red') => {
    setFlash(k);
    setTimeout(() => alive.current && setFlash(''), 220 * speed);
  };

  // intro
  useEffect(() => {
    const boss = state.enemies.some((e) => e.boss);
    void (async () => {
      if (boss) {
        sound('boss');
        doFlash('red');
        doShake('big');
        setBanner({ text: ui.bossAppears, kind: 'boss' });
        await wait(1500);
        if (!alive.current) return;
        setBanner(null);
      } else {
        sound('appear');
        await wait(800);
      }
      if (!alive.current) return;
      setAnim({});
      setBusy(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fighterOf = (s: BattleState, key?: string): Fighter | undefined => [...s.party, ...s.enemies].find((f) => f.key === key);

  const playEntry = async (s: BattleState, l: LogEntry) => {
    setLine(battleLine(l));
    if (l.action === 'switch') {
      sound('switch');
      setActiveKey(l.whoKey ?? activeKey);
      setA(l.whoKey, 'switch-in');
      await wait(650);
      setA(l.whoKey, '');
      return;
    }
    if (l.action === 'run') {
      if (l.miss) {
        sound('miss');
        addFx({ key: l.whoKey ?? '', kind: 'text', text: ui.runFail });
        await wait(800);
      } else {
        sound('switch');
        setA(l.whoKey, 'flee');
        await wait(700);
      }
      return;
    }
    const att = fighterOf(s, l.whoKey);
    const def = fighterOf(s, l.targetKey);
    const type = (att?.type ?? 'moku') as TypeId;
    // wind-up
    if (l.action === 'magic') {
      const char = magicChars.length ? magicChars[Math.floor(Math.random() * magicChars.length)] : TYPE_CHAR[type];
      setLine(ui.magicCast(char));
      setA(l.whoKey, 'cast');
      sound('magic');
      setMagic({ char, type });
      await wait(950);
      setMagic(null);
      doFlash('white');
    } else if (l.action === 'skill') {
      setLine(`${ui.skillCast(att?.skillName ?? ui.skill)}`);
      setA(l.whoKey, 'cast');
      sound('skill');
      await wait(380);
      setA(l.whoKey, 'lunge');
      await wait(160);
    } else {
      setA(l.whoKey, 'lunge');
      await wait(220);
    }
    if (!alive.current) return;
    // impact
    if (l.miss) {
      sound('miss');
      setA(l.targetKey, 'dodge');
      addFx({ key: l.targetKey ?? '', kind: 'text', text: ui.missText });
      await wait(700);
    } else if (def) {
      if (l.action === 'attack') {
        addFx({ key: def.key, kind: 'slash' }, 450);
        sound(l.effective === 'strong' ? 'crit' : 'slash');
      } else {
        addFx({ key: def.key, kind: 'burst', type }, 1000);
        if (l.effective === 'strong') sound('crit');
      }
      setA(def.key, 'hurt');
      addFx({ key: def.key, kind: 'dmg', text: String(l.damage ?? 0), strong: l.effective === 'strong' }, 1200);
      setHp((h) => ({ ...h, [def.key]: Math.max(0, (h[def.key] ?? def.maxHp) - (l.damage ?? 0)) }));
      if (l.effective === 'strong') {
        doShake('big');
        setBanner({ text: ui.effStrong, kind: 'strong' });
      } else {
        doShake('small');
        if (l.effective === 'weak') addFx({ key: def.key, kind: 'text', text: ui.effWeak }, 1000);
      }
      if (!def.enemy) doFlash('red');
      await wait(l.effective === 'strong' ? 900 : 650);
      setBanner(null);
      if (l.fainted) {
        sound('faint');
        setA(def.key, 'faint');
        addFx({ key: def.key, kind: 'burst', type: 'kin' }, 900);
        await wait(700);
      }
    }
    setA(l.whoKey, '');
    if (def && !l.fainted) setA(def.key, '');
    await wait(150);
  };

  // replay a new turn
  useEffect(() => {
    if (state === shown.current) return;
    const s = state;
    shown.current = s;
    setBusy(true);
    void (async () => {
      for (const l of s.log) {
        if (!alive.current) return;
        await playEntry(s, l);
      }
      if (!alive.current) return;
      // make sure the screen matches the engine
      setHp(Object.fromEntries([...s.party, ...s.enemies].map((f) => [f.key, f.hp])));
      setActiveKey(s.party[s.active].key);
      if (s.outcome === 'won') {
        sound('win');
        setBanner({ text: ui.winBig, kind: 'win' });
        await wait(1700);
      } else if (s.outcome === 'lost') {
        sound('lose');
        setBanner({ text: ui.lost, kind: 'lose' });
        await wait(1800);
      } else if (s.outcome === 'fled') {
        await wait(300);
      }
      if (!alive.current) return;
      if (s.outcome !== 'ongoing') {
        onSettled(s);
        return;
      }
      setLine('');
      setBusy(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const me = state.party.find((p) => p.key === activeKey) ?? state.party[state.active];
  const canMagic = state.mana >= g.battle.dungeon.magic.manaCost;
  const isBoss = state.enemies.some((e) => e.boss);
  const depth = Math.min(1, floor / 30);
  const sceneStyle = { '--depth': depth } as CSSProperties;

  const fighterView = (f: Fighter, size: number, flip: boolean) => {
    const h = hp[f.key] ?? f.hp;
    const down = h <= 0;
    const a = anim[f.key] ?? '';
    return (
      <div key={f.key} className={`kd-bf${f.enemy ? ' is-enemy' : ' is-ally'}${f.boss ? ' is-boss' : ''}${down && a !== 'faint' ? ' is-down' : ''}`}>
        <div className="kd-bf-stage">
          <div className={`kd-bf-art anim-${a || 'idle'}`} style={{ '--type': TYPE_COLOR[f.type as TypeId] } as CSSProperties}>
            <MonsterArt species={f.species} stage={f.stage} size={size} flip={flip} faded={down} />
          </div>
          <div className="kd-bf-shadow" />
          {fx
            .filter((x) => x.key === f.key)
            .map((x) =>
              x.kind === 'dmg' ? (
                <span key={x.id} className={`kd-fx-dmg${x.strong ? ' is-strong' : ''}${f.enemy ? '' : ' is-ally'}`}>
                  {x.text}
                </span>
              ) : x.kind === 'text' ? (
                <span key={x.id} className="kd-fx-text">
                  {x.text}
                </span>
              ) : x.kind === 'slash' ? (
                <span key={x.id} className="kd-fx-slash" aria-hidden="true" />
              ) : (
                <span key={x.id} className="kd-fx-burst" aria-hidden="true" style={{ '--type': TYPE_COLOR[x.type ?? 'kin'] } as CSSProperties}>
                  <i className="kd-fx-ring" />
                  {Array.from({ length: 10 }, (_, i) => (
                    <i key={i} className="kd-fx-p" style={{ '--a': `${i * 36 + (x.id % 7) * 5}deg`, '--d': `${70 + ((i * 37) % 50)}px` } as CSSProperties}>
                      {TYPE_PARTICLE[x.type ?? 'kin'][i % 3]}
                    </i>
                  ))}
                </span>
              ),
            )}
        </div>
        <div className="kd-bf-plate">
          <div className="kd-bf-name">
            {f.name} <span className="kd-muted">Lv.{f.level}</span> <span className={`kd-type-badge type-${f.type}`}>{typeName[f.type]}</span>
          </div>
          <BattleHp hp={h} max={f.maxHp} />
        </div>
      </div>
    );
  };

  return (
    <div className={`kd-battle2${isBoss ? ' is-boss' : ''}${shake ? ` shake-${shake}` : ''}`} style={sceneStyle}>
      <div className="kd-arena">
        <div className="kd-arena-bg" aria-hidden="true">
          <i className="kd-arena-torch is-left" />
          <i className="kd-arena-torch is-right" />
        </div>
        <div className="kd-arena-enemies">{state.enemies.map((e) => fighterView(e, e.boss ? 220 : state.enemies.length > 2 ? 130 : 160, true))}</div>
        <div className="kd-arena-ally">{fighterView(me, 180, false)}</div>
        {state.enemies.length > 1 && state.outcome === 'ongoing' && !busy && (
          <div className="kd-aim-row">
            {state.enemies.map((e, i) =>
              (hp[e.key] ?? e.hp) > 0 ? (
                <button key={e.key} type="button" className="kd-btn is-soft is-small" onClick={() => onCommand({ kind: 'attack', target: i })}>
                  🎯 {e.name}
                </button>
              ) : null,
            )}
          </div>
        )}
        {magic && (
          <div className="kd-magic-overlay" aria-hidden="true" style={{ '--type': TYPE_COLOR[magic.type] } as CSSProperties}>
            <span className="kd-magic-circle" />
            <span className="kd-magic-char">{magic.char}</span>
          </div>
        )}
        {banner && <div className={`kd-battle-banner is-${banner.kind}`}>{banner.text}</div>}
        {banner?.kind === 'win' && (
          <div className="kd-win-stars" aria-hidden="true">
            {Array.from({ length: 18 }, (_, i) => (
              <i key={i} style={{ '--x': `${(i * 53) % 100}%`, '--delay': `${(i % 6) * 0.08}s` } as CSSProperties}>
                {i % 3 === 0 ? '⭐' : i % 3 === 1 ? '✨' : '🌟'}
              </i>
            ))}
          </div>
        )}
        {flash && <div className={`kd-flash is-${flash}`} aria-hidden="true" />}
      </div>
      <div className="kd-battle-msg" aria-live="polite">
        {line || ' '}
      </div>
      {state.outcome === 'ongoing' && !swap && (
        <div className="kd-commands">
          <button type="button" className="kd-btn is-main" disabled={busy} onClick={() => onCommand({ kind: 'attack' })}>
            ⚔️ {ui.attack}
          </button>
          <button type="button" className="kd-btn is-sub" disabled={busy || me.cooldown > 0} onClick={() => onCommand({ kind: 'skill' })}>
            💥 {ui.skill}: {me.skillName}
            {me.cooldown > 0 ? ui.cooldown(me.cooldown) : ''}
          </button>
          <button type="button" className="kd-btn is-magic" disabled={busy || !canMagic} onClick={() => onCommand({ kind: 'magic' })}>
            ✨ {ui.magic}（{state.mana}）
          </button>
          <button type="button" className="kd-btn is-sub" disabled={busy || state.party.filter((p) => p.hp > 0).length < 2} onClick={() => setSwap(true)}>
            🔁 {ui.swap}
          </button>
          <button type="button" className="kd-btn is-soft" disabled={busy} onClick={() => onCommand({ kind: 'run' })}>
            🏃 {ui.run}
          </button>
        </div>
      )}
      {swap && (
        <div className="kd-commands">
          {state.party.map((p, i) => (
            <button
              key={p.key}
              type="button"
              className="kd-btn is-sub"
              disabled={p.hp === 0 || i === state.active}
              onClick={() => {
                setSwap(false);
                onCommand({ kind: 'switch', to: i });
              }}
            >
              {p.name}（{p.hp}）
            </button>
          ))}
          <button type="button" className="kd-btn is-soft" onClick={() => setSwap(false)}>
            {ui.back}
          </button>
        </div>
      )}
    </div>
  );
}

/** HP bar with a lagging "damage trail" so hits are easy to see. */
function BattleHp({ hp, max }: { hp: number; max: number }) {
  const pct = (100 * hp) / Math.max(1, max);
  return (
    <div className="kd-bhp" aria-label={`HP ${hp}/${max}`}>
      <div className="kd-bhp-bar">
        <div className="kd-bhp-trail" style={{ width: `${pct}%` }} />
        <div className={`kd-bhp-fill${pct < 25 ? ' is-low' : pct < 50 ? ' is-mid' : ''}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="kd-bhp-num">
        {hp}/{max}
      </span>
    </div>
  );
}
