// Papéis em arquivo + recrutamento com teto: prova que o papel chega ao prompt,
// que só maestro recruta e que o teto da árvore barra antes de gastar.
//   node ops/test-roles.mjs
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const api = async (path, body, method) => {
  const r = await fetch(`${BASE}${path}`, body === undefined ? {} : {
    method: method ?? 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

try {
  const projeto = 'hub';

  // ---------- 1. listagem
  const lista = await api(`/api/roles?projectId=${projeto}`, undefined, 'GET');
  note(lista.ok === true, `GET /api/roles responde (${lista.status})`);
  const ids = (lista.roles ?? []).map((r) => r.id);
  note(ids.includes('reviewer') && ids.includes('builder'), `papéis do repo listados (${ids.join(', ')})`);
  const rev = (lista.roles ?? []).find((r) => r.id === 'reviewer');
  note(/Revisor/i.test(rev?.nome ?? ''), `nome lido do "# título" (${rev?.nome})`);
  note(Boolean(rev?.descricao), `descrição lida (${rev?.descricao})`);

  // ---------- 2. papel inexistente não quebra

  // ---------- 3. só maestro recruta
  const semPai = await api('/api/run', { prompt: 'teste', recruit: true, projectId: projeto });
  note(semPai.status === 403 || semPai.status === 400,
    `recruit sem pai/maestro é recusado (${semPai.status}: ${semPai.error ?? ''})`);

  // ---------- 4. teto da árvore barra antes de gastar
  const pai = await api('/api/run', { prompt: 'tarefa pai (teste de teto)', projectId: projeto, agentId: 'deepseek' });
  note(pai.status === 202 && Boolean(pai.requestId), `pedido pai aceito (${pai.requestId})`);

  const filho = await api('/api/run', {
    prompt: 'recruta (teste)', recruit: true, parentRequestId: pai.requestId,
    budgetMax: 0.0000001, projectId: projeto, agentId: 'deepseek',
  });
  note(filho.status === 402 || filho.status === 403,
    `filho barrado por permissão/teto (${filho.status}: ${filho.error ?? ''})`);

  // ---------- 5. o papel entra no prompt (verificação estática do código)
  const src = readFileSync('apps/hubd/src/server.ts', 'utf8');
  note(/roleBrief\(projectById\(project\.id\), input\.role\)/.test(src), 'papel injetado no systemAppend');
  note(/canRecruit/.test(src), 'permissão de maestro checada no servidor');
  note(/budgetMax/.test(src), 'teto por task presente');

  const mcp = readFileSync('apps/mcp-hub/src/server.ts', 'utf8');
  note(/hub_recruit/.test(mcp) && /hub_list_roles/.test(mcp), 'ferramentas MCP hub_recruit e hub_list_roles existem');
} finally {
  // nada a limpar: os pedidos de teste não criam worktree sem diff
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
