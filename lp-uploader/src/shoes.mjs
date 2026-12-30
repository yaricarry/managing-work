// Размер обуви. Размер из названия переносим как есть, остальные системы ИИ берёт с бирки
// или из таблицы бренда, а код сверяет ответ с обычной таблицей и не пускает явную ошибку.

const sizeField = /^(US|UK|EU)\b.*\bshoe size\b/i;
const limits = { EU: [34, 50], US: [4, 17], UK: [2, 16] };
const half = (n) => Math.round(n * 2) / 2;

// «40 2/3» → 40.67
const number = (text) => {
  const m = String(text ?? '').match(/(\d{1,2})(?:[.,](\d+))?(?:\s+([12])\/3)?/);
  return m ? Number(`${m[1]}.${m[2] ?? 0}`) + (m[3] ? Number(m[3]) / 3 : 0) : null;
};
const near = (a, b, d = 0.05) => a !== null && b !== null && Math.abs(a - b) <= d;

export const shoeSystem = (field) => field.match(sizeField)?.[1].toUpperCase() ?? '';

// LP вписывает в US Shoe Size европейский размер («EU 36»). Такое значение надо заменить.
export const wrongSystem = (field, value) => {
  const own = shoeSystem(field);
  const other = value.trim().match(/^(US|UK|EU)R?\b/i)?.[1].toUpperCase();
  if (own && !other && own !== 'EU') return number(value) >= limits.EU[0]; // «36» без пометки в поле US или UK
  return Boolean(own && other && own !== other);
};

export function titleSize(title) {
  const m = title.match(/\b(EU|US|UK)R?\s*(\d{1,2}(?:[.,]\d)?(?:\s+[12]\/3)?)(?![\d.,/])/i);
  const bare = !m && title.match(/\bsize\s+(\d{2}(?:[.,]5)?(?:\s+[12]\/3)?)(?![\d.,/])/i);
  const system = m ? m[1].toUpperCase() : 'EU';
  const text = (m?.[2] ?? bare?.[1] ?? '').replace(',', '.');
  const n = number(text);
  return n !== null && n >= limits[system][0] && n <= limits[system][1] ? { system, text, n } : null;
}

const gender = (text) => (/\b(women|ladies|female)/i.test(text) ? 'women' : /\bmen/i.test(text) ? 'men' : '');

// Обычная таблица для взрослой обуви. У брендов бывает отличие до полутора размеров.
export function convert(size, to, who) {
  if (!size || !who) return null;
  const w = who === 'women';
  const eu = size.n + { EU: 0, US: w ? 30 : 33, UK: w ? 33 : 34 }[size.system];
  const n = half(eu - { EU: 0, US: w ? 30 : 33, UK: w ? 33 : 34 }[to]);
  return n >= limits[to][0] && n <= limits[to][1] ? n : null;
}

// Вариант сайта с этим числом: «5.5», «EU 36», «36». Без полного списка — само число.
const option = (f, n, text = String(n)) => {
  if (!f.options) return text;
  const fit = f.options.filter((o) => (o.match(/\d+(?:[.,]\d+)?(?:\s+[12]\/3)?/g) ?? []).length === 1 && near(number(o), n));
  return fit.find((o) => o === text) ?? fit[0] ?? '';
};

// Поле показывает именно этот размер: «6», «US 6», «Regular - 6», но не «EU 36» и не «6 (+1)»
export const showsSize = (field, text, value) =>
  !/\(\+\d/.test(text) && !wrongSystem(field, text) && near(number(text), number(value));

// Готовит поле размера: либо сразу значение из названия, либо вопрос для ИИ.
export function prepareSize(f, { title, department = '' }) {
  const system = shoeSystem(f.name);
  if (!system) return f;
  const size = titleSize(title);
  if (size?.system === system) {
    const value = option(f, size.n, size.text);
    if (value) return { ...f, value, reason: 'размер из названия' };
  }
  const who = gender(title) || gender(department);
  const usual = convert(size, system, who);
  return {
    ...f, usual, best: usual !== null, sized: true,
    hint: `Shoe size in the ${system} system${who ? `, ${who}'s` : ''}. First look for a printed ${system} size on the tongue, insole, sole or box in the photos. ${
      usual === null ? 'Answer only if it is printed there or written in the text.'
        : `If it is not printed, convert ${size.system} ${size.text} with this brand's own size chart when you know it; the usual conversion is ${usual}. Always answer.`}`,
  };
}

// Ответ ИИ, далёкий от обычной таблицы, или отсутствие ответа заменяем размером из таблицы.
export function settleSize(f) {
  if (!f.sized || f.usual === null) return f;
  if (f.value && near(number(f.value), f.usual, 1.5)) return f;
  const value = option(f, f.usual);
  return { ...f, value, reason: value ? 'по обычной таблице размеров' : `размера ${f.usual} нет в списке сайта` };
}
