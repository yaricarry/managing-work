import { platforms } from './config.mjs';
import { readMeasurements } from './measurements.mjs';
import { neckInstead } from './neck.mjs';
import { shoeSystem, wrongSystem } from './shoes.mjs';
import { readYesNo } from './yesno.mjs';

// Часть характеристик eBay спрятана под Show more. Берём только ту кнопку, что стоит
// между последней характеристикой и следующим разделом формы.
export async function expandFields(tab, name) {
  if (name !== 'ebay') return;
  const attrs = tab.locator('[name^="attributes."]').filter({ visible: true });
  for (let i = 0; i < 5; i++) {
    const before = await attrs.count();
    const more = await tab.evaluateHandle(() => {
      const vis = (e) => e.getClientRects().length;
      const last = [...document.querySelectorAll('[name^="attributes."]')].filter(vis).at(-1);
      const after = (a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
      const next = last && [...document.querySelectorAll('h2')].find((h) => vis(h) && after(last, h));
      return (last && [...document.querySelectorAll('button')].find((b) =>
        vis(b) && /^show more$/i.test(b.innerText.trim()) && after(last, b) && (!next || after(b, next)))) || null;
    });
    const button = more.asElement();
    if (!button) return;
    // Кнопку может закрывать плашка сайта: Show more только раскрывает поля, поэтому нажимаем и напрямую
    await button.click({ timeout: 5000 }).catch(() => button.evaluate((b) => b.click()));
    for (let t = 0; t < 20 && (await attrs.count()) <= before; t++) await tab.waitForTimeout(150);
    if ((await attrs.count()) <= before) return;
  }
}

// Все поля формы, заполненные и пустые. Введённые значения не возвращает, кроме категории.
export const listFields = async (tab, name) => {
  if (name === 'grailed') return listGrailed(tab);
  const form = await listEbay(tab);
  const pairs = await readYesNo(tab);
  const fields = form.fields.filter((f) => !pairs.some((p) => p.name === f.name));
  return { ...form, fields: [...fields, ...pairs.map((p) => ({ name: p.name, required: false, filled: p.filled, kind: 'Yes / No' }))] };
};

async function listGrailed(tab) {
  const empty = (await readForm(tab, 'grailed')).fields;
  const isEmpty = (n) => empty.some((f) => f.name === n);
  const lists = (await tab.locator('button[class*="DropdownMenu-module__trigger"]').allInnerTexts()).map((t) => t.trim());
  const measurements = await readMeasurements(tab);
  const main = [['Department / Category', true], ['Sub-category', true], ['Designer', true], ['Size', true], ['Style', true], ['Country of origin', true]]
    .map(([n, required]) => ({ name: n, required, filled: !isEmpty(n), kind: 'список' }));
  return {
    category: isEmpty('Department / Category') ? '' : [lists[0], isEmpty('Sub-category') ? '' : lists[1]].filter(Boolean).join(' / '),
    lists: lists.length,
    fields: [...main, ...measurements.map((m) => ({ ...m, name: m.name || 'без подписи', required: false, kind: 'замер' }))],
  };
}

const listEbay = (tab) => tab.evaluate(() => {
  const optional = [...document.querySelectorAll('h3')].find((h) => /additional/i.test(h.innerText));
  const seen = new Map();
  for (const e of document.querySelectorAll('[name^="attributes."]')) {
    const name = e.name?.slice('attributes.'.length);
    if (!name || seen.has(name) || !e.getClientRects().length) continue;
    seen.set(name, {
      name,
      required: Boolean(optional && e.compareDocumentPosition(optional) & Node.DOCUMENT_POSITION_FOLLOWING),
      filled: Boolean((e.tagName === 'BUTTON' ? e.innerText : e.value).trim()),
      kind: e.tagName === 'BUTTON' ? 'список' : 'ввод вручную',
    });
  }
  return { category: document.querySelector('[name="categoryId"]')?.innerText.trim() ?? '', fields: [...seen.values()] };
});

// Пустые поля формы, которая сейчас открыта на вкладке. Ничего не нажимает.
export async function readForm(tab, name) {
  const p = platforms[name];
  const title = await tab.locator(p.title).first().inputValue();
  if (name === 'ebay') {
    const frame = tab.frames().find((f) => f.name() === 'se-rte-frame__summary');
    const description = frame ? await frame.evaluate(() => document.body.innerText) : '';
    const all = await tab.evaluate(() => {
      const optional = [...document.querySelectorAll('h3')].find((h) => /additional/i.test(h.innerText));
      return [...document.querySelectorAll('button[name^="attributes."]')]
        .filter((b) => b.getClientRects().length)
        .map((b) => ({
          name: b.name.slice('attributes.'.length),
          now: b.innerText.trim(),
          required: Boolean(optional && b.compareDocumentPosition(optional) & Node.DOCUMENT_POSITION_FOLLOWING),
        }));
    });
    const fields = all.filter((f) => !f.now || wrongSystem(f.name, f.now) || neckInstead(f.name, f.now, title)).map(({ name, required }) => ({ name, required }));
    const shoes = all.some((f) => shoeSystem(f.name));
    const department = all.find((f) => f.name === 'Department')?.now ?? '';
    for (const pair of await readYesNo(tab)) if (!pair.filled) fields.push({ name: pair.name, required: false, kind: 'yesno' });
    const photoUrls = await tab.locator(p.photos).evaluateAll((els) =>
      els.map((e) => {
        const src = getComputedStyle(e).backgroundImage.match(/url\("?(https:[^")]+)/)?.[1] ?? e.querySelector('img')?.src;
        return src?.replace(/\$_\d+\.JPG/i, '$_57.JPG'); // тот же снимок в большом размере
      }).filter(Boolean));
    return { title, description, fields, photoUrls, shoes, department };
  }
  const description = await tab.locator('textarea[name="description"]').inputValue();
  const empty = await tab.evaluate(() => {
    const buttons = [...document.querySelectorAll('button')].map((b) => b.innerText.trim());
    const has = (re) => buttons.some((t) => re.test(t));
    return [
      ['Department / Category', has(/^department \/ category$/i), true],
      ['Sub-category', has(/^sub-category/i), true],
      ['Designer', document.querySelector('#designer-autocomplete')?.value === '', true],
      ['Size', has(/^select size/i), true],
      ['Style', has(/^select a style$/i), true],
      ['Country of origin', document.querySelector('#country-of-origin')?.value === '', true],
    ];
  });
  const photoUrls = await tab.locator('.photo img').evaluateAll((els) => els.map((e) => e.src).filter((s) => s.startsWith('https:')));
  return { title, description, photoUrls, fields: empty.filter((x) => x[1]).map(([n, , required]) => ({ name: n, required })) };
}
