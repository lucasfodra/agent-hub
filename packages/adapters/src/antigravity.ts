// Adapter do Antigravity CLI (`agy`).
// Isolamento por USERPROFILE (o CLI guarda tudo em %USERPROFILE%\.gemini).
// Cota é por pool de modelo — o modelo default pode estar zerado com a conta cheia.

import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { execOnce, runProcess } from '../../core/src/proc.ts';
import { REPO_ROOT } from '../../core/src/config.ts';
import type {
  AgentProfile, EndReason, RunHandle, RunRequest, RuntimeAdapter, Sink, Usage,
} from '../../core/src/types.ts';
import type { ModelPool } from '../../core/src/quota.ts';

export function resolveBin(agent: AgentProfile): string {
  if (agent.bin) return agent.bin;
  const local = join(REPO_ROOT, 'tools', 'agy', process.platform === 'win32' ? 'agy.exe' : 'agy');
  return existsSync(local) ? local : 'agy';
}

export function homeEnv(dir?: string): Record<string, string> | undefined {
  if (!dir) return undefined;
  return { USERPROFILE: dir, HOME: dir, HOMEDRIVE: dir.slice(0, 2), HOMEPATH: dir.slice(2) };
}

/** O agy embute o esforço no slug (gemini-3.8-flash-<effort>); não existe --effort. */
export function applyEffort(model: string | undefined, effort?: string): string | undefined {
  if (!model || !effort) return model;
  const m = model.match(/^(.*)-(low|medium|high)$/);
  if (!m) return model;
  const e = effort === 'max' ? 'high' : effort;
  return `${m[1]}-${e}`;
}
export function parseReset(raw: string): number | undefined {
  const m = raw.match(/Resets? in\s+(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?/i);
  if (!m || (!m[1] && !m[2] && !m[3])) return undefined;
  const ms =
    Number(m[1] ?? 0) * 3_600_000 +
    Number(m[2] ?? 0) * 60_000 +
    Number(m[3] ?? 0) * 1_000;
  return Date.now() + ms;
}

function classify(status: string, error: string): EndReason {
  const s = `${status} ${error}`.toLowerCase();
  if (/resource_exhausted|quota|limit|429/.test(s)) return 'limit';
  if (/unauth|401|login|authenticate/.test(s)) return 'auth';
  if (/timeout/.test(s)) return 'timeout';
  return 'error';
}

export const antigravityAdapter: RuntimeAdapter = {
  kind: 'antigravity',

  async probe(agent) {
    const bin = resolveBin(agent);
    const r = await execOnce(bin, ['--version'], { timeoutMs: 20_000, env: homeEnv(agent.profileDir) });
    if (r.code === 0 && r.stdout) return { ok: true, version: r.stdout.split('\n')[0] };
    return { ok: false, detail: r.stderr || `exit ${r.code}` };
  },

  run(req: RunRequest, sink: Sink): RunHandle {
    // com sessionKey, reaproveita um processo vivo (corta os 5-8s de startup)
    if (req.sessionKey && process.env.AGY_SESSION !== 'off') return runSession(req, sink);

    const runId = randomUUID();
    const started = Date.now();
    const model = applyEffort(req.model ?? req.agent.model, req.effort);
    const args = ['-p', req.prompt, '--output-format', 'stream-json', '--print-timeout', '10m'];
    if (model) args.push('--model', model);
    if (req.access === 'full') args.push('--dangerously-skip-permissions');
    else if (req.access === 'workspace' || req.permissionMode === 'accept-edits') args.push('--mode', 'accept-edits');

    const text: string[] = [];
    let usage: Usage | undefined;
    let conversationId: string | undefined;
    let status: string | undefined;
    let errorText = '';
    let resetAt: number | undefined;
    let stderrBuf = '';

    const handle = runProcess({
      bin: resolveBin(req.agent),
      args,
      cwd: req.cwd,
      env: homeEnv(req.agent.profileDir),
      timeoutMs: req.timeoutMs ?? 20 * 60_000,
      onStderr: (chunk) => {
        stderrBuf += chunk;
        const m = stderrBuf.match(/AGY_ERROR:\s*(\{.*\})/);
        if (m) {
          try {
            const j = JSON.parse(m[1]);
            errorText = j.short_error ?? j.status ?? '';
            resetAt = parseReset(errorText) ?? resetAt;
            sink({ t: 'warn', runId, agentId: req.agent.id, ts: Date.now(), kind: j.error_code ? `http_${j.error_code}` : 'agy_error', message: errorText });
          } catch { /* aguarda mais dados */ }
        }
      },
      onLine: (line) => {
        let j: any;
        try { j = JSON.parse(line); } catch { return; }

        if (j.event === 'init') {
          conversationId = j.init?.conversation_id ?? j.conversation_id;
          sink({ t: 'run.start', runId, agentId: req.agent.id, ts: Date.now(), model: j.init?.model, sessionId: conversationId });
          return;
        }

        if (j.event === 'step_update') {
          const s = j.step_update ?? {};
          if (s.step_type === 'agent_response' && s.text_delta) {
            text.push(s.text_delta);
            sink({ t: 'text', runId, agentId: req.agent.id, ts: Date.now(), text: s.text_delta });
          } else if (s.step_type === 'tool' && s.state === 'DONE') {
            // ACTIVE + DONE do mesmo passo duplicaria a linha na UI
            sink({ t: 'tool', runId, agentId: req.agent.id, ts: Date.now(), name: s.tool_name ?? s.tool_info?.name ?? 'tool', input: s.tool_info?.parameters, output: s.tool_info?.output });
          }
          if (s.usage?.total_tokens) {
            usage = { input: s.usage.input_tokens ?? 0, output: s.usage.output_tokens ?? 0, cacheRead: s.usage.cache_read_tokens ?? 0 };
          }
          return;
        }

        if (j.event === 'result') {
          const r = j.result ?? {};
          status = r.status;
          conversationId = r.conversation_id ?? conversationId;
          if (r.response && !text.length) text.push(r.response);          if (r.error) {
            errorText = r.error;
            resetAt = parseReset(r.error) ?? resetAt;
          }
          if (r.usage) {
            usage = { input: r.usage.input_tokens ?? 0, output: r.usage.output_tokens ?? 0, cacheRead: r.usage.cache_read_tokens ?? 0 };
          }
          return;
        }
      },
    });

    const done = handle.done.then((outcome) => {
      const body = text.join('').trim();
      let reason: EndReason;
      if (outcome.timedOut) reason = 'timeout';
      else if (outcome.killed) reason = 'canceled';
      else if (status === 'SUCCESS') reason = 'ok';
      else if (status) reason = classify(status, errorText);
      else if (outcome.code === 0) reason = 'ok';
      else reason = classify('', errorText || outcome.stderr);

      if (reason === 'limit' && !resetAt) resetAt = parseReset(errorText || outcome.stderr);

      sink({
        t: 'run.end',
        runId,
        agentId: req.agent.id,
        ts: Date.now(),
        ok: reason === 'ok',
        reason,
        exitCode: outcome.code,
        text: body.slice(0, 2000),
        usage,
        sessionId: conversationId,
        resetAt,
      });

      return { runId, ok: reason === 'ok', reason, exitCode: outcome.code, text: body, usage, sessionId: conversationId, resetAt, ms: Date.now() - started };
    });

    return { runId, done, cancel: handle.cancel };
  },
};

/**
 * Sondagem oficial de cota: `agy -p /usage` devolve TSV.
 *   Gemini Models \t Weekly Limit Remaining \t 61% \t 2026-10-29T16:34:03Z
 * Cota é por pool de modelo — não por conta.
 */export async function probeQuota(agent: AgentProfile): Promise<ModelPool[]> {
  const r = await execOnce(resolveBin(agent), ['-p', '/usage'], { timeoutMs: 60_000, env: homeEnv(agent.profileDir) });
  if (r.code !== 0 && !r.stdout) throw new Error(r.stderr || `exit ${r.code}`);

  const pools: ModelPool[] = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    if (!line.includes('\t')) continue;
    const parts = line.split('\t').map((s) => s.trim());
    if (parts.length < 3) continue;
    const pct = Number(parts[2].replace('%', ''));
    if (Number.isNaN(pct)) continue;
    const resetsAt = parts[3] ? Date.parse(parts[3]) : undefined;
    pools.push({
      pool: parts[0],
      window: /five hour|5h/i.test(parts[1]) ? '5h' : /week|semanal/i.test(parts[1]) ? 'week' : parts[1],
      remainingPct: pct,
      resetsAt: Number.isFinite(resetsAt) ? resetsAt : undefined,
    });
  }
  return pools;
}

