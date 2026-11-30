import { describe, expect, it } from 'vitest';
import { noteFreq, parseVoice, SONG_LIST } from './bgm';

describe('bgm', () => {
  it('parses notes', () => {
    expect(noteFreq('A4')).toBeCloseTo(440);
    expect(noteFreq('C#5')).toBeCloseTo(554.37, 1);
    expect(noteFreq('Bb1')).toBeCloseTo(58.27, 1);
    expect(parseVoice('A4 - - B4 .')).toEqual([{ f: 440, len: 3 }, null, null, { f: expect.closeTo(493.88, 1), len: 1 }, null]);
  });
  it('every song is well formed: voices have the same length and every token parses', () => {
    for (const [name, s] of Object.entries(SONG_LIST)) {
      const lead = s.lead.trim().split(/\s+/);
      const bass = s.bass.trim().split(/\s+/);
      for (const t of [...lead, ...bass]) expect(t === '.' || t === '-' || noteFreq(t) !== null, `${name}: ${t}`).toBe(true);
      expect(lead.length, name).toBe(64);
      expect(bass.length, name).toBe(64);
      expect(64 % s.drums.trim().split(/\s+/).length, name).toBe(0);
    }
  });
});
