// Всё, что зависит от вёрстки сайтов, собрано здесь.
// ВНИМАНИЕ: пункты с пометкой CALIBRATE — предположения. Их надо сверить
// с настоящими страницами по файлу, который создаёт `npm run inspect`.

export const settings = {
  cdpUrl: 'http://127.0.0.1:9222',
  stepTimeout: 20_000, // ожидание кнопки
  optionalTimeout: 4_000, // ожидание необязательного шага
  tabTimeout: 60_000, // ожидание вкладки площадки после Crosslist
  fillTimeout: 180_000, // ожидание, пока LP заполнит форму и загрузит фото
  stableMs: 6_000, // форма не должна меняться столько времени
  saveTimeout: 45_000,
  minPhotos: 1,
};

export const lp = {
  hosts: ['listperfectly.com'],
  viewUrl: (id) => `https://my.listperfectly.com/listings/view/${id}`,
  catalogUrl: 'https://my.listperfectly.com/listings', // CALIBRATE
  listingHref: /\/listings\/(?:view|edit)\/([\w-]+)/,
  search: 'input[type="search"], input[placeholder*="search" i]', // CALIBRATE
  crosslist: /^\s*crosslist\s*$/i, // CALIBRATE: кнопка на странице вещи
  confirm: /^\s*(crosslist|continue|start)( now)?\s*$/i, // CALIBRATE: подтверждение в диалоге, если есть
};

export const platforms = {
  ebay: {
    label: 'eBay',
    hosts: ['ebay.com'],
    option: /^\s*ebay\s*$/i, // CALIBRATE: пункт eBay в диалоге Crosslist
    title: 'input[name="title"], input[aria-label*="title" i]', // CALIBRATE
    photos: 'img[src*="ebayimg.com"], [style*="ebayimg.com"]', // CALIBRATE
    save: /^\s*(save for later|save (as )?draft)\s*$/i, // CALIBRATE
    savedUrl: /\/sh\/lst\/drafts/i, // CALIBRATE
    savedText: /draft (was |has been )?saved|saved (to|as|in) (your )?drafts?/i, // CALIBRATE
  },
  grailed: {
    label: 'Grailed',
    hosts: ['grailed.com'],
    option: /^\s*grailed\s*$/i, // CALIBRATE
    title: 'input[name="title"], input[placeholder*="title" i]', // CALIBRATE
    photos: 'img[src*="media-assets.grailed.com"], img[src*="process.fs.grailed.com"]', // CALIBRATE
    save: /^\s*save (as )?draft\s*$/i, // CALIBRATE
    savedUrl: /\/drafts\b/i, // CALIBRATE
    savedText: /draft (was |has been )?saved|saved (to|as|in) (your )?drafts?/i, // CALIBRATE
  },
};

// Предохранитель: кнопку с таким текстом скрипт не нажмёт, даже если
// её случайно пропишут в настройках выше.
export const forbidden =
  /\b(list (it|item|now)|publish|post|submit|delete|delist|relist|remove|buy|pay|promote)\b/i;

export const loginUrl = /sign-?in|log-?in|captcha|splashui|challenge/i;
