import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import { bbl, bin, demo, file, openFiles, watch } from './helpers.ts';

test('лог із файлу: діагнози, і жодного запиту за межі сайту', async ({ page, context }) => {
  const errors = watch(page);
  const outside: string[] = [];
  context.on('request', (r) => { if (!/^(http:\/\/localhost:\d+\/|blob:|data:)/.test(r.url())) outside.push(r.url()); });
  await page.goto('/');
  const during: string[] = [];
  context.on('request', (r) => during.push(`${r.method()} ${r.postDataBuffer()?.length ?? 0}`));
  await page.locator('.drop input[type=file]').setInputFiles([file('flight.bin', bin({ vibe: [20, 22, 70], clipPerSecond: 2 }))]);
  await expect(page.locator('.verdict h1')).toHaveText('Не піднімай борт, доки не розберешся');
  await expect(page.locator('.top3 li').first()).toContainText(/вібрація|Акселерометр/);
  for (const t of ['timeline', 'vibration', 'pid', 'power', 'nav', 'findings', 'params', 'report']) {
    await page.locator(`.tabs a[href="#/log/${t}"]`).click();
    await expect(page.locator('main h1').first()).toBeVisible();
  }
  expect(outside).toEqual([]);
  expect(during.every((x) => x === 'GET 0')).toBe(true);
  expect(errors).toEqual([]);
});

test('CSP забороняє зʼєднання назовні', async ({ page }) => {
  await page.goto('/');
  const r = await page.evaluate(() => fetch('https://example.com/').then(() => 'sent', () => 'blocked'));
  expect(r).toBe('blocked');
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toContain("connect-src 'self'");
});

test('демо відкривається без власного логу; відрізок перераховує висновки', async ({ page }) => {
  await demo(page, 0);
  await expect(page.locator('.verdict h1')).toBeVisible();
  await expect(page.locator('.top3')).toContainText('Резонанс');
  const box = (await page.locator('.strip-box').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + 20);
  const before = await page.locator('.strip-range').textContent();
  await page.locator('.tabs a[href="#/log/timeline"]').click();
  const cell = page.locator('table tbody tr').first().locator('td').first();
  await expect(cell).toBeVisible();
  const whole = await cell.textContent();
  const plot = (await page.locator('.plot-box').first().boundingBox())!;
  await page.mouse.move(plot.x + plot.width * 0.5, plot.y + 50);
  await page.mouse.down();
  await page.mouse.move(plot.x + plot.width * 0.6, plot.y + 50, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('.strip-range')).not.toHaveText(before!);
  await expect(cell).not.toHaveText(whole!);
});

test('погані файли пояснено, добрий поруч усе одно відкрито', async ({ page }) => {
  const good = bbl();
  await openFiles(page, file('empty.bin', ''), file('photo.bbl', 'це не журнал'), file('cut.bbl', good.slice(0, good.byteLength * 0.6)));
  await expect(page.locator('.notice.bad')).toHaveCount(2);
  await expect(page.locator('.notices')).toContainText('Файл порожній');
  await expect(page.locator('.overview .verdict')).toBeVisible();
  await expect(page.locator('.overview')).toContainText('Файл обірвано');
});

test('кілька записів у .bbl: вибір, найбільший виділено', async ({ page }) => {
  const a = Buffer.from(bbl({ seconds: 4 })), b = Buffer.from(bbl());
  await openFiles(page, { name: 'multi.bbl', mimeType: 'application/octet-stream', buffer: Buffer.concat([a, b]) });
  await expect(page.locator('.pick li')).toHaveCount(2);
  await page.locator('.pick button.primary').click();
  await expect(page.locator('.overview .verdict')).toBeVisible();
});

