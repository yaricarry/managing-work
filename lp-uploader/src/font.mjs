// Шрифт описания на eBay: весь текст переводим в Times New Roman, сам текст не меняем.
export const descriptionFont = 'Times New Roman';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// fonts — шрифты, записанные в самой разметке ('' — не записан), shown — какими текст показан.
const read = (editor) => editor.evaluate((root) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const fonts = new Set();
  const shown = new Set();
  const first = (list) => list.split(',')[0].replace(/["']/g, '').trim().toLowerCase();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.data.trim()) continue;
    let font = '';
    for (let e = n.parentElement; e && !font; e = e === root ? null : e.parentElement) font = e.style.fontFamily || e.getAttribute('face') || '';
    fonts.add(first(font));
    shown.add(first(getComputedStyle(n.parentElement).fontFamily));
  }
  return { text: root.innerText.replace(/\s+/g, ' ').trim(), fonts: [...fonts], shown: [...shown] };
});
const written = (state) => state.fonts.every((x) => x === descriptionFont.toLowerCase());
// Если Times и так основной шрифт редактора, браузер не записывает его, а просто убирает остальные
const ready = (state) => state.shown.every((x) => /^times( new roman)?$/.test(x));

export async function setDescriptionFont(tab) {
  const field = 'Шрифт описания';
  const row = (status, value, why) => ({ field, required: false, status, value, why });
  const frame = tab.frames().find((f) => f.name() === 'se-rte-frame__summary');
  const editor = frame?.locator('.se-rte-editor__rich').first();
  if (!editor || !(await editor.count())) return { row: row('check', '', 'не нашёл поле описания, выберите шрифт сами') };
  const before = await read(editor);
  if (!before.text) return { row: row('empty', '', 'описание пустое') };
  if (written(before)) return { row: row('same', descriptionFont, 'ваше правило') };

  let applied = false; // без нажатия списка шрифтов на вид текста не полагаемся
  const settled = async () => {
    for (let i = 0; i < 10; i++) {
      const now = await read(editor);
      if (written(now) || (applied && ready(now))) return true;
      await sleep(200);
    }
    return false;
  };
  const selectAll = async () => {
    await editor.focus();
    await editor.evaluate((e) => getSelection().selectAllChildren(e));
  };
  // Как вручную: выделить всё и выбрать шрифт в списке над описанием
  const viaToolbar = async () => {
    const found = await tab.evaluate(() => {
      const after = (a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
      const title = [...document.querySelectorAll('h2')].find((h) => /^description$/i.test(h.innerText.trim()));
      const frame = document.querySelector('[name="se-rte-frame__summary"]');
      const button = title && [...document.querySelectorAll('button.menu-button__button')]
        .find((b) => b.getClientRects().length && after(title, b) && after(b, frame) && /[a-z]{4}/i.test(b.innerText) && !/template/i.test(b.innerText));
      button?.setAttribute('data-lp-font', '');
      return Boolean(button);
    });
    if (!found) return false;
    await tab.locator('[data-lp-font]').click({ timeout: 5000 });
    await tab.locator('[role^="menuitem"], [role="option"]').filter({ visible: true, hasText: /^\s*Times New Roman\s*$/ }).first().click({ timeout: 3000 });
  };
  // Запасной путь: та же команда редактора напрямую
  const direct = () => editor.evaluate((e, font) => {
    document.execCommand('styleWithCSS', false, false);
    document.execCommand('fontName', false, font);
    e.dispatchEvent(new Event('input', { bubbles: true }));
  }, descriptionFont);

  let ok = false;
  for (const apply of [viaToolbar, direct]) {
    await selectAll();
    applied = await apply().then((x) => x !== false, () => tab.keyboard.press('Escape').then(() => false));
    if ((ok = await settled())) break;
  }
  await editor.evaluate((e) => { getSelection().collapseToEnd(); e.blur(); });
  await sleep(500);
  const after = await read(editor);
  if (after.text !== before.text) return { row: row('check', '', 'текст описания изменился, проверьте его') };
  if (ok && ready(after)) return { row: row('filled', descriptionFont, 'ваше правило') };
  const debug = await editor.evaluate((e) => e.outerHTML.slice(0, 8000));
  return { row: row('check', after.shown.join(', '), 'шрифт не поменялся, выберите его сами'), debug };
}
