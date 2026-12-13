// Card de tarefa: lista por arquivo e patch individual no modal.
//   node ops/test-task-files.mjs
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
  await new Promise((r) => setTimeout(r, 900));

  const rows = await page.$$eval('.task-file .p', (els) => els.map((e) => e.innerText));
  note(rows.length > 0, `card lista arquivos (${rows.join(', ') || 'nenhum'})`);

  if (rows.length) {
    await page.click('.task-file');
    await new Promise((r) => setTimeout(r, 700));
    const shown = await page.$eval('#modal', (el) => el.classList.contains('on'));
    const title = await page.$eval('#modalTitle', (el) => el.innerText);
    const body = await page.$eval('#diffText', (el) => el.innerText);
    note(shown, 'clicar no arquivo abre o modal');
    note(rows[0] && title.includes(rows[0]), `título aponta o arquivo (${title})`);
    note(/^diff --git/m.test(body), 'modal mostra o patch daquele arquivo');
    const files = (body.match(/^diff --git/gm) ?? []).length;
    note(files === 1, `só um arquivo no patch (${files})`);
    await page.screenshot({ path: 'ops/out/ui-task-file.png' });
  }

  note(errors.length === 0, `sem erro de página (${errors.join(' · ') || 'nenhum'})`);
} finally {
  await browser.close();
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
