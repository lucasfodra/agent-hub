// Valida: navegador de arquivos, ledger de gastos e uma run real barata (DeepSeek).
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const j = (r) => r.json();

const files = await fetch(`${BASE}/api/files?path=.`).then(j);
console.log(`arquivos na raiz: ${files.entries?.map((e) => (e.dir ? e.name + '/' : e.name)).join(' ') ?? files.error}`);

const readme = await fetch(`${BASE}/api/file?path=README.md`).then(j);
console.log(`README.md: ${readme.size ?? 0} bytes · começa com "${(readme.content ?? readme.error ?? '').slice(0, 40)}…"`);

const guard = await fetch(`${BASE}/api/files?path=../`).then(j);
console.log(`tentativa de sair do projeto: ${guard.error ? `bloqueada (${guard.error})` : 'PERMITIDA (falha!)'}`);

const before = await fetch(`${BASE}/api/usage?range=day`).then(j);
console.log(`gastos antes: ${before.total.runs} runs · $${before.total.costUsd.toFixed(4)}`);

const post = await fetch(`${BASE}/api/run`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ prompt: 'Responda apenas: OK', agentId: 'deepseek', kind: 'bulk' }),
}).then(j);

for (;;) {
  await new Promise((r) => setTimeout(r, 400));
  const st = await fetch(`${BASE}/api/requests/${post.requestId}`).then(j);
  if (st.state === 'done') { console.log(`run deepseek: ${st.ok ? 'ok' : st.reason} · "${(st.text ?? '').trim()}"`); break; }
}

const after = await fetch(`${BASE}/api/usage?range=day`).then(j);
const ds = after.byAgent.find((a) => a.agent === 'deepseek');
console.log(`gastos depois: ${after.total.runs} runs · $${after.total.costUsd.toFixed(6)}`);
console.log(`  por agente: ${after.byAgent.map((a) => `${a.agent}=${a.runs}`).join(' ') || '-'}`);
if (ds) console.log(`  deepseek: ${ds.runs} run · in ${ds.input} · out ${ds.output} · $${ds.costUsd.toFixed(6)}`);
