import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { parseLine } from '../src/batch.mjs';
import { downloadPhotos, pickItem, readBatch, telegramTab } from '../src/tgphotos.mjs';

const doc = (mid) => `<div class="document-container" data-mid="${mid}"><div class="document ext-jpg"><img class="document-thumb" data-n="${mid}" width="60" height="80"><div class="document-name"><span>IMG_${mid}.JPG</span></div></div></div>`;
const album = (from, n) => `<div class="bubble" data-mid="${from}"><div class="message">${Array.from({ length: n }, (_, i) => doc(from + i)).join('')}</div></div>`;
const say = (mid, text) => `<div class="bubble" data-mid="${mid}"><div class="message">${text}<span class="time">20:46</span></div></div>`;
// Старая часть ленты подгружается, только когда долистали до верха
const html = (group, menu) => `<style>.bubbles{height:500px;overflow-y:auto}.document-container{height:90px}.btn-menu{position:fixed;left:300px;top:50px;background:#fff}</style>
<div class="chat-info"><span class="peer-title">${group}</span></div><div class="bubbles"><div id="in">${album(30, 4)}${say(40, 'кожанка G-Star Raw 44, 54.5, 39, 63<br>свитер Sandro 50, 60, 40, 61')}${album(50, 3)}</div></div><div id="m"></div>
<script>window.clicked=[];const box=document.querySelector('.bubbles'),inn=document.getElementById('in');
const paint=()=>document.querySelectorAll('img:not([src])').forEach(i=>{const c=document.createElement('canvas');c.width=60;c.height=80;c.getContext('2d').fillRect(0,0,60,80);c.toBlob(b=>i.src=URL.createObjectURL(b))});paint();
box.scrollTop=1e6;let old=[${JSON.stringify(album(20, 5))},${JSON.stringify(album(5, 3) + say(9, 'куртка Woolrich 58, 68, 54, 70<br>джинсы Denham 40, 78'))}];
box.onscroll=()=>{if(box.scrollTop<5&&old.length)setTimeout(()=>{if(!old.length)return;const h=box.scrollHeight;inn.insertAdjacentHTML('afterbegin',old.shift());paint();box.scrollTop=box.scrollHeight-h},200)};
box.oncontextmenu=e=>{e.preventDefault();const mid=e.target.closest('.document-container').dataset.mid,m=document.getElementById('m');m.innerHTML='<div class="btn-menu">'+${JSON.stringify(menu)}.map(t=>'<div class="btn-menu-item"><span>\ue95b</span><span class="btn-menu-item-text">'+t+'</span></div>').join('')+'</div>';
m.onclick=x=>{const t=x.target.closest('.btn-menu-item').querySelector('.btn-menu-item-text').innerText;clicked.push(t);m.innerHTML='';if(t==='Download'){const a=document.createElement('a');a.download='IMG_'+mid+'.JPG';a.href=URL.createObjectURL(new Blob(['photo '+mid]));a.click()}}};</script>`;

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
