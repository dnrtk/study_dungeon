import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { act, battleRewards, generateFloor, startBattle, type BattleState, type Command, type Fighter, type Floor, type TypeId } from '@kd/battle';
import { ApiError, get, post, type FloorResult, type GameView, type MonsterView, type RunStart } from '../api';
import { useKid } from './KidShell';
import { eventText, reasonText, typeName, ui } from '../text/kid';
import { MonsterArt } from '../components/Art';
import { useGameData, type AllGameData } from '../lib/gamedata';
import { useToast } from '../components/Toast';

const ROOM_ICON: Record<string, string> = { enemy: '⚔️', treasure: '🎁', spring: '⛲', empty: '・', stairs: '🪜', boss: '👑' };

function toFighter(m: MonsterView): Fighter {
  return {
    key: `m${m.id}`,
    monsterId: m.id,
    species: m.species,
    name: m.nickname || m.name,
    type: m.type as TypeId,
    level: m.level,
    stage: m.stage,
    maxHp: m.stats.hp,
    hp: m.stats.hp,
    atk: m.stats.atk,
    def: m.stats.def,
    spd: m.stats.spd,
    skillName: m.skillName,
    skillPower: m.skillPower,
    cooldown: 0,
    enemy: false,
  };
}

function HpBar({ f }: { f: Fighter }) {
  const pct = (100 * f.hp) / Math.max(1, f.maxHp);
  return (
    <div className="kd-hp" aria-label={`${f.name} HP ${f.hp}/${f.maxHp}`}>
      <div className="kd-hp-bar">
        <div className={pct < 30 ? 'is-low' : ''} style={{ width: `${pct}%` }} />
      </div>
      <span className="kd-small">
        {f.hp}/{f.maxHp}
      </span>
    </div>
  );
}

interface Tally {
  coins: number;
  exp: number;
  manaUsed: number;
  itemsFound: Record<string, number>;
  itemsUsed: Record<string, number>;
}
const emptyTally = (): Tally => ({ coins: 0, exp: 0, manaUsed: 0, itemsFound: {}, itemsUsed: {} });

function logLine(l: BattleState['log'][number]): string {
  if (l.action === 'switch') return `${l.who} が でてきた！`;
  if (l.action === 'run') return l.miss ? 'にげられなかった！' : 'うまく にげた！';
  if (l.miss) return `${l.who} の わざは はずれた`;
  const what = l.action === 'magic' ? 'かんじまほう' : l.action === 'skill' ? 'わざ' : 'こうげき';
  let s = `${l.who} の ${what}！ ${l.target} に ${l.damage}`;
  if (l.effective === 'strong') s += ' こうかは ばつぐん！';
  if (l.effective === 'weak') s += ' いまひとつ…';
  if (l.fainted) s += ` ${l.fainted} は たおれた`;
  return s;
}

