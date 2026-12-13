// Maestro do projeto: cabeça escolhido + time permitido + cartão injetado.
//   node ops/test-team.mjs
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const get = async (p) => { const r = await fetch(`${BASE}${p}`); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const post = async (p, b) => {
  const r = await fetch(`${BASE}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

const t = await get('/api/team?projectId=hub');
note(t.ok === true, `GET /api/team responde (${t.status})`);
note(t.orchestrator?.agentId === 'claude-2', `cabeça do projeto = ${t.orchestrator?.agentId} (${t.orchestrator?.model}/${t.orchestrator?.effort})`);
const ids = (t.team ?? []).map((a) => a.id);
note(ids.includes('claude-1') && ids.includes('deepseek'), `time listado: ${ids.join(', ')}`);
note((t.fora ?? []).includes('agy'), `fora do time: ${(t.fora ?? []).join(', ')}`);
note((t.team ?? []).every((a) => Array.isArray(a.models)), 'cada agente do time expõe seus modelos');

// recrutar fora do time é barrado
const pai = await post('/api/run', { prompt: 'pai (teste de time)', projectId: 'hub', agentId: 'claude-2' });
note(pai.status === 202, `run do maestro aceita (${pai.requestId ?? pai.error})`);

const fora = await post('/api/run', {
  prompt: 'recruta fora do time', recruit: true, parentRequestId: pai.requestId,
  agentId: 'agy', projectId: 'hub',
});
note(fora.status === 403 && /fora do time/.test(fora.error ?? ''), `fora do time barrado: ${fora.status} ${fora.error ?? ''}`);

// o cartão do time está no código e cobre capacidades declaradas
const src = (await import('node:fs')).readFileSync('apps/hubd/src/server.ts', 'utf8');
note(/function teamBrief/.test(src), 'teamBrief existe');
note(/agent\.canRecruit \? await teamBrief\(project\)/.test(src), 'cartão entra no systemAppend só para maestro');
note(/forte em/.test(src), 'cartão descreve o que cada um faz bem');

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