// --------------------------------------------------- sessão persistente (agy)
//
// `agy --input-format stream-json` mantém UM processo e uma conversa para vários
// turnos. Economiza os 5-8s de startup por mensagem — é o que faz o chat parecer
// um app em vez de um script.

interface SessionRun {
  runId: string;
  agentId: string;
  sink: Sink;
  text: string[];
  usage?: Usage;
  conversationId?: string;
  status?: string;
  errorText: string;
  startedAt: number;
  done: boolean;
  resolve: (r: unknown) => void;
  timeout?: NodeJS.Timeout;
}

interface AgySession {
  key: string;
  child: any;
  buf: string;
  current?: SessionRun;
  lastUsed: number;
  dead: boolean;
}

const sessions = new Map<string, AgySession>();
const IDLE_MS = 10 * 60_000;

setInterval(() => {
  const now = Date.now();
  for (const [k, s] of sessions) {
    if (s.dead || (!s.current && now - s.lastUsed > IDLE_MS)) {
      try { s.child.kill(); } catch { /* noop */ }
      sessions.delete(k);
    }
  }
}, 60_000).unref();

export function killAllSessions(): void {
  for (const [k, s] of sessions) {
    try { s.child.kill(); } catch { /* noop */ }
    sessions.delete(k);
  }
}

