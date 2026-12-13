// Terminal do shell: prompt com cwd, ANSI preservado e interrupção (Ctrl+C).
//   node ops/test-shell-term.mjs
import { readFileSync } from 'node:fs';

const BASE = process.env.HUB_URL ?? 'http://127.0.0.1:4310';
const problems = [];
const note = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const api = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

// escuta o SSE e junta os eventos do shell
const seen = [];
const ctrl = new AbortController();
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

try {
  await api('/api/shell/session/stop', {});
  const start = await api('/api/shell/session/start', { projectId: 'hub' });
  note(start.status === 200 && Boolean(start.id), `sessão inicia (${start.status})`);
  await wait(700);

  // prompt: o servidor pergunta o cwd e recebe o marcador
  const prompt1 = seen.filter((e) => e.type === 'shell.prompt').at(-1);
  note(Boolean(prompt1?.cwd), `prompt com cwd (${prompt1?.cwd})`);

  // comando normal
  await api('/api/shell/stdin', { cmd: 'echo ola-terminal' });
  await wait(1200);
  const out = seen.filter((e) => e.type === 'shell.out').map((e) => e.line).join('\n');
  note(/ola-terminal/.test(out), 'saída de comando aparece');
  note(!/__HUB_CWD__/.test(out), 'marcador interno não vaza para a saída');

  // ANSI: o servidor não pode comer os escapes
  await api('/api/shell/stdin', { cmd: process.platform === 'win32'
    ? 'Write-Output "$([char]27)[31mvermelho$([char]27)[0m"'
    : 'printf "\\033[31mvermelho\\033[0m\\n"' });
  await wait(1200);
  const escLine = seen.filter((e) => e.type === 'shell.out').map((e) => e.line).find((l) => l.includes('vermelho'));
  note(Boolean(escLine?.includes('\u001b[')), `escape ANSI chega ao cliente (${JSON.stringify(escLine?.slice(0, 30))})`);

  // cd muda o cwd do prompt
  await api('/api/shell/stdin', { cmd: 'cd ..' });
  await wait(1200);
  const prompt2 = seen.filter((e) => e.type === 'shell.prompt').at(-1);
  note(prompt2?.cwd && prompt2.cwd !== prompt1?.cwd, `cwd acompanha o cd (${prompt1?.cwd} -> ${prompt2?.cwd})`);

  // Ctrl+C: interrompe e reinicia no mesmo diretório
  const before = seen.filter((e) => e.type === 'shell.prompt').length;
  const intr = await api('/api/shell/interrupt', {});
  note(intr.ok === true && Boolean(intr.id), `interrupção reinicia a sessão (${intr.status})`);
  note(intr.cwd === prompt2?.cwd, `reinicia no mesmo diretório (${intr.cwd})`);
  await wait(1000);
  const after = seen.filter((e) => e.type === 'shell.prompt').length;
  note(after > before, `novo prompt depois da interrupção (${before} -> ${after})`);

  // sessão nova continua respondendo
  await api('/api/shell/stdin', { cmd: 'echo vivo' });
  await wait(1200);
  const out2 = seen.filter((e) => e.type === 'shell.out').map((e) => e.line).join('\n');
  note(/vivo/.test(out2), 'sessão reiniciada responde');

  // a UI tem o conversor de ANSI e o atalho
  const js = readFileSync('apps/web/app.js', 'utf8');
  note(/function ansiToHtml/.test(js), 'UI tem conversor ANSI');
  note(/key === 'c' && e\.ctrlKey/.test(js), 'UI trata Ctrl+C no campo do shell');
} finally {
  await api('/api/shell/session/stop', {});
  ctrl.abort();
}

console.log(problems.length ? `\n${problems.length} PROBLEMA(S):\n- ${problems.join('\n- ')}` : '\ntudo certo');
process.exit(problems.length ? 1 : 0);
