import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { monsterSvg, eggSvg, bossSvg, type Palette } from '../src/index.ts';

const ROOT = resolve(__dirname, '../../../..');
const species = JSON.parse(readFileSync(join(ROOT, 'content/game/species.json'), 'utf8')).species;
const types = JSON.parse(readFileSync(join(ROOT, 'content/game/types.json'), 'utf8')).types;

describe('monster art', () => {
  it('renders all 30 species × 3 stages (90 forms) as distinct SVGs', () => {
    expect(species.length).toBe(30);
    const seen = new Set<string>();
    let gallery = '';
    for (const s of species) {
      for (let st = 0; st < 3; st++) {
        const svg = monsterSvg(s.parts[st], types[s.type].palette as Palette, { stage: st, title: s.names[st] });
        expect(svg.startsWith('<svg')).toBe(true);
        expect(svg).not.toContain('undefined');
        expect(svg).not.toContain('NaN');
        seen.add(svg);
        gallery += svg;
      }
    }
    expect(seen.size).toBe(90);
    mkdirSync(join(__dirname, '../dist'), { recursive: true });
    writeFileSync(join(__dirname, '../dist/gallery.html'), `<!doctype html><meta charset="utf-8"><body style="background:#f5f0e6">${gallery}${eggSvg(types.sui.palette, { rare: true, progress: 1 })}${bossSvg()}</body>`);
  });
  it('renders eggs and the boss', () => {
    expect(eggSvg(types.hi.palette as Palette)).toContain('<svg');
    expect(bossSvg({ hurt: true })).toContain('ニガテン');
  });
});
