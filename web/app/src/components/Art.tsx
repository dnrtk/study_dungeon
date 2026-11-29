import { bossSvg, eggSvg, monsterSvg } from '@kd/monster-art';
import { useGameData } from '../lib/gamedata';

export function MonsterArt({ species, stage, size = 140, flip, faded, className }: { species: string; stage: number; size?: number; flip?: boolean; faded?: boolean; className?: string }) {
  const { data } = useGameData();
  const sp = data?.byId[species];
  if (!data || !sp) return <div style={{ width: size, height: size }} />;
  const svg = monsterSvg(sp.parts[stage] ?? sp.parts[0], data.types[sp.type].palette, { size, stage, flip, faded, title: sp.names[stage] });
  return <span className={`kd-art ${className ?? ''}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function EggArt({ type, rare, progress, size = 96 }: { type: string; rare?: boolean; progress?: number; size?: number }) {
  const { data } = useGameData();
  if (!data) return <div style={{ width: size, height: size }} />;
  return <span className="kd-art" dangerouslySetInnerHTML={{ __html: eggSvg(data.types[type]?.palette ?? data.types.moku.palette, { size, rare, progress, title: 'タマゴ' }) }} />;
}

export function BossArt({ size = 170, hurt }: { size?: number; hurt?: boolean }) {
  return <span className={`kd-art kd-boss${hurt ? ' is-hurt' : ''}`} dangerouslySetInnerHTML={{ __html: bossSvg({ size, hurt }) }} />;
}
