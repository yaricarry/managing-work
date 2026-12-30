import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { platforms } from '../src/config.mjs';
import { fontShown, setDescriptionFont } from '../src/font.mjs';
import { Uploader } from '../src/uploader.mjs';

let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium', proxy: { server: 'http://127.0.0.1:9' } }); });
after(() => browser.close());

const text = '<b>Size:</b> 32<br><br>Knee 23 cm / 9.1 in<div><font face="Arial">Item is used</font></div><p style="font-family:Verdana">A0174</p>';
const page = async (body, css = '', menu = "f.contentDocument.execCommand('fontName',false,this.textContent)") => {
  const tab = await browser.newPage();
  await tab.setContent(`<button class="menu-button__button" onclick="document.title='WRONG'">Other list</button><h2>DESCRIPTION</h2>
    <button class="menu-button__button" onclick="m.hidden=false">Arial</button><div id="m" hidden role="menu">${['Arial', 'Times New Roman'].map((x) =>
    `<div role="menuitemradio" onmousedown="event.preventDefault()" onclick="${menu};m.hidden=true;window.used=1">${x}</div>`).join('')}</div>
    <button class="menu-button__button">14</button><button class="menu-button__button">Custom template</button>
    <iframe id="f" name="se-rte-frame__summary" srcdoc='<style>${css}</style><div role="textbox" contenteditable="true" class="se-rte-editor__rich">${body}</div>'></iframe>`);
  await tab.frameLocator('#f').locator('.se-rte-editor__rich').waitFor();
  return tab;
};
const words = (tab) => tab.frameLocator('#f').locator('.se-rte-editor__rich').innerText();

for (const css of ['', 'body{font-family:Arial}'])
  for (const [how, menu] of [['через список шрифтов', undefined], ['список не сработал, напрямую', 'void 0']])
    test(`весь текст становится Times New Roman: ${how}, по умолчанию ${css || 'Times'}`, async () => {
      const tab = await page(text, css, menu);
      const was = await words(tab);
      const { row } = await setDescriptionFont(tab);
      assert.deepEqual([row.status, row.value], ['filled', 'Times New Roman']);
      assert.equal(await words(tab), was);
      assert.equal(await tab.title(), '');
      assert.equal(await tab.evaluate(() => window.used), 1);
      assert.doesNotMatch(await tab.frames().at(-1).locator('.se-rte-editor__rich').innerHTML(), /Arial|Verdana/);
      // Шрифт записан в самом тексте и переживёт сохранение; временный стиль убран
      const root = tab.frameLocator('#f').locator('.se-rte-editor__rich');
      assert.match(await root.innerHTML(), /Times New Roman/);
      assert.equal(await root.getAttribute('style'), null);
      assert.equal((await setDescriptionFont(tab)).row.status, 'same');
    });

test('пустое описание и отсутствие редактора', async () => {
  assert.equal((await setDescriptionFont(await page(''))).row.status, 'empty');
  assert.equal((await setDescriptionFont(await browser.newPage())).row.status, 'check');
});
test('шрифт не меняется: «проверьте», а не «заполнено»', async () => {
  const tab = await page(text, 'body{font-family:Arial}', 'void 0');
  await tab.frames().at(-1).evaluate(() => { document.execCommand = () => false; });
  const r = await setDescriptionFont(tab);
  assert.equal(r.row.status, 'check');
  assert.match(r.debug, /Verdana/);
});

// Черновик хранит только разметку внутри редактора и открывается в Arial, как на настоящем eBay.
const site = async (saved, { lose = 0, css = 'body{font-family:Arial}', typed = false } = {}) => {
  const tab = await browser.newPage();
  const state = { html: saved, saves: 0 };
  await tab.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    const html = (b) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><body>${b}` });
    if (u.pathname === '/save') {
      state.saves++;
      if (state.saves > lose) state.html = route.request().postData();
      return html('');
    }
    if (u.pathname === '/sh/lst/drafts') return html('Nice jeans');
    if (u.pathname !== '/lstng') return html('');
    return html(`<input name="title" value="Nice jeans"><button id="uploader-thumbnails-ux__image0" aria-label="Edit or view photo 1">.</button>
      <h2>DESCRIPTION</h2><iframe id="f" name="se-rte-frame__summary" srcdoc='<style>${css}</style><div role="textbox" contenteditable="true" class="se-rte-editor__rich">${state.html}</div>'></iframe>
      <button onclick="fetch('/save',{method:'POST',body:${typed ? 'window.kept' : "f.contentDocument.querySelector('.se-rte-editor__rich').innerHTML"}}).then(()=>location='/sh/lst/drafts')">Save for later</button>${typed ? `<script>f.onload=()=>{const e=f.contentDocument.querySelector('.se-rte-editor__rich');window.kept=e.innerHTML;e.oninput=(x)=>{if(x.isTrusted&&/^(insertText|delete)/.test(x.inputType))window.kept=e.innerHTML}}</script>` : ''}`);
  });
  const up = new Uploader(null, {}, { log: () => {}, settings: { stepTimeout: 2000, fillTimeout: 5000, stableMs: 400, saveTimeout: 2000 } });
  return { state, note: await up.checkFont(tab, platforms.ebay, 'A0223', 'https://www.ebay.com/lstng?draftId=5&mode=AddItem'), tab };
};
test('после сохранения шрифт сбросился: ставит и сохраняет ещё раз', async () => {
  const { state, note } = await site('Size: 32<br>A0223');
  assert.equal(note, ', шрифт сохранён');
  assert.equal(state.saves, 1);
  assert.match(state.html, /Times New Roman/);
});
test('шрифт уже сохранён: второй раз не сохраняет', async () => {
  const { state, note, tab } = await site('<font face="Times New Roman">Size: 32<br>A0223</font>');
  assert.equal(note, ', шрифт сохранён');
  assert.equal(state.saves, 0);
  assert.equal(await fontShown(tab), true);
});
test('сайт теряет шрифт всегда: честно пишет об этом', async () => {
  const { note } = await site('Size: 32<br>A0223', { lose: 9 });
  assert.match(note, /поставьте его сами/);
  assert.match(note, /шрифт.*сами/); // этот же признак ищет приложение
});

test('редактор сам показывает Times, но в тексте шрифта нет: это не «сохранён»', async () => {
  const { state, note } = await site('Size: 32<br>A0223', { css: 'body{font-family:Times}' });
  assert.equal(note, ', шрифт сохранён');
  assert.equal(state.saves, 1);
  assert.match(state.html, /Times New Roman/);
});
test('сайт замечает только печать: шрифт всё равно сохраняется, текст прежний', async () => {
  const { state, note } = await site('Size: 32<br>A0223', { typed: true });
  assert.equal(note, ', шрифт сохранён');
  assert.equal(state.html.replace(/<br>/g, ' ').replace(/<[^>]+>/g, '').trim(), 'Size: 32 A0223');
});
