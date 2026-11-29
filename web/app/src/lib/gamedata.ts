import { useQuery } from '@tanstack/react-query';
import type { GameData, SpeciesData, TypeId } from '@kd/battle';
import type { Palette, Parts } from '@kd/monster-art';

export interface ShopItem {
  id: string;
  name: string;
  price: number;
  kind: 'heal' | 'revive' | 'food';
  value: number;
  desc: string;
}

export interface Species extends SpeciesData {
  parts: Parts[];
}

export interface AllGameData {
  battle: GameData;
  species: Species[];
  byId: Record<string, Species>;
  types: Record<string, { name: string; strong: TypeId; palette: Palette; radicalLabel: string }>;
  shop: ShopItem[];
  starters: Record<string, string>;
}

const j = async (name: string) => {
  const r = await fetch(`/content/game/${name}`);
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return r.json();
};

export async function loadGameData(): Promise<AllGameData> {
  const [dungeon, balance, enemies, species, types, shop] = await Promise.all(
    ['dungeon.json', 'balance.json', 'enemies.json', 'species.json', 'types.json', 'shop.json'].map(j),
  );
  const strong = Object.fromEntries(Object.entries(types.types).map(([k, v]) => [k, (v as { strong: TypeId }).strong])) as GameData['strong'];
  return {
    battle: { dungeon, balance, enemies, species: species.species, strong },
    species: species.species,
    byId: Object.fromEntries(species.species.map((s: Species) => [s.id, s])),
    types: types.types,
    shop: shop.items,
    starters: species.starters,
  };
}

export function useGameData() {
  return useQuery({ queryKey: ['gamedata'], queryFn: loadGameData, staleTime: Infinity });
}
