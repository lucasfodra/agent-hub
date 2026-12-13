// Fila de revisão na UI: cria um PR descartável direto com git/gh (sem agente),
// confere a lista com CI, abre a revisão e limpa tudo no fim.
//   node ops/test-review-ui.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';

const BRANCH = 'fila-ui-test';
const WT = join('state', 'worktrees', 'fila-ui-test');
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8' }).trim();

let prNumber = null;
try {
  // --- setup: worktree isolado, commit, push e PR
  rmSync(WT, { recursive: true, force: true });
  try { git('worktree', 'remove', '--force', WT); } catch { /* não existia */ }
  try { git('branch', '-D', BRANCH); } catch { /* não existia */ }

  git('worktree', 'add', '-b', BRANCH, WT, 'main');
  writeFileSync(join(WT, 'fila-ui.md'), 'teste da fila de revisão\n', 'utf8');
  execFileSync('git', ['add', '-A'], { cwd: WT });
  execFileSync('git', ['-c', 'user.name=HUB', '-c', 'user.email=hub@local', 'commit', '-m', 'teste: fila de revisão'], { cwd: WT, stdio: 'ignore' });
  execFileSync('git', ['push', '-u', 'origin', BRANCH], { stdio: 'ignore' });
  const created = gh('pr', 'create', '--head', BRANCH, '--base', 'main', '--title', 'teste da fila de revisão', '--body', 'PR descartável do teste automatizado.');
  prNumber = created.match(/\/pull\/(\d+)/)?.[1];
  note(Boolean(prNumber), `PR de teste criado (#${prNumber})`);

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
    await new Promise((r) => setTimeout(r, 700));

    await page.select('#projectSel', 'hub');
    await new Promise((r) => setTimeout(r, 1500));
    await page.click('#gitBtn');
    // a lista depende do `gh pr list` (~2s); espera sair de "lendo…"
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 800));
      const txt = await page.$eval('#ghList', (el) => el.innerText).catch(() => '');
      if (txt && !/lendo…/.test(txt)) break;
    }

    const listTxt = await page.$eval('#ghList', (el) => el.innerText);
    console.log('fila:', listTxt.replace(/\n/g, ' | ').slice(0, 160));
    note(new RegExp(`#${prNumber}`).test(listTxt), `PR #${prNumber} na fila`);
    note(/✓|•|✕/.test(listTxt) || listTxt.length > 0, 'linha da fila renderizada');
    await page.screenshot({ path: 'ops/out/ui-fila-revisao.png' });

    // clicar abre a revisão
    await page.evaluate((n) => {
      const row = [...document.querySelectorAll('#ghList .gh-item')].find((e) => e.innerText.includes(`#${n}`));
      row?.click();
    }, prNumber);
    // a revisão faz gh pr view + gh pr diff: espera o meta sair de "lendo…"
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 800));
      const meta = await page.$eval('#prMeta', (el) => el.innerText).catch(() => '');
      if (meta && !/lendo…/.test(meta)) break;
    }
    note(await page.$eval('#prModal', (el) => el.classList.contains('on')), 'clicar na fila abre a revisão');

    const agents = await page.$$eval('#prAgent option', (els) => els.map((e) => e.value));
    note(agents.length > 0, `seletor de agente preenchido (${agents.join(', ')})`);
    note(await page.$eval('#prAskBtn', (el) => !el.disabled), 'botão de revisar disponível');
    const title = await page.$eval('#prMeta', (el) => el.innerText);
    note(new RegExp(`#?${prNumber}`).test(title) || title.includes('fila'), 'metadados do PR carregados');

    await page.screenshot({ path: 'ops/out/ui-pr-agent.png' });
    note(errors.length === 0, `sem erro de página (${errors.join(' · ') || 'nenhum'})`);
  } finally {
    await browser.close();
  }
} finally {
  // --- limpeza
  if (prNumber) { try { gh('pr', 'close', prNumber); } catch { /* já fechado */ } }
  try { git('push', 'origin', '--delete', BRANCH); } catch { /* sem branch remota */ }
  try { git('worktree', 'remove', '--force', WT); } catch { /* sem worktree */ }
  try { git('branch', '-D', BRANCH); } catch { /* sem branch local */ }
  console.log('     limpeza concluída (PR fechado, branch e worktree removidos)');
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
