// Paleta (Ctrl+K) e shell na UI.
//   node ops/test-shell.mjs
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

  // 1. paleta
  await page.keyboard.down('Control');
  await page.keyboard.press('k');
  await page.keyboard.up('Control');
  await new Promise((r) => setTimeout(r, 300));
  note(await page.$eval('#palette', (el) => el.classList.contains('on')), 'Ctrl+K abre a paleta');

  await page.type('#paletteInput', 'git');
  await new Promise((r) => setTimeout(r, 250));
  const items = await page.$$eval('#paletteList .pal-item', (els) => els.map((e) => e.innerText));
  note(items.some((t) => /git/i.test(t)), `filtro acha "git" (${items.length} itens)`);
  await page.screenshot({ path: 'ops/out/ui-palette.png' });

  await page.keyboard.press('Enter');
  await new Promise((r) => setTimeout(r, 900));
  note(await page.$eval('#gitModal', (el) => el.classList.contains('on')), 'Enter executa o comando escolhido');
  await page.keyboard.press('Escape');
  await new Promise((r) => setTimeout(r, 300));
  note(await page.$eval('#gitModal', (el) => !el.classList.contains('on')), 'Esc fecha o modal');

  // 2. shell
  await page.click('#shellBtn');
  await new Promise((r) => setTimeout(r, 300));
  await page.click('#shellInput');
  await page.type('#shellInput', 'echo hub-shell-ok');
  await page.keyboard.press('Enter');

  const started = Date.now();
  let out = '';
  while (Date.now() - started < 20_000) {
    out = await page.$eval('#shellOut', (el) => el.innerText);
    if (/saiu 0/.test(out)) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  note(/hub-shell-ok/.test(out), 'shell mostra a saída do comando');
  note(/saiu 0/.test(out), 'shell mostra o código de saída');

  // 3. comando que falha
  await page.click('#shellInput');
  await page.type('#shellInput', 'comando-que-nao-existe-xyz');
  await page.keyboard.press('Enter');
  const t2 = Date.now();
  let out2 = '';
  while (Date.now() - t2 < 20_000) {
    out2 = await page.$eval('#shellOut', (el) => el.innerText);
    if ((out2.match(/saiu /g) ?? []).length >= 2) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  note(/saiu [1-9]/.test(out2), 'comando inválido devolve código diferente de zero');
  await page.screenshot({ path: 'ops/out/ui-shell.png' });

  note(errors.length === 0, `sem erro de página (${errors.join(' · ') || 'nenhum'})`);

  // 4. busca no conteúdo das mensagens, pela paleta
  await page.keyboard.press('Escape');
  await new Promise((r) => setTimeout(r, 200));
  await page.keyboard.down('Control');
  await page.keyboard.press('k');
  await page.keyboard.up('Control');
  await page.type('#paletteInput', 'anexo');
  await new Promise((r) => setTimeout(r, 900));
  const msgs = await page.$$eval('#paletteList .pal-item', (els) => els.map((e) => e.innerText));
  note(msgs.some((t) => /mensagem/i.test(t)), `paleta busca dentro das mensagens (${msgs.length} itens)`);
  await page.screenshot({ path: 'ops/out/ui-busca.png' });

  const clicked = await page.evaluate(() => {
    const row = [...document.querySelectorAll('#paletteList .pal-item')]
      .find((e) => (e.querySelector('.k')?.textContent ?? '').toLowerCase() === 'mensagem');
    if (!row) return false;
    row.click();
    return true;
  });
  await new Promise((r) => setTimeout(r, 900));
  const flashed = await page.$$eval('.msg.flash', (els) => els.length).catch(() => 0);
  note(clicked && flashed === 1, `clicar no resultado abre a conversa e destaca a mensagem (${flashed})`);

  // 5. busca em arquivos do projeto
  await page.keyboard.press('Escape');
  await new Promise((r) => setTimeout(r, 200));
  await page.keyboard.down('Control');
  await page.keyboard.press('k');
  await page.keyboard.up('Control');
  await page.type('#paletteInput', 'notas');
  await new Promise((r) => setTimeout(r, 1200));
  const items2 = await page.$$eval('#paletteList .pal-item .k', (els) => els.map((e) => e.innerText));
  note(items2.some((t) => /arquivo/i.test(t)), `paleta acha arquivo do projeto (${items2.join(', ')})`);

  const opened = await page.evaluate(() => {
    const row = [...document.querySelectorAll('#paletteList .pal-item')]
      .find((e) => (e.querySelector('.k')?.textContent ?? '').toLowerCase() === 'arquivo');
    if (!row) return false;
    row.click();
    return true;
  });
  await new Promise((r) => setTimeout(r, 1200));
  const filesOn = await page.$eval('#filesModal', (el) => el.classList.contains('on'));
  const where = await page.$eval('#filesPath', (el) => el.innerText);
  note(opened && filesOn, 'clicar no arquivo abre o modal de arquivos');
  note(/notas\.md/.test(where), `modal aponta o arquivo (${where})`);
  await page.screenshot({ path: 'ops/out/ui-busca-arquivo.png' });
} finally {
  await browser.close();
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
