import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { inspect } from '../src/uploader.mjs';

let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium' }); });
after(() => browser?.close());

const chat = (name) => `<div class="chatlist"><a class="chatlist-chat"><span class="peer-title">Мама</span><p>личное сообщение</p></a></div>
<div class="chat-info"><span class="peer-title">${name}</span></div>
<div class="bubbles"><div class="bubble" data-mid="77"><div class="bubble-content"><div class="colored-name name"><span class="peer-title">Иван Петров</span></div>
<div class="album"><img class="media-photo" width="10" height="20" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></div>
<div class="message">A0301 50 70 45</div><div class="document-name">IMG_1.jpg</div><a href="https://t.me/ivan">@ivan</a></div></div>
<div class="bubble is-reply hide-name is-out"><div class="reply"><div class="reply-title"><span class="peer-title">Иван Петров</span></div><div class="reply-subtitle">A0302</div></div><div class="message">41 72 88</div></div></div>`;

async function snap(name) {
  const context = await browser.newContext();
  await context.route('**/*', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: chat(name) }));
  const page = await context.newPage();
  await page.goto('https://web.telegram.org/k/#-100');
  try { return JSON.stringify(await inspect(context)); } finally { await context.close(); }
}

test('снимок Telegram: сообщения группы есть, чатов и имён нет', async () => {
  const s = await snap('Фотки на вещи');
  assert.match(s, /A0301 50 70 45/);
  assert.match(s, /IMG_1\.jpg/);
  assert.match(s, /A0302/);
  assert.match(s, /41 72 88/);
  assert.match(s, /"data-mid":"77"/);
  assert.doesNotMatch(s, /Мама|личное|Иван|ivan|#-100/);
});

test('снимок Telegram: другой чат не читается', async () => {
  await assert.rejects(snap('Мама'), /откройте группу «Фотки на вещи»/);
});
