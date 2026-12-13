// Merge guardado: PR descartável → recusa fora de CLEAN, pronto quando o CI
// passa, botão habilitado na UI. NÃO mergeia de verdade (o repo é o seu).
//   node ops/test-merge-gate.mjs
import { execFileSync } from 'node:child_process';
import { writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';

const BRANCH = 'merge-gate-test';
const WT = join('state', 'worktrees', 'merge-gate-test');
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8' }).trim();
const api = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

let prNumber = null;
try {
  // --- PR trivial (não quebra nada)
  try { git('worktree', 'remove', '--force', WT); } catch { /* não existia */ }
  try { git('branch', '-D', BRANCH); } catch { /* não existia */ }
  rmSync(WT, { recursive: true, force: true });

  git('worktree', 'add', '-b', BRANCH, WT, 'main');
  writeFileSync(join(WT, 'teste-merge.md'), `teste do gate de merge ${Date.now()}\n`, 'utf8');
  execFileSync('git', ['add', '-A'], { cwd: WT });
  execFileSync('git', ['-c', 'user.name=HUB', '-c', 'user.email=hub@local', 'commit', '-m', 'teste: gate de merge'], { cwd: WT, stdio: 'ignore' });
  execFileSync('git', ['push', '-u', 'origin', BRANCH], { stdio: 'ignore' });

  prNumber = gh('pr', 'create', '--head', BRANCH, '--base', 'main',
    '--title', 'teste: gate de merge', '--body', 'PR descartável do teste do gate de merge.').match(/\/pull\/(\d+)/)?.[1];
  note(Boolean(prNumber), `PR criado (#${prNumber})`);

  // --- ainda não está pronto: merge tem que ser recusado com 409
  const early = await api(`/api/github/pr/${prNumber}/merge`, { projectId: 'hub', method: 'squash' });
  note(early.status === 409, `merge recusado antes de ficar pronto (${early.status}: ${early.error})`);

  // --- espera o CI concluir
  let clean = false;
  for (let i = 0; i < 60; i++) {
    await wait(6000);
    const view = await api(`/api/github/pr/${prNumber}?projectId=hub`);
    if (view.pr?.mergeStateStatus === 'CLEAN') { clean = true; break; }
    if (i % 5 === 0) console.log(`     ...mergeStateStatus=${view.pr?.mergeStateStatus} ci=${view.pr?.ci}`);
  }
  note(clean, 'PR ficou CLEAN depois do CI');

  const view = await api(`/api/github/pr/${prNumber}?projectId=hub`);
  note(view.pr?.ready === true, `campo ready=true (${view.pr?.ready})`);
  note(view.pr?.ci === 'success', `ci=success no PR (${view.pr?.ci})`);
  note(view.pr?.mergeStateStatus === 'CLEAN', `mergeStateStatus CLEAN (${view.pr?.mergeStateStatus})`);

  // --- UI: botão de merge habilitado e estado na tela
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
    await new Promise((r) => setTimeout(r, 2500));
    await page.evaluate((n) => openPr(n), prNumber);
    await new Promise((r) => setTimeout(r, 3000));

    const stateText = await page.$eval('#prMergeState', (el) => el.innerText);
    console.log('estado do merge:', stateText);
    note(/pronto/i.test(stateText), 'UI mostra "pronto"');
    note(await page.$eval('#prMergeBtn', (el) => !el.disabled), 'botão de merge habilitado');
    await page.screenshot({ path: 'ops/out/ui-merge-gate.png' });
    note(errors.length === 0, `sem erro de página (${errors.join(' · ') || 'nenhum'})`);
  } finally {
    await browser.close();
  }
} finally {
  if (prNumber) { try { gh('pr', 'close', prNumber); } catch { /* já fechado */ } }
  try { git('push', 'origin', '--delete', BRANCH); } catch { /* sem branch remota */ }
  try { git('worktree', 'remove', '--force', WT); } catch { /* sem worktree */ }
  try { git('branch', '-D', BRANCH); } catch { /* sem branch local */ }
  console.log('     limpeza concluída (nada foi mergeado no main)');
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
