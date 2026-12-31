import { forbidden, loginUrl, lp, platforms, settings as defaults } from './config.mjs';
import { skuPattern } from './args.mjs';
import { telegram, telegramShape } from './telegram.mjs';
import { conditionOpen, passCondition } from './condition.mjs';
import { fontShown, fontTrace, setDescriptionFont } from './font.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function onHost(url, hosts) {
  try {
    const h = new URL(url).hostname;
    return hosts.some((x) => h === x || h.endsWith(`.${x}`));
  } catch {
    return false;
  }
}

export function assertLoggedIn(page, name) {
  const u = new URL(page.url());
  if (loginUrl.test(u.hostname + u.pathname))
    throw new Error(`${name}: нужен вход или проверка «я не робот». Пройдите её в открытой вкладке сами.`);
}

// Страница проверки Cloudflare вместо сайта. Проходит её только человек, в обычном Chrome.
export const challenged = (page) => page.evaluate(() => typeof window._cf_chl_opt !== 'undefined').catch(() => false);
export const challengeError = (label) =>
  new Error(`${label} просит проверку «вы не бот». Откройте обычный Chrome, пройдите её сами и повторите.`);

// Текст страницы вместе со значениями полей и вложенными фреймами
// (описание eBay лежит во фрейме).
export async function fullText(page) {
  const parts = await Promise.all(
    page.frames().map((f) =>
      f
        .evaluate(() =>
          [
            document.body?.innerText ?? '',
            ...[...document.querySelectorAll('input:not([type=password]), textarea')].map((e) => e.value),
          ].join('\n'),
        )
        .catch(() => ''),
    ),
  );
  return parts.join('\n');
}

export async function findOne(scope, pattern, timeout) {
  const all = ['button', 'link', 'menuitem', 'checkbox', 'tab']
    .map((role) => scope.getByRole(role, { name: pattern }))
    .reduce((a, b) => a.or(b))
    .filter({ visible: true });
  const end = Date.now() + timeout;
  do {
    const n = await all.count();
    // Окно выбора LP лежит поверх карточки с такой же кнопкой Crosslist:
    // из одинаковых берём ту, которую не закрывает другой слой.
    if (n > 1) {
      const top = await all.evaluateAll((els) =>
        els.flatMap((e, i) => {
          const r = e.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return hit && e.contains(hit) ? [i] : [];
        }),
      );
      if (top.length === 1) return all.nth(top[0]);
    }
    if (n) return all;
    await sleep(200);
  } while (Date.now() < end);
  return null;
}

export async function safeClick(found, what) {
  const n = await found.count();
  if (n !== 1) throw new Error(`«${what}»: найдено элементов: ${n}, нужен ровно один. Ничего не нажато.`);
  const label = await found.evaluate((e) =>
    [e.innerText, e.getAttribute('aria-label'), e.value, e.title].filter(Boolean).join(' '),
  );
  if (forbidden.test(label)) throw new Error(`Кнопка «${label.trim()}» запрещена: скрипт только сохраняет черновики.`);
  await found.click();
}

export class Uploader {
  constructor(context, journal, { log = console.log, settings = {}, fill = null, signal = null, onStep = () => {}, onResult = () => {} } = {}) {
    this.context = context;
    this.journal = journal;
    this.log = log;
    this.fill = fill; // заполнение пустых полей с ИИ, необязательно
    this.signal = signal; // остановка человеком
    this.onStep = onStep; // (sku, площадки, шаг)
    this.onResult = onResult;
    this.s = { ...defaults, ...settings };
  }

  // Вызывается только там, где остановиться безопасно: до Crosslist и до нажатия «сохранить»
  assertNotStopped() {
    if (this.signal?.aborted) throw Object.assign(new Error('остановлено вами, не сохранено'), { stopped: true });
  }

  async openListing(page, { sku, id }) {
    const re = skuPattern(sku);
    const open = async (x) => {
      await page.goto(lp.viewUrl(x), { waitUntil: 'domcontentloaded' });
      const end = Date.now() + this.s.stepTimeout;
      do {
        assertLoggedIn(page, 'List Perfectly');
        if (re.test(await fullText(page))) return true;
        await sleep(300);
      } while (Date.now() < end);
      return false;
    };
    id ||= (await this.findInCatalog(page, sku)).id;
    if (!(await open(id))) throw new Error(`В карточке LP ${id} нет SKU ${sku}. Ничего не нажато.`);
    return id;
  }

