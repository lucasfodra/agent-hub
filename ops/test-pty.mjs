// Shell com PTY opcional: com node-pty vira terminal de verdade; sem ele, modo pipe.
// O teste usa um módulo PTY falso (ops/fake-pty.mjs) para provar a fiação
// sem instalar dependência nativa.
//   node ops/test-pty.mjs
import { spawn } from 'node:child_process';

const PORT = 4341;
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://127.0.0.1:${PORT}`;

const api = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

const seen = [];
const ctrl = new AbortController();
function ouvir() {
  fetch(`${BASE}/api/stream`, { signal: ctrl.signal }).then(async (res) => {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop() ?? '';
      for (const p of parts) {
        const line = p.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        try { seen.push(JSON.parse(line.slice(6))); } catch { /* ignore */ }
      }
    }
  }).catch(() => {});
}

async function esperar(ms = 12_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return true; } catch { /* subindo */ }
    await wait(400);
  }
  return false;
}

function subir(env = {}) {
  const child = spawn(process.execPath, ['apps/hubd/src/server.ts'], {
    env: { ...process.env, HUB_PORT: String(PORT), HUB_LOCK: 'off', ...env },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += c; });
  return { child, out: () => out };
}

try {
  // ---------- 1. com PTY (módulo falso)
  {
    const { child, out } = subir({ HUB_PTY_MODULE: './ops/fake-pty.mjs' });
    const subiu = await esperar();
    note(subiu, 'hub sobe com módulo PTY');
    note(/PTY ativo/.test(out()), 'log confirma PTY ativo');

    ouvir();
    await wait(600);
    const s = await api('/api/shell/session/start', { projectId: 'hub' });
    note(s.status === 200 && s.pty === true, `sessão abre em modo PTY (pty=${s.pty})`);
    await wait(600);

    const pronto = seen.filter((e) => e.type === 'shell.out').map((e) => e.line).join('');
    note(/fake-pty/.test(pronto), 'saída do PTY chega ao cliente');
    note(/\u001b\[32m/.test(pronto), 'ANSI cru preservado (sem reescrever)');
    note(seen.some((e) => e.type === 'shell.out' && e.raw === true), 'eventos marcados como raw (chunk, não linha)');

    await api('/api/shell/stdin', { cmd: 'echo oi' });
    await wait(600);
    const eco = seen.filter((e) => e.type === 'shell.out').map((e) => e.line).join('');
    note(/saida de: echo oi/.test(eco), 'comando chega ao PTY e a resposta volta');

    const res = await api('/api/shell/resize', { cols: 100, rows: 40 });
    note(res.status === 200 && res.cols === 100, `resize funciona (${res.cols}x${res.rows})`);

    const intr = await api('/api/shell/interrupt', {});
    note(intr.status === 200 && intr.sinal === true, 'Ctrl+C vira sinal (não reinicia a sessão)');
    await wait(400);
    note(seen.some((e) => e.type === 'shell.out' && /\^C/.test(e.line)), 'PTY devolve o ^C do terminal');

    await api('/api/shell/session/stop', {});
    await wait(400);
    note(seen.some((e) => e.type === 'shell.end'), 'stop encerra a sessão');
    child.kill();
    await wait(500);
  }

  // ---------- 2. sem PTY (padrão do repo, zero dependência)
  {
    process.env.HUB_PTY_MODULE = '';
    const { child, out } = subir({ HUB_PTY_MODULE: './ops/tmp/nao-existe.mjs' });
    const subiu = await esperar();
    note(subiu, 'hub sobe sem node-pty (fallback)');
    note(/sem node-pty/.test(out()), 'log avisa o modo pipe');

    const s = await api('/api/shell/session/start', { projectId: 'hub' });
    note(s.status === 200 && s.pty === false, `sessão abre em modo pipe (pty=${s.pty})`);

    const res = await api('/api/shell/resize', { cols: 100, rows: 40 });
    note(res.status === 409, `resize sem PTY responde 409 (${res.status})`);

    const intr = await api('/api/shell/interrupt', {});
    note(intr.status === 200 && intr.reiniciada === true, 'sem PTY a interrupção reinicia a sessão');

    await api('/api/shell/session/stop', {});
    child.kill();
    await wait(500);
  }
} finally {
  ctrl.abort();
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
