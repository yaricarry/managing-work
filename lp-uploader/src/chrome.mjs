import { execFileSync, spawn } from 'node:child_process';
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

// Номер процесса Chrome, который сейчас работает с этим профилем, или 0.
// Замок хранит его в виде имя-компьютера-1234; по команде запуска убеждаемся, что это он.
export function profilePid(profile) {
  try {
    const pid = Number(readlinkSync(join(profile, 'SingletonLock')).match(/-(\d+)$/)?.[1]);
    const command = execFileSync('/bin/ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
    return command.includes(`--user-data-dir=${profile}`) ? pid : 0;
  } catch {
    return 0;
  }
}

export async function waitClosed(profile, timeout = 15_000) {
  const end = Date.now() + timeout;
  while (profilePid(profile)) {
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 200));
  }
  return true;
}

// Обычный Chrome для человека: тот же профиль, но никакого управления.
export async function openPlainChrome(profile, urls, { executablePath = chromePath(), extraArgs = [] } = {}) {
  const child = spawn(executablePath, [`--user-data-dir=${profile}`, '--no-first-run', ...extraArgs, ...urls], { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
  const end = Date.now() + 15_000;
  while (!profilePid(profile)) {
    if (Date.now() > end) throw new Error('Обычный Chrome не открылся.');
    await new Promise((r) => setTimeout(r, 200));
  }
}

// Просим Chrome закрыться, как при Cmd+Q
export async function closePlainChrome(profile) {
  const pid = profilePid(profile);
  if (!pid) return;
  process.kill(pid, 'SIGTERM');
  if (!(await waitClosed(profile))) throw new Error('Chrome не закрылся. Закройте его через Cmd+Q и повторите.');
}

// Управление идёт по закрытому каналу между приложением и Chrome. Порт не открывается,
// поэтому другие программы подключиться к этому окну не могут.
// Стандартные флаги Playwright отключены: они выключают расширения и связку ключей.
export async function launchChrome(profile, { executablePath = chromePath(), extraArgs = [] } = {}) {
  if (profilePid(profile)) throw new Error('Этот Chrome уже открыт. Закройте его через Cmd+Q и нажмите ещё раз.');
  return chromium.launchPersistentContext(profile, {
    executablePath,
    headless: false,
    viewport: null,
    ignoreDefaultArgs: true,
    args: [`--user-data-dir=${profile}`, '--remote-debugging-pipe', '--no-first-run', ...extraArgs, 'https://my.listperfectly.com'],
  });
}
