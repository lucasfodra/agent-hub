// Revisão de PR na UI: modal com metadados, arquivos, patch e filtro por arquivo.
// Usa um PR real já fechado do repo (não escreve nada).
//   node ops/test-pr-ui.mjs
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const PR = process.env.HUB_PR ?? '6';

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
  await new Promise((r) => setTimeout(r, 700));

  await page.select('#projectSel', 'hub');
  await new Promise((r) => setTimeout(r, 1500));

  // abre o PR direto (o clique normal vem do painel/badge)
  await page.evaluate((n) => openPr(n), PR);
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 800));
    const meta = await page.$eval('#prMeta', (el) => el.innerText).catch(() => '');
    if (meta && !/lendo…/.test(meta)) break;
  }

  note(await page.$eval('#prModal', (el) => el.classList.contains('on')), 'modal de PR abre');
  const title = await page.$eval('#prTitle', (el) => el.innerText);
  note(new RegExp(`#${PR}`).test(title), `título mostra o número (${title})`);

  const meta = await page.$eval('#prMeta', (el) => el.innerText.replace(/\s+/g, ' '));
  console.log('meta:', meta.slice(0, 140));
  note(/CLOSED|OPEN|MERGED/i.test(meta), 'metadados com estado');
  note(/→/.test(meta), 'mostra branch de origem → destino');

  const chips = await page.$$eval('.pr-file', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
  note(chips.length >= 2, `arquivos listados (${chips.join(' | ')})`);

  const patchAll = await page.$eval('#prPatch', (el) => el.innerText);
  note(/^diff --git/m.test(patchAll), 'patch renderizado');

  // filtro por arquivo: clicar no primeiro arquivo (depois do "todos")
  await page.evaluate(() => document.querySelectorAll('.pr-file')[1]?.click());
  await new Promise((r) => setTimeout(r, 600));
  const patchOne = await page.$eval('#prPatch', (el) => el.innerText);
  const nAll = (patchAll.match(/^diff --git/gm) ?? []).length;
  const nOne = (patchOne.match(/^diff --git/gm) ?? []).length;
  note(nOne === 1 && nAll >= 1, `filtro por arquivo reduz o patch (${nAll} → ${nOne})`);

  await page.screenshot({ path: 'ops/out/ui-pr-review.png' });

  // badge na task (dados sintéticos: nenhuma task real tem PR agora)
  await page.evaluate(() => {
    if (state.tasks[0]) {
      state.tasks[0].prNumber = 6;
      state.tasks[0].prState = 'OPEN';
      renderTasks();
    }
  });
  await new Promise((r) => setTimeout(r, 400));
  const badge = await page.$eval('.pr-badge', (el) => el.innerText).catch(() => '');
  note(/PR #6/.test(badge), `badge de PR no card (${badge})`);
  await page.evaluate(() => document.querySelector('.pr-badge')?.click());
  await new Promise((r) => setTimeout(r, 1500));
  note(await page.$eval('#prModal', (el) => el.classList.contains('on')), 'clicar no badge abre a revisão');

  note(errors.length === 0, `sem erro de página (${errors.join(' · ') || 'nenhum'})`);
} finally {
  await browser.close();
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
