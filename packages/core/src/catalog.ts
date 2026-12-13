// Catálogo de modelos — o "mapa do território" que o orquestrador consulta
// antes de delegar. Sem isso, um agente escolhe modelo no chute.
//
// Fontes:
//  · antigravity → `agy models` (autoritativo para a conta Google)
//  · deepseek    → GET /models  (id, contexto, modalidades, esforços)
//  · claude      → lista estática de aliases do CLI
//  · codex       → lista estática (o CLI não expõe catálogo)

import type { RuntimeKind } from './types.ts';

export type Skill =
  | 'code' | 'plan' | 'review' | 'ui'
  | 'reasoning' | 'fast' | 'cheap' | 'bulk'
  | 'vision' | 'long-context';

export interface ModelInfo {
  id: string;
  provider: RuntimeKind;
  family: string;
  label: string;
  /** níveis de esforço aceitos (vazio = não aplicável) */
  efforts: string[];
  /** o esforço faz parte do id (agy): trocar exige outro modelo */
  effortInSlug?: boolean;
  contextK?: number;
  vision?: boolean;
  costTier?: 'low' | 'mid' | 'high';
  skills: Skill[];
  /** agente que serve este modelo */
  via: string;
  /** de onde veio: CLI do agente, pool da conta, API do provedor ou lista declarada */
  source?: 'cli' | 'conta' | 'api' | 'declarado';
}

interface FamilyMeta {
  contextK: number;
  vision: boolean;
  costTier: 'low' | 'mid' | 'high';
  skills: Skill[];
}

/** Conhecimento curado por família. Heurística explícita, não magia. */
const FAMILIES: Record<string, FamilyMeta> = {
  'gemini-4-argon': { contextK: 1000, vision: true, costTier: 'high', skills: ['reasoning', 'plan', 'code', 'long-context', 'vision'] },
  'gemini-3.8-flash': { contextK: 1000, vision: true, costTier: 'low', skills: ['fast', 'bulk', 'code', 'long-context', 'vision'] },
  'claude-opus-5-5': { contextK: 200, vision: true, costTier: 'high', skills: ['reasoning', 'plan', 'review', 'code', 'vision'] },
  'claude-sonnet-5-5': { contextK: 200, vision: true, costTier: 'mid', skills: ['code', 'review', 'plan', 'vision'] },
  'claude-haiku': { contextK: 200, vision: true, costTier: 'low', skills: ['fast', 'bulk', 'cheap'] },
  // aliases aceitos pelo Claude Code (o id com versão não é aceito no --model)
  opus: { contextK: 200, vision: true, costTier: 'high', skills: ['reasoning', 'plan', 'review', 'code', 'vision'] },
  sonnet: { contextK: 200, vision: true, costTier: 'mid', skills: ['code', 'review', 'plan', 'vision'] },
  haiku: { contextK: 200, vision: true, costTier: 'low', skills: ['fast', 'bulk', 'cheap'] },
  'gpt-oss-120b': { contextK: 128, vision: false, costTier: 'low', skills: ['bulk', 'fast', 'cheap'] },
  'gpt-6-luna': { contextK: 400, vision: true, costTier: 'high', skills: ['code', 'reasoning', 'plan'] },
  'deepseek-flash': { contextK: 1024, vision: true, costTier: 'low', skills: ['bulk', 'fast', 'code', 'long-context', 'vision', 'cheap'] },
  'deepseek-v4-pro': { contextK: 1024, vision: false, costTier: 'mid', skills: ['reasoning', 'plan', 'code', 'long-context'] },
};

const EFFORT_SUFFIX = /-(low|medium|high|max)$/;

/** Rótulos bonitos para ids que o provedor não descreve. */
const LABELS: Record<string, string> = {
  opus: 'Claude Opus 5.5',
  sonnet: 'Claude Sonnet 5.5',
  haiku: 'Claude Haiku',
  'gpt-6-luna': 'GPT-6 Luna',
  'deepseek-flash': 'DeepSeek V4.1 Flash',
  'deepseek-v4-pro': 'DeepSeek V4 Pro',
};

export function familyOf(id: string): string {
  const base = id.replace(EFFORT_SUFFIX, '');
  const hit = Object.keys(FAMILIES)
    .sort((a, b) => b.length - a.length)
    .find((k) => base === k || base.startsWith(k));
  return hit ?? base;
}

