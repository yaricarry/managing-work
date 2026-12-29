import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// started   — Crosslist нажат, результат неизвестен: на площадке уже мог появиться черновик
// saved     — сохранение подтверждено
// unclear   — кнопка сохранения нажата, подтверждения нет
// Всё, что есть в журнале, повторно не загружается без --retry: так не появляются дубли.
export class Journal {
  constructor(file) {
    this.file = file;
    try {
      this.data = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') throw new Error(`Журнал ${file} не читается: ${e.message}`);
      this.data = {};
    }
  }
  get(sku, platform) {
    return this.data[sku]?.[platform];
  }
  set(sku, platform, status, note = '') {
    (this.data[sku] ??= {})[platform] = { status, note, at: new Date().toISOString() };
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2));
    renameSync(`${this.file}.tmp`, this.file);
  }
}
