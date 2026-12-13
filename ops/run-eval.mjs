// Harness de avaliação: roda casos reais e confere o resultado observável.
// Uso: node ops/run-eval.mjs [id-do-caso]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const only = process.argv[2];
const { cases } = JSON.parse(readFileSync(resolve('evals/cases.json'), 'utf8'));
const selecionados = only ? cases.filter((c) => c.id === only) : cases;

const post = (body) => fetch(`${BASE}/api/run`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}).then((r) => r.json());

async function esperar(requestId, timeoutMs = 300_000) {
  const t0 = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 700));
    const st = await fetch(`${BASE}/api/requests/${requestId}`).then((r) => r.json());
    if (st.state === 'done') return st;
    if (Date.now() - t0 > timeoutMs) return { ...st, ok: false, reason: 'timeout' };
  }
}

const results = [];

for (const c of selecionados) {
  process.stdout.write(`\n▶ ${c.id} (${c.agent}/${c.kind}) … `);
  const run = await post({ prompt: c.prompt, agentId: c.agent, kind: c.kind });
  const st = await esperar(run.requestId);
  const falhas = [];

  if (!st.ok) falhas.push(`run terminou como ${st.reason ?? 'falha'}`);

  if (c.expect.textContains && !(st.text ?? '').includes(c.expect.textContains)) {
    falhas.push(`resposta não contém "${c.expect.textContains}"`);
  }

  if (c.expect.filePath || c.expect.diffContains) {
    const taskId = st.task?.id;
    if (!taskId) {
      falhas.push('nenhuma task/diff gerada');
    } else {
      if (c.expect.filePath && !(st.task.diff?.paths ?? []).includes(c.expect.filePath)) {
        falhas.push(`diff não inclui ${c.expect.filePath}`);
      }
      if (c.expect.diffContains) {
        const patch = await fetch(`${BASE}/api/tasks/${taskId}/diff`).then((r) => r.text());
        if (!patch.includes(c.expect.diffContains)) falhas.push(`diff não contém "${c.expect.diffContains}"`);
      }
    }
  }

  const ok = falhas.length === 0;
  results.push({ id: c.id, ok, falhas, agent: st.agentId, ms: st.endedAt ? st.endedAt - st.startedAt : 0 });
  console.log(ok ? 'PASS' : `FALHOU — ${falhas.join('; ')}`);
}

console.log('\n──────────────────────────────');
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FALHA'}  ${r.id.padEnd(18)} ${String(r.agent ?? '-').padEnd(9)} ${(r.ms / 1000).toFixed(1)}s`);
}
const ok = results.filter((r) => r.ok).length;
console.log(`\n${ok}/${results.length} casos ok`);
process.exit(ok === results.length ? 0 : 1);
