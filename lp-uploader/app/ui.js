const $ = (id) => document.getElementById(id);
const el = (tag, className = '', text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
const format = /^(?=.*\d)[A-Z0-9][A-Z0-9_-]{1,19}$/;
const maxItems = 20;
const markets = { ebay: 'eBay', grailed: 'Grailed' };
let sites = markets; // для карточек LP вместо площадок одна строка
const steps = { // подпись и доля пройденного пути
  open: ['Открываю карточку в LP', 20], form: ['Жду форму с фото', 40], fill: ['Смотрю фото и заполняю поля', 70], save: ['Сохраняю черновик', 90],
  search: ['Ищу объявление', 45], write: ['Вписываю номер в LP', 85],
  read: ['Читаю Telegram', 30], sort: ['ИИ делит фото на вещи', 60], // несколько минут
  check: ['Открываю карточку в LP', 15], download: ['Скачиваю фото', 35], look: ['ИИ смотрит фото', 60], type: ['Заполняю карточку', 85],
};

let skus = [];
let batch = []; // вещи, которые сейчас в работе или в итоге
let mode = 'upload';
let view = 'enter';
let chrome = 'off';
let stopping = false;
let picks = null; // вещи на проверке: фото и замеры из Telegram
let chosen = new Set();
const open = () => chrome === 'on' || chrome === 'free';
const items = {}; // фото и название по артикулу
const rows = {}; // итог по `артикул/площадка`

const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? few : many);
const things = (n) => `${n} ${plural(n, 'вещь', 'вещи', 'вещей')}`;

function hint(text = '', bad = false) {
  $('hint').textContent = text;
  $('hint').className = `hint${bad ? ' bad' : ''}`;
}
function fail(e) {
  $('error').textContent = e?.message ?? '';
  $('error').hidden = !e;
}

function picture(sku) {
  const item = items[sku] ?? {};
  const blank = item.status === 'ok' && !item.photo;
  const retry = chrome === 'on' && view === 'enter' && (item.status === 'error' || blank);
  const box = el(retry ? 'button' : 'span', 'pic');
  if (item.photo) {
    const img = el('img');
    img.src = item.photo;
    img.alt = item.title ? `Фото: ${item.title}` : `Фото ${sku}`;
    box.append(img);
  } else if (item.status === 'missing' || item.status === 'error' || blank) {
    box.classList.add('none');
    box.textContent = retry ? '↻' : '?';
    box.title = item.note ?? 'Вещь найдена, фото пока нет';
    if (retry) {
      box.ariaLabel = `Найти ${sku} ещё раз`;
      box.onclick = () => window.app.find(sku).catch(fail);
    }
  } else if (chrome === 'on' && item.status === 'wait') box.classList.add('wait');
  return box;
}

function drawTags() {
  document.querySelectorAll('.tag').forEach((t) => t.remove());
  for (const sku of skus) {
    const tag = el('span', 'tag');
    tag.title = items[sku]?.title ?? '';
    const x = el('button', '', '×');
    x.ariaLabel = `Убрать ${sku}`;
    x.onclick = () => {
      skus = skus.filter((s) => s !== sku);
      drawTags();
      about();
      $('sku').focus();
    };
    tag.append(picture(sku), sku, x);
    $('sku').before(tag);
  }
  $('lp').disabled = $('up').disabled = $('ln').disabled = !skus.length || !open();
  $('sku').placeholder = skus.length ? '' : 'A0175 A0166';
}

// Подсказка под полем: сначала то, что требует внимания
function about() {
  const missing = skus.filter((s) => items[s]?.status === 'missing');
  const broken = skus.find((s) => items[s]?.status === 'error');
  if (missing.length) hint(`Нет в каталоге LP: ${missing.join(', ')}. Проверьте артикул`, true);
  else if (broken) hint(`${broken}: ${items[broken].note}`, true);
  else if (skus.some((s) => items[s]?.status === 'ok' && !items[s].photo)) hint('Вещь найдена, но фото нет: в LP его ещё не добавили или оно не открылось. Проверить снова: ↻');
  else hint(skus.length > 5 ? `Вещей: ${skus.length}. Спокойнее грузить по 3–5` : skus.length ? `${things(skus.length)} в партии` : '');
}

