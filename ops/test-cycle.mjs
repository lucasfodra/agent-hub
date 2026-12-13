// Testa detecção de repetição (ciclo) sem gastar cota: o "pai" usa um agente
// inexistente (falha rápido) e o "filho" repete o mesmo pedido para o mesmo destino.
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const post = (body) => fetch(`${BASE}/api/run`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const prompt = `pedido repetido ${Date.now()}`;

const pai = await post({ prompt, agentId: 'agente-inexistente' });
const paiJson = await pai.json();
console.log(`pai: HTTP ${pai.status} id=${paiJson.requestId ?? '-'}`);
await new Promise((r) => setTimeout(r, 600));

const filho = await post({ prompt, agentId: 'agente-inexistente', parentRequestId: paiJson.requestId });
const filhoJson = await filho.json().catch(() => ({}));
console.log(`filho (mesmo pedido/destino): HTTP ${filho.status} ${JSON.stringify(filhoJson)}`);

if (filho.status === 429 && filhoJson.code === 'cycle') {
  console.log('\nPASS  ciclo detectado');
  process.exit(0);
}
console.log('\nFALHA  esperava 429/cycle');
process.exit(1);
