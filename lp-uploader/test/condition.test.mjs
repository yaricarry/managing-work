import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { conditionOpen, passCondition } from '../src/condition.mjs';
import { platforms } from '../src/config.mjs';
import { Uploader } from '../src/uploader.mjs';

let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium', proxy: { server: 'http://127.0.0.1:9' } }); });
after(() => browser.close());

const names = ['New with tags', 'New without tags', 'New with imperfections', 'Pre-owned - Excellent', 'Pre-owned - Good', 'Pre-owned - Fair'];
const dialog = (chosen, role) => `<div id="d" style="position:fixed;inset:0;background:#fff"><h2>Item condition</h2><button onclick="window.picked=[...document.querySelectorAll('.o')].findIndex(x=>x.checked||x.ariaChecked==='true');d.remove();window.pressed=1">Done</button>${names.map((n, i) =>
  `<div>${role ? `<span class="o" role="radio" aria-checked="${i === chosen}" style="display:inline-block;width:20px;height:20px" onclick="document.querySelectorAll('.o').forEach(x=>x.ariaChecked=x===this)"></span><b>${n}</b>`
    : `<input class="o" type="radio" name="c" id="c${i}" ${i === chosen ? 'checked' : ''}><label for="c${i}">${n}</label>`}<p>This item has imperfections.</p><button>Read more</button></div>`).join('')}</div>`;
const body = (said, extra) => `<input name="title" value="Jeans"><h2>ITEM CONDITION</h2><button>Pre-owned - Good</button><input type="radio"><input type="radio"><input type="radio">
  ${'<button id="uploader-thumbnails-ux__image" aria-label="Edit or view photo">.</button>'.repeat(3)}
  <iframe name="se-rte-frame__summary" srcdoc="<div>Size: 32</div><div>${said}</div><div>A0175</div>"></iframe>${extra}`;
const page = async (said, extra) => {
  const tab = await browser.newPage();
  await tab.setContent(body(said, extra));
  return tab;
};

for (const [what, said, chosen, role, want] of [
  ['ничего не выбрано', 'Condition: Pre-Owned Good', -1, false, 4],
  ['выбрано верно', 'Condition: Pre-Owned Good', 4, false, 4],
  ['выбрано не то, что в описании', 'Condition: Pre-Owned Fair', 4, false, 5],
  ['Like New', 'Condition: Pre-Owned Like New', -1, true, 3],
  ['новая с бирками', 'Condition: New With Tags', -1, true, 0],
  ['в описании состояния нет, но выбрано', 'Nice', 4, false, 4],
])
  test(`окно состояния: ${what}`, async () => {
    const tab = await page(said, dialog(chosen, role));
    assert.equal(await passCondition(tab), names[want]);
    assert.equal(await tab.evaluate(() => window.picked), want);
    assert.equal(await conditionOpen(tab), false);
  });
for (const said of ['Condition: Pre-Owned Poor', 'Nice'])
  test(`не знаем состояние (${said}): окно остаётся человеку`, async () => {
    const tab = await page(said, dialog(-1));
    await assert.rejects(passCondition(tab), /Выберите сами/);
    assert.equal(await conditionOpen(tab), true);
  });
test('окна нет: ничего не нажимает', async () => {
  const tab = await page('Condition: Pre-Owned Good', '<button onclick="window.pressed=1">Done</button>');
  assert.equal(await passCondition(tab), '');
  assert.equal(await tab.evaluate(() => window.pressed), undefined);
});

const p = { ...platforms.ebay, formUrl: /./, hosts: [''] };
const up = (log = []) => new Uploader(null, {}, { log: (x) => log.push(x), settings: { fillTimeout: 8000, stableMs: 700, dialogMs: 1000, minPhotos: 1 } });
const routed = async (extra) => {
  const tab = await browser.newPage();
  await tab.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: body('Condition: Pre-Owned Good', extra) }));
  await tab.goto('https://www.ebay.com/lstng');
  return tab;
};
test('загрузка: проходит окно и только потом считает форму готовой', async () => {
  const log = [];
  const tab = await routed(dialog(-1));
  const form = await up(log).waitForForm(tab, p, 'A0175');
  assert.equal(form.condition, 'Pre-owned - Good');
  assert.equal(await tab.evaluate(() => window.picked), 4);
  assert.match(log.join(), /Item condition/);
});
test('загрузка: LP закрыл окно сам, скрипт не вмешивается', async () => {
  const tab = await routed(`${dialog(-1)}<script>setTimeout(()=>d.remove(),500)</script>`);
  assert.equal((await up().waitForForm(tab, p, 'A0175')).condition, '');
  assert.equal(await tab.evaluate(() => window.pressed), undefined);
});