function take(text) {
  const bad = [];
  let twice = '';
  let extra = false;
  for (const raw of text.split(/[\s,;]+/).filter(Boolean)) {
    const sku = raw.toUpperCase();
    if (!format.test(sku)) bad.push(raw);
    else if (skus.includes(sku)) twice = sku;
    else if (skus.length >= maxItems) extra = true;
    else {
      skus.push(sku);
      window.app.find(sku).catch(fail);
    }
  }
  $('sku').value = bad.join(' ').slice(0, 200);
  drawTags();
  about();
  if (bad.length) hint(`Не похоже на артикул: ${bad.join(', ').slice(0, 60)}. Пример: A0175`, true);
  else if (extra) hint(`За один раз можно не больше ${maxItems} вещей`, true);
  else if (twice) hint(`${twice} уже в списке`);
}

function describe(row) {
  if (row.mode === 'card') {
    const text = [row.need?.length && `Впишите: ${row.need.join(', ')}`, row.check?.length && `Проверьте: ${row.check.join(', ')}`].filter(Boolean).join('. ');
    return { filled: ['Заполнено, не сохранено', text], rejected: ['Пропущено'], stopped: ['Остановлено, не сохранено', '', true] }[row.status] ?? ['Не заполнено', row.note, true];
  }
  if (row.mode === 'link')
    return {
      linked: ['Привязано'], already: ['Уже привязано'],
      not_found: ['Объявление не найдено', 'Если только что опубликовали, подождите пару минут и повторите'],
      conflict: ['В LP стоит другой номер', row.note], unclear: ['Проверьте в LP', row.note], stopped: ['Остановлено', 'В LP ничего не вписано'],
    }[row.status] ?? ['Не получилось', row.note];
  if (row.status === 'saved') {
    const text = [row.need?.length && `Впишите: ${row.need.join(', ')}`, row.check?.length && `Проверьте: ${row.check.join(', ')}`,
      row.ai && `ИИ не закончил: ${row.ai}`, row.note].filter(Boolean).join('. ');
    return ['Черновик сохранён', text];
  }
  if (row.status === 'skipped')
    return row.before === 'saved' ? ['Уже загружен раньше', '', true] : ['Прошлая загрузка не закончена', 'Проверьте черновики на площадке', true];
  if (row.status === 'unclear') return ['Проверьте черновики', 'Кнопка сохранения нажата, но подтверждения нет', true];
  if (row.status === 'stopped') return ['Остановлено, не сохранено', '', true];
  return ['Не сохранено', row.note, true];
}

const site = (sku, platform) => document.querySelector(`.site[data-key="${sku}/${platform}"]`);

function drawSite(box, row, step) {
  const [name] = box.children;
  box.replaceChildren(name);
  if (step) {
    const seam = el('i', 'seam');
    box.append(el('span', 'st', steps[step][0]), seam);
    requestAnimationFrame(() => (seam.style.width = `${steps[step][1]}%`));
  } else if (!row) box.append(el('span', 'st', 'Ждёт очереди'));
  else {
    const [title, note, again] = describe(row);
    box.append(el('span', 'st', title));
    if (note) box.append(el('small', 'warn', note));
    if (again && view === 'done') {
      const b = el('button', 'again', row.mode === 'card' ? 'Попробовать ещё раз' : 'Загрузить заново');
      b.ariaLabel = row.mode === 'card' ? `Заполнить ${row.sku} ещё раз` : `Загрузить ${row.sku} на ${sites[row.platform]} заново`;
      b.onclick = () => (row.mode === 'card' ? launch('card', [row.sku]) : work(() => window.app.repeat(row.sku, row.platform), () => {}));
      box.append(b);
    }
  }
}

function drawList() {
  $('list').replaceChildren(...batch.map((sku) => {
    const item = el('div', 'item');
    item.dataset.sku = sku;
    const body = el('div');
    const top = el('div', 'top');
    top.append(el('b', '', sku), el('span', '', items[sku]?.title ?? ''));
    body.append(top, ...Object.entries(sites).map(([platform, label]) => {
      const box = el('div', 'site');
      box.dataset.key = `${sku}/${platform}`;
      box.append(el('em', '', label));
      drawSite(box, rows[`${sku}/${platform}`]);
      return box;
    }));
    item.append(picture(sku), body);
    return item;
  }));
}

