// Adapter do Codex CLI (`codex exec --json`).
// Isolamento por CODEX_HOME. O binário costuma viver dentro do app desktop, fora do PATH.

import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { execOnce, runProcess } from '../../core/src/proc.ts';
import type {
  AgentProfile, EndReason, RunHandle, RunRequest, RuntimeAdapter, Sink, Usage,
} from '../../core/src/types.ts';

function resolveBin(agent: AgentProfile): string {
  if (agent.bin) return agent.bin;
  const base = join(process.env.LOCALAPPDATA ?? '', 'OpenAI', 'Codex', 'bin');
  if (existsSync(base)) {
    const hits = readdirSync(base)
      .map((d) => join(base, d, 'codex.exe'))
      .filter((p) => existsSync(p))
      .sort();
    if (hits.length) return hits.at(-1)!;
  }
  return 'codex';
}

function classify(text: string): EndReason {
  const s = text.toLowerCase();
  if (/rate limit|usage limit|quota|429/.test(s)) return 'limit';
  if (/401|unauthorized|not logged in|auth/.test(s)) return 'auth';
  return 'error';
}

/**
 * O Codex informa o reset em texto humano:
 *   "try again at Nov 24th, 2026 5:52 PM"
 * Sem isso, o hub assume 5h e volta a tentar cedo demais.
 */
export function parseResetDate(text: string): number | undefined {
  const cleaned = text.replace(/(\d+)(st|nd|rd|th)/gi, '$1');
  const patterns = [
    /try again (?:at|on)\s+([A-Z][a-z]{2,}\s+\d{1,2},?\s+\d{4}[^.)]*)/i,
    /resets?\s+(?:at|on)\s+([A-Z][a-z]{2,}\s+\d{1,2},?\s+\d{4}[^.)]*)/i,
  ];
  for (const re of patterns) {
    const m = cleaned.match(re);
    if (!m) continue;
    const ts = Date.parse(m[1].trim().replace(/\s+/g, ' '));
    if (Number.isFinite(ts)) return ts;
  }
  return undefined;
}

/**
 * Consumo real do Codex a partir dos rollouts em ~/.codex/sessions (arquivos .jsonl).
 * Cada evento `token_count` traz `last_token_usage` e o `plan_type`.
 * O plano gratuito não expõe porcentagem (primary/secondary nulos), então o hub
 * mostra tokens por janela em vez de inventar percentual.
 */
export async function probeUsage(agent: AgentProfile): Promise<{ plan?: string; tokens5h: number; tokens7d: number } | undefined> {
  const home = agent.profileDir ?? join(process.env.USERPROFILE ?? '', '.codex');
  const dir = join(home, 'sessions');
  if (!existsSync(dir)) return undefined;

  let entries: string[] = [];
  try {
    entries = (await readdir(dir, { recursive: true })).filter((f) => String(f).endsWith('.jsonl'));
  } catch {
    return undefined;
  }
  if (!entries.length) return undefined;

  const files = entries
    .map((f) => join(dir, String(f)))
    .map((p) => ({ p, m: statSync(p).mtimeMs }))
    .sort((a, b) => b.m - a.m)
    .slice(0, 6);

  const now = Date.now();
  let tokens5h = 0;
  let tokens7d = 0;
  let plan: string | undefined;

  for (const { p } of files) {
    let text = '';
    try {
      const size = statSync(p).size;
      const len = Math.min(size, 3_000_000);
      const buf = Buffer.alloc(len);
      const fd = openSync(p, 'r');
      readSync(fd, buf, 0, len, size - len);
      closeSync(fd);
      text = buf.toString('utf8');
    } catch {
      continue;
    }

    for (const line of text.split('\n')) {
      if (!line.includes('token_count') && !line.includes('rate_limit')) continue;
      let j: any;
      try { j = JSON.parse(line); } catch { continue; }

      const payload = j?.payload ?? {};
      const ts = Date.parse(j?.timestamp ?? '');
      if (!Number.isFinite(ts)) continue;
      const age = now - ts;

      if (payload.type === 'token_count') {
        if (payload.rate_limits?.plan_type) plan = payload.rate_limits.plan_type;
        const used = Number(payload.info?.last_token_usage?.total_tokens ?? 0);
        if (age <= 5 * 3_600_000) tokens5h += used;
        if (age <= 7 * 86_400_000) tokens7d += used;
      }
    }
  }

  if (!tokens5h && !tokens7d && !plan) return undefined;
  return { plan, tokens5h, tokens7d };
}

