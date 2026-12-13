import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');

const browser = await puppeteer.launch({
  headless: 'new',
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--no-sandbox', '--disable-gpu'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
await page.goto('http://127.0.0.1:4310', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 2000));

const label = () => page.evaluate(() => document.querySelector('.composer-bar .cs-btn').textContent);
const clickAgent = (i) => page.evaluate((n) => document.querySelectorAll('.agent')[n].click(), i);
const selectedRow = () => page.evaluate(() =>
  [...document.querySelectorAll('.agent')].findIndex((a) => a.classList.contains('active')));

console.log('inicial:            ', await label());
for (const i of [1, 3, 0, 4, 2]) {
  await clickAgent(i);
  await new Promise((r) => setTimeout(r, 250));
  console.log(`clique linha ${i}:    `, await label(), '| destaque:', await selectedRow());
}

await browser.close();
