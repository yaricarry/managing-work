// Собирает «Заливка.app» на этом Mac и кладёт её в ~/Applications.
// Программа нигде не публикуется и подписывается только для этого компьютера.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses';
import { packager } from '@electron/packager';
import { adoptOldJournal } from '../src/paths.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const id = 'com.lp-uploader.zalivka';

export async function build({ platform = process.platform, arch = process.arch, out }) {
  const [dir] = await packager({
    dir: root, out, platform, arch, asar: true, prune: true, quiet: true, overwrite: true,
    name: 'Zalivka', appBundleId: id, appVersion: '1.0.0', icon: join(root, 'app/icon.icns'),
    ignore: [/^\/(data|test|scripts|README\.md|\.gitignore)($|\/)/, /^\/app\/mockup\.html$/],
  });
  const app = platform === 'darwin' ? join(dir, 'Zalivka.app') : dir;
  // Закрываем способы заставить программу выполнить чужой код
  await flipFuses(platform === 'darwin' ? app : join(dir, 'Zalivka'), {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: platform === 'darwin',
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });
  return app;
}

const running = () => {
  try {
    execFileSync('/usr/bin/pgrep', ['-x', 'Zalivka']);
    return true;
  } catch {
    return false;
  }
};

async function install() {
  if (process.platform !== 'darwin') throw new Error('Установка рассчитана на Mac.');
  if (running()) throw new Error('«Заливка» сейчас открыта. Закройте её через Cmd+Q и повторите команду.');
  if (adoptOldJournal()) console.log('Перенёс память о прошлых загрузках.');
  console.log('Собираю приложение, это займёт пару минут…');
  const out = mkdtempSync(join(tmpdir(), 'zalivka-'));
  try {
    const app = await build({ out });
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'pipe' });
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'pipe' });
    const target = join(homedir(), 'Applications', 'Zalivka.app');
    if (existsSync(target)) {
      const old = execFileSync('/usr/bin/defaults', ['read', join(target, 'Contents/Info'), 'CFBundleIdentifier'], { encoding: 'utf8' }).trim();
      if (old !== id) throw new Error(`В папке ${target} лежит другая программа. Ничего не заменяю.`);
      rmSync(target, { recursive: true });
    }
    mkdirSync(join(homedir(), 'Applications'), { recursive: true });
    execFileSync('/usr/bin/ditto', [app, target]);
    execFileSync('/usr/bin/open', [target]);
    console.log(`Готово: ${target}\nПриложение открыто. Чтобы оно осталось в Dock, нажмите на его значок правой кнопкой → Параметры → Оставить в Dock.`);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  install().catch((e) => {
    console.error(`Ошибка: ${e.message}`);
    process.exit(1);
  });
