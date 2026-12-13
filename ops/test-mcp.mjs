// Testa o servidor MCP do hub falando JSON-RPC direto (sem agente no meio).
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const SERVER = resolve('apps/mcp-hub/src/server.ts');
const child = spawn(process.execPath, [SERVER], {
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, HUB_URL: 'http://127.0.0.1:4310', HUB_AGENT: 'teste', HUB_PROJECT: 'hub' },
  windowsHide: true,
});

child.stderr.on('data', (c) => process.stderr.write(`[srv] ${c}`));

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
const rpc = (method, params) => new Promise((res, rej) => {
  const id = ++seq;
  pending.set(id, (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error(`timeout em ${method}`)); } }, 20_000);
});

const show = (title, value) => console.log(`\n=== ${title} ===\n${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`);

try {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '1' } });
  show('initialize', init);

  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

  const tools = await rpc('tools/list', {});
  show('tools/list', tools.tools.map((t) => `${t.name} — ${t.description.slice(0, 60)}…`).join('\n'));

  const agents = await rpc('tools/call', { name: 'hub_list_agents', arguments: {} });
  show('hub_list_agents', agents.content[0].text);

  const quota = await rpc('tools/call', { name: 'hub_quota', arguments: {} });
  show('hub_quota', quota.content[0].text);

  const models = await rpc('tools/call', { name: 'hub_list_models', arguments: { skill: 'code' } });
  show('hub_list_models (skill=code)', models.content[0].text.slice(0, 900));

  const prs = await rpc('tools/call', { name: 'hub_github', arguments: { action: 'prs', limit: 3 } });
  show('hub_github (prs)', prs.content[0].text);

  const issues = await rpc('tools/call', { name: 'hub_github', arguments: { action: 'issues', limit: 3 } });
  show('hub_github (issues)', issues.content[0].text);

  process.exit(0);
} catch (e) {
  console.error('FALHOU:', e.message);
  process.exit(1);
} finally {
  setTimeout(() => child.kill(), 200);
}
