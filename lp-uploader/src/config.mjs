// Всё, что зависит от вёрстки сайтов, собрано здесь.
// Сверено со снимками `npm run inspect` настоящих страниц 29.12.2026.
// Если сайт изменился: сделайте новый снимок и поправьте этот файл.

export const settings = {
  cdpUrl: 'http://127.0.0.1:9222',
  stepTimeout: 20_000, // ожидание кнопки
  tabTimeout: 60_000, // ожидание вкладки площадки после Crosslist
  fillTimeout: 180_000, // ожидание, пока LP заполнит форму и загрузит фото
  stableMs: 6_000, // форма не должна меняться столько времени
  saveTimeout: 45_000,
  minPhotos: 1,
};

export const lp = {
  hosts: ['listperfectly.com'],
  viewUrl: (id) => `https://my.listperfectly.com/listings/view/${id}`,
  catalogUrl: 'https://my.listperfectly.com/listings',
  listingHref: /\/listings\/(?:view|edit)\/([\w-]+)/,
  // Подсказка в поле поиска иногда превращается в "null", поэтому ищем и по классу
  search: 'input[placeholder*="Search everything"], input[class*="_myInput_"]',
  crosslist: /^\s*crosslist\s*$/i, // такая кнопка есть и в карточке, и в окне выбора
  market: 'button.market', // иконки площадок: имя видно только в файле картинки
  marketChecked: 'checked',
  oneItem: /^\s*1 item selected\s*$/i,
};

export const platforms = {
  ebay: {
    label: 'eBay',
    hosts: ['ebay.com'],
    icon: 'ebay',
    formUrl: /^\/lstng\/?$/,
    title: 'input[name="title"]',
    photos: '[id^="uploader-thumbnails-ux__image"][aria-label^="Edit or view photo"]',
    save: /^\s*save for later\s*$/i,
    savedUrl: /^\/sh\/lst\/drafts\/?$/,
  },
  grailed: {
    label: 'Grailed',
    hosts: ['grailed.com'],
    icon: 'grailed',
    // Только новая вещь или черновик. На странице опубликованной вещи тоже может
    // быть Save edits, там сохранять нельзя.
    formUrl: /^\/(sell\/new|drafts\/\d+\/edit)\/?$/,
    title: 'input[name="title"]',
    photos: 'button[title="Remove Photo"]',
    save: /^\s*save (edits|draft|as draft)\s*$/i,
    savedUrl: /^\/sell\/drafts\/?$/,
    empty: { pattern: /^\s*department \/ category\s*$/i, note: 'категория не заполнена' },
  },
};

// Предохранитель: кнопку с таким текстом скрипт не нажмёт, даже если
// её случайно пропишут в настройках выше.
export const forbidden =
  /\b(list (it|item|now)|publish|post|submit|delete|delist|relist|end listing|update|sold|import|remove|buy|pay|promote)\b/i;

export const loginUrl = /sign-?in|log-?in|captcha|splashui|challenge/i;