  // Карточка по SKU: номер и адрес главного фото. Ничего не нажимает, кроме поиска.
  async findInCatalog(page, sku) {
    await page.goto(lp.catalogUrl, { waitUntil: 'domcontentloaded' });
    assertLoggedIn(page, 'List Perfectly');
    const box = page.locator(lp.search).filter({ visible: true }).first();
    await box.fill(sku, { timeout: this.s.stepTimeout }).catch(() => {
      assertLoggedIn(page, 'List Perfectly');
      throw new Error(`Не нашёл поиск в каталоге LP. Укажите карточку явно: ${sku}=ID`);
    });
    await box.press('Enter');
    return this.rowFromCatalog(page, skuPattern(sku), sku);
  }

  // Берём только ту строку каталога, где SKU совпал целиком.
  async rowFromCatalog(page, re, sku) {
    const end = Date.now() + this.s.stepTimeout;
    let prev = '';
    do {
      this.assertNotStopped();
      await sleep(700);
      const rows = await page.evaluate(() =>
        [...document.querySelectorAll('a[href*="/listings/"]')].map((a) => {
          // Поднимаемся, пока внутри ссылки только на одну вещь: это её строка
          const one = (el) =>
            new Set([...el.querySelectorAll('a[href*="/listings/view/"]')].map((x) => x.pathname)).size <= 1;
          let row = a;
          while (row.parentElement && row.parentElement !== document.body && one(row.parentElement)) row = row.parentElement;
          const img = [...row.querySelectorAll('img')].find((i) => /^https:/.test(i.currentSrc || i.src));
          return { href: a.href, text: row.innerText, photo: img ? img.currentSrc || img.src : '', title: a.innerText.trim() };
        }),
      );
      const mine = rows.filter((r) => re.test(r.text));
      const ids = new Set(mine.map((r) => r.href.match(lp.listingHref)?.[1]).filter(Boolean));
      const key = [...ids].join();
      if (key && key === prev) {
        if (ids.size > 1) throw new Error(`SKU ${sku} есть у нескольких карточек LP: ${key}. Укажите ${sku}=ID`);
        return { id: key, photo: mine.find((r) => r.photo)?.photo ?? '',
          title: mine.map((r) => r.title).sort((x, y) => y.length - x.length)[0] ?? '' };
      }
      prev = key;
    } while (Date.now() < end);
    throw Object.assign(new Error(`SKU ${sku} не найден в каталоге LP. Можно указать карточку явно: ${sku}=ID`), { notFound: true });
  }

  async crosslist(page, names) {
    const button = await findOne(page, lp.crosslist, this.s.stepTimeout);
    if (!button) throw new Error('Не нашёл кнопку Crosslist в карточке LP.');
    await safeClick(button, 'Crosslist');
    const markets = page.locator(lp.market);
    await markets.first().waitFor({ timeout: this.s.stepTimeout }).catch(() => {
      throw new Error('Окно выбора площадок LP не открылось. Проверьте расширение List Perfectly.');
    });
    const read = () =>
      markets.evaluateAll(
        (els, cls) =>
          els.map((e) => ({
            name: getComputedStyle(e).backgroundImage.match(/\/([\w-]+)\.svg/)?.[1] ?? '',
            checked: e.classList.contains(cls),
          })),
        lp.marketChecked,
      );
    const wanted = names.map((n) => platforms[n].icon).sort();
    const list = await read();
    for (const name of wanted)
      if (list.filter((m) => m.name === name).length !== 1) throw new Error(`Не нашёл иконку ${name} в окне выбора LP.`);
    for (const [i, m] of list.entries())
      if (m.checked !== wanted.includes(m.name)) await markets.nth(i).click();
    await sleep(300);
    // Последняя проверка перед Crosslist: одна вещь, только нужные площадки, без Mark Sold
    const chosen = (await read()).filter((m) => m.checked).map((m) => m.name).sort();
    if (chosen.join() !== wanted.join())
      throw new Error(`В окне LP выбраны не те площадки: ${chosen.join(', ') || 'ничего'}. Crosslist не подтверждён.`);
    if ((await page.getByRole('heading', { name: lp.oneItem }).count()) !== 1)
      throw new Error('В окне LP выбрана не одна вещь. Crosslist не подтверждён.');
    if (await page.getByLabel(/mark sold/i).isChecked({ timeout: 1000 }).catch(() => false))
      throw new Error('В окне LP включено Mark Sold. Crosslist не подтверждён.');
    this.assertNotStopped();
    const ok = await findOne(page, lp.crosslist, this.s.stepTimeout);
    if (!ok) throw new Error('Не нашёл кнопку Crosslist в окне выбора.');
    await safeClick(ok, 'Crosslist в окне выбора');
  }

