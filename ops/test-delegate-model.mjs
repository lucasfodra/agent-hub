// Testa delegação por MODELO (sem dizer o agente): o hub resolve pelo catálogo.
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const child = spawn(process.execPath, [resolve('apps/mcp-hub/src/server.ts')], {
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, HUB_URL: 'http://127.0.0.1:4310', HUB_AGENT: 'teste' },
  windowsHide: true,
});
child.stderr.on('data', (c) => {
  const s = c.toString('utf8').trim();
  if (s && !s.includes('mcp-hub')) console.error('[srv]', s);
});

let buf = '';
const pending = new Map();
child.stdout.on('data', (c) => {
  buf += c.toString('utf8');
  const lines = buf.split('\n');
  buf = lines.pop() ?? '';
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    const r = pending.get(msg.id);
    if (r) { pending.delete(msg.id); r(msg); }
  }
});

let seq = 0;
const rpc = (method, params, timeoutMs = 120_000) => new Promise((res, rej) => {
  const id = ++seq;
  pending.set(id, (m) => (m.error ? rej(new Error(m.error.message)) : res(m.result)));
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error(`timeout ${method}`)); } }, timeoutMs);
});

try {
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

  console.log('delegando para o modelo deepseek-flash (sem dizer o agente)…');
  const r = await rpc('tools/call', {
    name: 'hub_delegate',
    arguments: { prompt: 'Responda apenas: PONG', model: 'deepseek-flash', wait_seconds: 90 },
  });
  console.log('\n', r.content[0].text);

  const ok = /concluída por deepseek/.test(r.content[0].text) && /PONG/.test(r.content[0].text);
  console.log(ok ? '\nPASS  modelo resolvido para o agente certo e resposta recebida' : '\nFALHA  resolução/retorno inesperado');
  process.exit(ok ? 0 : 1);
} catch (e) {
  console.error('FALHOU:', e.message);
  process.exit(1);
} finally {
  setTimeout(() => child.kill(), 300);
}
