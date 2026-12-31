// Рисует app/icon.icns из scripts/icon.html. Нужен только при смене значка.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium' });
const draw = async (size) => {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: size / 1024 });
  await page.goto(new URL('icon.html', import.meta.url).href);
  if (size <= 64) await page.evaluate(() => document.body.classList.add('small')); // мелкий значок проще
  const png = await page.screenshot({ omitBackground: true });
  await page.close();
  return png;
};
const parts = [];
for (const [type, size] of [['icp4', 16], ['icp5', 32], ['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]]) {
  const png = await draw(size);
  const head = Buffer.alloc(8);
  head.write(type, 'latin1');
  head.writeUInt32BE(png.length + 8, 4);
  parts.push(head, png);
  if (process.argv[2]) writeFileSync(`${process.argv[2]}/icon-${size}.png`, png);
}
const body = Buffer.concat(parts);
const head = Buffer.alloc(8);
head.write('icns', 'latin1');
head.writeUInt32BE(body.length + 8, 4);
writeFileSync(fileURLToPath(new URL('../app/icon.icns', import.meta.url)), Buffer.concat([head, body]));
await browser.close();
