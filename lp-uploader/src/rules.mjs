// Правила: какие поля ИИ не заполняет. Проверяются кодом до запроса к ИИ:
// запрещённые поля он даже не видит. Чтобы изменить правило, поправьте список.

export const skipRules = [
  {
    why: 'замер уже есть в описании',
    fields: /\b(waist|inseam|outseam|rise|leg opening|thigh|knee|hem|chest|bust|shoulders?|(garment|jacket|coat|item|strap|insole) (length|width|height|depth|drop)|strap drop|neck size|heel height|measurements?|(lens|bridge|temple) (width|length|size|height)|weight)\b/i,
  },
  {
    why: 'не указано: состав не определяется по фото',
    fields: /\b(material|fabric|composition|lining|insole|outsole|fill|garment care|care)\b/i,
  },
  {
    why: 'не указано: нельзя утверждать без документов',
    fields: /\b(country|origin|year|vintage|decade|era|edition|authenticity|signed|provenance|rare|handmade|customi[sz]ed|personali[sz]ed)\b/i,
  },
  {
    why: 'не указано: код или артикул',
    fields: /\b(mpn|upc|ean|isbn|style code|model number|product line code|unit (type|quantity))\b/i,
  },
  {
    why: 'не указано: модель и коллекция',
    fields: /\b(model|product line|collection|season|character|theme|performance|activity)\b/i,
  },
];

// Особые указания: важнее запретов выше. best — выбрать ближайший вариант, а не оставлять пустым.
export const hints = [
  {
    platforms: ['grailed'],
    fields: /^country of origin$/i,
    hint: 'Look closely at every label and tag photo for "Made in ..." in any language. Answer with the English country name only if that text is readable there or in the description. Never infer it from the brand, and do not mistake a brand city or address for it.',
  },
  {
    platforms: ['grailed', 'ebay'],
    fields: /^style$/i,
    best: true,
    hint: 'Always answer: judge the cut, details and overall look in the photos and choose the one closest style, even when it is not written anywhere.',
  },
];

// Обязательные для публикации поля подчиняются тем же правилам.
// Пропущенные видны в отчёте с пометкой «нужно».
export function applyRules(fields, platform) {
  const ask = [];
  const skipped = [];
  for (const f of fields) {
    const special = hints.find((h) => h.platforms.includes(platform) && h.fields.test(f.name));
    const rule = !special && skipRules.find((r) => r.fields.test(f.name));
    if (rule) skipped.push({ ...f, why: rule.why });
    else ask.push(special ? { ...f, hint: special.hint, best: special.best } : f);
  }
  return { ask, skipped };
}
