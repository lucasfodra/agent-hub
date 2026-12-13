// Adapter da API DeepSeek (o único que é API de verdade).
// Usado como coringa barato para volume e como último fallback quando todas
// as assinaturas estão em cooling.

import { randomUUID } from 'node:crypto';
import type { EndReason, RunHandle, RunRequest, RuntimeAdapter, Sink, Usage } from '../../core/src/types.ts';

const BASE = 'https://api.deepseek.com';

// Preços públicos aproximados (deepseek-chat, USD por token).
const PRICE_IN = 0.27 / 1_000_000;
const PRICE_OUT = 1.10 / 1_000_000;

function key(): string {
  const k = process.env.DEEPSEEK_API_KEY ?? '';
  if (!k) throw new Error('DEEPSEEK_API_KEY ausente (.env)');
  return k;
}

function classify(status: number, body: string): EndReason {
  if (status === 402 || status === 429) return 'limit';
  if (status === 401 || status === 403) return 'auth';
  if (/insufficient balance/i.test(body)) return 'limit';
  return 'error';
}

/** Saldo real da conta (USD). */
export async function probeBalance(): Promise<number | undefined> {
  const res = await fetch(`${BASE}/user/balance`, { headers: { authorization: `Bearer ${key()}` } });
  if (!res.ok) return undefined;
  const j: any = await res.json();
  const infos = Array.isArray(j.balance_infos) ? j.balance_infos : [];
  const usd = infos.find((b: any) => String(b.currency).toUpperCase() === 'USD') ?? infos[0];
  if (!usd) return undefined;
  const n = Number(usd.total_balance);
  return Number.isFinite(n) ? n : undefined;
}

export const deepseekAdapter: RuntimeAdapter = {
  kind: 'deepseek',

  async probe() {
    try {
      const r = await fetch(`${BASE}/user/balance`, { headers: { authorization: `Bearer ${key()}` } });
      if (!r.ok) return { ok: false, detail: `HTTP ${r.status}` };
      const j: any = await r.json();
      const info = j.balance_infos?.[0];
      return { ok: true, version: `saldo ${info?.total_balance ?? '?'} ${info?.currency ?? ''}`.trim() };
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
  },

  run(req: RunRequest, sink: Sink): RunHandle {
    const runId = randomUUID();
    const started = Date.now();
    const controller = new AbortController();
    const model = req.model ?? req.agent.model ?? 'deepseek-flash';
    const text: string[] = [];
    let usage: Usage | undefined;
    let status = 0;
    let errorBody = '';

    const done = (async () => {
      let reason: EndReason = 'ok';

      try {
        const res = await fetch(`${BASE}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${key()}` },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            stream: true,
            stream_options: { include_usage: true },
            messages: [
              ...(req.systemAppend ? [{ role: 'system', content: req.systemAppend }] : []),
              { role: 'user', content: req.prompt },
            ],
          }),
        });

        status = res.status;

        if (!res.ok || !res.body) {
          errorBody = await res.text().catch(() => '');
          reason = classify(res.status, errorBody);
          sink({ t: 'warn', runId, agentId: req.agent.id, ts: Date.now(), kind: `http_${res.status}`, message: errorBody.slice(0, 300) });
          throw new Error(errorBody || `HTTP ${res.status}`);
        }

        sink({ t: 'run.start', runId, agentId: req.agent.id, ts: Date.now(), model });

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        for (;;) {
          const { done: eof, value } = await reader.read();
          if (eof) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const raw of lines) {
            const line = raw.trim();
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') continue;

            let j: any;
            try { j = JSON.parse(payload); } catch { continue; }

            const delta = j.choices?.[0]?.delta?.content;
            if (delta) {
              text.push(delta);
              sink({ t: 'text', runId, agentId: req.agent.id, ts: Date.now(), text: delta });
            }
            if (j.usage) {
              usage = { input: j.usage.prompt_tokens ?? 0, output: j.usage.completion_tokens ?? 0 };
              sink({ t: 'usage', runId, agentId: req.agent.id, ts: Date.now(), usage });
            }
          }
        }
      } catch (e) {
        if (controller.signal.aborted) reason = 'canceled';
        else if (reason === 'ok') reason = classify(status, (e as Error).message);
        sink({ t: 'warn', runId, agentId: req.agent.id, ts: Date.now(), kind: 'exception', message: (e as Error).message });
      }

      const body = text.join('').trim();
      const costUsd = usage ? usage.input * PRICE_IN + usage.output * PRICE_OUT : 0;

      sink({
        t: 'run.end',
        runId,
        agentId: req.agent.id,
        ts: Date.now(),
        ok: reason === 'ok',
        reason,
        exitCode: reason === 'ok' ? 0 : 1,
        text: body.slice(0, 2000),
        usage,
        costUsd,
      });

      return { runId, ok: reason === 'ok', reason, exitCode: reason === 'ok' ? 0 : 1, text: body, usage, costUsd, ms: Date.now() - started };
    })();

    return { runId, done, cancel: () => controller.abort() };
  },
};
