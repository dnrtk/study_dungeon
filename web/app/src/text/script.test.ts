import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GRADE_KANJI } from './gradeKanji';
import { kanjiGrade, toScript } from './script';
import { makeKidTexts } from './kid';

describe('script', () => {
  it('gradeKanji.ts matches content/kanji/education-kanji.json', () => {
    const path = fileURLToPath(new URL('../../../../content/kanji/education-kanji.json', import.meta.url));
    const json = JSON.parse(readFileSync(path, 'utf8')) as { kanji: { char: string; grade: number }[] };
    for (let g = 1; g <= 6; g++) {
      const want = json.kanji.filter((k) => k.grade === g).map((k) => k.char).join('');
      expect(GRADE_KANJI[g]).toBe(want);
    }
  });

  it('uses kanji only up to the child grade', () => {
    const t = '{今日|きょう}の {勉強|べんきょう} {残|のこ}り';
    expect(toScript(t, { grade: 0 })).toBe('きょうの べんきょう のこり');
    expect(toScript(t, { grade: 2 })).toBe('今日の べんきょう のこり');
    expect(toScript(t, { grade: 3 })).toBe('今日の 勉強 のこり');
    expect(toScript(t, { grade: 4 })).toBe('今日の 勉強 残り');
    expect(kanjiGrade('勉')).toBe(3);
    expect(kanjiGrade('鑑')).toBe(7);
  });

  it('hides the answer characters', () => {
    expect(toScript('{勉強|べんきょう}', { grade: 6, hide: new Set(['強']) })).toBe('べんきょう');
  });

  it('resolves functions and nested texts, and leaves no markup behind', () => {
    const t = makeKidTexts({ grade: 3 });
    expect(t.ui.quest).toBe('今日の クエスト');
    expect(t.ui.studyLeft).toBe('勉強 のこり');
    expect(t.ui.floor(2)).toBe('地下 2階');
    expect(t.eventText({ type: 'egg', params: { type: 'hi' } })).toBe('火タイプの タマゴを もらった！');
    expect(t.battleLine({ action: 'magic', who: 'A', target: 'B', damage: 3 })).toBe('A の 漢字まほう！ B に 3');
    const all = JSON.stringify(makeKidTexts({ grade: 1 })) + JSON.stringify(makeKidTexts({ grade: 6 }));
    expect(all).not.toMatch(/\{[^{}]*\|/);
  });
});
