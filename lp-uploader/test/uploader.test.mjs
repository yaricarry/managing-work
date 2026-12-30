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
const settings = { stepTimeout: 1500, tabTimeout: 2500, fillTimeout: 2500, stableMs: 600, saveTimeout: 1500 };

const catalog = `<input class="_myInput_ydvv3_1" placeholder="null"><table>${[[1, 'A-12'], [2, 'A-123'], [3, 'DUP'], [4, 'DUP']]
  .map(([id, sku]) => `<tr><td><div class="titleRow"><a href="/listings/view/${id}">x</a></div></td><td><a href="/listings/edit/${id}"></a></td><td>${sku}</td></tr>`)
  .join('')}</table>`;
const listing = (sku) => `<p>SKU ${sku}</p><button onclick="d.hidden=false">Crosslist</button>
  <div id="d" hidden style="position:fixed;inset:0;background:#000"><h1>${mode.items ?? 1} Item Selected</h1>
  ${['depop', 'ebay', 'grailed', 'listperfectly'].map((m) => `<button class="market ${m === 'depop' ? 'checked' : ''}" id="m_${m}"
    style="width:70px;height:70px;background-image:url(chrome-extension://x/img/marketplaces/${m}.svg)" onclick="this.classList.toggle('checked')"></button>`).join('')}
  <button onclick="const on=(m)=>document.getElementById('m_'+m).classList.contains('checked');
    if(on('depop'))fetch('/PUBLISHED');
    if(on('ebay'))window.open('https://www.ebay.com/lstng?s=${sku}');
    if(on('grailed'))window.open('https://www.grailed.com${mode.live ? '/listings/5/edit' : '/drafts/7/edit'}?s=${sku}')">Crosslist</button>
  <button onclick="fetch('/PUBLISHED')">Delist/Relist</button><button onclick="fetch('/PUBLISHED')">End Listing</button><button onclick="fetch('/PUBLISHED')">Update</button>
  <label><input type="checkbox">Select to Mark Sold</label></div>`;
const form = (host, sku) => {
  const eb = host === 'ebay';
  const act = mode.noConfirm ? '' : `location='${eb ? '/sh/lst/drafts' : '/sell/drafts'}'`;
  const photo = eb ? '<button id="uploader-thumbnails-ux__image0" aria-label="Edit or view photo 1">Main</button>' : '<button title="Remove Photo">×</button>';
  return `<input name="title"><iframe id="f"></iframe><div id="ph"></div><button aria-label="Empty Slot. Upload Photo"></button>
  ${eb ? '' : '<button>Department / Category</button><button class="selectAddressButton">HOME ADDRESS</button>'}
  <button onclick="fetch('/PUBLISHED')">${eb ? 'List it' : 'PUBLISH'}</button>
  <button onclick="fetch('/SAVED');${act}">${mode.badSave ?? (eb ? 'Save for later' : 'SAVE EDITS')}</button>
  <script>setTimeout(()=>{document.querySelector('input').value='Nice jacket';
  f.contentDocument.body.innerText='desc ${mode.wrongSku ? 'OTHER' : sku}';
  ph.innerHTML='${mode.noPhotos ? '' : photo}'},300)</script>`;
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
    if (/drafts$/.test(u.pathname)) return html(mode.notListed ? 'Drafts: empty' : 'Drafts: Nice jacket');
    if (/^\/(drafts|listings)\/\d\/edit$/.test(u.pathname) && u.hostname.includes('grailed')) return html(form('grailed', u.searchParams.get('s')));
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
  assert.deepEqual(statuses(await go(['A-12'], { again: true })), ['A-12/ebay:saved', 'A-12/grailed:saved']);
});

