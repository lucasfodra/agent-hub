// Carrega hub.config.json e resolve caminhos (~ e relativos ao repo).

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import type { AgentProfile } from './types.ts';
import type { RouteRule, TaskKind } from './router.ts';
import type { ProjectConfig } from './workspace.ts';
import { DEFAULT_POLICY, type DelegationPolicy } from './limits.ts';
import type { EffortLevel } from './types.ts';

export const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..');

export function expand(p: string | undefined): string | undefined {
  if (!p) return undefined;
  let out = p;
  if (out.startsWith('~')) out = join(homedir(), out.slice(1));
  if (!isAbsolute(out)) out = join(REPO_ROOT, out);
  return out;
}

export interface PriorityStep {
  agent: string;
  model?: string;
  effort?: EffortLevel;
}

export interface RoutingPolicy {
  /** 'auto' = hub decide por habilidade; 'sequence' = segue a lista do usuário */
  mode: 'auto' | 'sequence';
  sequence: PriorityStep[];
}

export interface ProjectEntry {
  id: string;
  name: string;
  root: string;
  baseBranch?: string;
  /** revisão automática só deste projeto; ausente = segue o global */
  watch?: WatchConfig;
  /** quem pensa pelo projeto: agente + modelo + esforço (opcional) */
  orchestrator?: { agentId: string; model?: string; effort?: string };
  /** quem o maestro pode recrutar neste projeto; ausente = todos */
  team?: string[];
}

export interface BudgetConfig {
  /** teto de gasto por dia em USD; 0 ou ausente = sem teto */
  dailyUsd?: number;
}

export interface RemoteConfig {
  /** fora do loopback: só GET. O celular vê tudo, não muda nada. */
  readOnly?: boolean;
}

export interface WatchConfig {
  /** vigia o CI dos PRs abertos e comenta o diagnóstico quando falha */
  enabled?: boolean;
  /** intervalo mínimo entre varreduras, em segundos */
  intervalSec?: number;
  /** agente que faz o diagnóstico (vazio = primeiro disponível) */
  agentId?: string;
  /** teto de comentários automáticos por hora */
  maxPerHour?: number;
  /** além de diagnosticar, abre uma task de correção no worktree do PR */
  quarantine?: boolean;
}

export interface HubConfig {
  agents: AgentProfile[];
  rules: RouteRule[];
  project: ProjectConfig;
  projects: ProjectEntry[];
  delegation: DelegationPolicy;
  policy: RoutingPolicy;
  budget?: BudgetConfig;
  remote?: RemoteConfig;
  watch?: WatchConfig;
  /** USD por 1M tokens, por agente — só para estimar quando o provedor não reporta */
  pricing?: Record<string, { in?: number; out?: number }>;
}

/**
 * Config base + override local.
 * `hub.config.local.json` (gitignored) sobrescreve o base chave por chave —
 * é onde ficam e-mails, perfis e caminhos que não devem ir para o repositório.
 * Array (agents/projects) do local substitui o do base por inteiro.
 */
function readMergedConfig(file: string): Record<string, any> {
  const base = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const localFile = process.env.HUB_CONFIG_LOCAL ?? file.replace(/\.json$/i, '.local.json');
  if (!existsSync(localFile)) return base;

  const local = JSON.parse(readFileSync(localFile, 'utf8').replace(/^\uFEFF/, ''));
  const merged: Record<string, any> = { ...base };
  for (const [k, v] of Object.entries(local)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      merged[k] = { ...base[k], ...(v as object) }; // objeto: merge raso
    } else {
      merged[k] = v; // array ou escalar: local manda
    }
  }
  return merged;
}

