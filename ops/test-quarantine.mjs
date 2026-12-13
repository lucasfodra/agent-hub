// Quarentena de PR: PR com CI quebrado → watcher diagnostica, abre task com a
// correção no worktree do PR, aprovação empurra para a branch. Limpa tudo.
//   node ops/test-quarantine.mjs
// Gasta: 1 diagnóstico (agente barato) + 1 correção (agente com ferramentas).
import { execFileSync } from 'node:child_process';
import { writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const BRANCH = 'quarantine-test';
const WT = join('state', 'worktrees', 'quarantine-test');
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
  // --- PR que quebra o CI
  try { git('worktree', 'remove', '--force', WT); } catch { /* não existia */ }
  try { git('branch', '-D', BRANCH); } catch { /* não existia */ }
  rmSync(WT, { recursive: true, force: true });

  git('worktree', 'add', '-b', BRANCH, WT, 'main');
  writeFileSync(join(WT, 'quebra-quarentena.js'), 'function quebrado( {\n', 'utf8');
  execFileSync('git', ['add', '-A'], { cwd: WT });
  execFileSync('git', ['-c', 'user.name=HUB', '-c', 'user.email=hub@local', 'commit', '-m', 'teste: quebra o CI para a quarentena'], { cwd: WT, stdio: 'ignore' });
  execFileSync('git', ['push', '-u', 'origin', BRANCH], { stdio: 'ignore' });

  prNumber = gh('pr', 'create', '--head', BRANCH, '--base', 'main',
    '--title', 'teste: quarentena do CI', '--body', 'PR descartavel do teste de quarentena.').match(/\/pull\/(\d+)/)?.[1];
  note(Boolean(prNumber), `PR criado (#${prNumber})`);
  const shaBefore = git('rev-parse', `origin/${BRANCH}`);

  // --- espera o CI falhar
  let failed = false;
  for (let i = 0; i < 60; i++) {
    await wait(6000);
    const out = gh('pr', 'checks', String(prNumber), '--json', 'bucket', '--jq', '.[].bucket');
    if (/fail/i.test(out)) { failed = true; break; }
  }
  note(failed, 'CI falhou');
  if (!failed) throw new Error('CI nao falhou a tempo');

  // --- watcher com quarentena ligada
  await api('/api/watch', { projectId: 'hub', enabled: true, agentId: 'deepseek', maxPerHour: 2, quarantine: true });
  const cfg = await api('/api/watch');
  const hub = cfg.projects.find((p) => p.id === 'hub');
  note(hub?.enabled === true, 'watcher ligado no projeto hub');

  const tick = await api('/api/watch/tick', {});
  console.log('tick:', JSON.stringify(tick).slice(0, 220));
  note(tick.commented >= 1, `comentario de diagnostico (${tick.commented})`);

  // --- task de quarentena criada com diff
  let task = null;
  for (let i = 0; i < 40; i++) {
    const list = await api('/api/tasks?projectId=hub');
    task = list.tasks?.find((t) => t.quarantine && t.prNumber === Number(prNumber));
    if (task && task.state !== 'running') break;
    await wait(3000);
  }
  note(Boolean(task), `task de quarentena criada (${task?.id})`);
  note(task?.state === 'done', `task terminou com correcao (${task?.state})`);
  note((task?.diff?.files ?? 0) > 0, `diff proposto (${task?.diff?.files} arquivo(s))`);
  note(task?.prHead === BRANCH, `branch de destino gravada (${task?.prHead})`);

  const patch = await fetch(`${BASE}/api/tasks/${task.id}/diff`).then((r) => r.text());
  note(/^diff --git/m.test(patch), 'patch da correcao disponivel');
  console.log('--- patch ---\n' + patch.split('\n').slice(0, 12).join('\n'));

  // --- idempotencia: novo tick nao cria outra task
  const tick2 = await api('/api/watch/tick', {});
  const list2 = await api('/api/tasks?projectId=hub');
  const q2 = (list2.tasks ?? []).filter((t) => t.quarantine && t.prNumber === Number(prNumber));
  note(q2.length === 1, `nao duplica a quarentena (${q2.length} task(s)) · tick2 comentou ${tick2.commented}`);

  // --- aprovar: empurra para a branch do PR
  const applied = await api(`/api/tasks/${task.id}/apply`, {});
  note(applied.ok === true, `aprovacao empurrou a correcao (${applied.message})`);

  const shaAfter = git('rev-parse', `origin/${BRANCH}`);
  note(shaAfter !== shaBefore, `branch do PR avancou (${shaBefore.slice(0, 7)} -> ${shaAfter.slice(0, 7)})`);

  // depois de aprovada, a task fica aplicada e o worktree da quarentena sai
  const afterTasks = await api('/api/tasks?projectId=hub');
  const appliedTask = (afterTasks.tasks ?? []).find((t) => t.id === task.id);
  note(appliedTask?.state === 'applied', `task marcada como aplicada (${appliedTask?.state})`);
  note(!existsSync(join('state', 'worktrees', `pr-${prNumber}`)), 'worktree da quarentena removido');
} finally {
  if (prNumber) { try { gh('pr', 'close', prNumber); } catch { /* ja fechado */ } }
  try { git('push', 'origin', '--delete', BRANCH); } catch { /* sem branch remota */ }
  try { git('worktree', 'remove', '--force', WT); } catch { /* sem worktree */ }
  try { git('branch', '-D', BRANCH); } catch { /* sem branch local */ }
  try { git('worktree', 'remove', '--force', join('state', 'worktrees', `pr-${prNumber}`)); } catch { /* sem checkout */ }
  try { git('branch', '-D', `pr-${prNumber}`); } catch { /* sem branch local */ }
  await api('/api/watch', { projectId: 'hub', enabled: false }).catch(() => { /* noop */ });
  console.log('     limpeza concluida (watcher desligado)');
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