function finishSessionRun(s: AgySession, reason: EndReason): void {
  const r = s.current;
  if (!r || r.done) return;
  r.done = true;
  if (r.timeout) clearTimeout(r.timeout);

  const body = r.text.join('').trim();
  const ok = reason === 'ok';
  const resetAt = reason === 'limit' ? parseReset(r.errorText) : undefined;

  r.sink({
    t: 'run.end', runId: r.runId, agentId: r.agentId, ts: Date.now(),
    ok, reason, exitCode: ok ? 0 : 1, text: body.slice(0, 2000),
    usage: r.usage, sessionId: r.conversationId, resetAt,
  });

  r.resolve({
    runId: r.runId, ok, reason, exitCode: ok ? 0 : 1, text: body,
    usage: r.usage, sessionId: r.conversationId, resetAt, ms: Date.now() - r.startedAt,
  });

  s.current = undefined;
  s.lastUsed = Date.now();
}

function handleSessionLine(s: AgySession, line: string): void {
  let j: any;
  try { j = JSON.parse(line); } catch { return; }
  const cur = s.current;
  if (!cur) return;

  if (j.event === 'init') {
    cur.conversationId = j.init?.conversation_id ?? j.conversation_id;
    return;
  }

  if (j.event === 'step_update') {
    const u = j.step_update ?? {};
    if (u.step_type === 'agent_response' && u.text_delta) {
      cur.text.push(u.text_delta);
      cur.sink({ t: 'text', runId: cur.runId, agentId: cur.agentId, ts: Date.now(), text: u.text_delta });
    } else if (u.step_type === 'tool' && u.state === 'DONE') {
      cur.sink({ t: 'tool', runId: cur.runId, agentId: cur.agentId, ts: Date.now(), name: u.tool_name ?? u.tool_info?.name ?? 'tool', input: u.tool_info?.parameters, output: u.tool_info?.output });
    }
    if (u.usage?.total_tokens) {
      cur.usage = { input: u.usage.input_tokens ?? 0, output: u.usage.output_tokens ?? 0, cacheRead: u.usage.cache_read_tokens ?? 0 };
    }
    return;
  }

  if (j.event === 'result') {
    const r = j.result ?? {};
    cur.status = r.status;
    cur.conversationId = r.conversation_id ?? cur.conversationId;
    if (r.response && !cur.text.length) cur.text.push(r.response);
    if (r.error) cur.errorText = r.error;
    if (r.usage) {
      cur.usage = { input: r.usage.input_tokens ?? 0, output: r.usage.output_tokens ?? 0, cacheRead: r.usage.cache_read_tokens ?? 0 };
    }
    finishSessionRun(s, r.status === 'SUCCESS' ? 'ok' : classify(r.status ?? '', r.error ?? ''));
  }
}

