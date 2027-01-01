// Запускает настоящее окно приложения, но с макетами сайтов вместо интернета.
import { readFileSync } from 'node:fs';
import { createApp } from '../app/shell.mjs';
import { chromeProfile } from '../src/paths.mjs';
import { fakeLook, sitePage } from './cards-mode.mjs';
import { mockLaunch, mockPlain, settings } from './app-sites.mjs';

globalThis.hits = [];
globalThis.auth = [];
globalThis.mode = { page: (u) => (globalThis.cards ? sitePage(u) : ''), image: process.env.LP_IMAGES ? (n) => readFileSync(`${process.env.LP_IMAGES}/${n}.png`) : undefined };
globalThis.engine = createApp({
  launch: mockLaunch(chromeProfile, globalThis.hits, globalThis.mode), plain: mockPlain(chromeProfile), settings, ask: async () => [], look: fakeLook,
  auth: async (reason) => { globalThis.auth.push(reason); if (globalThis.mode.deny) throw new Error('Touch ID не подтверждён, ничего не запущено.'); },
  confirm: async () => !globalThis.mode.refuse,
});