// Проверка перед заполнением: сомнительные вещи сами не отмечены
function drawPicks() {
  $('picks').replaceChildren(...picks.map((p) => {
    const box = el('label', 'pick');
    const on = el('input');
    on.type = 'checkbox';
    on.checked = chosen.has(p.sku);
    on.onchange = () => {
      chosen[on.checked ? 'add' : 'delete'](p.sku);
      decide();
    };
    const top = el('div', 'top');
    top.append(el('b', '', p.sku), el('span', '', p.title));
    const strip = el('div', 'strip');
    strip.append(...p.photos.map((src, i) => {
      const img = el('img');
      img.src = src;
      img.alt = i ? `Фото ${i + 1}` : 'Главное фото';
      return img;
    }));
    const text = el('div', 'facts');
    text.append(el('p', '', p.line || 'Замеров нет'), el('p', 'dim', `Фото: ${p.photos.length}${p.left ? `, ещё ${p.left} не войдут: LP берёт 24` : ''}`));
    if (p.doubts.length) text.append(el('p', 'warn', `Проверьте: ${p.doubts.join('; ')}`));
    box.append(on, top, strip, text);
    return box;
  }));
  decide();
}
function decide() {
  $('ok').textContent = chosen.size ? `Заполнить: ${things(chosen.size)}` : 'Ничего не выбрано';
  $('ok').disabled = !chosen.size;
}

function summary() {
  const list = batch.flatMap((sku) => Object.keys(sites).map((p) => rows[`${sku}/${p}`])).filter(Boolean);
  const good = list.filter((r) => ['saved', 'linked', 'already'].includes(r.status) || (r.status === 'skipped' && r.before === 'saved')).length;
  const total = batch.length * 2;
  if (mode === 'card') {
    const done = list.filter((r) => r.status === 'filled').length;
    return stopping ? 'Остановлено' : done === batch.length ? 'Проверьте и сохраните в Chrome' : `Заполнено ${done} из ${batch.length}`;
  }
  if (stopping) return 'Остановлено. Сохранённое осталось';
  if (mode === 'link') return good === total ? 'Все вещи привязаны к LP' : `Привязано ${good} из ${total}`;
  return good === total ? `Черновики готовы: ${things(batch.length)}` : `Черновики: ${good} из ${total}`;
}

function show(next) {
  view = next;
  $('enter').hidden = view !== 'enter';
  const ask = view === 'run' && Boolean(picks);
  $('review').hidden = $('decide').hidden = !ask;
  $('work').hidden = view === 'enter' || ask;
  $('ready').hidden = $('ready0').hidden = view !== 'enter';
  $('run').hidden = view !== 'run' || ask;
  $('back').hidden = view !== 'done';
  const uploaded = batch.some((sku) => Object.keys(sites).some((p) => rows[`${sku}/${p}`]?.status === 'saved' || rows[`${sku}/${p}`]?.before === 'saved' || rows[`${sku}/${p}`]?.mode === 'link'));
  const unlinked = mode === 'link' && summary() !== 'Все вещи привязаны к LP';
  const filled = mode === 'card' && batch.some((sku) => rows[`${sku}/lp`]?.status === 'filled');
  $('next').hidden = view !== 'done' || !(mode === 'card' ? filled : mode === 'upload' ? uploaded : unlinked);
  $('up2').hidden = mode !== 'card';
  $('ln2').hidden = mode === 'card';
  // Сначала проверка в обычном Chrome, потом привязка
  const look = mode === 'upload' && chrome !== 'free';
  $('see').hidden = !look;
  $('see').disabled = chrome === 'wait';
  $('ln2').className = `act${look ? '' : ' main'}`;
  $('ln2').textContent = look ? 'Привязать к LP' : mode === 'upload' ? 'Опубликовано, привязать к LP' : 'Повторить привязку';
  $('ln2').disabled = $('up2').disabled = chrome === 'wait';
  $('safe').textContent =
    ask ? 'Первым должно стоять главное фото, и все фото от одной вещи'
    : view === 'run' ? (stopping ? 'Заканчиваю текущий шаг' : 'Не трогайте рабочий Chrome, пока идёт работа')
    : view === 'enter' ? (open() ? 'Перед запуском спросит Touch ID. Публикуете только вы.' : 'Откройте рабочий Chrome, чтобы увидеть фото и начать')
    : mode === 'card' ? (filled ? 'В каждой карточке нажмите Save & Close сами' : 'В LP ничего не сохранено')
    : mode === 'upload' ? (chrome === 'free' ? 'Опубликуйте черновики сами, потом привяжите' : 'Откроется обычный Chrome, без управления скриптом') : 'Номера объявлений и плитки площадок стоят в карточках LP';
  if (view === 'done') $('sum').textContent = summary();
  if (view === 'done' && unlinked) $('safe').textContent = 'Повторять безопасно: уже вписанные номера не меняются';
}

function setChrome(state) {
  chrome = state;
  const on = chrome === 'on';
  $('chrome').className = `chrome${on ? ' on' : ''}`;
  $('cs').textContent = on ? 'Chrome готов к работе' : chrome === 'free' ? 'Chrome открыт для вас' : chrome === 'wait' ? 'Переключаю Chrome' : 'Рабочий Chrome закрыт';
  $('cb').textContent = on ? 'Открыть обычный' : chrome === 'free' ? 'Вернуть скрипту' : 'Открыть Chrome';
  $('cb').disabled = chrome === 'wait';
  drawTags();
  show(view);
}

