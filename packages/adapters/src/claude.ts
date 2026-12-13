// Adapter do Claude Code.
// Isolamento por CLAUDE_CONFIG_DIR; streaming por --output-format stream-json.

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { execOnce, runProcess } from '../../core/src/proc.ts';
import type {
  AgentProfile, EndReason, RunHandle, RunRequest, RuntimeAdapter, Sink, Usage,
} from '../../core/src/types.ts';
import type { ModelPool } from '../../core/src/quota.ts';

const PERMISSION: Record<string, string> = {
  'default': 'default',
  'accept-edits': 'acceptEdits',
  'plan': 'plan',
  'auto': 'auto',
};

export function resolveBin(agent: AgentProfile): string {
  if (agent.bin) return agent.bin;
  const local = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
  if (existsSync(local)) return local;
  return 'claude';
}

function classify(text: string): EndReason {
  const s = text.toLowerCase();
  if (/usage limit|limit reached|quota/.test(s)) return 'limit';
  if (/401|unauthorized|authenticate|oauth|not logged in/.test(s)) return 'auth';
  return 'error';
}

/** Epoch de reset quando o CLI informa `...limit reached|<epoch>`. */
function resetEpoch(text: string): number | undefined {
  const m = text.match(/\|(\d{10,13})/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return n < 1e12 ? n * 1000 : n;
}

/** "Oct 26, 12:29am (Europe/London)" -> epoch ms (Date.parse não aceita esse formato). */
export function parseClaudeReset(raw?: string): number | undefined {
  if (!raw) return undefined;
  const s = raw.replace(/\s*\(.*\)\s*$/, '').trim();
  // aceita "Oct 26, 12:29am" e também "Oct 28, 11pm" (sem minutos)
  const m = s.match(/([A-Za-z]{3,})\s+(\d{1,2}),?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!m) return undefined;
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const mon = months.indexOf(m[1].slice(0, 3).toLowerCase());
  if (mon < 0) return undefined;

  let hour = Number(m[3]);
  if (m[5]) {
    hour %= 12;
    if (/pm/i.test(m[5])) hour += 12;
  }

  const minute = m[4] ? Number(m[4]) : 0;
  const now = new Date();
  let d = new Date(now.getFullYear(), mon, Number(m[2]), hour, minute, 0, 0);
  if (d.getTime() < now.getTime() - 86_400_000) {
    d = new Date(now.getFullYear() + 1, mon, Number(m[2]), hour, minute, 0, 0);
  }
  return d.getTime();
}

/**
 * Cota real do Claude: `claude -p "/usage"` imprime
 *   Current session: 5% used · resets Oct 26, 12:29am
 *   Current week (all models): 32% used · resets Oct 28, 10:59pm
 */
export async function probeQuota(agent: AgentProfile): Promise<ModelPool[]> {
  const r = await execOnce(resolveBin(agent), ['-p', '/usage'], {
    timeoutMs: 60_000,
    env: agent.profileDir ? { CLAUDE_CONFIG_DIR: agent.profileDir } : undefined,
  });
  const pools: ModelPool[] = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    const m = line.match(/^(current session|current week[^:]*):\s*(\d+)%\s*used(?:\s*·\s*resets?\s+(.+))?/i);
    if (!m) continue;
    const isSession = /session/i.test(m[1]);
    pools.push({
      pool: isSession ? 'Sessão 5h' : 'Semana',
      window: isSession ? '5h' : 'week',
      remainingPct: Math.max(0, 100 - Number(m[2])),
      resetsAt: parseClaudeReset(m[3]),
    });
  }
  return pools;
}

interface ClaudeResult {
  isError: boolean;
  text: string;
  usage?: Usage;
  costUsd?: number;
  sessionId?: string;
}

