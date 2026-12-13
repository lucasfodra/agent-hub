// Revisão automática do CI: cria um PR que quebra o CI, espera falhar, roda o
// watcher e confere o comentário do agente. Limpa tudo no fim.
//   node ops/test-watch-ci.mjs        (gasta 1 run do agente configurado)
import { execFileSync } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const BRANCH = 'ci-fail-test';
const WT = join('state', 'worktrees', 'ci-fail-test');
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
  // --- PR que quebra o CI de propósito
  try { git('worktree', 'remove', '--force', WT); } catch { /* não existia */ }
  try { git('branch', '-D', BRANCH); } catch { /* não existia */ }
  rmSync(WT, { recursive: true, force: true });

  git('worktree', 'add', '-b', BRANCH, WT, 'main');
  writeFileSync(join(WT, 'quebra-ci.js'), 'const quebrado = ;\n', 'utf8');
  execFileSync('git', ['add', '-A'], { cwd: WT });
  execFileSync('git', ['-c', 'user.name=HUB', '-c', 'user.email=hub@local', 'commit', '-m', 'teste: quebra o CI de propósito'], { cwd: WT, stdio: 'ignore' });
  execFileSync('git', ['push', '-u', 'origin', BRANCH], { stdio: 'ignore' });

  prNumber = gh('pr', 'create', '--head', BRANCH, '--base', 'main',
    '--title', 'teste: CI falhando para o watcher', '--body', 'PR descartável do teste de revisão automática. Vai falhar de propósito.').match(/\/pull\/(\d+)/)?.[1];
  note(Boolean(prNumber), `PR de teste criado (#${prNumber})`);

  // --- espera o CI falhar
  let failed = false;
  for (let i = 0; i < 60; i++) {
    await wait(6000);
    const out = gh('pr', 'checks', String(prNumber), '--json', 'bucket', '--jq', '.[].bucket');
    if (/fail/i.test(out)) { failed = true; break; }
    if (i % 5 === 0) console.log(`     ...aguardando CI (${out.replace(/\s+/g, ',')})`);
  }
  note(failed, 'CI falhou (como esperado)');
  if (!failed) throw new Error('CI não falhou a tempo');

  // --- watcher precisa estar ligado
  const before = await api('/api/watch');
  if (!before.enabled) await api('/api/watch', { enabled: true, agentId: 'deepseek', maxPerHour: 2 });

  const tick = await api('/api/watch/tick', {});
  console.log('tick:', JSON.stringify(tick).slice(0, 200));
  note(tick.ok === true && tick.scanned >= 1, `varredura rodou (${tick.scanned} PRs)`);
  note(tick.commented === 1, `comentário publicado pelo watcher (${tick.commented})`);

  const comments = gh('pr', 'view', String(prNumber), '--json', 'comments', '--jq', '.comments[].body');
  note(/CI falhou — diagnóstico do agente/i.test(comments), 'comentário de diagnóstico no PR');
  console.log('--- comentário ---\n' + comments.split('\n').slice(0, 12).join('\n'));

  // --- idempotência: segundo tick não comenta de novo
  const tick2 = await api('/api/watch/tick', {});
  note(tick2.commented === 0, `segundo tick não repete (${tick2.commented})`);
} finally {
  if (prNumber) {
    try { gh('pr', 'close', prNumber); } catch { /* já fechado */ }
  }
  try { git('push', 'origin', '--delete', BRANCH); } catch { /* sem branch remota */ }
  try { git('worktree', 'remove', '--force', WT); } catch { /* sem worktree */ }
  try { git('branch', '-D', BRANCH); } catch { /* sem branch local */ }
  await api('/api/watch', { enabled: false }).catch(() => console.log('aviso: não consegui desligar o watcher pela API'));
  console.log('     limpeza concluída (watcher desligado)');
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
