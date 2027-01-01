import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, beforeEach, test } from 'node:test';
import { mockLaunch, mockPlain, settings } from './app-sites.mjs';

const home = mkdtempSync(join(tmpdir(), 'lp-app-'));
process.env.LP_HOME = home;
const { checkRequest, Engine } = await import('../app/engine.mjs');
const { closePlainChrome, profilePid } = await import('../src/chrome.mjs');
const { chromeProfile } = await import('../src/paths.mjs');
let engine, events, hits, mode;
beforeEach(() => {
  rmSync(join(home, 'journal.json'), { force: true });
  events = []; hits = []; mode = {};
  engine = new Engine({ launch: mockLaunch(chromeProfile, hits, mode), plain: mockPlain(chromeProfile), ask: async () => [], settings, emit: (n, d) => events.push([n, d]) });
});
afterEach(async () => { await engine.close(); await closePlainChrome(chromeProfile); });
after(() => rmSync(home, { recursive: true, force: true }));
const until = async (f) => { for (let i = 0; i < 100; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail('не дождался'); };
const results = () => engine.report.map((r) => `${r.sku}/${r.platform}:${r.status}${r.status === 'failed' ? ` ${r.note}` : ''}`);
const saved = () => hits.filter((h) => h.endsWith('/SAVED')).length;

test('принимает только артикулы и три команды', () => {
  assert.deepEqual(checkRequest({ mode: 'upload', skus: ['A0175', 'A0175'] }), { mode: 'upload', skus: ['A0175'] });
  for (const skus of [['--again'], ['A0175=5'], ['a; rm -rf /1'], ['../1'], [], 'A0175', [{}], Array(21).fill('A0175')])
    assert.throws(() => checkRequest({ mode: 'upload', skus }));
  assert.throws(() => checkRequest({ mode: 'inspect', skus: ['A0175'] }));
  assert.throws(() => checkRequest());
});

test('Chrome запускается без открытого порта; фото находятся по артикулу', async () => {
  engine.find('A0175');
  await engine.openChrome();
  engine.find('A9999');
  await until(() => engine.found.get('A9999')?.status === 'missing' && engine.found.get('A0175')?.status === 'ok');
  assert.match(engine.found.get('A0175').photo, /^data:image\/png/);
  assert.match(engine.found.get('A0175').title, /Stone Island/);
  const chrome = readdirSync('/proc').filter((d) => /^\d+$/.test(d)).map((d) => { try { return readFileSync(`/proc/${d}/cmdline`, 'utf8'); } catch { return ''; } })
    .filter((c) => c.includes(home) && !c.includes('--type='));
  assert.equal(chrome.length, 1);
  assert.match(chrome[0], /remote-debugging-pipe/);
  assert.doesNotMatch(chrome[0], /remote-debugging-port|disable-extensions|use-mock-keychain/);
  await mode.context.close();
  await until(() => engine.chrome === 'off');
});

test('загружает, помнит сохранённое, повторяет только по просьбе', async () => {
  await engine.openChrome();
  await engine.start({ mode: 'upload', skus: ['A0175'] });
  assert.deepEqual(results(), ['A0175/ebay:saved', 'A0175/grailed:saved']);
  assert.ok(!hits.some((h) => h.endsWith('/PUBLISHED')));
  assert.throws(() => engine.canRepeat({ sku: 'A0175', platform: 'ebay' }), /не нужно/);
  await engine.start({ mode: 'upload', skus: ['A0175'] });
  assert.deepEqual(engine.report.map((r) => [r.status, r.before]), [['skipped', 'saved'], ['skipped', 'saved']]);
  assert.equal(saved(), 2);
  assert.throws(() => engine.canRepeat({ sku: 'A0166', platform: 'ebay' }));
  await engine.repeat({ sku: 'A0175', platform: 'ebay' });
  assert.equal(saved(), 3);
});

test('«Остановить» не сохраняет незаконченное', async () => {
  mode.slowForm = 1500;
  await engine.openChrome();
  const work = engine.start({ mode: 'upload', skus: ['A0175', 'A0166'] });
  await assert.rejects(engine.start({ mode: 'upload', skus: ['A0223'] }), /уже идёт/);
  await until(() => events.some(([n, d]) => n === 'step' && d.step === 'form'));
  engine.stop();
  await work;
  assert.equal(saved(), 0);
  assert.deepEqual([...new Set(engine.report.map((r) => r.status))], ['stopped']);
  assert.equal(engine.report.length, 4);
});

test('привязка сообщает итог по каждой площадке', async () => {
  await engine.openChrome();
  await engine.start({ mode: 'link', skus: ['A0175'] });
  assert.deepEqual(engine.report.map((r) => r.mode), ['link', 'link']);
  assert.ok(engine.report.every((r) => !['linked', 'already'].includes(r.status)));
});

test('обычный Chrome открывается без управления и возвращается скрипту', { skip: process.platform === 'linux' && !process.env.DISPLAY && 'нет экрана' }, async () => {
  await engine.openChrome();
  await engine.freeChrome(true);
  assert.equal(engine.chrome, 'free');
  assert.equal(engine.context, null);
  const command = readFileSync(`/proc/${profilePid(chromeProfile)}/cmdline`, 'utf8');
  assert.doesNotMatch(command, /remote-debugging/);
  assert.match(command, /ebay\.com\/sh\/lst\/drafts.*grailed\.com\/sell\/drafts/);
  await engine.start({ mode: 'upload', skus: ['A0175'] }); // забирает Chrome обратно
  assert.deepEqual(results(), ['A0175/ebay:saved', 'A0175/grailed:saved']);
  await engine.freeChrome();
  process.kill(profilePid(chromeProfile), 'SIGTERM');
  await until(() => engine.chrome === 'off');
});

test('проверка «вы не бот» на Grailed: понятная ошибка, eBay сохранён', async () => {
  mode.guard = true;
  await engine.openChrome();
  await engine.start({ mode: 'upload', skus: ['A0175'] });
  assert.deepEqual(engine.report.map((r) => r.status), ['saved', 'failed']);
  assert.match(engine.report[1].note, /вы не бот/);
  await engine.start({ mode: 'link', skus: ['A0175'] });
  assert.match(engine.report.find((r) => r.platform === 'grailed').note, /вы не бот/);
});

test('фото ищутся, если артикул ввели при обычном или закрытом Chrome', async () => {
  engine.find('A0175');
  await engine.start({ mode: 'link', skus: ['A0175'] });
  assert.equal(engine.found.get('A0175').status, 'ok');
  assert.ok(events.findIndex(([n, d]) => n === 'item' && d.photo) < events.findIndex(([n]) => n === 'step'));
  await mode.context.close();
  await until(() => engine.chrome === 'off');
  engine.find('A0166');
  assert.equal(engine.found.get('A0166').status, 'wait');
  await engine.openChrome();
  await until(() => engine.found.get('A0166').status === 'ok');
});

test('артикул, введённый в момент закрытия вкладки поиска, не теряется', async () => {
  await engine.openChrome();
  const open = mode.context.newPage.bind(mode.context);
  let late = true;
  mode.context.newPage = async () => {
    const page = await open();
    const close = page.close.bind(page);
    page.close = async () => { if (late) { late = false; engine.find('A0166'); } await close(); };
    return page;
  };
  engine.find('A0175');
  await until(() => engine.found.get('A0166')?.status === 'ok');
});

test('фото: тип по содержимому, запасной путь через карточку, видимая ошибка', async () => {
  const png = Buffer.from('89504e470d0a1a0a00', 'hex');
  await engine.openChrome();
  mode.type = 'binary/octet-stream';
  mode.image = () => png;
  engine.find('A0175');
  await until(() => engine.found.get('A0175')?.status === 'ok');
  assert.match(engine.found.get('A0175').photo, /^data:image\/png/);
  mode.image = (name) => (name === 'big' ? png : Buffer.from('<html>'));
  engine.find('A0166');
  await until(() => engine.found.get('A0166')?.status === 'ok');
  assert.match(engine.found.get('A0166').photo, /^data:image\/png/);
  mode.image = () => Buffer.from('<html>');
  engine.find('A0223');
  await until(() => engine.found.get('A0223')?.status === 'ok');
  assert.equal(engine.found.get('A0223').photo, '');
  mode.image = () => png;
  engine.find('A0223'); // нажали «ещё раз»
  await until(() => engine.found.get('A0223')?.photo);
});

test('предупреждение о сброшенном шрифте доходит до окна', async () => {
  const { Uploader } = await import('../src/uploader.mjs');
  const old = Uploader.prototype.checkFont;
  Uploader.prototype.checkFont = async () => ', шрифт после сохранения сбросился, поставьте его сами';
  try {
    await engine.openChrome();
    await engine.start({ mode: 'upload', skus: ['A0175'] });
    const row = engine.report.find((r) => r.platform === 'ebay');
    assert.equal(row.status, 'saved');
    assert.ok(/шрифт/i.test(`${row.note} ${row.check}`));
  } finally { Uploader.prototype.checkFont = old; }
});

test('снимок сам открывает форму вещи, ничего не сохраняет и закрывает её', async () => {
  await engine.openChrome();
  engine.find('A0166');
  await until(() => engine.found.get('A0166')?.status === 'ok');
  const text = readFileSync(await engine.snapshot(), 'utf8');
  assert.match(text, /listings\/edit\/1/);
  assert.match(text, /"text": "Title"/);
  assert.match(text, /"type": "file"/);
  assert.doesNotMatch(text, /SECRET/);
  assert.match(text, /"text": "Intended For"/);
  assert.match(text, /"options": \[\s*"Clothes"/);
  assert.ok(!hits.some((h) => /LPSAVED|PICKED/.test(h)));
  assert.ok(!mode.context.pages().some((p) => p.url().includes('/edit/')));
});
