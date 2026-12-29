import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { readMenus } from '../src/menus.mjs';

// Макет списков: варианты появляются только после нажатия, раздел раскрывается наведением.
const page = `<button name="attributes.Inseam" onclick="document.title='INSEAM'">Inseam</button>
<button name="attributes.Style" class="DropdownMenu-module__trigger___x" aria-expanded="false">Style</button>
<button class="DropdownMenu-module__trigger___x" disabled>Off</button><div id="m"></div>
<script>
const b=document.querySelector('[name="attributes.Style"]');
const close=()=>{m.innerHTML='';b.setAttribute('aria-expanded','false')};
b.onclick=()=>{b.setAttribute('aria-expanded','true');m.innerHTML='<div role="menu"><div role="menuitem" aria-haspopup="menu" id="men">Menswear</div><div role="menuitem">Cropped</div><input value="SECRET"></div>';
 m.onclick=()=>document.title='PICKED';
 men.onmouseenter=()=>m.insertAdjacentHTML('beforeend','<div role="menuitem">Bottoms</div>')};
addEventListener('keydown',e=>e.key==='Escape'&&!document.body.dataset.stuck&&close());
</script>`;

test('menus раскрывает списки, ничего не выбирает и не читает значения', async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium' });
  try {
    const tab = await browser.newPage();
    await tab.setContent(page);
    const e = await readMenus(tab, 'ebay', { pause: 100 });
    assert.deepEqual(e.menus.map((x) => x.field), ['Style']); // Inseam закрыт правилом
    assert.ok(e.menus[0].elements.some((x) => x.text === 'Cropped'));
    assert.equal(await tab.title(), '');
    const g = await readMenus(tab, 'grailed', { pause: 100 });
    assert.deepEqual(g.menus[0].sub.map((x) => [x.item, x.elements.map((y) => y.text)]), [['Menswear', ['Bottoms']]]);
    assert.equal(g.unchanged, true);
    assert.equal(await tab.locator('[role=menu]').count(), 0);
    assert.doesNotMatch(JSON.stringify([e, g]), /SECRET/);
    await tab.evaluate(() => (document.body.dataset.stuck = '1'));
    assert.match((await readMenus(tab, 'ebay', { pause: 100 })).menus[0].error, /не закрылся/);
  } finally {
    await browser.close();
  }
});
