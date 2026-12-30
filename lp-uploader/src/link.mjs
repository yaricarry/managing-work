import { skuPattern } from './args.mjs';
import { lp, platforms, settings as defaults } from './config.mjs';
import { assertLoggedIn, challenged, challengeError, findOne, fullText, safeClick, sleep, Uploader } from './uploader.mjs';

// Привязка опубликованных вещей: находим объявление по SKU, берём номер из ссылки
// и вписываем его в карточку LP, раздел Inventory and Sales → Platform IDs.
// Затем отмечаем там же плитки eBay и Grailed. Плитку SOLD не нажимаем никогда.
// На eBay и Grailed только читаем.

// Повторяет чтение, пока результат не перестанет меняться в течение quiet мс.
async function settled(read, { quiet, timeout, ready = () => true }) {
  const end = Date.now() + timeout;
  let last;
  let since = Date.now();
  do {
    const value = await read().catch(() => null); // страница могла перейти на другой адрес
    const key = JSON.stringify(value);
    if (key !== last) {
      last = key;
      since = Date.now();
    } else if (value && ready(value) && Date.now() - since >= quiet) return value;
    await sleep(200);
  } while (Date.now() < end);
  return null;
}

const tileNames = ['SOLD', 'eBay', 'Etsy', 'Poshmark', 'Mercari', 'Amazon', 'Grailed', 'Facebook', 'Depop', 'Kidizen', 'Shopify',
  'Instagram', 'Listing Party', 'Vestiaire', 'Whatnot', 'Vinted', 'Reverb', 'Curtsy'];

export class Linker {
  constructor(context, journal, { log = console.log, settings = {}, signal = null, onStep = () => {}, onResult = () => {} } = {}) {
    this.context = context;
    this.journal = journal;
    this.log = log;
    this.s = { ...defaults, ...settings };
    this.uploader = new Uploader(context, journal, { log, settings, signal });
    this.signal = signal;
    this.onStep = onStep;
    this.onResult = onResult;
    this.debug = '';
  }

  // Активные объявления eBay: SKU должен стоять в той же строке таблицы (название или Custom label).
  async findEbay(page, items) {
    const p = platforms.ebay;
    const found = {};
    for (const { sku } of items) {
      this.uploader.assertNotStopped();
      await page.goto(p.activeUrl, { waitUntil: 'domcontentloaded' });
      assertLoggedIn(page, p.label);
      const box = page.locator(p.activeSearch).filter({ visible: true }).first();
      await box.fill(sku, { timeout: this.s.stepTimeout }).catch(() => {
        assertLoggedIn(page, p.label);
        throw new Error('не нашёл поиск в активных объявлениях eBay');
      });
      await box.press('Enter');
      await sleep(this.s.searchPause);
      const read = () => page.evaluate(() => [...document.querySelectorAll('tr a[href*="/itm/"]')].map((a) => ({
        id: a.pathname.match(/\/itm\/(?:.*\/)?(\d{9,15})/)?.[1], text: a.closest('tr').innerText })));
      const rows = (await settled(read, { quiet: this.s.quiet, timeout: this.s.stepTimeout })) ?? [];
      assertLoggedIn(page, p.label);
      found[sku] = [...new Set(rows.filter((r) => r.id && skuPattern(sku).test(r.text)).map((r) => r.id))];
    }
    return { found };
  }

