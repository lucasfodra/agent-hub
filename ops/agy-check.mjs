// Verifica o Antigravity CLI: versao, modelos disponiveis e um prompt headless.
// Uso: node ops/agy-check.mjs
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';

const AGY = resolve('tools/agy/agy.exe');

function run(args, timeoutMs = 60_000) {
  return new Promise((res) => {
    const t0 = performance.now();
    let out = '';
    let err = '';
    let killed = false;

    const child = spawn(AGY, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      killed = true;
      try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch { /* noop */ }
    }, timeoutMs);

    child.stdout.on('data', (c) => { out += c.toString('utf8'); });
    child.stderr.on('data', (c) => { err += c.toString('utf8'); });
    child.on('close', (code) => {
      clearTimeout(timer);
      res({ code, killed, ms: Math.round(performance.now() - t0), out: out.trim(), err: err.trim() });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      res({ code: -1, killed: false, ms: 0, out: '', err: String(e.message) });
    });
  });
}

const show = (label, r, n = 700) => {
  console.log(`\n--- ${label} (exit=${r.code}${r.killed ? ' KILLED' : ''} ${r.ms}ms) ---`);
  if (r.out) console.log('stdout:', r.out.slice(0, n));
  if (r.err) console.log('stderr:', r.err.slice(0, n));
};

show('version', await run(['--version'], 20_000), 200);
show('models', await run(['models'], 45_000), 900);

const prompt = await run(['-p', 'Responda apenas: OK', '--output-format', 'json', '--print-timeout', '60s'], 120_000);
show('prompt json', prompt, 1200);

try {
  const j = JSON.parse(prompt.out);
  console.log('\n== parse ==');
  console.log('status:', j.status, '| conversation:', j.conversation_id, '| resposta:', JSON.stringify(j.response));
  if (j.usage) console.log('usage:', j.usage);
  if (j.error) console.log('error:', j.error);
} catch {
  console.log('\n(saida nao e JSON — provavelmente fluxo de login interativo)');
}
