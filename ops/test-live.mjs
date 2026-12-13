// Verifica o feed de atividade: run.start com messageId, eventos tool com input.
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const [prompt, agent, kind] = [
  process.argv[2] ?? 'Leia o arquivo README.md e responda apenas o titulo da primeira linha.',
  process.argv[3] ?? 'agy',
  process.argv[4] ?? 'plan',
];

const res = await fetch(`${BASE}/api/stream`);
const reader = res.body.getReader();
const dec = new TextDecoder();
let buf = '';
const seen = [];

const pump = (async () => {
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      for (const line of chunk.split('\n')) {
        if (!line.startsWith('data:')) continue;
        let e; try { e = JSON.parse(line.slice(5).trim()); } catch { continue; }
        if (e.type === 'run.start') {
          console.log(`run.start  agente=${e.agentId} modelo=${e.model} messageId=${String(e.messageId).slice(0, 8)}`);
          seen.push('start');
        }
        if (e.type === 'tool') {
          console.log(`tool       ${e.name}  input=${JSON.stringify(e.input ?? null).slice(0, 110)}`);
          seen.push('tool');
        }
        if (e.type === 'run.end') { console.log(`run.end    ${e.ok ? 'ok' : e.reason}  ${e.ms}ms`); seen.push('end'); }
      }
    }
  }
})();

const post = await fetch(`${BASE}/api/run`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ prompt, agentId: agent, kind }),
}).then((r) => r.json());

for (;;) {
  await new Promise((r) => setTimeout(r, 500));
  const st = await fetch(`${BASE}/api/requests/${post.requestId}`).then((r) => r.json());
  if (st.state === 'done') { console.log(`resposta   ${JSON.stringify((st.text ?? '').slice(0, 80))}`); break; }
  if (Date.now() - post.startedAt > 180_000) break;
}

await new Promise((r) => setTimeout(r, 300));
await reader.cancel().catch(() => {});
await pump.catch(() => {});

console.log(`\neventos: ${seen.join(' → ')}`);
console.log(seen.includes('start') && seen.includes('tool') && seen.includes('end')
  ? 'PASS  feed completo (start, tool, end)'
  : 'ATENÇÃO  feed incompleto');
