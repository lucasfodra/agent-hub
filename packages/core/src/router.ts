// Roteador: decide a ordem de tentativa para uma tarefa e aplica failover.
//
// A cota é uma matriz (conta × modelo); aqui a granularidade é a conta.
// Regra dura: uma conta atende uma run por vez (assinatura não paraleliza).

import type { AgentProfile } from './types.ts';
import type { QuotaStore } from './quota.ts';
import type { Skill } from './catalog.ts';

export type TaskKind = 'auto' | 'plan' | 'implement' | 'review' | 'ui' | 'bulk';

export interface RouteRule {
  match: TaskKind[];
  prefer: string[];
  /** habilidades exigidas — quando presente, o hub escolhe MODELO pelo catálogo */
  skills?: Skill[];
  maxCost?: 'low' | 'mid' | 'high';
  /** 'best' prioriza qualidade; 'cheap' prioriza economia */
  preferCost?: 'cheap' | 'best';
  effort?: 'low' | 'medium' | 'high' | 'max';
}

export interface RouteContext {
  agents: AgentProfile[];
  rules: RouteRule[];
  quota: QuotaStore;
}

/** Ordem de candidatos: regra da tarefa primeiro, depois o resto por folga. */
export function candidates(ctx: RouteContext, kind: TaskKind = 'auto'): AgentProfile[] {
  const byId = new Map(ctx.agents.map((a) => [a.id, a]));
  const order: string[] = [];

  const rule = ctx.rules.find((r) => r.match.includes(kind));
  if (rule) for (const id of rule.prefer) if (byId.has(id) && !order.includes(id)) order.push(id);

  // fallback declarado na config (regra 'auto'), se existir
  const auto = ctx.rules.find((r) => r.match.includes('auto'));
  if (auto) for (const id of auto.prefer) if (byId.has(id) && !order.includes(id)) order.push(id);

  // resto, priorizando quem nunca falhou e quem foi usado há mais tempo
  const rest = ctx.agents
    .filter((a) => !order.includes(a.id))
    .sort((a, b) => {
      const ra = ctx.quota.get(a.id);
      const rb = ctx.quota.get(b.id);
      const ageing = (ra?.lastUsedAt ?? 0) - (rb?.lastUsedAt ?? 0);
      return ageing;
    })
    .map((a) => a.id);

  return [...order, ...rest]
    .map((id) => byId.get(id))
    .filter((a): a is AgentProfile => Boolean(a))
    .filter((a) => ctx.quota.isAvailable(a.id, a.model))
    // conta com pouca folga vai para o fim da fila, mas não é descartada
    .sort((a, b) => Number(ctx.quota.isLow(a.id)) - Number(ctx.quota.isLow(b.id)));
}

/** Explica por que não há ninguém disponível (para a UI). */
export function unavailability(ctx: RouteContext, kind: TaskKind = 'auto'): { id: string; state: string; until?: number; reason?: string }[] {
  return ctx.agents.map((a) => {
    const r = ctx.quota.get(a.id);
    return { id: a.id, state: r?.state ?? 'ready', until: r?.until, reason: r?.reason };
  });
}

/** Brief curto injetado quando a tarefa troca de agente no meio. */
export function failoverBrief(input: { from: string; to: string; kind: TaskKind; originalPrompt: string }): string {
  return [
    'Você está assumindo uma tarefa que começou em outro agente.',
    `Agente anterior: ${input.from}. Motivo da troca: limite de uso.`,
    `Tipo da tarefa: ${input.kind}.`,
    'Não recomece do zero nem peça contexto: responda diretamente ao pedido abaixo,',
    'com a mesma qualidade e no mesmo formato que o pedido implica.',
    '',
    '--- pedido original ---',
    input.originalPrompt,
  ].join('\n');
}
