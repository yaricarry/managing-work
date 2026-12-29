import { platforms } from './config.mjs';

// Пустые поля формы, которая сейчас открыта на вкладке. Ничего не нажимает.
export async function readForm(tab, name) {
  const p = platforms[name];
  const title = await tab.locator(p.title).first().inputValue();
  if (name === 'ebay') {
    const frame = tab.frames().find((f) => f.name() === 'se-rte-frame__summary');
    const description = frame ? await frame.evaluate(() => document.body.innerText) : '';
    const fields = await tab.evaluate(() => {
      const optional = [...document.querySelectorAll('h3')].find((h) => /additional/i.test(h.innerText));
      return [...document.querySelectorAll('button[name^="attributes."]')]
        .filter((b) => b.getClientRects().length && !b.innerText.trim())
        .map((b) => ({
          name: b.name.slice('attributes.'.length),
          required: Boolean(optional && b.compareDocumentPosition(optional) & Node.DOCUMENT_POSITION_FOLLOWING),
        }));
    });
    const photoUrls = await tab.locator(p.photos).evaluateAll((els) =>
      els.map((e) => {
        const src = getComputedStyle(e).backgroundImage.match(/url\("?(https:[^")]+)/)?.[1] ?? e.querySelector('img')?.src;
        return src?.replace(/\$_\d+\.JPG/i, '$_57.JPG'); // тот же снимок в большом размере
      }).filter(Boolean));
    return { title, description, fields, photoUrls };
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
      ['Style', has(/^select a style$/i), false],
      ['Country of origin', document.querySelector('#country-of-origin')?.value === '', false],
    ];
  });
  const photoUrls = await tab.locator('.photo img').evaluateAll((els) => els.map((e) => e.src).filter((s) => s.startsWith('https:')));
  return { title, description, photoUrls, fields: empty.filter((x) => x[1]).map(([n, , required]) => ({ name: n, required })) };
}
