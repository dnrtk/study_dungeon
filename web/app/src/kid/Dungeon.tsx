import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { act, battleRewards, generateFloor, startBattle, type BattleState, type Command, type Fighter, type Floor, type TypeId } from '@kd/battle';
import { ApiError, get, post, type CardView, type FloorResult, type GameView, type MonsterView, type RunStart } from '../api';
import { BattleScene } from './BattleScene';
import { bgmEnabled, setBgm, setBgmEnabled } from '../lib/bgm';
import { useBackHandler, useKid } from './KidShell';
import { PageHead } from './PageHead';
import { useKidText } from '../text/KidTextContext';
import { MonsterArt } from '../components/Art';
import { useGameData } from '../lib/gamedata';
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

/** ダンジョン (5.4): floors of 3–5 rooms, turn-based battles, bosses every 5 floors. */
export function Dungeon() {
  const { today, setMode, refresh, sound, left } = useKid();
  const { ui, reasonText, eventText } = useKidText();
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
  const [leaving, setLeaving] = useState(false);
  const sending = useRef(false);
  useBackHandler(run && !ended ? () => setLeaving(true) : null);
  useEffect(() => setMode(run ? 'fun' : 'idle'), [setMode, run]);
  const cards = useQuery({ queryKey: ['cards'], queryFn: () => get<{ cards: CardView[] }>('/kid/cards'), staleTime: 60_000 });
  const magicChars = (() => {
    const cs = cards.data?.cards ?? [];
    const strong = cs.filter((c) => c.rank === 'gold' || c.rank === 'legend' || c.rank === 'silver').map((c) => c.char);
    return strong.length ? strong : cs.filter((c) => c.rank !== 'silhouette').map((c) => c.char);
  })();
  const [music, setMusic] = useState(bgmEnabled());

  // BGM: only while walking the dungeon or fighting (fun time)
  const track = !today.prefs.sound || !music || !run || ended ? null : battle ? (battle.enemies.some((e) => e.boss) ? 'boss' : 'battle') : 'dungeon';
  useEffect(() => setBgm(track), [track]);
  useEffect(() => () => setBgm(null), []);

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
      setLeaving(false);
      tally.current = emptyTally();
      setMsg(ui.floor(start));
    } catch (e) {
      toast(e instanceof ApiError ? reasonText[e.code] ?? ui.error : ui.error, 'warn');
    }
  };

  async function submitFloor(outcome: 'cleared' | 'wiped' | 'quit' | 'timeup') {
    if (!run || !floor || sending.current) return;
    sending.current = true;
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
        setEnded(outcome === 'wiped' ? ui.lost : outcome === 'timeup' || timeUp ? ui.timeUpFun : ui.seeYou);
        void gq.refetch();
      }
    } catch (e) {
      setEnded(e instanceof ApiError ? reasonText[e.code] ?? ui.timeUpFun : ui.error);
    } finally {
      sending.current = false;
    }
  }

  // 勝敗が決まった後の演出中は、報酬を取りこぼさないよう settle を待つ
  const settling = battle !== null && battle.outcome !== 'ongoing';
  const leave = () => {
    if (settling || sending.current) return;
    if (battle) {
      tally.current.manaUsed += battle.manaUsed;
      setBattle(null);
    }
    setLeaving(false);
    void submitFloor('quit');
  };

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
        setMsg(r.kind === 'boss' ? ui.bossAppears : ui.enemyAppears);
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
        setMsg(ui.springHealed(ui.spring));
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
    setBattle(s);
    setTick(tick + 1);
  };

  // called by the battle scene after the last animation of the battle
  const settle = (s: BattleState) => {
    tally.current.manaUsed += s.manaUsed;
    setMana(s.mana);
    setParty(s.party.map((p) => ({ ...p, cooldown: 0 })));
    setBattle(null);
    if (s.outcome === 'won') {
      const r = battleRewards(s.enemies, g.battle);
      tally.current.coins += r.coins;
      tally.current.exp += r.exp;
      setMsg(`${ui.win} 🪙${r.coins} ⭐${r.exp}`);
      const wasBoss = floor?.rooms[room]?.kind === 'boss';
      if (wasBoss) void submitFloor('cleared');
      else if (timeUp) void submitFloor('timeup');
    } else if (s.outcome === 'lost') {
      void submitFloor('wiped');
    } else {
      setMsg(ui.fled);
      if (timeUp) void submitFloor('timeup');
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
        <PageHead icon="⚔️" title={ui.dungeon} />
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
                  <Link to="/kid/monsters">{ui.monsters}</Link>{ui.needParty}
                </p>
              )}
            </div>
            <p className="kd-muted">
              {ui.deepest(gv.deepest, gv.mana)}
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
        <button
          type="button"
          className={`kd-icon-btn kd-bgm-btn${music ? ' is-on' : ''}`}
          aria-pressed={music}
          aria-label={ui.bgm}
          onClick={() => {
            setBgmEnabled(!music);
            setMusic(!music);
          }}
        >
          {music ? '🎵' : '🔇'}
        </button>
      </div>
      {battle ? (
        <BattleScene key={`${floor!.floor}-${room}`} g={g} state={battle} floor={floor!.floor} magicChars={magicChars} onCommand={onCommand} onSettled={settle} sound={sound} />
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
                {ui.advance}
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
      {leaving && (
        <div className="kd-overlay" role="dialog" aria-modal="true" aria-labelledby="kd-leave-title">
          <div className="kd-dialog">
            <h2 id="kd-leave-title">{ui.leaveTitle}</h2>
            <p>{ui.leaveBody}</p>
            <div className="kd-row is-wrap">
              <button type="button" className="kd-btn is-sub" disabled={settling} onClick={leave}>
                {ui.back}
              </button>
              <button type="button" className="kd-btn is-main" autoFocus onClick={() => setLeaving(false)}>
                {ui.leaveStay}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
