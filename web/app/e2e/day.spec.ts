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
    const { type, data, answer } = next.question.item as { type: string; data?: { blanks?: number[]; meaning?: string }; answer: string[] };
    if (type === 'yoji.learn') {
      await Promise.all([page.waitForResponse('**/api/kid/study/next'), page.getByRole('button', { name: 'おぼえた！' }).click()]);
      continue;
    }
    if (type === 'yoji.meaning') {
      await page.getByRole('button', { name: data!.meaning!, exact: true }).click();
      await expect(page.locator('.kd-feedback.is-ok')).toBeVisible();
      await Promise.all([page.waitForResponse('**/api/kid/study/next'), page.getByRole('button', { name: /^(次|つぎ)へ$/ }).click()]);
      continue;
    }
    const idiom = [...answer.join('')];
    const chars = type === 'yoji.fill' && data?.blanks?.length ? data.blanks.map((b) => idiom[b]) : idiom;
    if (type.startsWith('yoji.') && (await page.locator('.kd-yoji[data-phase="pre-trace"]').count())) {
      await write(page, chars[0], 1);
      await page.waitForSelector('.kd-yoji[data-phase="write"]');
    }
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
  // "back" during a battle asks first, and staying keeps the battle
  await expect(page.locator('.kd-battle2')).toBeVisible();
  await page.getByRole('button', { name: 'もどる', exact: true }).click();
  await page.getByRole('button', { name: 'つづける' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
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
  // leaving through "back" in the middle of a battle returns to the town, then home
  await page.getByRole('button', { name: /から$/ }).first().click();
  await page.getByRole('button', { name: 'すすむ ▶' }).click();
  await expect(page.locator('.kd-battle2')).toBeVisible();
  await page.getByRole('button', { name: 'もどる', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'もどる' }).click();
  await expect(page.locator('.kd-dungeon-town')).toBeVisible();
  await page.getByRole('button', { name: 'もどる', exact: true }).click();
  await expect(page).toHaveURL(/\/kid$/);

  // parent sees the answers on the dashboard
  expect((await request.post('/api/auth/parent/login', { data: { password: 'e2e-pass-123' } })).ok()).toBe(true);
  const dash = await (await request.get(`/api/parent/children/${child.id}/dashboard`)).json();
  expect(dash.usage.answers).toBeGreaterThan(3);
  expect(dash.usage.quotaAchievedAt).not.toBe('');
});

test('every screen can go back to the one above it', async ({ page }) => {
  const api = page.request; // shares the cookies with the page
  expect((await api.post('/api/auth/parent/login', { data: { password: 'e2e-pass-123' } })).ok()).toBe(true);
  const child = await (await api.post('/api/parent/children', { data: { name: 'はなこ', grade: 3, avatar: 'cat', pin: '1234' } })).json();
  const s = await (await api.get(`/api/parent/children/${child.id}/settings`)).json();
  s.default.windowStart = '00:00';
  s.default.windowEnd = '24:00';
  expect((await api.put(`/api/parent/children/${child.id}/settings`, { data: s })).ok()).toBe(true);
  expect((await api.post(`/api/parent/children/${child.id}/time-adjust`, { data: { studyMin: 0, funMin: 10 } })).ok()).toBe(true);

  const back = page.getByRole('button', { name: 'もどる', exact: true });
  await page.goto('/login');
  await expect(page.getByRole('button', { name: /はなこ/ })).toBeVisible();
  await expect(back).toHaveCount(0);
  await page.getByRole('button', { name: /はなこ/ }).click();
  await back.click();
  await page.getByRole('button', { name: /はなこ/ }).click();
  for (const d of '1234') await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: /シズクン/ }).click();
  await expect(page.locator('.kd-home-grid')).toBeVisible();
  for (const path of ['quest', 'cards', 'monsters', 'shop', 'dungeon']) {
    await page.goto(`/kid/${path}`);
    await back.click();
    await expect(page).toHaveURL(/\/kid$/);
  }
  await back.click(); // home -> choose a child (logged out)
  await expect(page).toHaveURL(/\/login$/);
  expect((await api.get('/api/kid/today')).status()).toBe(401);

  const c = `/parent/c/${child.id}`;
  const skills = await (await api.get(`/api/parent/children/${child.id}/skills`)).json();
  const skillOf = (prefix: string) => (skills.tiles as { skillId: string }[]).find((t) => t.skillId.startsWith(prefix))!.skillId;
  const pages: [string, string][] = [
    [`${c}/skill/${encodeURIComponent(skillOf('kanji:'))}`, `${c}/map`],
    [`${c}/skill/${encodeURIComponent(skillOf('music:'))}`, `${c}/music`],
    ...['map', 'settings', 'theme', 'music', 'scope', 'tests'].map((p): [string, string] => [`${c}/${p}`, c]),
    ...[c, '/parent/children', '/parent/items', '/parent/packs', '/parent/lab', '/parent/settings', '/about'].map((p): [string, string] => [p, '/parent']),
    ['/parent', '/login'],
    ['/parent/login', '/login'],
  ];
  for (const [from, to] of pages) {
    await page.goto(from);
    await page.getByRole('link', { name: /^戻る/ }).click();
    await expect(page).toHaveURL(new RegExp(`${to}$`));
  }
});

