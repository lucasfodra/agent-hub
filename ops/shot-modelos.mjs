// Screenshot do seletor de modelo com o catálogo medido (fable, modelos do agy).
//   node ops/shot-modelos.mjs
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
await page.waitForSelector('#agentSel', { timeout: 15000 });
await new Promise((r) => setTimeout(r, 2500));

const resumo = [];
for (const agente of ['claude-1', 'agy']) {
  await page.select('#agentSel', agente);
  await new Promise((r) => setTimeout(r, 400));
  const opcoes = await page.$$eval('#modelSel option', (os) => os.map((o) => o.textContent));
  resumo.push({ agente, opcoes });
}

// foto com o agy selecionado (13 modelos, esforço desabilitado)
await page.evaluate(() => {
  const sel = document.querySelector('#agentSel');
  sel.value = 'agy';
  sel.dispatchEvent(new Event('change', { bubbles: true }));
});
await new Promise((r) => setTimeout(r, 700));
const aplicado = await page.$eval('#agentSel', (s) => s.value);
const modeloAplicado = await page.$eval('#modelSel', (s) => s.value);
const esforcoDesabilitado = await page.$eval('#effortSel', (s) => s.disabled);
const barra = await page.$('.composer-bar');
const bb = await barra.boundingBox();
await page.screenshot({
  path: 'ops/out/ui-modelos.png',
  clip: { x: bb.x - 4, y: bb.y - 6, width: bb.width + 8, height: bb.height + 12 },
});

console.log(JSON.stringify({ resumo, aplicado, modeloAplicado, esforcoDesabilitado }, null, 2));

// o seletor nativo é substituído por um chip na UI; a prova visual vai pelo catálogo
await page.evaluate(() => document.querySelector('#catalogBtn')?.click());
await page.waitForSelector('#catalogBody', { timeout: 10000 });
await new Promise((r) => setTimeout(r, 1500));
const corpo = await page.$('#catalogBody');
if (corpo) {
  const cb = await corpo.boundingBox();
  await page.screenshot({
    path: 'ops/out/ui-catalogo.png',
    clip: { x: cb.x - 6, y: Math.max(0, cb.y - 6), width: Math.min(cb.width + 12, 1400), height: Math.min(cb.height + 12, 760) },
  });
  console.log('ops/out/ui-catalogo.png');
}
await browser.close();
