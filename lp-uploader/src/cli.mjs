import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { parseArgs } from './args.mjs';
import { platforms, settings } from './config.mjs';
import { expandFields, listFields } from './fields.mjs';
import { passCondition } from './condition.mjs';
import { fillForm } from './fill.mjs';
import { Linker } from './link.mjs';
import { readMenus } from './menus.mjs';
import { applyRules } from './rules.mjs';
import { Journal } from './journal.mjs';
import { inspect, Uploader } from './uploader.mjs';

const dataDir = fileURLToPath(new URL('../data', import.meta.url));
const journalFile = join(dataDir, 'journal.json');

function chromePath() {
  const env = process.env;
  const list = {
    win32: [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]
      .filter(Boolean).map((d) => join(d, 'Google/Chrome/Application/chrome.exe')),
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    linux: ['/usr/bin/google-chrome', '/usr/bin/chromium'],
  }[process.platform] ?? [];
  const found = [env.CHROME_PATH, ...list].find((p) => p && existsSync(p));
  if (!found) throw new Error('Не нашёл Chrome. Укажите путь к нему в переменной CHROME_PATH.');
  return found;
}

async function connect() {
  const browser = await chromium.connectOverCDP(settings.cdpUrl).catch(() => {
    throw new Error('Рабочий Chrome не запущен. Сначала выполните: npm run chrome');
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

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'chrome') {
    spawn(chromePath(), [
      `--remote-debugging-port=${new URL(settings.cdpUrl).port}`,
      `--user-data-dir=${join(homedir(), '.lp-uploader-chrome')}`,
      '--no-first-run',
      'https://my.listperfectly.com',
    ], { detached: true, stdio: 'ignore' }).unref();
    console.log('Открываю рабочий Chrome. Первый раз: установите расширение List Perfectly и войдите в LP, eBay и Grailed.');
  } else if (cmd === 'inspect') {
    const result = await inspect(await connect());
    if (!result.length) throw new Error('Нет открытых вкладок LP, eBay или Grailed.');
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
  } else throw new Error('Команды: chrome, inspect, menus, fields, fill, check, upload, link, status');
}

// process.exit отключает нас от Chrome, не закрывая его.
main().then(
  () => process.exit(process.exitCode),
  (e) => {
    console.error(`Ошибка: ${e.message}`);
    process.exit(1);
  },
);
