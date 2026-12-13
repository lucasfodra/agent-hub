// Guardrails de delegação.
//
// Sem isso, um agente mal instruído delega em loop e queima as quatro
// assinaturas em uma tarde. A política é pura e testável — nada de I/O aqui.

export interface DelegationPolicy {
  /** profundidade máxima da árvore (A → B → C) */
  maxDepth: number;
  /** delegações totais dentro de um mesmo pedido raiz */
  maxRunsPerRoot: number;
  /** delegações simultâneas/filhas diretas de um mesmo agente */
  maxFanoutPerRequest: number;
  /** tempo máximo de vida de uma árvore de delegações */
  maxWallMinutesPerRoot: number;
}

export const DEFAULT_POLICY: DelegationPolicy = {
  maxDepth: 3,
  maxRunsPerRoot: 12,
  maxFanoutPerRequest: 3,
  maxWallMinutesPerRoot: 60,
};

export interface DelegationCheck {
  policy: DelegationPolicy;
  depth: number;
  /** quantas runs já existem nesta árvore (incluindo a raiz) */
  runsInRoot: number;
  /** quantas delegações diretas o pai já fez */
  siblings: number;
  /** epoch ms de criação da raiz */
  rootStartedAt: number;
  /** já existe uma run com a mesma assinatura nesta árvore */
  duplicate?: boolean;
  /** o filho é o mesmo agente que o pai */
  selfDelegation?: boolean;
  now?: number;
}

export type DelegationVerdict =
  | { ok: true }
  | { ok: false; code: 'depth' | 'runs' | 'fanout' | 'wall' | 'cycle' | 'self'; error: string };

/**
 * Assinatura estável de uma delegação: normaliza o prompt e junta o destino.
 * Texto igual + destino igual dentro da mesma árvore = repetição (ciclo).
 */
export function delegationSignature(prompt: string, agentId?: string): string {
  const normalized = prompt
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .trim()
    .slice(0, 240);
  return `${agentId ?? 'auto'}|${normalized}`;
}

export function checkDelegation(c: DelegationCheck): DelegationVerdict {
  const now = c.now ?? Date.now();

  if (c.selfDelegation) {
    return {
      ok: false,
      code: 'self',
      error: 'um agente não pode delegar para si mesmo. Faça o trabalho diretamente ou escolha outro agente.',
    };
  }

  if (c.duplicate) {
    return {
      ok: false,
      code: 'cycle',
      error: 'este pedido já foi delegado nesta mesma árvore (repetição detectada). Reaproveite o resultado anterior em vez de delegar de novo.',
    };
  }

  if (c.depth > c.policy.maxDepth) {
    return {
      ok: false,
      code: 'depth',
      error: `profundidade máxima atingida (${c.policy.maxDepth}). Este agente não pode delegar mais — resolva ou devolva o resultado ao chamador.`,
    };
  }

  if (c.runsInRoot >= c.policy.maxRunsPerRoot) {
    return {
      ok: false,
      code: 'runs',
      error: `limite de ${c.policy.maxRunsPerRoot} runs por pedido atingido. Consolide o que já tem em vez de delegar mais.`,
    };
  }

  if (c.siblings >= c.policy.maxFanoutPerRequest) {
    return {
      ok: false,
      code: 'fanout',
      error: `este agente já delegou ${c.siblings} vezes (máx ${c.policy.maxFanoutPerRequest}). Faça você mesmo o restante ou agrupe em uma única delegação.`,
    };
  }

  const ageMin = (now - c.rootStartedAt) / 60_000;
  if (ageMin > c.policy.maxWallMinutesPerRoot) {
    return {
      ok: false,
      code: 'wall',
      error: `esta árvore de tarefas passou de ${c.policy.maxWallMinutesPerRoot} min. Encerre e comece um pedido novo.`,
    };
  }

  return { ok: true };
}