export const claudeAdapter: RuntimeAdapter = {
  kind: 'claude',

  async probe(agent) {
    const bin = resolveBin(agent);
    const r = await execOnce(bin, ['--version'], { timeoutMs: 20_000, env: agent.profileDir ? { CLAUDE_CONFIG_DIR: agent.profileDir } : undefined });
    if (r.code === 0 && r.stdout) return { ok: true, version: r.stdout.split('\n')[0] };
    return { ok: false, detail: r.stderr || `exit ${r.code}` };
  },

  run(req: RunRequest, sink: Sink): RunHandle {
    const runId = randomUUID();
    const started = Date.now();
    const text: string[] = [];
    let usage: Usage | undefined;
    let costUsd: number | undefined;
    let result: ClaudeResult | undefined;
    let seenSession: string | undefined = req.resumeSessionId;

    const args = ['-p', req.prompt, '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];

    if (req.resumeSessionId) {
      args.push('--resume', req.resumeSessionId);
    } else {
      const sid = req.sessionId ?? randomUUID();
      seenSession = sid;
      args.push('--session-id', sid);
    }
    if (req.model ?? req.agent.model) args.push('--model', (req.model ?? req.agent.model)!);
    if (req.effort) args.push('--effort', req.effort);
    for (const d of req.addDirs ?? []) args.push('--add-dir', d);
    if (req.systemAppend) args.push('--append-system-prompt', req.systemAppend);
    const perm = req.access === 'full'
      ? 'bypassPermissions'
      : req.access === 'workspace'
        ? 'acceptEdits'
        : req.permissionMode ? (PERMISSION[req.permissionMode] ?? 'default') : 'default';
    args.push('--permission-mode', perm);

    if (req.mcp?.length) {
      const mcpServers = Object.fromEntries(req.mcp.map((m) => [
        m.name,
        { command: m.command, args: m.args, ...(m.env ? { env: m.env } : {}) },
      ]));
      args.push('--mcp-config', JSON.stringify({ mcpServers }));

      // sem isso, o modo headless soft-denega a tool e o agente "não consegue delegar"
      const allowed = req.mcp.flatMap((m) => (m.allowTools ?? []).map((t) => `mcp__${m.name}__${t}`));
      if (allowed.length) args.push('--allowedTools', allowed.join(','));
    }

    const emit = (e: Parameters<Sink>[0]) => sink(e);

    const handle = runProcess({
      bin: resolveBin(req.agent),
      args,
      cwd: req.cwd,
      env: req.agent.profileDir ? { CLAUDE_CONFIG_DIR: req.agent.profileDir } : undefined,
      timeoutMs: req.timeoutMs ?? 15 * 60_000,
      onLine: (line) => {
        let j: any;
        try { j = JSON.parse(line); } catch { return; }

        if (j.type === 'system' && j.subtype === 'init') {
          seenSession = j.session_id ?? seenSession;
          emit({ t: 'run.start', runId, agentId: req.agent.id, ts: Date.now(), model: j.model, sessionId: seenSession });
          return;
        }

        if (j.type === 'system' && j.subtype === 'api_retry') {
          emit({ t: 'warn', runId, agentId: req.agent.id, ts: Date.now(), kind: 'api_retry', message: `${j.error_status ?? ''} ${j.error ?? ''}`.trim() });
          return;
        }

        if (j.type === 'stream_event') {
          const ev = j.event;
          const d = ev?.delta ?? ev?.content_block?.delta;
          if (ev?.type === 'content_block_delta' || ev?.type === 'content_block_start') {
            if (d?.type === 'text_delta' && d.text) { text.push(d.text); emit({ t: 'text', runId, agentId: req.agent.id, ts: Date.now(), text: d.text }); }
            if (d?.type === 'thinking_delta' && d.thinking) emit({ t: 'thought', runId, agentId: req.agent.id, ts: Date.now(), text: d.thinking });
            if (d?.type === 'input_json_delta') return;
          }
          return;
        }

        if (j.type === 'assistant') {
          const u = j.message?.usage;
          if (u) {
            usage = {
              input: u.input_tokens ?? 0,
              output: u.output_tokens ?? 0,
              cacheRead: u.cache_read_input_tokens ?? 0,
              cacheWrite: u.cache_creation_input_tokens ?? 0,
            };
          }
          for (const c of j.message?.content ?? []) {
            if (c.type === 'tool_use') {
              emit({ t: 'tool', runId, agentId: req.agent.id, ts: Date.now(), name: c.name, input: c.input });
            }
          }
          return;
        }

        if (j.type === 'result') {
          result = {
            isError: Boolean(j.is_error),
            text: typeof j.result === 'string' ? j.result : '',
            costUsd: j.total_cost_usd,
            sessionId: j.session_id,
            usage: usage ?? (j.usage ? {
              input: j.usage.input_tokens ?? 0,
              output: j.usage.output_tokens ?? 0,
              cacheRead: j.usage.cache_read_input_tokens ?? 0,
              cacheWrite: j.usage.cache_creation_input_tokens ?? 0,
            } : undefined),
          };
          if (result.sessionId) seenSession = result.sessionId;
          if (result.costUsd != null) costUsd = result.costUsd;
          return;
        }
      },
    });

    const done = handle.done.then((outcome) => {
      const body = (result?.text || text.join('')).trim();
      let reason: EndReason;
      if (outcome.timedOut) reason = 'timeout';
      else if (outcome.killed) reason = 'canceled';
      else if (result?.isError) reason = classify(body || outcome.stderr);
      else if (outcome.code === 0) reason = 'ok';
      else reason = classify(outcome.stderr || `exit ${outcome.code}`);

      const finalUsage = result?.usage ?? usage;

      // 401 do Claude chega como "login expirado"; limite pode trazer epoch.
      const resetAt = reason === 'limit' ? resetEpoch(body) : undefined;

      sink({
        t: 'run.end',
        runId,
        agentId: req.agent.id,
        ts: Date.now(),
        ok: reason === 'ok',
        reason,
        exitCode: outcome.code,
        text: body.slice(0, 2000),
        usage: finalUsage,
        costUsd,
        sessionId: seenSession,
        resetAt,
      });

      return {
        runId,
        ok: reason === 'ok',
        reason,
        exitCode: outcome.code,
        text: body,
        usage: finalUsage,
        costUsd,
        sessionId: seenSession,
        resetAt,
        ms: Date.now() - started,
      };
    });

    return { runId, done, cancel: handle.cancel };
  },
};