test('звіт: чернетка переживає перезавантаження, файл самодостатній і без координат', async ({ page }) => {
  const log = file('a.bbl', bbl());
  await openFiles(page, log);
  await page.locator('.overview .verdict').waitFor();
  await page.locator('.tabs a[href="#/log/report"]').click();
  await page.getByLabel('Висновок').fill('Перевірив мотор 3 <b>&');
  await expect(page.getByText('Чернетку збережено')).toBeVisible();
  await page.reload();
  await openFiles(page, log);
  await page.locator('.overview .verdict').waitFor();
  await page.locator('.tabs a[href="#/log/report"]').click();
  await expect(page.getByLabel('Висновок')).toHaveValue('Перевірив мотор 3 <b>&');
  await expect(page.locator('.paper svg').first()).toBeVisible();
  const down = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Зберегти HTML' }).click();
  const html = readFileSync(await (await down).path(), 'utf8');
  expect(html).toContain('Перевірив мотор 3 &lt;b&gt;&amp;');
  expect(html).toContain('<svg');
  expect(html).not.toMatch(/<script|src="|https?:\/\/(?!www\.w3)/);
  expect(html).not.toMatch(/50[.,]0\d{3,}|30[.,]0\d{3,}/);
});

test('порівняння демо-пари дає вердикт і список змін', async ({ page }) => {
  await demo(page, 3);
  await expect(page.locator('.verdict h2')).toHaveText('Стало краще');
  await expect(page.locator('.compare')).toContainText('d_roll');
  await expect(page.locator('.verdict')).toContainText('Змінено одне');
  await page.locator('.toolbar select').nth(2).selectOption('manoeuvre');
  await expect(page.locator('.compare')).toContainText('кореляція');
});

test('назви демо перекладаються, «Поміняти місцями» лишає зрозумілу легенду', async ({ page }) => {
  await demo(page, 3);
  await expect(page.locator('.compare .verdict')).toBeVisible({ timeout: 40_000 });
  await page.getByRole('button', { name: 'Поміняти місцями' }).click();
  await expect(page.locator('.compare figcaption').first()).toContainText('До: Демо, D = 34');
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.locator('.compare select').first()).toContainText('Demo, D = 34');
});

test('журнал: зберегти, експортувати, стерти, імпортувати', async ({ page }) => {
  await demo(page, 2);
  await page.getByRole('button', { name: 'Додати в журнал' }).click();
  await expect(page.getByRole('button', { name: 'Збережено в журналі' })).toBeVisible();
  await page.goto('/#/journal');
  await expect(page.locator('.journal tbody tr')).toHaveCount(1);
  const down = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Експорт бази' }).click();
  const text = readFileSync(await (await down).path(), 'utf8');
  expect(text).not.toMatch(/lat|lon|mcu/i);
  page.on('dialog', (d) => void d.accept());
  await page.locator('.journal').getByRole('button', { name: 'Видалити' }).click();
  await expect(page.locator('.journal')).toHaveCount(0);
  await page.locator('#backup-file').setInputFiles([file('b.json', '{"bad":1}')]);
  await expect(page.locator('.callout.bad')).toBeVisible();
  await page.locator('#backup-file').setInputFiles([file('b.json', text)]);
  await expect(page.locator('.journal tbody tr')).toHaveCount(1);
});

test('борти: правка зберігається, неправильне число — ні', async ({ page }) => {
  await page.goto('/#/crafts');
  await page.getByRole('button', { name: 'fpv10-mark4' }).click();
  const cells = page.getByLabel('Банок');
  await cells.fill('99');
  await cells.blur();
  await expect(cells).toHaveValue('6');
  await page.getByLabel('Нотатки').fill('перевірити GPS');
  await expect(page.getByText('Збережено')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'fpv10-mark4' }).click();
  await expect(page.getByLabel('Нотатки')).toHaveValue('перевірити GPS');
});

test('параметри: пошук і порівняння з diff all', async ({ page }) => {
  await demo(page, 2);
  await page.goto('/#/log/params');
  await page.locator('main input[type=search]').fill('gyro_lpf');
  await expect(page.locator('.param').first()).toContainText('gyro_lpf');
  await page.locator('main input[type=file]').setInputFiles([file('d.txt', 'set p_roll = 60\nset d_roll = 30\n')]);
  await expect(page.locator('main')).toContainText('p_roll');
});

test('навчання: вправа, приклад і дерево GPS', async ({ page }) => {
  await page.goto('/#/learn/quiz');
  await page.locator('.options button').first().click();
  await expect(page.locator('.options .right')).toHaveCount(1);
  await page.goto('/#/learn/gps');
  await page.getByRole('button', { name: 'Так', exact: true }).click();
  await page.getByRole('button', { name: 'Так', exact: true }).click();
  await expect(page.locator('.tree-now')).toContainText('Контакт');
  await expect(page.locator('.tree-now')).toContainText('не доведена причина');
  await page.goto('/#/learn');
  await expect(page.locator('.learn .plot')).toHaveCount(2, { timeout: 40_000 });
});

