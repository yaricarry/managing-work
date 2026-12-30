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
    // Сам редактор не считается: его стиль в объявление не попадает
    for (let e = n.parentElement; e !== root && !font; e = e.parentElement) font = e.style.fontFamily || e.getAttribute('face') || '';
    fonts.add(first(font));
    shown.add(first(getComputedStyle(n.parentElement).fontFamily));
  }
  return { text: root.innerText.replace(/\s+/g, ' ').trim(), fonts: [...fonts], shown: [...shown] };
});
const written = (state) => state.fonts.every((x) => x === descriptionFont.toLowerCase());
const findEditor = (tab) => tab.frames().find((f) => f.name() === 'se-rte-frame__summary')?.locator('.se-rte-editor__rich').first();

// Записан ли шрифт в самом тексте. Одного вида мало: редактор показывает Times и сам по себе,
// а в сохранённом черновике и в объявлении текст будет в Arial.
export async function fontShown(tab) {
  const editor = findEditor(tab);
  if (!editor || !(await editor.count())) return false;
  const state = await read(editor);
  return Boolean(state.text) && written(state) && state.shown.every((x) => /^times( new roman)?$/.test(x));
}

// Разметка описания без текста, для журнала: только теги и шрифты
export async function fontTrace(tab) {
  const editor = findEditor(tab);
  if (!editor || !(await editor.count())) return 'нет редактора';
  const { fonts, shown } = await read(editor);
  const tags = await editor.evaluate((root) => [...root.querySelectorAll('*')].slice(0, 12)
    .map((e) => `${e.tagName.toLowerCase()}[${e.getAttribute('face') ?? ''}|${e.getAttribute('style') ?? ''}]`).join(' '));
  return `записан: ${fonts.map((x) => x || 'нет').join('/')}; показан: ${shown.join('/')}; ${tags}`;
}

export async function setDescriptionFont(tab) {
  const field = 'Шрифт описания';
  const row = (status, value, why) => ({ field, required: false, status, value, why });
  const editor = findEditor(tab);
  if (!editor || !(await editor.count())) return { row: row('check', '', 'не нашёл поле описания, выберите шрифт сами') };
  const before = await read(editor);
  if (!before.text) return { row: row('empty', '', 'описание пустое') };
  if (written(before)) return { row: row('same', descriptionFont, 'ваше правило') };

  const settled = async () => {
    for (let i = 0; i < 10; i++) {
      if (written(await read(editor))) return true;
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

  // Если Times и так основной шрифт редактора, браузер не записывает его в текст, и после сохранения
  // черновик открывается в Arial. Поэтому на время выбора ставим редактору другой основной шрифт.
  const style = await editor.evaluate((e) => {
    const old = e.getAttribute('style');
    e.style.fontFamily = 'monospace';
    return old;
  });
  let ok = false;
  try {
    for (const apply of [viaToolbar, direct]) {
      await selectAll();
      await apply().catch(() => tab.keyboard.press('Escape'));
      if ((ok = await settled())) break;
    }
  } finally {
    await editor.evaluate((e, old) => (old === null ? e.removeAttribute('style') : e.setAttribute('style', old)), style);
  }
  // Смену шрифта сайт может не заметить, а печать замечает всегда: ставим и стираем пробел в конце,
  // затем уходим в поле названия, как это делает человек.
  await editor.evaluate((e) => { e.focus(); getSelection().selectAllChildren(e); getSelection().collapseToEnd(); });
  await tab.keyboard.press('Space');
  await tab.keyboard.press('Backspace');
  await editor.evaluate((e) => e.blur());
  await tab.locator('input[name="title"]').first().focus({ timeout: 1000 }).catch(() => {});
  await sleep(500);
  const after = await read(editor);
  if (after.text !== before.text) return { row: row('check', '', 'текст описания изменился, проверьте его') };
  if (ok && written(after)) return { row: row('filled', descriptionFont, 'ваше правило') };
  const debug = await editor.evaluate((e) => e.outerHTML.slice(0, 8000));
  return { row: row('check', after.shown.join(', '), 'шрифт не записался в текст, выберите его сами'), debug };
}
