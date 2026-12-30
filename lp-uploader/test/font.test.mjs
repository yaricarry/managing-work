import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { setDescriptionFont } from '../src/font.mjs';

let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium' }); });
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
      if (css) assert.equal((await setDescriptionFont(tab)).row.status, 'same');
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
