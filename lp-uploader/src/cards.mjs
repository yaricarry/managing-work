// Telegram → карточки LP для партии вещей. Два шага: найти фото и замеры, показать человеку, затем заполнить.
// Карточки остаются открытыми и несохранёнными: Save & Close нажимает человек.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describe, fillCard, photoFiles, planCard, preparePhotos, readCard } from './card.mjs';
import { groupPhotos } from './group.mjs';
import { assertGroup, downloadPhotos, pickItem, readBatches } from './tgphotos.mjs';
import { telegram } from './telegram.mjs';

const isTelegram = (p) => URL.canParse(p.url()) && telegram.hosts.includes(new URL(p.url()).hostname);

export class Cards {
  // ask(prompt, папка, { schema }) — ИИ; openEdit(page, id, sku) — открыть форму LP
  constructor(context, { ask, openEdit, memory, log = () => {}, signal = null, onStep = () => {}, groupWait = 15_000 } = {}) {
    Object.assign(this, { context, ask, openEdit, memory, log, signal, onStep, groupWait });
  }

  goOn() {
    if (this.signal?.aborted) throw Object.assign(new Error('остановлено вами'), { stopped: true });
  }

  // Вкладка с группой. Адрес группы запоминаем на этом компьютере, чтобы в следующий раз открыть её сами.
  async telegram() {
    let page = this.context.pages().find(isTelegram);
    if (!page) {
      page = await this.context.newPage();
      const url = existsSync(this.memory) ? JSON.parse(readFileSync(this.memory, 'utf8')).url : '';
      await page.goto(/^https:\/\/web\.telegram\.org\/k\/#-?\d+$/.test(url) ? url : 'https://web.telegram.org/k/', { waitUntil: 'domcontentloaded' });
    }
    await page.bringToFront();
    const end = Date.now() + this.groupWait;
    for (;;) {
      this.goOn();
      const error = await assertGroup(page).then(() => null, (e) => e);
      if (!error) break;
      if (Date.now() > end) throw new Error(`Откройте в рабочем Chrome группу «${telegram.group}» в Telegram и нажмите ещё раз.`);
      await new Promise((r) => setTimeout(r, 500));
    }
    writeFileSync(this.memory, JSON.stringify({ url: page.url() }), { mode: 0o600 });
    return page;
  }

  // items: { sku, title }. Для каждой вещи: фото, строка замеров, сомнения либо ошибка.
  async prepare(items) {
    const page = await this.telegram();
    const { batches, untraced } = await readBatches(page, items, { log: this.log, goOn: () => this.goOn() });
    const out = new Map();
    for (const b of batches) {
      this.goOn();
      const asked = [...b.entries, ...untraced.filter((e) => !out.has(e.sku))];
      for (const e of asked) this.onStep(e.sku, 'sort');
      const groups = await groupPhotos(this.context, { thumbs: b.photos.map((p) => p.thumb), lines: b.lines,
        drafts: asked.map(({ sku, title }) => ({ sku, title })) }, { ask: this.ask });
      this.log(`Фото в партии: ${b.photos.length}, вещей: ${groups.length}, строк: ${b.lines.length}`);
      for (const e of asked) {
        try {
          const g = pickItem(groups, { sku: e.sku, target: e.target });
          out.set(e.sku, { sku: e.sku, title: e.title, line: g.line, seen: g.seen, left: g.left.length,
            doubts: e.target ? g.doubts.filter((d) => d !== 'нет черновика в LP') : [...g.doubts, 'в списке нет бренда, вещь найдена по фото'],
            photos: g.photos.map((n) => b.photos[n - 1]) });
        } catch (err) {
          if (e.target) out.set(e.sku, { sku: e.sku, title: e.title, error: err.message });
        }
      }
    }
    return items.map(({ sku, title }) => out.get(sku) ?? { sku, title, error: 'Не нашёл эту вещь в списках замеров в Telegram' });
  }

  async fill(item, id) {
    const { sku } = item;
    const dir = mkdtempSync(join(tmpdir(), 'lp-card-'));
    let page;
    try {
      this.onStep(sku, 'check');
      page = await this.context.newPage();
      await this.openEdit(page, id, sku);
      const { title } = await readCard(page, sku);
      if (await page.locator('.uploadedImageItem').count()) throw new Error('В карточке уже есть фото. Старые фото приложение не удаляет, решите сами.');
      this.onStep(sku, 'download');
      const tab = await this.telegram();
      await downloadPhotos(tab, item.photos, join(dir, 'raw'), { log: this.log, events: true, goOn: () => this.goOn() });
      const photos = await preparePhotos(this.context, await photoFiles(join(dir, 'raw')), join(dir, 'out'));
      this.goOn();
      this.onStep(sku, 'look');
      const ai = await describe({ title, photos: photos.map((p) => basename(p)), dir: join(dir, 'out') }, { ask: this.ask });
      const plan = planCard({ title, sku, line: item.line, ai });
      this.goOn();
      this.onStep(sku, 'type');
      await page.bringToFront();
      const rows = await fillCard(page, plan, photos, { log: this.log, assertGoOn: () => this.goOn() });
      return { rows, page };
    } catch (e) {
      await page?.close().catch(() => {}); // полузаполненную форму не оставляем, её легко сохранить по ошибке
      throw e;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
