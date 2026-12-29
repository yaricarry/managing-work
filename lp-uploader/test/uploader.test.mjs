// Сайты здесь — упрощённые макеты. Тесты проверяют логику и предохранители,
// а не соответствие настоящей вёрстке LP, eBay и Grailed.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { chromium } from 'playwright-core';
import { parseArgs, skuPattern } from '../src/args.mjs';
import { platforms } from '../src/config.mjs';
import { Journal } from '../src/journal.mjs';
import { inspect, Uploader } from '../src/uploader.mjs';

let browser, context, journal, hits, mode;
const settings = { stepTimeout: 1500, optionalTimeout: 700, tabTimeout: 2500, fillTimeout: 3000, stableMs: 600, saveTimeout: 1500 };

const catalog = `<input placeholder="     Search everything"><table>
  <tr><td><a href="/listings/edit/1">x</a></td><td>A-12</td></tr>
  <tr><td><a href="/listings/edit/2">x</a></td><td>A-123</td></tr>
  <tr><td><a href="/listings/edit/3">x</a></td><td>DUP</td></tr>
  <tr><td><a href="/listings/edit/4">x</a></td><td>DUP</td></tr></table>`;
const listing = (sku) => `<p>SKU: ${sku}</p><button onclick="d.hidden=false">Crosslist</button>
  <div id="d" hidden style="position:fixed;inset:0;background:#000"><label><input type="checkbox" id="e">eBay</label><label><input type="checkbox" id="g" checked>Grailed</label>
  <button onclick="if(e.checked)window.open('https://www.ebay.com/lstng?s=${sku}');if(g.checked)window.open('https://www.grailed.com/sell?s=${sku}')">Crosslist</button><button onclick="fetch('/PUBLISHED')">End Listing</button></div>`;
const form = (host, sku) => {
  const img = host === 'ebay' ? 'https://i.ebayimg.com/a.jpg' : 'https://media-assets.grailed.com/a.jpg';
  const save = host === 'ebay' ? 'Save for later' : 'Save as draft';
  const act = mode.noConfirm ? '' : host === 'ebay' ? "location='/sh/lst/drafts'" : "document.body.append('Draft saved')";
  return `<input name="title"><iframe id="f"></iframe><div id="ph"></div>
  <button onclick="fetch('/PUBLISHED')">${host === 'ebay' ? 'List it' : 'Publish'}</button>
  <button onclick="fetch('/SAVED');${act}">${mode.badSave ?? save}</button>
  <script>setTimeout(()=>{document.querySelector('input').value='Nice jacket';
  f.contentDocument.body.innerText='desc ${mode.wrongSku ? 'OTHER' : sku}';
  ph.innerHTML='${mode.noPhotos ? '' : `<img src="${img}">`}'},300)</script>`;
};

