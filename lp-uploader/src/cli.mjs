import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { parseArgs } from './args.mjs';
import { parseLine } from './batch.mjs';
import { describe, fillCard, photoFiles, planCard, preparePhotos, readCard } from './card.mjs';
import { chromePath } from './chrome.mjs';
import { platforms, settings } from './config.mjs';
import { expandFields, listFields } from './fields.mjs';
import { passCondition } from './condition.mjs';
import { fillForm } from './fill.mjs';
import { fitPhotos, groupPhotos } from './group.mjs';
import { Linker } from './link.mjs';
import { readMenus } from './menus.mjs';
import { applyRules } from './rules.mjs';
import { Journal } from './journal.mjs';
import { adoptOldJournal, chromeProfile, home, journalFile } from './paths.mjs';
import { downloadPhotos, pickItem, readBatch, telegramTab } from './tgphotos.mjs';
import { inspect, Uploader } from './uploader.mjs';

const dataDir = fileURLToPath(new URL('../data', import.meta.url));
adoptOldJournal();

async function connect() {
  const browser = await chromium.connectOverCDP(settings.cdpUrl).catch(() => {
    throw new Error('Рабочий Chrome не запущен. Сначала выполните: npm run chrome (если открыто приложение «Заливка», закройте его)');
  });
  return browser.contexts()[0];
}

