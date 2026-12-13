// Config em duas camadas: base versionado (sem dado de máquina) + local gitignored.
//   node ops/test-config-split.mjs
import { spawn } from 'node:child_process';
import { existsSync, renameSync, readFileSync } from 'node:fs';

const BASE = 'hub.config.json';
const LOCAL = 'hub.config.local.json';
const PORT = 4331;

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function subir(port = PORT, env = {}) {
  const child = spawn(process.execPath, ['apps/hubd/src/server.ts'], {
    env: { ...process.env, HUB_PORT: String(port), HUB_LOCK: 'off', ...env },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += c; });
  return { child, out: () => out };
}

async function esperar(port, ms = 10_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok) return true;
    } catch { /* subindo */ }
    await wait(400);
  }
  return false;
}

const base = JSON.parse(readFileSync(BASE, 'utf8').replace(/^\uFEFF/, ''));
note(!base.agents?.some((a) => a.email || a.profileDir || a.keyPrefix), 'base sem e-mail/perfil/chave');
note(!base.projects?.some((p) => /^([A-Za-z]:|[\\/])/.test(p.root ?? '')), 'base com raízes relativas (portátil)');
note(base.agents?.length > 0 && base.projects?.length > 0, `base mantém a estrutura (${base.agents.length} agentes, ${base.projects.length} projetos)`);

const temLocal = existsSync(LOCAL);
note(temLocal, 'hub.config.local.json existe nesta máquina');
if (temLocal) {
  const local = JSON.parse(readFileSync(LOCAL, 'utf8').replace(/^\uFEFF/, ''));
  note(local.agents?.some((a) => a.email || a.profileDir), 'local carrega os dados da máquina');
  const { execFileSync } = await import('node:child_process');
  let rastreado = false;
  try {
    execFileSync('git', ['ls-files', '--error-unmatch', LOCAL], { stdio: 'ignore' });
    rastreado = true;
  } catch { rastreado = false; }
  note(!rastreado, 'local NÃO está rastreado pelo git (gitignored)');
}

// runtime: o hub usa a lista do local quando ele existe
{
  const { child } = subir();
  await esperar(PORT);
  const st = await fetch(`http://127.0.0.1:${PORT}/api/state`).then((r) => r.json()).catch(() => ({}));
  const comEmail = (st.agents ?? []).filter((a) => a.email);
  note(comEmail.length > 0, `hub em execução enxerga o e-mail do local (${comEmail.length} agente(s))`);
  child.kill();
  await wait(500);
}

// runtime: sem o local, ainda sobe (clone limpo)
if (temLocal) {
  renameSync(LOCAL, `${LOCAL}.test-bak`);
  try {
    const { child, out } = subir(PORT + 1);
    const subiu = await esperar(PORT + 1, 12_000);
    note(subiu, 'sem o local o hub ainda sobe (clone limpo)');
    const st = subiu ? await fetch(`http://127.0.0.1:${PORT + 1}/api/state`).then((r) => r.json()).catch(() => ({})) : {};
    note((st.agents ?? []).length === 0 || !(st.agents ?? []).some((a) => a.email), 'sem local os agentes ficam sem e-mail');
    child.kill();
    await wait(500);
  } finally {
    renameSync(`${LOCAL}.test-bak`, LOCAL);
  }
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
