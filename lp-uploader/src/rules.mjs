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
    fields: /\b(country|origin|year|vintage|decade|era|edition|authenticity|signed|provenance|rare|handmade|customi[sz]ed|personali[sz](ed|e|ation)|personalization instructions)\b/i,
  },
  {
    why: 'никогда не заполняем',
    fields: /\bprop(osition)? 65\b/i,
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
// always — добавлять это значение к ответу ИИ, если сайт его предлагает.
// value — ставить это значение без ИИ: всегда или, если задан titleWord, по слову в названии.
// Для eBay список составлен по пометкам пользователя на форме Jeans 30.12.2026.
const fromLabel = 'Look closely at every label and tag photo.';
const closest = 'Always answer: judge by the photos and choose the closest option.';
// shoes — указание действует только на форме обуви.
const shoePart = (part) => `Judge the ${part} by the photos. The title, description, labels and the material symbols stamped inside the shoe come first; otherwise choose the closest option for what is clearly visible. Leave it empty only when no photo shows the ${part}.`;
export const hints = [
  { platforms: ['ebay'], shoes: true, fields: /^upper material$/i, hint: shoePart('upper') },
  { platforms: ['ebay'], shoes: true, fields: /^insole material$/i, hint: shoePart('insole') },
  { platforms: ['ebay'], shoes: true, fields: /^outsole material$/i, hint: shoePart('outsole') },
  { platforms: ['ebay'], shoes: true, fields: /^lining material$/i, hint: shoePart('inner lining') },
  {
    platforms: ['grailed', 'ebay'],
    fields: /^country of origin$/i,
    hint: `${fromLabel} Find "Made in ..." in any language. Answer with the English country name only if that text is readable there or in the description. Never infer it from the brand, and do not mistake a brand city or address for it.`,
  },
  {
    platforms: ['ebay'],
    fields: /^(exterior )?material$/i,
    hint: `${fromLabel} Answer only from a readable composition label or from the title or description. Never guess fibres from how the fabric looks.`,
  },
  {
    platforms: ['ebay'],
    fields: /^garment care$/i,
    hint: `${fromLabel} Answer only from readable care text or clearly visible care symbols.`,
  },
  {
    platforms: ['ebay'],
    fields: /^vintage$/i,
    titleWord: /\bvintage\b/i, // слово есть в названии — value, нет — не трогаем
    value: 'Yes',
    why: 'слово Vintage есть в названии',
    otherwise: 'в названии нет слова Vintage, решаете вы',
  },
  {
    platforms: ['ebay'],
    fields: /^handmade$/i,
    hint: 'No when a brand or factory label is visible. Yes only when the text says it is handmade.',
  },
  { platforms: ['ebay'], fields: /^personalize$/i, value: 'No', why: 'готовая вещь, без персонализации' },
  { platforms: ['ebay'], fields: /^(theme|season|pattern|fit)$/i, best: true, hint: closest },
  {
    platforms: ['ebay'],
    fields: /^features$/i,
    best: true,
    always: 'Comfort', // есть в списке сайта — ставим всегда, вместе с выбором ИИ
    hint: 'Always answer: choose the options that best describe the construction, details and everyday use seen in the photos. Claims a photo cannot prove (stretch, waterproof, insulated, breathable, organic and similar) only when a label or the text states them.',
  },
  { platforms: ['ebay'], fields: /^(accents|closure|pocket type)$/i, hint: 'Only what is clearly visible in the photos or written in the text.' },
  {
    platforms: ['grailed', 'ebay'],
    fields: /^style$/i,
    best: true,
    hint: 'Always answer: judge the cut, details and overall look in the photos and choose the one closest style, even when it is not written anywhere.',
  },
];

// Обязательные для публикации поля подчиняются тем же правилам.
// Пропущенные видны в отчёте с пометкой «нужно».
export function applyRules(fields, platform, title = '', shoes = false) {
  const ask = [];
  const skipped = [];
  for (const f of fields) {
    const special = hints.find((h) => h.platforms.includes(platform) && (!h.shoes || shoes) && h.fields.test(f.name));
    if (special?.titleWord && !special.titleWord.test(title)) {
      skipped.push({ ...f, required: true, why: special.otherwise });
      continue;
    }
    const rule = !special && skipRules.find((r) => r.fields.test(f.name));
    if (rule) skipped.push({ ...f, why: rule.why });
    else ask.push(special ? { ...f, hint: special.hint, best: special.best, always: special.always, value: special.value, reason: special.why } : f);
  }
  return { ask, skipped };
}
