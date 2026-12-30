// Рубашки с размером по вороту («Neck Size 16 in»). На eBay такого размера в Size нет, нужен буквенный.
// ИИ ищет букву на бирке или в таблице бренда, а код сверяет её с обычной таблицей.

const scale = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL'];
const words = { small: 'S', medium: 'M', large: 'L', 'x-large': 'XL', xxl: '2XL', xxxl: '3XL', xxxxl: '4XL' };
// «L», «XXL», «Large», «US L / EU 52-54» → номер на шкале; не буквенный размер → -1
export const letter = (text) => {
  const m = text.trim().match(/^(?:.* - |US |INT )?(x-large|small|medium|large|x{1,4}l|[2-4]xl|xs|s|m|l)(?=$|\s*\/)/i);
  return m ? scale.indexOf(words[m[1].toLowerCase()] ?? m[1].toUpperCase()) : -1;
};

export function neckSize(title) {
  const m = title.match(/\bneck(?:\s+size)?\s*:?\s*(\d{2}(?:[.,]\d+)?)(\s+[1-3]\/[24])?\s*(cm\b|in\b|["”])?/i)
    ?? (/\bshirt\b/i.test(title) && title.match(/\bsize\s+(\d{2}(?:[.,]\d+)?)(\s+[1-3]\/[24])?\s*(in\b|["”])/i));
  if (!m) return null;
  const [a, b] = (m[2] ?? '0/1').trim().split('/').map(Number);
  const n = Number(m[1].replace(',', '.')) + a / b;
  const cm = /cm/i.test(m[3] ?? '') || (!m[3] && n >= 30);
  // Верхние границы размеров: XS до 14 in, S до 15, M до 16, L до 17…
  const step = cm ? Math.ceil((n - 36) / 2) : Math.floor(n) - 13;
  return (cm ? n >= 34 && n <= 50 : n >= 13 && n < 21) ? { text: `${n} ${cm ? 'cm' : 'in'}`, step: Math.max(0, step) } : null;
}

const isSize = (field) => /^size( \(men'?s\))?$/i.test(field);
// LP вписал в Size размер ворота: такого варианта на eBay нет, его надо заменить
export const neckInstead = (field, value, title) => isSize(field) && Boolean(value) && letter(value) < 0 && Boolean(neckSize(title));
export const needsNeck = (field, title) => isSize(field) && Boolean(neckSize(title)) && !/\bwom[ae]n/i.test(title);

export function prepareNeck(f, title) {
  if (!needsNeck(f.name, title)) return f;
  const neck = neckSize(title);
  const options = f.options?.filter((o) => letter(o) >= 0);
  if (!options?.length) return f; // буквенных размеров в списке нет: решает обычное заполнение
  return {
    ...f, options, neck: neck.step, best: true,
    hint: `This shirt is sized by neck: ${neck.text}. First look for a printed letter size on the labels in the photos. If there is none, convert the neck size with this brand's own men's size chart when you know it; the usual conversion is ${scale[neck.step]}. Always answer.`,
  };
}

// Нет ответа или он дальше соседнего размера — берём обычную таблицу
export function settleNeck(f) {
  if (f.neck === undefined) return f;
  if (f.value && Math.abs(letter(f.value) - f.neck) <= 1) return f;
  const value = f.options.find((o) => letter(o) === f.neck) ?? '';
  return { ...f, value, reason: value ? 'по обычной таблице размеров ворота' : `размера ${scale[f.neck]} нет в списке сайта` };
}
