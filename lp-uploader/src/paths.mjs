import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Журнал один и для терминала, и для приложения: иначе они не знали бы о загрузках друг друга и делали дубли.
export const home = process.env.LP_HOME ?? join(homedir(), '.lp-uploader');
export const chromeProfile = join(process.env.LP_HOME ?? homedir(), '.lp-uploader-chrome');
export const journalFile = join(home, 'journal.json');

// Прежний журнал лежал в папке скрипта, в data/. Переносим один раз, старый файл не удаляем.
export function adoptOldJournal(old = fileURLToPath(new URL('../data/journal.json', import.meta.url))) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  if (existsSync(journalFile) || !existsSync(old)) return false;
  copyFileSync(old, journalFile);
  return true;
}
