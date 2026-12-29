import { suggest } from './ai.mjs';
import { expandFields, readForm } from './fields.mjs';
import { fillMeasurements } from './measurements.mjs';
import { applyRules } from './rules.mjs';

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
  if (await menu.count()) throw Object.assign(new Error('список не закрылся'), { stop: true });
}

const ebay = {
  button: (tab, field) => tab.locator(`button[name=${JSON.stringify(`attributes.${field}`)}]`),
  menu: (tab) => tab.locator('.fake-menu-button__menu').filter({ visible: true }),
  items: (tab) => ebay.menu(tab).locator('[name^="options-"] [role^="menuitem"]'),
  enabled: (tab, field) => ebay.button(tab, field).isEnabled(),
  async open(tab, field) {
    await ebay.button(tab, field).click({ timeout: 5000 });
    await ebay.menu(tab).waitFor({ timeout: 5000 });
  },
  async options(tab, field) {
    await ebay.open(tab, field);
    await until(() => ebay.items(tab).count(), 3000);
    const list = await optionTexts(ebay.items(tab));
    const total = Number((await ebay.menu(tab).textContent()).match(/total (\d+) options/)?.[1] ?? list.length);
    await close(tab, ebay.menu(tab));
    if (!list.length) return { manual: 'этот список выберите сами' };
    return total > list.length ? {} : { options: list }; // длинный список виден не весь: ищем через поиск
  },
  async pick(tab, field, value) {
    await ebay.open(tab, field);
    if (!(await clickOption(ebay.items(tab), value, 800))) {
      await ebay.menu(tab).locator('input[name^="search-box"]').fill(value);
      await clickOption(ebay.items(tab), value, 4000);
    }
    await close(tab, ebay.menu(tab));
  },
  current: (tab, field) => ebay.button(tab, field).innerText(),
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
  designer: (tab) => tab.locator('#designer-autocomplete'),
  enabled: async (tab, field) => (field === 'Designer' ? grailed.designer(tab) : await grailed.locate(tab, field)).isEnabled(),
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
    if (field === 'Designer') return {};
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
  async pick(tab, field, value) {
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
  async current(tab, field) {
    if (field !== 'Designer') return grailed.lists(tab).nth(places.get(tab)[field]).innerText();
    // Просто набранный текст не считается: дизайнер должен быть выбран из списка
    const chosen = await tab.getByLabel('Clear selected designer').count();
    return chosen ? grailed.designer(tab).inputValue() : '';
  },
};

const sites = { ebay, grailed };

// Заполняет пустые поля открытой формы. Не сохраняет и не публикует.
// Итог по каждому полю: filled, empty, rule, check.
export async function fillForm(tab, name, { ask = suggest, label = name, log = () => {} } = {}) {
  const site = sites[name];
  const rows = new Map();
  const done = (f, status, value, why) => rows.set(f.name, { field: f.name, required: f.required, status, value, why });
  await tab.bringToFront();
  let error = '';
  try {
    // Подкатегория, дизайнер и размер открываются только после категории, отсюда несколько проходов
    for (let pass = 0; pass < 3; pass++) {
      await expandFields(tab, name);
      const form = await readForm(tab, name);
      const { ask: allowed, skipped } = applyRules(form.fields);
      for (const f of skipped) done(f, 'rule', '', f.why);
      const fields = [];
      for (const f of allowed.filter((x) => !rows.has(x.name))) {
        if (!(await site.enabled(tab, f.name))) continue;
        try {
          const r = await site.options(tab, f.name);
          if (r.manual) done(f, 'empty', '', r.manual);
          else fields.push({ ...f, options: r.options?.filter((o) => !hiddenOptions.test(o)) });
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
      log(`${label}: ИИ смотрит вещь (${fields.map((f) => f.name).join(', ')}), это может занять пару минут…`);
      for (const f of await ask({ ...form, platform: label, fields })) {
        if (!f.value) {
          done(f, 'empty', '', f.reason);
          continue;
        }
        let error = '';
        try {
          await site.pick(tab, f.name, f.value);
        } catch (e) {
          if (e.stop) throw e;
          error = e.message.split('\n')[0];
          await close(tab, site.menu(tab));
        }
        // Верим только тому, что теперь показывает сама форма
        if (await until(async () => same(await site.current(tab, f.name), f.value), error ? 500 : 4000)) done(f, 'filled', f.value, f.reason);
        else {
          const stillEmpty = (await readForm(tab, name)).fields.some((x) => x.name === f.name);
          if (stillEmpty) done(f, 'empty', '', error || `«${f.value}» не нашлось в списке сайта`);
          else done(f, 'check', await site.current(tab, f.name), `ожидалось «${f.value}», проверьте`);
        }
      }
    }
  } catch (e) {
    error = e.message.split('\n')[0];
    if (e.stop) return { rows: [...rows.values()], error };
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
  return { rows: [...rows.values()], error };
}
