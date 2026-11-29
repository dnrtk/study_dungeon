import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { act, battleRewards, enemyFighter, generateFloor, startBattle, typeMultiplier, type Fighter, type GameData } from '../src/index.ts';

const ROOT = resolve(__dirname, '../../../..');
const j = (n: string) => JSON.parse(readFileSync(join(ROOT, 'content/game', n), 'utf8'));
const types = j('types.json');
const g: GameData = {
  dungeon: j('dungeon.json'),
  balance: j('balance.json'),
  enemies: j('enemies.json'),
  species: j('species.json').species,
  strong: Object.fromEntries(Object.entries(types.types).map(([k, v]: [string, any]) => [k, v.strong])) as GameData['strong'],
};
const partyMember = (species: string, level: number, key: string): Fighter => {
  const sp = g.species.find((s) => s.id === species)!;
  const f = enemyFighter(sp, 0, level, { ...g, dungeon: { ...g.dungeon, enemyStatScale: 1 } }, key);
  return { ...f, enemy: false };
};

describe('battle', () => {
  it('五行相剋: wood beats earth, earth beats water, water beats fire, fire beats metal, metal beats wood', () => {
    expect(typeMultiplier('moku', 'do', g)).toBeGreaterThan(1);
    expect(typeMultiplier('do', 'sui', g)).toBeGreaterThan(1);
    expect(typeMultiplier('sui', 'hi', g)).toBeGreaterThan(1);
    expect(typeMultiplier('hi', 'kin', g)).toBeGreaterThan(1);
    expect(typeMultiplier('kin', 'moku', g)).toBeGreaterThan(1);
    expect(typeMultiplier('do', 'moku', g)).toBeLessThan(1);
    expect(typeMultiplier('moku', 'hi', g)).toBe(1);
  });
  it('floors are deterministic for a seed and every 5th floor has a boss', () => {
    expect(generateFloor(42, 3, g)).toEqual(generateFloor(42, 3, g));
    expect(generateFloor(42, 3, g)).not.toEqual(generateFloor(43, 3, g));
    const f5 = generateFloor(42, 5, g);
    expect(f5.isBossFloor).toBe(true);
    expect(f5.rooms.at(-1)!.kind).toBe('boss');
    const f4 = generateFloor(42, 4, g);
    expect(f4.rooms.at(-1)!.kind).toBe('stairs');
    expect(f4.rooms.length).toBeGreaterThanOrEqual(3);
    expect(f4.rooms.length).toBeLessThanOrEqual(5);
  });
  it('a battle replays identically and can be won with plain attacks on floor 1', () => {
    const floor = generateFloor(7, 1, g);
    const enemies = floor.rooms[0].enemies!;
    const party = [partyMember('meburin', 3, 'p0')];
    const play = () => {
      let s = startBattle(party, enemies, 0, 99);
      for (let i = 0; i < 30 && s.outcome === 'ongoing'; i++) s = act(s, { kind: 'attack' }, g);
      return s;
    };
    const a = play();
    expect(a).toEqual(play());
    expect(a.outcome).toBe('won');
    expect(a.turn).toBeLessThanOrEqual(8); // battles stay short for a child
    expect(battleRewards(enemies, g).coins).toBeGreaterThan(0);
  });
  it('かんじまほう uses mana and hits all enemies', () => {
    const sp = g.species[0];
    const enemies = [enemyFighter(sp, 0, 3, g, 'a'), enemyFighter(sp, 0, 3, g, 'b')];
    let s = startBattle([partyMember('pokka', 3, 'p')], enemies, 6, 1);
    s = act(s, { kind: 'magic' }, g);
    expect(s.mana).toBe(1);
    expect(s.manaUsed).toBe(5);
    expect(s.enemies.every((e) => e.hp < e.maxHp)).toBe(true);
    expect(act(s, { kind: 'magic' }, g)).toBe(s); // not enough mana: nothing happens
  });
  it('the next monster steps in when the active one faints; all fainted = lost', () => {
    const boss = enemyFighter(g.species.find((x) => x.id === 'taiyokko')!, 2, 30, g, 'boss', true);
    let s = startBattle([partyMember('meburin', 1, 'a'), partyMember('dongu', 1, 'b')], [boss], 0, 5);
    for (let i = 0; i < 40 && s.outcome === 'ongoing'; i++) s = act(s, { kind: 'run' }, g);
    expect(s.outcome).toBe('lost'); // cannot run from a boss
  });
});
