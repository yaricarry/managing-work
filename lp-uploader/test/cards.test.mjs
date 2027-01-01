import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, beforeEach, test } from 'node:test';
import { mockLaunch, mockPlain, settings } from './app-sites.mjs';
import { cardMode, fakeLook, sitePage } from './cards-mode.mjs';

const home = mkdtempSync(join(tmpdir(), 'lp-cards-'));
process.env.LP_HOME = home;
const { Engine } = await import('../app/engine.mjs');
const { chromeProfile } = await import('../src/paths.mjs');
let engine, events, hits, onReview;
beforeEach(() => {
  events = []; hits = []; onReview = null;
  for (const k of Object.keys(cardMode)) delete cardMode[k];
  cardMode.draft = [true, true, true];
  engine = new Engine({ launch: mockLaunch(chromeProfile, hits, { page: sitePage }), plain: mockPlain(chromeProfile), look: fakeLook, settings: { ...settings, groupWait: 1000 },
    emit: (n, d) => { events.push([n, d]); if (n === 'review' && d) setImmediate(() => onReview(d)); } });
});
afterEach(() => engine.close());
after(() => rmSync(home, { recursive: true, force: true }));
const results = () => engine.report.map((r) => `${r.sku}:${r.status}${r.status === 'failed' ? ` ${r.note}` : ''}`);

test('карточки: проверка, заполнение, ничего не сохранено', async () => {
  let seen;
  onReview = (d) => { seen = d; engine.approve(['A0175', 'A0166']); };
  await engine.start({ mode: 'card', skus: ['A0175', 'A0166'] });
  assert.deepEqual(seen.map((x) => [x.sku, x.line, x.photos.length, x.doubts]), [['A0175', 'джинсы Stone Island 40, 78, 20', 5, []], ['A0166', 'брюки Prada 41, 80, 19', 4, []]]);
  assert.match(seen[0].photos[0], /^data:image\/jpeg/);
  assert.deepEqual(results(), ['A0175:filled', 'A0166:filled']);
  assert.deepEqual(engine.report.flatMap((r) => [...r.need, ...r.check]), []);
  const tabs = engine.context.pages().filter((p) => /\/edit\//.test(p.url()));
  assert.equal(tabs.length, 2);
  assert.ok(engine.unfinished());
  assert.deepEqual(await Promise.all(['input_213', 'input_386', 'input_17'].map((n) => tabs[1].locator(`[name=${n}]`).inputValue())), ['31', '80', 'Gently Used.']);
  assert.equal(await tabs[0].locator('.uploadedImageItem').count(), 5);
  assert.ok(!hits.some((h) => /SAVED|PUBLISHED/.test(h)));
  assert.match(readFileSync(join(home, 'telegram.json'), 'utf8'), /web\.telegram\.org\/k\//);
});

test('карточки: не отмеченную не трогает, не черновик не заполняет', async () => {
  cardMode.unsure = ['A0166'];
  cardMode.draft = [false, true, true];
  onReview = (d) => {
    assert.match(d[1].doubts.join(), /не уверен/);
    assert.throws(() => engine.approve(['A0223']), /нет в проверке/);
    engine.approve(['A0175']);
  };
  await engine.start({ mode: 'card', skus: ['A0175', 'A0166', 'A9999'] });
  assert.equal(engine.report.find((r) => r.sku === 'A0166').status, 'rejected');
  assert.match(engine.report.find((r) => r.sku === 'A0175').note, /Draft/);
  assert.match(engine.report.find((r) => r.sku === 'A9999').note, /Нет в каталоге/);
  assert.equal(engine.openCards(), 0);
  assert.throws(() => engine.approve(['A0175']), /нечего/);
  // Повтор не читает Telegram заново
  cardMode.draft = [true, true, true];
  cardMode.calls = [];
  onReview = () => engine.approve(['A0175']);
  await engine.start({ mode: 'card', skus: ['A0175'] });
  assert.deepEqual(results(), ['A0175:filled']);
  assert.equal(cardMode.calls.length, 1);
});

test('карточки: отмена на проверке и закрытая группа', async () => {
  onReview = () => engine.stop();
  await engine.start({ mode: 'card', skus: ['A0175'] });
  assert.deepEqual(results(), ['A0175:stopped']);
  assert.equal(engine.openCards(), 0);
  await engine.context.close();
  cardMode.group = 'Мама';
  await assert.rejects(engine.start({ mode: 'card', skus: ['A0166'] }), /группу «Фотки на вещи»/);
});
