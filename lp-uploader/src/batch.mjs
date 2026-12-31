// Список замеров из Telegram: «кожанка G-Star Raw 44, 54.5, 39, 63», по строке на вещь, без артикулов.
const labels = {
  top: ['Chest', 'Length', 'Shoulders', 'Sleeve Length'],
  raglan: ['Chest', 'Length', 'Sleeve Length'],
  sleeveless: ['Chest', 'Length', 'Shoulders'],
  pants: ['Waist', 'Inseam', 'Leg Opening', 'Front Rise', 'Thigh', 'Knee'],
  shorts: ['Waist', 'Inseam', 'Leg Opening', 'Front Rise', 'Thigh'],
  skirt: ['Waist', 'Length', 'Hem Width'],
  bag: ['Height', 'Width', 'Depth', 'Strap Drop'],
  belt: ['Length to the first hole', 'Length to the last hole'],
};
// Порядок важен: «безрукавка» раньше «куртки», «шорты» раньше «джинсов»
const kinds = [
  ['sleeveless', /^(жилет|безрукавк|майк|топ$)/, /\b(vest|gilet|tank|sleeveless)\b/i],
  ['shorts', /^шорт/, /\bshorts\b/i],
  ['skirt', /^юбк/, /\bskirt\b/i],
  ['bag', /^(сумк|рюкзак|клатч|шоппер)/, /\b(bag|backpack|tote|clutch)\b/i],
  ['belt', /^(ремень|ремн|пояс)/, /\bbelt\b/i],
  ['shoes', /^(обувь|кроссовк|кеды|ботинк|туфл|сапог|сапож|лофер|сандал|мокасин)/, /\b(shoes|sneakers|boots|loafers|sandals|heels|moccasins)\b/i],
  ['pants', /^(джинс|брюк|штан|чинос|карго|леггинс)/, /\b(jeans|pants|trousers|chinos?|denim|cargos?|leggings|selvedge)\b/i],
  ['top', /^(куртк|кардиган|свитер|свитшот|пуховик|кожанк|ветровк|пиджак|пальто|плащ|парк|худи|толстовк|рубашк|футболк|лонгслив|поло|джемпер|пуловер|кофт|бомбер|блуз|платье|олимпийк|дублёнк|дубленк|жакет|блейзер)/,
    /\b(jacket|cardigan|sweater|sweatshirt|coat|parka|blazer|hoodie|shirt|t-shirt|tee|polo|jumper|pullover|bomber|blouse|dress|windbreaker|puffer|knit)\b/i],
];
export const titleKind = (title) => kinds.find(([, , en]) => en.test(title))?.[0] ?? '';

export function parseLine(line) {
  const m = line.trim().match(/^(\p{L}[\p{L}-]*)(.*?)[\s:–-]+((?:\d+(?:[.,]\d+)?|[-–—])(?:\s*[,;]\s+(?:\d+(?:[.,]\d+)?|[-–—]))*)\s*$/u);
  if (!m) return null;
  const kind = kinds.find(([, ru]) => ru.test(m[1].toLowerCase()))?.[0];
  if (!kind) return null;
  const values = m[3].split(/[,;]\s+/).map((v) => (/\d/.test(v) ? v.trim().replace(',', '.') : ''));
  const item = { line: line.trim(), kind, brand: m[2].trim(), values };
  let names = labels[kind === 'top' && values.length === 3 ? 'raglan' : kind];
  // Количество не сходится: не угадываем, спрашиваем человека
  if (!names || values.length > names.length || (/^(top|sleeveless|bag|belt)$/.test(kind) && values.length < Math.min(3, names.length))) return { ...item, ask: true };
  return { ...item, sizes: values.map((v, i) => [names[i], v]).filter(([, v]) => v) };
}
export const parseList = (text) => text.split('\n').map(parseLine).filter(Boolean);

const words = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\d]+/gu) ?? [];
// Строка для карточки LP: бренд целиком есть в названии и вид вещи тот же. Если подходят две, не выбираем.
export function findLine(title, lines) {
  const t = words(title);
  const kind = titleKind(title);
  const fit = lines.filter((l) => l.brand && words(l.brand).every((w) => t.includes(w)) && (!kind || l.kind === kind));
  const longest = Math.max(...fit.map((l) => words(l.brand).length));
  const best = fit.filter((l) => words(l.brand).length === longest);
  return best.length === 1 ? best[0] : null;
}
