import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkAnswer } from '../src/ai.mjs';
import { applyRules } from '../src/rules.mjs';

const f = (...names) => names.map((name) => ({ name }));

test('правила: замеры и неуказанное не доходят до ИИ', () => {
  const { ask, skipped } = applyRules(f(
    'Inseam', 'Waist Size', 'Rise', 'Leg Opening', 'Chest Size', 'Material', 'Fabric Type', 'Country of Origin', 'Country of origin',
    'Year Manufactured', 'Vintage', 'MPN', 'Model', 'Garment Care', 'Lens Width',
    'Style', 'Type', 'Fit', 'Leg Style', 'Closure', 'Pattern', 'Sleeve Length', 'Size', 'Designer', 'Department / Category', 'Sub-category', 'Neckline'));
  assert.deepEqual(ask.map((x) => x.name),
    ['Style', 'Type', 'Fit', 'Leg Style', 'Closure', 'Pattern', 'Sleeve Length', 'Size', 'Designer', 'Department / Category', 'Sub-category', 'Neckline']);
  assert.ok(skipped.every((x) => x.why));
});

test('особые указания: Style не остаётся пустым', () => {
  const g = applyRules(f('Country of origin', 'Style', 'Material'), 'grailed');
  assert.deepEqual(g.ask.map((x) => x.name), ['Country of origin', 'Style']);
  assert.ok(g.ask.every((x) => x.hint));
  assert.deepEqual(applyRules(f('Country of Origin', 'Style'), 'ebay').ask.map((x) => x.name), ['Country of Origin', 'Style']);
  const r = checkAnswer({ fields: [{ name: 'Style', value: 'basics', source: 'none' }, { name: 'Country of origin', value: 'Italy', source: 'none' }] },
    [{ name: 'Style', best: true, options: ['Basics'] }, { name: 'Country of origin' }]);
  assert.deepEqual(r.map((x) => x.value), ['Basics', '']);
});

test('ответ ИИ: чужие поля, догадки и значения вне списка отбрасываются', () => {
  const r = checkAnswer({ fields: [
    { name: 'Fit', value: 'slim', source: 'photo', reason: '' },
    { name: 'Closure', value: 'Velcro', source: 'photo', reason: '' },
    { name: 'Style', value: 'Straight', source: 'none', reason: '' },
    { name: 'Material', value: 'Cotton', source: 'photo', reason: '' },
  ] }, [{ name: 'Fit', options: ['Regular', 'Slim'] }, { name: 'Closure', options: ['Button', 'Zip'] }, { name: 'Style' }, { name: 'Pattern' }]);
  assert.deepEqual(r.map((x) => [x.name, x.value]), [['Fit', 'Slim'], ['Closure', ''], ['Style', ''], ['Pattern', '']]);
});

test('eBay Jeans: зачёркнутое пользователем запрещено, остальное разрешено', () => {
  const no = ['Inseam', 'Waist Size', 'Model', 'Fabric Type', 'Fabric Wash', 'Product Line', 'Rise', 'Personalization Instructions',
    'California Prop 65 Warning', 'Fabric Weight', 'MPN', 'Unit Quantity', 'Unit Type', 'UPC'];
  const yes = ['Style', 'Type', 'Fit', 'Leg Style', 'Theme', 'Country of Origin', 'Features', 'Material', 'Closure', 'Vintage', 'Accents',
    'Pattern', 'Handmade', 'Personalize', 'Season', 'Pocket Type', 'Garment Care'];
  const r = applyRules(f(...no, ...yes), 'ebay', 'VINTAGE Levis');
  assert.equal(r.ask.find((x) => x.name === 'Vintage').value, 'Yes');
  assert.match(applyRules(f('Vintage'), 'ebay', 'Denham Jeans').skipped[0].why, /решаете вы/);
  assert.deepEqual(r.skipped.map((x) => x.name), no);
  assert.deepEqual(r.ask.map((x) => x.name), yes);
  assert.equal(r.ask.find((x) => x.name === 'Personalize').value, 'No');
});

test('ответ ИИ: несколько значений', () => {
  const r = checkAnswer({ fields: [{ name: 'Features', value: 'pockets | Wings | Stretch', source: 'photo', reason: '' }] },
    [{ name: 'Features', multi: true, options: ['Pockets', 'Stretch'] }]);
  assert.equal(r[0].value, 'Pockets | Stretch');
});

test('Features: Comfort добавляется всегда, если сайт его предлагает', () => {
  const [rule] = applyRules(f('Features'), 'ebay').ask;
  const value = (answer, options, multi = true) => checkAnswer({ fields: answer ? [{ name: 'Features', value: answer, source: 'photo', reason: '' }] : [] },
    [{ ...rule, multi, options }])[0].value;
  const list = ['Pockets', 'Logo', 'Belt Loops', 'Comfort'];
  assert.equal(value('Pockets | Logo | Belt Loops', list), 'Comfort | Pockets | Logo | Belt Loops');
  assert.equal(value('Comfort | Logo', list), 'Comfort | Logo');
  assert.equal(value('', list), 'Comfort');
  assert.equal(value('Logo', ['Logo']), 'Logo');
  assert.equal(value('', ['Logo']), '');
  assert.equal(value('Logo', list, false), 'Logo');
});
