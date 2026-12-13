// Replay de run: UI (dados sintéticos) + persistência de ts numa run real.
//   node ops/test-replay.mjs      (a run real usa agy; se falhar, a parte B é pulada)
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };
const api = async (path, body, method) => {
  const r = await fetch(`${BASE}${path}`, body === undefined ? {} : {
    method: method ?? 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

const browser = await puppeteer.launch({
  headless: 'new', executablePath: existsSync(EDGE) ? EDGE : undefined,
  args: ['--no-sandbox', '--disable-gpu'],
});

let threadId = null;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 700));

  // A. renderização com dados sintéticos (não depende de cota)
  await page.evaluate(() => {
    const now = Date.now();
    openReplay({
      id: 'fake', role: 'assistant', agentId: 'teste', text: 'ok',
      ts: now - 6000, ms: 6100,
      usage: { input: 1200, output: 340 },
      costUsd: 0.002,
      tools: [
        { name: 'read_file', input: { path: 'README.md' }, output: 'linha 1 do readme', ts: now - 5000 },
        { name: 'grep_search', input: { pattern: 'hub' }, output: '3 ocorrências', ts: now - 4200 },
        { name: 'run_command', input: { command: 'git status' }, output: 'nothing to commit', ts: now - 3000 },
      ],
    });
  });
  await new Promise((r) => setTimeout(r, 400));
  const shown = await page.$eval('#replayModal', (el) => el.classList.contains('on'));
  note(shown, 'modal de replay abre');

  const rows = await page.$$eval('#replayBody tbody tr', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
  console.log('linhas:', rows.join(' | '));
  note(rows.length === 3, `três passos na timeline (${rows.length})`);
  note(rows.some((t) => /1\.0s/.test(t)), 'tempo absoluto desde o início');
  note(rows.some((t) => /\+\d+ms/.test(t)), 'delta entre passos');
  note(rows.some((t) => /linha 1 do readme/.test(t)), 'saída de cada passo aparece');
  const head = await page.$eval('#replayBody .spend-total', (el) => el.innerText.replace(/\s+/g, ' '));
  note(/6\.1s/.test(head), `duração da run no cabeçalho (${head})`);
  await page.screenshot({ path: 'ops/out/ui-replay.png' });
  await page.click('#replayClose');

  // A2. run antiga: sem ts por passo, mas com ordem e saída
  await page.evaluate(() => {
    const now = Date.now();
    openReplay({
      id: 'old', role: 'assistant', agentId: 'antigo', text: 'feito', ts: now - 9000,
      tools: [
        { name: 'read_file', input: { path: 'a.md' }, output: 'conteúdo antigo' },
        { name: 'run_command', input: { command: 'ls' }, output: 'a.md b.md' },
      ],
    });
  });
  await new Promise((r) => setTimeout(r, 400));
  const oldBody = await page.$eval('#replayBody', (el) => el.innerText);
  note(/run antiga/i.test(oldBody), 'run antiga avisa que não tem horário');
  note(/conteúdo antigo/.test(oldBody), 'saída antiga continua visível');
  await page.click('#replayClose');

  // B. run real: o ts tem que ser gravado
  const created = await api('/api/threads', { projectId: 'demo' });
  threadId = created.id;
  await api('/api/run', {
    prompt: 'Leia o arquivo README.md do projeto e responda apenas a primeira linha.',
    agentId: 'agy', threadId, projectId: 'demo', access: 'sandbox',
  });

  let msg = null;
  const started = Date.now();
  while (Date.now() - started < 120_000) {
    const t = await api(`/api/threads/${threadId}`, undefined, 'GET');
    const last = (t.messages ?? []).at(-1);
    if (last?.role === 'assistant' && (last.text ?? '').length) { msg = last; break; }
    await new Promise((r) => setTimeout(r, 1500));
  }

  if (!msg) {
    console.log('aviso: a run com agy não terminou — parte B pulada');
  } else {
    const withTs = (msg.tools ?? []).filter((t) => typeof t.ts === 'number');
    note((msg.tools ?? []).length > 0, `a run executou ferramentas (${(msg.tools ?? []).length})`);
    note(withTs.length === (msg.tools ?? []).length && withTs.length > 0, `todas com timestamp (${withTs.length})`);
  }

  note(errors.length === 0, `sem erro de página (${errors.join(' · ') || 'nenhum'})`);
} finally {
  await browser.close();
  if (threadId) await fetch(`${BASE}/api/threads/${threadId}`, { method: 'DELETE' });
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