  async waitForTab(before, p) {
    const end = Date.now() + this.s.tabTimeout;
    do {
      this.assertNotStopped();
      const tab = this.context.pages().find((x) => !before.has(x) && !x.isClosed() && onHost(x.url(), p.hosts));
      if (tab) return tab;
      await sleep(300);
    } while (Date.now() < end);
    throw new Error(`Вкладка ${p.label} не открылась. Проверьте расширение LP и вход на площадку.`);
  }

  // Готово = есть название, наш SKU, нужное число фото, и всё это перестало меняться.
  async waitForForm(tab, p, sku) {
    const re = skuPattern(sku);
    const end = Date.now() + this.s.fillTimeout;
    let last = '';
    let since = Date.now();
    let state = { page: false, title: '', hasSku: false, photos: 0 };
    let dialog = 0;
    let guard = 0;
    let condition = '';
    await tab.bringToFront();
    do {
      this.assertNotStopped();
      assertLoggedIn(tab, p.label);
      if (await challenged(tab)) {
        guard ||= Date.now();
        if (Date.now() - guard >= this.s.challengeMs) throw challengeError(p.label);
        await sleep(500);
        continue;
      }
      guard = 0;
      if (p.conditionDialog && (await conditionOpen(tab))) {
        dialog ||= Date.now();
        // Сначала даём LP закрыть окно самому и дописать описание: состояние указано там
        if (Date.now() - dialog >= this.s.dialogMs && re.test(await fullText(tab))) {
          condition = await passCondition(tab);
          this.log(`${p.label}: закрыл окно Item condition, состояние: ${condition}`);
        }
        last = '';
        await sleep(300);
        continue;
      }
      dialog = 0;
      const text = await fullText(tab);
      const title = await tab
        .locator(p.title).filter({ visible: true }).first()
        .inputValue({ timeout: 500 })
        .catch(() => '');
      const photos = await tab.locator(p.photos).count().catch(() => 0);
      state = { page: p.formUrl.test(new URL(tab.url()).pathname), title: title.trim(), hasSku: re.test(text), photos };
      const now = JSON.stringify([state, text.length]);
      if (now !== last) {
        last = now;
        since = Date.now();
      } else if (state.page && state.title && state.hasSku && photos >= this.s.minPhotos && Date.now() - since >= this.s.stableMs)
        return { ...state, condition };
      await sleep(500);
    } while (Date.now() < end);
    throw new Error(
      `${p.label}: форма не готова (страница: ${state.page ? 'та' : 'не та'}, название: ${state.title ? 'есть' : 'нет'}, SKU: ${state.hasSku ? 'есть' : 'нет'}, фото: ${state.photos}${dialog ? ', открыто окно Item condition' : ''}). Не сохраняю, вкладка оставлена.`,
    );
  }

  async save(tab, p, sku, title) {
    const button = await findOne(tab, p.save, this.s.stepTimeout);
    if (!button) throw new Error(`${p.label}: не нашёл кнопку сохранения черновика. Вкладка оставлена.`);
    if (!p.formUrl.test(new URL(tab.url()).pathname)) throw new Error(`${p.label}: это не страница черновика. Не сохраняю.`);
    this.assertNotStopped();
    await safeClick(button, 'сохранить черновик');
    return async () => {
      const end = Date.now() + this.s.saveTimeout;
      do {
        if (tab.isClosed()) return false;
        // Площадка вернула нас в список черновиков, и вещь в нём есть
        if (onHost(tab.url(), p.hosts) && p.savedUrl.test(new URL(tab.url()).pathname)) {
          const text = await fullText(tab);
          if (text.includes(title) || skuPattern(sku).test(text)) return true;
        }
        await sleep(300);
      } while (Date.now() < end);
      return false;
    };
  }

