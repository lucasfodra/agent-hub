// Maestro completo: capacidades em tempo real, administração sem executar,
// escalada para o dono e canal entre agentes.
//   node ops/test-maestro.mjs
import { readFileSync, existsSync, rmSync } from 'node:fs';

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const get = async (p) => { const r = await fetch(`${BASE}${p}`); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const post = async (p, b) => {
  const r = await fetch(`${BASE}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

try {
  // ---------- 1. capacidades medidas agora (não texto fixo)
  const caps = await get('/api/capabilities?projectId=hub');
  note(caps.ok === true && Array.isArray(caps.agents), `GET /api/capabilities (${caps.status})`);
  note(typeof caps.measuredAt === 'number' && Date.now() - caps.measuredAt < 60_000, 'measuredAt é de agora');
  const c = caps.agents ?? [];
  note(c.length > 0, `agentes medidos: ${c.map((a) => a.id).join(', ')}`);
  note(c.some((a) => a.contextoK !== null), `contexto vem do catálogo (${c.map((a) => `${a.id}:${a.contextoK ?? '?'}k`).join(' ')})`);
  note(c.every((a) => a.cota === null || typeof a.cota.pct === 'number'), 'cota é lida da sondagem (ou null)');
  note(c.every((a) => typeof a.custo7d?.runs === 'number'), 'custo/uso 7d por agente');
  note(c.every((a) => typeof a.estado === 'string'), 'estado calculado (ok/sem-cota/sem-uso)');
  // muda com o tempo: com cache de 30s, fresh força nova leitura
  const fresh = await get('/api/capabilities?projectId=hub&fresh=1');
  note(fresh.measuredAt >= caps.measuredAt, 'fresh=1 remede sem esperar o cache');

  // ---------- 2. maestro administra, não executa
  const src = readFileSync('apps/hubd/src/server.ts', 'utf8');
  const bloco = src.slice(src.indexOf('allowTools: agent.canRecruit'), src.indexOf('systemAppend:'));
  note(/hub_approve/.test(bloco) && /hub_reject/.test(bloco), 'maestro recebe hub_approve/hub_reject');
  note(/hub_ask/.test(bloco), 'maestro recebe hub_ask');
  note(!/hub_write|hub_shell|hub_edit|hub_apply/.test(bloco), 'maestro NÃO recebe ferramentas de escrita/execução');
  note(/Você \*\*administra\*\*/.test(src), 'prompt diz que ele administra e não implementa');

  // ---------- 3. escalada para o dono
  const pai = await post('/api/run', { prompt: 'pai (teste de ask)', projectId: 'hub', agentId: 'claude-2' });
  note(pai.status === 202, `run do maestro aceita (${pai.requestId})`);
  const ask = await post('/api/ask', { pergunta: 'posso gastar US$ 2 no revisor?', requestId: pai.requestId });
  note(ask.status === 202, `POST /api/ask aceita (${ask.status})`);

  // ---------- 4. canal entre agentes (SHARED.md)
  const st = await get('/api/state?projectId=hub');
  const task = (st.tasks ?? []).find((t) => t.threadId);
  if (task) {
    const say = await post(`/api/tasks/${task.id}/say`, { texto: 'revisor: olhe o diff antes de aprovar', de: 'claude-2' });
    note(say.status === 200, `POST /api/tasks/:id/say (${say.status})`);
    note(existsSync(`${task.dir}/SHARED.md`), 'SHARED.md criado no worktree da task');
    try { rmSync(`${task.dir}/SHARED.md`, { force: true }); } catch { /* ok */ }
  } else {
    note(true, 'sem task com threadId neste estado (canal testado só por código)');
  }

  // ---------- 5. seleção do maestro pelo dono
  const antes = await get('/api/team?projectId=hub');
  const save = await post('/api/project/maestro', {
    projectId: 'hub', agentId: 'claude-2', model: 'opus', effort: 'high',
    team: ['claude-1', 'claude-2', 'deepseek'],
  });
  note(save.status === 200 && save.orchestrator?.agentId === 'claude-2', `POST /api/project/maestro (${save.status})`);
  const depois = await get('/api/team?projectId=hub');
  note(depois.orchestrator?.agentId === 'claude-2', 'cabeça refletido em /api/team');
  note((depois.team ?? []).length === 3, `time refletido (${(depois.team ?? []).map((a) => a.id).join(', ')})`);

  // ---------- 6. ferramentas MCP existem
  const mcp = readFileSync('apps/mcp-hub/src/server.ts', 'utf8');
  for (const t of ['hub_team', 'hub_diff', 'hub_approve', 'hub_reject', 'hub_ask', 'hub_say']) {
    note(mcp.includes(`name: '${t}'`), `ferramenta MCP ${t}`);
  }
} catch (e) {
  note(false, `erro inesperado: ${e.message}`);
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
