import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { parseArgs } from './args.mjs';
import { settings } from './config.mjs';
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
  } else throw new Error('Команды: chrome, inspect, check, upload, status');
}

// process.exit отключает нас от Chrome, не закрывая его.
main().then(
  () => process.exit(),
  (e) => {
    console.error(`Ошибка: ${e.message}`);
    process.exit(1);
  },
);
