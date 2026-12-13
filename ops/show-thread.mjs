// Mostra as últimas mensagens da thread atual.
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const j = await fetch(`${BASE}/api/state`).then((r) => r.json());

console.log(`thread: ${j.thread?.title} (${j.thread?.messages?.length ?? 0} mensagens)\n`);
for (const m of (j.thread?.messages ?? []).slice(-8)) {
  const who = m.role === 'user' ? 'você' : (m.agentId ?? 'hub');
  console.log(`--- ${who} ${m.runId ? `(${m.runId.slice(0, 6)})` : ''}${m.reason ? ` [${m.reason}]` : ''}`);
  console.log((m.text || '(vazio)').slice(0, 900));
  if (m.tools?.length) console.log(`tools: ${m.tools.map((t) => t.name).join(', ')}`);
  console.log('');
}

console.log('tasks:');
for (const t of j.tasks ?? []) console.log(`  ${t.id} ${t.state} ${t.agentId} ${t.diff ? `+${t.diff.insertions}/-${t.diff.deletions}` : '-'}`);
