// Contrato único de runtime.
// Todo adapter traduz o dialeto do seu CLI para estes tipos — a UI e o orquestrador
// só conhecem NormEvent.

export type RuntimeKind = 'claude' | 'codex' | 'antigravity' | 'deepseek';

export type AgentId = string;
export type RunId = string;

export interface AgentProfile {
  id: AgentId;
  kind: RuntimeKind;
  label: string;
  /** CLAUDE_CONFIG_DIR | CODEX_HOME | USERPROFILE (agy) */
  profileDir?: string;
  /** caminho explícito do binário, se a descoberta automática falhar */
  bin?: string;
  model?: string;
  /** modelos oferecidos no seletor da UI */
  models?: string[];
  /** identidade da conta: email (ou rótulo) quando há mais de uma do mesmo tipo */
  email?: string;
  /** prefixo da credencial, para identificar a chave sem expor */
  keyPrefix?: string;
  tags?: string[];
  /** pode recrutar outros agentes (modo maestro) e distribuir um teto de custo */
  canRecruit?: boolean;
}

export interface McpServerSpec {
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
  /** nomes de tools a pré-aprovar (headless não pode pedir permissão) */
  allowTools?: string[];
}

export type AccessLevel = 'sandbox' | 'workspace' | 'full';
export type EffortLevel = 'low' | 'medium' | 'high' | 'max';

export type EndReason = 'ok' | 'limit' | 'auth' | 'error' | 'timeout' | 'canceled';

export interface Usage {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

/** Cota é por pool de modelo, não por conta. */
export interface QuotaSample {
  pool: string;
  window: '5h' | 'week' | string;
  remainingPct: number;
  resetsAt?: string;
}

interface Base {
  runId: RunId;
  agentId: AgentId;
  ts: number;
}

export type NormEvent =
  | (Base & { t: 'run.start'; model?: string; sessionId?: string })
  | (Base & { t: 'text'; text: string })
  | (Base & { t: 'thought'; text: string })
  | (Base & { t: 'tool'; name: string; input?: unknown; output?: string })
  | (Base & { t: 'tool.result'; name?: string; ok: boolean; output?: string })
  | (Base & { t: 'usage'; usage: Usage; costUsd?: number })
  | (Base & { t: 'warn'; kind: string; message: string })
  | (Base & {
      t: 'run.end';
      ok: boolean;
      reason: EndReason;
      exitCode: number;
      text?: string;
      usage?: Usage;
      costUsd?: number;
      sessionId?: string;
      /** quando reason === 'limit', epoch ms em que a cota volta */
      resetAt?: number;
    });

export interface RunRequest {
  agent: AgentProfile;
  prompt: string;
  cwd: string;
  model?: string;
  effort?: EffortLevel;
  /** system prompt adicional (regras do hub, CONTEXT.md, brief de handoff) */
  systemAppend?: string;
  /** id determinístico de sessão (Claude) */
  sessionId?: string;
  /** retomar sessão nativa */
  resumeSessionId?: string;
  /** agrupa runs no mesmo processo persistente (ex.: thread) */
  sessionKey?: string;
  permissionMode?: 'default' | 'accept-edits' | 'plan' | 'auto';
  /** quanto o agente pode mexer na máquina */
  access?: AccessLevel;
  /** servidores MCP injetados (o hub se injeta para permitir delegação) */
  mcp?: McpServerSpec[];
  /** diretórios extras liberados (anexos e pastas coladas no prompt) */
  addDirs?: string[];
  /** caminhos absolutos de arquivos anexados */
  attachments?: string[];
  timeoutMs?: number;
}

export interface RunResult {
  runId: RunId;
  ok: boolean;
  reason: EndReason;
  exitCode: number;
  text: string;
  usage?: Usage;
  costUsd?: number;
  sessionId?: string;
  resetAt?: number;
  ms: number;
}

export interface RunHandle {
  runId: RunId;
  done: Promise<RunResult>;
  cancel(): void;
}

export type Sink = (e: NormEvent) => void;

export interface ProbeResult {
  ok: boolean;
  version?: string;
  detail?: string;
}

export interface RuntimeAdapter {
  kind: RuntimeKind;
  probe(agent: AgentProfile): Promise<ProbeResult>;
  run(req: RunRequest, sink: Sink): RunHandle;
}

/** Acumula texto e uso a partir de um stream de NormEvent. */
export function collector() {
  const texts: string[] = [];
  let usage: Usage | undefined;
  let costUsd: number | undefined;
  let sessionId: string | undefined;

  return {
    push(e: NormEvent) {
      if (e.t === 'text') texts.push(e.text);
      if (e.t === 'usage') { usage = e.usage; if (e.costUsd != null) costUsd = e.costUsd; }
      if (e.t === 'run.start' && e.sessionId) sessionId = e.sessionId;
      if (e.t === 'run.end') {
        if (e.usage) usage = e.usage;
        if (e.costUsd != null) costUsd = e.costUsd;
        if (e.sessionId) sessionId = e.sessionId;
      }
    },
    get text() { return texts.join('').trim(); },
    get usage() { return usage; },
    get costUsd() { return costUsd; },
    get sessionId() { return sessionId; },
  };
}
