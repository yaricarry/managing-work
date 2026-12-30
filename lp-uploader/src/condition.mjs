// Окно eBay «Item condition»: иногда остаётся открытым после LP и закрывает собой форму.
// Состояние берём из строки «Condition: …» в описании, сами его не придумываем.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => s.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
// Как называется в LP → как на eBay. Для Poor на eBay пары нет: решает человек.
const aliases = { 'pre owned like new': 'pre owned excellent', 'like new': 'pre owned excellent',
  excellent: 'pre owned excellent', good: 'pre owned good', fair: 'pre owned fair' };

// Помечает кнопки окна и возвращает варианты, либо null, если окна нет.
const read = (tab) => tab.evaluate(() => {
  const vis = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const text = (e) => (e.innerText ?? '').replace(/\s+/g, ' ').trim();
  document.querySelectorAll('[data-lp-cond]').forEach((e) => e.removeAttribute('data-lp-cond'));
  const radios = (e) => [...e.querySelectorAll('input[type=radio], [role=radio]')].filter((r) => r.getClientRects().length);
  for (const done of [...document.querySelectorAll('button, [role=button], a')].filter((e) => vis(e) && /^done$/i.test(text(e)))) {
    let box = done.parentElement;
    while (box && box !== document.body && radios(box).length < 3) box = box.parentElement;
    while (box && box !== document.body && !/item condition/i.test(text(box))) box = box.parentElement;
    if (!box || box === document.body || !/^\W*(done )?item condition/i.test(text(box))) continue;
    done.setAttribute('data-lp-cond', 'done');
    return radios(box).map((r, i) => {
      let row = r;
      while (row.parentElement !== box && radios(row.parentElement).length === 1) row = row.parentElement;
      r.setAttribute('data-lp-cond', String(i));
      return { name: text(r.labels?.[0] ?? row) || text(row), on: Boolean(r.checked) || r.getAttribute('aria-checked') === 'true' };
    });
  }
  return null;
}).catch(() => null);

export const conditionOpen = async (tab) => Boolean(await read(tab));

// Возвращает выбранное состояние, '' если окна нет. Не уверен — ошибка, окно остаётся человеку.
export async function passCondition(tab) {
  let options = await read(tab);
  if (!options) return '';
  const frame = tab.frames().find((f) => f.name() === 'se-rte-frame__summary');
  const text = await frame?.locator('body').innerText({ timeout: 2000 }).catch(() => '') ?? '';
  const said = norm(text.match(/^\s*condition:[ \t]*(.+)$/im)?.[1] ?? '');
  const want = aliases[said] ?? said;
  const hits = want ? options.map((o, i) => [norm(o.name), i]).filter(([n]) => n === want || n.startsWith(`${want} `)) : [];
  let index = options.findIndex((o) => o.on);
  if (hits.length === 1 && hits[0][1] !== index) {
    [[, index]] = hits;
    await tab.locator(`[data-lp-cond="${index}"]`).click({ timeout: 3000, force: true });
    await sleep(300);
    options = await read(tab);
    if (!options?.[index]?.on) throw new Error('eBay: в окне Item condition состояние не выбралось. Выберите его сами и нажмите Done');
  }
  if (index < 0) throw new Error(`eBay: в окне Item condition ничего не выбрано${said ? `, а «${said}» из описания там нет` : ', и в описании состояния нет'}. Выберите сами и нажмите Done`);
  const name = options[index].name.match(/^(new with(?:out)? [a-z]+|pre-owned\s*-\s*[a-z]+)/i)?.[1] ?? options[index].name.slice(0, 40);
  await tab.locator('[data-lp-cond="done"]').click({ timeout: 5000 });
  for (let i = 0; i < 25; i++) {
    if (!(await read(tab))) return name;
    await sleep(200);
  }
  throw new Error('eBay: окно Item condition не закрылось после Done');
}