  // Черновик уже сохранён. Открываем его заново и смотрим, остался ли шрифт; если нет, ставим и сохраняем ещё раз.
  async checkFont(tab, p, sku, url) {
    try {
      if (!new URL(url).searchParams.get('draftId')) return ', шрифт проверьте сами: не знаю адрес черновика';
      for (let n = 1; ; n++) {
        await tab.goto(url, { waitUntil: 'domcontentloaded' });
        const form = await this.waitForForm(tab, p, sku);
        if (await fontShown(tab)) return ', шрифт сохранён';
        this.log(`${sku} · шрифт после сохранения №${n}: ${await fontTrace(tab)}`);
        if (n > 2) return ', шрифт после сохранения сбросился, поставьте его сами';
        const { row } = await setDescriptionFont(tab);
        if (!['filled', 'same'].includes(row.status)) return `, шрифт проверьте сами: ${row.why}`;
        const confirmed = await this.save(tab, p, sku, form.title);
        if (!(await confirmed())) return ', шрифт проверьте сами: повторное сохранение не подтвердилось';
      }
    } catch (e) {
      return `, шрифт проверьте сами: ${e.message.split('\n')[0]}`;
    }
  }

  // checkOnly: дойти до заполненной формы, но не нажимать сохранение.
  async run(items, { only = Object.keys(platforms), retry = false, again = false, checkOnly = false } = {}) {
    const report = [];
    for (const item of items) {
      const { sku } = item;
      const add = (name, status, note = '') => {
        report.push({ sku, platform: name, status, note });
        this.onResult(report.at(-1));
        this.log(`${sku} · ${platforms[name].label}: ${status}${note ? ` — ${note}` : ''}`);
      };
      const todo = only.filter((name) => {
        const old = this.journal.get(sku, name);
        if (!old || again || (retry && old.status !== 'saved')) return true;
        add(name, 'skipped', old.status === 'saved' ? 'уже сохранён. Если черновик удалён, повторите с --again' : `прошлый запуск: ${old.status}. Проверьте черновики на площадке, затем --retry`);
        return false;
      });
      if (!todo.length) continue;
      if (this.signal?.aborted) {
        for (const name of todo) add(name, 'stopped', 'не начинал');
        continue;
      }
      this.onStep(sku, todo, 'open');

      const page = await this.context.newPage();
      const before = new Set(this.context.pages());
      let started = false;
      try {
        await this.openListing(page, item);
        this.assertNotStopped();
        for (const name of todo) this.journal.set(sku, name, 'started');
        started = true;
        await this.crosslist(page, todo);
      } catch (e) {
        for (const name of todo) add(name, e.stopped ? 'stopped' : 'failed', e.message);
        // До Crosslist на площадках ничего не создано: вкладку LP можно закрыть, кроме случая входа.
        if (!started && !loginUrl.test(page.url())) await page.close();
        continue;
      }

      for (const name of todo) {
        const p = platforms[name];
        this.onStep(sku, [name], 'form');
        try {
          const tab = await this.waitForTab(before, p);
          let form = await this.waitForForm(tab, p, sku);
          let ai = '';
          if (this.fill) {
            this.onStep(sku, [name], 'fill');
            ai = `, ${await this.fill(tab, name)}`;
            form = await this.waitForForm(tab, p, sku); // форма цела и после заполнения
            if (form.condition) {
              // Окно закрывало форму во время заполнения: проходим поля ещё раз
              ai = `, ${await this.fill(tab, name)}`;
              form = await this.waitForForm(tab, p, sku);
            }
          }
          const empty = p.empty && (await findOne(tab, p.empty.pattern, 0));
          const info = `«${form.title}», фото: ${form.photos}${empty ? `, ${p.empty.note}` : ''}${ai}`;
          if (checkOnly) {
            this.journal.set(sku, name, 'started', 'проверка без сохранения');
            add(name, 'checked', `${info}. Не сохранено, вкладка открыта`);
            continue;
          }
          const url = tab.url();
          this.onStep(sku, [name], 'save');
          // LP мог переписать описание, пока ИИ смотрел вещь
          if (this.fill && p.checkFont && !(await fontShown(tab))) await setDescriptionFont(tab);
          const confirmed = await this.save(tab, p, sku, form.title);
          this.journal.set(sku, name, 'unclear', info);
          if (await confirmed()) {
            this.journal.set(sku, name, 'saved', info);
            add(name, 'saved', info + (this.fill && p.checkFont ? await this.checkFont(tab, p, sku, url) : ''));
            await tab.close();
          } else add(name, 'unclear', 'сохранение нажато, но подтверждения не вижу. Проверьте черновики вручную');
        } catch (e) {
          add(name, e.stopped ? 'stopped' : 'failed', e.message);
        }
      }
    }
    return report;
  }
}

