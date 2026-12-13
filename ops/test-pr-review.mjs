// Revisão de PR e checkout: cria task, abre PR, lê diff, comenta, faz checkout
// da branch num worktree, limpa tudo no fim.
//   node ops/test-pr-review.mjs
// Usa agy para gerar a mudança (cota da assinatura, sem custo em USD).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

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
  // 1. task com diff no projeto hub
  const prompt = `Crie o arquivo revisao-${Date.now()}.md na raiz com o texto exatamente: revisao pr. Nao altere mais nada.`;
  await api('/api/run', { prompt, agentId: 'agy', kind: 'implement', projectId: 'hub' });

  for (let i = 0; i < 60; i++) {
    await wait(2000);
    const list = await api('/api/tasks?projectId=hub');
    const t = list.tasks?.find((x) => x.prompt === prompt && x.diff?.files);
    if (t) { taskId = t.id; break; }
  }
  note(Boolean(taskId), `task criada pelo agy (${taskId})`);
  if (!taskId) throw new Error('sem task para testar');

  // 2. PR da branch
  const pr = await api(`/api/tasks/${taskId}/pr`, { title: `revisão automatizada ${new Date().toISOString().slice(11, 16)}` });
  prNumber = (pr.url ?? '').match(/\/pull\/(\d+)/)?.[1];
  note(pr.ok === true && Boolean(prNumber), `PR aberto (#${prNumber})`);

  // 3. task guardou o PR (sincronização)
  const list2 = await api('/api/tasks?projectId=hub');
  const withPr = list2.tasks?.find((x) => x.id === taskId);
  note(withPr?.prNumber === Number(prNumber) && withPr?.prState === 'OPEN',
    `task guarda prNumber/prState (${withPr?.prNumber} ${withPr?.prState})`);

  // 4. leitura do PR: metadados, arquivos e patch
  const view = await api(`/api/github/pr/${prNumber}?projectId=hub`);
  note(view.ok === true, `PR lido (${view.pr?.state})`);
  note((view.files ?? []).length > 0, `arquivos listados (${view.files?.length})`);
  note(/^diff --git/m.test(view.patch ?? ''), 'patch disponível para revisão');

  // 5. comentário
  const comment = await api(`/api/github/pr/${prNumber}/comment`, {
    projectId: 'hub', body: 'comentário de teste do HUB (será apagado com o PR)',
  });
  note(comment.ok === true, `comentário publicado (${comment.detail || 'ok'})`);

  // 6. review em modo comentário (aprovar o próprio PR é bloqueado pelo GitHub)
  const review = await api(`/api/github/pr/${prNumber}/review`, {
    projectId: 'hub', event: 'comment', body: 'review de teste do HUB',
  });
  note(review.ok === true, `review em modo comentário (${review.detail || 'ok'})`);

  // 7. checkout da branch do PR num worktree
  const co = await api(`/api/github/pr/${prNumber}/checkout`, { projectId: 'hub' });
  note(co.ok === true && existsSync(co.dir ?? ''), `checkout em worktree (${co.dir})`);
  const files = co.dir ? execFileSync('git', ['status', '--short'], { cwd: co.dir, encoding: 'utf8' }).trim() : '';
  note(files === '', `worktree limpo no head do PR (${files || 'sem mudanças'})`);

  // 8. refresh de estado
  const refresh = await api('/api/github/prs/refresh', { projectId: 'hub' });
  note(refresh.checked >= 1, `refresh checou ${refresh.checked} PR(s)`);

  // 9. limpeza do checkout
  const clean = await api(`/api/github/pr/${prNumber}/cleanup`, { projectId: 'hub' });
  note(clean.ok === true && !existsSync(co.dir ?? '/nonexistent'), 'checkout removido');
} finally {
  if (prNumber) {
    try {
      execFileSync('gh', ['pr', 'close', prNumber, '--delete-branch'], { stdio: 'ignore' });
      console.log(`     PR #${prNumber} fechado e branch remota apagada`);
    } catch { console.log(`aviso: não consegui fechar o PR #${prNumber}`); }
  }
  if (taskId) {
    await fetch(`${BASE}/api/tasks/${taskId}/reject`, { method: 'POST' });
    console.log(`     worktree da task descartado`);
  }
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
