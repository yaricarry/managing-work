import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { parseList } from '../src/batch.mjs';
import { checkBrands, checkGroups, fitPhotos, groupPhotos } from '../src/group.mjs';

const lines = parseList('куртка Woolrich 58, 68, 54, 70\nкожанка G-Star Raw 44, 54.5, 39, 63\nджинсы Denham 40, 78');
const drafts = [{ sku: 'A0181', title: "Women's G-Star Raw Leather Jacket M" }, { sku: 'A0182', title: "Men's Woolrich Parka L" }, { sku: 'A0183', title: "Men's Denham Jeans 32" }];
const q = { count: 34, lines, drafts };
const it = (first, line, sku, sure = true) => ({ first, line, sku, sure, seen: 'вещь' });

test('фото делятся от главного до следующего главного', () => {
  const r = checkGroups({ items: [it(13, 2, 'A0181'), it(1, 1, 'A0182'), it(25, 3, 'A0183')] }, q);
  assert.deepEqual(r.map((x) => [x.sku, x.photos[0], x.photos.at(-1), x.doubts.length]), [['A0182', 1, 12, 0], ['A0181', 13, 24, 0], ['A0183', 25, 34, 0]]);
  assert.equal(r[1].line.values[1], '54.5');
});

test('порядок строк решает, а расхождение с ним видно', () => {
  const r = checkGroups({ items: [it(1, 0, 'A0182'), it(13, 3, 'A0181'), it(25, 3, 'A0183')] }, q);
  assert.deepEqual(r.map((x) => x.line.brand), ['Woolrich', 'G-Star Raw', 'Denham']);
  assert.deepEqual(r.map((x) => x.doubts.length), [0, 1, 0]);
  assert.match(checkGroups({ items: [it(1, 1, 'A0182'), it(20, 2, 'A0181')] }, q)[0].doubts[0], /вещей на фото 2, а строк с замерами 3/);
});

test('сомнительное не проходит молча', () => {
  const d = (...items) => checkGroups({ items }, q).map((x) => x.doubts.join('; '));
  assert.match(d(it(2, 1, 'A0182'))[0], /без вещи/);
  assert.match(d(it(1, 1, 'A0182'), it(20, 1, 'A0182'))[1], /строка замеров у другой.*артикул у другой/);
  assert.match(d(it(1, 3, 'A0181'), it(20, 0, 'X1', false))[0], /вид вещи/);
  assert.match(d(it(1, 3, 'A0183'), it(20, 0, 'X1', false))[1], /не уверен.*нет строки.*нет черновика/);
  assert.throws(() => checkGroups({ items: [it(1, 1, ''), it(1, 2, '')] }, q));
  assert.throws(() => checkGroups({ items: [it(99, 1, '')] }, q));
  assert.throws(() => checkGroups(null, q));
});

test('ИИ получает пронумерованные листы, файлы потом удаляются', async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium' });
  try {
    const thumbs = Array.from({ length: 34 }, (_, i) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320"><rect width="240" height="320" fill="hsl(${i * 10} 50% 60%)"/></svg>`)}`);
    let dir;
    const r = await groupPhotos(await browser.newContext(), { thumbs, lines, drafts }, { ask: async (prompt, cwd, o) => {
      dir = cwd;
      assert.deepEqual(readdirSync(cwd), ['sheet-1.jpg', 'sheet-2.jpg']);
      if (process.env.LP_SHOTS) writeFileSync(join(process.env.LP_SHOTS, 'sheet.jpg'), readFileSync(join(cwd, 'sheet-2.jpg')));
      assert.match(prompt, /34 photos[\s\S]*2\. кожанка G-Star Raw[\s\S]*A0181/);
      assert.ok(o.schema.properties.items);
      return { items: [it(1, 1, 'A0182'), it(20, 2, 'A0181')] };
    } });
    assert.equal(r.length, 2);
    assert.throws(() => readdirSync(dir));
  } finally { await browser.close(); }
});

test('больше 24 фото: вещь не делится, главное, бирки и дефекты остаются', () => {
  const all = Array.from({ length: 27 }, (_, i) => i + 5);
  const r = fitPhotos(all, { labels: [31], defects: [30], spare: [9, 31, 5, 99] });
  assert.equal(r.photos.length, 24);
  assert.deepEqual(r.left, [9, 28, 29]);
  assert.equal(r.photos[0], 5);
  assert.deepEqual(fitPhotos(all.slice(0, 24)).left, []);
  assert.equal(fitPhotos(all, { labels: all }).photos.length, 24);
  const g = checkGroups({ items: [it(1, 1, 'A0181')] }, { count: 25, lines: lines.slice(1, 2), drafts });
  assert.deepEqual([g[0].photos.length, g[0].left, g[0].doubts], [24, [25], []]);
});

test('бренд на бирке сверяется со строкой списка', async () => {
  const items = ['Dolce & Gabbana', 'Woolrich', 'Sandro', ''].map((brand, i) => ({ line: { brand }, sku: i === 3 ? 'A0183' : '', labels: i === 2 ? [] : [i + 1], doubts: [] }));
  const r = await checkBrands(items, { files: { 1: '1.jpg', 2: '2.jpg', 4: '4.jpg' }, drafts, dir: '/x' }, { ask: async (p) => {
    assert.match(p, /Item 1: photos 1\.jpg.*Dolce & Gabbana[\s\S]*Item 4: photos 4\.jpg.*Denham Jeans/);
    assert.doesNotMatch(p, /Item 3/);
    return { items: [{ item: 1, brand: 'DOLCE&GABBANA', verdict: 'unreadable' }, { item: 2, brand: 'Belstaff', verdict: 'different' }, { item: 4, brand: 'denham', verdict: 'same' }] };
  } });
  assert.deepEqual(r.map((x) => x.brandCheck), ['same', 'different', 'unreadable', 'same']);
  assert.match(r[1].doubts[0], /на бирке «Belstaff», а в списке «Woolrich»/);
  assert.equal(r[2].doubts.length, 0);
});

test('фото прошлой партии перед списком отбрасываются, если порядок сходится', () => {
  const items = [it(1, 0, ''), it(5, 0, ''), it(10, 1, 'A0182'), it(18, 2, 'A0181'), it(26, 0, 'A0183')];
  const r = checkGroups({ items }, q);
  assert.deepEqual(r.map((x) => [x.line.brand, x.doubts.length]), [['Woolrich', 0], ['G-Star Raw', 0], ['Denham', 0]]);
  items[3].line = 3;
  assert.match(checkGroups({ items }, q)[0].doubts.join(), /вещей на фото 5/);
});