export const codexAdapter: RuntimeAdapter = {
  kind: 'codex',

  async probe(agent) {
    const bin = resolveBin(agent);
    const r = await execOnce(bin, ['--version'], { timeoutMs: 20_000, env: agent.profileDir ? { CODEX_HOME: agent.profileDir } : undefined });
    if (r.code === 0 && r.stdout) return { ok: true, version: r.stdout.split('\n')[0] };
    return { ok: false, detail: r.stderr || `exit ${r.code}` };
  },

  run(req: RunRequest, sink: Sink): RunHandle {
    const runId = randomUUID();
    const started = Date.now();
    const sandbox = req.access === 'full'
      ? 'danger-full-access'
      : (req.access === 'workspace' || req.permissionMode === 'accept-edits')
        ? 'workspace-write'
        : 'read-only';
    const args = ['exec', req.prompt, '--json', '--skip-git-repo-check', '--ephemeral', '-s', sandbox];
    if (req.access === 'full') args.push('--dangerously-bypass-approvals-and-sandbox');
    const model = req.model ?? req.agent.model;
    if (model) args.push('-m', model);
    if (req.effort) args.push('-c', `model_reasoning_effort=${JSON.stringify(req.effort === 'max' ? 'high' : req.effort)}`);
    for (const img of req.attachments ?? []) {
      if (/\.(png|jpe?g|webp|gif)$/i.test(img)) args.push('-i', img);
    }

    for (const m of req.mcp ?? []) {
      args.push('-c', `mcp_servers.${m.name}.command=${JSON.stringify(m.command)}`);
      args.push('-c', `mcp_servers.${m.name}.args=${JSON.stringify(m.args)}`);
    }

    const text: string[] = [];
    let usage: Usage | undefined;
    let sessionId: string | undefined;
    let failedTurn: string | undefined;
    let errorText = '';

    const handle = runProcess({
      bin: resolveBin(req.agent),
      args,
      cwd: req.cwd,
      env: req.agent.profileDir ? { CODEX_HOME: req.agent.profileDir } : undefined,
      timeoutMs: req.timeoutMs ?? 15 * 60_000,
      onLine: (line) => {
        let j: any;
        try { j = JSON.parse(line); } catch { return; }

        switch (j.type) {
          case 'thread.started':
            sessionId = j.thread_id;
            sink({ t: 'run.start', runId, agentId: req.agent.id, ts: Date.now(), sessionId });
            break;

          case 'item.completed': {
            const it = j.item ?? {};
            if (it.type === 'agent_message' && it.text) {
              text.push(it.text);
              sink({ t: 'text', runId, agentId: req.agent.id, ts: Date.now(), text: it.text });
            } else if (it.type === 'reasoning' && it.text) {
              sink({ t: 'thought', runId, agentId: req.agent.id, ts: Date.now(), text: String(it.text) });
            } else if (it.type === 'command_execution') {
              sink({ t: 'tool', runId, agentId: req.agent.id, ts: Date.now(), name: 'shell', input: it.command });
            }
            break;
          }

          case 'turn.completed': {
            const u = j.usage ?? {};
            usage = {
              input: u.input_tokens ?? 0,
              output: u.output_tokens ?? 0,
              cacheRead: u.cached_input_tokens ?? 0,
              cacheWrite: u.cache_write_input_tokens ?? 0,
            };
            break;
          }

          case 'turn.failed':
            failedTurn = JSON.stringify(j);
            errorText = j.error?.message ?? errorText;
            break;

          case 'error':
            errorText = j.message ?? errorText;
            break;

          default:
            break;
        }
      },
    });

    const done = handle.done.then((outcome) => {
      const body = text.join('\n').trim();
      let reason: EndReason;
      if (outcome.timedOut) reason = 'timeout';
      else if (outcome.killed) reason = 'canceled';
      else if (failedTurn) reason = classify(failedTurn);
      else if (outcome.code === 0) reason = 'ok';
      else reason = classify(outcome.stderr || `exit ${outcome.code}`);

      const resetAt = reason === 'limit' ? parseResetDate(errorText) : undefined;

      sink({
        t: 'run.end',
        runId,
        agentId: req.agent.id,
        ts: Date.now(),
        ok: reason === 'ok',
        reason,
        exitCode: outcome.code,
        text: body.slice(0, 2000) || errorText.slice(0, 2000),
        usage,
        sessionId,
        resetAt,
      });

      return { runId, ok: reason === 'ok', reason, exitCode: outcome.code, text: body, usage, sessionId, resetAt, ms: Date.now() - started };
    });

    return { runId, done, cancel: handle.cancel };
  },
};
