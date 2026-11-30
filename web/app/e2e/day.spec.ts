import { test, expect, type Page } from '@playwright/test';

/** Write a character on the active canvas with synthetic pen events following the KanjiVG model. */
async function write(page: Page, ch: string, jitter = 3) {
  await page.evaluate(
    async ({ ch, jitter }) => {
      const code = ch.codePointAt(0)!.toString(16).padStart(5, '0');
      const t = await fetch(`/content/kanjivg/${code}.json`).then((r) => r.json());
      let id = 100;
      for (const s of t.strokes as { points: [number, number][] }[]) {
        id++;
        const cv = document.querySelector('canvas.kd-writing-pad') as HTMLCanvasElement;
        const r = cv.getBoundingClientRect();
        const k = r.width / 109;
        const ev = (type: string, p: [number, number]) =>
          cv.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'pen', clientX: r.left + p[0] * k + (Math.random() - 0.5) * jitter, clientY: r.top + p[1] * k, pressure: 0.5, bubbles: true }));
        ev('pointerdown', s.points[0]);
        for (const p of s.points.slice(1)) ev('pointermove', p);
        ev('pointerup', s.points[s.points.length - 1]);
        await new Promise((res) => setTimeout(res, 30));
      }
    },
    { ch, jitter },
  );
}


test('a child studies today\'s quest (learn, retry, boss) and then plays the dungeon', async ({ page, request }) => {
  // parent setup through the API
  expect((await request.post('/api/setup', { data: { name: 'e2e', password: 'e2e-pass-123' } })).ok()).toBe(true);
  const child = await (await request.post('/api/parent/children', { data: { name: 'たろう', grade: 3, avatar: 'fox' } })).json();
  const s = await (await request.get(`/api/parent/children/${child.id}/settings`)).json();
  s.default.windowStart = '00:00';
  s.default.windowEnd = '24:00';
  expect((await request.put(`/api/parent/children/${child.id}/settings`, { data: s })).ok()).toBe(true);

  // the pen ignores finger touches: a touch on the login screen is fine, but not on the canvas.
  // Palm rejection starts once an active pen has been used on the device.
  await page.addInitScript(() => localStorage.setItem('kd-pen-seen', '1'));
  await page.goto('/login');
  await page.getByRole('button', { name: /たろう/ }).click();
  await page.getByRole('button', { name: /シズクン/ }).click();
  await Promise.all([page.waitForResponse('**/api/kid/study/next'), page.getByRole('button', { name: 'クエストに 行く' }).click()]);

  let celebrated = false;
  let sawBoss = false;
  let wrongDone = false;
  for (let i = 0; i < 20 && !celebrated; i++) {
    await page.waitForSelector('.kd-q, .kd-celebrate-page, .kd-timeup');
    if (await page.locator('.kd-celebrate-page').count()) {
      celebrated = true;
      break;
    }
    if (await page.locator('.kd-boss-panel').count()) sawBoss = true;
    const learn = page.locator('.kd-learn-char');
    if (await learn.count()) {
      const ch = (await learn.innerText()).trim();
      await page.getByRole('button', { name: /^(次|つぎ)へ$/ }).click(); // watch → trace
      if (!wrongDone) {
        // a finger touch must not draw (palm rejection)
        const before = await page.locator('canvas.kd-writing-pad').screenshot();
        await page.locator('canvas.kd-writing-pad').tap({ position: { x: 5, y: 5 } });
        expect(await page.locator('canvas.kd-writing-pad').screenshot()).toEqual(before);
      }
      await write(page, ch);
      await page.locator('.kd-steps li.is-now', { hasText: /(書|か)く/ }).waitFor();
      if (!wrongDone) {
        await write(page, '一'); // a wrong answer first: the model is shown and traced
        await page.getByRole('button', { name: /^(答|こた)え(合|あ)わせ$/ }).click();
        await expect(page.locator('.kd-feedback.is-ng')).toBeVisible();
        await page.getByRole('button', { name: /^もう(一|いち)ど (見|み)る$/ }).click();
        await page.waitForSelector('[data-phase="fix"]', { timeout: 30000 });
        await write(page, ch, 1);
        wrongDone = true;
      } else {
        await write(page, ch);
        await page.getByRole('button', { name: /^(答|こた)え(合|あ)わせ$/ }).click();
        await expect(page.locator('.kd-feedback.is-ok')).toBeVisible();
      }
      await Promise.all([page.waitForResponse('**/api/kid/study/next'), page.getByRole('button', { name: /^(次|つぎ)へ$/ }).click()]);
      continue;
    }
    // writing question: read the answer from the API (the question is idempotent while open)
    const next = await (await page.request.post('/api/kid/study/next', { data: {} })).json();
    const chars = [...next.question.item.answer.join('')] as string[];
    for (let b = 0; b < chars.length; b++) {
      if (b > 0) await page.getByRole('button', { name: /^(次|つぎ)の マス$/ }).click();
      await write(page, chars[b]);
    }
    await page.getByRole('button', { name: /^(答|こた)え(合|あ)わせ$/ }).click();
    await expect(page.locator('.kd-feedback')).toBeVisible();
    await Promise.all([page.waitForResponse('**/api/kid/study/next'), page.getByRole('button', { name: /^(次|つぎ)へ$/ }).click()]);
  }
  expect(celebrated).toBe(true);
  expect(sawBoss).toBe(true);
  await expect(page.getByText('ダンジョンで 10分 遊べるよ！')).toBeVisible();

  // the dungeon opens after the quest
  await page.getByRole('button', { name: 'ホームへ もどる' }).click();
  await page.getByRole('link', { name: /ダンジョン/ }).click();
  await page.getByRole('button', { name: '1階 から' }).click();
  await expect(page.getByText('地下 1階').first()).toBeVisible();
  await page.getByRole('button', { name: 'すすむ ▶' }).click();
  // battles replay each turn as an animation; the commands are locked until it ends
  await expect(page.locator('.kd-battle2')).toBeVisible();
  for (let i = 0; i < 30 && (await page.locator('.kd-battle2').count()); i++) {
    const attack = page.getByRole('button', { name: /たたかう/ });
    if (await attack.isEnabled({ timeout: 500 }).catch(() => false)) await attack.click({ timeout: 2000 }).catch(() => undefined);
    await page.waitForTimeout(800);
  }
  await expect(page.locator('.kd-battle2')).toHaveCount(0, { timeout: 15000 });
  await page.getByRole('button', { name: '町へ もどる' }).click();
  await expect(page.locator('.kd-dungeon-town')).toBeVisible();

  // parent sees the answers on the dashboard
  expect((await request.post('/api/auth/parent/login', { data: { password: 'e2e-pass-123' } })).ok()).toBe(true);
  const dash = await (await request.get(`/api/parent/children/${child.id}/dashboard`)).json();
  expect(dash.usage.answers).toBeGreaterThan(3);
  expect(dash.usage.quotaAchievedAt).not.toBe('');
});
