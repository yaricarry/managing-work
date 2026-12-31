// Telegram Web. Пока только снимок устройства страницы: группа с фото вещей и ничего больше.
export const telegram = { hosts: ['web.telegram.org'], group: 'Фотки на вещи' };

const title = '.chat-info .peer-title, .MiddleHeader .fullName, .MiddleHeader h3';
const list = '.bubbles, .MessageList';

// Список чатов, другие переписки и имена людей в снимок не попадают.
export async function telegramShape(page, group = telegram.group) {
  const r = await page.evaluate(({ title, list, group }) => {
    const same = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase() === group.toLowerCase();
    if (![...document.querySelectorAll(title)].some((e) => e.getClientRects().length && same(e.innerText))) return { closed: true };
    const root = [...document.querySelectorAll(list)].find((e) => e.getClientRects().length);
    if (!root) return { closed: true };
    // Сверяем класс целиком: «hide-name», «is-reply» и «document-name» к именам людей не относятся
    const person = /^(peer-title.*|sender.*|message-title.*|avatar.*|full-?name|name|colored-name|reply-title|mention|contact.*)$/i;
    let left = 2500;
    const walk = (e, hidden) => {
      if (left-- <= 0) return null;
      hidden ||= [...e.classList].some((c) => person.test(c)) || (e.tagName === 'A' && !/\.(jpe?g|png|heic)$/i.test(e.pathname));
      const o = { tag: e.tagName.toLowerCase() };
      if (e.getAttribute('class')) o.class = e.getAttribute('class').slice(0, 160);
      for (const a of ['role', 'data-mid', 'data-message-id', 'data-timestamp']) if (e.getAttribute(a)) o[a] = e.getAttribute(a).slice(0, 40);
      if (/^(IMG|VIDEO|CANVAS)$/.test(e.tagName)) {
        o.src = (e.currentSrc || e.src || '').split(':')[0];
        o.size = [e.naturalWidth || e.width, e.naturalHeight || e.height];
      }
      const text = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim()).filter(Boolean).join(' | ');
      if (text) o.text = hidden ? '(скрыто)' : text.slice(0, 300);
      const kids = e.tagName.toLowerCase() === 'svg' ? [] : [...e.children].map((c) => walk(c, hidden)).filter(Boolean);
      if (kids.length) o.kids = kids;
      return o;
    };
    return { messages: walk(root, false) };
  }, { title, list, group });
  if (r.closed) throw new Error(`В Telegram откройте группу «${group}» и повторите снимок. Другие чаты приложение не читает.`);
  return { where: new URL(page.url()).origin + new URL(page.url()).pathname, telegram: true, ...r };
}
