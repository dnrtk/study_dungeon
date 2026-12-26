import { describe, expect, it } from 'vitest';
import { assetRefs, canInterrupt, isOutdated } from './version';

const html = (js: string, css = 'a') => `<link rel="stylesheet" href="/assets/index-${css}.css"><link rel="icon" href="/favicon.svg"><script type="module" src="/assets/index-${js}.js"></script>`;

describe('新しい版のお知らせ', () => {
  const loaded = assetRefs(html('1'));
  it('ファイル名が変わったときだけ古いと判断する', () => {
    expect(loaded).toEqual(['/assets/index-a.css', '/assets/index-1.js']);
    expect(isOutdated(loaded, html('1'))).toBe(false);
    expect(isOutdated(loaded, html('2'))).toBe(true);
    expect(isOutdated(loaded, html('1', 'b'))).toBe(true);
  });
  it('エラー画面や開発サーバでは出さない', () => {
    expect(isOutdated(loaded, '<h1>502 Bad Gateway</h1>')).toBe(false);
    expect(isOutdated([], html('2'))).toBe(false);
  });
  it('問題を解いている間は出さない', () => {
    expect(['/kid/quest', '/kid/dungeon', '/kid', '/login', '/parent/c/1'].map(canInterrupt)).toEqual([false, false, true, true, true]);
  });
});
