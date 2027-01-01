// Окно целиком: ввод, запуск, итог. На Linux нужен экран: xvfb-run npm test
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { _electron } from 'playwright-core';
import { closePlainChrome } from '../src/chrome.mjs';

const skip = process.platform === 'linux' && !process.env.DISPLAY && 'нет экрана';
const home = mkdtempSync(join(tmpdir(), 'lp-win-'));
const shot = async (name) => process.env.LP_SHOTS && win.screenshot({ path: join(process.env.LP_SHOTS, `app-${name}.png`) });
let app, win;
const errors = [];
before(async () => {
  if (skip) return;
  app = await _electron.launch({ executablePath: createRequire(import.meta.url)('electron'),
    args: ['--no-sandbox', join(import.meta.dirname, 'app-main.mjs'), `--user-data-dir=${home}/electron`], env: { ...process.env, LP_HOME: home } });
  win = await app.firstWindow();
  win.on('pageerror', (e) => errors.push(e.message));
  win.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  win.setDefaultTimeout(15_000);
});
after(async () => {
  await app?.close();
  await closePlainChrome(join(home, '.lp-uploader-chrome'));
  rmSync(home, { recursive: true, force: true });
});

test('окно: от ввода артикулов до итога', { skip }, async () => {
  assert.match(await win.innerText('#cs'), /закрыт/);
  await win.fill('#sku', 'a0175 ');
  assert.ok(await win.isDisabled('#up'));
  await shot('closed');
  await win.click('#cb');
  await win.waitForSelector('.chrome.on');
  await win.fill('#sku', 'A0166 rm -rf A9999 ');
  assert.match(await win.innerText('#hint'), /Не похоже на артикул: rm, -rf/);
  await win.fill('#sku', '');
  await win.waitForSelector('.pic.none');
  assert.match(await win.innerText('#hint'), /Нет в каталоге LP: A9999/);
  assert.equal(await win.locator('.tag img').count(), 2);
  await shot('enter');
  await win.click('[aria-label="Убрать A9999"]');

  await app.evaluate(() => { globalThis.mode.deny = true; });
  await win.click('#up');
  await win.waitForSelector('#error:not([hidden])');
  assert.match(await win.innerText('#error'), /Touch ID не подтверждён/);
  assert.equal(await win.locator('.tag').count(), 2);
  await app.evaluate(() => { globalThis.mode.deny = false; });

  await win.click('#up');
  await win.waitForSelector('.seam');
  await win.waitForTimeout(900);
  await shot('run');
  await win.waitForSelector('#back:not([hidden])', { timeout: 40_000 });
  await shot('done');
  assert.equal(await win.innerText('#sum'), 'Черновики готовы: 2 вещи');
  await win.click('#see');
  await win.waitForFunction(() => document.querySelector('#see').hidden);
  assert.equal(await win.innerText('#ln2'), 'Опубликовано, привязать к LP');
  await shot('free');
  const { hits, auth } = await app.evaluate(() => ({ hits: globalThis.hits, auth: globalThis.auth }));
  assert.equal(hits.filter((h) => h.endsWith('/SAVED')).length, 4);
  assert.ok(!hits.some((h) => h.endsWith('/PUBLISHED')));
  assert.equal(auth.length, 2);
});

test('повтор уже загруженной вещи: предупреждение, кнопка, одна площадка', { skip }, async () => {
  // Chrome сейчас обычный: A0223 приложение ещё не видело
  await win.click('#back');
  await win.fill('#sku', 'A0223 ');
  await win.click('#ln');
  await win.waitForSelector('.item[data-sku=A0223] img');
  assert.match(await win.innerText('.item .top span'), /Denham/);
  await win.waitForSelector('#back:not([hidden])', { timeout: 30_000 });
  await win.click('#back');
  await win.fill('#sku', 'A0175 ');
  await win.click('#up');
  await win.waitForSelector('.again');
  await shot('again');
  await app.evaluate(() => { globalThis.mode.refuse = true; });
  await win.click('[aria-label="Загрузить A0175 на Grailed заново"]');
  await win.waitForTimeout(500);
  assert.equal(await win.locator('.again').count(), 2);
  await app.evaluate(() => { globalThis.mode.refuse = false; });
  await win.click('[aria-label="Загрузить A0175 на Grailed заново"]');
  await win.waitForFunction(() => document.querySelectorAll('.again').length === 1 && !document.querySelector('#back').hidden, null, { timeout: 30_000 });
  assert.equal((await app.evaluate(() => globalThis.hits)).filter((h) => h.endsWith('/SAVED')).length, 5);
});

test('карточки LP из Telegram: проверка, заполнение, переход к черновикам', { skip }, async () => {
  await app.evaluate(() => { globalThis.cards = true; });
  await win.click('#back');
  await win.fill('#sku', 'A0175 A0166 ');
  await shot('ready3');
  await win.click('#lp');
  await win.waitForSelector('#review:not([hidden])', { timeout: 30_000 });
  await shot('review');
  assert.equal(await win.innerText('#ok'), 'Заполнить: 2 вещи');
  assert.equal(await win.locator('.pick').first().locator('.strip img').count(), 5);
  await win.click('.pick:nth-child(2) input');
  assert.equal(await win.innerText('#ok'), 'Заполнить: 1 вещь');
  await win.click('#ok');
  await win.waitForSelector('#back:not([hidden])', { timeout: 30_000 });
  await shot('cards-done');
  assert.equal(await win.innerText('#sum'), 'Заполнено 1 из 2');
  assert.match(await win.innerText('.item[data-sku=A0175]'), /Заполнено, не сохранено/);
  assert.match(await win.innerText('.item[data-sku=A0166]'), /Пропущено/);
  // Карточка ещё открыта: без подтверждения на площадки ничего не уходит
  await app.evaluate(() => { globalThis.mode.refuse = true; });
  await win.click('#up2');
  await win.waitForTimeout(500);
  assert.ok(await win.isVisible('#up2'));
  await app.evaluate(() => { globalThis.mode.refuse = false; globalThis.cards = false; });
  assert.ok(!(await app.evaluate(() => globalThis.hits)).some((h) => h.endsWith('/LPSAVED')));
});

test('окно заперто: нет Node, нет перехода на сайты и лишних команд', { skip }, async () => {
  assert.deepEqual(await win.evaluate(() => [typeof require, typeof process, Object.keys(window.app).sort().join()]),
    ['undefined', 'undefined', 'approve,chrome,find,free,mac,on,repeat,start,state,stop']);
  const url = win.url();
  await win.evaluate(() => { location.href = 'https://example.com/'; });
  await win.waitForTimeout(300);
  assert.equal(win.url(), url);
  assert.equal(await win.evaluate(() => window.open('https://example.com/')), null);
  assert.equal(await win.evaluate(() => fetch('https://example.com/').then(() => 'ok', () => 'нет')), 'нет');
  await assert.rejects(win.evaluate(() => window.app.start('upload', ['--again'])), /не похоже на артикул/);
  assert.deepEqual(errors.filter((e) => !/example\.com|Content Security Policy/.test(e)), []);
});
