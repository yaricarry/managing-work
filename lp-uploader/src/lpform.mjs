// Форма вещи в LP: подписи рядом с полями и варианты в списках. Значения полей не читаем, ничего не выбираем.
export async function formShape(page) {
  const texts = await page.evaluate(() => {
    const out = [];
    for (const e of document.querySelectorAll('body *')) {
      if (out.length >= 1500) break;
      if (/^(SCRIPT|STYLE|TEXTAREA|OPTION|NOSCRIPT)$/.test(e.tagName) || !e.getClientRects().length) continue;
      const css = getComputedStyle(e);
      if (css.visibility === 'hidden') continue;
      const text = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim()).filter(Boolean).join(' ').slice(0, 80);
      const click = css.cursor === 'pointer' && getComputedStyle(e.parentElement).cursor !== 'pointer';
      const mark = getComputedStyle(e, '::before').content + getComputedStyle(e, '::after').content;
      if (!text && !click) continue;
      const r = e.getBoundingClientRect();
      out.push({ tag: e.tagName.toLowerCase(), text, class: (e.getAttribute('class') ?? '').slice(0, 120), at: [r.x + scrollX, r.y + scrollY, r.width, r.height].map(Math.round),
        ...(click && { click, bg: css.backgroundColor }), ...(/["“]./.test(mark) && { mark: mark.slice(0, 60) }) });
    }
    return out;
  });
  const menus = [];
  const boxes = page.locator('input[role=combobox]');
  for (let i = 0; i < Math.min(await boxes.count(), 15); i++) {
    const box = boxes.nth(i);
    try {
      // Список рядом с кнопкой Save не трогаем
      const { id, save } = await box.evaluate((e) => {
        let p = e;
        for (let n = 0; n < 6 && p.parentElement; n++) p = p.parentElement;
        return { id: e.id, save: [...p.querySelectorAll('button')].some((b) => /save/i.test(b.innerText)) };
      });
      if (save) { menus.push({ id, skipped: 'Save' }); continue; }
      await box.focus({ timeout: 2000 });
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(500);
      const options = await page.locator('[role=option]').evaluateAll((els) => els.slice(0, 200).map((e) => e.innerText.trim().slice(0, 80)));
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
      menus.push({ id, options });
    } catch (e) {
      menus.push({ i, error: e.message.split('\n')[0] });
    }
  }
  return { where: new URL(page.url()).origin + new URL(page.url()).pathname, form: true, texts, menus };
}
