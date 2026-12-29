import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { fillMeasurements, parseMeasurements } from '../src/measurements.mjs';

test('замеры из описания: только однозначные сантиметры', () => {
  const p = (t) => Object.fromEntries(parseMeasurements(t));
  assert.deepEqual(p('Size: 32\nMeasurements:\nWaist: 40 cm\nKnee – 23,5 cm\nLeg Opening: 7 in / 18 cm\nFront Rise: 11 in\nSKU A0223'),
    { waist: 40, knee: 23.5, leg: 18 });
  assert.deepEqual(p('Measurements (cm):\nPit to pit: 55\nSleeve Length 60\nLength: 70-72 cm'), { chest: 55, sleeve: 60, length: null });
  assert.deepEqual(p('Waist: 40 cm\nWaist: 42 cm, Thigh: 28cm'), { waist: null, thigh: 28 });
  assert.deepEqual(p('Waist 32\nLength to the first hole: 90 cm'), { 'length to the first hole': 90 });
});

test('замеры в форме: включает см, заполненное и неизвестное не трогает', async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium' });
  try {
    const tab = await browser.newPage();
    const page = (works, waist = '') => `<button class="Button-module__primary___t UnitToggle-module__inches___A" id="i">IN</button>
      <button class="Button-module__secondary___P UnitToggle-module__centimeters___w" id="c" onclick="${works ? "c.className=c.className.replace('secondary','primary')" : ''}">CM</button>
      ${[['Waist', waist], ['Rise', ''], ['Knee', ''], ['Hips', '']].map(([n, v]) => `<div><p>${n}</p><div><input class="MeasurementInput-module__input___D" value="${v}"><span>CM</span></div></div>`).join('')}`;
    const text = 'Waist: 40 cm\nFront Rise: 27 cm\nKnee: 23,5 cm';
    const got = async () => tab.locator('input').evaluateAll((e) => e.map((x) => x.value));
    await tab.setContent(page(true));
    const rows = await fillMeasurements(tab, text);
    assert.deepEqual(rows.map((r) => r.status), ['filled', 'filled', 'filled', 'empty']);
    assert.deepEqual(await got(), ['40', '27', '23.5', '']);
    await tab.setContent(page(false)); // дюймы не переключились: ничего не пишем
    assert.match((await fillMeasurements(tab, text))[0].why, /сантиметры/);
    assert.deepEqual(await got(), ['', '', '', '']);
    await tab.setContent(page(true, '16')); // в форме уже есть дюймы: единицы не меняем
    await fillMeasurements(tab, text);
    assert.deepEqual(await got(), ['16', '', '', '']);
    await tab.setContent('<p>Blazer</p>');
    assert.deepEqual(await fillMeasurements(tab, text), []);
  } finally {
    await browser.close();
  }
});
