// Testa o que mexe na lista de conversas: filtro, renomear no lugar, persistência.
//   node ops/test-ui-threads.mjs
// Cria uma conversa descartável, renomeia pela UI, confere e apaga.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const api = async (path, init) => (await fetch(`${BASE}${path}`, init)).json();
const created = await api('/api/threads', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ projectId: 'demo' }),
});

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
  await new Promise((r) => setTimeout(r, 800));

  // 1. filtro
  await page.click('#threadFind');
  await page.type('#threadFilter', 'anexo');
  await new Promise((r) => setTimeout(r, 300));
  const filtered = await page.$$eval('#threads .thread-item', (els) => els.map((e) => e.innerText));
  note(filtered.length > 0 && filtered.every((t) => /anexo/i.test(t)), `filtro "anexo" (${filtered.length} itens)`);

  await page.type('#threadFilter', 'zzzz');
  await new Promise((r) => setTimeout(r, 300));
  const empty = await page.$eval('#threads', (el) => el.innerText);
  note(/nada com/.test(empty), 'filtro sem resultado avisa');
  await page.screenshot({ path: 'ops/out/ui-filtro.png' });

  await page.keyboard.press('Escape');
  await new Promise((r) => setTimeout(r, 250));
  const back = await page.$eval('#threadFilterBox', (el) => el.hidden);
  note(back === true, 'Esc fecha o filtro');

  // 2. renomear pela UI (lápis na linha da conversa de teste)
  const row = await page.evaluateHandle((id) => {
    const items = [...document.querySelectorAll('#threads .thread-item')];
    return items.find((e) => /Nova conversa/.test(e.innerText)) ?? items[0];
  }, created.id);
  const box = await row.asElement()?.boundingBox();
  if (!box) throw new Error('não achei a conversa de teste');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await new Promise((r) => setTimeout(r, 200));
  const pen = await row.asElement().$('.thread-tools button:nth-child(2)');
  await pen.click();
  await new Promise((r) => setTimeout(r, 300));

  const editing = await page.$('.thread-rename');
  note(Boolean(editing), 'lápis abre o campo de renomear');
  await page.evaluate(() => { document.querySelector('.thread-rename').value = ''; });
  await page.type('.thread-rename', 'renomeada no teste');
  await page.keyboard.press('Enter');
  await new Promise((r) => setTimeout(r, 600));

  const listed = await page.$$eval('#threads .thread-item', (els) => els.map((e) => e.innerText));
  note(listed.some((t) => /renomeada no teste/.test(t)), 'nome novo aparece na lista');

  // 3. persistiu no servidor
  const saved = await api(`/api/threads/${created.id}`);
  note(saved.title === 'renomeada no teste', `servidor guardou o título (${saved.title})`);

  // 4. sobrevive ao reload
  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 800));
  const afterReload = await page.$$eval('#threads .thread-item', (els) => els.map((e) => e.innerText));
  note(afterReload.some((t) => /renomeada no teste/.test(t)), 'título sobrevive ao reload');

  // 5. fixar no topo
  const pinnedRow = await page.evaluateHandle(() => [...document.querySelectorAll('#threads .thread-item')]
    .find((e) => /renomeada no teste/.test(e.innerText)));
  const pbox = await pinnedRow.asElement()?.boundingBox();
  if (pbox) await page.mouse.move(pbox.x + pbox.width / 2, pbox.y + pbox.height / 2);
  await new Promise((r) => setTimeout(r, 200));
  await (await pinnedRow.asElement().$('.thread-tools button:nth-child(1)')).click();
  await new Promise((r) => setTimeout(r, 700));

  const layout = await page.evaluate(() => {
    const groups = [...document.querySelectorAll('#threads .tgroup')].map((e) => e.textContent.trim());
    const first = document.querySelector('#threads .thread-item');
    return { groups, firstItem: first?.innerText ?? '', pinned: first?.classList.contains('pinned') ?? false };
  });
  note(layout.groups[0] === 'fixadas', `grupo "fixadas" aparece primeiro (${layout.groups.join(' / ')})`);
  note(/renomeada no teste/.test(layout.firstItem) && layout.pinned, 'conversa fixada vai para o topo');

  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 800));
  const stillPinned = await page.evaluate(() => document.querySelector('#threads .thread-item')?.classList.contains('pinned') ?? false);
  note(stillPinned, 'fixar persiste no servidor');

  await page.screenshot({ path: 'ops/out/ui-renomear.png' });

  // 6. arquivar / desarquivar
  const arcRow = await page.evaluateHandle(() => [...document.querySelectorAll('#threads .thread-item')]
    .find((e) => e.classList.contains('pinned')));
  const abox = await arcRow.asElement()?.boundingBox();
  if (abox) await page.mouse.move(abox.x + abox.width / 2, abox.y + abox.height / 2);
  await new Promise((r) => setTimeout(r, 200));
  await (await arcRow.asElement().$('.thread-tools button:nth-child(3)')).click();
  await new Promise((r) => setTimeout(r, 800));

  const afterArchive = await page.evaluate(() => ({
    titles: [...document.querySelectorAll('#threads .thread-item')].map((e) => e.innerText),
    toggle: document.querySelector('#archivedBar')?.innerText ?? '',
    hidden: document.querySelector('#archivedBar')?.hidden,
  }));
  note(!afterArchive.titles.some((t) => /renomeada no teste/.test(t)), 'arquivada sai da lista');
  note(!afterArchive.hidden && /arquivada/i.test(afterArchive.toggle),
    `barra de arquivadas aparece (${afterArchive.toggle.trim()})`);

  await page.click('#archivedBar');
  await new Promise((r) => setTimeout(r, 400));
  const expanded = await page.$$eval('#threads .thread-item', (els) => els.map((e) => e.innerText));
  note(expanded.some((t) => /renomeada no teste/.test(t)), 'expandir mostra a arquivada');

  await page.evaluate(() => {
    const row = [...document.querySelectorAll('#threads .thread-item')].find((e) => /renomeada no teste/.test(e.innerText));
    row?.querySelectorAll('.thread-tools button')[2]?.click();
  });
  await new Promise((r) => setTimeout(r, 800));
  const backInList = await page.$$eval('#threads .thread-item', (els) => els.map((e) => e.innerText));
  note(backInList.some((t) => /renomeada no teste/.test(t)), 'desarquivar volta para a lista');
  await page.screenshot({ path: 'ops/out/ui-arquivar.png' });
  note(errors.length === 0, `sem erro de página (${errors.join(' · ') || 'nenhum'})`);
} finally {
  await browser.close();
  await fetch(`${BASE}/api/threads/${created.id}`, { method: 'DELETE' });
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