test('заполнение ИИ идёт до сохранения; испорченная им форма не сохраняется', async () => {
  const run = (sku, fill) => new Uploader(context, journal, { log: () => {}, settings, fill }).run(parseArgs([sku]).items, { only: ['ebay'] });
  const ok = await run('A-12', async () => {
    assert.deepEqual(hits, []);
    return 'ИИ заполнил полей: 2';
  });
  assert.equal(ok[0].status, 'saved');
  assert.match(ok[0].note, /полей: 2/);
  hits.length = 0;
  const bad = await run('A-123', async (tab) => { await tab.locator('input').first().fill(''); return ''; });
  assert.equal(bad[0].status, 'failed');
  assert.deepEqual(hits, []);
});

test('--only снимает лишнюю площадку', async () => {
  assert.deepEqual(statuses(await go(['A-12'], { only: ['ebay'] })), ['A-12/ebay:saved']);
  assert.ok(!context.pages().some((p) => p.url().includes('grailed')));
});

test('check ничего не сохраняет', async () => {
  assert.deepEqual(statuses(await go(['A-12'], { checkOnly: true })), ['A-12/ebay:checked', 'A-12/grailed:checked']);
  assert.deepEqual(hits, []);
});

for (const [name, m, why] of [['чужой SKU в форме', { wrongSku: true }, /страница: та, название: есть, SKU: нет, фото: 1/], ['нет фото', { noPhotos: true }, /SKU: есть, фото: 0/], ['кнопка не та', { badSave: 'Save draft & publish' }, /не нашёл кнопку сохранения/]])
  test(`не сохраняет: ${name}`, async () => {
    mode = m;
    const r = await go(['A-12']);
    assert.deepEqual(statuses(r), ['A-12/ebay:failed', 'A-12/grailed:failed']);
    for (const x of r) assert.match(x.note, why);
    assert.deepEqual(hits, []);
    assert.deepEqual(statuses(await go(['A-12'])), ['A-12/ebay:skipped', 'A-12/grailed:skipped']);
  });

test('Grailed: предупреждает о категории, опубликованную вещь не трогает', async () => {
  assert.match((await go(['A-12'], { only: ['grailed'] }))[0].note, /категория не заполнена/);
  hits = [];
  mode = { live: true };
  const r = await go(['A-123'], { only: ['grailed'] });
  assert.match(r[0].note, /страница: не та/);
  assert.deepEqual(hits, []);
});

test('в окне LP выбрана не одна вещь: Crosslist не подтверждён', async () => {
  mode = { items: 2 };
  const r = await go(['A-12']);
  assert.match(r[0].note, /не одна вещь/);
  assert.ok(!context.pages().some((p) => /ebay|grailed/.test(p.url())));
});

test('список черновиков без нашей вещи: unclear', async () => {
  mode = { notListed: true };
  assert.deepEqual(statuses(await go(['A-12'], { only: ['ebay'] })), ['A-12/ebay:unclear']);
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
  await p.goto('https://www.grailed.com/drafts/7/edit?s=SECRET');
  await p.waitForTimeout(500);
  await p.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<button><img alt="g-icon" src="/icons/grailed.svg?x=1"></button><div class="DesignerAutocomplete"><div><span>Denham</span></div></div><div role="menuitem">Menswear</div>'));
  const s = JSON.stringify(await inspect(context));
  assert.match(s, /"text":"Denham"/);
  assert.match(s, /"text":"Menswear"/);
  assert.match(s, /g-icon \/icons\/grailed\.svg/);
  assert.match(s, /SAVE EDITS/);
  assert.doesNotMatch(s, /Nice jacket|SECRET|HOME ADDRESS/);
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
  assert.deepEqual(parseArgs(['A,B=77', 'C=https://my.listperfectly.com/listings/edit/9', '--only=ebay', '--retry', '--no-ai']), {
    items: [{ sku: 'A', id: null }, { sku: 'B', id: '77' }, { sku: 'C', id: '9' }], only: ['ebay'], retry: true, again: false, ai: false });
  assert.throws(() => parseArgs(['--only=etsy']));
  assert.equal(parseArgs(['A', '--again']).again, true);
  assert.ok(!skuPattern('A-12').test('A-123') && skuPattern('A-12').test('x\nA-12'));
});
