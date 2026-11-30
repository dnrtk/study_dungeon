// Battle engine for the dungeon (5.4). Pure and deterministic: the same seed and the same
// commands always give the same result, which makes balancing and tests easy.
// All numbers come from content/game/*.json.

export type TypeId = 'moku' | 'hi' | 'do' | 'kin' | 'sui';

export interface Rng {
  next(): number;
  int(min: number, max: number): number;
  pick<T>(xs: T[]): T;
  state(): number;
}

export function makeRng(seed: number): Rng {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (xs) => xs[Math.floor(next() * xs.length)],
    state: () => s,
  };
}

// ------------------------------------------------------------------ data shapes

export interface SpeciesData {
  id: string;
  type: TypeId;
  rare: boolean;
  names: string[];
  stats: { hp: number; atk: number; def: number; spd: number };
  skill: { name: string; power: number };
}

export interface DungeonData {
  roomsMin: number;
  roomsMax: number;
  roomWeights: Record<'enemy' | 'treasure' | 'spring' | 'empty', number>;
  bossEvery: number;
  checkpointEvery: number;
  enemyLevel: { base: number; perFloor: number };
  enemiesPerBattle: [number, number];
  bossHpMultiplier: number;
  bossLevelBonus: number;
  treasureCoins: [number, number];
  treasureItemChance: number;
  treasureItems: string[];
  springHeal: number;
  enemyCoins: { base: number; perLevel: number };
  enemyExp: { base: number; perLevel: number };
  bossCoins: number;
  attack: { power: number; variance: number };
  skill: { cooldown: number; accuracy: number };
  magic: { manaCost: number; power: number; hitsAll: boolean };
  escapeChance: number;
  damageScale: number;
  enemyStatScale: number;
}

export interface BalanceData {
  statGrowthPerLevel: number;
  stageStatBonus: number[];
  evolveLevels: number[];
  typeStrongMultiplier: number;
  typeWeakMultiplier: number;
}

export interface EnemiesData {
  wild: { species: string; stage: number; minFloor: number }[];
  bosses: { name: string; species: string; stage: number }[];
}

export interface GameData {
  dungeon: DungeonData;
  balance: BalanceData;
  enemies: EnemiesData;
  species: SpeciesData[];
  /** type → the type it is strong against (五行相剋) */
  strong: Record<TypeId, TypeId>;
}

// ------------------------------------------------------------------ fighters

export interface Fighter {
  key: string;
  monsterId?: number;
  species: string;
  name: string;
  type: TypeId;
  level: number;
  stage: number;
  maxHp: number;
  hp: number;
  atk: number;
  def: number;
  spd: number;
  skillName: string;
  skillPower: number;
  cooldown: number;
  enemy: boolean;
  boss?: boolean;
}

export function stageForLevel(level: number, b: BalanceData): number {
  return Math.min(2, b.evolveLevels.filter((l) => level >= l).length);
}

/** Stats for a wild enemy (party stats come from the server). */
export function enemyFighter(sp: SpeciesData, stage: number, level: number, g: GameData, key: string, boss = false, name?: string): Fighter {
  const b = g.balance;
  const f = (1 + b.statGrowthPerLevel * (level - 1)) * (b.stageStatBonus[stage] ?? 1) * g.dungeon.enemyStatScale;
  const hp = Math.max(8, Math.round(sp.stats.hp * f * (boss ? g.dungeon.bossHpMultiplier : 1)));
  return {
    key,
    species: sp.id,
    name: name ?? sp.names[stage] ?? sp.id,
    type: sp.type,
    level,
    stage,
    maxHp: hp,
    hp,
    atk: Math.max(3, Math.round(sp.stats.atk * f)),
    def: Math.max(3, Math.round(sp.stats.def * f)),
    spd: Math.max(1, Math.round(sp.stats.spd * f)),
    skillName: sp.skill.name,
    skillPower: sp.skill.power,
    cooldown: 0,
    enemy: true,
    boss,
  };
}

export function typeMultiplier(attacker: TypeId, defender: TypeId, g: GameData): number {
  if (g.strong[attacker] === defender) return g.balance.typeStrongMultiplier;
  if (g.strong[defender] === attacker) return g.balance.typeWeakMultiplier;
  return 1;
}

export function damage(att: Fighter, def: Fighter, power: number, g: GameData, rng: Rng): number {
  const v = g.dungeon.attack.variance;
  const roll = 1 - v + rng.next() * 2 * v;
  const raw = (power / 40) * att.atk * (att.atk / (att.atk + def.def)) * g.dungeon.damageScale;
  return Math.max(1, Math.round(raw * typeMultiplier(att.type, def.type, g) * roll));
}

// ------------------------------------------------------------------ floors

