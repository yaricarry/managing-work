// Характеристики eBay с кнопками Yes / No. Подписей в разметке мы не видели, поэтому
// опознаём их по виду: пара Yes и No рядом, подпись стоит в той же строке.
// Каждой найденной кнопке ставим метку data-lp-yesno="Поле|Yes", чтобы нажать именно её.
export const readYesNo = (tab) => tab.evaluate(() => {
  const vis = (e) => e.getClientRects().length > 0;
  const after = (a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
  const attrs = [...document.querySelectorAll('button[name^="attributes."]')].filter(vis);
  if (!attrs.length) return [];
  const end = [...document.querySelectorAll('h2')].find((h) => vis(h) && after(attrs.at(-1), h));
  const selector = 'button, label, [role=radio], [role=button]';
  const text = (e) => e.innerText.trim();
  const inside = (box, word) => [...box.querySelectorAll(selector)].filter((e) => vis(e) && text(e) === word);
  document.querySelectorAll('[data-lp-yesno]').forEach((e) => e.removeAttribute('data-lp-yesno'));
  const on = (e) => {
    const input = e.control ?? e.querySelector('input');
    return input?.checked || ['aria-pressed', 'aria-checked', 'aria-selected'].some((a) => e.getAttribute(a) === 'true')
      || /(^|[-_ ])(pressed|selected|checked|active)\b/i.test(e.className);
  };
  const noise = /^((yes)?\s*(no)?|~.*|trending)$/i;
  const out = [];
  for (const yes of inside(document.body, 'Yes')) {
    if (!after(attrs[0], yes) || (end && !after(yes, end))) continue;
    let box = yes.parentElement;
    let label = '';
    while (box && box !== document.body && inside(box, 'Yes').length === 1) {
      const button = [...box.querySelectorAll('button')].find((b) => vis(b) && !noise.test(text(b)));
      const line = text(box).split('\n').map((t) => t.trim()).find((t) => !noise.test(t));
      label = (button ? text(button) : line ?? '').replace(/\s*(~.*|trending)$/i, '');
      if (label) break;
      box = box.parentElement;
    }
    const no = label ? inside(box, 'No') : [];
    if (no.length !== 1 || out.some((x) => x.name === label)) continue;
    yes.setAttribute('data-lp-yesno', `${label}|Yes`);
    no[0].setAttribute('data-lp-yesno', `${label}|No`);
    const value = on(yes) ? 'Yes' : on(no[0]) ? 'No' : '';
    // Кнопки выглядят по-разному, но мы не поняли, какая нажата: считаем поле заполненным
    out.push({ name: label, value, filled: Boolean(value) || yes.className !== no[0].className });
  }
  return out;
});

export const yesNo = {
  enabled: async () => true,
  options: async () => ({ options: ['Yes', 'No'] }),
  async pick(tab, f, value) {
    const now = (await readYesNo(tab)).find((x) => x.name === f.name);
    if (!now || now.filled) throw new Error('кнопки Yes / No не найдены или уже нажаты');
    const button = tab.locator(`[data-lp-yesno=${JSON.stringify(`${f.name}|${value}`)}]`);
    await button.click({ timeout: 5000 });
    await tab.waitForTimeout(400);
    if ((await yesNo.current(tab, f)) !== value) {
      const debug = await button.first().evaluate((e) => e.parentElement.outerHTML.slice(0, 4000)).catch(() => '');
      throw Object.assign(new Error('не вижу, нажалась ли кнопка'), { debug, unsure: true });
    }
  },
  current: async (tab, f) => (await readYesNo(tab)).find((x) => x.name === f.name)?.value ?? '',
};
