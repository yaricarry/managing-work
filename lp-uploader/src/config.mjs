// Всё, что зависит от вёрстки сайтов, собрано здесь.
// Сверено со снимками `npm run inspect` настоящих страниц 29.12.2026.
// Если сайт изменился: сделайте новый снимок и поправьте этот файл.

export const settings = {
  cdpUrl: 'http://127.0.0.1:9222',
  stepTimeout: 20_000, // ожидание кнопки
  tabTimeout: 60_000, // ожидание вкладки площадки после Crosslist
  fillTimeout: 180_000, // ожидание, пока LP заполнит форму и загрузит фото
  stableMs: 6_000, // форма не должна меняться столько времени
  challengeMs: 25_000, // сколько ждать, пока проверка «вы не бот» пройдёт сама
  dialogMs: 5_000, // сколько ждать, пока LP сам закроет окно Item condition
  saveTimeout: 45_000,
  minPhotos: 1,
  // Привязка номеров объявлений (link)
  searchPause: 2_500, // даём сайту начать поиск
  quiet: 1_000, // список или страница не меняется столько времени
  formQuiet: 3_000, // то же для карточки LP перед правкой
  newest: 30, // сколько самых новых объявлений Grailed читать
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
  editUrl: (id) => `https://my.listperfectly.com/listings/edit/${id}`,
  editSku: 'input[placeholder="SKU"]',
  editSave: /^\s*save & close\s*$/i,
  tilesTitle: /^\s*Select Sold if Your Listing Has Been Sold\s*$/i,
  idsSection: /^\s*Inventory and Sales\s*$/i,
  oneItem: /^\s*1 item selected\s*$/i,
};

export const platforms = {
  ebay: {
    label: 'eBay',
    hosts: ['ebay.com'],
    icon: 'ebay',
    checkFont: true, // после сохранения открыть черновик и проверить шрифт описания
    conditionDialog: true, // может остаться открытым окно Item condition
    formUrl: /^\/lstng\/?$/,
    title: 'input[name="title"]',
    photos: '[id^="uploader-thumbnails-ux__image"][aria-label^="Edit or view photo"]',
    save: /^\s*save for later\s*$/i,
    savedUrl: /^\/sh\/lst\/drafts\/?$/,
    activeUrl: 'https://www.ebay.com/sh/lst/active',
    activeSearch: 'input[name="keyword"]',
    lpTile: 'eBay', // плитка площадки в LP над Platform IDs
    lpLabel: 'eBay Item #', // подпись поля в LP, раздел Platform IDs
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
    activeUrl: 'https://www.grailed.com/sell/for-sale',
    activeSearch: 'input[type="search"]',
    lpTile: 'Grailed',
    lpLabel: 'Grailed Item #',
    empty: { pattern: /^\s*department \/ category\s*$/i, note: 'категория не заполнена' },
  },
};

// Предохранитель: кнопку с таким текстом скрипт не нажмёт, даже если
// её случайно пропишут в настройках выше.
export const forbidden =
  /\b(list (it|item|now)|publish|post|submit|delete|delist|relist|end listing|update|sold|import|remove|buy|pay|promote)\b/i;

export const loginUrl = /sign-?in|log-?in|captcha|splashui|challenge/i;
