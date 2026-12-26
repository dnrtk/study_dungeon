import { describe, expect, it } from 'vitest';
import { gradeKeys, keyboardRange, ledgerPositions, midiOf, parseMusicSkill, pianoKeys, sameNames, staffPosition } from '@kd/item-types';
import { makeKidTexts } from '../text/kid';

describe('楽譜と鍵盤', () => {
  it('音の高さ', () => {
    expect(['C4', 'A4', 'F#4', 'Gb4', 'Bb2', 'C2', 'B5'].map(midiOf)).toEqual([60, 69, 66, 66, 46, 36, 83]);
    expect(() => midiOf('H4')).toThrow();
  });
  it('五線の位置と加線', () => {
    expect(['E4', 'G4', 'F5', 'C4'].map((n) => staffPosition(n, 'treble'))).toEqual([0, 2, 8, -2]);
    expect(['G2', 'F3', 'A3', 'C4'].map((n) => staffPosition(n, 'bass'))).toEqual([0, 6, 8, 10]);
    expect([-3, -2, 0, 9, 10].map(ledgerPositions)).toEqual([[-2], [-2], [], [], [10]]);
  });
  it('鍵盤: 白鍵 14 と 15、黒鍵は 2つと3つのかたまり', () => {
    const t = pianoKeys(keyboardRange('treble'));
    expect(t.filter((k) => !k.black)).toHaveLength(14);
    expect(t.filter((k) => k.black).map((k) => k.at)).toEqual([1, 2, 4, 5, 6, 8, 9, 11, 12, 13]);
    expect(pianoKeys(keyboardRange('bass')).filter((k) => !k.black)).toHaveLength(15);
  });
  it('採点: 高さちがいは octave、鍵盤だけの問題ではどのオクターブでも正解、和音は順番を問わない', () => {
    expect(gradeKeys(['C4'], [60], false)).toBe('ok');
    expect(gradeKeys(['C4'], [72], false)).toBe('octave');
    expect(gradeKeys(['C4'], [72], true)).toBe('ok');
    expect(gradeKeys(['C4'], [62], true)).toBe('ng');
    expect(gradeKeys(['C4', 'E4', 'G4'], [67, 60, 64], false)).toBe('ok');
    expect(gradeKeys(['C4', 'E4', 'G4'], [67, 60], false)).toBe('ng');
    expect(gradeKeys(['Bb4'], [70], false)).toBe('ok');
  });
  it('選択肢の比較とスキル ID', () => {
    expect(sameNames(['C5'], ['C4'])).toBe(true);
    expect(sameNames(['F#4'], ['Gb4'])).toBe(false);
    expect(parseMusicSkill('music:b:C3-E3-G3')).toEqual({ clef: 'bass', notes: ['C3', 'E3', 'G3'] });
    expect(parseMusicSkill('kanji:湯')).toBeNull();
  });
  it('音の名前とヒントの文', () => {
    const m = makeKidTexts({ grade: 3 }).kidText.music;
    expect(m.note({ letter: 'F', acc: '#', octave: 4 })).toBe('ファ♯');
    expect(m.tip('treble', ['Bb4'])).toContain('シの すぐ 左どなり');
    expect(makeKidTexts({ grade: 1 }).kidText.music.tip('treble', ['G4'])).not.toMatch(/記号/);
  });
});
