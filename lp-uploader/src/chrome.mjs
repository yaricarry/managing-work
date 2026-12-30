import { existsSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

export function chromePath() {
  const env = process.env;
  const list = {
    win32: [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]
      .filter(Boolean).map((d) => join(d, 'Google/Chrome/Application/chrome.exe')),
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    linux: ['/usr/bin/google-chrome', '/usr/bin/chromium'],
  }[process.platform] ?? [];
  const found = [env.CHROME_PATH, ...list].find((p) => p && existsSync(p));
  if (!found) throw new Error('Не нашёл Google Chrome в папке «Программы».');
  return found;
}

// Chrome с этим профилем уже работает? Замок хранит номер процесса: имя-компьютера-1234
function profileBusy(profile) {
  try {
    const pid = Number(readlinkSync(join(profile, 'SingletonLock')).match(/-(\d+)$/)?.[1]);
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// Управление идёт по закрытому каналу между приложением и Chrome. Порт не открывается,
// поэтому другие программы подключиться к этому окну не могут.
// Стандартные флаги Playwright отключены: они выключают расширения и связку ключей.
export async function launchChrome(profile, { executablePath = chromePath(), extraArgs = [] } = {}) {
  if (profileBusy(profile))
    throw new Error('Рабочий Chrome уже открыт из терминала. Закройте его через Cmd+Q и нажмите ещё раз.');
  return chromium.launchPersistentContext(profile, {
    executablePath,
    headless: false,
    viewport: null,
    ignoreDefaultArgs: true,
    args: [`--user-data-dir=${profile}`, '--remote-debugging-pipe', '--no-first-run', ...extraArgs, 'https://my.listperfectly.com'],
  });
}
