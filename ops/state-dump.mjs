// Mostra o estado atual do hubd no terminal.
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';

try {
  const j = await fetch(`${BASE}/api/state`).then((r) => r.json());

  console.log(`projeto: ${j.project.root}`);
  console.log(`git: ${j.project.repoMode ? 'worktree por task' : 'sem repo'} · branch base ${j.project.baseBranch ?? '-'}`);
  console.log(`thread: ${j.thread?.title ?? '-'} (${j.thread?.messages?.length ?? 0} mensagens)`);

  console.log('\nagentes:');
  for (const a of j.agents) {
    const pools = a.pools?.length ? ` pools: ${a.pools.map((p) => `${p.pool} ${p.remainingPct}%`).join(', ')}` : '';
    const blocked = a.blocked && Object.keys(a.blocked).length ? ` bloqueado: ${Object.keys(a.blocked).join(',')}` : '';
    console.log(`  ${a.id.padEnd(9)} ${a.state.padEnd(9)} ${(a.model ?? '').padEnd(26)}${blocked}${pools}`);
  }

  console.log('\ntasks:');
  if (!j.tasks.length) console.log('  (nenhuma)');
  for (const t of j.tasks) {
    const d = t.diff ? `+${t.diff.insertions}/-${t.diff.deletions} em ${t.diff.files} arq.` : 'sem diff';
    console.log(`  ${t.id}  ${t.state.padEnd(9)} ${t.agentId.padEnd(9)} ${d}`);
    console.log(`           "${t.prompt.slice(0, 70)}"`);
  }
} catch (e) {
  console.error(`falha ao falar com o hubd: ${e.message}`);
  process.exit(1);
}
