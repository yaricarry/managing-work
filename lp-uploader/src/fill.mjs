import { suggest } from './ai.mjs';
import { expandFields, readForm } from './fields.mjs';
import { setDescriptionFont } from './font.mjs';
import { fillMeasurements } from './measurements.mjs';
import { needsNeck, prepareNeck, settleNeck } from './neck.mjs';
import { applyRules } from './rules.mjs';
import { prepareSize, settleSize, shoeSystem, showsSize } from './shoes.mjs';
import { yesNo } from './yesno.mjs';

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
// Возраст вещи не указан, поэтому такие варианты ИИ не предлагаем. None — это «пусто».
const hiddenOptions = /^(none|vintage|y2k|american retro)$/i;

async function until(check, timeout = 6000) {
  const end = Date.now() + timeout;
  do {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 150));
  } while (Date.now() < end);
  return false;
}

// Текст варианта без скрытых подписей для экранных дикторов
const optionTexts = (items) => items.evaluateAll((els) => els.map((e) => {
  const c = e.cloneNode(true);
  c.querySelectorAll('.clipped').forEach((x) => x.remove());
  return c.textContent.trim();
}));

async function clickOption(items, value, timeout) {
  let index = -1;
  await until(async () => (index = (await optionTexts(items)).findIndex((t) => same(t, value))) >= 0, timeout);
  if (index < 0) return false;
  await items.nth(index).click({ timeout: 5000 });
  return true;
}

async function close(tab, menu) {
  for (let i = 0; i < 3 && (await menu.count()); i++) {
    await tab.keyboard.press('Escape');
    await until(async () => !(await menu.count()), 700);
  }
  // Escape не помог: щёлкаем мимо списка, в поле названия
  if (await menu.count()) {
    const title = tab.locator('input[name="title"]').filter({ visible: true }).first();
    await title.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    const box = await title.boundingBox({ timeout: 2000 }).catch(() => null);
    if (box) await tab.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await until(async () => !(await menu.count()), 2000);
  }
  if (await menu.count()) throw Object.assign(new Error('список не закрылся'), { stop: true });
}

// Одна страна под разными именами: сайт знает только одно из них
const countries = [['Turkey', 'Türkiye', 'Turkiye'], ['United States', 'USA', 'United States of America'],
  ['United Kingdom', 'UK', 'Great Britain', 'England'], ['Czech Republic', 'Czechia'], ['South Korea', 'Korea', 'Korea, Republic of'],
  ['Vietnam', 'Viet Nam'], ['Macau', 'Macao'], ['North Macedonia', 'Macedonia']];

const isCountry = (field) => /^country of origin$/i.test(field);
const aliases = (field, value) => (isCountry(field)
  ? [value, ...(countries.find((c) => c.some((x) => same(x, value))) ?? []).filter((x) => !same(x, value))] : [value]);

