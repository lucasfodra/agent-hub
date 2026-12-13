// Testa a sessão persistente do agy: dois turnos no mesmo processo.
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';

async function run(prompt) {
  const t0 = Date.now();
  const { requestId } = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt, agentId: 'agy', kind: 'plan' }),
  }).then((r) => r.json());

  for (;;) {
    await new Promise((r) => setTimeout(r, 300));
    const st = await fetch(`${BASE}/api/requests/${requestId}`).then((r) => r.json());
    if (st.state === 'done') return { ms: Date.now() - t0, text: st.text, ok: st.ok, agent: st.agentId };
    if (Date.now() - t0 > 120_000) return { ms: Date.now() - t0, text: '(timeout)', ok: false };
  }
}

const a = await run('Responda apenas: um.');
console.log(`turno 1: ${a.ms}ms · ${a.agent} · ok=${a.ok} · "${(a.text ?? '').trim()}"`);

const b = await run('Qual foi a palavra exata que eu pedi no turno anterior? Responda só ela.');
console.log(`turno 2: ${b.ms}ms · ${b.agent} · ok=${b.ok} · "${(b.text ?? '').trim()}"`);

const economia = a.ms - b.ms;
console.log(`\nstartup economizado no turno 2: ~${economia}ms`);
