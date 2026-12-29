import { forbidden, loginUrl, lp, platforms, settings as defaults } from './config.mjs';
import { skuPattern } from './args.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function onHost(url, hosts) {
  try {
    const h = new URL(url).hostname;
    return hosts.some((x) => h === x || h.endsWith(`.${x}`));
  } catch {
    return false;
  }
}

function assertLoggedIn(page, name) {
  const u = new URL(page.url());
  if (loginUrl.test(u.hostname + u.pathname))
    throw new Error(`${name}: нужен вход или проверка «я не робот». Пройдите её в открытой вкладке сами.`);
}

// Текст страницы вместе со значениями полей и вложенными фреймами
// (описание eBay лежит во фрейме).
async function fullText(page) {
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

async function findOne(scope, pattern, timeout) {
  const all = ['button', 'link', 'menuitem', 'checkbox', 'tab']
    .map((role) => scope.getByRole(role, { name: pattern }))
    .reduce((a, b) => a.or(b))
    .filter({ visible: true });
  const end = Date.now() + timeout;
  do {
    if (await all.count()) return all;
    await sleep(200);
  } while (Date.now() < end);
  return null;
}

async function safeClick(found, what) {
  const n = await found.count();
  if (n !== 1) throw new Error(`«${what}»: найдено элементов: ${n}, нужен ровно один. Ничего не нажато.`);
  const label = await found.evaluate((e) =>
    [e.innerText, e.getAttribute('aria-label'), e.value, e.title].filter(Boolean).join(' '),
  );
  if (forbidden.test(label)) throw new Error(`Кнопка «${label.trim()}» запрещена: скрипт только сохраняет черновики.`);
  await found.click();
}

export class Uploader {
  constructor(context, journal, { log = console.log, settings = {} } = {}) {
    this.context = context;
    this.journal = journal;
    this.log = log;
    this.s = { ...defaults, ...settings };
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
    if (!id) {
      await page.goto(lp.catalogUrl, { waitUntil: 'domcontentloaded' });
      assertLoggedIn(page, 'List Perfectly');
      const box = page.locator(lp.search).filter({ visible: true }).first();
      await box.fill(sku, { timeout: this.s.stepTimeout }).catch(() => {
        throw new Error(`Не нашёл поиск в каталоге LP. Укажите карточку явно: ${sku}=ID`);
      });
      await box.press('Enter');
      id = await this.idFromCatalog(page, re, sku);
    }
    if (!(await open(id))) throw new Error(`В карточке LP ${id} нет SKU ${sku}. Ничего не нажато.`);
  }

  // Берём только ту строку каталога, где SKU совпал целиком.
  async idFromCatalog(page, re, sku) {
    const end = Date.now() + this.s.stepTimeout;
    let prev = '';
    do {
      await sleep(700);
      const rows = await page.evaluate(() =>
        [...document.querySelectorAll('a[href*="/listings/"]')].map((a) => {
          const row = a.closest('tr, li, article, [role=row], [class*=card i], [class*=row i]') ?? a;
          return { href: a.href, text: row.innerText };
        }),
      );
      const ids = new Set(
        rows.filter((r) => re.test(r.text)).map((r) => r.href.match(lp.listingHref)?.[1]).filter(Boolean),
      );
      const key = [...ids].join();
      if (key && key === prev) {
        if (ids.size > 1) throw new Error(`SKU ${sku} есть у нескольких карточек LP: ${key}. Укажите ${sku}=ID`);
        return key;
      }
      prev = key;
    } while (Date.now() < end);
    throw new Error(`SKU ${sku} не найден в каталоге LP. Можно указать карточку явно: ${sku}=ID`);
  }

  async crosslist(page, names) {
    const button = await findOne(page, lp.crosslist, this.s.stepTimeout);
    if (!button) throw new Error('Не нашёл кнопку Crosslist в карточке LP.');
    await safeClick(button, 'Crosslist');
    const dialog = page.getByRole('dialog').filter({ visible: true });
    const scope = await dialog
      .first()
      .waitFor({ timeout: this.s.optionalTimeout })
      .then(() => dialog.last(), () => page);
    let checkboxes = false;
    for (const [name, p] of Object.entries(platforms)) {
      const wanted = names.includes(name);
      const opt = await findOne(scope, p.option, wanted ? this.s.optionalTimeout : 0);
      if (!opt) continue; // LP может открывать вкладки сразу, без выбора
      const isBox = await opt.first().evaluate((e) => e.type === 'checkbox' || e.getAttribute('role') === 'checkbox');
      if (isBox) {
        checkboxes = true;
        await opt.setChecked(wanted);
      } else if (wanted) await safeClick(opt, p.label);
    }
    if (checkboxes) {
      const ok = await findOne(scope, lp.confirm, this.s.optionalTimeout);
      if (!ok) throw new Error('Площадки выбраны, но кнопка подтверждения Crosslist не найдена.');
      await safeClick(ok, 'подтверждение Crosslist');
    }
  }

  async waitForTab(before, p) {
    const end = Date.now() + this.s.tabTimeout;
    do {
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
    let state = { title: '', hasSku: false, photos: 0 };
    await tab.bringToFront();
    do {
      assertLoggedIn(tab, p.label);
      const text = await fullText(tab);
      const title = await tab
        .locator(p.title).filter({ visible: true }).first()
        .inputValue({ timeout: 500 })
        .catch(() => '');
      const photos = await tab.locator(p.photos).count().catch(() => 0);
      state = { title: title.trim(), hasSku: re.test(text), photos };
      const now = JSON.stringify([state, text.length]);
      if (now !== last) {
        last = now;
        since = Date.now();
      } else if (state.title && state.hasSku && photos >= this.s.minPhotos && Date.now() - since >= this.s.stableMs)
        return state;
      await sleep(500);
    } while (Date.now() < end);
    throw new Error(
      `${p.label}: форма не готова (название: ${state.title ? 'есть' : 'нет'}, SKU: ${state.hasSku ? 'есть' : 'нет'}, фото: ${state.photos}). Не сохраняю, вкладка оставлена.`,
    );
  }

  async save(tab, p) {
    const button = await findOne(tab, p.save, this.s.stepTimeout);
    if (!button) throw new Error(`${p.label}: не нашёл кнопку сохранения черновика. Вкладка оставлена.`);
    const hadText = p.savedText.test(await fullText(tab));
    await safeClick(button, 'сохранить черновик');
    return async () => {
      const end = Date.now() + this.s.saveTimeout;
      do {
        if (tab.isClosed()) return false;
        if (onHost(tab.url(), p.hosts) && p.savedUrl.test(new URL(tab.url()).pathname)) return true;
        if (!hadText && p.savedText.test(await fullText(tab))) return true;
        await sleep(300);
      } while (Date.now() < end);
      return false;
    };
  }

  // checkOnly: дойти до заполненной формы, но не нажимать сохранение.
  async run(items, { only = Object.keys(platforms), retry = false, checkOnly = false } = {}) {
    const report = [];
    for (const item of items) {
      const { sku } = item;
      const add = (name, status, note = '') => {
        report.push({ sku, platform: name, status, note });
        this.log(`${sku} · ${platforms[name].label}: ${status}${note ? ` — ${note}` : ''}`);
      };
      const todo = only.filter((name) => {
        const old = this.journal.get(sku, name);
        if (!old || (retry && old.status !== 'saved')) return true;
        add(name, 'skipped', old.status === 'saved' ? 'уже сохранён' : `прошлый запуск: ${old.status}. Проверьте черновики на площадке, затем --retry`);
        return false;
      });
      if (!todo.length) continue;

      const page = await this.context.newPage();
      const before = new Set(this.context.pages());
      let started = false;
      try {
        await this.openListing(page, item);
        for (const name of todo) this.journal.set(sku, name, 'started');
        started = true;
        await this.crosslist(page, todo);
      } catch (e) {
        for (const name of todo) add(name, 'failed', e.message);
        // До Crosslist на площадках ничего не создано: вкладку LP можно закрыть, кроме случая входа.
        if (!started && !loginUrl.test(page.url())) await page.close();
        continue;
      }

      for (const name of todo) {
        const p = platforms[name];
        try {
          const tab = await this.waitForTab(before, p);
          const form = await this.waitForForm(tab, p, sku);
          const info = `«${form.title}», фото: ${form.photos}`;
          if (checkOnly) {
            this.journal.set(sku, name, 'started', 'проверка без сохранения');
            add(name, 'checked', `${info}. Не сохранено, вкладка открыта`);
            continue;
          }
          const confirmed = await this.save(tab, p);
          this.journal.set(sku, name, 'unclear', info);
          if (await confirmed()) {
            this.journal.set(sku, name, 'saved', info);
            add(name, 'saved', info);
            await tab.close();
          } else add(name, 'unclear', 'сохранение нажато, но подтверждения не вижу. Проверьте черновики вручную');
        } catch (e) {
          add(name, 'failed', e.message);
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
          [...document.querySelectorAll('button, a, input, textarea, select, iframe, dialog, [role], [contenteditable=true]')]
            .filter((e) => e.getClientRects().length)
            .slice(0, 1500)
            .map((e) => {
              const o = { tag: e.tagName.toLowerCase() };
              for (const a of ['role', 'type', 'id', 'name', 'placeholder', 'aria-label', 'data-testid'])
                if (e.getAttribute(a)) o[a] = e.getAttribute(a).slice(0, 120);
              if (/^(BUTTON|A)$/.test(e.tagName) || /button|checkbox|menuitem|tab$/.test(o.role ?? ''))
                o.text = e.innerText.trim().slice(0, 80);
              if (e.tagName === 'A') o.path = e.pathname;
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
  return out;
}