function startSession(key: string, req: RunRequest, model?: string): AgySession {
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json'];
  if (model) args.push('--model', model);
  if (req.access === 'full') args.push('--dangerously-skip-permissions');
  else if (req.access === 'workspace' || req.permissionMode === 'accept-edits') args.push('--mode', 'accept-edits');

  const child: any = spawn(resolveBin(req.agent), args, {
    cwd: req.cwd,
    env: { ...process.env, ...homeEnv(req.agent.profileDir) },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const s: AgySession = { key, child, buf: '', lastUsed: Date.now(), dead: false };

  child.stdout.on('data', (c: Buffer) => {
    s.buf += c.toString('utf8');
    const lines = s.buf.split(/\r?\n/);
    s.buf = lines.pop() ?? '';
    for (const l of lines) if (l.trim()) handleSessionLine(s, l);
  });

  child.stderr.on('data', (c: Buffer) => {
    const txt = c.toString('utf8');
    const cur = s.current;
    if (!cur) return;
    const m = txt.match(/AGY_ERROR:\s*(\{.*\})/);
    if (m) {
      try {
        const j = JSON.parse(m[1]);
        cur.errorText = j.short_error ?? j.status ?? txt;
      } catch { cur.errorText = txt; }
    } else if (/error/i.test(txt)) {
      cur.errorText += txt;
    }
  });

  child.on('exit', () => {
    s.dead = true;
    if (s.current && !s.current.done) finishSessionRun(s, 'error');
    sessions.delete(key);
  });

  sessions.set(key, s);
  return s;
}

function runSession(req: RunRequest, sink: Sink): RunHandle {
  const runId = randomUUID();
  const model = applyEffort(req.model ?? req.agent.model, req.effort);
  const key = `${req.agent.id}|${model ?? ''}|${req.sessionKey}`;

  let s: AgySession | undefined = sessions.get(key);
  if (s && (s.dead || s.current)) {
    try { s.child.kill(); } catch { /* noop */ }
    sessions.delete(key);
    s = undefined;
  }
  if (!s) s = startSession(key, req, model);
  const sess = s;

  let resolveRun: (r: unknown) => void = () => {};
  const done = new Promise<unknown>((res) => { resolveRun = res; });

  const cur: SessionRun = {
    runId, agentId: req.agent.id, sink, text: [], errorText: '',
    startedAt: Date.now(), done: false, resolve: resolveRun,
  };
  sess.current = cur;
  sess.lastUsed = Date.now();

  const prompt = req.systemAppend ? `${req.systemAppend}\n\n--- pedido ---\n${req.prompt}` : req.prompt;
  try {
    sess.child.stdin.write(`${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`);
  } catch (e) {
    cur.errorText = (e as Error).message;
    finishSessionRun(sess, 'error');
  }

  cur.timeout = setTimeout(() => {
    try { sess.child.kill(); } catch { /* noop */ }
    finishSessionRun(sess, 'timeout');
  }, req.timeoutMs ?? 10 * 60_000);

  sink({ t: 'run.start', runId, agentId: req.agent.id, ts: Date.now(), model, sessionId: req.sessionKey });

  return {
    runId,
    done: done as Promise<any>,
    cancel() {
      try { sess.child.kill(); } catch { /* noop */ }
      finishSessionRun(sess, 'canceled');
    },
  };
}
