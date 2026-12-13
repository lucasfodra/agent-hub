// Editor de arquivo: abrir, editar, Ctrl+S, conferir no disco.
//   node ops/test-editor.mjs
// Cria sandbox/demo-project/teste-editor.md, edita pela UI e apaga no fim.
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const FILE = join('sandbox', 'demo-project', 'teste-editor.md');
const BEFORE = 'linha um\nlinha dois\n';
const ADDED = 'linha tres\n';

writeFileSync(FILE, BEFORE, 'utf8');

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const browser = await puppeteer.launch({
  headless: 'new', executablePath: existsSync(EDGE) ? EDGE : undefined,
  args: ['--no-sandbox', '--disable-gpu'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  page.on('dialog', (d) => d.accept());

  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 700));
  await page.click('#filesBtn');
  await new Promise((r) => setTimeout(r, 800));

  const item = await page.evaluateHandle(() => [...document.querySelectorAll('#fileList .file-item')]
    .find((e) => e.innerText.includes('teste-editor.md')));
  if (!item.asElement()) throw new Error('arquivo de teste não apareceu na lista (guarde em sandbox/demo-project)');
  await item.asElement().click();
  await new Promise((r) => setTimeout(r, 500));

  const loaded = await page.$eval('#filePreview', (el) => el.textContent);
  note(loaded.includes('linha um'), 'abre o conteúdo para leitura');

  await page.click('#fileEdit');
  await new Promise((r) => setTimeout(r, 300));
  note(await page.$eval('#fileEditor', (el) => !el.hidden), 'editar troca o preview pelo editor');

  await page.click('#fileEditor');
  await page.evaluate(() => {
    const t = document.querySelector('#fileEditor');
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
  });
  await page.type('#fileEditor', ADDED);
  await new Promise((r) => setTimeout(r, 200));
  const dirty = await page.$eval('#fileDirty', (el) => el.textContent);
  note(/alterado/.test(dirty), 'marca "alterado" ao digitar');

  // Ctrl+S é atalho do navegador: confere o handler por evento sintético e salva
  // pelo botão (o caminho que o usuário vê).
  await page.evaluate(() => {
    const t = document.querySelector('#fileEditor');
    t.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await new Promise((r) => setTimeout(r, 900));
  const afterShortcut = readFileSync(FILE, 'utf8');
  note(afterShortcut.includes('linha tres'), 'Ctrl+S (evento) aciona o salvar');

  if (!afterShortcut.includes('linha tres')) {
    await page.click('#fileEdit');
    await new Promise((r) => setTimeout(r, 900));
  }

  const onDisk = readFileSync(FILE, 'utf8');
  note(onDisk.includes('linha tres'), 'gravou no disco');
  note((await page.$eval('#fileDirty', (el) => el.textContent)) === '', 'limpa o marcador depois de salvar');
  note(await page.$eval('#filePreview', (el) => !el.hidden), 'volta para leitura depois de salvar');

  await page.screenshot({ path: 'ops/out/ui-editor.png' });
} finally {
  await browser.close();
  rmSync(FILE, { force: true });
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
