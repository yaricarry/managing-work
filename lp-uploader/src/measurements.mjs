// Замеры Grailed: переносим числа из описания без ИИ и без пересчёта.

// Разные названия одного замера. Чего здесь нет, сравнивается дословно.
const synonyms = {
  chest: ['chest', 'pit to pit', 'bust'],
  length: ['length', 'back length', 'total length'],
  shoulders: ['shoulders', 'shoulder', 'shoulder width'],
  sleeve: ['sleeve length', 'sleeve', 'sleeves'],
  waist: ['waist', 'waist width'],
  hem: ['hem', 'hem width'],
  rise: ['front rise', 'rise'],
  leg: ['leg opening', 'leg opening width'],
  thigh: ['thigh', 'thighs'],
  knee: ['knee', 'knees'],
};

export function measureKey(label) {
  const t = label.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z]+/g, ' ').trim();
  return Object.keys(synonyms).find((k) => synonyms[k].includes(t)) ?? t;
}

// «Waist: 40 cm», «Waist - 15.7 in / 40 cm», либо числа без единиц под заголовком «Measurements (cm)».
// Берём только сантиметры. Диапазон или два разных числа для одного замера — null: не выбираем за человека.
export function parseMeasurements(description) {
  const out = new Map();
  let headingCm = false;
  for (const line of description.split(/\n|;|\||,\s*(?=[A-Za-z])/)) {
    if (/measurement/i.test(line)) headingCm = /\bcm\b|centimet/i.test(line);
    const m = line.match(/^[^A-Za-z\d]*([A-Za-z][A-Za-z ()/]*?)\s*[:=–—-]?\s*(\d.*)$/);
    if (!m) continue;
    const num = '\\d+(?:[.,]\\d+)?';
    const cm = [...m[2].matchAll(new RegExp(`(${num})\\s*cm\\b`, 'gi'))].map((x) => x[1]);
    const bare = headingCm && m[2].trim().match(new RegExp(`^(${num})$`));
    const found = cm.length ? cm : bare ? [bare[1]] : [];
    if (!found.length) continue;
    const range = new RegExp(`\\d\\s*[-–—]\\s*${num}\\s*cm`, 'i').test(m[2]);
    const value = found.length === 1 && !range ? Number(found[0].replace(',', '.')) : null;
    const key = measureKey(m[1]);
    out.set(key, out.has(key) && out.get(key) !== value ? null : value);
  }
  return out;
}

const inputs = (tab) => tab.locator('input[class*="MeasurementInput"]').filter({ visible: true });

// У поля нет своей подписи: берём текст ближайшего блока, где это поле единственное.
export const readMeasurements = (tab) => inputs(tab).evaluateAll((els) => els.map((e) => {
  const only = (b) => b.querySelectorAll('input[class*="MeasurementInput"]').length === 1;
  const label = (b) => (b.innerText ?? '').split('\n').map((t) => t.trim()).filter((t) => t && !/^(in|cm)$/i.test(t)).join(' ');
  let box = e.parentElement;
  while (!label(box) && box.parentElement && only(box.parentElement)) box = box.parentElement;
  return { name: only(box) ? label(box).slice(0, 60) : '', filled: Boolean(e.value) };
}));

export async function fillMeasurements(tab, description) {
  const fields = await readMeasurements(tab);
  const values = parseMeasurements(description);
  const keys = fields.map((f) => measureKey(f.name));
  const rows = fields.map((f, i) => {
    const value = values.get(keys[i]);
    const why = f.filled ? 'уже заполнено' : !f.name ? 'не вижу подписи поля'
      : keys.filter((k) => k === keys[i]).length > 1 ? 'два поля с одинаковой подписью'
        : value === null ? 'в описании несколько чисел' : value === undefined ? 'в описании нет этого замера в см' : '';
    return { field: `Замер: ${f.name || '?'}`, required: false, status: 'empty', value: why ? '' : String(value), why, skip: f.filled };
  });
  const todo = rows.filter((r) => !r.why);
  if (todo.length) {
    // Числа в сантиметрах, значит и форма должна быть в сантиметрах
    const cm = tab.locator('button[class*="UnitToggle-module__centimeters"]').filter({ visible: true });
    const active = async () => /Button-module__primary/.test((await cm.getAttribute('class', { timeout: 3000 })) ?? '');
    let ok = await active().catch(() => false);
    if (!ok && !fields.some((f) => f.filled)) {
      await cm.click({ timeout: 3000 }).catch(() => {});
      await tab.waitForTimeout(300);
      ok = await active().catch(() => false);
    }
    for (const r of todo) {
      const wanted = r.value;
      const input = inputs(tab).nth(rows.indexOf(r));
      r.value = '';
      if (!ok) {
        r.why = 'не удалось включить сантиметры';
        continue;
      }
      try {
        await input.fill(wanted, { timeout: 5000 });
        await input.blur();
        await tab.waitForTimeout(150);
        r.value = await input.inputValue();
        r.status = r.value && Number(r.value.replace(',', '.')) === Number(wanted) ? 'filled' : 'check';
        r.why = r.status === 'filled' ? 'из описания, см' : `ожидалось ${wanted}, проверьте`;
      } catch (e) {
        r.status = 'check';
        r.why = e.message.split('\n')[0];
      }
    }
  }
  return rows.filter((r) => !r.skip).map(({ skip, ...r }) => r);
}
