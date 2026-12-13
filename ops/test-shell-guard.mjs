// Guardrails do shell: comando destrutivo pede confirmação (428 → confirm:true).
//   node ops/test-shell-guard.mjs
const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const post = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

const waitEnd = async () => {
  await new Promise((r) => setTimeout(r, 1200));
};

const safe = await post('/api/shell', { cmd: 'echo guard-ok', projectId: 'demo' });
note(safe.status === 202, `comando normal passa (${safe.status})`);
await waitEnd();

const risky = await post('/api/shell', { cmd: 'del /s /q C:\\temp\\nada', projectId: 'demo' });
note(risky.status === 428, `del /s pede confirmação (${risky.status})`);
note(Boolean(risky.risk), `motivo informado: ${risky.risk ?? '—'}`);

// o texto casa com o padrão de risco, mas o comando em si é inofensivo (echo)
const forced = await post('/api/shell', { cmd: 'echo git reset --hard', projectId: 'demo', confirm: true });
note(forced.status === 202, `com confirm:true executa (${forced.status})`);
await waitEnd();

const rm = await post('/api/shell', { cmd: 'rm -rf /tmp/zzz', projectId: 'demo' });
note(rm.status === 428, `rm -rf pede confirmação (${rm.status})`);

const forcePush = await post('/api/shell', { cmd: 'git push --force origin main', projectId: 'demo' });
note(forcePush.status === 428, `force-push pede confirmação (${forcePush.status})`);

const harmless = await post('/api/shell', { cmd: 'git status --short', projectId: 'demo' });
note(harmless.status === 202, `git status não é tratado como risco (${harmless.status})`);

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
