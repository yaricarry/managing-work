import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findLine, parseLine, parseList } from '../src/batch.mjs';

const list = parseList(`куртка Woolrich 58, 68, 54, 70
свитер Altea Milano 64, 73, 49, 72
свитер 61, 63, 82
пуховик Colmar 86, 75.5, 60, 63
куртка Stone Island Junior 47, 55.5, 38, 52
куртка Stone Island 50, 60, 40, 60
кожанка G-Star Raw 44, 54.5, 39, 63
Сможешь замыть рукав водой просто?`);

test('список замеров: подписи по порядку', () => {
  assert.equal(list.length, 7);
  assert.deepEqual(list[6].sizes, [['Chest', '44'], ['Length', '54.5'], ['Shoulders', '39'], ['Sleeve Length', '63']]);
  assert.deepEqual(list[2].sizes, [['Chest', '61'], ['Length', '63'], ['Sleeve Length', '82']]);
  assert.deepEqual(parseLine('джинсы Levi’s 501 40, 78, 19, 28').sizes, [['Waist', '40'], ['Inseam', '78'], ['Leg Opening', '19'], ['Front Rise', '28']]);
  assert.deepEqual(parseLine('куртка Belstaff 47, 53, -, 60').sizes, [['Chest', '47'], ['Length', '53'], ['Sleeve Length', '60']]);
});

test('лишний или недостающий замер не угадывается', () => {
  assert.ok(parseLine('куртка Belstaff 47, 53, 40, 60, 12').ask);
  assert.ok(parseLine('куртка Belstaff 47, 53').ask);
  assert.equal(parseLine('Да, сделаю к 15'), null);
});

test('строка находится по бренду и виду вещи', () => {
  assert.equal(findLine("Women's G-Star Raw Leather Jacket Black M", list).values[0], '44');
  assert.equal(findLine("Kid's Stone Island Junior Jacket 14Y", list).values[0], '47');
  assert.equal(findLine("Men's Stone Island Jacket Navy L", list).values[0], '50');
  assert.equal(findLine("Men's Stone Island Cream Denim 32", list), null);
  assert.equal(findLine("Men's Knit Sweater L", list), null);
});
