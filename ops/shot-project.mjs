// Screenshot: troca de projeto e modal de política.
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
  await new Promise((r) => setTimeout(r, 800));

  // troca para o projeto "hub"
  await page.select('#projectSel', 'hub');
  await new Promise((r) => setTimeout(r, 1200));
  await page.screenshot({ path: 'ops/out/ui-projeto.png' });

  // abre a política
  await page.click('#policyBtn');
  await new Promise((r) => setTimeout(r, 600));
  await page.screenshot({ path: 'ops/out/ui-politica.png' });

  console.log('ok');
} finally {
  await browser.close();
}
