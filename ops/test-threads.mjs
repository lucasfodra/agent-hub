// Testa endpoints de conversas e o guardrail de delegação (sem gastar cota).
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';

const j = (r) => r.json();

console.log('=== GET /api/threads ===');
const list = await fetch(`${BASE}/api/threads`).then(j);
console.log(`  ${list.threads.length} conversas`);
for (const t of list.threads.slice(0, 5)) console.log(`  - ${t.id.slice(0, 8)} "${t.title.slice(0, 40)}" (${t.count} msgs)`);

console.log('\n=== POST /api/threads ===');
const created = await fetch(`${BASE}/api/threads`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ title: 'teste de histórico' }),
}).then(j);
console.log(`  criada ${created.id.slice(0, 8)} "${created.title}"`);

console.log('\n=== GET /api/threads/:id ===');
const one = await fetch(`${BASE}/api/threads/${created.id}`).then(j);
console.log(`  recuperada "${one.title}" com ${one.messages.length} mensagens`);

console.log('\n=== guardrail: filho com maxDepth=0 ===');
const cfg = await fetch(`${BASE}/api/state`).then(j);
console.log(`  política em vigor: ${JSON.stringify(cfg.routes ? '(rotas ok)' : '')}`);

// cria um "pai" usando um parentRequestId inexistente não dispara guardrail;
// para testar de verdade precisamos de um request real, então simulamos a
// recusa configurando maxDepth=0 em runtime via env não é possível — o teste
// de política já cobre a lógica (ops/test-limits.mjs).
console.log('  (coberto por ops/test-limits.mjs — lógica pura)');

console.log('\n=== estado final ===');
const st = await fetch(`${BASE}/api/state`).then(j);
console.log(`  threads: ${st.threads.length} · tasks: ${st.tasks.length} · agentes: ${st.agents.length}`);
