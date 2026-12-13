// Comparar agentes pela UI: escolhe dois baratos, roda e confere os cartões.
//   node ops/test-compare.mjs      (gasta ~US$ 0,0002 + cota agy)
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
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 700));

  await page.click('#compareBtn');
  await new Promise((r) => setTimeout(r, 400));

  const picks = await page.$$eval('#compareWho label', (els) => els.map((e) => ({ id: e.innerText.trim(), on: e.classList.contains('on') })));
  const on = picks.filter((p) => p.on).map((p) => p.id);
  note(on.length === 2, `dois agentes pré-selecionados (${on.join(', ')})`);
  note(on.every((id) => /deepseek|agy|codex/.test(id)), 'padrão não gasta cota do Claude');

  await page.click('#comparePrompt');
  await page.type('#comparePrompt', 'Uma linha: qual a capital do Brasil?');
  await page.click('#compareRun');

  const started = Date.now();
  let cards = 0;
  while (Date.now() - started < 90_000) {
    cards = await page.$$eval('#compareResults .compare-card', (els) => els.length).catch(() => 0);
    if (cards >= 2) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  note(cards === 2, `dois cartões de resultado (${cards})`);

  const texts = await page.$$eval('#compareResults .compare-card .t', (els) => els.map((e) => e.innerText));
  note(texts.some((t) => /bras[íi]lia/i.test(t)), 'resposta aparece no cartão');
  await page.screenshot({ path: 'ops/out/ui-compare.png' });
  note(errors.length === 0, `sem erro de página (${errors.join(' · ') || 'nenhum'})`);
} finally {
  await browser.close();
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
