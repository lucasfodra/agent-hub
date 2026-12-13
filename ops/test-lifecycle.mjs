// Ciclo de vida do app: o hubd sobe pelo atalho e encerra quando a janela fecha.
//   node ops/test-lifecycle.mjs        (~2 min: espera janelas de 45s)
import { spawn } from 'node:child_process';

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function subir(port, env = {}) {
  const child = spawn(process.execPath, ['apps/hubd/src/server.ts'], {
    env: { ...process.env, HUB_PORT: String(port), HUB_LOCK: 'off', ...env },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += c; });
  return { child, out: () => out };
}

async function esperar(port, ateMs = 12_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ateMs) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok) return true;
    } catch { /* ainda subindo */ }
    await wait(400);
  }
  return false;
}

async function esperarMorrer(child, ateMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < ateMs) {
    if (child.exitCode !== null) return true;
    await wait(1000);
  }
  return child.exitCode !== null;
}

// 1. modo app, sem cliente: encerra sozinho depois da carência (45s)
{
  const { child, out } = subir(4321, { HUB_LIFECYCLE: 'app' });
  const subiu = await esperar(4321);
  note(subiu, 'modo app sobe normalmente');
  const morreu = await esperarMorrer(child, 70_000);
  note(morreu, 'encerra sozinho sem cliente (45s de carência)');
  note(/modo app/.test(out()), 'log avisa que está em modo app');
  if (!morreu) child.kill();
}

// 2. modo app COM cliente conectado: continua vivo
{
  const { child } = subir(4322, { HUB_LIFECYCLE: 'app' });
  await esperar(4322);
  const ctrl = new AbortController();
  fetch('http://127.0.0.1:4322/api/stream', { signal: ctrl.signal }).catch(() => {});

  await wait(55_000); // passou da carência
  note(child.exitCode === null, 'com cliente SSE conectado não encerra');

  ctrl.abort(); // "fechou a janela"
  const morreu = await esperarMorrer(child, 70_000);
  note(morreu, 'encerra depois que o último cliente sai');
  if (!morreu) child.kill();
}

// 3. modo manual (sem HUB_LIFECYCLE): não encerra sozinho
{
  const { child } = subir(4323);
  await esperar(4323);
  await wait(55_000);
  note(child.exitCode === null, 'modo manual não encerra sozinho');
  child.kill();
}

// 4. o atalho existe e aponta para o launcher
{
  const { existsSync, readFileSync } = await import('node:fs');
  note(existsSync('ops/app-launch.ps1') && existsSync('ops/app-launch.vbs'), 'launcher presente no repo');
  const vbs = readFileSync('ops/app-launch.vbs', 'utf8');
  note(/app-launch\.ps1/.test(vbs), 'vbs chama o ps1');
  const ps1 = readFileSync('ops/app-launch.ps1', 'utf8');
  note(/HUB_LIFECYCLE = 'app'/.test(ps1), 'launcher liga o modo app');
  note(/api\/health/.test(ps1), 'launcher checa se já está no ar antes de subir');
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
