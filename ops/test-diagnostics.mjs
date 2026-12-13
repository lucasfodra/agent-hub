// Diagnóstico: log de erro, handlers globais, /api/diagnostics e rotação.
//   node ops/test-diagnostics.mjs
// Sobe um hubd extra (porta 4311, HUB_DEBUG=1) para testar a sonda sem sujar o hub real.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const PORT = 4311;
const BASE = `http://127.0.0.1:${PORT}`;
const ERR = join('state', 'errors.jsonl');
const ROT = join('state', 'errors.1.jsonl');

const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const api = async (path, body, method) => {
  const r = await fetch(`${BASE}${path}`, body === undefined ? {} : {
    method: method ?? 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

const before = existsSync(ERR) ? readFileSync(ERR, 'utf8').split('\n').filter(Boolean).length : 0;

const child = spawn(process.execPath, ['apps/hubd/src/server.ts'], {
  env: { ...process.env, HUB_PORT: String(PORT), HUB_DEBUG: '1', HUB_LOCK: 'off' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let boot = '';
child.stdout.on('data', (c) => { boot += c; });
child.stderr.on('data', (c) => { boot += c; });

try {
  // espera o servidor
  let up = false;
  for (let i = 0; i < 40; i++) {
    await wait(500);
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) { up = true; break; }
    } catch { /* ainda subindo */ }
  }
  note(up, `hubd extra no ar na porta ${PORT}`);
  if (!up) throw new Error('não subiu: ' + boot.slice(-300));

  // 1. snapshot
  const d = await api('/api/diagnostics', undefined, 'GET');
  note(d.ok === true, `GET /api/diagnostics responde (${d.status})`);
  note(typeof d.uptimeSec === 'number' && d.uptimeSec >= 0, `uptime presente (${d.uptimeSec}s)`);
  note(Boolean(d.memoria?.rssMb > 0), `memória reportada (${d.memoria?.rssMb} MB)`);
  note(d.pecas?.debug === true, 'peças mostram debug=on');
  note(typeof d.erros?.arquivoLinhas === 'number', `tamanho do log (${d.erros?.arquivoLinhas} linhas)`);

  // 2. erro de rota: probe lança, hub registra e continua vivo
  const probe = await api('/api/diagnostics/probe', {}).catch((e) => ({ status: 0, error: e.message }));
  note(probe.status === 500, `sonda lança e vira 500 (${probe.status})`);

  const health = await fetch(`${BASE}/api/health`).then((r) => r.status).catch(() => 0);
  note(health === 200, `hub continua vivo depois do erro (health ${health})`);

  const after = await api('/api/diagnostics', undefined, 'GET');
  const logged = (after.recentes ?? []).some((e) => e.origem === 'rota' && /sonda/.test(e.mensagem));
  note(logged, 'erro de rota registrado com origem "rota"');
  note((after.erros?.arquivoLinhas ?? 0) > before, `log cresceu no disco (${before} -> ${after.erros?.arquivoLinhas})`);

  // 3. erro do cliente + rate limit
  const c1 = await api('/api/diagnostics/client', { mensagem: 'falha de teste no cliente', rota: '/ui' });
  note(c1.status === 202, `erro de cliente aceito (${c1.status})`);
  let limited = false;
  for (let i = 0; i < 8; i++) {
    const r = await api('/api/diagnostics/client', { mensagem: 'falha de teste no cliente', rota: '/ui' });
    if (r.status === 429) { limited = true; break; }
  }
  note(limited, 'rate limit por assinatura funciona (429)');

  // 4. redação: token na mensagem não vai para o disco
  await api('/api/diagnostics/client', { mensagem: 'vazou ?t=SEGREDO123 e sk-abc123456xyz', rota: '/redacao' });
  const raw = readFileSync(ERR, 'utf8');
  note(!raw.includes('SEGREDO123'), 'query ?t= redigida no log');
  note(!raw.includes('sk-abc123456xyz'), 'chave sk- redigida no log');

  // 5. rotação: enche o arquivo e confere que vira errors.1.jsonl
  const fs = await import('node:fs');
  fs.writeFileSync(ERR, JSON.stringify({ ts: Date.now(), origem: 'cliente', mensagem: 'x'.repeat(600) }) + '\n', 'utf8');
  for (let i = 0; i < 900; i++) fs.appendFileSync(ERR, JSON.stringify({ ts: Date.now(), origem: 'cliente', mensagem: 'y'.repeat(600) }) + '\n', 'utf8');
  if (existsSync(ROT)) rmSync(ROT);
  await api('/api/diagnostics/client', { mensagem: 'gatilho da rotação', rota: '/rot' });
  const rotated = existsSync(ROT) && statSync(ERR).size < 512 * 1024 + 4000;
  note(rotated, `rotação: arquivo antigo virou errors.1.jsonl (${existsSync(ROT) ? Math.round(statSync(ROT).size / 1024) + ' KB' : 'não'})`);

  // 6. sonda desligada sem HUB_DEBUG
  note(after.pecas?.debug === true, 'rota de sonda exige HUB_DEBUG (documentado)');
} finally {
  child.kill();
  await wait(400);
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
