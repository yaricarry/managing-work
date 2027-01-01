// Фото вещи из группы Telegram. Только чтение и «Скачать»: ничего не пишет, не удаляет, другие чаты не открывает.
import { mkdir, mkdtemp, readdir, rename, copyFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { findLine, parseList } from './batch.mjs';
import { telegram } from './telegram.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Значок пункта меню — это символ шрифта, он стоит в тексте перед словом
const downloadItem = /^[\s\p{Co}]*(download|скачать|загрузить|завантажити)[\s\p{Co}]*$/iu;
const maxBatch = 240;

export function telegramTab(context) {
  const page = context.pages().find((p) => URL.canParse(p.url()) && telegram.hosts.includes(new URL(p.url()).hostname));
  if (!page) throw new Error(`Откройте в рабочем Chrome web.telegram.org/k и в нём группу «${telegram.group}».`);
  return page;
}

async function assertGroup(page) {
  const ok = await page.evaluate((group) => [...document.querySelectorAll('.chat-info .peer-title')]
    .some((e) => e.getClientRects().length && e.innerText.replace(/\s+/g, ' ').trim().toLowerCase() === group.toLowerCase()), telegram.group);
  if (!ok) throw new Error(`В Telegram откройте группу «${telegram.group}». Другие чаты скрипт не читает.`);
}

// Что сейчас загружено на странице: файлы с миниатюрами и тексты сообщений
const read = (page, have) => page.evaluate((have) => {
  const seen = new Set(have);
  const photos = [];
  for (const e of document.querySelectorAll('.bubbles .document-container[data-mid]')) {
    const name = e.querySelector('.document-name')?.textContent.trim() ?? '';
    if (seen.has(e.dataset.mid) || !/\.(jpe?g|png|webp|heic)$/i.test(name)) continue;
    const img = e.querySelector('img.document-thumb');
    let thumb = '';
    if (img?.complete && img.naturalWidth) {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      try { thumb = c.toDataURL('image/jpeg', 0.85); } catch { /* останется без миниатюры */ }
    }
    photos.push({ mid: Number(e.dataset.mid), name, thumb });
  }
  const texts = [...document.querySelectorAll('.bubbles .bubble[data-mid]')].flatMap((b) => {
    const m = b.querySelector('.message');
    if (!m || b.querySelector('.document-container')) return [];
    const copy = m.cloneNode(true);
    copy.querySelectorAll('.time, .reactions, .reply').forEach((x) => x.remove());
    copy.querySelectorAll('br').forEach((x) => x.replaceWith('\n'));
    return [{ mid: Number(b.dataset.mid), text: copy.textContent }];
  });
  const mids = [...document.querySelectorAll('.bubbles .bubble[data-mid]')].map((b) => Number(b.dataset.mid));
  return { photos, texts, first: mids.length ? Math.min(...mids) : 0 };
}, have);

// Сдвигает ленту. false — дальше некуда.
async function scroll(page, dir) {
  const move = () => page.evaluate((dir) => {
    let e = document.querySelector('.bubbles .bubble');
    while (e && !(e.scrollHeight > e.clientHeight + 5 && /auto|scroll|overlay/.test(getComputedStyle(e).overflowY))) e = e.parentElement;
    if (!e) return { still: true, h: 0 };
    const was = e.scrollTop;
    e.scrollTop += dir * e.clientHeight * 0.7;
    return { still: Math.abs(e.scrollTop - was) < 2, h: e.scrollHeight };
  }, dir);
  const r = await move();
  await sleep(350);
  if (!r.still) return true;
  for (let i = 0; i < 10; i++) { // старые сообщения подгружаются с сервера
    await sleep(300);
    if (!(await move()).still) return true;
  }
  return false;
}

const same = (a, b) => a.kind === b.kind && a.brand.toLowerCase() === b.brand.toLowerCase() && a.values.join() === b.values.join();

// Партия: список замеров, где есть наша вещь, и все фото между ним и предыдущим списком
export async function readBatch(page, { title, line, log = () => {}, steps = 400 }) {
  await assertGroup(page);
  const photos = new Map();
  const lists = new Map();
  const mine = (lines) => (line ? lines.find((l) => same(l, line)) : findLine(title, lines));
  let list = null;
  let start = null;
  for (let i = 0; i < steps; i++) {
    const r = await read(page, [...photos.values()].filter((p) => p.thumb).map((p) => String(p.mid)));
    for (const p of r.photos) photos.set(p.mid, p);
    for (const t of r.texts) {
      const lines = parseList(t.text);
      if (lines.length > 1) lists.set(t.mid, lines);
    }
    const found = [...lists].filter(([, l]) => mine(l)).sort((a, b) => b[0] - a[0])[0];
    if (found && !list) log(`Нашёл список замеров, вещей: ${found[1].length}. Читаю фото выше…`);
    if (found) list = { mid: found[0], lines: found[1], target: mine(found[1]) };
    if (list) {
      const above = [...lists.keys()].filter((m) => m < list.mid);
      start = above.length ? Math.max(...above) : null;
      if (start !== null && r.first <= start) break;
      if ([...photos.keys()].filter((m) => m < list.mid).length > maxBatch) break;
    }
    if (!(await scroll(page, -1))) break;
  }
  if (!list) throw new Error('Не нашёл в группе список с этой вещью. Прокрутите Telegram так, чтобы сообщение со списком было на экране, и повторите.');
  const batch = [...photos.values()].filter((p) => p.mid < list.mid && p.mid > (start ?? 0)).sort((a, b) => a.mid - b.mid).slice(-maxBatch);
  if (!batch.length) throw new Error('Над списком замеров нет фото, отправленных файлами.');
  const blank = batch.filter((p) => !p.thumb);
  if (blank.length) throw new Error(`Не загрузились миниатюры: ${blank.slice(0, 5).map((p) => p.name).join(', ')}. Повторите.`);
  return { ...list, photos: batch };
}

// Группа нашей вещи среди всех вещей партии. Если указаний два и они расходятся, не выбираем.
export function pickItem(items, { sku, target }) {
  const hit = items.filter((x) => x.sku === sku || x.line === target);
  if (hit.length !== 1) throw new Error(hit.length ? 'ИИ сомневается, какие фото относятся к этой вещи. Ничего не скачано.' : 'ИИ не нашёл фото этой вещи в партии. Ничего не скачано.');
  return hit[0];
}

async function reach(page, mid) {
  const box = page.locator(`.bubbles .document-container[data-mid="${mid}"]`).first();
  for (let i = 0; i < 400 && !(await box.count()); i++) {
    const { first } = await read(page, []);
    if (!(await scroll(page, first > mid ? -1 : 1))) break;
  }
  if (!(await box.count())) throw new Error('Фото пропало из ленты Telegram. Повторите.');
  await box.scrollIntoViewIfNeeded();
  return box;
}

export async function downloadPhotos(page, photos, folder, { log = () => {}, timeout = 90_000 } = {}) {
  await mkdir(folder, { recursive: true });
  if ((await readdir(folder)).some((n) => !n.startsWith('.'))) throw new Error(`Папка ${folder} не пустая. Уберите из неё файлы и повторите, чтобы фото не смешались.`);
  const dir = await mkdtemp(join(tmpdir(), 'lp-tg-'));
  const cdp = await page.context().browser().newBrowserCDPSession();
  const taken = new Set();
  try {
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
    for (const [i, p] of photos.entries()) {
      await assertGroup(page);
      const box = await reach(page, p.mid);
      await box.locator('.document-name').click({ button: 'right' });
      const item = page.locator('.btn-menu-item').filter({ visible: true }).filter({ hasText: downloadItem });
      await item.first().waitFor({ timeout: 5000 }).catch(() => {});
      if ((await item.count()) !== 1) {
        const names = (await page.locator('.btn-menu-item').filter({ visible: true }).allInnerTexts())
          .map((t) => t.replace(/[\p{Co}\s]+/gu, ' ').trim()).filter(Boolean);
        await page.keyboard.press('Escape');
        throw new Error(`В меню Telegram не нашёл пункт «Download». ${names.length ? `Там есть: ${names.join(', ')}` : 'Меню не открылось'}. Ничего не нажато.`);
      }
      await item.click();
      const end = Date.now() + timeout;
      let file = null;
      while (!file) {
        if (Date.now() > end) throw new Error(`Telegram не отдал файл ${p.name}.`);
        await sleep(250);
        const name = (await readdir(dir)).find((n) => !taken.has(n) && !/\.crdownload$|^\./.test(n) && !/^[\da-f-]{36}$/.test(n));
        if (!name) continue;
        const size = (await stat(join(dir, name))).size;
        await sleep(250);
        if (size && (await stat(join(dir, name))).size === size) file = name;
      }
      taken.add(file);
      // Номер впереди сохраняет порядок съёмки, даже если имена повторяются
      const to = join(folder, `${String(i + 1).padStart(2, '0')}_${p.name.replace(/[^\w.() -]/g, '_') || `photo${extname(file)}`}`);
      await rename(join(dir, file), to).catch(() => copyFile(join(dir, file), to));
      if ((i + 1) % 5 === 0 || i + 1 === photos.length) log(`Скачано: ${i + 1} из ${photos.length}`);
    }
  } finally {
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' }).catch(() => {});
    await cdp.detach().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
}