// before вызывается, когда Touch ID пройден и работа действительно началась
let begin = null;
async function work(command, before) {
  fail();
  begin = before;
  $('lp').disabled = $('up').disabled = $('ln').disabled = $('ln2').disabled = $('up2').disabled = true;
  try {
    await command();
  } catch (e) {
    fail(e);
  } finally {
    begin = null;
    picks = null;
    show(view === 'run' ? 'done' : view);
    if (view === 'done') drawList();
    drawTags();
    $('ln2').disabled = $('up2').disabled = chrome === 'wait';
  }
}
function launch(next, list) {
  work(() => window.app.start(next, list), () => {
    mode = next;
    sites = next === 'card' ? { lp: 'LP' } : markets;
    batch = [...list];
    for (const k of Object.keys(rows)) delete rows[k];
  });
}

window.app.on((name, data) => {
  if (name === 'chrome') setChrome(data);
  if (name === 'item') {
    items[data.sku] = data;
    if (view === 'enter') {
      drawTags();
      if (skus.includes(data.sku) && data.status !== 'wait') about();
    }
    const item = document.querySelector(`.item[data-sku="${data.sku}"]`);
    if (item) {
      item.querySelector('.pic').replaceWith(picture(data.sku));
      item.querySelector('.top span').textContent = data.title ?? '';
    }
  }
  if (name === 'review') {
    picks = data;
    chosen = new Set((data ?? []).filter((p) => !p.doubts.length).map((p) => p.sku));
    if (data) drawPicks();
    show(view);
  }
  if (name === 'running' && data) {
    stopping = false;
    begin?.();
    show('run');
    drawList();
    $('stop').disabled = false;
    $('sum').textContent = { link: 'Привязываю к LP', card: 'Готовлю карточки LP' }[mode] ?? 'Загружаю черновики';
  }
  if (name === 'step') {
    const box = site(data.sku, data.platform);
    if (!box) return;
    if (!['search', 'read', 'sort'].includes(data.step)) $('sum').textContent = `${data.sku}: вещь ${batch.indexOf(data.sku) + 1} из ${batch.length}`;
    drawSite(box, null, data.step);
    box.closest('.item').scrollIntoView({ block: 'nearest' });
  }
  if (name === 'result') {
    rows[`${data.sku}/${data.platform}`] = data;
    const box = site(data.sku, data.platform);
    if (box) drawSite(box, data);
  }
});

$('sku').oninput = (e) => (/[\s,;]$/.test(e.target.value) ? take(e.target.value) : about());
$('sku').onpaste = (e) => {
  e.preventDefault();
  take(`${$('sku').value} ${e.clipboardData.getData('text')}`);
};
$('sku').onkeydown = (e) => {
  if (e.key === 'Enter') take(e.target.value);
  else if (e.key === 'Backspace' && !e.target.value && skus.length) {
    skus.pop();
    drawTags();
    about();
  }
};
$('box').onclick = (e) => e.target === $('box') && $('sku').focus();
$('cb').onclick = () => { fail(); (chrome === 'on' ? window.app.free(false) : window.app.chrome()).catch(fail); };
$('see').onclick = () => { fail(); window.app.free(true).catch(fail); };
// Недописанный артикул не теряем: он либо попадёт в партию, либо остановит запуск
const ready = (next) => () => {
  if ($('sku').value.trim()) take($('sku').value);
  if ($('sku').value) return;
  launch(next, skus);
};
$('lp').onclick = ready('card');
$('up').onclick = ready('upload');
$('up2').onclick = () => launch('upload', batch.filter((sku) => rows[`${sku}/lp`]?.status === 'filled'));
$('ok').onclick = () => window.app.approve([...chosen]).catch(fail);
$('no').onclick = () => $('stop').onclick();
$('ln').onclick = ready('link');
$('ln2').onclick = () => launch('link', batch);
$('stop').onclick = () => {
  stopping = true;
  $('stop').disabled = true;
  $('safe').textContent = 'Заканчиваю текущий шаг';
  window.app.stop().catch(fail);
};
$('back').onclick = () => {
  skus = [];
  fail();
  drawTags();
  about();
  show('enter');
  $('sku').focus();
};

document.body.classList.toggle('mac', window.app.mac);
window.app.state().then((s) => setChrome(s.chrome)).catch(fail);
$('sku').focus();
