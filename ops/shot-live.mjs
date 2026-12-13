// Abre a UI num navegador headless, dispara uma run e fotografa o estado ao vivo.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const exe = existsSync(EDGE) ? EDGE : undefined;

const browser = await puppeteer.launch({
  headless: 'new',
  executablePath: exe,
  args: ['--no-sandbox', '--disable-gpu'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto('http://127.0.0.1:4310', { waitUntil: 'networkidle2' });

  // conversa nova
  await page.click('#newThread');
  await new Promise((r) => setTimeout(r, 600));

  // agente rápido e com ferramentas, para ver passos + texto final
  await page.select('#agentSel', 'agy');
  await page.type('#prompt', 'Leia o README.md e responda em uma linha o que o projeto faz.');
  await page.click('#send');

  await new Promise((r) => setTimeout(r, 2500));
  await page.screenshot({ path: 'ops/out/live-1.png' });

  await new Promise((r) => setTimeout(r, 9000));
  await page.screenshot({ path: 'ops/out/live-2.png' });

  console.log('screenshots em ops/out/live-1.png e live-2.png');
} finally {
  await browser.close();
}
