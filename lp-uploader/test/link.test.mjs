// Макеты: проверяем логику и предохранители, а не настоящую вёрстку.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { chromium } from 'playwright-core';
import { Linker } from '../src/link.mjs';

let browser, context, db, mode, saves;
const settings = { stepTimeout: 1500, searchPause: 150, quiet: 250, formQuiet: 400, saveTimeout: 1500 };
const tiles = ['SOLD', 'eBay', 'Etsy', 'Poshmark', 'Mercari', 'Grailed', 'Depop', 'Vinted'];
const edit = (id) => {
  const c = db[id];
  const field = (label, name, v) => `<div><p>${label}</p><div><input name="${name}" value="${v}"></div></div>`;
  return `<input name="SKU" value="filter"><div id="app"></div><script>setTimeout(()=>{
    app.innerHTML=${JSON.stringify(`<button id="save" aria-disabled="true">Save & Close</button><button>Cancel</button>
      <input name="input_1" placeholder="SKU" value="${c.formSku ?? c.sku}"><textarea name="input_133">Title</textarea>
      <div id="bar" style="height:50px"><h3>Inventory and Sales</h3><button id="arrow">v</button></div><div id="sec"></div>`)};
    const body=${JSON.stringify(`<style>.t{border:1px solid #aaa;width:99px}.t:hover{background:#eee}.on{border-color:green;background:#dfd}</style><h4>Select Sold if Your Listing Has Been Sold</h4><section>${tiles.map((n) =>
      `<div><div class="t ${c.tiles?.includes(n) ? 'on' : ''}" data-n="${n}"><img width="20" height="20"><p>${n}</p></div></div>`).join('')}</section><h4>Platform IDs</h4><div>${field('eBay Item #', 'input_a', c.ebay ?? '')}${field('Etsy Item #', 'input_b', '')}${field('Grailed Item #', 'input_c', c.grailed ?? '')}</div>`)};
    document.getElementById('${mode.arrowOnly ? 'arrow' : 'bar'}').onclick=()=>{sec.innerHTML=sec.innerHTML?'':body;
      sec.querySelectorAll('.t').forEach(t=>t.onclick=()=>{if(${Boolean(mode.deadTile)})return;t.classList.toggle('on');save.setAttribute('aria-disabled','false');
        ${mode.tileSideEffect ? "document.querySelector('textarea').value=''" : ''}});
      sec.querySelectorAll('input').forEach(i=>i.oninput=()=>{save.setAttribute('aria-disabled','false');${mode.sideEffect ? "document.querySelector('textarea').value=''" : ''}})};
    save.onclick=async()=>{if(save.getAttribute('aria-disabled')==='true')return;const v=n=>document.querySelector('[name='+n+']').value;
      await fetch('/save?id=${id}&ebay='+v('input_a')+'&grailed='+v('input_c')+'&etsy='+v('input_b')+'&title='+document.querySelector('textarea').value+'&tiles='+[...document.querySelectorAll('.on')].map(t=>t.dataset.n));location='/listings'}},200)</script>`;
};
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium', proxy: { server: 'http://127.0.0.1:9' } });
});
after(() => browser.close());
beforeEach(async () => {
  await context?.close();
  context = await browser.newContext();
  mode = { ebay: [['398000000001', 'Coat (A0174)', ''], ['398000000002', 'Jeans', 'A01745'], ['398000000003', 'Boots', 'A0200']],
    grailed: { 116000001: 'Coat A0174', 116000002: 'Jeans A01745', 116000003: 'Boots A0200' } };
  db = { 1: { sku: 'A0174' }, 2: { sku: 'A0200' } };
  saves = [];
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    const html = (body) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><body>${body}` });
    if (u.pathname === '/save') {
      const q = Object.fromEntries(u.searchParams);
      saves.push(q);
      if (!mode.lost) Object.assign(db[q.id], { ebay: q.ebay, grailed: q.grailed, tiles: q.tiles.split(',').filter(Boolean) });
    }
    if (mode.login && u.hostname.includes('ebay')) return u.pathname === '/signin' ? html('Sign in') : html("<script>location='/signin'</script>");
    if (u.pathname === '/sh/lst/active') return html(`<input name="keyword"><table>${mode.ebay.map(([id, t, s]) => `<tr><td><a href="/itm/${id}">${t}</a></td><td>${s}</td></tr>`).join('')}</table>`);
    if (u.pathname === '/sell/for-sale') return html(`<input type="search">${Object.keys(mode.grailed).map((id) => `<a href="/listings/${id}-x">.</a>`).join('')}`);
    const g = u.pathname.match(/^\/listings\/(\d{9})/)?.[1];
    if (g) return html(`<p>${mode.grailed[g]}</p><p>Listing ID ${g}</p>`);
    if (u.pathname === '/listings') return html(`<input class="_myInput_x"><table>${Object.entries(db).map(([id, c]) => `<tr><td><a href="/listings/view/${id}">x</a></td><td>${c.sku}</td></tr>`).join('')}</table>`);
    const m = u.pathname.match(/^\/listings\/(view|edit)\/(\d)$/);
    if (m) return html(m[1] === 'view' ? `SKU ${db[m[2]].sku}` : edit(m[2]));
    return html('');
  });
});
const go = async (...skus) => {
  const linker = new Linker(context, { get: () => undefined }, { log: () => {}, settings });
  return (await linker.run(skus.map((sku) => ({ sku, id: null })))).map((r) => `${r.sku}/${r.platform}:${r.status}`);
};

test('вписывает оба номера, остальное не трогает, SOLD не нажимает', async () => {
  assert.deepEqual(await go('A0174', 'A0200'), ['A0174/ebay:linked', 'A0174/grailed:linked', 'A0200/ebay:linked', 'A0200/grailed:linked']);
  assert.deepEqual(saves[0], { id: '1', ebay: '398000000001', grailed: '116000001', etsy: '', title: 'Title', tiles: '' });
  assert.deepEqual(saves[1], { ...saves[0], tiles: 'eBay,Grailed' });
  assert.equal(saves.length, 4);
  assert.equal(context.pages().length, 0);
});
test('раздел открывается только стрелкой', async () => {
  mode.arrowOnly = true;
  assert.deepEqual(await go('A0174'), ['A0174/ebay:linked', 'A0174/grailed:linked']);
});
test('повторный запуск ничего не сохраняет', async () => {
  Object.assign(db[1], { ebay: '398000000001', grailed: '116000001', tiles: ['eBay', 'Grailed'] });
  assert.deepEqual(await go('A0174'), ['A0174/ebay:already', 'A0174/grailed:already']);
  assert.deepEqual(saves, []);
});
test('чужой номер не заменяется, два объявления не вписываются', async () => {
  db[1].ebay = '397000000009';
  mode.grailed[116000009] = 'Copy A0174';
  assert.deepEqual(await go('A0174'), ['A0174/ebay:conflict', 'A0174/grailed:failed']);
  assert.deepEqual(saves, []);
});
test('не опубликовано на одной площадке: вписывается только другая', async () => {
  mode.ebay = [];
  assert.deepEqual(await go('A0174'), ['A0174/ebay:not_found', 'A0174/grailed:linked']);
  assert.equal(saves[0].ebay, '');
});
test('eBay просит вход: Grailed всё равно привязывается', async () => {
  mode.login = true;
  assert.deepEqual(await go('A0174'), ['A0174/ebay:failed', 'A0174/grailed:linked']);
});
test('другой SKU в карточке или изменились чужие поля: не сохраняет', async () => {
  db[1].formSku = 'B1';
  assert.deepEqual(await go('A0174'), ['A0174/ebay:failed', 'A0174/grailed:failed']);
  delete db[1].formSku;
  mode.sideEffect = true;
  assert.deepEqual(await go('A0174'), ['A0174/ebay:failed', 'A0174/grailed:failed']);
  assert.deepEqual(saves, []);
});
test('LP не сохранил номер: «проверьте», а не «привязано»', async () => {
  mode.lost = true;
  assert.deepEqual(await go('A0174'), ['A0174/ebay:unclear', 'A0174/grailed:unclear']);
});

test('плитки: номера уже есть, отмечается только недостающая', async () => {
  Object.assign(db[1], { ebay: '398000000001', grailed: '116000001', tiles: ['eBay', 'Depop'] });
  assert.deepEqual(await go('A0174'), ['A0174/ebay:already', 'A0174/grailed:already']);
  assert.deepEqual(saves.map((s) => s.tiles), ['eBay,Grailed,Depop']);
});
test('плитка не опубликованной площадки не отмечается', async () => {
  mode.grailed = { 116000003: 'Boots A0200' };
  assert.deepEqual(await go('A0174'), ['A0174/ebay:linked', 'A0174/grailed:not_found']);
  assert.deepEqual(db[1].tiles, ['eBay']);
});
for (const [what, setup] of [['не реагирует', () => { mode.deadTile = true; }], ['меняет чужое поле', () => { mode.tileSideEffect = true; }], ['вещь продана', () => { db[1].tiles = ['SOLD']; }]])
  test(`плитка: ${what} — номера остаются, «проверьте»`, async () => {
    setup();
    assert.deepEqual(await go('A0174'), ['A0174/ebay:unclear', 'A0174/grailed:unclear']);
    assert.equal(saves.length, 1);
    assert.equal(db[1].ebay, '398000000001');
    assert.ok(!db[1].tiles.includes('eBay'));
  });