export function loadConfig(path?: string): HubConfig {
  const file = path ?? process.env.HUB_CONFIG ?? join(REPO_ROOT, 'hub.config.json');
  if (!existsSync(file)) {
    throw new Error(`config nao encontrada: ${file}`);
  }
  const raw = readMergedConfig(file) as {
    agents?: AgentProfile[];
    routes?: RouteRule[];
    project?: { root?: string; worktreesDir?: string; baseBranch?: string };
    projects?: { id?: string; name?: string; root: string; baseBranch?: string; watch?: WatchConfig; orchestrator?: { agentId: string; model?: string; effort?: string }; team?: string[] }[];
    delegation?: Partial<DelegationPolicy>;
    policy?: Partial<RoutingPolicy>;
    budget?: BudgetConfig;
    remote?: RemoteConfig;
    watch?: WatchConfig;
    pricing?: Record<string, { in?: number; out?: number }>;
  };
  const agents = (raw.agents ?? []).map((a) => ({
    ...a,
    profileDir: expand(a.profileDir),
    bin: expand(a.bin),
  }));

  const rules = (raw.routes ?? [])
    .filter((r) => Array.isArray(r.match) && Array.isArray(r.prefer))
    .map((r) => ({
      match: r.match as TaskKind[],
      prefer: r.prefer,
      skills: r.skills,
      maxCost: r.maxCost,
      preferCost: r.preferCost,
      effort: r.effort,
    }));

  if (!rules.some((r) => r.match.includes('auto'))) {
    rules.push({ match: ['auto'], prefer: agents.map((a) => a.id) });
  }

  const project: ProjectConfig = {
    root: expand(raw.project?.root ?? '.')!,
    worktreesDir: expand(raw.project?.worktreesDir ?? 'state/worktrees')!,
    baseBranch: raw.project?.baseBranch,
  };

  const projects: ProjectEntry[] = (raw.projects ?? []).map((p, i) => ({
    id: p.id ?? `p${i + 1}`,
    name: p.name ?? (p.root.split(/[\\/]/).filter(Boolean).pop() ?? p.root),
    root: expand(p.root)!,
    baseBranch: p.baseBranch ?? project.baseBranch,
    watch: normalizeWatch(p.watch),
    orchestrator: p.orchestrator?.agentId ? {
      agentId: p.orchestrator.agentId,
      model: p.orchestrator.model,
      effort: p.orchestrator.effort,
    } : undefined,
    team: Array.isArray(p.team) && p.team.length ? p.team : undefined,
  }));

  if (!projects.length) {
    projects.push({
      id: 'default',
      name: project.root.split(/[\\/]/).filter(Boolean).pop() ?? 'projeto',
      root: project.root,
      baseBranch: project.baseBranch,
    });
  }

  const policy: RoutingPolicy = {
    mode: raw.policy?.mode === 'sequence' ? 'sequence' : 'auto',
    sequence: (raw.policy?.sequence ?? []).filter((s) => s?.agent),
  };

  return {
    agents, rules, project, projects,
    delegation: { ...DEFAULT_POLICY, ...(raw.delegation ?? {}) },
    policy,
    budget: { dailyUsd: Number(raw.budget?.dailyUsd) || 0 },
    remote: { readOnly: Boolean(raw.remote?.readOnly) },
    watch: {
      enabled: Boolean(raw.watch?.enabled),
      intervalSec: Math.min(3600, Math.max(30, Number(raw.watch?.intervalSec) || 120)),
      agentId: typeof raw.watch?.agentId === 'string' ? raw.watch.agentId : undefined,
      maxPerHour: Math.min(20, Math.max(1, Number(raw.watch?.maxPerHour) || 3)),
      quarantine: raw.watch?.quarantine === undefined ? true : Boolean(raw.watch.quarantine),
    },
    pricing: raw.pricing && typeof raw.pricing === 'object' ? raw.pricing : undefined,
  };
}

/** Só os campos presentes; `undefined` quando o projeto não tem watch próprio. */
function normalizeWatch(raw?: WatchConfig): WatchConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: WatchConfig = {};
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled;
  if (Number(raw.intervalSec) > 0) out.intervalSec = Math.min(3600, Math.max(30, Number(raw.intervalSec)));
  if (typeof raw.agentId === 'string' && raw.agentId) out.agentId = raw.agentId;
  if (Number(raw.maxPerHour) > 0) out.maxPerHour = Math.min(20, Math.max(1, Number(raw.maxPerHour)));
  if (typeof raw.quarantine === 'boolean') out.quarantine = raw.quarantine;
  return Object.keys(out).length ? out : undefined;
}

export function findAgent(cfg: HubConfig, id: string): AgentProfile {
  const a = cfg.agents.find((x) => x.id === id);
  if (!a) {
    throw new Error(`agente "${id}" nao existe. Disponiveis: ${cfg.agents.map((x) => x.id).join(', ')}`);
  }
  return a;
}

/** Lê variaveis do .env sem dependencia externa. */
export function loadEnvFile(path = join(REPO_ROOT, '.env')): Record<string, string> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && m[2] && !m[2].startsWith('#')) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}
