// Testa anexo, run com anexo e regeneração.
import { readFileSync } from 'node:fs';
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const j = (r) => r.json();

const state = await fetch(`${BASE}/api/state`).then(j);
const threadId = state.thread?.id && state.thread.id !== 'novo' ? state.thread.id : null;

// 1) upload
const upload = await fetch(`${BASE}/api/upload?name=nota.txt&threadId=${threadId ?? 'geral'}`, {
  method: 'POST',
  headers: { 'content-type': 'application/octet-stream' },
  body: Buffer.from('conteudo de teste do anexo'),
}).then(j);
console.log(`upload: ok=${upload.ok} name=${upload.name} size=${upload.size}`);
console.log(`  caminho: ${upload.path}`);

// 2) run com anexo (deepseek = barato)
const post = await fetch(`${BASE}/api/run`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    prompt: 'Responda apenas: ANEXO OK',
    agentId: 'deepseek',
    kind: 'bulk',
    attachments: [upload.path],
  }),
}).then(j);

let last;
for (;;) {
  await new Promise((r) => setTimeout(r, 400));
  const st = await fetch(`${BASE}/api/requests/${post.requestId}`).then(j);
  if (st.state === 'done') { last = st; break; }
}
console.log(`run com anexo: ${last.ok ? 'ok' : last.reason} · "${(last.text ?? '').trim()}"`);

// 3) regenerar a última resposta com outro agente/modelo
const t = await fetch(`${BASE}/api/threads`).then(j);
const currentId = t.threads[0]?.id;
const full = await fetch(`${BASE}/api/threads/${currentId}`).then(j);
const assistantMsg = [...full.messages].reverse().find((m) => m.role === 'assistant');
if (!assistantMsg) { console.log('sem mensagem de assistente para regenerar'); process.exit(1); }

const regen = await fetch(`${BASE}/api/regenerate`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ threadId: currentId, messageId: assistantMsg.id, agentId: 'deepseek', model: 'deepseek-flash', kind: 'bulk' }),
}).then(j);
console.log(`regenerate: ${JSON.stringify(regen)}`);

await new Promise((r) => setTimeout(r, 4000));
const after = await fetch(`${BASE}/api/threads/${currentId}`).then(j);
console.log(`mensagens antes=${full.messages.length} depois=${after.messages.length}`);
console.log(after.messages.slice(-2).map((m) => `${m.role}:${(m.text ?? '').slice(0, 30)}`).join(' | '));
