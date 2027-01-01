import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { parseLine } from '../src/batch.mjs';
import { colors, f, fillCard, photoFiles, planCard, preparePhotos } from '../src/card.mjs';

const title = "Women's G-Star Raw Leather Biker Jacket Black Zip Up Size M Slim Fit Moto";
const ai = { sameItem: true, brand: 'G-Star Raw', size: 'M', colors: ['Black'], condition: 'Good', defects: ['Discoloration on sleeves.', 'Small dark spots'], missing: '', box: false, grailed: 'G-Star Raw Leather Biker Jacket', ebay: '' };
const line = parseLine('кожанка G-Star Raw 44, 54.5, 39, 63');
const plan = (o = {}) => planCard({ title, sku: 'A0181', line, ai: { ...ai, ...o } });

test('план: бренд и размер из названия, заметки, пол, замеры', () => {
  const p = plan();
  assert.deepEqual([p.brand, p.size, p.intended, p.grade, p.notes], ['G-Star Raw', 'M', 'Women', 'Good', 'Gently Used. Discoloration on sleeves, small dark spots. See photos.']);
  assert.deepEqual(p.sizes[1], ['Length', '54.5']);
  assert.equal(p.ebay, title);
  assert.deepEqual(p.ask, []);
});

test('план: выдумки ИИ не проходят, чужая вещь останавливает', () => {
  const p = plan({ brand: 'Belstaff', grailed: 'Rare G-Star Raw Jacket', colors: ['Teal'], defects: ['Лёгкие следы'] });
  assert.deepEqual([p.brand, p.grailed, p.notes], ['', '', '']);
  assert.deepEqual(p.ask, ['Condition Notes', 'Color Shade', 'Brand', 'Grailed Title']);
  assert.throws(() => plan({ sameItem: false }), /другая вещь/);
  assert.throws(() => planCard({ title, sku: 'A0181', ai, line: parseLine('джинсы G-Star 40, 78') }), /вид вещи/);
  assert.throws(() => planCard({ title, sku: 'A0181', ai, line: { ...line, ask: true } }), /Число замеров/);
  assert.equal(plan({ defects: [], missing: 'cufflinks not included' }).notes, 'Gently Used. Cufflinks not included.');
  assert.equal(plan({ defects: [], condition: 'Like New' }).notes, 'Like New.');
  const shoes = planCard({ title: "Men's Nike Sneakers EU 42", sku: 'B1', line: null, ai: { ...ai, brand: 'Nike', size: 'EU 42' } });
  assert.match(shoes.notes, /^Without original box\nGently Used\. Disc/);
  assert.equal(shoes.intended, 'Men');
});

const html = ({ draft = true, photos = 0, brand = '' } = {}) => {
  const t = (n, v = '') => `<textarea name="${n}">${v}</textarea>`;
  const i = (n, v = '') => `<input name="${n}" value="${v}">`;
  const chips = (n, all, on) => `<p>${all.map((x) => `<div data-name="${n}" class="_item${x === on ? 'Active' : ''}_1p" onclick="pick(this)"><span>${x}</span></div>`).join('')}</p>`;
  const labels = ['Chest', 'Length', 'Shoulders', 'Sleeve Length'];
  return `${t(f.title, title)}${t(f.grailed, title.slice(0, 60))}${t(f.ebay, title)}${t(f.brand, brand)}
<div class="tags-input"><tags class="tagify"><span class="tagify__input" contenteditable role="textbox" style="display:inline-block;width:90px;height:20px"></span></tags></div><div id="dd"></div>
${i(f.size)}${chips(f.intended, ['Unisex', 'Men', 'Women', 'Unisex Kids'], 'Men')}${chips(f.condition, ['New', 'Pre-Owned', 'None'], 'Pre-Owned')}${chips(f.used, ['Like New', 'Good', 'Fair'], 'Good')}
${t(f.notes)}${i(f.heading, 'Measurements:')}${f.sizes.map(([a, b], n) => i(a, labels[n] ?? '') + i(b)).join('')}
${t(f.bottom, 'Please check photos before buying\nItem is used\n\nImportant Update')}${i(f.cogs, '5')}${i(f.price, '90')}${i(f.sku, 'A0181')}
<input type="checkbox" name="${f.draft}" ${draft ? 'checked' : ''}><input type="file" multiple hidden><div id="ph">${'<div class="uploadedImageItem"></div>'.repeat(photos)}</div><button onclick="saved=1">Save &amp; Close</button>
<script>var saved=0;const cs=${JSON.stringify(colors)};
function pick(e){const on=/Active/.test(e.className);document.querySelectorAll('[data-name="'+e.dataset.name+'"]').forEach(x=>x.className='_item_1p');if(!on)e.className='_itemActive_1p'}
const inp=document.querySelector('.tagify__input'),dd=document.getElementById('dd');
inp.oninput=()=>{const q=inp.textContent.toLowerCase();dd.innerHTML=q.length<2?'':cs.filter(c=>c.toLowerCase().startsWith(q)).map(c=>'<div class="tagify__dropdown__item">'+c+'</div>').join('')};
dd.onclick=e=>{const g=document.createElement('tag');g.className='tagify__tag';g.innerHTML='<span class="tagify__tag-text">'+e.target.textContent+'</span>';inp.before(g);inp.textContent='';dd.innerHTML=''};
document.querySelector('[type=file]').onchange=e=>{for(const x of e.target.files)setTimeout(()=>{const d=document.createElement('div');d.className='uploadedImageItem';d.setAttribute('data-image_filename',x.name.replace('.jpg','_LP.jpeg'));document.getElementById('ph').append(d)},100)}</script>`;
};