test('a parent switches a child to music, and the child reads notes on the staff and the keyboard', async ({ page }) => {
  const api = page.request;
  expect((await api.post('/api/auth/parent/login', { data: { password: 'e2e-pass-123' } })).ok()).toBe(true);
  const child = await (await api.post('/api/parent/children', { data: { name: 'おとは', grade: 3, avatar: 'cat' } })).json();
  const s = await (await api.get(`/api/parent/children/${child.id}/settings`)).json();
  s.default.windowStart = '00:00';
  s.default.windowEnd = '24:00';
  expect((await api.put(`/api/parent/children/${child.id}/settings`, { data: s })).ok()).toBe(true);

  await page.goto(`/parent/c/${child.id}`);
  await page.getByRole('link', { name: 'テーマを変える' }).click();
  await page.getByRole('radio', { name: /両方/ }).click();
  await expect(page.getByRole('button', { name: /3年生/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /1年生/ })).toBeDisabled();
  await page.getByRole('radio', { name: /音楽/ }).click();
  await expect(page.getByText('音楽 75問（15セット）')).toBeVisible();
  await page.getByRole('button', { name: /鍵盤の場所/ }).click(); // start with the treble staff
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('今日の問題から変わります')).toBeVisible();

  await page.goto('/login');
  await page.getByRole('button', { name: /おとは/ }).click();
  await page.getByRole('button', { name: /シズクン/ }).click();
  await page.getByRole('button', { name: 'クエストに 行く' }).click();

  const midi = (n: string) => (Number(n.at(-1)) + 1) * 12 + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[n[0] as 'C']! + (n[1] === '#' ? 1 : n[1] === 'b' ? -1 : 0);
  const bare = (n: string) => n.replace(/\d$/, '');
  const seen = new Set<string>();
  let missed = false;
  let answered = 0;
  for (; answered < 60; answered++) {
    await page.waitForSelector('.kd-music[data-phase="ask"], .kd-music[data-phase="learn"], .kd-celebrate-page');
    if (await page.locator('.kd-celebrate-page').count()) break;
    const { question } = await (await api.post('/api/kid/study/next', { data: {} })).json();
    const { type, data } = question.item as { type: string; data: { notes: string[]; show: string; choices?: string[][] } };
    seen.add(type);
    const next = page.waitForResponse('**/api/kid/study/next');
    if (type === 'music.key' || type === 'music.learn') {
      const right = page.locator(`.kd-key[data-midi="${midi(data.notes[0])}"]`);
      if (type === 'music.key' && !missed) {
        missed = true;
        await page.locator('.kd-key.is-black').first().click();
        await expect(page.locator('.kd-music[data-phase="fix"]')).toBeVisible();
        await expect(right).toHaveClass(/is-target/);
      }
      const box = (await right.boundingBox())!;
      await right.click({ position: { x: box.width / 2, y: box.height - 20 } }); // below the black keys
    } else {
      const c = (data.choices ?? 'CDEFGAB'.split('').map((l) => [`${l}4`])).find((x) => bare(x[0]) === bare(data.notes[0]))!;
      await page.locator(`[data-choice="${c.join('-')}"]`).click();
    }
    await expect(page.locator('.kd-music[data-phase="ok"]')).toBeVisible();
    if (type === 'music.staff') await expect(page.locator('.kd-music-time')).toHaveText(/^⏱ \d+\.\d(秒|びょう)$/);
    await next;
  }
  await expect(page.locator('.kd-celebrate-page')).toBeVisible();
  expect([...seen].sort()).toEqual(['music.key', 'music.learn', 'music.name', 'music.staff']);
  expect(missed).toBe(true);
  // 5 sets of 5 questions (+ the boss for the one mistake)
  expect(answered).toBe(26);
  const today = await (await api.get('/api/kid/today')).json();
  expect(today.progress.target).toBe(5);
  expect(today.coins).toBeGreaterThan(0);

  // the parent sees the answer times and the note that was missed
  await page.goto(`/parent/c/${child.id}`);
  await page.getByRole('link', { name: /回答時間・苦手な音/ }).click();
  await expect(page.getByRole('heading', { name: '苦手な音' })).toBeVisible();
  await expect(page.locator('.p-music-table tbody tr')).toHaveCount(5);
  await expect(page.locator('.p-music-table')).toContainText(/（1回）/);
  // … and the trend of a single note
  await page.locator('.p-music-note').first().click();
  await expect(page.getByRole('heading', { name: '正解率と回答時間の推移' })).toBeVisible();
  await expect(page.locator('.p-line svg').first()).toBeVisible();
  await page.getByRole('link', { name: /戻る|音の記録/ }).or(page.getByRole('button', { name: /戻る|音の記録/ })).first().click();
  await expect(page).toHaveURL(/\/music$/);
});

