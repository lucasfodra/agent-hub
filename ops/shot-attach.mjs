// Screenshot do composer com anexo + botão regenerar visível.
import { createRequire } from 'node:module';
import { existsSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const sample = 'ops/out/anexo-teste.txt';
writeFileSync(sample, 'nota de teste do anexo', 'utf8');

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

  const input = await page.$('#fileInput');
  await input.uploadFile(sample);
  await new Promise((r) => setTimeout(r, 1200));

  // hover na última mensagem do assistente para revelar "regenerar"
  const msgs = await page.$$('.msg .msg-actions');
  if (msgs.length) await msgs[msgs.length - 1].hover();
  await new Promise((r) => setTimeout(r, 500));

  await page.screenshot({ path: 'ops/out/ui-anexo.png' });
  console.log('ok');
} finally {
  await browser.close();
}