let browser;
let context;
let photos;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium' });
  context = await browser.newContext();
  const dir = mkdtempSync(join(tmpdir(), 'card-'));
  const page = await context.newPage();
  await page.setViewportSize({ width: 1800, height: 2400 });
  const shot = await page.screenshot({ type: 'jpeg' });
  await page.close();
  for (const n of ['IMG_10.jpg', 'IMG_9.jpg', 'IMG_11.jpg']) writeFileSync(join(dir, n), shot);
  const files = await photoFiles(dir);
  assert.deepEqual(files.map((x) => x.split('/').at(-1)), ['IMG_9.jpg', 'IMG_10.jpg', 'IMG_11.jpg']);
  photos = await preparePhotos(context, files, join(dir, 'out'));
});
after(() => browser?.close());

test('фото уменьшаются до 1500x2000', async () => {
  const page = await context.newPage();
  const size = await page.evaluate(async (b) => { const i = new Image(); i.src = `data:image/jpeg;base64,${b}`; await i.decode(); return [i.naturalWidth, i.naturalHeight]; }, readFileSync(photos[0]).toString('base64'));
  assert.deepEqual(size, [1500, 2000]);
  await page.close();
});

test('карточка заполняется, цена, SKU и название целы, ничего не сохранено', async () => {
  const page = await context.newPage();
  await page.setContent(html());
  const rows = await fillCard(page, plan(), photos);
  assert.deepEqual(rows.filter((r) => /ПРОВЕРЬТЕ|сами/.test(r.status)), []);
  const v = (n) => page.locator(`[name="${n}"]`).inputValue();
  assert.equal(await v(f.grailed), 'G-Star Raw Leather Biker Jacket');
  assert.equal(await v(f.title), title);
  assert.deepEqual([await v(f.brand), await v(f.size), await v('input_386'), await v(f.price)], ['G-Star Raw', 'M', '54.5', '90']);
  assert.match(await v(f.bottom), /Item is used[\s\S]*Important Update\n\nA0181$/);
  assert.equal(await page.locator('.tagify__tag-text').innerText(), 'Black');
  assert.deepEqual(await page.locator('[class*=itemActive]').allInnerTexts(), ['Women', 'Pre-Owned', 'Good']);
  assert.equal(await page.locator('.uploadedImageItem').count(), 3);
  // Повторный запуск ничего не меняет и не снимает выбранное
  const again = await fillCard(page, plan(), []);
  assert.ok(again.every((r) => r.status === 'уже стоит'), JSON.stringify(again));
  assert.equal(await page.evaluate('saved'), 0);
  await page.close();
});

test('новая вещь и вещь без замеров', async () => {
  const page = await context.newPage();
  await page.setContent(html());
  await fillCard(page, planCard({ title, sku: 'A0181', line: null, ai: { ...ai, condition: 'New' } }), []);
  const v = (n) => page.locator(`[name="${n}"]`).inputValue();
  assert.doesNotMatch(await v(f.bottom), /Item is used/);
  assert.deepEqual([await v(f.heading), await v('input_48')], ['', '']);
  await page.close();
});

test('не черновик, чужой SKU, старые фото: ничего не тронуто; своё не перезаписывается', async () => {
  const page = await context.newPage();
  const v = (n) => page.locator(`[name="${n}"]`).inputValue();
  await page.setContent(html({ draft: false }));
  await assert.rejects(fillCard(page, plan(), []), /Draft/);
  await page.setContent(html({ photos: 2 }));
  await assert.rejects(fillCard(page, plan(), photos), /уже есть фото/);
  await assert.rejects(fillCard(page, { ...plan(), sku: 'A0018' }, []), /другой SKU/);
  assert.equal(await v(f.brand), '');
  await page.setContent(html({ brand: 'G-Star' }));
  const rows = await fillCard(page, plan(), []);
  assert.equal(await v(f.brand), 'G-Star');
  assert.match(rows[0].status, /не трогал/);
  await page.close();
});
