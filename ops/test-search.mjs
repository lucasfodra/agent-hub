// Busca avançada: atalho, fontes (mensagens/arquivos/issues) e filtros.
//   node ops/test-search.mjs
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const browser = await puppeteer.launch({
  headless: 'new', executablePath: existsSync(EDGE) ? EDGE : undefined,
  args: ['--no-sandbox', '--disable-gpu'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 800));

  // atalho
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  await page.keyboard.press('F');
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  await new Promise((r) => setTimeout(r, 400));
  note(await page.$eval('#searchModal', (el) => el.classList.contains('on')), 'Ctrl+Shift+F abre a busca');

  // busca padrão: mensagens + arquivos
  await page.type('#searchInput', 'notas');
  await new Promise((r) => setTimeout(r, 1500));
  const heads = await page.$$eval('.sr-head', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
  console.log('seções:', heads.join(' | '));
  note(heads.some((h) => /mensagens/i.test(h)), 'seção de mensagens aparece');
  note(heads.some((h) => /arquivos/i.test(h)), 'seção de arquivos aparece');

  // filtro por fonte: só arquivos
  await page.click('#searchMsgs');
  await new Promise((r) => setTimeout(r, 1500));
  const heads2 = await page.$$eval('.sr-head', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
  note(!heads2.some((h) => /mensagens/i.test(h)) && heads2.some((h) => /arquivos/i.test(h)),
    `desligar mensagens remove a seção (${heads2.join(' | ')})`);

  // fonte issues (pode vir vazia, mas a seção responde)
  await page.click('#searchIssues');
  await new Promise((r) => setTimeout(r, 2500));
  const heads3 = await page.$$eval('.sr-head', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
  note(heads3.some((h) => /issues/i.test(h)), `seção de issues responde (${heads3.join(' | ')})`);

  await page.screenshot({ path: 'ops/out/ui-busca-filtros.png' });

  // filtro de período + escopo
  await page.select('#searchDays', '7');
  await new Promise((r) => setTimeout(r, 1200));
  await page.select('#searchScope', 'all');
  await new Promise((r) => setTimeout(r, 1500));
  const after = await page.$eval('#searchResults', (el) => el.innerText);
  note(after.length > 0, 'trocar período e escopo mantém resultado coerente');

  // clicar num arquivo abre o editor
  const opened = await page.evaluate(() => {
    const group = [...document.querySelectorAll('.sr-group')].find((g) => /arquivos/i.test(g.innerText));
    const row = group?.querySelector('.sr-item');
    if (!row) return false;
    row.click();
    return true;
  });
  await new Promise((r) => setTimeout(r, 1200));
  note(opened && await page.$eval('#filesModal', (el) => el.classList.contains('on')), 'clicar no arquivo abre o editor');

  note(errors.length === 0, `sem erro de página (${errors.join(' · ') || 'nenhum'})`);
} finally {
  await browser.close();
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
