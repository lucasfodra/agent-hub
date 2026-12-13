// Screenshot genérico da UI.
//   node ops/shot.mjs <saida.png> [largura] [altura] \
//        [--click SELETOR]... [--select SELETOR=VALOR]... [--wait MS]
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const args = process.argv.slice(2);
const out = args[0] || 'ops/out/shot.png';
const width = Number(args[1]) || 1440;
const height = Number(args[2]) || 900;
const clicks = [];
const selects = [];
let wait = 900;
for (let i = 3; i < args.length; i++) {
  if (args[i] === '--click') clicks.push(args[++i]);
  else if (args[i] === '--select') {
    const [sel, value] = String(args[++i] ?? '').split('=');
    if (sel && value !== undefined) selects.push([sel, value]);
  } else if (args[i] === '--wait') wait = Number(args[++i]);
}

const browser = await puppeteer.launch({
  headless: 'new',
  executablePath: existsSync(EDGE) ? EDGE : undefined,
  args: ['--no-sandbox', '--disable-gpu'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto('http://127.0.0.1:4310', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, wait));
  for (const sel of clicks) {
    await page.click(sel);
    await new Promise((r) => setTimeout(r, 500));
  }
  for (const [sel, value] of selects) {
    await page.select(sel, value);
    await new Promise((r) => setTimeout(r, 700));
  }
  if (clicks.length || selects.length) await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: out });
  console.log(`ok ${out} ${width}x${height}`);
  if (errors.length) console.log('ERROS:\n' + errors.join('\n'));
} finally {
  await browser.close();
}
