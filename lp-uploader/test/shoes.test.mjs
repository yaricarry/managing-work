import assert from 'node:assert/strict';
import { test } from 'node:test';
import { letter, neckInstead, neckSize, prepareNeck, settleNeck } from '../src/neck.mjs';
import { applyRules } from '../src/rules.mjs';
import { convert, prepareSize, settleSize, titleSize, wrongSystem } from '../src/shoes.mjs';

test('размер из названия', () => {
  const t = (x) => { const s = titleSize(x); return s && `${s.system} ${s.text}`; };
  assert.equal(t("Women's ASH Sneakers Size EU 36"), 'EU 36');
  assert.equal(t("Men's Lemargo Chelsea Boots Size EU 43.5"), 'EU 43.5');
  assert.equal(t("Men's Nike Flyknit Racer Multi-Color 2.0 Running Shoes Sneakers Size US 9"), 'US 9');
  assert.equal(t('Double Monk Strap Brogues EU 42'), 'EU 42');
  assert.equal(t('Adidas EU 40 2/3'), 'EU 40 2/3');
  assert.equal(t('Boots Size 41'), 'EU 41');
  assert.equal(t('Boots Size 9'), null);
  assert.equal(t('Boots'), null);
});
test('обычная таблица', () => {
  const size = (system, n) => ({ system, n, text: String(n) });
  assert.deepEqual(['US', 'UK'].map((s) => convert(size('EU', 36), s, 'women')), [6, 3]);
  assert.deepEqual(['US', 'UK'].map((s) => convert(size('EU', 43.5), s, 'men')), [10.5, 9.5]);
  assert.deepEqual(['EU', 'UK'].map((s) => convert(size('US', 9), s, 'men')), [42, 8]);
  assert.equal(convert(size('EU', 36), 'US', ''), null);
});
test('чужая система в поле размера', () => {
  assert.equal(wrongSystem('US Shoe Size', 'EU 36'), true);
  assert.equal(wrongSystem('US Shoe Size', '36'), true);
  assert.equal(wrongSystem('US Shoe Size', '6'), false);
  assert.equal(wrongSystem('EU Shoe Size', 'EU 36'), false);
  assert.equal(wrongSystem('Brand', 'EU 36'), false);
});
test('ответ ИИ: близкий принимаем, пустой и далёкий заменяем, без пола не выдумываем', () => {
  const options = ['US 5.5', 'US 6', 'US 9'];
  const f = prepareSize({ name: 'US Shoe Size', options }, { title: "Women's Shoes EU 36" });
  const got = (value) => settleSize({ ...f, value }).value;
  assert.deepEqual([got('US 5.5'), got(''), got('US 9')], ['US 5.5', 'US 6', 'US 6']);
  const unknown = prepareSize({ name: 'US Shoe Size', options }, { title: 'Shoes EU 36' });
  assert.equal(unknown.best, false);
  assert.equal(settleSize({ ...unknown, value: '' }).value, '');
});
test('материалы по фото разрешены только на форме обуви', () => {
  const f = ['Upper Material', 'Lining Material', 'Insole Material', 'Fabric Type'].map((name) => ({ name }));
  assert.deepEqual(applyRules(f, 'ebay', '', true).skipped.map((x) => x.name), ['Fabric Type']);
  assert.equal(applyRules(f, 'ebay', '', false).ask.length, 0);
});

test('ворот рубашки: буква по таблице', () => {
  const t = (x) => { const n = neckSize(x); return n && ['XS', 'S', 'M', 'L', 'XL', '2XL'][n.step]; };
  assert.equal(t("Men's Stefano Ricci Pleated French Cuff Transparent Dress Shirt Neck Size 16 in"), 'L');
  assert.deepEqual(['14.5 in', '15 1/2 in', '15.75 in', '16.5"', '17 in', '39 cm', '40', '41 cm', '43'].map((x) => t(`Shirt Neck Size ${x}`)),
    ['S', 'M', 'M', 'L', 'XL', 'M', 'M', 'L', 'XL']);
  assert.equal(t('Dress Shirt Size 16 in'), 'L');
  assert.equal(t('V Neck Sweater Size 52'), null);
  assert.equal(t('Jeans Size 32'), null);
  assert.deepEqual(['L', 'Regular - L', 'XXL', 'US L / EU 52-54 / 3', '16 in', 'LT'].map(letter), [3, 3, 5, 3, -1, -1]);
});
test('ворот: что заменяем и какой ответ ИИ принимаем', () => {
  const title = 'Dress Shirt Neck Size 16 in';
  assert.deepEqual(['16 in', 'Neck Size 16', 'L', ''].map((v) => neckInstead('Size', v, title)), [true, true, false, false]);
  assert.equal(neckInstead('Size', '32', 'Jeans Size 32'), false);
  assert.equal(neckInstead('Size Type', 'Regular', title), false);
  const f = prepareNeck({ name: 'Size', options: ['S', 'M', 'L', 'XL', '16'] }, title);
  assert.deepEqual(f.options, ['S', 'M', 'L', 'XL']);
  assert.deepEqual(['XL', 'S', ''].map((value) => settleNeck({ ...f, value }).value), ['XL', 'L', 'L']);
});