before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium',
    proxy: { server: 'http://127.0.0.1:9' }, // тесты не выходят в сеть: всё отвечает макет
  });
});
after(() => browser.close());
beforeEach(async () => {
  await context?.close();
  context = await browser.newContext();
  hits = [];
  mode = {};
  journal = new Journal(join(mkdtempSync(join(tmpdir(), 'lpu-')), 'j.json'));
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    const html = (body) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><body>${body}` });
    if (/PUBLISHED|SAVED/.test(u.pathname)) hits.push(`${u.hostname}${u.pathname}`);
    if (mode.login && u.hostname.includes('ebay.com') && u.pathname !== '/signin')
      return html("<script>location='/signin'</script>");
    if (u.pathname === '/listings') return html(catalog);
    const id = u.pathname.match(/view\/(\d)/)?.[1];
    if (id) return html(listing({ 1: 'A-12', 2: 'A-123' }[id] ?? 'DUP'));
    if (u.pathname === '/lstng') return html(form('ebay', u.searchParams.get('s')));
    if (u.pathname === '/sell') return html(form('grailed', u.searchParams.get('s')));
    return html('');
  });
});
const go = (skus, opts) => new Uploader(context, journal, { log: process.env.VERBOSE ? console.log : () => {}, settings }).run(parseArgs(skus).items, opts);
const statuses = (r) => r.map((x) => `${x.sku}/${x.platform}:${x.status}`);

test('сохраняет черновики на обеих площадках и ничего не публикует', async () => {
  assert.deepEqual(statuses(await go(['A-12', 'A-123'])), [
    'A-12/ebay:saved', 'A-12/grailed:saved', 'A-123/ebay:saved', 'A-123/grailed:saved']);
  assert.equal(hits.length, 4);
  assert.ok(hits.every((h) => h.endsWith('/SAVED')));
  // Повтор не создаёт дублей, даже с --retry
  assert.deepEqual(statuses(await go(['A-12'], { retry: true })), ['A-12/ebay:skipped', 'A-12/grailed:skipped']);
  assert.equal(hits.length, 4);
});

test('--only снимает лишнюю площадку', async () => {
  assert.deepEqual(statuses(await go(['A-12'], { only: ['ebay'] })), ['A-12/ebay:saved']);
  assert.ok(!context.pages().some((p) => p.url().includes('grailed')));
});

test('check ничего не сохраняет', async () => {
  assert.deepEqual(statuses(await go(['A-12'], { checkOnly: true })), ['A-12/ebay:checked', 'A-12/grailed:checked']);
  assert.deepEqual(hits, []);
});

for (const [name, m, why] of [['чужой SKU в форме', { wrongSku: true }, /SKU: нет, фото: 1/], ['нет фото', { noPhotos: true }, /SKU: есть, фото: 0/], ['кнопка не та', { badSave: 'Save draft & publish' }, /не нашёл кнопку сохранения/]])
  test(`не сохраняет: ${name}`, async () => {
    mode = m;
    const r = await go(['A-12']);
    assert.deepEqual(statuses(r), ['A-12/ebay:failed', 'A-12/grailed:failed']);
    for (const x of r) assert.match(x.note, why);
    assert.deepEqual(hits, []);
    assert.deepEqual(statuses(await go(['A-12'])), ['A-12/ebay:skipped', 'A-12/grailed:skipped']);
  });

test('без подтверждения — unclear, без автоповтора', async () => {
  mode = { noConfirm: true };
  assert.deepEqual(statuses(await go(['A-12'], { only: ['ebay'] })), ['A-12/ebay:unclear']);
  assert.deepEqual(statuses(await go(['A-12'], { only: ['ebay'] })), ['A-12/ebay:skipped']);
  assert.equal(hits.length, 1);
});

test('повторяющийся SKU и несовпавший ID не трогает, журнал чист', async () => {
  const r = await go(['DUP', 'A-12=2']);
  assert.ok(r.every((x) => x.status === 'failed'));
  assert.match(r[0].note, /нескольких/);
  assert.deepEqual(journal.data, {});
});

test('запрос входа на eBay не мешает Grailed', async () => {
  mode = { login: true };
  const r = await go(['A-12']);
  assert.deepEqual(statuses(r), ['A-12/ebay:failed', 'A-12/grailed:saved']);
  assert.match(r[0].note, /вход/);
});

test('inspect не выдаёт введённые значения', async () => {
  const p = await context.newPage();
  await p.goto('https://www.grailed.com/sell?s=SECRET');
  await p.waitForTimeout(500);
  await p.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<button><img alt="g-icon" src="/icons/grailed.svg?x=1"></button>'));
  const s = JSON.stringify(await inspect(context));
  assert.match(s, /g-icon \/icons\/grailed\.svg/);
  assert.match(s, /Save as draft/);
  assert.doesNotMatch(s, /Nice jacket|SECRET/);
});

test('запрещённую кнопку не нажимает, даже если она прописана в настройках', async () => {
  const old = platforms.ebay.save;
  platforms.ebay.save = /^List it$/;
  try {
    const r = await go(['A-12'], { only: ['ebay'] });
    assert.match(r[0].note, /запрещена/);
    assert.deepEqual(hits, []);
  } finally {
    platforms.ebay.save = old;
  }
});

test('разбор аргументов', () => {
  assert.deepEqual(parseArgs(['A,B=77', 'C=https://my.listperfectly.com/listings/edit/9', '--only=ebay', '--retry']), {
    items: [{ sku: 'A', id: null }, { sku: 'B', id: '77' }, { sku: 'C', id: '9' }], only: ['ebay'], retry: true });
  assert.throws(() => parseArgs(['--only=etsy']));
  assert.ok(!skuPattern('A-12').test('A-123') && skuPattern('A-12').test('x\nA-12'));
});
