// Screenshot das melhorias de UI: menções no composer e cores por agente.
//   node ops/shot-ui45.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: 'new', args: ['--no-sandbox'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
await page.goto('http://127.0.0.1:4310', { waitUntil: 'networkidle2' });
await page.waitForSelector('#prompt', { timeout: 15000 });
await new Promise((r) => setTimeout(r, 1500));

await page.click('#prompt');
await page.type('#prompt', 'delegue para @', { delay: 25 });
await new Promise((r) => setTimeout(r, 900));

const caixa = await page.$('.composer-box');
const bb = await caixa.boundingBox();
await page.screenshot({
  path: 'ops/out/ui-mencoes.png',
  clip: { x: bb.x - 6, y: Math.max(0, bb.y - 190), width: bb.width + 12, height: bb.height + 196 },
});
const rail = await page.$('#agents');
if (rail) await rail.screenshot({ path: 'ops/out/ui-cores-agente.png' });
console.log('ok');
await browser.close();
