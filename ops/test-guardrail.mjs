// Testa o guardrail de delegação de ponta a ponta, sem gastar cota:
// cria um request "pai" com agente inexistente (falha rápido, sem modelo)
// e tenta um "filho" — o hub deve recusar por profundidade quando maxDepth=0.
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const post = (body) => fetch(`${BASE}/api/run`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const pai = await post({ prompt: 'pai de teste', agentId: 'agente-inexistente' });
const paiJson = await pai.json();
console.log(`pai: HTTP ${pai.status} requestId=${paiJson.requestId ?? '-'}`);
await new Promise((r) => setTimeout(r, 800));

const filho = await post({ prompt: 'filho de teste', agentId: 'agy', parentRequestId: paiJson.requestId });
const filhoJson = await filho.json().catch(() => ({}));
console.log(`filho: HTTP ${filho.status} ${JSON.stringify(filhoJson)}`);

if (filho.status === 429) {
  console.log(`\nPASS  guardrail bloqueou a delegação (${filhoJson.code})`);
  console.log(`      mensagem para o agente: "${filhoJson.error}"`);
  process.exit(0);
}
console.log('\nFALHA  o filho deveria ter sido recusado');
process.exit(1);
