// Screenshot do anel de cota e do card com saída ao vivo.
//   node ops/shot-maestro.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: 'new', args: ['--no-sandbox'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
await page.goto('http://127.0.0.1:4310', { waitUntil: 'networkidle2' });
await page.waitForSelector('#qring', { timeout: 15000 });
await new Promise((r) => setTimeout(r, 2500));

// injeta um card de exemplo só para a foto (não persiste)
await page.evaluate(() => {
  const list = document.querySelector('#taskList') ?? document.querySelector('.tasks');
  if (!list) return;
  const card = document.createElement('article');
  card.className = 'task';
  card.innerHTML = `<div class="task-top"><span class="badge running">rodando</span>
    <span class="task-id">recruta · reviewer</span><span class="att-dot"></span></div>
    <div class="task-prompt">revisar o diff do PR #44 antes do merge</div>
    <div class="task-live on" data-live="demo">▸ hub_read_file lendo apps/hubd/src/server.ts…</div>
    <div class="task-diff"><span class="add">+18</span><span class="del">−2</span><span>2 arquivos</span></div>`;
  list.prepend(card);
});

await page.screenshot({ path: 'ops/out/ui-maestro.png', clip: { x: 0, y: 0, width: 1440, height: 420 } });
console.log('ops/out/ui-maestro.png');
await browser.close();
