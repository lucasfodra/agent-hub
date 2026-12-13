// Smoke test do hubd: fala o mesmo protocolo da UI (SSE + POST /api/run).
// Uso: node ops/smoke-hubd.mjs [prompt] [agentId] [kind]
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const prompt = process.argv[2] ?? 'Responda apenas: OK';
const agentId = process.argv[3] ?? 'auto';
const kind = process.argv[4] ?? 'auto';
const model = process.argv[5] || undefined;

const t0 = Date.now();

const state = await fetch(`${BASE}/api/state`).then((r) => r.json());
console.log(`estado: ${state.agents.length} agentes · thread ${state.thread?.id?.slice(0, 8)}`);
for (const a of state.agents) {
  console.log(`  ${a.id.padEnd(9)} ${String(a.state).padEnd(9)} ${a.pools?.length ? a.pools.map((p) => `${p.pool} ${p.remainingPct}%`).join(' · ') : ''}`);
}

const events = [];
let lastEnd;
let resolveEnd;
const ended = new Promise((r) => { resolveEnd = r; });

const res = await fetch(`${BASE}/api/stream`);
const reader = res.body.getReader();
const dec = new TextDecoder();
let buf = '';

const pump = (async () => {
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const line of chunk.split('\n')) {
        if (!line.startsWith('data:')) continue;
        let e;
        try { e = JSON.parse(line.slice(5).trim()); } catch { continue; }
        events.push(e);

        if (e.type === 'run.start') console.log(`\n▶ run ${String(e.runId).slice(0, 8)} ${e.agentId} (${e.model}) tentativa ${e.attempt + 1}`);
        if (e.type === 'delta' && events.filter((x) => x.type === 'delta').length === 1) console.log('  primeiro token recebido');
        if (e.type === 'tool') console.log(`  ⚙ ${e.name}`);
        if (e.type === 'failover') console.log(`  ⇄ failover ${e.from} -> ${e.to}`);
        if (e.type === 'no-agents') console.log(`  ✗ nenhum agente: ${e.recoveryAt ? new Date(e.recoveryAt).toLocaleString('pt-BR') : '?'}`);
        if (e.type === 'warn') console.log(`  ! ${e.kind}: ${String(e.message).slice(0, 120)}`);
        if (e.type === 'run.end') {
          console.log(`  ■ ${e.ok ? 'ok' : e.reason} · ${e.ms}ms · out ${e.usage?.output ?? 0} · in ${e.usage?.input ?? 0}${e.costUsd != null ? ` · $${e.costUsd.toFixed(4)}` : ''}`);
          // limite não é terminal: pode vir failover em seguida
          if (e.ok || e.reason !== 'limit') resolveEnd(e);
          else lastEnd = e;
        }
        if (e.type === 'no-agents') resolveEnd(lastEnd ?? { ok: false, reason: 'no-agents' });
      }
    }
  }
})();

const post = await fetch(`${BASE}/api/run`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ prompt, agentId, kind, model }),
});
console.log(`POST /api/run -> ${post.status}`);

const timeout = new Promise((r) => setTimeout(() => r(null), 180_000));
const end = await Promise.race([ended, timeout]);

// deixa o SSE drenar um instante antes de fechar
await new Promise((r) => setTimeout(r, 300));
await reader.cancel().catch(() => {});
await pump.catch(() => {});

const byType = events.reduce((acc, e) => { acc[e.type] = (acc[e.type] ?? 0) + 1; return acc; }, {});
console.log('\nresumo:', JSON.stringify(byType));
console.log(`total parede: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (!end) { console.log('TIMEOUT — nenhum run.end'); process.exit(1); }
process.exit(end.ok ? 0 : 1);
