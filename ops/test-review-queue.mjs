// Fila de revisão + revisão por agente: cria task/PR, confere o CI na lista,
// pede revisão ao deepseek, posta o comentário e limpa tudo.
//   node ops/test-review-queue.mjs
import { execFileSync } from 'node:child_process';

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const api = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let taskId = null;
let prNumber = null;

try {
  const prompt = `Crie o arquivo fila-${Date.now()}.md na raiz com o texto exatamente: fila de revisao. Nao altere mais nada.`;
  await api('/api/run', { prompt, agentId: 'agy', kind: 'implement', projectId: 'hub' });

  for (let i = 0; i < 60; i++) {
    await wait(2000);
    const list = await api('/api/tasks?projectId=hub');
    const t = list.tasks?.find((x) => x.prompt === prompt && x.diff?.files);
    if (t) { taskId = t.id; break; }
  }
  note(Boolean(taskId), `task criada (${taskId})`);
  if (!taskId) throw new Error('sem task');

  const pr = await api(`/api/tasks/${taskId}/pr`, { title: `fila de revisão ${new Date().toISOString().slice(11, 16)}` });
  prNumber = (pr.url ?? '').match(/\/pull\/(\d+)/)?.[1];
  note(pr.ok === true && Boolean(prNumber), `PR aberto (#${prNumber})`);

  // fila: o PR aparece com CI e contagem de arquivos
  let item = null;
  for (let i = 0; i < 10; i++) {
    const list = await api('/api/github/list?kind=pr&projectId=hub&limit=10');
    item = list.items?.find((x) => x.number === Number(prNumber));
    if (item) break;
    await wait(2000);
  }
  note(Boolean(item), `PR na fila (${item?.number})`);
  note(['success', 'pending', 'failure', 'none'].includes(item?.ci), `campo ci presente (${item?.ci})`);
  note(Number(item?.changedFiles) >= 1, `arquivos no PR (${item?.changedFiles})`);

  // revisão por agente (deepseek é barato e rápido)
  const review = await api(`/api/github/pr/${prNumber}/ask-agent`, {
    projectId: 'hub', agentId: 'deepseek', post: true,
  });
  note(review.ok === true, `revisão gerada por ${review.agent} (${Math.round((review.ms ?? 0) / 1000)}s)`);
  note((review.text ?? '').length > 40, `parecer com conteúdo (${(review.text ?? '').length} chars)`);
  console.log('--- parecer ---\n' + String(review.text ?? '').split('\n').slice(0, 10).join('\n'));
  note(review.posted === true, 'comentário postado no PR');

  // confirma no GitHub que o comentário existe
  try {
    const comments = execFileSync('gh', ['pr', 'view', String(prNumber), '--json', 'comments'], { encoding: 'utf8' });
    const body = JSON.parse(comments).comments?.map((c) => c.body).join('\n') ?? '';
    note(/revisão do agente/i.test(body), 'comentário encontrado via gh');
  } catch (e) {
    note(false, `não consegui ler os comentários: ${e.message}`);
  }
} finally {
  if (prNumber) {
    try { execFileSync('gh', ['pr', 'close', prNumber], { stdio: 'ignore' }); } catch { /* já fechado */ }
    try { execFileSync('git', ['push', 'origin', '--delete', `hub/${taskId}`], { stdio: 'ignore' }); } catch { /* sem branch */ }
    console.log(`     PR #${prNumber} fechado e branch removida`);
  }
  if (taskId) {
    await fetch(`${BASE}/api/tasks/${taskId}/reject`, { method: 'POST' });
    console.log('     worktree descartado');
  }
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
