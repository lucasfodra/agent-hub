// Landing com pré-voo e retomada de sessão.
//   node ops/test-landing.mjs
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const post = async (p, b) => {
  const r = await fetch(`${BASE}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b ?? {}) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const get = async (p) => { const r = await fetch(`${BASE}${p}`); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };

try {
  // task de código barata para ter branch de verdade
  const run = await post('/api/run', {
    prompt: 'cite apenas a palavra ok', projectId: 'demo', agentId: 'deepseek', kind: 'implement',
  });
  note(run.status === 202, `run criado (${run.requestId})`);

  let taskId;
  for (let i = 0; i < 40 && !taskId; i++) {
    await wait(2000);
    const rq = await get(`/api/requests/${run.requestId}`);
    taskId = rq.task?.id;
  }
  note(Boolean(taskId), `task criada (${taskId})`);
  if (!taskId) throw new Error('sem task');

  // pré-voo
  const pre = await get(`/api/tasks/${taskId}/landing`);
  note(pre.status === 200, `GET landing responde (${pre.status})`);
  note(typeof pre.base === 'string' && pre.base.length > 0, `base informada (${pre.base})`);
  note(String(pre.branch ?? '').startsWith('hub/'), `branch da task (${pre.branch})`);
  note(Array.isArray(pre.conflitos), `conflitos é lista (${pre.conflitos?.length ?? 0})`);
  note(typeof pre.naoCommitado === 'boolean', `não-commitado informado (${pre.naoCommitado})`);
  note(typeof pre.commits === 'number', `commits à frente (${pre.commits})`);

  // retomada reusa a sessão
  const retry = await post(`/api/tasks/${taskId}/retry`);
  note(retry.status === 202 && retry.taskId === taskId, `retry aceita e mantém a task (${retry.status})`);
  note(retry.mesmasesao === true, 'retry marca mesma sessão');

  // o código realmente reusa a chave de sessão
  const src = (await import('node:fs')).readFileSync('apps/hubd/src/server.ts', 'utf8');
  note(/input\.retryTaskId \? `\$\{thread\.id\}:\$\{input\.retryTaskId\}`/.test(src), 'sessionKey reusa a task original');
  note(/landingPreview/.test(src) && /merge-tree/.test(src), 'pré-voo usa git merge-tree');
} catch (e) {
  note(false, `erro: ${e.message}`);
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
