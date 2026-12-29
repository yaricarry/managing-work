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

test('особые указания: страна только на Grailed, Style не остаётся пустым', () => {
  const g = applyRules(f('Country of origin', 'Style', 'Material'), 'grailed');
  assert.deepEqual(g.ask.map((x) => x.name), ['Country of origin', 'Style']);
  assert.ok(g.ask.every((x) => x.hint));
  assert.deepEqual(applyRules(f('Country of Origin', 'Style'), 'ebay').ask.map((x) => x.name), ['Style']);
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
