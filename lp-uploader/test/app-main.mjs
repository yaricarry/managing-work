// Запускает настоящее окно приложения, но с макетами сайтов вместо интернета.
import { readFileSync } from 'node:fs';
import { createApp } from '../app/shell.mjs';
import { mockLaunch, settings } from './app-sites.mjs';

globalThis.hits = [];
globalThis.auth = [];
globalThis.mode = { image: process.env.LP_IMAGES ? (n) => readFileSync(`${process.env.LP_IMAGES}/${n}.png`) : undefined };
globalThis.engine = createApp({
  launch: mockLaunch(process.env.LP_HOME, globalThis.hits, globalThis.mode), settings, ask: async () => [],
  auth: async (reason) => { globalThis.auth.push(reason); if (globalThis.mode.deny) throw new Error('Touch ID не подтверждён, ничего не запущено.'); },
  confirm: async () => !globalThis.mode.refuse,
});