function Battle({ g, state, onCommand }: { g: AllGameData; state: BattleState; onCommand: (c: Command) => void }) {
  const [swap, setSwap] = useState(false);
  const me = state.party[state.active];
  const canMagic = state.mana >= g.battle.dungeon.magic.manaCost;
  return (
    <div className="kd-battle">
      <div className="kd-battle-field">
        <div className="kd-battle-enemies">
          {state.enemies.map((e, i) => (
            <div key={e.key} className={`kd-fighter${e.hp === 0 ? ' is-down' : ''}${e.boss ? ' is-boss' : ''}`}>
              <MonsterArt species={e.species} stage={e.stage} size={e.boss ? 170 : 120} flip faded={e.hp === 0} />
              <div className="kd-small">
                {e.name} Lv.{e.level} <span className="kd-type-badge">{typeName[e.type]}</span>
              </div>
              <HpBar f={e} />
              {state.outcome === 'ongoing' && e.hp > 0 && state.enemies.length > 1 && (
                <button type="button" className="kd-btn is-soft is-small" onClick={() => onCommand({ kind: 'attack', target: i })}>
                  ねらう
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="kd-battle-me">
          <div className="kd-fighter">
            <MonsterArt species={me.species} stage={me.stage} size={140} />
            <div className="kd-small">
              {me.name} Lv.{me.level} <span className="kd-type-badge">{typeName[me.type]}</span>
            </div>
            <HpBar f={me} />
          </div>
        </div>
      </div>
      <div className="kd-battle-log" aria-live="polite">
        {state.log.map((l, i) => (
          <p key={i}>{logLine(l)}</p>
        ))}
      </div>
      {state.outcome === 'ongoing' && !swap && (
        <div className="kd-commands">
          <button type="button" className="kd-btn is-main" onClick={() => onCommand({ kind: 'attack' })}>
            {ui.attack}
          </button>
          <button type="button" className="kd-btn is-sub" disabled={me.cooldown > 0} onClick={() => onCommand({ kind: 'skill' })}>
            {ui.skill}: {me.skillName}
            {me.cooldown > 0 ? `（あと${me.cooldown}）` : ''}
          </button>
          <button type="button" className="kd-btn is-magic" disabled={!canMagic} onClick={() => onCommand({ kind: 'magic' })}>
            ✨ {ui.magic}（{state.mana}）
          </button>
          <button type="button" className="kd-btn is-sub" disabled={state.party.filter((p) => p.hp > 0).length < 2} onClick={() => setSwap(true)}>
            {ui.swap}
          </button>
          <button type="button" className="kd-btn is-soft" onClick={() => onCommand({ kind: 'run' })}>
            {ui.run}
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
            もどる
          </button>
        </div>
      )}
    </div>
  );
}

/** ダンジョン (5.4): floors of 3–5 rooms, turn-based battles, bosses every 5 floors. */
export function Dungeon() {
  const { today, setMode, refresh, sound, left } = useKid();
  const nav = useNavigate();
  const toast = useToast();
  const gd = useGameData();
  const gq = useQuery({ queryKey: ['game'], queryFn: () => get<GameView>('/kid/game') });
  const [run, setRun] = useState<RunStart | null>(null);
  const [floor, setFloor] = useState<Floor | null>(null);
  const [room, setRoom] = useState(-1);
  const [party, setParty] = useState<Fighter[]>([]);
  const [mana, setMana] = useState(0);
  const [inv, setInv] = useState<Record<string, number>>({});
  const [battle, setBattle] = useState<BattleState | null>(null);
  const [msg, setMsg] = useState('');
  const [ended, setEnded] = useState<string | null>(null);
  const tally = useRef<Tally>(emptyTally());
  const [tick, setTick] = useState(0);
  useEffect(() => setMode(run ? 'fun' : 'idle'), [setMode, run]);

  const timeUp = left.fun !== null && left.fun <= 0 && !today.status.fun.special;

  // time ran out while walking the map → stop at once (battles finish first)
  useEffect(() => {
    if (run && floor && !battle && timeUp && !ended) void submitFloor('timeup');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeUp, battle, run, floor, ended]);

  if (!gd.data || !gq.data) return <div className="kd-loading">{ui.loading}</div>;
  const g = gd.data;

  const begin = async (start: number) => {
    try {
      const r = await post<RunStart>('/kid/dungeon/runs', { startFloor: start });
      sound('fanfare');
      setRun(r);
      setParty(r.party.map(toFighter));
      setMana(r.mana);
      setInv(r.inventory);
      setFloor(generateFloor(r.seed, start, g.battle));
      setRoom(-1);
      setEnded(null);
      tally.current = emptyTally();
      setMsg(ui.floor(start));
    } catch (e) {
      toast(e instanceof ApiError ? reasonText[e.code] ?? ui.error : ui.error, 'warn');
    }
  };

  async function submitFloor(outcome: 'cleared' | 'wiped' | 'quit' | 'timeup') {
    if (!run || !floor) return;
    const t = tally.current;
    try {
      const r = await post<FloorResult>(`/kid/dungeon/runs/${run.runId}/floors`, { floor: floor.floor, outcome, ...t });
      r.events.forEach((e) => {
        const s = eventText(e);
        if (s) toast(s, 'good');
      });
      tally.current = emptyTally();
      void refresh();
      if (outcome === 'cleared' && !timeUp) {
        const next = generateFloor(run.seed, r.nextFloor, g.battle);
        setFloor(next);
        setRoom(-1);
        setMsg(ui.floor(r.nextFloor));
        sound('win');
      } else {
        setEnded(outcome === 'wiped' ? ui.lost : outcome === 'timeup' || timeUp ? ui.timeUpFun : 'またね！');
        void gq.refetch();
      }
    } catch (e) {
      setEnded(e instanceof ApiError ? reasonText[e.code] ?? ui.timeUpFun : ui.error);
    }
  }

  const enterNext = () => {
    if (!floor) return;
    const i = room + 1;
    const r = floor.rooms[i];
    setRoom(i);
    sound('tap');
    switch (r.kind) {
      case 'enemy':
      case 'boss':
        setBattle(startBattle(party, r.enemies!, mana, (run!.seed ^ (floor.floor * 977 + i * 131)) >>> 0));
        setMsg(r.kind === 'boss' ? 'ボスが あらわれた！' : 'モンスターが あらわれた！');
        break;
      case 'treasure': {
        tally.current.coins += r.coins ?? 0;
        let text = `${ui.treasure} 🪙${r.coins}`;
        if (r.item) {
          tally.current.itemsFound[r.item] = (tally.current.itemsFound[r.item] ?? 0) + 1;
          setInv((v) => ({ ...v, [r.item!]: (v[r.item!] ?? 0) + 1 }));
          text += ` ＋ ${g.shop.find((s) => s.id === r.item)?.name ?? r.item}`;
        }
        setMsg(text);
        sound('ok');
        break;
      }
      case 'spring':
        setParty((ps) => ps.map((p) => ({ ...p, hp: p.hp > 0 ? Math.min(p.maxHp, p.hp + Math.round(p.maxHp * g.battle.dungeon.springHeal)) : p.hp })));
        setMsg(`${ui.spring}で げんきに なった！`);
        break;
      case 'stairs':
        setMsg(ui.stairs);
        void submitFloor('cleared');
        break;
      default:
        setMsg(ui.empty);
    }
  };

  const onCommand = (c: Command) => {
    if (!battle) return;
    const s = act(battle, c, g.battle);
    if (s === battle) return;
    sound(c.kind === 'magic' ? 'egg' : 'hit');
    setBattle(s);
    setTick(tick + 1);
    if (s.outcome !== 'ongoing') {
      setTimeout(() => {
        tally.current.manaUsed += s.manaUsed;
        setMana(s.mana);
        setParty(s.party.map((p) => ({ ...p, cooldown: 0 })));
        setBattle(null);
        if (s.outcome === 'won') {
          const r = battleRewards(s.enemies, g.battle);
          tally.current.coins += r.coins;
          tally.current.exp += r.exp;
          setMsg(`${ui.win} 🪙${r.coins} ⭐${r.exp}`);
          sound('win');
          const wasBoss = floor?.rooms[room]?.kind === 'boss';
          if (wasBoss) void submitFloor('cleared');
          else if (timeUp) void submitFloor('timeup');
        } else if (s.outcome === 'lost') {
          void submitFloor('wiped');
        } else {
          setMsg(ui.fled);
          if (timeUp) void submitFloor('timeup');
        }
      }, 900);
    }
  };

  const applyItem = (id: string) => {
    const it = g.shop.find((s) => s.id === id);
    if (!it || (inv[id] ?? 0) <= 0) return;
    setParty((ps) =>
      ps.map((p) => {
        if (it.kind === 'heal' && p.hp > 0) return { ...p, hp: Math.min(p.maxHp, p.hp + Math.round(p.maxHp * it.value)) };
        if (it.kind === 'revive' && p.hp === 0) return { ...p, hp: Math.round(p.maxHp * it.value) };
        return p;
      }),
    );
    setInv((v) => ({ ...v, [id]: v[id] - 1 }));
    tally.current.itemsUsed[id] = (tally.current.itemsUsed[id] ?? 0) + 1;
    sound('ok');
  };

  // ------------------------------------------------------------- town (start screen)
  if (!run || ended) {
    const gv = gq.data;
    const party0 = gv.monsters.filter((m) => m.partySlot >= 0).sort((a, b) => a.partySlot - b.partySlot);
    const open = today.status.fun.open;
    return (
      <div className="kd-dungeon-town">
        <h1>⚔️ {ui.dungeon}</h1>
        {ended && <p className="kd-big-note">{ended}</p>}
        {!open ? (
          <p className="kd-note">🔒 {reasonText[today.status.fun.reason ?? 'fun_locked']}</p>
        ) : (
          <>
            <div className="kd-party-row">
              {party0.map((m) => (
                <div key={m.id} className="kd-party-member">
                  <MonsterArt species={m.species} stage={m.stage} size={96} />
                  <span className="kd-small">
                    {m.nickname || m.name} Lv.{m.level}
                  </span>
                </div>
              ))}
              {party0.length === 0 && (
                <p>
                  <Link to="/kid/monsters">{ui.monsters}</Link>で パーティを きめてね
                </p>
              )}
            </div>
            <p className="kd-muted">
              さいこう {gv.deepest}かい ・ ✨マナ {gv.mana}
            </p>
            <div className="kd-row is-wrap">
              {gv.resume > 1 && !gv.checkpoints.includes(gv.resume) && (
                <button type="button" className="kd-btn is-main is-big" disabled={party0.length === 0} onClick={() => begin(gv.resume)}>
                  {ui.resumeFrom(gv.resume)}
                </button>
              )}
              {gv.checkpoints.map((c) => (
                <button key={c} type="button" className="kd-btn is-sub" disabled={party0.length === 0} onClick={() => begin(c)}>
                  {ui.startFrom(c)}
                </button>
              ))}
            </div>
          </>
        )}
        <button type="button" className="kd-btn is-soft" onClick={() => nav('/kid')}>
          {ui.backHome}
        </button>
      </div>
    );
  }

  // ------------------------------------------------------------- floor / battle
  return (
    <div className="kd-dungeon">
      <div className="kd-dungeon-head">
        <h2>{ui.floor(floor!.floor)}</h2>
        <div className="kd-room-path" aria-label="へや">
          {floor!.rooms.map((r, i) => (
            <span key={i} className={`kd-room${i === room ? ' is-here' : ''}${i < room ? ' is-past' : ''}`}>
              {ROOM_ICON[r.kind]}
            </span>
          ))}
        </div>
        <span className="kd-chip">✨ {battle ? battle.mana : mana}</span>
      </div>
      {battle ? (
        <Battle g={g} state={battle} onCommand={onCommand} />
      ) : (
        <div className="kd-floor">
          <p className="kd-big-note" aria-live="polite">
            {msg}
          </p>
          <div className="kd-party-row">
            {party.map((p) => (
              <div key={p.key} className={`kd-party-member${p.hp === 0 ? ' is-down' : ''}`}>
                <MonsterArt species={p.species} stage={p.stage} size={88} faded={p.hp === 0} />
                <HpBar f={p} />
              </div>
            ))}
          </div>
          <div className="kd-row is-wrap">
            {room < floor!.rooms.length - 1 && (
              <button type="button" className="kd-btn is-main is-big" onClick={enterNext}>
                すすむ ▶
              </button>
            )}
            {Object.entries(inv)
              .filter(([id, n]) => n > 0 && g.shop.find((s) => s.id === id && s.kind !== 'food'))
              .map(([id, n]) => (
                <button key={id} type="button" className="kd-btn is-sub" onClick={() => applyItem(id)}>
                  {g.shop.find((s) => s.id === id)?.name}（{n}）
                </button>
              ))}
            <button type="button" className="kd-btn is-soft" onClick={() => void submitFloor('quit')}>
              {ui.toTown}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
