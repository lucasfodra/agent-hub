// Regenerar não pode duplicar a pergunta do usuário.
//   node ops/test-regenerate.mjs     (gasta ~US$ 0,0004 — dois runs DeepSeek)
import { existsSync } from 'node:fs';

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const api = async (path, body, method) => {
  const r = await fetch(`${BASE}${path}`, body === undefined ? {} : {
    method: method ?? 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

const waitRun = async (threadId, want) => {
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    const t = await api(`/api/threads/${threadId}`, undefined, 'GET');
    const msgs = t.messages ?? [];
    const done = msgs.length >= want
      && msgs.at(-1)?.role === 'assistant'
      && (msgs.at(-1)?.text ?? '').trim().length > 0;
    if (done) return t;
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new Error('timeout esperando a run');
};

const created = await api('/api/threads', { projectId: 'demo' });
const id = created.id;
const PROMPT = 'Responda apenas: regen-ok';

try {
  await api('/api/run', { prompt: PROMPT, agentId: 'deepseek', threadId: id, projectId: 'demo' });
  let t = await waitRun(id, 2);
  note(t.messages.length === 2, `primeira run: ${t.messages.length} mensagens`);
  note(t.messages[0].role === 'user' && t.messages[1].role === 'assistant', 'ordem pergunta → resposta');

  const assistantId = t.messages.at(-1).id;
  await api('/api/regenerate', { threadId: id, messageId: assistantId, agentId: 'deepseek' });
  t = await waitRun(id, 2);

  const users = t.messages.filter((m) => m.role === 'user').length;
  note(users === 1, `depois de regenerar: ${users} mensagem(ns) do usuário (esperado 1)`);
  note(t.messages.length === 2, `total de mensagens: ${t.messages.length} (esperado 2)`);
  note(t.messages.at(-1).role === 'assistant' && t.messages.at(-1).text.length > 0, 'resposta nova no lugar da antiga');
} finally {
  await fetch(`${BASE}/api/threads/${id}`, { method: 'DELETE' });
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