function metaFor(id: string): FamilyMeta {
  const fam = familyOf(id);
  return FAMILIES[fam] ?? { contextK: 200, vision: false, costTier: 'mid', skills: ['code'] };
}

/** Enriquece um id cru com o conhecimento curado. */
export function describeModel(input: {
  id: string;
  provider: RuntimeKind;
  via: string;
  label?: string;
  efforts?: string[];
  contextK?: number;
  vision?: boolean;
  costTier?: 'low' | 'mid' | 'high';
}): ModelInfo {
  const meta = metaFor(input.id);
  const slugEffort = input.id.match(EFFORT_SUFFIX)?.[1];
  const flagEfforts = input.provider === 'claude' || input.provider === 'codex';
  return {
    id: input.id,
    provider: input.provider,
    family: familyOf(input.id),
    label: input.label ?? LABELS[input.id] ?? input.id,
    efforts: input.efforts ?? (slugEffort ? ['low', 'medium', 'high'] : flagEfforts ? ['low', 'medium', 'high', 'max'] : []),
    effortInSlug: Boolean(slugEffort),
    contextK: input.contextK ?? meta.contextK,
    vision: input.vision ?? meta.vision,
    costTier: input.costTier ?? meta.costTier,
    skills: meta.skills,
    via: input.via,
  };
}

/** `agy models` devolve "slug<TAB>Rótulo". */
export function parseAgyModels(stdout: string, via: string): ModelInfo[] {
  const out: ModelInfo[] = [];
  const seen = new Set<string>();
  for (const line of stdout.split(/\r?\n/)) {
    const parts = line.split('\t').map((s) => s.trim());
    if (parts.length < 2 || !parts[0]) continue;
    if (seen.has(parts[0])) continue;
    seen.add(parts[0]);
    out.push({ ...describeModel({ id: parts[0], provider: 'antigravity', via, label: parts[1] }), source: 'cli' as const });
  }
  return out;
}

/** GET /models da DeepSeek. */
export function parseDeepseekModels(json: any, via: string): ModelInfo[] {
  const data = Array.isArray(json?.data) ? json.data : [];
  return data.map((m: any) => describeModel({
    id: m.id,
    provider: 'deepseek',
    via,
    label: m.name ?? m.id,
    efforts: m.effort?.supported_levels ?? [],
    contextK: m.context_window ? Math.round(m.context_window / 1024) : undefined,
    vision: Array.isArray(m.input_modalities) && m.input_modalities.includes('image'),
  }));
}

/** Listas estáticas para runtimes que não expõem catálogo. */
export function staticModels(provider: RuntimeKind, via: string, ids: string[]): ModelInfo[] {
  return ids.map((id) => ({ ...describeModel({ id, provider, via }), source: 'declarado' as const }));
}

export const CLAUDE_MODELS = ['opus', 'sonnet', 'haiku'];
export const CODEX_MODELS = ['gpt-6-luna'];

/** Ordena do mais forte para o mais barato — é assim que a UI mostra. */
export function rankModels(models: ModelInfo[]): ModelInfo[] {
  const tier = { high: 0, mid: 1, low: 2 } as const;
  return [...models].sort((a, b) => {
    const t = (tier[a.costTier ?? 'mid'] ?? 1) - (tier[b.costTier ?? 'mid'] ?? 1);
    if (t) return t;
    return (b.contextK ?? 0) - (a.contextK ?? 0);
  });
}

/** Melhor modelo para um conjunto de habilidades, dentro dos disponíveis. */
export function bestFor(
  models: ModelInfo[],
  want: Skill[],
  opts: { maxCost?: 'low' | 'mid' | 'high'; prefer?: 'cheap' | 'best' } = {},
): ModelInfo | undefined {
  const tierRank = { low: 0, mid: 1, high: 2 } as const;
  const cap = tierRank[opts.maxCost ?? 'high'];
  const prefer = opts.prefer ?? 'cheap';

  return models
    .filter((m) => (tierRank[m.costTier ?? 'mid'] ?? 1) <= cap)
    .map((m) => ({ m, score: want.filter((s) => m.skills.includes(s)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const ca = tierRank[a.m.costTier ?? 'mid'];
      const cb = tierRank[b.m.costTier ?? 'mid'];
      // 'best' = mais forte primeiro; 'cheap' = mais barato primeiro
      return prefer === 'best' ? cb - ca : ca - cb;
    })[0]?.m;
}
