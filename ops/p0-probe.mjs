// P0 probe — exercita os runtimes reais e mede o que importa.
// Uso: node ops/p0-probe.mjs
// Requer: rodar como processo normal do usuário (os CLIs renovam token em ~/.claude e ~/.codex).

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
const TMP = join(HERE, 'tmp');
mkdirSync(OUT, { recursive: true });
mkdirSync(TMP, { recursive: true });

const PROMPT = 'Responda apenas: OK';
const TIMEOUT_MS = 120_000;

// ---------------------------------------------------------------- descoberta

function findClaude() {
  const p = join(homedir(), '.local', 'bin', 'claude.exe');
  return existsSync(p) ? p : 'claude';
}

function findCodex() {
  const base = join(process.env.LOCALAPPDATA ?? '', 'OpenAI', 'Codex', 'bin');
  if (existsSync(base)) {
    const hits = [];
    for (const d of readdirSync(base)) {
      const exe = join(base, d, 'codex.exe');
      if (existsSync(exe)) hits.push(exe);
    }
    if (hits.length) return hits.sort().at(-1);
  }
  return 'codex';
}

// ------------------------------------------------------------- normalização

const norm = (runId, e) => ({ runId, ts: Date.now(), ...e });

/** Claude Code `--output-format stream-json` -> NormEvent */
function normalizeClaude(line, runId) {
  let j;
  try { j = JSON.parse(line); } catch { return []; }

  switch (j.type) {
    case 'system':
      if (j.subtype === 'init') {
        return [norm(runId, { t: 'run.start', model: j.model, sessionId: j.session_id, tools: j.tools?.length ?? 0 })];
      }
      if (j.subtype === 'api_retry') {
        return [norm(runId, { t: 'warn', kind: 'api_retry', status: j.error_status, error: j.error })];
      }
      return [];
    case 'stream_event': {
      const ev = j.event;
      if (ev?.type === 'content_block_delta') {
        if (ev.delta?.type === 'text_delta') return [norm(runId, { t: 'text.delta', text: ev.delta.text })];
        if (ev.delta?.type === 'thinking_delta') return [norm(runId, { t: 'thought', text: ev.delta.thinking })];
      }
      return [];
    }
    case 'assistant': {
      const out = [];
      const usage = j.message?.usage;
      if (usage) out.push(norm(runId, { t: 'usage', input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0, cacheRead: usage.cache_read_input_tokens ?? 0 }));
      for (const c of j.message?.content ?? []) {
        if (c.type === 'tool_use') out.push(norm(runId, { t: 'tool.call', name: c.name, callId: c.id }));
      }
      return out;
    }
    case 'result':
      return [norm(runId, {
        t: 'run.end',
        ok: !j.is_error,
        code: j.is_error ? 1 : 0,
        reason: j.is_error ? classify(j.result ?? '') : undefined,
        costUsd: j.total_cost_usd,
        turns: j.num_turns,
        text: typeof j.result === 'string' ? j.result.slice(0, 300) : undefined,
      })];
    default:
      return [];
  }
}

/** Codex `exec --json` -> NormEvent */
function normalizeCodex(line, runId) {
  let j;
  try { j = JSON.parse(line); } catch { return []; }

  const type = j.type ?? j.msg?.type;
  const item = j.item ?? j.msg?.item;

  if (type === 'thread.started' || type === 'session.created') {
    return [norm(runId, { t: 'run.start', sessionId: j.thread_id ?? j.session_id })];
  }
  if (type === 'item.completed' || type === 'item.updated') {
    const it = item ?? {};
    if (it.type === 'agent_message' && it.text) return [norm(runId, { t: 'text.delta', text: it.text })];
    if (it.type === 'reasoning') return [norm(runId, { t: 'thought', text: String(it.text ?? '').slice(0, 200) })];
    if (it.type === 'command_execution') return [norm(runId, { t: 'tool.call', name: 'shell', input: it.command })];
  }
  if (type === 'turn.completed' || type === 'turn.failed') {
    const u = j.usage ?? {};
    return [norm(runId, {
      t: 'run.end',
      ok: type === 'turn.completed',
      code: type === 'turn.completed' ? 0 : 1,
      reason: type === 'turn.failed' ? classify(JSON.stringify(j)) : undefined,
      usage: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0 },
    })];
  }
  return [];
}

