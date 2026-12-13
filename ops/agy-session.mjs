// P0 #4 — valida sessão persistente do agy (--input-format stream-json).
// Prova que um único processo atende vários turnos, sem custo de startup por turno.
// Uso: node ops/agy-session.mjs
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const AGY = resolve('tools/agy/agy.exe');
const HOME_DIR = resolve('ops/tmp/home-agy-session');
mkdirSync(HOME_DIR, { recursive: true });

const child = spawn(AGY, [
  '--input-format', 'stream-json',
  '--output-format', 'stream-json',
  '--model', 'gemini-3.8-flash-medium',
], {
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, USERPROFILE: HOME_DIR, HOME: HOME_DIR },
});

const t0 = performance.now();
const turns = [];
let buf = '';
let initInfo = null;

child.stdout.on('data', (chunk) => {
  buf += chunk.toString('utf8');
  const lines = buf.split(/\r?\n/);
  buf = lines.pop() ?? '';
  for (const line of lines) {
    if (!line.trim()) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.event === 'init') initInfo = ev.init;
    if (ev.event === 'result') {
      turns.push({
        atMs: Math.round(performance.now() - t0),
        status: ev.result.status,
        text: (ev.result.response ?? '').trim(),
        conversation: ev.result.conversation_id,
        usage: ev.result.usage,
      });
    }
  }
});

child.stderr.on('data', (c) => {
  const s = c.toString('utf8').trim();
  if (s) console.error('[stderr]', s.slice(0, 200));
});

const send = (text) => child.stdin.write(JSON.stringify({ event: 'user', message: { content: text } }) + '\n');

const waitForTurns = async (n, timeoutMs = 90_000) => {
  const start = performance.now();
  while (turns.length < n) {
    if (performance.now() - start > timeoutMs) throw new Error(`timeout esperando turno ${n}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};

try {
  send('Responda apenas: um.');
  await waitForTurns(1);

  send('Qual foi a palavra exata que eu pedi no turno anterior? Responda só ela.');
  await waitForTurns(2);

  console.log('init.cwd:', initInfo?.cwd);
  console.log('init.model:', initInfo?.model);
  console.log('');
  for (const [i, t] of turns.entries()) {
    console.log(`turno ${i + 1}: ${t.atMs}ms | ${t.status} | "${t.text.slice(0, 80)}" | conv=${t.conversation?.slice(0, 8)} | in=${t.usage?.input_tokens} out=${t.usage?.output_tokens}`);
  }
  const sameConv = turns[0]?.conversation && turns[0].conversation === turns[1]?.conversation;
  console.log('');
  console.log('processo unico:', true, '| mesma conversa:', sameConv);
} catch (e) {
  console.error('FALHOU:', e.message);
} finally {
  child.stdin.end();
  setTimeout(() => {
    try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch { /* noop */ }
    process.exit(0);
  }, 1500);
}
