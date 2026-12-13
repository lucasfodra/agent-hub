// Estado: lock de instância, reconciliação no restart e versão de schema.
//   node ops/test-state.mjs
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const STATE = 'state';
const LOCK = join(STATE, 'hub.lock');
const TASKS = join(STATE, 'tasks.json');
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** sobe um hubd e devolve {code, out} depois de morrer ou de "subir" */
function boot(port, env = {}, ms = 3500) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['apps/hubd/src/server.ts'], {
      env: { ...process.env, HUB_PORT: String(port), HUB_LOCK_FILE: 'state/hub.test.lock', ...env },
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { out += c; });
    let exited = null;
    child.on('exit', (code) => { exited = code ?? -1; });
    setTimeout(() => {
      if (exited === null) { child.kill(); resolve({ code: null, out, subiu: true }); }
      else resolve({ code: exited, out, subiu: false });
    }, ms);
  });
}

// ---------- 1. lock: dois processos na mesma pasta
const first = spawn(process.execPath, ['apps/hubd/src/server.ts'], {
  env: { ...process.env, HUB_PORT: '4312', HUB_LOCK_FILE: 'state/hub.test.lock' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let firstOut = '';
first.stdout.on('data', (c) => { firstOut += c; });
first.stderr.on('data', (c) => { firstOut += c; });

try {
  await wait(3000);
  const TEST_LOCK = 'state/hub.test.lock';
  note(existsSync(TEST_LOCK), 'lock criado no boot');
  const lock = JSON.parse(readFileSync(TEST_LOCK, 'utf8'));
  note(Number(lock.pid) > 0 && Number(lock.port) === 4312, `lock guarda pid e porta (${lock.pid} · ${lock.port})`);

  const second = await boot(4313, { HUB_LOCK: 'on' }, 3000);
  note(second.subiu === false && second.code === 1, `segundo hubd recusa subir (exit ${second.code})`);
  note(/já existe um hubd/i.test(second.out), 'mensagem explica o conflito');
  note(/hub[\w.]*\.lock/.test(second.out), 'mensagem diz como resolver');

  // o primeiro continua de pé
  const health = await fetch('http://127.0.0.1:4312/api/health').then((r) => r.status).catch(() => 0);
  note(health === 200, `primeiro hubd segue respondendo (${health})`);
} finally {
  first.kill();
  await wait(600);
}

// lock órfão (pid morto) não pode travar o boot
writeFileSync(LOCK, JSON.stringify({ pid: 999999, port: 4312, at: Date.now() }), 'utf8');
const orfao = await boot(4314, {}, 3000);
note(orfao.subiu === true, 'lock órfão (pid morto) é ignorado');
if (existsSync(LOCK)) { try { const l = JSON.parse(readFileSync(LOCK, 'utf8')); if (l.pid === 999999) rmSync(LOCK); } catch { /* noop */ } }
rmSync('state/hub.test.lock', { force: true });

// ---------- 2. reconciliação de task running no restart
const antes = existsSync(TASKS) ? readFileSync(TASKS, 'utf8') : null;
try {
  const atual = antes ? JSON.parse(antes) : { schemaVersion: 1, items: [] };
  const items = Array.isArray(atual) ? atual : (atual.items ?? []);
  items.push({
    id: 'cai12345', projectId: 'demo', branch: 'hub/cai12345', dir: '.', base: 'main',
    agentId: 'agy', kind: 'implement', prompt: 'task que caiu no meio', state: 'running', createdAt: Date.now(),
  });
  writeFileSync(TASKS, JSON.stringify({ schemaVersion: 1, items }, null, 2), 'utf8');

  const boot1 = await boot(4315, {}, 3500);
  note(boot1.subiu === true, 'hub sobe com task "running" no arquivo');

  const depois = JSON.parse(readFileSync(TASKS, 'utf8'));
  const lista = Array.isArray(depois) ? depois : (depois.items ?? []);
  const t = lista.find((x) => x.id === 'cai12345');
  note(t?.state === 'failed', `task interrompida vira failed (${t?.state})`);
  note(t?.interrompida === true, 'task ganha marca de interrompida');
  note(/marcadas como interrompidas/i.test(boot1.out), 'boot avisa a reconciliação no log');
} finally {
  // devolve o arquivo original
  if (antes) {
    // remove a task de teste mantendo o formato atual
    const now = JSON.parse(readFileSync(TASKS, 'utf8'));
    const lista = (Array.isArray(now) ? now : now.items ?? []).filter((x) => x.id !== 'cai12345');
    writeFileSync(TASKS, JSON.stringify({ schemaVersion: 1, items: lista }, null, 2), 'utf8');
  }
}

// ---------- 3. schema
const payload = JSON.parse(readFileSync(TASKS, 'utf8'));
note(!Array.isArray(payload) && payload.schemaVersion === 1, `tasks.json tem schemaVersion (${payload.schemaVersion})`);
note(Array.isArray(payload.items), 'itens ficam em .items');
const cfg = JSON.parse(readFileSync('hub.config.json', 'utf8').replace(/^\uFEFF/, ''));
note(cfg.schemaVersion === 1, `hub.config.json tem schemaVersion (${cfg.schemaVersion})`);

// migração de arquivo v0 (array puro) faz backup
const backup = `${TASKS}.v0.bak`;
if (existsSync(backup)) rmSync(backup);
copyFileSync(TASKS, `${TASKS}.tmp.v1`);
writeFileSync(TASKS, JSON.stringify(payload.items, null, 2), 'utf8'); // v0: array puro
const bootV0 = await boot(4316, {}, 3500);
note(bootV0.subiu === true, 'hub sobe com arquivo v0 (array puro)');
note(existsSync(backup), 'migração guarda .v0.bak');
const migrado = JSON.parse(readFileSync(TASKS, 'utf8'));
note(!Array.isArray(migrado) && migrado.schemaVersion === 1, 'arquivo migrado vira v1');
rmSync(`${TASKS}.tmp.v1`, { force: true });

// versão futura (mais nova) recusa o boot
writeFileSync(TASKS, JSON.stringify({ schemaVersion: 99, items: [] }), 'utf8');
const futuro = await boot(4317, {}, 3000);
note(futuro.subiu === false && futuro.code === 1, `schema futuro recusa boot (exit ${futuro.code})`);
note(/versão mais nova/i.test(futuro.out), 'mensagem explica a versão incompatível');

// restaura o estado bom
writeFileSync(TASKS, JSON.stringify({ schemaVersion: 1, items: migrado.items ?? [] }, null, 2), 'utf8');

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