const ebay = {
  button: (tab, field) => tab.locator(`button[name=${JSON.stringify(`attributes.${field}`)}]`),
  menu: (tab) => tab.locator('.fake-menu-button__menu').filter({ visible: true }),
  items: (tab) => ebay.menu(tab).locator('[name^="options-"] [role^="menuitem"]'),
  enabled: (tab, field) => ebay.button(tab, field).isEnabled(),
  async open(tab, field) {
    await ebay.button(tab, field).click({ timeout: 5000 });
    await ebay.menu(tab).waitFor({ timeout: 5000 });
  },
  // eBay сначала рисует 50 вариантов, остальные добавляет при прокрутке вниз. На некоторых списках
  // прокрутка стирает или закрывает меню, поэтому помним всё прочитанное и вовремя останавливаемся.
  async readAll(tab, total) {
    const seen = new Set(await optionTexts(ebay.items(tab)));
    while (seen.size && seen.size < total && total <= 400) {
      const before = seen.size;
      await ebay.items(tab).last().evaluate((e) => {
        let x = e.parentElement;
        while (x && !x.matches('.fake-menu-button__menu') && !(x.scrollHeight > x.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(x).overflowY))) x = x.parentElement;
        if (x) x.scrollTop = x.scrollHeight;
      }, null, { timeout: 1000 }).catch(() => {});
      await until(async () => {
        for (const t of await optionTexts(ebay.items(tab))) seen.add(t);
        return seen.size > before;
      }, 1500);
      if (seen.size === before) break;
    }
    seen.delete('');
    return [...seen];
  },
  async options(tab, field, title) {
    // Страну ИИ читает с бирки, список ему не нужен: сразу ищем её через поиск
    if (isCountry(field)) return {};
    try {
      return await ebay.optionsOnce(tab, field, title);
    } catch (e) {
      if (e.stop) throw e;
      await close(tab, ebay.menu(tab)); // список закрылся сам, пока мы его читали
      return ebay.optionsOnce(tab, field, title);
    }
  },
  // Размеры открываются сеткой кнопок, разбитой на разделы (Regular, Wide…)
  grid: (tab) => ebay.menu(tab).locator('button.toggle-button'),
  readGrid: (tab) => ebay.grid(tab).evaluateAll((els) => els.map((e) => ({
    text: (e.getAttribute('aria-label') || e.textContent).trim(),
    section: e.closest('details')?.querySelector('summary')?.textContent.trim() ?? '',
  }))),
  // Буквенный размер может быть показан с разделом: «Regular - L»
  sizeShown: (f, text, value) => (f.neck === undefined ? showsSize(f.name, text, value) : same(text.replace(/^.* - /, ''), value)),
  async pickSize(tab, f, value) {
    const menu = ebay.menu(tab);
    let html = '';
    const press = async (clear) => {
      if (!(await menu.count())) await ebay.open(tab, f.name);
      await until(() => ebay.grid(tab).count(), 4000);
      if (clear) {
        await menu.getByRole('button', { name: /^clear$/i }).first().click({ timeout: 2000 });
        await tab.waitForTimeout(500);
        if (!(await menu.count())) await ebay.open(tab, f.name);
        await until(() => ebay.grid(tab).count(), 4000);
      }
      html = await menu.first().evaluate((e) => e.outerHTML.slice(0, 20000));
      const all = (await ebay.readGrid(tab)).map((x, i) => ({ ...x, i })).filter((x) => same(x.text, value));
      // Один размер бывает в нескольких разделах: берём обычную ширину
      const hit = all.find((x) => /regular|medium|standard/i.test(x.section)) ?? all[0];
      if (!hit) return;
      const button = ebay.grid(tab).nth(hit.i);
      if (!(await button.isVisible())) await button.locator('xpath=ancestor::details[1]/summary').click({ timeout: 2000 });
      await button.click({ timeout: 5000 });
      await tab.waitForTimeout(400);
      await close(tab, menu);
    };
    const chosen = async () => ebay.sizeShown(f, await ebay.button(tab, f.name).innerText(), value);
    // Если старое значение осталось рядом с новым, сначала очищаем выбор
    for (const clear of [false, true]) {
      try {
        await press(clear);
      } catch (e) {
        if (e.stop) throw e;
      }
      await close(tab, menu);
      if (await until(chosen, 2500)) return value;
    }
    throw Object.assign(new Error(`размер «${value}» не выбрался`), { debug: { field: f.name, value, html } });
  },
  async optionsOnce(tab, field, title = '') {
    await ebay.open(tab, field);
    const menu = ebay.menu(tab);
    await until(async () => (await ebay.items(tab).count()) || ebay.grid(tab).count(), 4000);
    if ((shoeSystem(field) || needsNeck(field, title)) && (await ebay.grid(tab).count())) {
      const options = [...new Set((await ebay.readGrid(tab)).map((x) => x.text).filter(Boolean))];
      await close(tab, menu);
      return { options, grid: true };
    }
    const role = await ebay.items(tab).first().getAttribute('role', { timeout: 500 }).catch(() => '');
    const total = Number((await menu.textContent({ timeout: 2000 })).match(/total (\d+) options/)?.[1] ?? 0);
    const toggles = await menu.locator('.toggle-button').count();
    const search = await menu.locator('input[name^="search-box"]').count();
    const html = role ? '' : await menu.first().evaluate((e) => e.outerHTML.slice(0, 20000));
    const list = await ebay.readAll(tab, total);
    await close(tab, menu);
    if (toggles || (!list.length && !search)) return { manual: 'этот список выберите сами', debug: toggles ? '' : html };
    const multi = role ? role === 'menuitemcheckbox' : undefined;
    // Список прочитан не весь (например, бренды): варианты для ИИ — только примеры, выбираем через поиск
    return total > list.length || !list.length ? { multi, examples: list, debug: html } : { options: list, multi };
  },
  // Список стран eBay закрывается сам посреди работы. Открываем, сразу ищем, при неудаче начинаем заново.
  async pickCountry(tab, f, value) {
    const names = aliases(f.name, value);
    const trace = [];
    const menu = ebay.menu(tab);
    const items = menu.locator('[role^="menuitem"], [role="option"]');
    const note = async (step) => trace.push({ step, at: Date.now(), menus: await menu.count(), texts: (await optionTexts(items)).slice(0, 8),
      search: await menu.locator('input').first().inputValue({ timeout: 200 }).catch(() => null),
      button: await ebay.button(tab, f.name).evaluate((b) => b.outerHTML.slice(0, 600), null, { timeout: 500 }).catch(() => null) });
    const chosen = async () => {
      const text = (await ebay.button(tab, f.name).innerText({ timeout: 2000 })).trim();
      return names.find((n) => same(text, n));
    };
    let html = '';
    for (let i = 0; i < 4; i++) {
      const name = names[i % names.length];
      try {
        if (!(await menu.count())) await ebay.open(tab, f.name);
        await note('открыт');
        html = await menu.first().evaluate((e) => e.outerHTML.slice(0, 20000), null, { timeout: 1000 }).catch(() => html);
        const search = menu.locator('input[name^="search-box"], input[type="text"], input:not([type])').first();
        // Разные способы ввода: сайт мог не заметить один из них
        if (i % 2) await search.fill(name, { timeout: 2000 });
        else {
          await search.fill('', { timeout: 2000 });
          await search.pressSequentially(name, { delay: 60, timeout: 5000 });
        }
        await note('поиск');
        for (const n of names) if (await clickOption(items, n, n === name ? 4000 : 0)) break;
        await note('после выбора');
        if (await until(chosen, 2000)) break;
      } catch (e) {
        trace.push({ step: 'сбой', error: e.message.split('\n')[0] });
        await note('после сбоя').catch(() => {});
      }
      if (await chosen()) break;
      await close(tab, menu);
      await tab.waitForTimeout(700);
    }
    await close(tab, menu);
    const hit = await chosen();
    if (!hit) throw Object.assign(new Error(`«${value}» не выбралось в списке сайта`), { debug: { field: f.name, value, trace, html } });
    return hit;
  },
  // Список eBay иногда не успевает ответить на поиск, поэтому при неудаче пробуем ещё раз с начала
  async pick(tab, f, value) {
    if (isCountry(f.name)) return ebay.pickCountry(tab, f, value);
    if (f.grid) return ebay.pickSize(tab, f, value);
    try {
      return await ebay.pickOnce(tab, f, value);
    } catch (e) {
      if (!e.missing) throw e;
      await tab.waitForTimeout(1000);
      return ebay.pickOnce(tab, f, value);
    }
  },
  async pickOnce(tab, f, value) {
    const picked = [];
    let debug = '';
    for (const v of f.multi ? value.split(' | ') : [value]) {
      if (!(await ebay.menu(tab).count())) await ebay.open(tab, f.name);
      const search = ebay.menu(tab).locator('input[name^="search-box"]');
      if (await search.count()) await search.fill('');
      const names = aliases(f.name, v);
      let hit = '';
      const attempt = async (items, timeout) => {
        for (const n of names) if (!hit && (await clickOption(items, n, timeout))) hit = n;
      };
      await attempt(ebay.items(tab), 400);
      if (!hit && (await search.count()))
        for (const n of names) {
          if (hit) break;
          await search.fill('');
          await search.pressSequentially(n, { delay: 30 });
          // Найденное может лежать в разделе с другим именем, поэтому берём любой, кроме уже выбранного
          const found = ebay.menu(tab).locator('[role^="menuitem"]:not([name^="selectedOptions"] *)');
          if (await clickOption(found, n, 3000)) hit = n;
        }
      if (!hit && f.options) {
        if ((await ebay.menu(tab).count()) && (await search.count())) await search.fill('');
        await ebay.readAll(tab, f.options.length + 1);
        await attempt(ebay.items(tab), 200);
      }
      if (hit) picked.push(hit);
      else if (await ebay.menu(tab).count()) debug = await ebay.menu(tab).first().evaluate((e) => e.outerHTML.slice(0, 20000));
      await tab.waitForTimeout(200);
    }
    await close(tab, ebay.menu(tab));
    if (!picked.length) throw Object.assign(new Error(`«${value}» не нашлось в списке сайта`), { debug, missing: true });
    f.debug = debug;
    return picked.join(' | '); // то, чего на сайте не нашлось, не ждём
  },
  async current(tab, f) {
    if (f.grid) {
      const text = await ebay.button(tab, f.name).innerText();
      return ebay.sizeShown(f, text, f.value) ? f.value : text;
    }
    if (!f.multi) return ebay.button(tab, f.name).innerText();
    // На кнопке несколько значений могут быть сокращены, поэтому смотрим отметки в самом списке
    await ebay.open(tab, f.name);
    const checked = await optionTexts(ebay.menu(tab).locator('[role^="menuitem"][aria-checked="true"]'));
    await close(tab, ebay.menu(tab));
    return [...new Set(checked)].join(' | ');
  },
};