// Открытые в рабочем Chrome формы черновиков eBay и Grailed
async function openForms() {
  const pages = (await connect()).pages();
  const forms = Object.entries(platforms).flatMap(([name, p]) =>
    pages.filter((tab) => {
      if (!URL.canParse(tab.url())) return false;
      const u = new URL(tab.url());
      return p.hosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`)) && p.formUrl.test(u.pathname);
    }).map((tab) => ({ name, p, tab })));
  if (!forms.length) throw new Error('Нет открытых форм eBay или Grailed. Откройте черновик в рабочем Chrome.');
  return forms;
}

function saveData(prefix, data) {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, `${prefix}-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(data, null, 1));
  console.log(`Готово: ${file}`);
}

const linkText = { linked: 'привязано', already: 'уже было', not_found: 'не найдено', conflict: 'ДРУГОЙ НОМЕР', unclear: 'ПРОВЕРЬТЕ', failed: 'ошибка' };
const statusText = { filled: 'заполнено', empty: 'пусто', rule: 'пусто по правилу', check: 'ПРОВЕРЬТЕ', same: 'уже стоит' };

async function fill(tab, name) {
  const { rows, error, debug } = await fillForm(tab, name, { label: platforms[name].label, log: console.log });
  if (rows.length) console.table(rows.map((r) => ({
    поле: r.field, итог: statusText[r.status], значение: r.value, нужно: r.required ? 'да' : '', почему: r.why })));
  if (debug) saveData('debug', debug);
  const missing = rows.filter((r) => r.required && !r.value).map((r) => r.field);
  const n = (s) => rows.filter((r) => r.status === s).length;
  return `заполнено полей: ${n('filled')}${n('check') ? `, проверить: ${n('check')}` : ''}${missing.length ? `, заполните сами: ${missing.join(', ')}` : ''}${error ? `, остановился: ${error}` : ''}`;
}

// Одна карточка LP из папки с фото. Форма остаётся открытой и не сохраняется.
async function card(sku, folder, text) {
  if (!sku || !folder) throw new Error('Нужны артикул и папка с фото: npm run card -- A0181 "папка" "кожанка G-Star Raw 44, 54.5, 39, 63"');
  const { items: [item] } = parseArgs([sku]);
  const line = text ? parseLine(text.normalize('NFC')) : null;
  if (text && !line) throw new Error(`Не понимаю строку замеров: ${text}`);
  const files = await photoFiles(folder);
  const fit = fitPhotos(files.map((_, i) => i + 1));
  if (fit.left.length) console.log(`LP берёт 24 фото. Не войдут: ${fit.left.map((n) => basename(files[n - 1])).join(', ')}`);
  const context = await connect();
  const linker = new Linker(context, new Journal(journalFile));
  const dir = mkdtempSync(join(tmpdir(), 'lp-card-'));
  try {
    console.log('Готовлю фото…');
    const photos = await preparePhotos(context, fit.photos.map((n) => files[n - 1]), dir);
    const page = await context.newPage();
    const id = item.id ?? (await linker.uploader.findInCatalog(page, item.sku)).id;
    await linker.openEdit(page, id, item.sku);
    const { title } = await readCard(page, item.sku);
    console.log(`${item.sku}: «${title}», фото: ${photos.length}. ИИ смотрит фото, это займёт пару минут…`);
    const ai = await describe({ title, photos: photos.map((p) => basename(p)), dir });
    const rows = await fillCard(page, planCard({ title, sku: item.sku, line, ai }), photos, { log: console.log });
    console.log('\nИтог:');
    console.table(rows.map((r) => ({ поле: r.field, итог: r.status, значение: r.value.replace(/\n/g, ' / ') })));
    console.log('Карточка открыта в рабочем Chrome и НЕ сохранена. Проверьте её и нажмите Save & Close сами.');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Фото одной вещи: Telegram → Загрузки/<артикул>
async function photos(...args) {
  const [sku, text] = args.filter((a) => a !== '--again');
  if (!sku) throw new Error('Укажите артикул: npm run photos -- A0181 "строка с замерами"');
  const { items: [item] } = parseArgs([sku]);
  const line = text ? parseLine(text.normalize('NFC')) : null;
  if (text && !line) throw new Error(`Не понимаю строку замеров: ${text}`);
  const context = await connect();
  const tab = telegramTab(context);
  const folder = join(homedir(), 'Downloads', item.sku);
  const finish = async (chosen, lineText) => {
    await tab.bringToFront();
    await downloadPhotos(tab, chosen, folder, { log: console.log });
    if (process.platform === 'darwin') spawn('open', [folder], { stdio: 'ignore' });
    console.log(`\nГотово: ${folder}\nПроверьте, что там только эта вещь и первым стоит главное фото. Затем:\nnpm run card -- ${item.sku} ~/Downloads/${item.sku} "${lineText}"`);
  };
  // Выбор ИИ запоминаем: если скачивание сорвалось, повтор обходится без него
  const memory = join(home, 'photos.json');
  const saved = existsSync(memory) ? JSON.parse(readFileSync(memory, 'utf8')) : {};
  const old = saved[item.sku];
  if (old && !args.includes('--again') && (!line || old.line === line.line)) {
    console.log(`Беру прошлый выбор ИИ: ${old.chosen.length} фото, с ${old.chosen[0].name} по ${old.chosen.at(-1).name}. Выбрать заново: добавьте --again`);
    return finish(old.chosen, old.line);
  }
  const page = await context.newPage();
  const { title } = await new Uploader(context, new Journal(journalFile)).findInCatalog(page, item.sku);
  await page.close();
  await tab.bringToFront();
  console.log(`${item.sku}: «${title}». Листаю Telegram, не трогайте Chrome…`);
  const batch = await readBatch(tab, { title, line, log: console.log });
  console.log(`Фото в партии: ${batch.photos.length}. ИИ делит их на вещи, это займёт пару минут…`);
  const groups = await groupPhotos(context, { thumbs: batch.photos.map((p) => p.thumb), lines: batch.lines, drafts: [{ sku: item.sku, title }] });
  const mine = pickItem(groups, { sku: item.sku, target: batch.target });
  const chosen = mine.photos.map((n) => batch.photos[n - 1]);
  console.log(`Вещей на фото: ${groups.length}, строк в списке: ${batch.lines.length}. ${item.sku}: ${mine.seen}`);
  console.log(`Фото: ${chosen.length}, с ${chosen[0].name} по ${chosen.at(-1).name}${mine.left.length ? `. LP берёт 24, не войдут: ${mine.left.map((n) => batch.photos[n - 1].name).join(', ')}` : ''}`);
  if (mine.doubts.length) console.log(`ПРОВЕРЬТЕ: ${mine.doubts.join('; ')}`);
  saved[item.sku] = { line: batch.target.line, chosen: chosen.map(({ mid, name }) => ({ mid, name })) };
  writeFileSync(memory, JSON.stringify(saved), { mode: 0o600 });
  await finish(chosen, batch.target.line);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'chrome') {
    spawn(chromePath(), [
      `--remote-debugging-port=${new URL(settings.cdpUrl).port}`,
      `--user-data-dir=${chromeProfile}`,
      '--no-first-run',
      'https://my.listperfectly.com',
    ], { detached: true, stdio: 'ignore' }).unref();
    console.log('Открываю рабочий Chrome. Первый раз: установите расширение List Perfectly и войдите в LP, eBay и Grailed.');
  } else if (cmd === 'inspect') {
    const result = await inspect(await connect());
    if (!result.length) throw new Error('Нет открытых вкладок LP, eBay, Grailed или Telegram.');
    saveData('inspect', result);
  } else if (cmd === 'menus') {
    const result = [];
    for (const { name, p, tab } of await openForms()) {
      console.log(`${p.label}: раскрываю списки, не трогайте Chrome…`);
      const r = await readMenus(tab, name, { log: console.log });
      if (!r.unchanged) console.log(`  Внимание: подписи полей ${p.label} изменились. Не сохраняйте черновик, пока не проверите.`);
      result.push(r);
    }
    saveData('menus', result);
  } else if (cmd === 'fields') {
    // Все поля открытых форм и что с ними делает скрипт. ИИ не вызывается.
    const result = [];
    for (const { name, tab } of await openForms()) {
      await tab.bringToFront();
      await expandFields(tab, name);
      const form = await listFields(tab, name);
      const title = await tab.locator(platforms[name].title).first().inputValue();
      const fields = form.fields.map((f) => ({ ...f, rule: f.kind === 'замер' ? '' : applyRules([f], name, title).skipped[0]?.why ?? '' }));
      result.push({ platform: name, category: form.category, lists: form.lists, fields });
      console.log(`\n${platforms[name].label}, категория: ${form.category || 'не выбрана'}, полей: ${fields.length}, из них замеров: ${fields.filter((f) => f.kind === 'замер').length}`);
      console.table(fields.map((f) => ({
        поле: f.name, обязательное: f.required ? 'да' : '', сейчас: f.filled ? 'заполнено' : 'пусто',
        'если пусто': f.rule ? `не трогать: ${f.rule}` : { список: 'заполняет ИИ', 'Yes / No': applyRules([f], name, title).ask[0]?.value ? `всегда ${applyRules([f], name, title).ask[0].value}` : 'заполняет ИИ', замер: 'число из описания' }[f.kind] ?? 'вручную' })));
    }
    saveData('fields', result);
  } else if (cmd === 'status') {
    const rows = Object.entries(new Journal(journalFile).data).flatMap(([sku, ps]) =>
      Object.entries(ps).map(([platform, v]) => ({ sku, platform, ...v })));
    console.table(rows);
  } else if (cmd === 'check' || cmd === 'upload') {
    const { items, only, retry, again, ai } = parseArgs(rest);
    if (!items.length) throw new Error(`Укажите SKU: npm run ${cmd} -- SKU1 SKU2`);
    const journal = new Journal(journalFile);
    const report = await new Uploader(await connect(), journal, { fill: ai ? fill : null }).run(items, { only, retry, again, checkOnly: cmd === 'check' });
    console.log('\nИтог:');
    console.table(report);
    if (report.some((r) => r.status === 'failed' || r.status === 'unclear')) process.exitCode = 1;
  } else if (cmd === 'link') {
    // После публикации: номера объявлений eBay и Grailed вписать в карточки LP
    const { items, only } = parseArgs(rest);
    if (!items.length) throw new Error('Укажите SKU: npm run link -- SKU1 SKU2');
    const linker = new Linker(await connect(), new Journal(journalFile));
    const report = await linker.run(items, { only });
    console.log('\nИтог:');
    console.table(report.map((r) => ({ SKU: r.sku, площадка: platforms[r.platform].label, итог: linkText[r.status], подробно: r.note })));
    if (linker.debug) saveData('debug', linker.debug);
    if (report.some((r) => !['linked', 'already'].includes(r.status))) process.exitCode = 1;
  } else if (cmd === 'photos') {
    await photos(...rest);
  } else if (cmd === 'card') {
    await card(...rest);
  } else if (cmd === 'fill') {
    // Открытые формы: заполнить пустое и ничего не сохранять
    for (const { name, tab } of await openForms()) {
      const title = await tab.locator(platforms[name].title).first().inputValue({ timeout: 2000 }).catch(() => '');
      console.log(`\n${platforms[name].label}: «${title}»`);
      try {
        await tab.bringToFront();
        const condition = platforms[name].conditionDialog ? await passCondition(tab) : '';
        if (condition) console.log(`Закрыл окно Item condition, состояние: ${condition}`);
        console.log(`${platforms[name].label}: ${await fill(tab, name)}. Черновик не сохранён.`);
      } catch (e) {
        // Сбой в одной вкладке не мешает остальным
        console.log(`${platforms[name].label}: ${e.message.split('\n')[0]}`);
        process.exitCode = 1;
      }
    }
  } else throw new Error('Команды: chrome, inspect, menus, fields, fill, photos, card, check, upload, link, status');
}

// process.exit отключает нас от Chrome, не закрывая его.
main().then(
  () => process.exit(process.exitCode),
  (e) => {
    console.error(`Ошибка: ${e.message}`);
    process.exit(1);
  },
);