for (const [w, h] of [[390, 844], [768, 1024], [1920, 1080]] as const) test(`${w} px: нічого не вилазить за край`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h });
  await demo(page, 0);
  for (const r of ['', 'log/overview', 'log/timeline', 'log/vibration', 'log/pid', 'log/power', 'log/nav', 'log/findings', 'log/params', 'log/report', 'compare', 'journal', 'crafts', 'learn', 'learn/gps']) {
    await page.goto(`/#/${r}`);
    await page.locator('main h1, main h2').first().waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), r).toBeLessThanOrEqual(0);
  }
});

test('телефон: шапка лога лишає місце висновку, активна вкладка видна', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await demo(page, 0);
  await page.goto('/#/log/params');
  await page.locator('main h1, main h2').first().waitFor();
  expect((await page.locator('.tabs').boundingBox())!.y).toBeLessThan(844 * 0.3);
  const box = (await page.locator('.tabs [aria-current]').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

test('збільшений удвічі текст не ламає сторінку', async ({ page }) => {
  await demo(page, 0);
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  for (const r of ['log/overview', 'log/timeline', 'log/power']) {
    await page.goto(`/#/${r}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), r).toBeLessThanOrEqual(0);
  }
});

test('з клавіатури: демо, вкладки, курсор графіка, відрізок', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.locator('.skip')).toBeFocused();
  await page.locator('.demo-open').nth(2).focus();
  await page.keyboard.press('Enter');
  await page.locator('.overview .verdict').waitFor();
  await page.locator('.tabs a[href="#/log/timeline"]').focus();
  await page.keyboard.press('Enter');
  const plot = page.locator('.plot-box').first();
  await plot.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.tip').first()).toBeVisible();
  const range = page.locator('.strip-range');
  const was = await range.textContent();
  await page.locator('.grip.a').focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await expect(range).not.toHaveText(was!);
});

for (const theme of ['light', 'dark'] as const) test(`доступність (${theme}): контраст, назви, ролі`, async ({ page }) => {
  const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize({ width: theme === 'dark' ? 390 : 1280, height: 900 });
  await demo(page, 1);
  await page.evaluate(axe);
  for (const r of ['', 'log/overview', 'log/timeline', 'log/vibration', 'log/pid', 'log/power', 'log/nav', 'log/findings', 'log/params', 'log/report', 'compare', 'journal', 'crafts', 'learn', 'learn/quiz', 'learn/gps']) {
    await page.evaluate((h) => { location.hash = `#/${h}`; }, r);
    await page.locator('main h1, main h2').first().waitFor();
    const bad = await page.evaluate(async () => {
      type Axe = { run: (d: Document, o: object) => Promise<{ violations: { id: string; nodes: { target: unknown }[] }[] }> };
      const x = await (window as unknown as { axe: Axe }).axe.run(document, { resultTypes: ['violations'] });
      return x.violations.map((v) => `${v.id}: ${String(v.nodes[0]!.target)}`);
    });
    expect(bad, r).toEqual([]);
  }
});

test('англійська й темна тема зберігаються', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.locator('h1')).toHaveText('What happened to the craft?');
  await page.locator('.prefs select').selectOption('dark');
  await page.reload();
  await expect(page.locator('h1')).toHaveText('What happened to the craft?');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('.demo-open').nth(1).click();
  await page.locator('.overview .verdict').waitFor();
  for (const t of ['overview', 'vibration', 'findings', 'report']) {
    await page.goto(`/#/log/${t}`);
    await page.locator('main h1').first().waitFor();
    const text = await page.locator('main').innerText();
    expect(text.match(/[а-яіїєґ]{3,}/gi), t).toBeNull();
  }
});

test('після першого візиту працює без мережі', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).length)).toBe(1);
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await page.locator('.demo-open').nth(2).click();
  await expect(page.locator('.overview .verdict')).toBeVisible();
});

test('завантаження можна скасувати', async ({ page }) => {
  const b = Buffer.from(bbl({ seconds: 60 }));
  await page.goto('/');
  await page.locator('.drop input[type=file]').setInputFiles([file('big.bbl', Buffer.concat(Array.from({ length: 1 }, () => b)).buffer as ArrayBuffer)]);
  const cancel = page.locator('.notice').getByRole('button', { name: 'Скасувати' });
  await cancel.click({ timeout: 5000 });
  await expect(page.locator('.notice')).toHaveCount(0);
  await expect(page.locator('.overview')).toHaveCount(0);
});