// Пустой список узнаём по подписи: набор списков зависит от категории. После выбора
// подпись меняется, поэтому запоминаем место, где он был пустым.
const captions = {
  'Department / Category': /^department \/ category$/i, 'Sub-category': /^sub-category/i, Size: /^select size/i, Style: /^select a style$/i };
const places = new WeakMap();
const grailed = {
  lists: (tab) => tab.locator('button[class*="DropdownMenu-module__trigger"]'),
  async locate(tab, field) {
    const index = (await grailed.lists(tab).allInnerTexts()).findIndex((t) => captions[field].test(t.trim()));
    if (index < 0) throw new Error('пустой список не найден');
    places.set(tab, { ...places.get(tab), [field]: index });
    return grailed.lists(tab).nth(index);
  },
  menu: (tab) => tab.locator('[data-radix-menu-content], [class*="suggestionsContainer"]').filter({ visible: true }),
  items: (tab) => grailed.menu(tab).locator('[role="menuitem"]'),
  country: (tab) => tab.locator('#country-of-origin'),
  countryItems: (tab) => tab.locator('[class*="CountryOfOrigin"] li, [class*="CountryOfOrigin"][role="menuitem"], [class*="suggestionsContainer"] [role="menuitem"], [role="option"]').filter({ visible: true }),
  async pickCountry(tab, value) {
    const input = grailed.country(tab);
    for (const name of aliases('Country of origin', value)) {
      await input.click({ timeout: 5000 });
      await input.fill('');
      await input.pressSequentially(name, { delay: 30 });
      if (await clickOption(grailed.countryItems(tab), name, 3000)) return name;
    }
    // Список устроен иначе, чем ожидалось: запоминаем разметку для настройки, набранное убираем
    const debug = await input.evaluate((e) => e.parentElement.parentElement.outerHTML.slice(0, 6000));
    await input.fill('');
    await input.blur();
    throw Object.assign(new Error(`«${value}» не нашлось в списке стран, выберите сами`), { debug });
  },
  designer: (tab) => tab.locator('#designer-autocomplete'),
  enabled: async (tab, field) => (field === 'Designer' ? grailed.designer(tab)
    : field === 'Country of origin' ? grailed.country(tab) : await grailed.locate(tab, field)).isEnabled(),
  async open(tab, field) {
    await (await grailed.locate(tab, field)).click({ timeout: 5000 });
    await grailed.items(tab).first().waitFor({ timeout: 5000 });
  },
  // Категория в два шага: отдел, затем список его категорий с кнопкой «назад»
  async department(tab, name) {
    if (!(await clickOption(grailed.items(tab), name, 3000))) throw new Error(`не нашёл отдел ${name}`);
    await tab.getByTestId('back-button').waitFor({ timeout: 5000 });
  },
  async options(tab, field) {
    if (field === 'Designer' || field === 'Country of origin') return {};
    await grailed.open(tab, field);
    let options;
    if (field === 'Department / Category') {
      options = [];
      for (const d of await optionTexts(grailed.items(tab))) {
        await grailed.department(tab, d);
        options.push(...(await optionTexts(grailed.items(tab))).map((c) => `${d} / ${c}`));
        await tab.getByTestId('back-button').click({ timeout: 5000 });
        await tab.getByTestId('back-button').waitFor({ state: 'detached', timeout: 5000 });
      }
    } else options = await optionTexts(grailed.items(tab));
    await close(tab, grailed.menu(tab));
    return options.length ? { options } : { manual: 'список не прочитался' };
  },
  async pick(tab, { name: field }, value) {
    if (field === 'Country of origin') return grailed.pickCountry(tab, value);
    if (field === 'Designer') {
      await grailed.designer(tab).click({ timeout: 5000 });
      await grailed.designer(tab).fill(value);
      const found = await clickOption(grailed.items(tab), value, 6000);
      if (!found) await grailed.designer(tab).fill('');
      await close(tab, grailed.menu(tab));
      return;
    }
    await grailed.open(tab, field);
    let option = value;
    if (field === 'Department / Category') {
      const [department, category] = value.split(' / ');
      await grailed.department(tab, department);
      option = category;
    }
    await clickOption(grailed.items(tab), option, 3000);
    await close(tab, grailed.menu(tab));
  },
  async current(tab, { name: field }) {
    if (field === 'Country of origin') return grailed.country(tab).inputValue();
    if (field !== 'Designer') return grailed.lists(tab).nth(places.get(tab)[field]).innerText();
    // Просто набранный текст не считается: дизайнер должен быть выбран из списка
    const chosen = await tab.getByLabel('Clear selected designer').count();
    return chosen ? grailed.designer(tab).inputValue() : '';
  },
};

