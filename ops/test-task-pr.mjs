// PR a partir da branch do worktree: guarda de projeto sem GitHub, criação
// (ou reaproveitamento) do PR e presença na lista. Limpa tudo no fim.
//   node ops/test-task-pr.mjs
// Precisa de uma task com diff no projeto `hub` (cria o PR e fecha depois).
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const api = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

// 1. projeto sem remote do GitHub recusa com motivo
const demoTasks = await api('/api/tasks?projectId=demo');
const demoTask = demoTasks.tasks?.find((t) => t.diff?.files);
if (demoTask) {
  const r = await api(`/api/tasks/${demoTask.id}/pr`, { title: 'nao deve criar' });
  note(r.status === 400 && /GitHub/.test(r.error ?? ''), `projeto sem remote recusa (${r.error})`);
} else {
  console.log('aviso: sem task com diff no demo — pulando a guarda');
}

// 2. task com diff no projeto hub → cria (ou reaproveita) o PR
const hubTasks = await api('/api/tasks?projectId=hub');
const hubTask = hubTasks.tasks?.find((t) => t.diff?.files && t.state !== 'discarded');
if (!hubTask) {
  console.log('aviso: sem task com diff no projeto hub — nada para propor');
} else {
  const pr = await api(`/api/tasks/${hubTask.id}/pr`, { title: 'teste do HUB: PR da branch do worktree' });
  note(pr.ok === true && /github\.com\/.+\/pull\/\d+/.test(pr.url ?? ''), `PR aberto/reaproveitado (${pr.url ?? pr.error})`);
  note(pr.branch === `hub/${hubTask.id}` || /^hub\//.test(pr.branch ?? ''), `branch correta (${pr.branch})`);

  const list = await api('/api/github/list?kind=pr&limit=50&projectId=hub');
  const num = (pr.url ?? '').match(/\/pull\/(\d+)/)?.[1];
  note(list.items?.some((i) => String(i.number) === num), `PR #${num} aparece na lista do painel`);

  // 3. UI: painel git mostra o PR
  const browser = await puppeteer.launch({
    headless: 'new', executablePath: existsSync(EDGE) ? EDGE : undefined,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto(BASE, { waitUntil: 'networkidle2' });
    await new Promise((r) => setTimeout(r, 700));
    await page.select('#projectSel', 'hub');
    await new Promise((r) => setTimeout(r, 1500));
    await page.click('#gitBtn');
    await new Promise((r) => setTimeout(r, 2000));
    const panel = await page.$eval('#ghList', (el) => el.innerText);
    console.log('painel PRs:', panel.replace(/\n/g, ' | ').slice(0, 140));
    note(new RegExp(`#${num}`).test(panel), `UI lista o PR #${num}`);
    await page.screenshot({ path: 'ops/out/ui-pr.png' });
  } finally {
    await browser.close();
  }

  // 4. limpeza: fecha o PR, apaga a branch remota e descarta o worktree
  if (num) {
    try {
      execFileSync('gh', ['pr', 'close', num, '--delete-branch'], { stdio: 'ignore' });
      console.log(`ok   PR #${num} fechado e branch remota apagada`);
    } catch { console.log(`aviso: não consegui fechar o PR #${num}`); }
  }
  const reject = await fetch(`${BASE}/api/tasks/${hubTask.id}/reject`, { method: 'POST' });
  console.log(`     worktree descartado (${reject.status})`);
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
