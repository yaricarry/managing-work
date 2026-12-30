import { platforms } from './config.mjs';

// Вещь: SKU, либо SKU=ID, либо SKU=ссылка на карточку LP.
export function parseArgs(argv) {
  const out = { items: [], only: Object.keys(platforms), retry: false, again: false, ai: true };
  for (const arg of argv) {
    if (arg === '--retry') out.retry = true;
    else if (arg === '--again') out.again = true;
    else if (arg === '--no-ai') out.ai = false;
    else if (arg.startsWith('--only=')) {
      out.only = arg.slice(7).toLowerCase().split(',');
      const bad = out.only.filter((p) => !Object.hasOwn(platforms, p));
      if (bad.length) throw new Error(`Неизвестная площадка: ${bad.join(', ')}`);
    } else if (arg.startsWith('--')) throw new Error(`Неизвестный параметр: ${arg}`);
    else
      for (const part of arg.split(',').map((s) => s.trim()).filter(Boolean)) {
        const eq = part.indexOf('=');
        const sku = eq < 0 ? part : part.slice(0, eq).trim();
        const ref = eq < 0 ? '' : part.slice(eq + 1).trim();
        const id = ref && (ref.match(/\/listings\/(?:view|edit)\/([\w-]+)/)?.[1] ?? ref);
        if (!sku || (id && !/^[\w-]+$/.test(id)) || (eq >= 0 && !id))
          throw new Error(`Не понимаю вещь: ${part}`);
        if (!out.items.some((i) => i.sku === sku)) out.items.push({ sku, id: id || null });
      }
  }
  if (out.again && !out.items.length) throw new Error('Для --again укажите SKU');
  return out;
}

// SKU должен совпасть целиком: A-12 не должен находиться внутри A-123.
export function skuPattern(sku) {
  const esc = sku.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}_-])${esc}(?![\\p{L}\\p{N}_-])`, 'iu');
}
