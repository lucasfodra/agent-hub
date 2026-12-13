// Matriz de segurança do acesso remoto. Precisa do hub rodando com HUB_HOST=0.0.0.0.
//   node ops/test-remote.mjs [ip-da-rede]
// Confere: loopback livre, rede exige token, cookie de pareamento, Host/Origin.
import { request } from 'node:http';
import { readFileSync } from 'node:fs';

const PORT = Number(process.env.HUB_PORT ?? 4310);
const LAN = process.argv[2] ?? process.env.HUB_LAN ?? '192.168.1.216';
const TOKEN = readFileSync(new URL('../state/token.txt', import.meta.url), 'utf8').trim();

function call({ ip = '127.0.0.1', path = '/', method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = request({ host: ip, port: PORT, path, method, headers, timeout: 5000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        location: res.headers.location,
        cookie: res.headers['set-cookie']?.[0] ?? '',
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    r.on('timeout', () => { r.destroy(); reject(new Error('timeout')); });
    r.on('error', reject);
    r.end();
  });
}

const results = [];
async function check(name, fn, expectFn) {
  let r;
  try { r = await fn(); } catch (e) { results.push({ name, ok: false, detail: `erro: ${e.message}` }); return null; }
  const ok = expectFn(r);
  results.push({ name, ok, detail: `status ${r.status}${r.location ? ` -> ${r.location}` : ''}` });
  return r;
}

// 1. loopback continua sem token (o app do dia a dia não muda)
await check('loopback / sem token', () => call({ path: '/' }), (r) => r.status === 200 && /HUB/.test(r.body));
const net = await check('loopback /api/net', () => call({ path: '/api/net' }), (r) => r.status === 200 && r.body.includes('"remote":true'));
if (net) console.log('net:', net.body);

// 2. rede exige token
await check('rede /api/state sem token', () => call({ ip: LAN, path: '/api/state' }), (r) => r.status === 401);
await check('rede / sem token -> tela de acesso', () => call({ ip: LAN, path: '/' }), (r) => r.status === 401 && /acesso restrito/.test(r.body));
await check('rede /app.js sem token', () => call({ ip: LAN, path: '/app.js' }), (r) => r.status === 401);
await check('saúde pública', () => call({ ip: LAN, path: '/api/health' }), (r) => r.status === 200);

// 3. token errado não entra
await check('rede token errado', () => call({ ip: LAN, path: '/?t=errado' }), (r) => r.status === 401);
await check('rede bearer errado', () => call({ ip: LAN, path: '/api/state', headers: { authorization: 'Bearer errado' } }), (r) => r.status === 401);

// 4. pareamento: ?t=TOKEN devolve cookie e redireciona
const pair = await check(
  'pareamento ?t=TOKEN',
  () => call({ ip: LAN, path: `/?t=${TOKEN}` }),
  (r) => r.status === 302 && r.location === '/' && r.cookie.startsWith('hub_token='),
);
const cookie = pair?.cookie.split(';')[0] ?? '';
if (pair) {
  const httpOnly = /HttpOnly/i.test(pair.cookie);
  const sameSite = /SameSite=Lax/i.test(pair.cookie);
  results.push({ name: 'cookie HttpOnly + SameSite', ok: httpOnly && sameSite, detail: pair.cookie.split(';').slice(1).join(';').trim() });
}

// 5. com cookie, a rede funciona (inclusive SSE)
await check('rede com cookie /api/state', () => call({ ip: LAN, path: '/api/state', headers: { cookie } }), (r) => r.status === 200 && r.body.includes('"agents"'));
await check('rede com bearer /api/state', () => call({ ip: LAN, path: '/api/state', headers: { authorization: `Bearer ${TOKEN}` } }), (r) => r.status === 200);
await check('token NÃO vai para a rede', () => call({ ip: LAN, path: '/api/net', headers: { cookie } }), (r) => r.status === 200 && !r.body.includes(TOKEN));
await check('token vai para o loopback', () => call({ path: '/api/net' }), (r) => r.body.includes(TOKEN));

// 6. Host e Origin (anti DNS-rebinding / CSRF) — valem até no loopback
await check('host estranho -> 403', () => call({ path: '/api/state', headers: { host: 'evil.example.com' } }), (r) => r.status === 403);
await check('origin de outro site -> 403', () => call({
  ip: LAN, path: '/api/state', headers: { cookie, origin: 'http://evil.example.com' },
}), (r) => r.status === 403);
await check('origin local -> ok', () => call({
  ip: LAN, path: '/api/state', headers: { cookie, origin: `http://${LAN}:${PORT}` },
}), (r) => r.status === 200);

// 7. modo somente leitura (o celular lê, não muda nada)
const ro = await fetch(`http://127.0.0.1:${PORT}/api/remote-mode`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ readOnly: true }),
});
results.push({ name: 'ligar somente leitura', ok: ro.ok, detail: `status ${ro.status}` });

await check('rede GET continua', () => call({ ip: LAN, path: '/api/state', headers: { cookie } }), (r) => r.status === 200);
await check('rede POST bloqueado', () => call({ ip: LAN, method: 'POST', path: '/api/threads', headers: { cookie } }), (r) => r.status === 403);
await check('rede shell bloqueado', () => call({ ip: LAN, method: 'POST', path: '/api/shell', headers: { cookie } }), (r) => r.status === 403);

const localPost = await check('loopback POST segue livre', () => call({ method: 'POST', path: '/api/threads' }), (r) => r.status === 201);
const madeId = localPost?.body ? JSON.parse(localPost.body).id : null;
if (madeId) await fetch(`http://127.0.0.1:${PORT}/api/threads/${madeId}`, { method: 'DELETE' });

await fetch(`http://127.0.0.1:${PORT}/api/remote-mode`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ readOnly: false }),
});
const back = await check('desligou somente leitura', () => call({ ip: LAN, method: 'POST', path: '/api/threads', headers: { cookie } }), (r) => r.status === 201);
const backId = back?.body ? JSON.parse(back.body).id : null;
if (backId) await fetch(`http://127.0.0.1:${PORT}/api/threads/${backId}`, { method: 'DELETE' });

const bad = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FALHA'} ${r.name.padEnd(30)} ${r.detail}`);
console.log(bad.length ? `\n${bad.length} falha(s)` : `\n${results.length}/${results.length} ok`);
process.exit(bad.length ? 1 : 0);
