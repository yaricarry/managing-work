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

// Обязательные для публикации поля подчиняются тем же правилам.
// Пропущенные видны в отчёте с пометкой «нужно для публикации».
export function applyRules(fields) {
  const ask = [];
  const skipped = [];
  for (const f of fields) {
    const rule = skipRules.find((r) => r.fields.test(f.name));
    if (rule) skipped.push({ ...f, why: rule.why });
    else ask.push(f);
  }
  return { ask, skipped };
}