  // На Grailed SKU есть только в описании, поэтому открываем самые новые из своих объявлений и читаем их.
  async findGrailed(page, items) {
    const p = platforms.grailed;
    const read = () => page.evaluate(() => [...document.querySelectorAll('a[href*="/listings/"]')]
      .map((a) => a.pathname.match(/^\/listings\/(\d+)/)?.[1]).filter(Boolean));
    const list = async () => (await settled(read, { quiet: this.s.quiet, timeout: this.s.stepTimeout, ready: (v) => v.length })) ?? [];
    await page.goto(p.activeUrl, { waitUntil: 'domcontentloaded' });
    assertLoggedIn(page, p.label);
    const all = new Set(await list());
    if (!all.size && (await challenged(page))) throw challengeError(p.label);
    for (let i = 0; i < 3 && all.size; i++) {
      const before = all.size;
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await sleep(this.s.searchPause);
      for (const id of await list()) all.add(id);
      if (all.size === before) break;
    }
    assertLoggedIn(page, p.label);
    const newest = [...all].sort((a, b) => b - a).slice(0, this.s.newest);
    // Вещи, которые загружал скрипт, ищем ещё и по названию: черновик мог пролежать долго
    const byTitle = new Set();
    for (const { sku } of items) {
      const title = this.journal.get(sku, 'grailed')?.note?.match(/^«(.+?)», фото/)?.[1];
      const box = page.locator(p.activeSearch).filter({ visible: true }).first();
      if (!title || !(await box.count())) continue;
      await box.fill(title);
      await box.press('Enter');
      await sleep(this.s.searchPause);
      for (const id of (await list()).slice(0, 5)) byTitle.add(id);
    }
    const queue = [...new Set([...byTitle, ...newest])];
    this.log(`Grailed: читаю объявления, ${queue.length} шт…`);
    const found = Object.fromEntries(items.map(({ sku }) => [sku, []]));
    let unread = 0;
    const worker = async () => {
      const tab = await this.context.newPage();
      try {
        for (let id = queue.shift(); id; id = queue.shift()) {
          this.uploader.assertNotStopped();
          await tab.goto(`https://www.grailed.com/listings/${id}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
          // Номер объявления написан внизу страницы: появился — значит, страница загрузилась
          const text = await settled(() => fullText(tab), { quiet: this.s.quiet, timeout: this.s.stepTimeout, ready: (t) => t.includes(id) });
          if (!text && (await challenged(tab))) {
            queue.length = 0; // дальше не стучимся
            throw challengeError(p.label);
          }
          if (!text) unread++;
          else for (const { sku } of items) if (skuPattern(sku).test(text)) found[sku].push(id);
        }
      } finally {
        await tab.close();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return { found, note: unread ? `не прочитал объявлений: ${unread}` : '' };
  }

  async openEdit(page, id, sku) {
    await page.goto(lp.editUrl(id), { waitUntil: 'domcontentloaded' });
    const read = () => page.evaluate((sel) => ({
      sku: document.querySelector(sel)?.value ?? '',
      values: [...document.querySelectorAll('input[name^="input_"], textarea[name^="input_"]')].map((e) => [e.name, e.value]),
      images: document.images.length,
    }), lp.editSku);
    // Сохранять недогруженную карточку нельзя: пустые поля затёрли бы данные
    const form = await settled(read, { quiet: this.s.formQuiet, timeout: this.s.stepTimeout * 2, ready: (f) => f.sku });
    assertLoggedIn(page, 'List Perfectly');
    if (!form) throw new Error(`карточка LP ${id} не загрузилась`);
    if (form.sku.trim().toLowerCase() !== sku.toLowerCase()) throw new Error(`в карточке LP ${id} другой SKU: ${form.sku}`);
  }

  // Находит поля «eBay Item #» и «Grailed Item #» по подписи и помечает их.
  mark(page, labels) {
    return page.evaluate((names) => {
      const vis = (e) => e.getClientRects().length > 0;
      const text = (e) => e.textContent.replace(/\s+/g, ' ').trim();
      const out = {};
      for (const [name, label] of Object.entries(names)) {
        const hits = [...document.querySelectorAll('label, p, span, div, h3, h4, h5')]
          .filter((e) => vis(e) && text(e) === label && ![...e.children].some((c) => text(c) === label));
        if (hits.length !== 1) continue;
        let box = hits[0];
        const inputs = () => [...box.querySelectorAll('input, textarea')].filter(vis);
        while (box.parentElement && !inputs().length) box = box.parentElement;
        if (inputs().length !== 1) continue;
        inputs()[0].setAttribute('data-lp-link', name);
        out[name] = inputs()[0].value.trim();
      }
      return out;
    }, labels);
  }

  async platformIds(page) {
    const labels = Object.fromEntries(Object.entries(platforms).map(([n, p]) => [n, p.lpLabel]));
    const ready = async (ms) => {
      const end = Date.now() + ms;
      do {
        const ids = await this.mark(page, labels);
        if (Object.keys(ids).length === Object.keys(labels).length) return ids;
        await sleep(200);
      } while (Date.now() < end);
      return null;
    };
    let ids = await ready(500);
    if (ids) return ids;
    // Раздел свёрнут: нажимаем на его заголовок, а если не помогло — на стрелку в той же полосе
    const title = page.getByText(lp.idsSection).filter({ visible: true });
    if ((await title.count()) !== 1) throw new Error('не нашёл раздел Inventory and Sales в карточке LP');
    await title.click({ timeout: 5000 });
    ids = await ready(2500);
    if (ids) return ids;
    await title.evaluate((e) => {
      let bar = e;
      while (bar.parentElement && bar.parentElement.getBoundingClientRect().height < 120) bar = bar.parentElement;
      const arrow = [...bar.querySelectorAll('button, svg')].at(-1);
      arrow?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    ids = await ready(2500);
    if (ids) return ids;
    this.debug = await title.evaluate((e) => {
      let box = e;
      while (box.parentElement && box.outerHTML.length < 6000) box = box.parentElement;
      return box.outerHTML.replace(/value="[^"]*"/g, '').slice(0, 20000);
    });
    throw new Error('не нашёл поля Platform IDs в карточке LP');
  }

  async save(page) {
    const save = await findOne(page, lp.editSave, this.s.stepTimeout);
    if (!save) throw new Error('не нашёл кнопку Save & Close');
    const off = () => save.first().evaluate((e) => e.disabled || e.getAttribute('aria-disabled') === 'true');
    for (let i = 0; i < 15 && (await off()); i++) await sleep(200);
    if (await off()) throw new Error('кнопка Save & Close неактивна. Не сохранено');
    await safeClick(save, 'Save & Close');
    await save.first().waitFor({ state: 'hidden', timeout: this.s.saveTimeout }).catch(() => {});
    await sleep(this.s.searchPause);
  }

  // Какие плитки отмечены. Отмеченная выглядит иначе, чем большинство: другой цвет рамки или фона, галочка в checkbox.
  async tiles(page) {
    const all = await page.evaluate(({ names, title }) => {
      const vis = (e) => e.getClientRects().length > 0;
      const text = (e) => e.textContent.replace(/\s+/g, ' ').trim();
      const leaves = (root, test) => [...root.querySelectorAll('*')].filter((e) => vis(e) && test(text(e)) && ![...e.children].some((c) => test(text(c))));
      const heads = leaves(document.body, (t) => new RegExp(title, 'i').test(t));
      if (heads.length !== 1) return null;
      const find = (root) => names.flatMap((n) => leaves(root, (t) => t === n).map((e) => [n, e]));
      let box = heads[0];
      while (box.parentElement && !['SOLD', 'eBay', 'Grailed', 'Etsy'].every((n) => find(box).some(([x]) => x === n))) box = box.parentElement;
      const labels = find(box);
      const out = {};
      document.querySelectorAll('[data-lp-tile]').forEach((e) => e.removeAttribute('data-lp-tile'));
      for (const [name, label] of labels) {
        if (labels.filter(([n]) => n === name).length !== 1) return null;
        let tile = label;
        while (tile.parentElement && !labels.some(([, l]) => l !== label && tile.parentElement.contains(l))) tile = tile.parentElement;
        const area = (e) => { const r = e.getBoundingClientRect(); return r.width * r.height; };
        const big = [tile, ...tile.querySelectorAll('*')].filter((e) => !e.closest('svg') && e.tagName !== 'IMG' && (e.contains(label) || area(e) > area(tile) * 0.7));
        const css = big.map((e) => { const c = getComputedStyle(e); return [c.backgroundColor, c.boxShadow, parseFloat(c.borderTopWidth) ? c.borderTopColor : '', parseFloat(c.outlineWidth) && c.outlineStyle !== 'none' ? c.outlineColor : ''].join(); });
        const on = [tile, ...tile.querySelectorAll('*')].some((e) => e.checked || ['aria-pressed', 'aria-checked', 'aria-selected'].some((x) => e.getAttribute(x) === 'true'));
        label.setAttribute('data-lp-tile', name);
        tile.querySelectorAll('input').forEach((e) => e.setAttribute('data-lp-tile-input', name));
        out[name] = JSON.stringify([[...new Set(css)].sort(), on]);
      }
      return out;
    }, { names: tileNames, title: lp.tilesTitle.source });
    if (!all || !['SOLD', 'eBay', 'Grailed'].every((n) => all[n])) return null;
    const count = {};
    for (const look of Object.values(all)) count[look] = (count[look] ?? 0) + 1;
    const [plain, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
    if (n * 2 <= Object.keys(all).length) return null; // большинства нет, судить не по чему
    return Object.fromEntries(Object.entries(all).map(([name, look]) => [name, look !== plain]));
  }

  // Карточка уже открыта, раздел раскрыт. names — площадки, где вещь сейчас опубликована.
  async markTiles(page, id, sku, names) {
    const label = (name) => platforms[name].lpTile;
    const view = async () => {
      await page.mouse.move(0, 0); // наведённая мышь меняет цвет плитки
      return settled(() => this.tiles(page), { quiet: this.s.quiet, timeout: 3000 });
    };
    const fail = async (message) => {
      this.debug = await page.evaluate(() => {
        let box = document.querySelector('[data-lp-tile="eBay"]') ?? document.body;
        while (box.parentElement && box.outerHTML.length < 6000) box = box.parentElement;
        return box.outerHTML.replace(/ value="[^"]*"/g, '').slice(0, 30000);
      });
      throw new Error(message);
    };
    const before = await view();
    if (!before) await fail('не разобрал плитки площадок');
    if (before.SOLD) throw new Error('вещь отмечена как SOLD');
    const todo = names.filter((name) => !before[label(name)]);
    if (!todo.length) return 'плитка уже отмечена';
    const others = () => page.evaluate((own) => Object.fromEntries([...document.querySelectorAll('input, textarea')]
      .filter((e) => e.name && !own.includes(e.getAttribute('data-lp-tile-input'))).map((e, i) => [`${e.name}#${i}`, `${e.value}|${e.checked}`])), todo.map(label));
    const fields = await others();
    for (const name of todo) {
      const tile = page.locator(`[data-lp-tile="${label(name)}"]`);
      if ((await tile.count()) !== 1 || (await tile.innerText()).trim() !== label(name)) await fail('не нашёл плитку');
      await tile.click({ timeout: 5000 });
    }
    const after = await view();
    if (!after || todo.some((name) => !after[label(name)])) await fail('нажал, но отметки не вижу. Не сохранял');
    if (Object.keys(before).some((n) => !todo.some((name) => label(name) === n) && before[n] !== after[n])) await fail('изменились чужие плитки. Не сохранял');
    const now = await others();
    const changed = [...new Set([...Object.keys(fields), ...Object.keys(now)])].filter((k) => fields[k] !== now[k]);
    if (changed.length) await fail(`вместе с плиткой изменились поля: ${changed.slice(0, 5).join(', ')}. Не сохранял`);
    await this.save(page);
    await this.openEdit(page, id, sku);
    const ids = await this.platformIds(page);
    const saved = await view();
    if (names.some((name) => !ids[name])) await fail('после сохранения не вижу номера');
    if (!saved || names.some((name) => !saved[label(name)])) await fail('после сохранения отметки не вижу');
    return 'плитка отмечена';
  }

  async write(page, id, sku, wanted) {
    const result = await this.writeIds(page, id, sku, wanted);
    // Отмечаем только то, что сейчас опубликовано и чей номер стоит в LP
    const names = Object.keys(result).filter((n) => ['linked', 'already'].includes(result[n][0]) && wanted[n] && result[n][1] === wanted[n]);
    if (!names.length) return result;
    try {
      const note = await this.markTiles(page, id, sku, names);
      for (const n of names) result[n][1] += `, ${note}`;
    } catch (e) {
      for (const n of names) result[n] = ['unclear', `${result[n][1]} в LP есть, плитку проверьте сами: ${e.message.split('\n')[0]}`];
    }
    return result;
  }

  async writeIds(page, id, sku, wanted) {
    const result = {};
    await this.openEdit(page, id, sku);
    const now = await this.platformIds(page);
    const others = () => page.evaluate(() => JSON.stringify(
      [...document.querySelectorAll('input:not([data-lp-link]), textarea')].filter((e) => e.name).map((e) => [e.name, e.value, e.checked])));
    const before = await others();
    const put = {};
    for (const [name, value] of Object.entries(wanted)) {
      if (now[name] && value && now[name] !== value) result[name] = ['conflict', `в LP стоит ${now[name]}, а нашёл ${value}. Не менял`];
      else if (now[name]) result[name] = ['already', now[name]];
      else if (value) put[name] = value;
    }
    if (!Object.keys(put).length) return result;
    for (const [name, value] of Object.entries(put)) await page.locator(`[data-lp-link="${name}"]`).fill(value);
    await sleep(500);
    const after = await this.platformIds(page);
    for (const [name, value] of Object.entries(put)) if (after[name] !== value) throw new Error('номер не вписался в поле. Не сохранял');
    if ((await others()) !== before) throw new Error('вместе с номером изменились другие поля. Не сохранял');
    await this.save(page);
    // Верим только тому, что показывает заново открытая карточка
    try {
      await this.openEdit(page, id, sku);
      const saved = await this.platformIds(page);
      for (const [name, value] of Object.entries(put))
        result[name] = saved[name] === value ? ['linked', value] : ['unclear', `${value}: после сохранения номера в LP не вижу`];
    } catch (e) {
      for (const [name, value] of Object.entries(put)) result[name] = ['unclear', `${value}: сохранил, но не смог проверить (${e.message})`];
    }
    return result;
  }

  async run(items, { only = Object.keys(platforms) } = {}) {
    const report = [];
    const ids = {};
    for (const name of only) {
      for (const { sku } of items) this.onStep(sku, [name], 'search');
      this.log(`${platforms[name].label}: ищу опубликованные вещи…`);
      const tab = await this.context.newPage(); // своя вкладка: сбой одной площадки не мешает другой
      try {
        ids[name] = await (name === 'ebay' ? this.findEbay(tab, items) : this.findGrailed(tab, items));
      } catch (e) {
        ids[name] = { found: {}, error: e.message.split('\n')[0] };
      } finally {
        await tab.close();
      }
    }
    const page = await this.context.newPage();
    try {
      for (const item of items) {
        const { sku } = item;
        const add = (name, status, note) => {
          report.push({ sku, platform: name, status, note });
          this.onResult(report.at(-1));
          this.log(`${sku} · ${platforms[name].label}: ${status} — ${note}`);
        };
        if (this.signal?.aborted) {
          for (const name of only) add(name, 'stopped', 'остановлено вами, в LP ничего не вписано');
          continue;
        }
        this.onStep(sku, only, 'write');
        const wanted = {};
        const problem = {};
        for (const name of only) {
          const { found, error, note } = ids[name];
          const hits = found[sku] ?? [];
          wanted[name] = hits.length === 1 && !error ? hits[0] : '';
          if (error) problem[name] = ['failed', error];
          else if (hits.length > 1) problem[name] = ['failed', `с этим SKU несколько объявлений: ${hits.join(', ')}. Не вписывал`];
          else if (!hits.length) problem[name] = ['not_found', `среди опубликованных не нашёл${note ? `, ${note}` : ''}`];
        }
        let result = {};
        try {
          const id = await this.uploader.openListing(page, item);
          result = await this.write(page, id, sku, wanted);
        } catch (e) {
          for (const name of only) if (!problem[name]) problem[name] = ['failed', e.message.split('\n')[0]];
        }
        for (const name of only) add(name, ...(result[name] ?? problem[name]));
      }
    } finally {
      await page.close();
    }
    return report;
  }
}
