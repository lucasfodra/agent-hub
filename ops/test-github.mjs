// GitHub na UI e no MCP: status do repo, lista e criação de issue (com limpeza).
//   node ops/test-github.mjs
// O projeto `hub` tem remote do GitHub; o `demo` não tem (caso de erro).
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

// --- API
const semRemote = await api('/api/github/status?projectId=demo');
note(semRemote.ok === false && /remote/i.test(semRemote.error ?? ''), `projeto sem GitHub recusa com motivo (${semRemote.error})`);

const hub = await api('/api/github/status?projectId=hub');
note(hub.ok === true && /hub-agentes/.test(hub.repo ?? ''), `status acha o repo (${hub.repo})`);

const vazio = await api('/api/github/issue', { projectId: 'hub', title: '' });
note(vazio.status === 400, `issue sem título é recusada (${vazio.status})`);

// cria de verdade e apaga em seguida (repo é seu; sem lixo no fim)
const created = await api('/api/github/issue', {
  projectId: 'hub',
  title: `teste automatizado do hub ${new Date().toISOString().slice(0, 16)}`,
  body: 'Issue criada por ops/test-github.mjs para validar a criação. Será apagada em seguida.',
});
note(created.ok === true && /github\.com/.test(created.url ?? ''), `issue criada (${created.url ?? created.error})`);

if (created.ok) {
  const number = (created.url.match(/\/issues\/(\d+)/) ?? [])[1];
  const list = await api('/api/github/list?kind=issue&limit=50&projectId=hub');
  note(list.items?.some((i) => String(i.number) === number), `issue aparece na lista (#${number})`);
  try {
    execFileSync('gh', ['issue', 'delete', number, '--yes'], { cwd: '.', stdio: 'ignore' });
    console.log(`ok   issue #${number} apagada do repo`);
  } catch {
    try {
      execFileSync('gh', ['issue', 'close', number, '-c', 'teste automatizado'], { cwd: '.', stdio: 'ignore' });
      console.log(`ok   issue #${number} fechada (sem permissão de apagar)`);
    } catch { console.log(`aviso: não consegui limpar a issue #${number}`); }
  }
}

// --- UI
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

  await page.select('#projectSel', 'hub');
  await new Promise((r) => setTimeout(r, 1500));
  await page.click('#gitBtn');
  // o painel espera `gh` (status + lista + refresh dos PRs): espera estabilizar
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 800));
    const repo = await page.$eval('#ghRepo', (el) => el.innerText).catch(() => '—');
    const list = await page.$eval('#ghList', (el) => el.innerText).catch(() => '');
    if (repo && repo !== '—' && list && !/lendo…/.test(list)) break;
  }

  const repo = await page.$eval('#ghRepo', (el) => el.innerText);
  note(/hub-agentes/.test(repo), `painel mostra o repo (${repo})`);

  await page.click('#ghIssues');
  await new Promise((r) => setTimeout(r, 1500));
  const listTxt = await page.$eval('#ghList', (el) => el.innerText);
  console.log('lista de issues:', listTxt.replace(/\n/g, ' | ').slice(0, 160));
  note(/nenhum issue|#\d+/.test(listTxt), 'aba de issues responde');
  await page.screenshot({ path: 'ops/out/ui-github.png' });

  note(errors.length === 0, `sem erro de página (${errors.join(' · ') || 'nenhum'})`);
} finally {
  await browser.close();
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
