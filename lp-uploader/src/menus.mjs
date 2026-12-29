import { platforms } from './config.mjs';
import { applyRules } from './rules.mjs';

const triggers = {
  ebay: 'button[name^="attributes."]',
  grailed: 'button[class*="DropdownMenu-module__trigger"]',
};

const mark = (tab) => tab.evaluate(() => {
  const vis = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  window.__lpSeen = new Set([...document.querySelectorAll('body *')].filter(vis));
});

// Что появилось на странице после последнего mark(). Введённые значения и адрес не читаем.
const appeared = (tab) => tab.evaluate(() => {
  const vis = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  return [...document.querySelectorAll('body *')]
    .filter((e) => vis(e) && !window.__lpSeen.has(e) && !e.closest('svg, [class*=address i]'))
    .slice(0, 600)
    .map((e) => {
      const o = { tag: e.tagName.toLowerCase() };
      for (const { name, value } of e.attributes)
        if (/^(id|class|role|type|name|placeholder|for|aria-.*|data-.*)$/.test(name)) o[name] = value.slice(0, 120);
      const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim()).join(' ').trim();
      if (own) o.text = own.slice(0, 80);
      if (/^(checkbox|radio)$/.test(e.type)) o.checked = e.checked;
      if (e.parentElement) o.in = [e.parentElement.tagName.toLowerCase(), e.parentElement.getAttribute('role')].filter(Boolean).join('/');
      return o;
    });
});

const labels = (tab, selector) => tab.locator(selector).evaluateAll((els) => els.map((e) => e.innerText.trim()));

// Раскрывает списки открытой формы, записывает варианты и закрывает.
// Сами варианты не нажимает: только список и, на Grailed, наведение на раздел.
export async function readMenus(tab, name, { pause = 900, log = () => {} } = {}) {
  const selector = triggers[name];
  const before = await labels(tab, selector);
  const all = tab.locator(selector);
  const out = [];
  await tab.bringToFront();
  for (let i = 0; i < before.length; i++) {
    const button = all.nth(i);
    const field = name === 'ebay' ? (await button.getAttribute('name')).slice('attributes.'.length) : before[i];
    if (name === 'ebay' && applyRules([{ name: field }], name).skipped.length) continue;
    if (!(await button.isVisible()) || !(await button.isEnabled())) continue;
    await mark(tab);
    const entry = { field, elements: [], sub: [] };
    out.push(entry);
    try {
      await button.click({ timeout: 5000 });
      await tab.waitForTimeout(pause);
      entry.elements = await appeared(tab);
      const parents = tab.locator('[role=menuitem][aria-haspopup]').filter({ visible: true });
      const names = await parents.allInnerTexts();
      for (let k = 0; k < Math.min(names.length, 6); k++) {
        await mark(tab);
        await parents.nth(k).hover({ timeout: 3000 });
        await tab.waitForTimeout(pause);
        entry.sub.push({ item: names[k].trim(), elements: await appeared(tab) });
      }
    } catch (e) {
      entry.error = e.message.split('\n')[0];
    }
    log(`  ${field}: ${entry.error ? 'не раскрылся' : `элементов: ${entry.elements.length + entry.sub.reduce((n, s) => n + s.elements.length, 0)}`}`);
    // Незакрытый список мог бы перехватить следующее нажатие, поэтому дальше не идём
    const open = async () => (await button.getAttribute('aria-expanded')) === 'true';
    for (let k = 0; k < 3 && (k === 0 || (await open())); k++) {
      await tab.keyboard.press('Escape');
      await tab.waitForTimeout(300);
    }
    if (await open()) {
      entry.error = 'список не закрылся, остальные не открывал';
      log(`  ${field}: ${entry.error}`);
      break;
    }
  }
  const after = await labels(tab, selector);
  return { platform: name, label: platforms[name].label, unchanged: JSON.stringify(before) === JSON.stringify(after), menus: out };
}