const sites = { ebay, grailed };
const sameSet = (a, b) => {
  const set = (t) => t.split(' | ').map((x) => x.trim().toLowerCase()).sort().join('|');
  return set(a) === set(b);
};

// Заполняет пустые поля открытой формы. Не сохраняет и не публикует.
// Итог по каждому полю: filled, empty, rule, check.
export async function fillForm(tab, name, { ask = suggest, label = name, log = () => {} } = {}) {
  const site = sites[name];
  const rows = new Map();
  const done = (f, status, value, why) => rows.set(f.name, { field: f.name, required: f.required, status, value, why });
  await tab.bringToFront();
  let error = '';
  let debug = '';
  try {
    // Подкатегория, дизайнер и размер открываются только после категории, отсюда несколько проходов
    for (let pass = 0; pass < 3; pass++) {
      await expandFields(tab, name);
      const form = await readForm(tab, name);
      const { ask: allowed, skipped } = applyRules(form.fields, name, form.title, form.shoes);
      for (const f of skipped) done(f, 'rule', '', f.why);
      const fields = [];
      for (const f of allowed.filter((x) => !rows.has(x.name))) {
        const ops = f.kind === 'yesno' ? yesNo : site;
        if (!(await ops.enabled(tab, f.name))) continue;
        try {
          const r = await ops.options(tab, f.name, form.title);
          const offer = (list) => list?.filter((o) => !hiddenOptions.test(o) || (/^vintage$/i.test(o) && /\bvintage\b/i.test(form.title)));
          debug = r.debug || debug;
          if (r.manual) done(f, 'empty', '', r.manual);
          else fields.push(prepareNeck(prepareSize({ ...f, grid: r.grid, multi: r.multi ?? Boolean(f.always), options: offer(r.options), examples: offer(r.examples) }, form), form.title));
        } catch (e) {
          if (e.stop) throw e;
          await close(tab, site.menu(tab));
          done(f, 'empty', '', `список не раскрылся: ${e.message.split('\n')[0]}`);
        }
      }
      if (!fields.length) {
        for (const f of allowed) if (!rows.has(f.name)) done(f, 'empty', '', 'сначала нужна категория');
        break;
      }
      const put = async (f) => {
        if (!f.value) return done(f, 'empty', '', f.reason);
        const ops = f.kind === 'yesno' ? yesNo : site;
        let problem = '';
        let unsure = false;
        try {
          f.value = (await ops.pick(tab, f, f.value)) || f.value;
          debug = f.debug || debug;
        } catch (e) {
          if (e.stop) throw e;
          problem = e.message.split('\n')[0];
          unsure = e.unsure;
          debug = e.debug ?? debug;
          await close(tab, site.menu(tab));
        }
        // Верим только тому, что теперь показывает сама форма
        try {
          if (await until(async () => sameSet(await ops.current(tab, f), f.value), problem || f.multi ? 0 : 4000)) return done(f, 'filled', f.value, f.reason);
          const stillEmpty = !unsure && (await readForm(tab, name)).fields.some((x) => x.name === f.name);
          if (stillEmpty) return done(f, 'empty', '', problem || `«${f.value}» не нашлось в списке сайта`);
          return done(f, 'check', await ops.current(tab, f), problem || `ожидалось «${f.value}», проверьте`);
        } catch (e) {
          if (e.stop) throw e;
          await close(tab, site.menu(tab));
          return done(f, 'check', '', 'не удалось перечитать поле');
        }
      };
      for (const f of fields.filter((x) => x.value)) await put(f);
      const questions = fields.filter((x) => !x.value);
      if (!questions.length) continue;
      log(`${label}: ИИ смотрит вещь (${questions.map((f) => f.name).join(', ')}), это может занять пару минут…`);
      for (const f of await ask({ ...form, platform: label, fields: questions })) await put(settleNeck(settleSize(f)));
    }
  } catch (e) {
    error = e.message.split('\n')[0];
    if (e.stop) return { rows: [...rows.values()], error, debug };
  }
  // Замеры ставит код, поэтому они заполняются, даже если ИИ недоступен
  if (name === 'grailed') {
    try {
      const { description } = await readForm(tab, name);
      for (const r of await fillMeasurements(tab, description)) rows.set(r.field, r);
    } catch (e) {
      error ||= `замеры: ${e.message.split('\n')[0]}`;
    }
  }
  if (name === 'ebay') {
    try {
      const font = await setDescriptionFont(tab);
      rows.set(font.row.field, font.row);
      debug = font.debug || debug;
    } catch (e) {
      error ||= `шрифт описания: ${e.message.split('\n')[0]}`;
    }
  }
  return { rows: [...rows.values()], error, debug };
}