// Описание кнопок и полей без введённых значений — для настройки config.mjs.
export async function inspect(context) {
  const hosts = [lp, ...Object.values(platforms)].flatMap((x) => x.hosts);
  const out = [];
  for (const page of context.pages().filter((p) => onHost(p.url(), hosts)))
    for (const frame of page.frames()) {
      const elements = await frame
        .evaluate(() =>
          [
            ...document.querySelectorAll(
              'button, a, label, input, textarea, select, iframe, dialog, h1, h2, h3, li, [role], [contenteditable=true], [class*=autocomplete i] *, [class*=suggestion i], [class*=option i]',
            ),
          ]
            .filter((e) => e.type === 'file' || (e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'))
            .slice(0, 1500)
            .map((e) => {
              const file = (src) => (src.startsWith('data:') ? 'data:' : src.split('?')[0].slice(-100));
              const r = e.getBoundingClientRect();
              const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
              const o = { tag: e.tagName.toLowerCase(), at: [r.x, r.y, r.width, r.height].map(Math.round) };
              if (hit && e.contains(hit)) o.top = true;
              for (const a of ['role', 'type', 'id', 'name', 'placeholder', 'title', 'class', 'data-testid',
                'aria-label', 'aria-pressed', 'aria-checked', 'aria-selected', 'aria-disabled'])
                if (e.getAttribute(a)) o[a] = e.getAttribute(a).slice(0, 160);
              if (e.disabled) o.disabled = true;
              if (e.type === 'file') Object.assign(o, { accept: e.accept, multiple: e.multiple });
              if (/^(checkbox|radio)$/.test(e.type)) o.checked = e.checked;
              // Только факт заполнения, без самого значения
              else if (/^(INPUT|TEXTAREA)$/.test(e.tagName)) o.filled = Boolean(e.value);
              if (e.labels?.length) o.label = e.labels[0].innerText.trim().slice(0, 80);
              if (/^(BUTTON|A|LABEL|H1|H2|H3|LI)$/.test(e.tagName) || /button|checkbox|menuitem|option|treeitem|radio|tab$|status|alert/.test(o.role ?? '') ||
                /autocomplete|suggestion|option/i.test(`${o.class ?? ''} ${e.parentElement?.className ?? ''}`))
                o.text = e.innerText.trim().slice(0, 80);
              if (/address/i.test(o.class ?? '')) delete o.text; // адрес продавца не собираем
              if (e.tagName === 'A') o.path = e.pathname;
              // Иконка без подписи: чем её можно опознать и выбрана ли она
              if (!o.text && /^(BUTTON|A)$/.test(e.tagName)) {
                const css = getComputedStyle(e);
                o.look = [css.opacity, css.filter, css.backgroundColor, css.borderColor, css.boxShadow].join(' | ').slice(0, 200);
                if (css.backgroundImage !== 'none') o.bg = file(css.backgroundImage);
                o.inner = [...e.querySelectorAll('*')].slice(0, 6).map((c) =>
                  [c.tagName.toLowerCase(), c.getAttribute('class'), c.getAttribute('alt'), c.getAttribute('title'),
                    c.getAttribute('src') && file(c.getAttribute('src')), c.getAttribute('href')]
                    .filter(Boolean).join(' ').slice(0, 200));
              }
              return o;
            }),
        )
        .catch(() => []);
      const images = await frame
        .evaluate(() => {
          const n = {};
          for (const i of document.images) {
            let h = 'other';
            try { h = new URL(i.src).host || new URL(i.src).protocol; } catch {}
            n[h] = (n[h] ?? 0) + 1;
          }
          return n;
        })
        .catch(() => ({}));
      let where = 'about:';
      try { const u = new URL(frame.url()); where = u.origin + u.pathname; } catch {}
      out.push({ where, main: frame === page.mainFrame(), images, elements });
    }
  for (const page of context.pages().filter((p) => onHost(p.url(), telegram.hosts))) out.push(await telegramShape(page));
  return out;
}