export type RoomKind = 'enemy' | 'treasure' | 'spring' | 'empty' | 'stairs' | 'boss';

export interface Room {
  kind: RoomKind;
  enemies?: Fighter[];
  coins?: number;
  item?: string;
}

export interface Floor {
  floor: number;
  rooms: Room[];
  isBossFloor: boolean;
}

function floorSeed(seed: number, floor: number): number {
  return (seed ^ Math.imul(floor + 1, 0x9e3779b1)) >>> 0;
}

/** Generate a floor deterministically from the run seed. */
export function generateFloor(seed: number, floor: number, g: GameData): Floor {
  const rng = makeRng(floorSeed(seed, floor));
  const d = g.dungeon;
  const n = rng.int(d.roomsMin, d.roomsMax);
  const isBossFloor = floor % d.bossEvery === 0;
  const level = Math.max(1, Math.round(d.enemyLevel.base + d.enemyLevel.perFloor * (floor - 1)));
  const wild = g.enemies.wild.filter((w) => w.minFloor <= floor);
  const byId = new Map(g.species.map((s) => [s.id, s]));
  const weights = Object.entries(d.roomWeights) as [RoomKind, number][];
  const total = weights.reduce((s, [, w]) => s + w, 0);
  const rooms: Room[] = [];
  for (let i = 0; i < n - 1; i++) {
    let r = rng.next() * total;
    let kind: RoomKind = 'empty';
    for (const [k, w] of weights) {
      if ((r -= w) < 0) {
        kind = k;
        break;
      }
    }
    if (i === 0 && kind !== 'enemy') kind = 'enemy'; // every floor has at least one battle
    if (kind === 'enemy') {
      const count = rng.int(d.enemiesPerBattle[0], floor < 3 ? 1 : d.enemiesPerBattle[1]);
      const enemies = Array.from({ length: count }, (_, k) => {
        const w = rng.pick(wild);
        const sp = byId.get(w.species)!;
        const lv = Math.max(1, level + rng.int(-1, 1));
        return enemyFighter(sp, w.stage, lv, g, `e${i}-${k}`);
      });
      rooms.push({ kind, enemies });
    } else if (kind === 'treasure') {
      const coins = rng.int(d.treasureCoins[0], d.treasureCoins[1]) + Math.floor(floor / 2);
      const item = rng.next() < d.treasureItemChance ? rng.pick(d.treasureItems) : undefined;
      rooms.push({ kind, coins, item });
    } else {
      rooms.push({ kind });
    }
  }
  if (isBossFloor) {
    const b = g.enemies.bosses[(Math.floor(floor / d.bossEvery) - 1) % g.enemies.bosses.length];
    const sp = byId.get(b.species)!;
    rooms.push({ kind: 'boss', enemies: [enemyFighter(sp, b.stage, level + d.bossLevelBonus, g, 'boss', true, b.name)] });
  } else {
    rooms.push({ kind: 'stairs' });
  }
  return { floor, rooms, isBossFloor };
}

// ------------------------------------------------------------------ battle

export type Command =
  | { kind: 'attack'; target?: number }
  | { kind: 'skill'; target?: number }
  | { kind: 'magic' }
  | { kind: 'switch'; to: number }
  | { kind: 'run' };

export interface LogEntry {
  who: string;
  /** Fighter keys (for animations). */
  whoKey?: string;
  targetKey?: string;
  action: string;
  target?: string;
  damage?: number;
  effective?: 'strong' | 'weak';
  miss?: boolean;
  fainted?: string;
}

export interface BattleState {
  party: Fighter[];
  enemies: Fighter[];
  active: number;
  mana: number;
  manaUsed: number;
  turn: number;
  outcome: 'ongoing' | 'won' | 'lost' | 'fled';
  log: LogEntry[];
  rngState: number;
}

export function startBattle(party: Fighter[], enemies: Fighter[], mana: number, seed: number): BattleState {
  const active = Math.max(0, party.findIndex((p) => p.hp > 0));
  return { party: party.map((p) => ({ ...p })), enemies: enemies.map((e) => ({ ...e })), active, mana, manaUsed: 0, turn: 0, outcome: 'ongoing', log: [], rngState: seed >>> 0 };
}

const alive = (f: Fighter) => f.hp > 0;

function firstAliveEnemy(s: BattleState, preferred?: number): number {
  if (preferred !== undefined && s.enemies[preferred] && alive(s.enemies[preferred])) return preferred;
  return s.enemies.findIndex(alive);
}

