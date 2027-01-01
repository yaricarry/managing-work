import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { parseLine } from '../src/batch.mjs';
import { downloadPhotos, pickItem, readBatch, readBatches, telegramTab } from '../src/tgphotos.mjs';
import { chatPage as html } from './pages.mjs';

let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium' }); });
after(() => browser?.close());

async function open(group = 'Фотки на вещи', menu = ['Reply', 'Download', 'Delete']) {
  const context = await browser.newContext();
  await context.route('**/*', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html(group, menu) }));
  const page = await context.newPage();
  await page.goto('https://web.telegram.org/k/#-1');
  return { context, page };
}

test('партия: фото между двумя списками, скачиваются по порядку', async () => {
  // Скачивание настраивается на основной профиль, как у рабочего Chrome
  const own = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium', args: ['--remote-debugging-port=9333'] });
  const cdp = await chromium.connectOverCDP('http://127.0.0.1:9333');
  try {
    const context = cdp.contexts()[0];
    const page = await context.newPage();
    await page.route('**/*', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html('Фотки на вещи', ['Reply', 'Download', 'Delete']) }));
    await page.goto('https://web.telegram.org/k/#-1');
    assert.equal(telegramTab(context), page);
    const b = await readBatch(page, { title: "Women's G-Star Raw Leather Jacket" });
    assert.deepEqual(b.photos.map((p) => p.mid), [20, 21, 22, 23, 24, 30, 31, 32, 33]);
    assert.ok(b.photos.every((p) => p.thumb.startsWith('data:image/jpeg')));
    assert.deepEqual([b.lines.length, b.target.brand, b.target.values.at(-1)], [2, 'G-Star Raw', '63']);
    const dir = mkdtempSync(join(tmpdir(), 'tg-'));
    await downloadPhotos(page, b.photos.slice(4, 7), dir);
    assert.deepEqual(readdirSync(dir), ['01_IMG_24.JPG', '02_IMG_30.JPG', '03_IMG_31.JPG']);
    assert.equal(readFileSync(join(dir, '02_IMG_30.JPG'), 'utf8'), 'photo 30');
    assert.deepEqual(await page.evaluate('clicked'), ['Download', 'Download', 'Download']);
    await assert.rejects(downloadPhotos(page, b.photos, dir), /не пустая/);
  } finally { await cdp.close(); await own.close(); }
});

test('чужой чат, незнакомое меню и неизвестная вещь останавливают', async () => {
  const a = await open('Мама');
  await assert.rejects(readBatch(a.page, { title: 'x' }), /откройте группу/);
  const b = await open(undefined, ['Reply', 'Delete']);
  await assert.rejects(downloadPhotos(b.page, [{ mid: 30, name: 'IMG_30.JPG' }], mkdtempSync(join(tmpdir(), 'tg-'))), /не нашёл пункт.*Там есть: Reply, Delete/);
  assert.deepEqual(await b.page.evaluate('clicked'), []);
  await assert.rejects(readBatch(b.page, { line: parseLine('кожанка Belstaff 1, 2, 3, 4') }), /Не нашёл в группе список/);
  await a.context.close();
  await b.context.close();
});

test('вещь выбирается, только если указание одно', () => {
  const t = {};
  assert.equal(pickItem([{ sku: 'A1', line: t }, { sku: '', line: {} }], { sku: 'A1', target: t }).sku, 'A1');
  assert.throws(() => pickItem([{ sku: 'A1', line: {} }, { sku: '', line: t }], { sku: 'A1', target: t }), /сомневается/);
  assert.throws(() => pickItem([], { sku: 'A1', target: t }), /не нашёл/);
});

test('несколько вещей из разных списков находятся за один проход', async () => {
  const { context, page } = await open();
  const r = await readBatches(page, [{ sku: 'B', title: "Men's Woolrich Parka" }, { sku: 'A', title: "G-Star Raw Leather Jacket" }, { sku: 'C', title: 'Nike Hoodie' }]);
  assert.deepEqual(r.batches.map((b) => [b.entries[0].sku, b.photos.map((p) => p.mid)]), [['B', [5, 6, 7]], ['A', [20, 21, 22, 23, 24, 30, 31, 32, 33]]]);
  assert.deepEqual(r.untraced.map((e) => e.sku), ['C']);
  await context.close();
});