test('choosing only music in the scope offers to change the theme, and an updated app asks for a reload', async ({ page }) => {
  const api = page.request;
  expect((await api.post('/api/auth/parent/login', { data: { password: 'e2e-pass-123' } })).ok()).toBe(true);
  const child = await (await api.post('/api/parent/children', { data: { name: 'ひびき', grade: 3, avatar: 'bear' } })).json();
  await page.goto('/parent');
  const card = page.locator('section', { has: page.getByRole('heading', { name: /ひびき/ }) });
  await expect(card.getByText('出題テーマ：漢字')).toBeVisible();
  await expect(card.getByRole('link', { name: 'テーマを変える' })).toBeVisible();

  await page.goto(`/parent/c/${child.id}/scope`);
  await expect(page.getByText('今のテーマ「漢字」では出題されません')).toHaveCount(1);
  // the units of 漢字 and 四字熟語 share their names, so go through the boxes by course
  for (const course of ['3ねんせいの かんじ', '3ねんせいの よじじゅくご']) {
    const boxes = page.locator('div', { has: page.locator(':scope > h2', { hasText: course }) }).last().getByRole('checkbox');
    for (let i = 0; i < (await boxes.count()); i++) await boxes.nth(i).uncheck();
  }
  await page.getByRole('button', { name: '保存', exact: true }).click();
  // keeping the kanji theme would leave nothing to ask
  await page.getByRole('button', { name: 'テーマは変えずに保存' }).click();
  await expect(page.getByText(/保存できません：.*1問も出なくなります/)).toBeVisible();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('button', { name: 'テーマも「音楽」に変えて保存' }).click();
  await expect(page.getByText(/テーマを「音楽」に変えました/)).toBeVisible();
  await expect(page.getByText('出題テーマ：音楽')).toBeVisible();
  expect((await (await api.get(`/api/parent/children/${child.id}/theme`)).json()).theme).toBe('music');

  // a new build changes the asset names
  await page.route((u) => u.pathname === '/', async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace(/index-[^".]+\.js/, 'index-NEW.js') });
  });
  await expect(page.locator('.kd-update')).toHaveCount(0);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('アプリが新しくなりました。')).toBeVisible();
  await page.unroute((u) => u.pathname === '/').catch(() => undefined);
  await page.getByRole('button', { name: '読み込み直す' }).click();
  await expect(page.locator('.kd-update')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '学習範囲' })).toBeVisible();
});