function classify(text) {
  const s = String(text).toLowerCase();
  if (/usage limit|rate limit|quota/.test(s)) return 'limit';
  if (/401|unauthorized|authenticate|oauth/.test(s)) return 'auth';
  if (/timeout/.test(s)) return 'timeout';
  return 'error';
}

// ------------------------------------------------------------------ execução

function run(bin, args, { cwd, normalizer }) {
  return new Promise((resolvePromise) => {
    const runId = Math.random().toString(36).slice(2, 10);
    const t0 = performance.now();
    let ttft = null;
    let raw = '';
    let stderr = '';
    const events = [];

    const child = spawn(bin, args, { cwd, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });

    const timer = setTimeout(() => {
      events.push(norm(runId, { t: 'warn', kind: 'timeout_local', ms: TIMEOUT_MS }));
      try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch { /* noop */ }
    }, TIMEOUT_MS);

    let buf = '';
    child.stdout.on('data', (chunk) => {
      raw += chunk.toString('utf8');
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        for (const ev of normalizer(line, runId)) {
          if (ttft === null && (ev.t === 'text.delta' || ev.t === 'thought')) {
            ttft = Math.round(performance.now() - t0);
          }
          events.push(ev);
        }
      }
    });

    child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });

    child.on('close', (code) => {
      clearTimeout(timer);
      const total = Math.round(performance.now() - t0);
      resolvePromise({ runId, code, total, ttft, events, raw, stderr });
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      resolvePromise({ runId, code: -1, total: 0, ttft: null, events: [], raw: '', stderr: String(err.message) });
    });
  });
}

function summarize(name, r) {
  const counts = {};
  for (const e of r.events) counts[e.t] = (counts[e.t] ?? 0) + 1;

  const end = r.events.find((e) => e.t === 'run.end');
  const text = r.events.filter((e) => e.t === 'text.delta').map((e) => e.text).join('').trim().slice(0, 160);
  const usage = r.events.find((e) => e.t === 'usage');

  const ok = r.code === 0 && end?.ok !== false;

  return {
    runtime: name,
    installed: r.code !== -1,
    ok,
    exit: r.code,
    totalMs: r.total,
    ttftMs: r.ttft,
    events: counts,
    text,
    reason: end?.reason ?? null,
    sessionId: r.events.find((e) => e.sessionId)?.sessionId ?? null,
    tokens: usage ? { in: usage.input, out: usage.output, cacheRead: usage.cacheRead } : (end?.usage ?? null),
    costUsd: end?.costUsd ?? null,
    stderr: r.stderr.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 300),
  };
}

// ---------------------------------------------------------------------- main

const results = [];

console.log('\n== CLAUDE ==');
const claude = await run(
  findClaude(),
  ['-p', PROMPT, '--output-format', 'stream-json', '--verbose', '--include-partial-messages'],
  { cwd: TMP, normalizer: normalizeClaude },
);
writeFileSync(join(OUT, 'claude.ndjson'), claude.raw, 'utf8');
const c = summarize('claude', claude);
writeFileSync(join(OUT, 'claude.run.json'), JSON.stringify({ summary: c, events: claude.events }, null, 2), 'utf8');
results.push(c);
console.log(c);

console.log('\n== CODEX ==');
const codex = await run(
  findCodex(),
  ['exec', PROMPT, '--json', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only'],
  { cwd: TMP, normalizer: normalizeCodex },
);
writeFileSync(join(OUT, 'codex.ndjson'), codex.raw, 'utf8');
const x = summarize('codex', codex);
writeFileSync(join(OUT, 'codex.run.json'), JSON.stringify({ summary: x, events: codex.events }, null, 2), 'utf8');
results.push(x);
console.log(x);

console.log('\n== RESUMO ==');
for (const r of results) {
  const status = r.installed === false ? 'NAO INSTALADO' : r.ok ? 'OK' : `FALHOU (${r.reason ?? 'code ' + r.exit})`;
  console.log(`${r.runtime.padEnd(10)} ${status.padEnd(28)} ttft=${String(r.ttftMs ?? '-').padStart(6)}ms total=${String(r.totalMs).padStart(7)}ms`);
}
console.log(`\nArtefatos: ${OUT}`);
