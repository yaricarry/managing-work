// Ядро приложения без окна: рабочий Chrome, фото по артикулам, загрузка и привязка.
import { appendFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { runClaude, suggest } from '../src/ai.mjs';
import { Cards } from '../src/cards.mjs';
import { closePlainChrome, launchChrome, openPlainChrome, profilePid, waitClosed } from '../src/chrome.mjs';
import { lp, platforms } from '../src/config.mjs';
import { fillForm } from '../src/fill.mjs';
import { Journal } from '../src/journal.mjs';
import { Linker } from '../src/link.mjs';
import { formShape } from '../src/lpform.mjs';
import { adoptOldJournal, chromeProfile, home, journalFile } from '../src/paths.mjs';
import { inspect, Uploader } from '../src/uploader.mjs';

export const maxItems = 20;
const skuFormat = /^(?=.*\d)[A-Z0-9][A-Z0-9_-]{1,19}$/;

// Всё, что пришло из окна, проверяем заново: дальше проходят только артикулы и три команды.
export function checkSku(sku) {
  if (typeof sku !== 'string' || !skuFormat.test(sku)) throw new Error('Это не похоже на артикул.');
  return sku;
}
export function checkRequest({ mode, skus } = {}) {
  if (!['card', 'upload', 'link'].includes(mode)) throw new Error('Неизвестная команда.');
  if (!Array.isArray(skus) || !skus.length) throw new Error('Добавьте хотя бы один артикул.');
  if (skus.length > maxItems) throw new Error(`За один раз можно не больше ${maxItems} вещей.`);
  return { mode, skus: [...new Set(skus.map(checkSku))] };
}

// Программы, запущенные не из терминала, не знают, где лежит Claude Code
export function claudePath() {
  const dirs = [join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  return dirs.map((d) => join(d, 'claude')).find((p) => existsSync(p)) ?? 'claude';
}

// Хранилище не всегда правильно подписывает тип файла, поэтому смотрим на его начало
function imageType(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return '';
}

const clean = (note) => note.split('\n')[0].replace(/\s*(Можно указать|Укажите) (карточку явно|[\w-]+=ID).*$/, '');

export class Engine {
  constructor({ emit = () => {}, launch = () => launchChrome(chromeProfile), plain = (urls) => openPlainChrome(chromeProfile, urls), thumb = (b, type) => `data:${type};base64,${b.toString('base64')}`,
    ask = (q, signal) => suggest(q, { signal, bin: claudePath() }),
    look = (prompt, dir, o) => runClaude(prompt, dir, { ...o, bin: claudePath() }), settings = {} } = {}) {
    Object.assign(this, { emit, launch, plain, thumb, ask, askPhotos: look, settings });
    this.picked = new Map(); // sku → фото и замеры, которые уже нашли в Telegram
    this.context = null;
    this.chrome = 'off'; // off | wait | on (им управляет приложение) | free (обычный, для человека)
    this.running = null;
    this.found = new Map(); // sku → { status, id, title, photo, note }
    this.queue = [];
    this.report = [];
    adoptOldJournal();
    this.watch = setInterval(() => this.look(), 2000);
    this.watch.unref();
    this.look();
  }

  log(text) {
    const file = join(home, 'log.txt');
    const big = existsSync(file) && statSync(file).size > 2_000_000;
    (big ? writeFileSync : appendFileSync)(file, `${new Date().toISOString()} ${text}\n`, { mode: 0o600 });
  }

  saveReport(prefix, data) {
    const dir = join(home, 'reports');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, `${prefix}-${Date.now()}.json`);
    writeFileSync(file, JSON.stringify(data, null, 1), { mode: 0o600 });
    return file;
  }

  state() {
    return { chrome: this.chrome, running: Boolean(this.running) };
  }

  // Обычный Chrome живёт сам по себе: замечаем, что его открыли или закрыли
  look() {
    if (this.context || this.chrome === 'wait') return;
    const now = profilePid(chromeProfile) ? 'free' : 'off';
    if (now !== this.chrome) this.setChrome(now);
  }

  setChrome(chrome) {
    this.chrome = chrome;
    this.emit('chrome', chrome);
  }

  async openChrome() {
    if (this.chrome === 'wait') return;
    if (this.context) return;
    this.setChrome('wait');
    try {
      await closePlainChrome(chromeProfile);
      const context = await this.launch();
      this.context = context;
      context.on('close', () => {
        this.context = null;
        this.running?.abort();
        if (this.chrome === 'on') this.setChrome('off');
      });
      this.setChrome('on');
      for (const [sku, f] of this.found) if (f.status !== 'ok') this.find(sku);
      this.findNext(); // то, что ввели, пока Chrome был закрыт или обычный
    } catch (e) {
      this.context = null;
      this.setChrome('off');
      this.look();
      this.log(`Chrome: ${e.message}`);
      throw new Error(/^[А-Я]/.test(e.message) ? clean(e.message) : 'Рабочий Chrome не открылся. Закройте его, если он уже открыт, и попробуйте ещё раз.');
    }
  }

  // Отпускаем Chrome: закрываем управляемый и открываем тот же профиль обычным.
  // Пока сайтами пользуется человек, приложение к ним не подключено.
  async freeChrome(check) {
    if (this.running) throw new Error('Дождитесь конца работы или остановите её.');
    if (this.chrome === 'wait' || this.chrome === 'free') return;
    this.setChrome('wait');
    try {
      await this.context?.close();
      this.context = null;
      if (!(await waitClosed(chromeProfile))) throw new Error('Chrome не закрылся. Закройте его через Cmd+Q и повторите.');
      await this.plain(check === true
        ? ['https://www.ebay.com/sh/lst/drafts', 'https://www.grailed.com/sell/drafts'] : ['https://my.listperfectly.com']);
      this.setChrome('free');
    } catch (e) {
      this.log(`Обычный Chrome: ${e.message}`);
      this.setChrome('off');
      this.look();
      throw e;
    }
  }

  // Есть вещи, чьи формы могли остаться открытыми в управляемом Chrome
  unfinished() {
    return this.chrome === 'on' && (this.openCards() > 0 || this.report.some((r) => r.mode === 'upload' && ['failed', 'stopped', 'unclear'].includes(r.status)));
  }

  // Карточки LP, которые заполнены, но ещё не сохранены человеком
  openCards() {
    return this.context?.pages().filter((p) => /\/listings\/edit\//.test(p.url())).length ?? 0;
  }

  // Человек посмотрел фото и замеры и отметил, какие вещи заполнять
  approve(skus) {
    if (!this.review) throw new Error('Сейчас подтверждать нечего.');
    if (!Array.isArray(skus) || !skus.every((s) => this.review.skus.includes(s))) throw new Error('Этих вещей нет в проверке.');
    this.review.done(skus);
  }

  async cards(skus, { hooks, signal, journal }) {
    const result = (sku, status, note = '', extra = {}) => {
      const row = { mode: 'card', sku, platform: 'lp', status, note: clean(note), ...extra };
      this.report = [...this.report.filter((x) => x.sku !== sku), row];
      this.log(`${sku} LP: ${status} ${note}`);
      this.emit('result', row);
    };
    const failed = (sku, e) => result(sku, signal.aborted ? 'stopped' : 'failed', signal.aborted ? '' : e.message);
    const linker = new Linker(this.context, journal, hooks);
    const worker = new Cards(this.context, {
      ask: (prompt, dir, o) => this.askPhotos(prompt, dir, { ...o, signal }), signal, log: hooks.log, memory: join(home, 'telegram.json'),
      groupWait: this.settings.groupWait, onStep: (sku, step) => this.emit('step', { sku, platform: 'lp', step }),
      openEdit: (page, id, sku) => linker.openEdit(page, id, sku) });
    const known = skus.filter((sku) => this.found.get(sku)?.id);
    for (const sku of skus) if (!known.includes(sku)) result(sku, 'failed', this.found.get(sku)?.note ?? 'Нет в каталоге LP');
    const fresh = known.filter((sku) => !this.picked.has(sku));
    try {
      if (fresh.length) {
        for (const sku of fresh) this.emit('step', { sku, platform: 'lp', step: 'read' });
        for (const x of await worker.prepare(fresh.map((sku) => ({ sku, title: this.found.get(sku).title })))) {
          if (x.error) result(x.sku, 'failed', x.error);
          else this.picked.set(x.sku, x);
        }
      }
    } catch (e) {
      if (!signal.aborted) throw e;
    }
    const ready = known.filter((sku) => this.picked.has(sku));
    if (signal.aborted) return ready.concat(fresh).forEach((sku) => failed(sku));
    if (!ready.length) return;

    const chosen = await new Promise((done) => {
      this.review = { skus: ready, done };
      signal.addEventListener('abort', () => done([]), { once: true });
      this.emit('review', ready.map((sku) => {
        const { title, line, seen, left, doubts, photos } = this.picked.get(sku);
        return { sku, title, line: line?.line ?? '', seen, left, doubts, photos: photos.map((p) => p.thumb) };
      }));
    });
    this.review = null;
    this.emit('review', null);
    for (const sku of ready) if (!chosen.includes(sku)) {
      this.picked.delete(sku);
      result(sku, signal.aborted ? 'stopped' : 'rejected');
    }
    for (const sku of chosen) {
      if (signal.aborted) { failed(sku); continue; }
      try {
        const { rows } = await worker.fill(this.picked.get(sku), this.found.get(sku).id);
        this.picked.delete(sku);
        result(sku, 'filled', '', {
          need: rows.filter((r) => /сами/.test(r.status)).map((r) => r.field),
          check: rows.filter((r) => /ПРОВЕРЬТЕ|не трогал/.test(r.status)).map((r) => r.field) });
      } catch (e) {
        this.log(`${sku}: ${e.stack}`);
        failed(sku, e);
      }
    }
  }

  // Фото вещи по артикулу. Запросы идут по одному, в одной вкладке.
  find(sku) {
    checkSku(sku);
    const old = this.found.get(sku);
    if (old?.status === 'ok' && (old.photo || this.running)) return this.emit('item', { sku, ...old });
    if (this.queue.includes(sku) || this.finding === sku) return;
    if (this.queue.length >= maxItems) return;
    this.setItem(sku, { status: 'wait' });
    this.queue.push(sku);
    if (!this.running) this.findNext();
  }

  findNext() {
    if (this.queue.length && this.context) this.finder ??= this.drain().finally(() => {
      this.finder = null;
      if (!this.running) this.findNext(); // артикул могли ввести, пока закрывалась вкладка поиска
    });
  }

  setItem(sku, item) {
    if (this.found.size > 200) this.found.clear();
    this.found.set(sku, item);
    this.emit('item', { sku, ...item });
  }

  async drain() {
    let page;
    try {
      page = await this.context.newPage();
      const search = new Uploader(this.context, null, { settings: this.settings, log: () => {} });
      while (this.queue.length && !this.running?.signal.aborted) {
        const sku = this.queue.shift();
        this.finding = sku;
        try {
          const { id, title, photo } = await search.findInCatalog(page, sku);
          this.setItem(sku, { status: 'ok', id, title: title.slice(0, 120), photo: await this.anyPhoto(page, id, photo) });
        } catch (e) {
          this.setItem(sku, { status: e.notFound ? 'missing' : 'error', note: e.notFound ? 'Нет в каталоге LP' : clean(e.message) });
        }
        this.finding = null;
      }
    } catch (e) {
      this.log(`Фото: ${e.message}`);
    } finally {
      this.finding = null;
      await page?.close().catch(() => {});
    }
  }

  // Фото из строки каталога, а если не вышло, самое крупное из карточки. Без фото вещь всё равно можно загрузить.
  async anyPhoto(page, id, url) {
    const attempt = (u) => this.photo(u).catch((e) => {
      this.log(`Фото карточки ${id}: ${e.message.split('\n')[0]}`);
      return '';
    });
    const first = await attempt(url);
    if (first) return first;
    try {
      await page.goto(lp.viewUrl(id), { waitUntil: 'domcontentloaded' });
      for (let i = 0; i < 10; i++) {
        const big = await page.evaluate(() => [...document.images].map((e) => ({ src: e.currentSrc || e.src, size: e.clientWidth * e.clientHeight }))
          .filter((e) => /^https:/.test(e.src) && e.size > 10_000).sort((a, b) => b.size - a.size)[0]?.src);
        if (big) return await attempt(big);
        await new Promise((r) => setTimeout(r, 500));
      }
      this.log(`Фото карточки ${id}: в карточке не нашёл`);
    } catch (e) {
      this.log(`Фото карточки ${id}: ${e.message.split('\n')[0]}`);
    }
    return '';
  }

  async photo(url) {
    if (!url || new URL(url).protocol !== 'https:') throw new Error('в каталоге нет адреса фото');
    const res = await this.context.request.get(url, { timeout: 15_000, maxRedirects: 3 });
    if (!res.ok()) throw new Error(`ответ ${res.status()}`);
    const body = await res.body();
    const type = imageType(body);
    if (!type) throw new Error(`не картинка: ${res.headers()['content-type']}, ${body.length} байт`);
    if (body.length > 30_000_000) throw new Error('слишком большой файл');
    return this.thumb(body, type);
  }

  start(request) {
    const { mode, skus } = checkRequest(request);
    this.report = [];
    return this.run(mode, skus, {});
  }

  // Загрузить заново можно только то, что стоит в последнем отчёте
  canRepeat({ sku, platform } = {}) {
    checkSku(sku);
    if (!Object.hasOwn(platforms, platform)) throw new Error('Неизвестная площадка.');
    const row = this.report.find((r) => r.mode === 'upload' && r.sku === sku && r.platform === platform);
    if (!row || row.status === 'saved') throw new Error('Эту вещь повторять не нужно.');
    return platforms[platform].label;
  }

  repeat({ sku, platform }) {
    this.canRepeat({ sku, platform });
    return this.run('upload', [sku], { only: [platform], again: true });
  }

  stop() {
    this.running?.abort();
  }

  async run(mode, skus, options) {
    if (this.running) throw new Error('Работа уже идёт.');
    const control = new AbortController();
    this.running = control;
    this.emit('running', true);
    this.log(`${mode}: ${skus.join(' ')}`);
    let opened = Boolean(this.context);
    try {
      if (!opened) await this.openChrome();
      opened = true;
      // Сначала фото вещей этой партии: найденная карточка нужна и для самой работы
      this.queue = this.queue.filter((sku) => skus.includes(sku));
      if (mode === 'card') for (const sku of skus) if (this.found.get(sku)?.status !== 'ok') this.find(sku);
      this.findNext();
      await this.finder;
      const journal = new Journal(journalFile);
      const needs = {}; // что вписать самому, по площадкам
      let current = '';
      const hooks = {
        settings: this.settings,
        signal: control.signal,
        log: (t) => this.log(t),
        onStep: (sku, names, step) => {
          current = sku;
          for (const platform of names) this.emit('step', { sku, platform, step });
        },
        onResult: (r) => {
          const row = { mode, sku: r.sku, platform: r.platform, status: r.status, note: clean(r.note), ...needs[`${r.sku}/${r.platform}`] };
          if (r.status === 'skipped') row.before = journal.get(r.sku, r.platform)?.status;
          if (r.status === 'saved') row.note = /шрифт.*сами/.test(r.note) && !row.check?.some((f) => /шрифт/i.test(f)) ? 'Проверьте шрифт описания' : '';
          this.report = [...this.report.filter((x) => x.sku !== row.sku || x.platform !== row.platform), row];
          this.emit('result', row);
        },
      };
      const items = skus.map((sku) => ({ sku, id: this.found.get(sku)?.id ?? null }));
      if (mode === 'card') await this.cards(skus, { hooks, signal: control.signal, journal });
      else if (mode === 'link') {
        const linker = new Linker(this.context, journal, hooks);
        await linker.run(items);
        if (linker.debug) this.log(`Отчёт: ${this.saveReport('debug', linker.debug)}`);
      } else {
        const fill = async (tab, name) => {
          const { rows, error, debug } = await fillForm(tab, name, {
            label: platforms[name].label, log: hooks.log, ask: (q) => this.ask(q, control.signal) });
          for (const r of rows) hooks.log(`  ${platforms[name].label} · ${r.field}: ${r.status} ${r.value} (${r.why})`);
          if (debug) this.log(`Отчёт: ${this.saveReport('debug', debug)}`);
          const own = (r) => r.required || /^vintage$|country|shoe size/i.test(r.field);
          needs[`${current}/${name}`] = {
            need: rows.filter((r) => !r.value && r.status !== 'check' && own(r)).map((r) => r.field),
            check: rows.filter((r) => r.status === 'check').map((r) => r.field),
            ai: error && !control.signal.aborted ? clean(error) : '',
          };
          return `заполнено полей: ${rows.filter((r) => r.status === 'filled').length}${error ? `, остановился: ${error}` : ''}`;
        };
        await new Uploader(this.context, journal, { ...hooks, fill }).run(items, options);
      }
    } catch (e) {
      this.log(`Сбой: ${e.stack}`);
      throw new Error(this.context || !opened ? clean(e.message) : 'Рабочий Chrome закрылся во время работы. Проверьте черновики на площадках.');
    } finally {
      this.running = null;
      this.review = null;
      this.emit('running', false);
      this.findNext();
    }
  }

  async editForm(id) {
    const page = await this.context.newPage();
    try {
      await page.goto(lp.editUrl(id), { waitUntil: 'domcontentloaded' });
      let last = -1;
      for (let i = 0; i < 40; i++) { // ждём, пока форма перестанет достраиваться
        const n = await page.locator('input, textarea, select').count().catch(() => 0);
        if (n > 5 && n === last) return page;
        last = n;
        await new Promise((r) => setTimeout(r, 700));
      }
      throw new Error('Форма вещи в LP не загрузилась. Проверьте вход в LP и повторите.');
    } catch (e) {
      await page.close().catch(() => {});
      throw e;
    }
  }

  async snapshot() {
    if (!this.context) throw new Error('Сначала откройте рабочий Chrome.');
    // Форму вещи открываем сами: только посмотреть, ничего не меняя
    const open = this.context.pages().map((p) => p.url());
    let form;
    if (!this.running && !open.some((u) => /\/listings\/edit\//.test(u))) {
      const item = [...this.found.values()].filter((f) => f.status === 'ok' && f.id).at(-1);
      if (item) form = await this.editForm(item.id);
      else if (open.some((u) => u.startsWith('https://web.telegram.org'))) throw new Error('Введите в окне артикул вещи, дождитесь её фото и повторите снимок.');
    }
    let pages;
    try {
      pages = await inspect(this.context);
      if (form) pages.push(await formShape(form));
    } finally {
      await form?.close().catch(() => {});
    }
    if (!pages.length) throw new Error('Нет открытых вкладок LP, eBay, Grailed или Telegram.');
    return this.saveReport('inspect', pages);
  }

  async close() {
    clearInterval(this.watch);
    this.stop();
    await this.context?.close().catch(() => {});
  }
}
