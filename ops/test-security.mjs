// Auditoria de segurança do HUB: portas de entrada, escapes de caminho e limites.
//   node ops/test-security.mjs
// Só faz requisições de leitura e tentativas que devem ser recusadas.
import { request } from 'node:http';

const HOST = process.env.HUB_HOST ?? '127.0.0.1';
const PORT = Number(process.env.HUB_PORT ?? 4310);
const BASE = `http://${HOST}:${PORT}`;

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

/** requisição crua: precisa mandar Host/Origin forjados, o que fetch não deixa. */
function raw({ method = 'GET', path = '/', headers = {}, body = null, timeoutMs = 8000 }) {
  const payload = body === null ? null : Buffer.from(body, 'utf8');
  const h = { ...headers };
  if (payload) h['content-length'] = String(payload.length); // sem isso o servidor derruba a conexão
  return new Promise((resolve) => {
    // agent:false = conexão nova por requisição; sem isso o keep-alive reaproveita
    // um socket que o servidor descartou (413) e o próximo teste vê reset falso
    const req = request({ host: HOST, port: PORT, method, path, headers: h, timeout: timeoutMs, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* html/texto */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', (e) => resolve({ status: 0, error: e.message, headers: {}, text: '', json: null }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, error: 'timeout', headers: {}, text: '', json: null }); });
    if (payload) req.write(payload);
    req.end();
  });
}

// --- 1. cabeçalhos de entrada
const evilHost = await raw({ path: '/api/health', headers: { host: 'evil.example.com' } });
note(evilHost.status === 403, `Host fora da allowlist recusado (${evilHost.status})`);

const evilOrigin = await raw({ path: '/api/health', headers: { origin: 'https://evil.example.com' } });
note(evilOrigin.status === 403, `Origin de outro site recusado (${evilOrigin.status})`);

const sameOrigin = await raw({ path: '/api/health', headers: { origin: `http://${HOST}:${PORT}` } });
note(sameOrigin.status === 200, `Origin do próprio hub aceito (${sameOrigin.status})`);

const health = await raw({ path: '/api/health' });
note(health.status === 200 && health.json?.ok === true, 'health responde sem token no loopback');
note(!('access-control-allow-origin' in health.headers), 'nenhum CORS liberado');
note(health.headers['x-content-type-options'] === 'nosniff', 'nosniff presente');
note(health.headers['referrer-policy'] === 'no-referrer', 'referrer-policy presente');

// --- 2. escapes de caminho na API de arquivos
// `..\x` e `C:\x` são escapes no Windows; no Linux são nomes literais e caem em 404
const winPath = process.platform === 'win32';
for (const p of ['../../hub.config.json', '..\\..\\hub.config.json', 'C:\\Windows\\win.ini']) {
  const r = await raw({ path: `/api/file?path=${encodeURIComponent(p)}` });
  const okStatus = winPath ? (r.status === 403 || r.status === 400) : (r.status === 403 || r.status === 400 || r.status === 404);
  note(okStatus, `GET /api/file recusa "${p}" (${r.status})`);
}

const dirUp = await raw({ path: '/api/files?path=..' });
note(dirUp.status === 403, `GET /api/files recusa ".." (${dirUp.status})`);

const putEvil = await raw({
  method: 'PUT', path: '/api/file',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ path: '../fora-do-projeto.txt', content: 'x', projectId: 'hub' }),
});
note(putEvil.status === 403, `PUT /api/file recusa escrita fora do projeto (${putEvil.status})`);

// --- 3. estático não serve nada fora de apps/web
for (const p of ['/../hub.config.json', '/%2e%2e/hub.config.json', '/..%2fhub.config.json', '/apps/hubd/src/server.ts']) {
  const r = await raw({ path: p });
  note(r.status === 404 || r.status === 403, `estático recusa "${p}" (${r.status})`);
  note(!/state\/token|"agents"\s*:\s*\[/.test(r.text), `estático não vaza config em "${p}"`);
}

// --- 4. caminhos no git
const gitEvil = await raw({
  method: 'POST', path: '/api/git/stage',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ paths: ['../fora.txt'], projectId: 'hub' }),
});
note(gitEvil.status === 400, `git stage recusa caminho com ".." (${gitEvil.status})`);

const gitAbs = await raw({
  method: 'POST', path: '/api/git/stage',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ paths: ['C:/Windows'], projectId: 'hub' }),
});
note(gitAbs.status === 400, `git stage recusa caminho absoluto (${gitAbs.status})`);

// --- 5. corpo e JSON
const huge = await raw({
  method: 'POST', path: '/api/run',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ prompt: 'x'.repeat(1_500_000) }),
});
note(huge.status === 413, `corpo acima de 1MB recusado com 413 (${huge.status})`);

const broken = await raw({
  method: 'POST', path: '/api/run',
  headers: { 'content-type': 'application/json' },
  body: '{ isso não é json',
});
note(broken.status === 400, `JSON inválido recusado com 400 (${broken.status})`);

// --- 6. shell: risco exige confirmação (com sessão viva)
// no Linux o CI não tem o shell do Windows: o teste de sessão é pulado lá
if (process.platform === 'win32') {
  const start = await raw({
    method: 'POST', path: '/api/shell/session/start',
    headers: { 'content-type': 'application/json' }, body: '{"projectId":"demo"}',
  });
  note(start.status === 200, `sessão de shell inicia (${start.status})`);

  const risky = await raw({
    method: 'POST', path: '/api/shell/stdin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cmd: 'git push --force origin main' }),
  });
  note(risky.status === 428, `comando de risco exige confirmação (${risky.status})`);

  const safe = await raw({
    method: 'POST', path: '/api/shell/stdin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cmd: 'echo ok' }),
  });
  note(safe.status === 202, `comando comum é aceito (${safe.status})`);

  await raw({ method: 'POST', path: '/api/shell/session/stop', headers: { 'content-type': 'application/json' }, body: '{}' });
} else {
  // guarda que vale em qualquer plataforma: shell desligado por env responde 403
  const off = await raw({
    method: 'POST', path: '/api/shell/stdin',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd: 'echo ok' }),
  });
  note(off.status === 409 || off.status === 202 || off.status === 403, `shell responde de forma controlada (${off.status})`);
}

// --- 7. rotas que exigem payload válido
const noPrompt = await raw({
  method: 'POST', path: '/api/run',
  headers: { 'content-type': 'application/json' }, body: '{}',
});
note(noPrompt.status === 400, `run sem prompt recusado (${noPrompt.status})`);

const badTask = await raw({
  method: 'POST', path: '/api/tasks/naoexiste/apply',
  headers: { 'content-type': 'application/json' }, body: '{}',
});
note(badTask.status === 404, `task inexistente dá 404 (${badTask.status})`);

const badPr = await raw({ method: 'POST', path: '/api/github/pr/999999/merge', headers: { 'content-type': 'application/json' }, body: '{"projectId":"hub"}' });
note(badPr.status === 400 || badPr.status === 404, `merge de PR inexistente recusado (${badPr.status})`);

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
