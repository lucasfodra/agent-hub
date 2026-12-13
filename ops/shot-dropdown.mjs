// Verifica dropdown próprio (escuro) e tempo relativo nas cotas.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const browser = await puppeteer.launch({
  headless: 'new',
  executablePath: existsSync(EDGE) ? EDGE : undefined,
  args: ['--no-sandbox', '--disable-gpu'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto('http://127.0.0.1:4310', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 900));

  // abre o dropdown de agente
  const btns = await page.$$('.composer-bar .cs-btn');
  await btns[0].click();
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: 'ops/out/ui-dropdown.png' });

  await page.keyboard.press('Escape');
  await new Promise((r) => setTimeout(r, 200));

  // abre cotas (sonda de verdade)
  await page.click('#refresh');
  await new Promise((r) => setTimeout(r, 7000));
  await page.screenshot({ path: 'ops/out/ui-cota-rel.png' });

  console.log('ok');
} finally {
  await browser.close();
}