/** Apply one player command, then the enemies act. Returns a new state. */
export function act(prev: BattleState, cmd: Command, g: GameData): BattleState {
  if (prev.outcome !== 'ongoing') return prev;
  const s: BattleState = structuredClone(prev);
  s.log = [];
  const rng = makeRng(s.rngState);
  const me = s.party[s.active];
  s.turn++;

  const hit = (att: Fighter, defI: number, power: number, action: string) => {
    const def = s.enemies[defI];
    const dmg = damage(att, def, power, g, rng);
    def.hp = Math.max(0, def.hp - dmg);
    const m = typeMultiplier(att.type, def.type, g);
    s.log.push({ who: att.name, whoKey: att.key, action, target: def.name, targetKey: def.key, damage: dmg, effective: m > 1 ? 'strong' : m < 1 ? 'weak' : undefined, fainted: def.hp === 0 ? def.name : undefined });
  };

  switch (cmd.kind) {
    case 'attack': {
      const t = firstAliveEnemy(s, cmd.target);
      if (t >= 0) hit(me, t, g.dungeon.attack.power, 'attack');
      break;
    }
    case 'skill': {
      if (me.cooldown > 0) return prev;
      const t = firstAliveEnemy(s, cmd.target);
      me.cooldown = g.dungeon.skill.cooldown;
      if (t >= 0) {
        if (rng.next() < g.dungeon.skill.accuracy) hit(me, t, me.skillPower, 'skill');
        else s.log.push({ who: me.name, whoKey: me.key, action: 'skill', miss: true, targetKey: s.enemies[t].key });
      }
      break;
    }
    case 'magic': {
      if (s.mana < g.dungeon.magic.manaCost) return prev;
      s.mana -= g.dungeon.magic.manaCost;
      s.manaUsed += g.dungeon.magic.manaCost;
      const targets = g.dungeon.magic.hitsAll ? s.enemies.map((_, i) => i).filter((i) => alive(s.enemies[i])) : [firstAliveEnemy(s)];
      for (const t of targets) hit({ ...me, type: me.type }, t, g.dungeon.magic.power, 'magic');
      break;
    }
    case 'switch': {
      if (!s.party[cmd.to] || !alive(s.party[cmd.to]) || cmd.to === s.active) return prev;
      s.active = cmd.to;
      s.log.push({ who: s.party[cmd.to].name, whoKey: s.party[cmd.to].key, action: 'switch' });
      break;
    }
    case 'run': {
      if (s.enemies.some((e) => e.boss)) {
        s.log.push({ who: me.name, whoKey: me.key, action: 'run', miss: true });
      } else if (rng.next() < g.dungeon.escapeChance) {
        s.outcome = 'fled';
        s.log.push({ who: me.name, whoKey: me.key, action: 'run' });
        s.rngState = rng.state();
        return s;
      } else {
        s.log.push({ who: me.name, whoKey: me.key, action: 'run', miss: true });
      }
      break;
    }
  }
  if (me.cooldown > 0 && cmd.kind !== 'skill') me.cooldown--;

  if (!s.enemies.some(alive)) {
    s.outcome = 'won';
    s.rngState = rng.state();
    return s;
  }
  // enemies act against the active monster
  for (const e of s.enemies) {
    if (!alive(e)) continue;
    let target = s.party[s.active];
    if (!alive(target)) break;
    const useSkill = e.cooldown === 0 && rng.next() < 0.3;
    const power = useSkill ? e.skillPower : g.dungeon.attack.power;
    if (useSkill) e.cooldown = g.dungeon.skill.cooldown;
    else if (e.cooldown > 0) e.cooldown--;
    const dmg = damage(e, target, power, g, rng);
    target.hp = Math.max(0, target.hp - dmg);
    const m = typeMultiplier(e.type, target.type, g);
    s.log.push({ who: e.name, whoKey: e.key, action: useSkill ? 'skill' : 'attack', target: target.name, targetKey: target.key, damage: dmg, effective: m > 1 ? 'strong' : m < 1 ? 'weak' : undefined, fainted: target.hp === 0 ? target.name : undefined });
    if (!alive(target)) {
      const next = s.party.findIndex(alive);
      if (next < 0) {
        s.outcome = 'lost';
        break;
      }
      s.active = next;
      s.log.push({ who: s.party[next].name, whoKey: s.party[next].key, action: 'switch' });
      target = s.party[next];
    }
  }
  s.rngState = rng.state();
  return s;
}

/** Coins and exp for defeating the enemies of a battle. */
export function battleRewards(enemies: Fighter[], g: GameData): { coins: number; exp: number } {
  let coins = 0;
  let exp = 0;
  for (const e of enemies) {
    coins += e.boss ? g.dungeon.bossCoins : g.dungeon.enemyCoins.base + g.dungeon.enemyCoins.perLevel * e.level;
    exp += g.dungeon.enemyExp.base + g.dungeon.enemyExp.perLevel * e.level;
  }
  return { coins, exp };
}
