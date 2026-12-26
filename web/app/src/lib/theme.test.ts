import { describe, expect, it } from 'vitest';
import { suggestTheme } from '../parent/Theme';

describe('学習範囲に合わせたテーマの提案', () => {
  it.each([
    ['kanji', false, true, 'music'],
    ['both', false, true, 'music'],
    ['music', false, true, null],
    ['music', true, false, 'kanji'],
    ['both', true, false, 'kanji'],
    ['kanji', true, false, null],
    ['kanji', true, true, null],
    ['both', false, false, null],
  ] as const)('%s 漢字%s 音楽%s -> %s', (theme, kanji, music, want) => {
    expect(suggestTheme(theme, kanji, music)).toBe(want);
  });
});
