import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { parseArgs } from './args.mjs';
import { suggest } from './ai.mjs';
import { platforms, settings } from './config.mjs';
import { readForm } from './fields.mjs';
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
    mkdirSync(dataDir, { recursive: true });
    const file = join(dataDir, `inspect-${Date.now()}.json`);
    writeFileSync(file, JSON.stringify(result, null, 1));
    console.log(`Готово: ${file}`);
  } else if (cmd === 'status') {
    const rows = Object.entries(new Journal(journalFile).data).flatMap(([sku, ps]) =>
      Object.entries(ps).map(([platform, v]) => ({ sku, platform, ...v })));
    console.table(rows);
  } else if (cmd === 'check' || cmd === 'upload') {
    const { items, only, retry } = parseArgs(rest);
    if (!items.length) throw new Error(`Укажите SKU: npm run ${cmd} -- SKU1 SKU2`);
    const journal = new Journal(journalFile);
    const report = await new Uploader(await connect(), journal).run(items, { only, retry, checkOnly: cmd === 'check' });
    console.log('\nИтог:');
    console.table(report);
    if (report.some((r) => r.status === 'failed' || r.status === 'unclear')) process.exitCode = 1;
  } else if (cmd === 'suggest') {
    // Предложения ИИ по открытым формам. На сайтах ничего не меняет.
    const pages = (await connect()).pages();
    let forms = 0;
    for (const [name, p] of Object.entries(platforms))
      for (const tab of pages) {
        if (!URL.canParse(tab.url())) continue;
        const u = new URL(tab.url());
        if (!p.hosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`)) || !p.formUrl.test(u.pathname)) continue;
        forms++;
        const form = await readForm(tab, name);
        const { ask, skipped } = applyRules(form.fields);
        console.log(`\n${p.label}: «${form.title}», фото: ${form.photoUrls.length}. ИИ смотрит вещь, это может занять пару минут…`);
        const answers = await suggest({ ...form, platform: p.label, fields: ask });
        const need = (f) => (f.required ? 'да' : '');
        console.table([
          ...answers.map((f) => ({ поле: f.name, 'нужно для публикации': need(f), значение: f.value || '—', почему: f.reason })),
          ...skipped.map((f) => ({ поле: f.name, 'нужно для публикации': need(f), значение: '(по правилу)', почему: f.why })),
        ]);
      }
    if (!forms) throw new Error('Нет открытых форм eBay или Grailed. Откройте черновик в рабочем Chrome.');
  } else throw new Error('Команды: chrome, inspect, suggest, check, upload, status');
}

// process.exit отключает нас от Chrome, не закрывая его.
main().then(
  () => process.exit(),
  (e) => {
    console.error(`Ошибка: ${e.message}`);
    process.exit(1);
  },
);
