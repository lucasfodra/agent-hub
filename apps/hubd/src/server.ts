// hubd — servidor local do HUB.
// HTTP + SSE (sem dependências): comandos por POST, eventos por GET /api/stream.
//
// Cada pedido roda num git worktree próprio. Isso permite dois agentes no mesmo
// projeto sem colisão — e o merge só acontece quando você manda.

import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, renameSync, statSync, unlinkSync, readdirSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { hostname } from 'node:os';
import { extname, join, normalize, resolve, sep, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, loadEnvFile, findAgent, REPO_ROOT } from '../../../packages/core/src/config.ts';
import { getAdapter } from '../../../packages/adapters/src/index.ts';
import { probeQuota as probeAgyQuota, killAllSessions } from '../../../packages/adapters/src/antigravity.ts';
import { probeQuota as probeClaudeQuota } from '../../../packages/adapters/src/claude.ts';
import { probeUsage as probeCodexUsage } from '../../../packages/adapters/src/codex.ts';
import { probeBalance as probeDeepseekBalance } from '../../../packages/adapters/src/deepseek.ts';
import { QuotaStore } from '../../../packages/core/src/quota.ts';
import { Workspace, type DiffStat, type TaskWorktree } from '../../../packages/core/src/workspace.ts';
import { candidates, unavailability, failoverBrief, type TaskKind } from '../../../packages/core/src/router.ts';
import { checkDelegation, delegationSignature } from '../../../packages/core/src/limits.ts';
import { bestFor, rankModels, type ModelInfo } from '../../../packages/core/src/catalog.ts';
import { listModelsFor } from '../../../packages/adapters/src/models.ts';
import { execOnce, killTree, runProcess } from '../../../packages/core/src/proc.ts';
import {
  cookieHeader, isLoopback, lanAddresses, loadOrCreateToken, orderedLan,
  parseCookies, sameToken, COOKIE,
} from '../../../packages/core/src/auth.ts';
import type { AgentProfile } from '../../../packages/core/src/types.ts';
import type { AccessLevel } from '../../../packages/core/src/types.ts';
import type { EffortLevel } from '../../../packages/core/src/types.ts';

Object.assign(process.env, loadEnvFile());

const PORT = Number(process.env.HUB_PORT ?? 4310);
// Bind é opt-in: por padrão só esta máquina. HUB_HOST=0.0.0.0 liga o acesso
// remoto, que obriga token (HUB_TOKEN ou state/token.txt).
const HOST = process.env.HUB_HOST?.trim() || '127.0.0.1';
const WEB = join(REPO_ROOT, 'apps', 'web');
const STATE = join(REPO_ROOT, 'state');
mkdirSync(STATE, { recursive: true });

// ---- uma instância por pasta: dois hubd no mesmo state/ corrompem os JSON
const LOCK_FILE = process.env.HUB_LOCK_FILE ?? join(STATE, 'hub.lock');

function acquireLock(): void {
  try {
    if (existsSync(LOCK_FILE)) {
      const raw = JSON.parse(readFileSync(LOCK_FILE, 'utf8'));
      const pid = Number(raw?.pid);
      if (pid && pid !== process.pid) {
        // pid vivo? (sinal 0 não mata, só testa)
        try {
          process.kill(pid, 0);
          console.error(`\n[hub] já existe um hubd rodando nesta pasta (pid ${pid}, porta ${raw.port}).`);
          console.error(`[hub] feche o outro processo ou apague ${LOCK_FILE} se ele morreu sem limpar.`);
          process.exit(1);
        } catch { /* pid morto: lock órfão */ }
      }
    }
    writeFileSync(LOCK_FILE, JSON.stringify({ pid: process.pid, port: Number(process.env.HUB_PORT ?? 4310), at: Date.now() }), 'utf8');
  } catch (e) {
    console.error('[hub] não consegui escrever o lock:', (e as Error).message);
  }
}

function releaseLock(): void {
  try {
    if (!existsSync(LOCK_FILE)) return;
    const raw = JSON.parse(readFileSync(LOCK_FILE, 'utf8'));
    if (Number(raw?.pid) === process.pid) unlinkSync(LOCK_FILE);
  } catch { /* lock já removido */ }
}

// HUB_LOCK=off permite subir uma segunda instância de propósito (testes que usam
// outra porta e sabem que estão compartilhando o state/)
if (process.env.HUB_LOCK !== 'off') acquireLock();

const REMOTE = !isLoopback(HOST);
const TOKEN = REMOTE ? loadOrCreateToken(join(STATE, 'token.txt')) : '';

const cfg = loadConfig();
const quota = new QuotaStore(join(STATE, 'quota.json'));

// Um workspace por projeto: worktrees e isolamento não se misturam entre projetos.
const workspaces = new Map<string, Workspace>();
for (const p of cfg.projects) {
  workspaces.set(p.id, new Workspace({
    root: p.root,
    worktreesDir: join(STATE, 'worktrees', p.id),
    baseBranch: p.baseBranch,
  }));
}
const repoModeById = new Map<string, boolean>();
for (const [id, w] of workspaces) repoModeById.set(id, await w.isRepo());

function projectById(id?: string) {
  return cfg.projects.find((p) => p.id === id) ?? cfg.projects[0];
}

/** Resolve um caminho relativo ao projeto, recusando qualquer escape. */
function safePath(rel: string, projectId?: string): string | null {
  const root = resolve(projectById(projectId).root);
  const target = resolve(root, rel || '.');
  if (target !== root && !target.startsWith(root + sep)) return null;
  return target;
}

// ------------------------------------------------------------------ diagnóstico
// Log de erro em arquivo com rotação + snapshot do estado para o painel.
// Regra: logError NUNCA pode lançar — erro no handler de erro é silêncio.

const ERRORS_FILE = join(STATE, 'errors.jsonl');
const ERRORS_ROT = join(STATE, 'errors.1.jsonl');
const ERRORS_MAX_BYTES = 512 * 1024;
const ERRORS_MAX_LINES = 500;

interface ErrEntry {
  ts: number;
  origem: 'server' | 'rota' | 'agente' | 'cliente';
  rota?: string;
  mensagem: string;
  stack?: string;
}

const errRecent: ErrEntry[] = [];
const errAgg = new Map<string, { n: number; first: number; last: number }>();
/** rate limit dos erros que vêm do navegador (por assinatura) */
const CLIENT_HITS = new Map<string, { n: number; resetAt: number }>();

/** Tira do texto o que não pode ir para o disco: token, chave e caminho do usuário. */
function redact(text: string): string {
  let s = String(text ?? '');
  s = s.replace(/([?&]t=)[^&\s"']+/g, '$1***');
  s = s.replace(/\b(sk-[A-Za-z0-9_-]{6,})/g, 'sk-***');
  s = s.replace(/\b(token|authorization|senha|password)\b\s*[:=]\s*\S+/gi, '$1=***');
  const home = process.env.USERPROFILE ?? process.env.HOME;
  if (home) s = s.replaceAll(home, '~');
  // replaceAll('') insere o padrão entre cada caractere: só redige se houver token
  if (TOKEN && TOKEN.length >= 8) s = s.replaceAll(TOKEN, '***');
  return s.slice(0, 2000);
}

function rotateErrorsIfNeeded(): void {
  try {
    const st = statSync(ERRORS_FILE);
    if (st.size <= ERRORS_MAX_BYTES) return;
    if (existsSync(ERRORS_ROT)) unlinkSync(ERRORS_ROT);
    renameSync(ERRORS_FILE, ERRORS_ROT);
    writeFileSync(ERRORS_FILE, '', 'utf8'); // o arquivo ativo nunca fica faltando
  } catch { /* arquivo ainda não existe */ }
}

function logError(e: { origem: ErrEntry['origem']; rota?: string; mensagem: unknown; stack?: string }): void {
  try {
    const entry: ErrEntry = {
      ts: Date.now(),
      origem: e.origem,
      rota: e.rota ? redact(e.rota) : undefined,
      mensagem: redact(String(e.mensagem ?? 'erro')),
      stack: e.stack ? redact(String(e.stack)).split('\n').slice(0, 4).join(' · ') : undefined,
    };

    errRecent.push(entry);
    if (errRecent.length > 200) errRecent.shift();

    const sig = `${entry.origem}|${entry.rota ?? ''}|${entry.mensagem.slice(0, 120)}`;
    const agg = errAgg.get(sig) ?? { n: 0, first: entry.ts, last: entry.ts };
    agg.n += 1;
    agg.last = entry.ts;
    errAgg.set(sig, agg);

    appendFileSync(ERRORS_FILE, `${JSON.stringify(entry)}\n`, 'utf8');
    rotateErrorsIfNeeded();
  } catch { /* nunca lança: o hub tem que continuar de pé */ }
}

// ------------------------------------------------------- versão do estado
// Cada arquivo de lista guarda { schemaVersion, items }. Arquivo antigo (array
// puro) é migrado com backup .v0.bak; versão mais nova que a do hub recusa o boot.
const SCHEMA = 1;

/** Guarda uma cópia do arquivo na versão antiga antes de migrar. */
function backupOnce(file: string): void {
  try {
    const bak = `${file}.v0.bak`;
    if (!existsSync(bak) && existsSync(file)) writeFileSync(bak, readFileSync(file));
  } catch { /* backup é conveniência */ }
}

function loadList<T>(file: string): T[] {
  try {
    if (!existsSync(file)) return [];
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (Array.isArray(raw)) {
      // migração v0 -> v1: backup e já regrava no formato novo
      backupOnce(file);
      writeJsonAtomic(file, { schemaVersion: SCHEMA, items: raw });
      return raw as T[];
    }
    if (typeof raw?.schemaVersion === 'number' && raw.schemaVersion > SCHEMA) {
      console.error(`\n[hub] ${file} foi gravado por uma versão mais nova (v${raw.schemaVersion} > v${SCHEMA}).`);
      console.error('[hub] atualize o hub ou restaure um backup antes de continuar.');
      process.exit(1);
    }
    return Array.isArray(raw?.items) ? (raw.items as T[]) : [];
  } catch {
    return [];
  }
}

function statePayload<T>(items: T[]): { schemaVersion: number; items: T[] } {
  return { schemaVersion: SCHEMA, items };
}

// --------------------------------------------------------------------- papéis
// Papel é arquivo versionado no projeto: roles/<nome>/ROLE.md.
// O texto entra no systemAppend da run; o nome viaja com a task.

interface Role { id: string; nome: string; descricao?: string; texto: string }

function listRoles(proj: ProjectEntry): Role[] {
  const base = join(proj.root, 'roles');
  if (!existsSync(base)) return [];
  const out: Role[] = [];
  for (const entry of readdirSync(base, { withFileTypes: true }).slice(0, 50)) {
    if (!entry.isDirectory()) continue;
    const file = join(base, entry.name, 'ROLE.md');
    if (!existsSync(file)) continue;
    try {
      if (statSync(file).size > 40_000) continue;
      const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
      // primeira linha "# Nome — descrição" (ou só "# Nome")
      const first = raw.split('\n').find((l) => l.startsWith('# ')) ?? '';
      const [nome, ...resto] = first.slice(2).split(/\s+[—-]\s+/);
      out.push({
        id: entry.name,
        nome: (nome || entry.name).trim(),
        descricao: resto.join(' — ').trim() || undefined,
        texto: raw.trim(),
      });
    } catch { /* papel ilegível: ignora */ }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** Texto do papel para injetar no prompt. Vazio quando o papel não existe. */
function roleBrief(proj: ProjectEntry, roleId: string): string {
  const role = listRoles(proj).find((r) => r.id === roleId);
  if (!role) return '';
  return `## Seu papel nesta tarefa: ${role.nome}\n\n${role.texto}`;
}

// ------------------------------------------------- capacidades em tempo real
// Limite de agente não é constante: cota muda, CLI fica offline, modelo muda de
// contexto. Por isso o cartão do maestro vem daqui, recalculado (com cache curto),
// e nunca de texto fixo no prompt.

interface Capabilidade {
  id: string;
  label: string;
  kind: string;
  canRecruit: boolean;
  modelos: string[];
  contextoK: number | null;
  cota: { pct: number; janela: string; resetAt?: number } | null;
  custo7d: { usd: number; estimado: number; runs: number; erroPct: number };
  estado: 'ok' | 'sem-cota' | 'sem-uso' | 'desconhecido';
  atualizadoEm: number;
}

const CAPS_TTL = 30_000;
const capsCache = new Map<string, { at: number; data: Capabilidade[] }>();

/** Contexto conhecido do modelo, quando o catálogo informa (senão null). */
function contextoDe(agent: AgentProfile): number | null {
  const tabela: Record<string, number> = {
    opus: 200, sonnet: 200, haiku: 200,
    'deepseek-flash': 128, 'deepseek-v4-pro': 128,
  };
  const nomes = [agent.model, ...(agent.models ?? [])].filter(Boolean) as string[];
  for (const n of nomes) {
    const key = Object.keys(tabela).find((k) => n.toLowerCase().includes(k));
    if (key) return tabela[key];
  }
  return null;
}

async function capabilities(proj: ProjectEntry, fresh = false): Promise<Capabilidade[]> {
  const cache = capsCache.get(proj.id);
  if (!fresh && cache && Date.now() - cache.at < CAPS_TTL) return cache.data;

  // sondagem de cota é cara: só quando pedida explicitamente
  if (fresh) await refreshQuotas().catch(() => []);

  const uso = usageSummary(Date.now() - 7 * 86_400_000).byAgent;
  const time = teamOf(proj);

  const data: Capabilidade[] = time.map((a) => {
    const q = quota.get(a.id);
    const pools = (q?.pools ?? []).filter((p) => typeof p.remainingPct === 'number');
    const pior = pools.sort((x, y) => (x.remainingPct ?? 100) - (y.remainingPct ?? 100))[0];
    const u = uso.find((x) => x.agent === a.id);
    const erroPct = u && u.runs > 0 ? Math.round((u.errors / u.runs) * 100) : 0;
    const pct = pior?.remainingPct ?? null;

    return {
      id: a.id,
      label: a.label,
      kind: a.kind,
      canRecruit: Boolean(a.canRecruit),
      modelos: a.models?.length ? a.models : [a.model].filter(Boolean) as string[],
      contextoK: contextoDe(a),
      cota: pct === null ? null : { pct, janela: pior?.window ?? 'janela', resetAt: pior?.resetAt },
      custo7d: {
        usd: Number(u?.costUsd ?? 0),
        estimado: Number(u?.estimatedUsd ?? 0),
        runs: u?.runs ?? 0,
        erroPct,
      },
      estado: pct !== null && pct <= 0 ? 'sem-cota' : u?.runs ? 'ok' : 'sem-uso',
      atualizadoEm: Date.now(),
    };
  });

  capsCache.set(proj.id, { at: Date.now(), data });
  return data;
}


/** Quem pode recrutar: o agente marcado como maestro OU o cabeça do projeto. */
function isMaestro(agentId: string | undefined, proj: ProjectEntry): boolean {
  if (!agentId) return false;
  if (cfg.agents.find((a) => a.id === agentId)?.canRecruit) return true;
  return proj.orchestrator?.agentId === agentId;
}

/** Agentes que o maestro deste projeto pode recrutar (undefined = todos). */
function teamOf(proj: ProjectEntry): AgentProfile[] {
  const ids = proj.team;
  const todos = cfg.agents.filter((a) => a.kind !== 'mock');
  if (!ids?.length) return todos;
  return todos.filter((a) => ids.includes(a.id));
}

/** Cartão do time: o maestro precisa saber com quem conta e o que cada um aguenta. */
async function teamBrief(proj: ProjectEntry): Promise<string> {
  const caps = await capabilities(proj);
  if (!caps.length) return '';

  const fortes: Record<string, string> = {
    claude: 'código longo, refactor e revisão crítica',
    codex: 'patch cirúrgico e rápida iteração',
    antigravity: 'alternativa multi-modelo, boa para variar o revisor',
    deepseek: 'volume e custo baixo (bom para varredura e rascunho)',
    mock: 'teste',
  };

  const linhas = caps.map((c) => {
    const cota = c.cota ? `${c.cota.pct}% (${c.cota.janela})` : 'n/d';
    const ctx = c.contextoK ? `${c.contextoK}k tokens` : 'n/d';
    const dinheiro = c.custo7d.estimado > 0
      ? `US$ ${c.custo7d.usd.toFixed(2)} + ${c.custo7d.estimado.toFixed(2)}†`
      : `US$ ${c.custo7d.usd.toFixed(2)}`;
    const saude = c.estado === 'sem-cota' ? 'esgotado' : `${c.custo7d.erroPct}% falha`;
    return `- **${c.id}** (${c.label}) · modelos: ${c.modelos.join(', ') || 'n/d'} · contexto: ${ctx} · cota: ${cota} · 7d: ${c.custo7d.runs} runs, ${dinheiro}, ${saude} · forte em: ${fortes[c.kind] ?? 'desconhecido'}`;
  });

  const fora = cfg.agents.filter((a) => !caps.some((c) => c.id === a.id)).map((a) => a.id);

  return [
    `## Seu time neste projeto (medido agora, ${new Date().toLocaleTimeString('pt-BR')})`,
    'Você **administra**: planeja, distribui, confere e aprova. Você não implementa.',
    ...linhas,
    fora.length ? `Fora do time (não recrute): ${fora.join(', ')}.` : '',
    'Regras: um recruta por frente; diga o **papel** (roles/) e o **teto** em USD;',
    'confira o resultado com hub_status/hub_diff antes de aprovar; use hub_approve ou hub_reject;',
    'se um recruta falhar, troque de agente ou de papel em vez de repetir igual;',
    'quando a decisão for do dono (gasto, merge, produto), pergunte com hub_ask — não insista sozinho.',
  ].filter(Boolean).join('\n');
}

// --------------------------------------------------------------------- threads

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant' | 'system';
  agentId?: string;
  text: string;
  ts: number;
  runId?: string;
  tools?: { name: string; input?: unknown; output?: string; ts?: number }[];
  usage?: { input: number; output: number };
  costUsd?: number;
  /** duração da run, para o replay de execuções sem ts por passo */
  ms?: number;
  reason?: string;
}

interface Thread {
  id: string;
  title: string;
  createdAt: number;
  projectId?: string;
  /** fixada no topo da lista */
  pinned?: boolean;
  /** fora da lista normal, num grupo recolhido */
  archived?: boolean;
  messages: ChatMsg[];
}

const THREADS_FILE = join(STATE, 'threads.json');
let threads: Thread[] = loadList<Thread>(THREADS_FILE);
// migração: conversas antigas passam a pertencer ao primeiro projeto
for (const t of threads) if (!t.projectId) t.projectId = cfg.projects[0].id;

// ------------------------------------------------------------ estado em disco
/**
 * Grava JSON sem risco de deixar o arquivo pela metade: escreve num temporário
 * e renomeia (rename é atômico no mesmo volume). Um crash no meio não corrompe
 * conversas nem tasks — no pior caso fica a versão anterior.
 */
function writeJsonAtomic(file: string, data: unknown): void {
  try {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    renameSync(tmp, file);
  } catch (e) {
    console.error('[state] falha ao gravar', file, (e as Error).message);
  }
}

/** Grava o `hub.config.json` inteiro de forma atômica (crash não corrompe o boot). */
function saveConfig(raw: unknown): void {
  const file = join(REPO_ROOT, 'hub.config.json');
  try {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
    renameSync(tmp, file);
  } catch (e) {
    console.error('[config] falha ao gravar', (e as Error).message);
  }
}

let saveTimer: NodeJS.Timeout | undefined;
function saveThreads(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeJsonAtomic(THREADS_FILE, statePayload(threads.slice(-30))), 300);
}

function ensureThread(id: string | undefined, prompt?: string, projectId?: string): Thread {
  let t = id ? threads.find((x) => x.id === id) : undefined;
  if (!t) {
    t = {
      id: randomUUID(),
      title: (prompt ?? 'Nova conversa').slice(0, 60),
      createdAt: Date.now(),
      projectId: projectId ?? cfg.projects[0].id,
      messages: [],
    };
    threads.push(t);
  }
  if (projectId) t.projectId = projectId;
  // conversa criada pelo "+" nasce como "Nova conversa": a primeira mensagem dá
  // o nome, senão a lista vira uma parede de "Nova conversa"
  if (prompt && /^(nova conversa)?$/i.test(t.title.trim())) {
    t.title = prompt.trim().replace(/\s+/g, ' ').slice(0, 60);
  }
  return t;
}

/** Conversa em markdown — para levar o histórico para fora do hub. */
function threadMarkdown(t: Thread): string {
  const agentLabel = (id?: string) => cfg.agents.find((a) => a.id === id)?.label ?? id ?? '?';
  const total = t.messages.reduce((sum, m) => sum + (m.costUsd ?? 0), 0);
  const out = [
    `# ${t.title}`,
    '',
    `- projeto: ${projectById(t.projectId).name}`,
    `- criada: ${new Date(t.createdAt).toLocaleString('pt-BR')}`,
    `- mensagens: ${t.messages.length}`,
  ];
  if (total > 0) out.push(`- custo registrado: US$ ${total.toFixed(4)}`);
  out.push('');

  for (const m of t.messages) {
    const when = new Date(m.ts).toLocaleString('pt-BR');
    if (m.role === 'system') {
      out.push(`> ${m.text}`, '');
      continue;
    }
    const who = m.role === 'user' ? 'você' : agentLabel(m.agentId);
    const cost = m.costUsd ? ` · US$ ${m.costUsd.toFixed(4)}` : '';
    out.push(`## ${who} · ${when}${cost}`, '', m.text.trim() || '_(sem texto)_', '');
    if (m.tools?.length) out.push(`> ferramentas: ${m.tools.map((x) => x.name).join(', ')}`, '');
    if (m.reason && m.reason !== 'ok') out.push(`> encerrou: ${m.reason}`, '');
  }
  return `${out.join('\n')}\n`;
}

// ------------------------------------------------------------------- tasks

export type TaskState = 'running' | 'done' | 'failed' | 'limit' | 'applied' | 'discarded';

interface TaskRec {
  id: string;
  projectId?: string;
  branch: string;
  dir: string;
  base: string;
  agentId: string;
  kind: TaskKind;
  prompt: string;
  state: TaskState;
  createdAt: number;
  /** a task terminou porque o processo caiu (reconciliação no boot) */
  interrompida?: boolean;
  /** papel aplicado (roles/<id>/ROLE.md) */
  role?: string;
  /** teto de custo combinado com o maestro */
  budgetMax?: number;
  /** conversa dona da task (para a saída ao vivo no card) */
  threadId?: string;
  /** o maestro (ou o recruta) pediu uma decisão do dono */
  precisaVoce?: boolean;
  /** pergunta que está travando a task */
  pergunta?: string;
  diff?: DiffStat;
  /** PR aberto a partir desta branch (sincronizado com o GitHub) */
  prUrl?: string;
  prNumber?: number;
  prState?: string;
  prCheckedAt?: number;
  /** o GitHub considera pronto para merge (CLEAN) */
  prReady?: boolean;
  /** task criada pelo watcher no worktree de um PR (correção do CI) */
  quarantine?: boolean;
  /** branch de origem do PR (para onde a correção é empurrada) */
  prHead?: string;
}

const TASKS_FILE = join(STATE, 'tasks.json');
let tasks: TaskRec[] = loadList<TaskRec>(TASKS_FILE);

// processo morreu no meio: nada pode ficar "running" para sempre.
// A task interrompida fica marcada e o worktree é preservado para inspeção.
let reconciliadas = 0;
for (const t of tasks) {
  if (t.state === 'running') { t.state = 'failed'; t.interrompida = true; reconciliadas += 1; }
  if (!t.projectId) t.projectId = cfg.projects[0].id;
}
if (reconciliadas) {
  console.log(`[hub] ${reconciliadas} task(s) marcadas como interrompidas (processo caiu)`);
  // não espera o debounce: grava já, para o estado refletir a reconciliação
  writeJsonAtomic(TASKS_FILE, statePayload(tasks.slice(-40)));
}

// worktrees de tasks mortas ficam "prunable": limpa o metadado órfão
for (const p of cfg.projects) {
  execOnce('git', ['worktree', 'prune'], { cwd: p.root, timeoutMs: 20_000 })
    .catch?.(() => { /* sem repo: ignora */ });
}

let taskTimer: NodeJS.Timeout | undefined;
function saveTasks(): void {
  if (taskTimer) clearTimeout(taskTimer);
  taskTimer = setTimeout(() => writeJsonAtomic(TASKS_FILE, statePayload(tasks.slice(-40))), 300);
}

// ---------------------------------------------------------------- usage ledger
// Toda run concluída vira uma linha em state/usage.jsonl. É o que permite
// responder "quanto gastei hoje, por agente e no total".

interface UsageSample {
  ts: number;
  agent: string;
  kind: string;
  ok: boolean;
  reason?: string;
  ms: number;
  input: number;
  output: number;
  costUsd: number;
  /** false = o provedor não informou custo (Codex, agy): não é "de graça" */
  costKnown?: boolean;
}

const USAGE_FILE = join(STATE, 'usage.jsonl');

function recordUsage(sample: UsageSample): void {
  try {
    appendFileSync(USAGE_FILE, `${JSON.stringify(sample)}\n`, 'utf8');
  } catch { /* não deixa o ledger derrubar a run */ }
}

function readUsage(): UsageSample[] {
  if (!existsSync(USAGE_FILE)) return [];
  return readFileSync(USAGE_FILE, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => { try { return JSON.parse(l) as UsageSample; } catch { return null; } })
    .filter((x): x is UsageSample => Boolean(x));
}

/** Preço por agente em USD por 1M tokens (config `pricing`). Usado só em estimativa. */
function estimateUsd(agentId: string, input: number, output: number): number {
  const p = cfg.pricing?.[agentId];
  if (!p || (!p.in && !p.out)) return 0;
  return (input / 1_000_000) * (p.in ?? 0) + (output / 1_000_000) * (p.out ?? 0);
}

function usageSummary(sinceMs: number) {
  const rows = readUsage().filter((r) => r.ts >= sinceMs);
  const byAgent = new Map<string, {
    agent: string; runs: number; input: number; output: number; costUsd: number; errors: number; unknownCost: number;
    estimatedUsd: number;
  }>();
  const total = { runs: 0, input: 0, output: 0, costUsd: 0, errors: 0, unknownCost: 0, estimatedUsd: 0 };

  for (const r of rows) {
    let a = byAgent.get(r.agent);
    if (!a) {
      a = { agent: r.agent, runs: 0, input: 0, output: 0, costUsd: 0, errors: 0, unknownCost: 0, estimatedUsd: 0 };
      byAgent.set(r.agent, a);
    }
    // costKnown ausente + custo zero = registro antigo sem a marca: trata como
    // "não reportado" para não pintar Codex/agy como se fossem de graça
    const unknown = r.costKnown === false || (r.costKnown === undefined && !r.costUsd) ? 1 : 0;
    // sem preço do provedor, o token vira estimativa marcada com †
    const est = unknown ? estimateUsd(r.agent, r.input, r.output) : 0;
    a.runs++; a.input += r.input; a.output += r.output; a.costUsd += r.costUsd;
    a.unknownCost += unknown;
    a.estimatedUsd += est;
    if (!r.ok) a.errors++;
    total.runs++; total.input += r.input; total.output += r.output; total.costUsd += r.costUsd;
    total.unknownCost += unknown;
    total.estimatedUsd += est;
    if (!r.ok) total.errors++;
  }

  return {
    total,
    byAgent: [...byAgent.values()].sort((x, y) => y.costUsd - x.costUsd),
    recent: rows.slice(-20).reverse(),
    eta: etaMap(),
  };
}

/** Mediana de duração por (agente, tipo) — base da estimativa de término. */
function etaMap(): Record<string, number> {
  const by = new Map<string, number[]>();
  for (const s of readUsage()) {
    if (!s.ok || !s.ms) continue;
    const k = `${s.agent}|${s.kind}`;
    const arr = by.get(k) ?? [];
    arr.push(s.ms);
    by.set(k, arr);
  }
  const out: Record<string, number> = {};
  for (const [k, arr] of by) {
    arr.sort((a, b) => a - b);
    out[k] = arr[Math.floor(arr.length / 2)];
  }
  return out;
}

// ---------------------------------------------------------------- catálogo
// Fonte de verdade do que existe: `agy models`, /models da DeepSeek e listas
// estáticas para Claude/Codex. Cache de 10 min para não spawnar processo à toa.

const modelCache = new Map<string, { at: number; models: ModelInfo[] }>();
const MODEL_TTL = 10 * 60_000;

async function catalog(refresh = false) {
  const out = [];
  for (const agent of cfg.agents) {
    let entry = modelCache.get(agent.id);
    if (refresh || !entry || Date.now() - entry.at > MODEL_TTL) {
      try {
        const models = await listModelsFor(agent);
        entry = { at: Date.now(), models };
      } catch {
        entry = { at: Date.now(), models: [] };
      }
      modelCache.set(agent.id, entry);
    }

    const q = quota.get(agent.id);
    const now = Date.now();
    out.push({
      agent: agent.id,
      kind: agent.kind,
      state: q?.state ?? 'ready',
      models: rankModels(entry.models).map((m) => ({
        ...m,
        available: q?.state !== 'cooling' && q?.state !== 'exhausted' && !((q?.blocked?.[m.id] ?? 0) > now),
      })),
    });
  }
  return out;
}

/**
 * Roteamento por habilidade: consulta o catálogo e devolve agente + modelo +
 * esforço. Sem `skills` na rota, o hub cai no comportamento antigo (ordem).
 */
async function planAuto(kind: TaskKind): Promise<{ agentId: string; model: string; label?: string; effort?: EffortLevel } | null> {
  // 1) política do usuário: a sequência manda (prioridade 1, 2, 3…)
  if (cfg.policy.mode === 'sequence' && cfg.policy.sequence.length) {
    for (const skipLow of [true, false]) {
      for (const step of cfg.policy.sequence) {
        const agent = cfg.agents.find((a) => a.id === step.agent);
        if (!agent) continue;
        const model = step.model ?? agent.model;
        if (!quota.isAvailable(agent.id, model)) continue;
        if (skipLow && quota.isLow(agent.id)) continue;
        return { agentId: agent.id, model: model ?? agent.model ?? '', label: modelLabelFor(model), effort: step.effort };
      }
    }
    return null;
  }

  // 2) automático: melhor modelo para as habilidades da tarefa
  const rule = cfg.rules.find((r) => r.match.includes(kind));
  if (!rule?.skills?.length) return null;

  const cat = await catalog();
  const pool = cat.flatMap((entry: any) =>
    (entry.models ?? [])
      .filter((m: any) => m.available !== false)
      .map((m: any) => ({ ...m, via: entry.agent })));

  const pick = bestFor(pool, rule.skills, { maxCost: rule.maxCost ?? 'high', prefer: rule.preferCost ?? 'cheap' });
  if (!pick) return null;
  return { agentId: pick.via, model: pick.id, label: pick.label, effort: rule.effort as EffortLevel | undefined };
}

/** Rótulo bonito de um modelo já conhecido no catálogo. */
function modelLabelFor(id?: string): string | undefined {
  if (!id) return undefined;
  for (const entry of modelCache.values()) {
    const hit = entry.models.find((m) => m.id === id);
    if (hit) return hit.label;
  }
  return undefined;
}

/**
 * Sonda a cota REAL de cada provedor que expõe algo:
 *  · antigravity → `agy -p /usage` (pools por modelo)
 *  · claude      → `claude -p /usage` (sessão 5h + semana)
 *  · deepseek    → GET /user/balance (USD)
 *  · codex       → não expõe; fica sem dados (o reset vem do erro de limite)
 */
async function refreshQuotas(): Promise<{ agent: string; ok: boolean; detail: string }[]> {
  const out: { agent: string; ok: boolean; detail: string }[] = [];

  for (const agent of cfg.agents) {
    try {
      if (agent.kind === 'antigravity') {
        const pools = await probeAgyQuota(agent);
        if (pools.length) quota.setPools(agent.id, pools);
        out.push({ agent: agent.id, ok: pools.length > 0, detail: `${pools.length} pools` });
      } else if (agent.kind === 'claude') {
        const pools = await probeClaudeQuota(agent);
        if (pools.length) quota.setPools(agent.id, pools);
        out.push({ agent: agent.id, ok: pools.length > 0, detail: `${pools.length} limites` });
      } else if (agent.kind === 'codex') {
        const u = await probeCodexUsage(agent);
        if (u) quota.setNative(agent.id, u);
        out.push({
          agent: agent.id,
          ok: Boolean(u),
          detail: u ? `plano ${u.plan ?? '?'} · ${Math.round((u.tokens5h ?? 0) / 1000)}k tok/5h` : 'sem histórico',
        });
      } else if (agent.kind === 'deepseek') {
        const usd = await probeDeepseekBalance();
        if (usd != null) quota.setBalance(agent.id, usd);
        out.push({ agent: agent.id, ok: usd != null, detail: usd != null ? `US$ ${usd.toFixed(2)}` : 'sem saldo' });
      } else {
        out.push({ agent: agent.id, ok: false, detail: 'provedor não expõe cota' });
      }
    } catch (e) {
      out.push({ agent: agent.id, ok: false, detail: (e as Error).message });
    }
  }

  broadcastAgents();
  return out;
}

// --------------------------------------------------------------------- SSE

const clients = new Set<ServerResponse>();

function broadcast(obj: unknown): void {
  const payload = `data: ${JSON.stringify(obj)}\n\n`;
  for (const c of clients) {
    try { c.write(payload); } catch { clients.delete(c); }
  }
}

function agentsSnapshot() {
  const samples = readUsage();
  const now = Date.now();

  const consumption = (agentId: string) => {
    const rows = samples.filter((r) => r.agent === agentId);
    const h5 = rows.filter((r) => r.ts > now - 5 * 3_600_000);
    const d7 = rows.filter((r) => r.ts > now - 7 * 86_400_000);
    const tokens = (a: UsageSample[]) => a.reduce((n, r) => n + r.input + r.output, 0);
    return { h5Runs: h5.length, h5Tokens: tokens(h5), d7Runs: d7.length, d7Tokens: tokens(d7) };
  };

  return cfg.agents.map((a) => {
    const q = quota.get(a.id);
    return {
      id: a.id, kind: a.kind, label: a.label, model: a.model, models: a.models ?? [],
      email: a.email, keyPrefix: a.keyPrefix,
      tags: a.tags ?? [],
      state: q?.state ?? 'ready', until: q?.until, reason: q?.reason,
      pools: q?.pools ?? [], blocked: q?.blocked ?? {}, lastRunMs: q?.lastRunMs,
      balanceUsd: q?.balanceUsd,
      plan: q?.native?.plan, tokens5h: q?.native?.tokens5h, tokens7d: q?.native?.tokens7d,
      consumption: consumption(a.id),
    };
  });
}

function tasksSnapshot(projectId?: string) {
  return tasks
    .filter((t) => (t.diff?.files ?? 0) > 0 || t.state === 'running' || t.state === 'limit' || t.state === 'failed')
    .filter((t) => !projectId || (t.projectId ?? cfg.projects[0].id) === projectId)
    .slice(-20)
    .reverse()
    .map((t) => ({
      ...t,
      dir: (repoModeById.get(t.projectId ?? cfg.projects[0].id) ?? false) ? '<worktree>' : t.dir,
    }));
}

function broadcastAgents(): void { broadcast({ type: 'agents', agents: agentsSnapshot() }); }
function broadcastTasks(): void { broadcast({ type: 'tasks', tasks: tasksSnapshot() }); }

// ---------------------------------------------------------------- requests
// Uma delegação vinda por MCP precisa de um id consultável: o agente chama
// hub_delegate, recebe o id e pode acompanhar (ou esperar) o resultado.

interface RequestRec {
  id: string;
  state: 'running' | 'done';
  agentId?: string;
  taskId?: string;
  text?: string;
  ok?: boolean;
  reason?: string;
  startedAt: number;
  endedAt?: number;
  /** linhagem da delegação */
  depth?: number;
  rootId?: string;
  parentId?: string;
  /** assinatura normalizada (prompt + destino) para detectar repetição */
  sig?: string;
  /** teto de custo da árvore (vem do maestro que recrutou) */
  budgetMax?: number;
  /** quanto já foi gasto por esta árvore */
  spent?: number;
  /** papel aplicado ao agente nesta run (roles/<id>/ROLE.md) */
  role?: string;
}

const requests = new Map<string, RequestRec>();
/** runId -> cancelar (para o botão de cancelar da UI) */
const activeRuns = new Map<string, () => void>();
const shellRuns = new Map<string, () => void>();

// Sessão interativa: um PowerShell vivo. Com node-pty instalado vira PTY de
// verdade (ANSI completo, prompt do shell, Ctrl+C como sinal); sem ele, cai no
// modo pipe — mesmo processo entre comandos, `cd` e variáveis persistem.
let shellSession: {
  id: string;
  child: ChildProcess;
  cwd: string;
  /** presente quando o shell roda em PTY (node-pty) */
  pty?: { write: (s: string) => void; kill: () => void; resize: (c: number, r: number) => void };
} | null = null;

/** node-pty é opcional: sem ele o hub funciona, só sem terminal de verdade. */
let ptyMod: any = false;
async function loadPty(): Promise<void> {
  try {
    const spec = process.env.HUB_PTY_MODULE ?? 'node-pty';
    // caminho relativo/absoluto: resolve contra a raiz do projeto (não contra o arquivo)
    const alvo = spec.startsWith('.') || /^[A-Za-z]:[\\/]/.test(spec) || spec.startsWith('/')
      ? pathToFileURL(resolve(REPO_ROOT, spec)).href
      : spec;
    ptyMod = await import(alvo);
    console.log('[shell] PTY ativo (node-pty): ANSI, prompt e Ctrl+C reais');
  } catch (e) {
    ptyMod = false;
    console.log('[shell] sem node-pty — sessão em modo pipe (ANSI limitado, Ctrl+C = reinício)');
    if (process.env.HUB_PTY_MODULE) console.log('[shell] motivo:', (e as Error).message);
  }
}

/** Marcador interno: o shell devolve o diretório atual depois de cada comando. */
const CWD_MARK = '__HUB_CWD__';

// resolve o PTY uma vez, no boot (se não houver node-pty, segue no modo pipe)
await loadPty();

function startShellSession(cwd: string) {
  const win = process.platform === 'win32';

  // ---- caminho PTY (preferido quando node-pty está instalado)
  if (ptyMod) {
    const id = randomUUID().slice(0, 8);
    const term = ptyMod.spawn(
      win ? 'powershell.exe' : '/bin/sh',
      win ? ['-NoLogo', '-NoProfile', '-NoExit', '-Command', '-'] : ['-i'],
      { name: 'xterm-256color', cols: 120, rows: 30, cwd, env: { ...process.env, TERM: 'xterm-256color' } },
    );

    shellSession = {
      id,
      cwd,
      child: { pid: term.pid } as unknown as ChildProcess,
      pty: {
        write: (s: string) => term.write(s),
        kill: () => { try { term.kill(); } catch { /* já morreu */ } },
        resize: (c: number, r: number) => { try { term.resize(c, r); } catch { /* ignore */ } },
      },
    };

    // PTY entrega pedaços, não linhas: manda cru (ANSI preservado) e o cliente renderiza
    term.onData((d: string) => broadcast({ type: 'shell.out', id, line: d, raw: true }));
    term.onExit(({ exitCode }: { exitCode: number }) => {
      broadcast({ type: 'shell.end', id, code: exitCode, ms: 0, session: true });
      if (shellSession?.id === id) shellSession = null;
    });

    broadcast({ type: 'shell.out', id, line: `sessão (PTY) iniciada em ${cwd}\n` });
    broadcast({ type: 'shell.prompt', id, cwd, pty: true });
    return { id, cwd, pty: true };
  }

  // ---- caminho pipe (sem dependência nenhuma)
  const child = spawn(
    win ? 'powershell.exe' : '/bin/sh',
    win ? ['-NoLogo', '-NoProfile', '-NoExit', '-Command', '-'] : ['-i'],
    {
      cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      // sem terminal de verdade ainda dá para pedir cor a quem respeita estas vars
      env: { ...process.env, TERM: 'xterm-256color', FORCE_COLOR: '1', CLICOLOR_FORCE: '1' },
    },
  );

  const id = randomUUID().slice(0, 8);
  const emit = (chunk: Buffer, err = false) => {
    for (const line of chunk.toString('utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      // linha de controle: vira evento de prompt, não aparece como saída
      if (line.startsWith(CWD_MARK)) {
        const dir = line.slice(CWD_MARK.length).trim();
        if (dir && shellSession?.id === id) shellSession.cwd = dir;
        broadcast({ type: 'shell.prompt', id, cwd: dir || cwd });
        continue;
      }
      broadcast({ type: 'shell.out', id, line, err });
    }
  };

  child.stdout?.on('data', (c) => emit(c as Buffer));
  child.stderr?.on('data', (c) => emit(c as Buffer, true));
  child.on('exit', (code) => {
    broadcast({ type: 'shell.end', id, code: code ?? -1, ms: 0, session: true });
    if (shellSession?.id === id) shellSession = null;
  });

  // pipe sem console faz o PowerShell responder em CP850: força UTF-8 primeiro
  if (win) child.stdin?.write('[Console]::OutputEncoding=[Text.Encoding]::UTF8\n');

  shellSession = { id, child, cwd };
  broadcast({ type: 'shell.out', id, line: `sessão iniciada em ${cwd}` });
  broadcast({ type: 'shell.prompt', id, cwd });
  return { id, cwd };
}

/** Pede ao shell que devolva o diretório atual (vira evento `shell.prompt`). */
function askShellPrompt(): void {
  if (!shellSession) return;
  const cmd = process.platform === 'win32'
    ? `[Console]::Out.WriteLine("${CWD_MARK}" + (Get-Location).Path)`
    : `printf '%s%s\\n' '${CWD_MARK}' "$PWD"`;
  // no PTY não há linha de controle: o shell já desenha o próprio prompt
  if (shellSession.pty) return;
  shellSession.child.stdin?.write(`${cmd}\n`);
}

// Padrões que apagam ou mexem no sistema: o shell pede confirmação antes.
const SHELL_RISKS: { re: RegExp; why: string }[] = [
  { re: /\brm\s+(-[a-z]*[rf][a-z]*\s+)+/i, why: 'apaga arquivos (rm -rf)' },
  { re: /\bdel\s+\/[sq]/i, why: 'apaga arquivos (del /s|/q)' },
  { re: /\b(rd|rmdir)\s+\/s/i, why: 'remove pasta recursivamente' },
  { re: /\bremove-item\b[^\n]*-recurse[^\n]*-force/i, why: 'Remove-Item -Recurse -Force' },
  { re: /\bformat\s+[a-z]:/i, why: 'formata disco' },
  { re: /\b(mkfs|diskpart|bcdedit)\b/i, why: 'mexe em disco/boot' },
  { re: /\bgit\s+reset\s+--hard\b/i, why: 'descarta mudanças do git' },
  { re: /\bgit\s+clean\s+-[a-z]*[fd]/i, why: 'apaga arquivos não versionados' },
  { re: /\b(shutdown|reboot|stop-computer|restart-computer)\b/i, why: 'desliga/reinicia a máquina' },
  { re: /\btaskkill\b[^\n]*\/f/i, why: 'mata processo à força' },
  { re: /\bgit\s+push\b[^\n]*--force/i, why: 'force-push' },
];

function updateRequest(id: string | undefined, patch: Partial<RequestRec>): void {
  if (!id) return;
  const r = requests.get(id);
  if (r) Object.assign(r, patch);
}

// mantém o mapa pequeno
setInterval(() => {
  const cutoff = Date.now() - 60 * 60_000;
  for (const [id, r] of requests) if (r.startedAt < cutoff) requests.delete(id);
}, 10 * 60_000).unref();

// ------------------------------------------------------------------- runs

// Preâmbulo que todo agente recebe: é o que faz o ecossistema ser *conhecido*
// por quem está rodando, não só por quem olha a tela.
/** Regras permanentes do HUB (arquivo editável, injetado em toda run). */
const PLAYBOOK = (() => {
  try {
    return readFileSync(join(REPO_ROOT, 'PLAYBOOK.md'), 'utf8').slice(0, 1400).trim();
  } catch {
    return '';
  }
})();

const HUB_PREAMBLE = [
  'Você opera dentro do HUB, um orquestrador local que conecta vários agentes.',
  `Contas conectadas: ${cfg.agents.map((a) => `${a.id}${a.email ? ` (${a.email})` : ''}${a.keyPrefix ? ` [${a.keyPrefix}]` : ''}`).join('; ')}.`,
  `Política de prioridade: ${cfg.policy.mode === 'sequence'
    ? cfg.policy.sequence.map((s, i) => `${i + 1}) ${s.agent}${s.model ? `/${s.model}` : ''}${s.effort ? `@${s.effort}` : ''}`).join(' → ')
    : 'automática (o hub escolhe por habilidade e custo)'}.`,
  'Ferramentas MCP disponíveis: hub_list_agents, hub_list_models, hub_delegate, hub_status, hub_quota,',
  'hub_project_context, hub_github (issues e PRs do projeto, via `gh` já autenticado).',
  'Antes de delegar, consulte hub_list_models e escolha modelo e esforço compatíveis com a tarefa',
  '(barato/rápido para volume, forte para arquitetura e revisão). Delegue com prompt autocontido,',
  'porque o outro agente não vê nossa conversa.',
  PLAYBOOK ? `Regras do HUB (siga sempre):\n${PLAYBOOK}` : '',
].filter(Boolean).join(' ');

/**
 * Modelos sem ferramentas (DeepSeek) não conseguem abrir arquivo por caminho.
 * Para eles, o conteúdo texto dos anexos entra no próprio prompt (com teto).
 */
function inlineAttachments(paths: string[]): string {
  const parts: string[] = [];
  let budget = 24_000;
  for (const p of paths) {
    try {
      const buf = readFileSync(p);
      if (buf.length > budget) continue;
      const text = buf.toString('utf8');
      if (/[\u0000-\u0008]/.test(text.slice(0, 400))) continue; // binário
      budget -= buf.length;
      parts.push(`### ${p}\n${text}`);
    } catch { /* ignora */ }
  }
  return parts.length ? `\n\nConteúdo dos anexos:\n\n${parts.join('\n\n')}` : '';
}

async function executeRun(input: { agentId?: string; kind?: TaskKind; prompt: string; threadId?: string; projectId?: string; model?: string; effort?: EffortLevel; requestId?: string; depth?: number; access?: AccessLevel; attachments?: string[]; echo?: boolean; role?: string; budgetMax?: number; parentTaskId?: string; retryTaskId?: string }): Promise<void> {
  const kind = input.kind ?? 'auto';
  // só tarefa de código ganha worktree — conversa roda na raiz e pode reaproveitar
  // um processo persistente (sessão = thread), que é o que corta o startup
  const codeTask = kind === 'implement' || kind === 'ui';
  const thread = ensureThread(input.threadId, input.prompt, input.projectId);
  const project = projectById(input.projectId ?? thread.projectId);
  thread.projectId = project.id;

  // maestro do projeto: quando ninguém escolheu agente, quem pensa é o cabeça
  if (!input.agentId && project.orchestrator?.agentId) {
    input.agentId = project.orchestrator.agentId;
    input.model ??= project.orchestrator.model;
    if (project.orchestrator.effort) input.effort ??= project.orchestrator.effort as EffortLevel;
  }
  const w = workspaces.get(project.id)!;
  const repoMode = repoModeById.get(project.id) ?? false;
  saveThreads();

  // regenerate reusa a mensagem do usuário que já está na conversa; sem isso
  // cada regeneração deixava um "você" duplicado no histórico
  const last = thread.messages.at(-1);
  const reuseUser = input.echo === false && last?.role === 'user' && last.text.trim() === input.prompt.trim();
  if (!reuseUser) {
    const userMsg: ChatMsg = { id: randomUUID(), role: 'user', text: input.prompt, ts: Date.now() };
    thread.messages.push(userMsg);
    broadcast({ type: 'message', threadId: thread.id, message: userMsg, thread: { id: thread.id, title: thread.title } });
  }

  // ---- anexos e pastas coladas no prompt ----
  const atts = (input.attachments ?? []).filter((p) => typeof p === 'string' && p);
  const pastedPaths = [...input.prompt.matchAll(/[A-Za-z]:\\[^\s"'<>|?*]+/g)]
    .map((m) => m[0])
    .filter((p) => { try { return existsSync(p); } catch { return false; } });

  const addDirs = [...new Set([
    ...atts.map((p) => dirname(p)),
    ...pastedPaths.map((p) => dirname(p)),
  ])];

  let runPrompt = input.prompt;
  if (atts.length) {
    runPrompt += `\n\nArquivos anexados:\n${atts.map((p) => `- ${p}`).join('\n')}`;
  }
  if (pastedPaths.length) {
    runPrompt += `\n\nCaminhos citados que existem nesta máquina:\n${pastedPaths.map((p) => `- ${p}`).join('\n')}`;
  }

  // ---- worktree único para o pedido inteiro (sobrevive ao failover) ----
  const taskId = randomUUID().slice(0, 8);
  let wt: TaskWorktree | null = null;
  let task: TaskRec | null = null;

  if (repoMode && codeTask) {
    try {
      wt = await w.createTask(taskId);
      task = {
        id: taskId, projectId: project.id, branch: wt.branch, dir: wt.dir, base: wt.base,
        agentId: input.agentId && input.agentId !== 'auto' ? input.agentId : 'auto',
        kind, prompt: input.prompt, state: 'running', createdAt: Date.now(),
        role: input.role, budgetMax: input.budgetMax, threadId: thread.id,
      };
      tasks.push(task);
      saveTasks();
      broadcast({ type: 'task.created', task: tasksSnapshot()[0] });
      updateRequest(input.requestId, { taskId: task.id });
    } catch (e) {
      broadcast({ type: 'warn', kind: 'worktree', message: `worktree falhou: ${(e as Error).message}` });
    }
  }

  const cwd = wt?.dir ?? project.root;

  const ctx = { agents: cfg.agents, rules: cfg.rules, quota };
  const explicit = Boolean(input.agentId && input.agentId !== 'auto');

  let planned = explicit ? null : await planAuto(kind);
  if (planned && !quota.isAvailable(planned.agentId, planned.model)) planned = null;

  const chosen = explicit
    ? [findAgent(cfg, input.agentId!)]
    : planned
      ? [findAgent(cfg, planned.agentId)]
      : candidates(ctx, kind);

  const queue = chosen.slice(0, 3);

  const finishTask = async (state: TaskState): Promise<void> => {
    if (!task || !wt) return;
    task.state = state;
    try { task.diff = await w.diffStat(wt.dir, wt.base); } catch { /* ignora */ }
    saveTasks();
    broadcast({ type: 'task.updated', task: tasksSnapshot().find((t) => t.id === task!.id) });
  };

  if (!queue.length) {
    broadcast({ type: 'no-agents', threadId: thread.id, agents: unavailability(ctx, kind), recoveryAt: quota.nextRecovery() });
    updateRequest(input.requestId, { state: 'done', ok: false, reason: 'no-agents', endedAt: Date.now() });
    await finishTask('failed');
    return;
  }

  for (let attempt = 0; attempt < queue.length; attempt++) {
    const agent = queue[attempt];
    if (task) task.agentId = agent.id;
    updateRequest(input.requestId, { agentId: agent.id });

    quota.setBusy(agent.id);
    broadcastAgents();

    const assistant: ChatMsg = { id: randomUUID(), role: 'assistant', agentId: agent.id, text: '', ts: Date.now(), tools: [] };
    thread.messages.push(assistant);
    broadcast({ type: 'message', threadId: thread.id, message: assistant });

    let runId = '';
    const adapter = getAdapter(agent.kind);
    const runModel = attempt === 0 ? (input.model ?? planned?.model) : undefined;
    const runEffort = attempt === 0 ? (input.effort ?? planned?.effort) : undefined;

    const handle = adapter.run({
      agent,
      prompt: agent.kind === 'deepseek' ? runPrompt + inlineAttachments(atts) : runPrompt,
      cwd,
      addDirs,
      attachments: atts,
      model: runModel,
      effort: runEffort,
      // sessão do agente: numa retomada reusa a chave da task original, para o
      // CLI continuar a conversa em vez de começar do zero
      sessionKey: codeTask ? (input.retryTaskId ? `${thread.id}:${input.retryTaskId}` : `${thread.id}:${taskId}`) : thread.id,
      access: input.access,
      permissionMode: codeTask ? 'accept-edits' : 'default',
      mcp: process.env.HUB_MCP === 'off' ? undefined : [{
        name: 'hub',
        command: process.execPath,
        args: [join(REPO_ROOT, 'apps', 'mcp-hub', 'src', 'server.ts')],
        env: {
          HUB_URL: `http://${HOST}:${PORT}`,
          HUB_AGENT: agent.id,
          HUB_PROJECT: project.id,
          HUB_REQUEST_ID: input.requestId ?? '',
          HUB_DEPTH: String(input.depth ?? 0),
        },
        // maestro administra: nada de fs/shell/git — só inspecionar, delegar,
        // conferir e aprovar. Sem isso ele gasta a própria cota implementando.
        allowTools: agent.canRecruit
          ? ['hub_list_agents', 'hub_list_models', 'hub_project_context', 'hub_team', 'hub_list_roles',
             'hub_status', 'hub_quota', 'hub_diff', 'hub_github', 'hub_delegate', 'hub_recruit',
             'hub_ask', 'hub_approve', 'hub_reject', 'hub_say']
          : ['hub_list_agents', 'hub_delegate', 'hub_status', 'hub_quota', 'hub_github', 'hub_list_models', 'hub_project_context', 'hub_list_roles', 'hub_recruit', 'hub_team', 'hub_diff', 'hub_ask', 'hub_say'],
      }],
      systemAppend: [
        HUB_PREAMBLE,
        // papel do agente: lido de roles/<nome>/ROLE.md no projeto
        input.role ? roleBrief(projectById(project.id), input.role) : '',
        // maestro recebe o cartão do time, medido agora (cota muda, modelo muda)
        agent.canRecruit ? await teamBrief(project) : '',
        attempt > 0 ? failoverBrief({ from: queue[attempt - 1].id, to: agent.id, kind, originalPrompt: input.prompt }) : '',
      ].filter(Boolean).join('\n\n'),
    }, (e) => {
      if (e.t === 'text') {
        assistant.text += e.text;
        broadcast({ type: 'delta', threadId: thread.id, runId, messageId: assistant.id, text: e.text });
      } else if (e.t === 'tool') {
        assistant.tools?.push({ name: e.name, input: e.input, output: e.output, ts: Date.now() });
        broadcast({ type: 'tool', threadId: thread.id, runId, messageId: assistant.id, name: e.name, input: e.input, output: e.output });
      } else if (e.t === 'warn') {
        broadcast({ type: 'warn', threadId: thread.id, runId, message: e.message, kind: e.kind });
      }
    });

    runId = handle.runId;
    broadcast({ type: 'run.start', threadId: thread.id, runId, agentId: agent.id, messageId: assistant.id, model: runModel ?? agent.model ?? agent.kind, modelLabel: attempt === 0 ? (planned?.label ?? modelLabelFor(runModel)) : undefined, attempt });
    assistant.runId = runId;

    activeRuns.set(runId, handle.cancel);

    const result = await handle.done;
    activeRuns.delete(runId);

    recordUsage({
      ts: Date.now(),
      agent: agent.id,
      kind,
      ok: result.ok,
      reason: result.reason,
      ms: result.ms,
      input: result.usage?.input ?? 0,
      output: result.usage?.output ?? 0,
      costUsd: result.costUsd ?? 0,
      // Codex e agy não reportam USD: sem isso o painel mostrava US$ 0,0000
      // como se fosse de graça
      costKnown: result.costUsd != null,
    });

    assistant.usage = result.usage ? { input: result.usage.input, output: result.usage.output } : undefined;
    assistant.costUsd = result.costUsd;
    // o custo alimenta o teto da árvore de recrutamento
    const rq = requests.get(input.requestId ?? '');
    if (rq) rq.spent = (rq.spent ?? 0) + (result.costUsd ?? 0);
    const rootRq = rq?.rootId ? requests.get(rq.rootId) : undefined;
    if (rootRq && rootRq.id !== rq?.id) rootRq.spent = (rootRq.spent ?? 0) + (result.costUsd ?? 0);
    assistant.reason = result.reason;
    assistant.ms = result.ms;
    assistant.text = result.text || assistant.text;
    saveThreads();

    if (result.reason === 'limit') {
      quota.setLimit(agent.id, result.resetAt, 'limite de uso', runModel ?? agent.model);
      broadcast({
        type: 'run.end', threadId: thread.id, runId, agentId: agent.id, messageId: assistant.id, ok: false,
        reason: 'limit', resetAt: result.resetAt, usage: assistant.usage, costUsd: result.costUsd, ms: result.ms,
      });
      broadcastAgents();

      const next = queue[attempt + 1];
      if (next) {
        broadcast({ type: 'failover', threadId: thread.id, from: agent.id, to: next.id, reason: 'limit', resetAt: result.resetAt });
        continue;
      }
      broadcast({ type: 'no-agents', threadId: thread.id, agents: unavailability(ctx, kind), recoveryAt: quota.nextRecovery() });
      updateRequest(input.requestId, { state: 'done', ok: false, reason: 'limit', text: assistant.text, endedAt: Date.now() });
      await finishTask('limit');
      return;
    }

    quota.setReady(agent.id, result.ms);
    broadcast({
      type: 'run.end', threadId: thread.id, runId, agentId: agent.id, messageId: assistant.id, ok: result.ok,
      reason: result.reason, usage: assistant.usage, costUsd: result.costUsd, ms: result.ms,
    });
    broadcastAgents();
    updateRequest(input.requestId, {
      state: 'done', ok: result.ok, reason: result.reason, text: assistant.text, endedAt: Date.now(),
    });
    await finishTask(result.ok ? 'done' : 'failed');
    return;
  }
}

// -------------------------------------------------------------------- tasks

/**
 * Pré-voo do landing: antes de aplicar, diz o que vai doer.
 * - conflito real com a branch alvo (`git merge-tree --write-tree`)
 * - se o projeto tem mudança não commitada (o merge recusaria)
 * - quantos commits a task está à frente
 */
async function landingPreview(task: TaskRec): Promise<{
  ok: boolean; conflitos: string[]; naoCommitado: boolean; commits: number; base: string; branch: string; detalhe?: string;
}> {
  const proj = projectById(task.projectId);
  const base = task.base || proj.baseBranch || 'main';
  const saida = { ok: true, conflitos: [] as string[], naoCommitado: false, commits: 0, base, branch: task.branch };

  try {
    // mudanças não commitadas no checkout principal
    const st = await execOnce('git', ['status', '--porcelain'], { cwd: proj.root, timeoutMs: 20_000 });
    saida.naoCommitado = st.code === 0 && (st.stdout ?? '').trim().length > 0;

    // commits à frente da base
    const cnt = await execOnce('git', ['rev-list', '--count', `${base}..${task.branch}`], { cwd: proj.root, timeoutMs: 20_000 });
    saida.commits = Number((cnt.stdout ?? '0').trim()) || 0;

    // conflito: merge-tree sem tocar no worktree
    const mt = await execOnce('git', ['merge-tree', '--write-tree', '--name-only', base, task.branch], { cwd: proj.root, timeoutMs: 40_000 });
    if (mt.code !== 0) {
      // saída: primeira linha é o tree, depois os arquivos em conflito
      const linhas = (mt.stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
      saida.conflitos = linhas.slice(1).slice(0, 50);
      saida.ok = saida.conflitos.length === 0;
    }
  } catch (e) {
    saida.ok = false;
    saida.detalhe = (e as Error).message;
  }
  return saida;
}

async function applyTask(id: string): Promise<{ ok: boolean; message: string }> {
  const task = tasks.find((t) => t.id === id);
  if (!task) return { ok: false, message: 'task inexistente' };
  if (task.state === 'applied') return { ok: false, message: 'já aplicada' };

  const w = workspaces.get(projectById(task.projectId).id)!;

  // quarentena de PR: aprovar = empurrar a correção para a branch do PR
  if (task.quarantine && task.prHead) {
    const committed = await w.commitTask(task.dir, `hub: correção do CI no PR #${task.prNumber} (${task.id})`);
    if (!committed) return { ok: false, message: 'nada para enviar (sem mudanças)' };

    const proj = projectById(task.projectId);
    const push = await execOnce('git', ['push', 'origin', `${task.branch}:${task.prHead}`], {
      cwd: proj.root, timeoutMs: 90_000,
    });
    if (push.code !== 0) {
      return { ok: false, message: `push falhou: ${(push.stderr || push.stdout).slice(0, 300)}` };
    }

    task.state = 'applied';
    saveTasks();
    broadcastTasks();
    await w.removeWorktree(task.dir);
    return { ok: true, message: `correção enviada para ${task.prHead}${task.prUrl ? ` — ${task.prUrl}` : ''}` };
  }

  const committed = await w.commitTask(task.dir, `hub: ${task.prompt.slice(0, 60)}`);
  const merged = await w.applyTask(task.branch, `hub: ${task.id} — ${task.prompt.slice(0, 50)}`);
  if (!merged.ok) return merged;

  task.state = 'applied';
  saveTasks();
  broadcastTasks();
  await w.removeWorktree(task.dir);
  return { ok: true, message: committed ? 'merge concluído' : 'nada a aplicar (sem mudanças)' };
}

async function rejectTask(id: string): Promise<{ ok: boolean; message: string }> {
  const task = tasks.find((t) => t.id === id);
  if (!task) return { ok: false, message: 'task inexistente' };
  const w = workspaces.get(projectById(task.projectId).id)!;
  await w.discardTask(task.dir, task.branch);
  task.state = 'discarded';
  saveTasks();
  broadcastTasks();
  return { ok: true, message: 'worktree e branch removidos' };
}

// ------------------------------------------------------------------ server

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 1_000_000) throw new Error('body grande demais');
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function json(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

// ------------------------------------------------------------ acesso remoto
// Três defesas, cada uma cobrindo um buraco diferente:
//  · Host na allowlist  -> impede DNS rebinding (site na internet apontando p/ 127.0.0.1)
//  · Origin == Host     -> impede CSRF de outra página
//  · token fora do loopback -> impede vizinho de rede
const ALLOWED_HOSTS = new Set<string>([
  '127.0.0.1', 'localhost', '::1',
  HOST.toLowerCase(),
  hostname().toLowerCase(),
  `${hostname().toLowerCase()}.local`,
  ...lanAddresses(),
  ...(process.env.HUB_HOSTS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
]);

function hostOf(hostHeader?: string): string {
  return (hostHeader ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
}

function clientIp(req: IncomingMessage): string {
  const raw = req.socket.remoteAddress ?? '';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function tokenGiven(req: IncomingMessage, url: URL): boolean {
  const bearer = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
  const cookie = parseCookies(req.headers.cookie)[COOKIE] ?? '';
  const query = url.searchParams.get('t') ?? '';
  return [bearer, cookie, query].some((c) => Boolean(c) && sameToken(c, TOKEN));
}

const AUTH_FAILS = new Map<string, { n: number; resetAt: number }>();

function authBlocked(ip: string): boolean {
  const rec = AUTH_FAILS.get(ip);
  return Boolean(rec && rec.resetAt > Date.now() && rec.n >= 10);
}

function noteAuthFail(ip: string): void {
  const now = Date.now();
  const rec = AUTH_FAILS.get(ip);
  if (!rec || rec.resetAt <= now) AUTH_FAILS.set(ip, { n: 1, resetAt: now + 60_000 });
  else rec.n += 1;
  if (AUTH_FAILS.size > 200) {
    for (const [key, value] of AUTH_FAILS) if (value.resetAt <= now) AUTH_FAILS.delete(key);
  }
}

function loginPage(error?: string): string {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>HUB · acesso</title>
<style>
  :root{color-scheme:dark}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#07080b;color:#eef0f6;
       font-family:"Segoe UI",system-ui,sans-serif;padding:16px}
  .box{width:min(420px,90vw);padding:26px;border:1px solid rgba(255,255,255,.11);border-radius:16px;
       background:linear-gradient(180deg,#14171f,#0d0f14);box-shadow:0 40px 90px -50px #000}
  h1{margin:0 0 6px;font-size:16px;letter-spacing:-.01em}
  p{margin:0 0 16px;font-size:12.5px;line-height:1.6;color:#9aa2b6}
  input{width:100%;box-sizing:border-box;background:#0b0d12;border:1px solid rgba(255,255,255,.11);
        border-radius:9px;color:#eef0f6;font-family:ui-monospace,Consolas,monospace;font-size:13px;
        padding:11px 12px;outline:none}
  input:focus{border-color:rgba(160,140,255,.45);box-shadow:0 0 0 3px rgba(139,123,255,.12)}
  button{margin-top:12px;width:100%;padding:11px;border:none;border-radius:9px;cursor:pointer;
         font-family:ui-monospace,Consolas,monospace;font-size:12px;font-weight:600;color:#0a0b0f;
         background:linear-gradient(145deg,#a08cff,#6a5ae0)}
  .err{margin-top:12px;font-size:11.5px;color:#f3a09d}
  .hint{margin-top:16px;font-size:11px;color:#5d6476;line-height:1.55}
  code{font-family:ui-monospace,Consolas,monospace;color:#b9adff}
</style></head><body>
<div class="box">
  <h1>HUB · acesso restrito</h1>
  <p>Este hub está aberto na rede e pede o token de acesso.</p>
  <form method="get" action="/">
    <input name="t" autofocus autocomplete="off" spellcheck="false" placeholder="token de acesso" />
    <button type="submit">entrar</button>
  </form>
  ${error ? `<div class="err">${error}</div>` : ''}
  <div class="hint">O token está em <code>state/token.txt</code>, na máquina que roda o hub.
  Abrir com <code>/?t=TOKEN</code> guarda o acesso por 30 dias neste navegador.</div>
</div></body></html>`;
}

function html(res: ServerResponse, code: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(code, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(body);
}

async function serveStatic(res: ServerResponse, pathname: string): Promise<void> {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = normalize(join(WEB, rel));
  // compara com separador: "web-evil" não pode passar por "web"
  if (file !== WEB && !file.startsWith(WEB + sep)) { res.writeHead(403).end('forbidden'); return; }
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch {
    res.writeHead(404).end('not found');
  }
}

/** Resume o statusCheckRollup do `gh` num estado só: success | failure | pending | none. */
function summarizeChecks(rollup: any): 'success' | 'failure' | 'pending' | 'none' {
  if (!Array.isArray(rollup) || !rollup.length) return 'none';
  let pending = false;
  for (const c of rollup) {
    const concl = String(c?.conclusion ?? '').toUpperCase();
    const status = String(c?.status ?? '').toUpperCase();
    if (concl === 'FAILURE' || concl === 'TIMED_OUT' || concl === 'CANCELLED' || concl === 'ACTION_REQUIRED') return 'failure';
    if (!concl || status === 'IN_PROGRESS' || status === 'QUEUED' || status === 'PENDING') pending = true;
  }
  return pending ? 'pending' : 'success';
}

/** Quebra um patch unificado em arquivos, com +/- por arquivo. */
function splitPatch(patch: string): { path: string; add: number; del: number; patch: string }[] {
  if (!patch?.trim()) return [];
  const out: { path: string; add: number; del: number; lines: string[] }[] = [];
  let current: { path: string; add: number; del: number; lines: string[] } | null = null;

  for (const line of patch.split('\n')) {
    const head = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (head) {
      if (current) out.push(current);
      current = { path: head[2], add: 0, del: 0, lines: [line] };
      continue;
    }
    if (!current) continue;
    current.lines.push(line);
    if (line.startsWith('+') && !line.startsWith('+++')) current.add++;
    else if (line.startsWith('-') && !line.startsWith('---')) current.del++;
  }
  if (current) out.push(current);

  return out.map((f) => ({ path: f.path, add: f.add, del: f.del, patch: f.lines.join('\n') }));
}

// ------------------------------------------------------------- watcher do CI
// Modo opt-in: olha os PRs abertos e, quando o CI falha, manda log + diff para
// um agente e comenta o diagnóstico. Limite por hora para não virar spam.

interface WatchState {
  handled: Record<string, { at: number; project?: string }>;
  /** histórico do teto por hora, com o projeto que comentou */
  recent: { at: number; project: string }[];
}

const WATCH_FILE = join(STATE, 'watch.json');
let watchState: WatchState = { handled: {}, recent: [] };
try {
  if (existsSync(WATCH_FILE)) watchState = JSON.parse(readFileSync(WATCH_FILE, 'utf8'));
} catch { watchState = { handled: {}, recent: [] }; }
watchState.handled ??= {};
watchState.recent = (watchState.recent ?? []).map((r: any) =>
  typeof r === 'number' ? { at: r, project: '*' } : { at: Number(r?.at) || 0, project: String(r?.project ?? '*') });

/** Config efetiva do watcher para um projeto: o do projeto manda, o global preenche. */
function watchFor(proj: ProjectEntry): { enabled: boolean; intervalSec: number; maxPerHour: number; agentId?: string; quarantine: boolean } {
  const g = cfg.watch ?? {};
  const p = proj.watch ?? {};
  return {
    enabled: p.enabled ?? g.enabled ?? false,
    intervalSec: p.intervalSec ?? g.intervalSec ?? 120,
    maxPerHour: p.maxPerHour ?? g.maxPerHour ?? 3,
    agentId: p.agentId ?? g.agentId,
    quarantine: p.quarantine ?? g.quarantine ?? true,
  };
}

function commentsLastHour(projectId?: string): number {
  const since = Date.now() - 3_600_000;
  return watchState.recent.filter((r) => r.at > since && (!projectId || r.project === projectId)).length;
}

function saveWatch(): void {
  try { writeFileSync(WATCH_FILE, JSON.stringify(watchState, null, 0), 'utf8'); } catch { /* opcional */ }
}

let watchRunning = false;
/** último tick de cada projeto (o intervalo é por projeto) */
const watchLastRun: Record<string, number> = {};

/** Worktree local da branch de um PR (cria se ainda não existir). */
async function ensurePrWorktree(
  proj: ProjectEntry, number: number, head: string,
): Promise<{ dir: string; branch: string } | { error: string }> {
  const dir = join(STATE, 'worktrees', `pr-${number}`);
  const branch = `pr-${number}`;
  if (existsSync(dir)) return { dir, branch };

  const fetch = await execOnce('git', ['fetch', 'origin', head], { cwd: proj.root, timeoutMs: 90_000 });
  if (fetch.code !== 0) return { error: `fetch falhou: ${(fetch.stderr || fetch.stdout).slice(0, 300)}` };

  const add = await execOnce('git', ['worktree', 'add', '-B', branch, dir, `origin/${head}`], {
    cwd: proj.root, timeoutMs: 60_000,
  });
  if (add.code !== 0) return { error: `worktree falhou: ${(add.stderr || add.stdout).slice(0, 300)}` };
  return { dir, branch };
}

async function watchTick(force = false): Promise<{ scanned: number; commented: number; notes: string[] }> {
  const out = { scanned: 0, commented: 0, notes: [] as string[] };
  if (!cfg.projects.some((p) => watchFor(p).enabled)) { out.notes.push('watcher desligado'); return out; }
  if (watchRunning) { out.notes.push('já está rodando'); return out; }

  // o watcher também gasta: respeita o mesmo teto diário do /api/run
  const budget = budgetStatus();
  if (budget.over) {
    out.notes.push(`orçamento diário estourado (US$ ${budget.spent.toFixed(2)} de ${budget.limit.toFixed(2)})`);
    return out;
  }

  watchRunning = true;
  const now = Date.now();
  watchState.recent = watchState.recent.filter((r) => now - r.at < 3_600_000);

  try {
    for (const proj of cfg.projects) {
      const w = watchFor(proj);
      if (!w.enabled) continue;
      if (!force && now - (watchLastRun[proj.id] ?? 0) < w.intervalSec * 1000) continue;
      watchLastRun[proj.id] = now;
      if (commentsLastHour(proj.id) >= w.maxPerHour) { out.notes.push(`${proj.id}: teto por hora`); continue; }

      const repo = await execOnce('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { cwd: proj.root, timeoutMs: 15_000 });
      if (repo.code !== 0) continue;
      const repoName = repo.stdout.trim();

      const prs = await execOnce('gh', [
        'pr', 'list', '--state', 'open', '--limit', '10',
        '--json', 'number,title,headRefName,statusCheckRollup',
      ], { cwd: proj.root, timeoutMs: 25_000 });
      if (prs.code !== 0) continue;

      let list: any[] = [];
      try { list = JSON.parse(prs.stdout || '[]'); } catch { continue; }
      out.scanned += list.length;

      for (const pr of list) {
        if (commentsLastHour(proj.id) >= w.maxPerHour) { out.notes.push(`${proj.id}: teto por hora`); break; }
        if (summarizeChecks(pr.statusCheckRollup) !== 'failure') continue;

        const key = `${repoName}#${pr.number}`;
        if (watchState.handled[key]) continue;

        // log do job que falhou (o mais recente da branch)
        let log = '';
        const runs = await execOnce('gh', [
          'run', 'list', '--branch', pr.headRefName, '--limit', '3',
          '--json', 'databaseId,conclusion,workflowName',
        ], { cwd: proj.root, timeoutMs: 25_000 });
        if (runs.code === 0) {
          try {
            const failing = (JSON.parse(runs.stdout || '[]') as any[]).find((r) => r.conclusion === 'failure');
            if (failing) {
              const l = await execOnce('gh', ['run', 'view', String(failing.databaseId), '--log-failed'], { cwd: proj.root, timeoutMs: 60_000 });
              log = (l.stdout || l.stderr || '').slice(-20_000);
            }
          } catch { /* log opcional */ }
        }
        if (!log.trim()) { out.notes.push(`#${pr.number}: sem log do job`); continue; }

        const diff = await execOnce('gh', ['pr', 'diff', String(pr.number)], { cwd: proj.root, timeoutMs: 45_000 });
        const patch = (diff.stdout || '').slice(0, 40_000);

        const usable = cfg.agents.filter((a) => quota.isAvailable(a.id));
        const pick = (w.agentId && usable.find((a) => a.id === w.agentId)) || usable[0];
        if (!pick) { out.notes.push('nenhum agente disponível'); break; }

        // quem corrige precisa editar arquivos: DeepSeek é texto puro, sem ferramentas
        const fixPool = usable.filter((a) => a.kind !== 'deepseek');
        const fixAgent = (w.agentId && fixPool.find((a) => a.id === w.agentId)) || fixPool[0] || pick;

        const prompt = [
          `O CI falhou no pull request #${pr.number}${pr.title ? ` — ${pr.title}` : ''} (branch \`${pr.headRefName}\`).`,
          'Diagnostique a falha e diga, em no máximo 10 linhas de markdown:',
          '1) a causa provável; 2) arquivo/linha; 3) a correção mínima. Sem preâmbulo, sem elogio.',
          'Não escreva arquivos nem rode comandos que mudam o repositório.',
          '',
          'Log do job que falhou (fim):',
          '```',
          log,
          '```',
          '',
          'Diff do PR:',
          '```diff',
          patch,
          '```',
        ].join('\n');

        const t0 = Date.now();
        let text = '';
        let ms = 0;
        try {
          const handle = getAdapter(pick.kind).run({
            agent: pick,
            prompt,
            cwd: proj.root,
            effort: 'high',
            access: 'sandbox',
            permissionMode: 'default',
            systemAppend: HUB_PREAMBLE,
            timeoutMs: 240_000,
          }, () => { /* espera o texto final */ });
          const r = await handle.done;
          ms = r.ms || Date.now() - t0;
          recordUsage({
            ts: Date.now(), agent: pick.id, kind: 'watch', ok: r.ok, reason: r.reason,
            ms, input: r.usage?.input ?? 0, output: r.usage?.output ?? 0,
            costUsd: r.costUsd ?? 0, costKnown: r.costUsd != null,
          });
          if (r.ok) text = (r.text || '').trim();
        } catch (e) {
          out.notes.push(`agente falhou: ${(e as Error).message}`);
        }

        if (!text) { out.notes.push(`#${pr.number}: agente sem texto`); continue; }

        const body = [
          `**CI falhou — diagnóstico do agente \`${pick.id}\`** (HUB)`,
          '',
          text,
          '',
          `---`,
          `workflow com falha · ${ms}ms · via HUB (modo revisão automática)`,
        ].join('\n');

        const c = await execOnce('gh', ['pr', 'comment', String(pr.number), '--body', body], { cwd: proj.root, timeoutMs: 45_000 });
        if (c.code !== 0) { out.notes.push(`#${pr.number}: comentário falhou`); continue; }

        watchState.handled[key] = { at: Date.now(), project: proj.id };
        watchState.recent.push({ at: Date.now(), project: proj.id });
        saveWatch();
        out.commented += 1;
        broadcast({
          type: 'watch.comment', pr: pr.number, repo: repoName, agent: pick.id, ms,
        });

        // quarentena: abre uma task com a correção proposta no worktree do PR
        if (!w.quarantine) continue;
        const jaTem = tasks.some((t) => t.quarantine && t.prNumber === pr.number && t.state !== 'discarded');
        if (jaTem) { out.notes.push(`#${pr.number}: já está em quarentena`); continue; }

        const wt = await ensurePrWorktree(proj, pr.number, pr.headRefName);
        if ('error' in wt) { out.notes.push(`#${pr.number}: ${wt.error}`); continue; }

        const headSha = (await execOnce('git', ['rev-parse', 'HEAD'], { cwd: wt.dir })).stdout.trim();
        const projWs = workspaces.get(proj.id)!;
        const fixId = randomUUID().slice(0, 8);
        const fixTask: TaskRec = {
          id: fixId,
          projectId: proj.id,
          branch: wt.branch,
          dir: wt.dir,
          base: headSha,
          agentId: fixAgent.id,
          kind: 'implement',
          prompt: `corrigir o CI do PR #${pr.number}${pr.title ? ` — ${pr.title}` : ''}`,
          state: 'running',
          createdAt: Date.now(),
          prNumber: pr.number,
          prUrl: `https://github.com/${repoName}/pull/${pr.number}`,
          prState: 'OPEN',
          prHead: pr.headRefName,
          quarantine: true,
        };
        tasks.push(fixTask);
        saveTasks();
        broadcastTasks();

        const fixPrompt = [
          `O CI do pull request #${pr.number} falhou. Corrija a causa no repositório aberto (worktree da branch do PR).`,
          'Diagnóstico já feito por outro agente:',
          text,
          '',
          'Log do job que falhou (fim):',
          '```',
          log.slice(-12_000),
          '```',
          'Regras: mudança mínima e cirúrgica, sem refatorar e sem tocar em arquivo não relacionado.',
          'Rode nada destrutivo. No fim, responda em 3 linhas o que mudou.',
        ].join('\n');

        try {
          const h = getAdapter(fixAgent.kind).run({
            agent: fixAgent,
            prompt: fixPrompt,
            cwd: wt.dir,
            effort: 'high',
            access: 'sandbox',
            permissionMode: 'accept-edits',
            systemAppend: HUB_PREAMBLE,
            timeoutMs: 300_000,
          }, () => { /* espera o fim */ });
          const r = await h.done;
          recordUsage({
            ts: Date.now(), agent: fixAgent.id, kind: 'fix', ok: r.ok, reason: r.reason,
            ms: r.ms ?? 0, input: r.usage?.input ?? 0, output: r.usage?.output ?? 0,
            costUsd: r.costUsd ?? 0, costKnown: r.costUsd != null,
          });

          fixTask.diff = await projWs.diffStat(wt.dir, headSha);
          fixTask.state = fixTask.diff.files > 0 ? 'done' : 'failed';
          if (fixTask.state === 'failed') out.notes.push(`#${pr.number}: agente não mudou nada`);
        } catch (e) {
          fixTask.state = 'failed';
          out.notes.push(`#${pr.number}: correção falhou — ${(e as Error).message}`);
        }

        saveTasks();
        broadcastTasks();
        broadcast({
          type: 'watch.quarantine', pr: pr.number, taskId: fixTask.id,
          files: fixTask.diff?.files ?? 0, state: fixTask.state,
        });
      }
    }
  } finally {
    watchRunning = false;
  }

  return out;
}

/**
 * Normaliza a lista de caminhos do git (stage/commit): recusa absolutos,
 * `..` e qualquer coisa que escape do projeto. `null` = inválido.
 */
function gitPaths(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const p of raw.slice(0, 200)) {
    const s = String(p ?? '').trim();
    if (!s) continue;
    if (s.startsWith('/') || s.startsWith('\\') || /^[a-zA-Z]:/.test(s)) return null;
    if (s.split(/[\\/]/).includes('..')) return null;
    out.push(s);
  }
  return out;
}

/** Quanto já foi gasto hoje e se o teto diário estourou (0 = sem teto). */function budgetStatus(): { spent: number; limit: number; over: boolean } {
  const limit = cfg.budget?.dailyUsd ?? 0;
  if (limit <= 0) return { spent: 0, limit: 0, over: false };
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const spent = usageSummary(dayStart.getTime()).total.costUsd;
  return { spent, limit, over: spent >= limit };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`);

  try {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer'); // o ?t= do pareamento não vaza em Referer

    // ---- porta de entrada: host permitido, origem igual e token (fora do loopback)
    const host = hostOf(req.headers.host);
    if (!ALLOWED_HOSTS.has(host)) {
      return json(res, 403, { error: 'host não permitido', host });
    }
    const origin = req.headers.origin;
    if (origin) {
      let same = false;
      try { same = hostOf(new URL(origin).host) === host; } catch { same = false; }
      if (!same) return json(res, 403, { error: 'origem não permitida' });
    }

    if (REMOTE) {
      const pairToken = url.searchParams.get('t');
      if (pairToken) {
        const ip = clientIp(req);
        if (authBlocked(ip)) return html(res, 429, loginPage('muitas tentativas — espere um minuto'));
        if (sameToken(pairToken, TOKEN)) {
          res.writeHead(302, { location: '/', 'set-cookie': cookieHeader(TOKEN), 'cache-control': 'no-store' });
          return res.end();
        }
        noteAuthFail(ip);
        return html(res, 401, loginPage('token inválido'));
      }
      const local = isLoopback(clientIp(req));
      const open = url.pathname === '/api/health';
      if (!local && !open && !tokenGiven(req, url)) {
        if (url.pathname.startsWith('/api/')) {
          noteAuthFail(clientIp(req));
          return json(res, 401, { error: 'token necessário' });
        }
        return html(res, 401, loginPage());
      }
      // modo somente leitura: fora do loopback, só GET (o celular lê, não muda)
      if (!local && cfg.remote?.readOnly && req.method !== 'GET') {
        return json(res, 403, {
          error: 'modo somente leitura: o acesso remoto não pode alterar nada',
          readOnly: true,
        });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/state') {
      quota.prune();
      const pid = url.searchParams.get('projectId') ?? cfg.projects[0].id;
      const proj = projectById(pid);
      const pThreads = threads.filter((t) => (t.projectId ?? cfg.projects[0].id) === proj.id);
      const thread = pThreads.at(-1) ?? {
        id: 'novo', title: 'Nova conversa', createdAt: Date.now(), messages: [], projectId: proj.id,
      };
      return json(res, 200, {
        agents: agentsSnapshot(),
        thread,
        threads: pThreads
          .map((t) => ({
            id: t.id,
            title: t.title,
            createdAt: t.createdAt,
            lastActivity: t.messages.at(-1)?.ts ?? t.createdAt,
            count: t.messages.length,
            pinned: Boolean(t.pinned),
            archived: Boolean(t.archived),
          }))
          .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastActivity - a.lastActivity)
          .slice(0, 40),
        tasks: tasksSnapshot(proj.id),
        routes: cfg.rules,
        policy: cfg.policy,
        budget: cfg.budget?.dailyUsd ?? 0,
        watch: {
          enabled: Boolean(cfg.watch?.enabled),
          intervalSec: cfg.watch?.intervalSec ?? 120,
          agentId: cfg.watch?.agentId ?? '',
        },
        remote: {
          bound: REMOTE,
          readOnly: Boolean(cfg.remote?.readOnly),
          isRemote: !isLoopback(clientIp(req)),
        },
        projects: cfg.projects.map((p) => ({
          id: p.id, name: p.name, root: p.root,
          baseBranch: p.baseBranch, repoMode: repoModeById.get(p.id) ?? false,
        })),
        project: { id: proj.id, name: proj.name, root: proj.root, repoMode: repoModeById.get(proj.id) ?? false, baseBranch: proj.baseBranch },
        port: PORT,
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/stream') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      });
      res.write(': conectado\n\n');
      clients.add(res);
      const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* noop */ } }, 20_000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/run') {
      const body = await readBody(req);
      if (!body?.prompt?.trim()) return json(res, 400, { error: 'prompt vazio' });

      // orçamento diário: quando bate o teto, o hub recusa antes de gastar
      const budget = budgetStatus();
      if (budget.over) {
        return json(res, 402, {
          error: `orçamento diário estourado: US$ ${budget.spent.toFixed(2)} de ${budget.limit.toFixed(2)} — ajuste em gastos › orçamento`,
          spent: budget.spent, limit: budget.limit,
        });
      }

      // teto da árvore de recrutamento e permissão de maestro são checados
      // depois de resolver o pai (bloco logo abaixo)

      const requestId = randomUUID().slice(0, 8);
      const parentId = typeof body.parentRequestId === 'string' && body.parentRequestId ? body.parentRequestId : undefined;
      const parent = parentId ? requests.get(parentId) : undefined;
      const depth = parent ? (parent.depth ?? 0) + 1 : 0;
      const rootId = parent?.rootId ?? requestId;

      // teto da árvore de recrutamento: quem recruta define, o filho herda
      const budgetMax = Number(body?.budgetMax) > 0 ? Number(body.budgetMax) : (parent?.budgetMax ?? 0);
      if (parent && parent.budgetMax && (parent.spent ?? 0) >= parent.budgetMax) {
        return json(res, 402, {
          error: `teto da árvore estourado: US$ ${(parent.spent ?? 0).toFixed(2)} de ${parent.budgetMax.toFixed(2)}`,
          spent: parent.spent ?? 0, limit: parent.budgetMax,
        });
      }

      // só quem tem permissão de maestro pode recrutar
      if (body?.recruit === true) {
        const proj = projectById(body.projectId);
        if (!isMaestro(parent?.agentId, proj)) {
          return json(res, 403, { error: 'este agente não é maestro (nem cabeça do projeto)' });
        }
        // e só dentro do time definido para o projeto
        const time = teamOf(proj).map((a) => a.id);
        if (time.length && body.agentId && !time.includes(body.agentId)) {
          return json(res, 403, { error: `agente fora do time deste projeto (disponíveis: ${time.join(', ')})` });
        }
      }

      // guardrails: profundidade, runs na árvore, fanout do pai, tempo de vida,
      // repetição (ciclo) e auto-delegação
      if (parent) {
        const root = requests.get(rootId);
        const sig = delegationSignature(body.prompt, body.agentId ?? 'auto');
        const duplicate = [...requests.values()].some((r) => r.rootId === rootId && r.sig === sig);
        const selfDelegation = Boolean(parent.agentId && body.agentId && parent.agentId === body.agentId);

        const verdict = checkDelegation({
          policy: cfg.delegation,
          depth,
          runsInRoot: [...requests.values()].filter((r) => r.rootId === rootId).length,
          siblings: [...requests.values()].filter((r) => r.parentId === parentId).length,
          rootStartedAt: root?.startedAt ?? Date.now(),
          duplicate,
          selfDelegation,
        });
        if (!verdict.ok) {
          broadcast({ type: 'warn', kind: `delegacao_${verdict.code}`, message: verdict.error });
          return json(res, 429, { error: verdict.error, code: verdict.code });
        }
      }

      requests.set(requestId, {
        id: requestId, state: 'running', startedAt: Date.now(),
        depth, rootId, parentId,
        sig: delegationSignature(body.prompt, body.agentId ?? 'auto'),
        budgetMax: budgetMax || undefined,
        role: typeof body?.role === 'string' ? body.role : undefined,
      });

      void executeRun({
        ...body, requestId, depth,
        role: typeof body?.role === 'string' ? body.role : undefined,
        budgetMax: budgetMax || undefined,
      }).catch((e: Error) => {
        console.error(`[run ${requestId}] ${e.message}`);
        const r = requests.get(requestId);
        if (r) { r.state = 'done'; r.ok = false; r.reason = 'error'; r.text = e.message; r.endedAt = Date.now(); }
        broadcast({ type: 'warn', kind: 'run_falhou', message: e.message });
      }).finally(() => {
        const r = requests.get(requestId);
        if (r && r.state === 'running') { r.state = 'done'; r.endedAt = Date.now(); }
      });
      return json(res, 202, { accepted: true, requestId, depth });
    }

    const reqMatch = url.pathname.match(/^\/api\/requests\/([\w-]+)$/);
    if (req.method === 'GET' && reqMatch) {
      const r = requests.get(reqMatch[1]);
      if (!r) return json(res, 404, { error: 'request inexistente' });
      const task = r.taskId ? tasks.find((t) => t.id === r.taskId) : undefined;
      return json(res, 200, { ...r, task: task ? { id: task.id, state: task.state, diff: task.diff, agentId: task.agentId } : undefined });
    }

    const cancelMatch = url.pathname.match(/^\/api\/runs\/([\w-]+)\/cancel$/);
    if (req.method === 'POST' && cancelMatch) {
      const cancel = activeRuns.get(cancelMatch[1]);
      if (!cancel) return json(res, 404, { error: 'run não está ativa' });
      cancel();
      return json(res, 200, { ok: true, canceled: cancelMatch[1] });
    }

    if (req.method === 'GET' && url.pathname === '/api/models') {
      return json(res, 200, { catalog: await catalog(url.searchParams.get('refresh') === '1') });
    }

    if (req.method === 'GET' && url.pathname === '/api/metrics') {
      const range = url.searchParams.get('range') ?? 'week';
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const since = range === 'all' ? 0 : range === 'week' ? Date.now() - 7 * 86_400_000 : dayStart.getTime();
      const localDay = (ts: number) => {
        const d = new Date(ts);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      };

      const rows = readUsage().filter((r) => r.ts >= since);
      const by = new Map<string, { agent: string; runs: number; errors: number; ms: number[]; costUsd: number }>();
      const total = { runs: 0, errors: 0, costUsd: 0, ms: [] as number[] };

      for (const r of rows) {
        let a = by.get(r.agent);
        if (!a) { a = { agent: r.agent, runs: 0, errors: 0, ms: [], costUsd: 0 }; by.set(r.agent, a); }
        a.runs += 1;
        a.costUsd += r.costUsd;
        if (!r.ok) a.errors += 1;
        if (r.ms) a.ms.push(r.ms);
        total.runs += 1;
        total.costUsd += r.costUsd;
        if (!r.ok) total.errors += 1;
        if (r.ms) total.ms.push(r.ms);
      }

      const stat = (ms: number[]) => {
        const s = [...ms].sort((x, y) => x - y);
        const pick = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : 0);
        return { p50: pick(50), p95: pick(95), avg: s.length ? Math.round(s.reduce((x, y) => x + y, 0) / s.length) : 0 };
      };

      const byDay = new Map<string, { runs: number; costUsd: number; errors: number }>();
      for (let i = 13; i >= 0; i--) {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        d.setDate(d.getDate() - i);
        byDay.set(localDay(d.getTime()), { runs: 0, costUsd: 0, errors: 0 });
      }
      for (const r of readUsage()) {
        const slot = byDay.get(localDay(r.ts));
        if (!slot) continue;
        slot.runs += 1;
        slot.costUsd += r.costUsd;
        if (!r.ok) slot.errors += 1;
      }

      return json(res, 200, {
        range,
        total: { runs: total.runs, errors: total.errors, costUsd: total.costUsd, ...stat(total.ms) },
        byAgent: [...by.values()]
          .map((a) => ({ agent: a.agent, runs: a.runs, errors: a.errors, costUsd: a.costUsd, ...stat(a.ms) }))
          .sort((a, b) => b.runs - a.runs),
        daily: [...byDay.entries()].map(([day, v]) => ({ day, ...v })),
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/usage') {
      const range = url.searchParams.get('range') ?? 'day';
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const since = range === 'all' ? 0 : range === 'week' ? Date.now() - 7 * 86_400_000 : dayStart.getTime();
      return json(res, 200, { range, since, ...usageSummary(since) });
    }

    if (req.method === 'POST' && url.pathname === '/api/upload') {
      const rawName = url.searchParams.get('name') ?? 'arquivo';
      const threadId = (url.searchParams.get('threadId') ?? 'geral').replace(/[^\w-]/g, '') || 'geral';
      const name = rawName.replace(/[^\w.\- ()[\]]/g, '_').slice(0, 100) || 'arquivo';
      const dir = join(STATE, 'uploads', threadId);
      mkdirSync(dir, { recursive: true });

      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > 30_000_000) { res.writeHead(413).end('arquivo grande demais (30MB)'); return; }
        chunks.push(c as Buffer);
      }
      const file = join(dir, name);
      writeFileSync(file, Buffer.concat(chunks));
      return json(res, 201, { ok: true, path: file, name, size });
    }

    if (req.method === 'POST' && url.pathname === '/api/regenerate') {
      const body = await readBody(req);
      const t = threads.find((x) => x.id === body?.threadId) ?? threads.at(-1);
      if (!t) return json(res, 404, { error: 'thread inexistente' });

      const idx = t.messages.findIndex((m) => m.id === body?.messageId);
      if (idx < 0) return json(res, 404, { error: 'mensagem inexistente' });

      let ui = idx - 1;
      while (ui >= 0 && t.messages[ui].role !== 'user') ui--;
      const prompt = ui >= 0 ? t.messages[ui].text : '';
      if (!prompt) return json(res, 400, { error: 'não achei a pergunta original' });

      t.messages.splice(idx); // remove a resposta antiga (e o que veio depois)
      saveThreads();
      broadcast({ type: 'thread.reload', threadId: t.id, thread: t });

      void executeRun({
        prompt,
        threadId: t.id,
        projectId: t.projectId,
        agentId: body?.agentId,
        model: body?.model,
        effort: body?.effort,
        kind: body?.kind,
        echo: false,
      });
      return json(res, 202, { ok: true, threadId: t.id });
    }

    if (req.method === 'GET' && url.pathname === '/api/files') {
      const rel = url.searchParams.get('path') ?? '.';
      const pid = url.searchParams.get('projectId') ?? undefined;
      const dir = safePath(rel, pid);
      if (!dir) return json(res, 403, { error: 'fora do projeto' });
      try {
        const entries = await readdir(dir, { withFileTypes: true });
        const list = entries
          .filter((e) => e.name !== 'node_modules' && e.name !== '.git')
          .map((e) => ({ name: e.name, dir: e.isDirectory() }))
          .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
          .slice(0, 500);
        return json(res, 200, { path: rel, entries: list });
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/file') {
      const rel = url.searchParams.get('path') ?? '';
      const pid = url.searchParams.get('projectId') ?? undefined;
      const file = safePath(rel, pid);
      if (!file) return json(res, 403, { error: 'fora do projeto' });
      try {
        const st = await stat(file);
        if (!st.isFile()) return json(res, 400, { error: 'não é arquivo' });
        if (st.size > 300_000) return json(res, 413, { error: 'arquivo grande demais (300KB)' });
        const content = await readFile(file, 'utf8');
        return json(res, 200, { path: rel, size: st.size, content });
      } catch (e) {
        return json(res, 404, { error: (e as Error).message });
      }
    }

    if (req.method === 'PUT' && url.pathname === '/api/file') {
      const body = await readBody(req).catch(() => null);
      const rel = String(body?.path ?? '').trim();
      if (!rel) return json(res, 400, { error: 'path obrigatório' });
      const file = safePath(rel, body?.projectId);
      if (!file) return json(res, 403, { error: 'fora do projeto' });
      const content = String(body?.content ?? '');
      const bytes = Buffer.byteLength(content, 'utf8');
      if (bytes > 300_000) return json(res, 413, { error: 'arquivo grande demais (300KB)' });
      try {
        const before = await readFile(file, 'utf8');
        writeFileSync(file, content, 'utf8');
        return json(res, 200, { ok: true, path: rel, bytes, changed: before !== content });
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }

    // ---- busca em arquivos do projeto (nome e conteúdo), para o Ctrl+K
    if (req.method === 'GET' && url.pathname === '/api/search/files') {
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      if (q.length < 2) return json(res, 200, { hits: [], scanned: 0 });
      const proj = projectById(url.searchParams.get('projectId') ?? undefined);

      const SKIP = new Set(['node_modules', '.git', 'state', 'profiles', 'tools', '.npm-cache', 'out', 'tmp', 'backup', '__pycache__', 'vendor']);
      const TEXT = /\.(md|txt|ts|tsx|js|mjs|cjs|json|jsonc|css|html?|sh|ps1|cmd|yml|yaml|toml|ini|sql|py|go|rs|java|c|h|cpp|cs|rb|php|svg|env)$/i;
      const hits: { path: string; line?: number; text?: string }[] = [];
      let scanned = 0;

      const walk = async (dir: string, rel: string): Promise<void> => {
        if (hits.length >= 30 || scanned >= 4000) return;
        let entries: import('node:fs').Dirent[];
        try {
          entries = await readdir(dir, { withFileTypes: true });
        } catch { return; }

        for (const e of entries) {
          if (hits.length >= 30 || scanned >= 4000) return;
          if (e.name.startsWith('.') || SKIP.has(e.name)) continue;
          const abs = join(dir, e.name);
          const relPath = rel ? `${rel}/${e.name}` : e.name;
          if (e.isDirectory()) { await walk(abs, relPath); continue; }

          scanned += 1;
          if (relPath.toLowerCase().includes(q)) { hits.push({ path: relPath }); continue; }
          if (!TEXT.test(e.name)) continue;

          try {
            const st = await stat(abs);
            if (st.size > 200_000) continue;
            const text = await readFile(abs, 'utf8');
            const idx = text.toLowerCase().indexOf(q);
            if (idx < 0) continue;
            hits.push({
              path: relPath,
              line: text.slice(0, idx).split('\n').length,
              text: text.slice(Math.max(0, idx - 40), idx + 90).replace(/\s+/g, ' ').trim(),
            });
          } catch { /* binário ou sem permissão */ }
        }
      };

      await walk(proj.root, '');
      return json(res, 200, { hits, scanned });
    }

    // ---------------------------------------------------------------- busca
    if (req.method === 'GET' && url.pathname === '/api/search') {
      const q = (url.searchParams.get('q') ?? '').trim();
      if (q.length < 2) return json(res, 200, { hits: [], total: 0 });
      const needle = q.toLowerCase();

      // filtros: projeto (ou todos), agente, papel e janela de dias
      const pid = url.searchParams.get('projectId');
      const allProjects = !pid || pid === 'all';
      const agent = url.searchParams.get('agent') || '';
      const role = url.searchParams.get('role') || '';
      const days = Number(url.searchParams.get('days')) || 0;
      const since = days > 0 ? Date.now() - days * 86_400_000 : 0;
      const limit = Math.min(100, Math.max(5, Number(url.searchParams.get('limit')) || 40));

      const hits: any[] = [];
      let total = 0;

      for (const t of [...threads].reverse()) {
        if (!allProjects && (t.projectId ?? cfg.projects[0].id) !== pid) continue;
        for (const m of t.messages) {
          if (role && m.role !== role) continue;
          if (agent && m.agentId !== agent) continue;
          if (since && (m.ts ?? 0) < since) continue;
          const idx = (m.text ?? '').toLowerCase().indexOf(needle);
          if (idx < 0) continue;
          total += 1;
          if (hits.length >= limit) continue;
          hits.push({
            threadId: t.id, title: t.title, messageId: m.id, role: m.role, ts: m.ts,
            agentId: m.agentId, projectId: t.projectId ?? cfg.projects[0].id,
            snippet: (m.text ?? '').slice(Math.max(0, idx - 40), idx + 100).replace(/\s+/g, ' ').trim(),
          });
        }
      }

      return json(res, 200, { hits, total, filters: { pid: pid ?? 'all', agent, role, days } });
    }

    // ---------------------------------------------------------------- comparar
    // Mesmo prompt em vários agentes, em paralelo, sem criar conversa.
    if (req.method === 'POST' && url.pathname === '/api/compare') {
      const body = await readBody(req).catch(() => ({}));
      const prompt = String(body?.prompt ?? '').trim();
      if (!prompt) return json(res, 400, { error: 'prompt vazio' });
      if (prompt.length > 4000) return json(res, 400, { error: 'prompt grande demais' });

      const budget = budgetStatus();
      if (budget.over) {
        return json(res, 402, { error: `orçamento diário estourado (US$ ${budget.spent.toFixed(2)} de ${budget.limit.toFixed(2)})` });
      }

      const picks = (Array.isArray(body?.agents) ? body.agents : [])
        .filter((p: any) => p && typeof p.agentId === 'string')
        .slice(0, 4);
      if (!picks.length) return json(res, 400, { error: 'escolha ao menos um agente' });
      if (new Set(picks.map((p: any) => p.agentId)).size !== picks.length) {
        return json(res, 400, { error: 'agente repetido — cada conta roda uma vez' });
      }

      const proj = projectById(body?.projectId);
      const started = Date.now();
      const results = await Promise.all(picks.map(async (pick: any) => {
        const agent = cfg.agents.find((a) => a.id === pick.agentId);
        if (!agent) return { agent: pick.agentId, ok: false, text: '', error: 'agente inexistente' };
        const t0 = Date.now();
        try {
          const handle = getAdapter(agent.kind).run({
            agent,
            prompt,
            cwd: proj.root,
            model: typeof pick.model === 'string' && pick.model ? pick.model : undefined,
            effort: ['low', 'medium', 'high', 'max'].includes(pick.effort) ? pick.effort : undefined,
            access: 'sandbox',
            permissionMode: 'default',
            systemAppend: HUB_PREAMBLE,
            timeoutMs: 120_000,
          }, () => { /* sem streaming: comparação espera terminar */ });
          const r = await handle.done;
          const ms = r.ms || Date.now() - t0;
          recordUsage({
            ts: Date.now(), agent: agent.id, kind: 'compare', ok: r.ok, reason: r.reason,
            ms, input: r.usage?.input ?? 0, output: r.usage?.output ?? 0, costUsd: r.costUsd ?? 0,
            costKnown: r.costUsd != null,
          });
          return {
            agent: agent.id, model: pick.model ?? agent.model ?? agent.kind, ok: r.ok,
            text: r.text.slice(0, 8000), ms, costUsd: r.costUsd ?? 0, costKnown: r.costUsd != null,
            reason: r.reason,
          };
        } catch (e) {
          return { agent: agent.id, ok: false, text: '', error: (e as Error).message, ms: Date.now() - t0 };
        }
      }));

      return json(res, 200, { prompt, ms: Date.now() - started, results });
    }

    // ---- sessão persistente: um PowerShell vivo, para `cd` e variáveis valerem
    if (req.method === 'POST' && url.pathname === '/api/shell/session/start') {
      if (process.env.HUB_SHELL === 'off') {
        return json(res, 403, { error: 'shell desligado (HUB_SHELL=off)' });
      }
      if (shellSession) {
        return json(res, 200, { id: shellSession.id, cwd: shellSession.cwd, reused: true });
      }
      const body = await readBody(req).catch(() => ({}));
      const proj = projectById(body?.projectId);
      try {
        const s = startShellSession(proj.root);
        return json(res, 200, { id: s.id, cwd: s.cwd, pty: Boolean(ptyMod) });
      } catch (e) {
        return json(res, 500, { error: (e as Error).message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/shell/stdin') {
      if (process.env.HUB_SHELL === 'off') return json(res, 403, { error: 'shell desligado (HUB_SHELL=off)' });
      if (!shellSession) return json(res, 409, { error: 'sessão não iniciada' });
      const body = await readBody(req).catch(() => ({}));
      const cmd = String(body?.cmd ?? '').trim();
      if (!cmd) return json(res, 400, { error: 'comando vazio' });
      if (cmd.length > 2000) return json(res, 400, { error: 'comando grande demais' });

      const risk = SHELL_RISKS.find((r) => r.re.test(cmd));
      if (risk && body?.confirm !== true) {
        return json(res, 428, { error: `confirmação necessária: ${risk.why}`, risk: risk.why });
      }
      // PTY escreve cru (o shell ecoa e desenha o prompt); pipe manda linha + marcador
      if (shellSession.pty) shellSession.pty.write(`${cmd}\r`);
      else shellSession.child.stdin?.write(`${cmd}\n`);
      askShellPrompt();
      return json(res, 202, { id: shellSession.id });
    }

    // Ctrl+C: no PTY é o byte de interrupção de verdade; no modo pipe a sessão
    // é reiniciada no mesmo diretório (não existe sinal de teclado sem TTY)
    if (req.method === 'POST' && url.pathname === '/api/shell/interrupt') {
      if (process.env.HUB_SHELL === 'off') return json(res, 403, { error: 'shell desligado (HUB_SHELL=off)' });
      if (!shellSession) return json(res, 409, { error: 'sessão não iniciada' });

      // PTY: manda 0x03 e o próprio shell cancela o comando em curso
      if (shellSession.pty) {
        shellSession.pty.write('\x03');
        return json(res, 200, { ok: true, id: shellSession.id, cwd: shellSession.cwd, sinal: true });
      }

      const dir = shellSession.cwd;
      const oldId = shellSession.id;
      killTree(shellSession.child.pid);
      shellSession = null;
      broadcast({ type: 'shell.end', id: oldId, code: 130, ms: 0, session: true });
      try {
        const s = startShellSession(dir);
        return json(res, 200, { ok: true, id: s.id, cwd: s.cwd, reiniciada: true });
      } catch (e) {
        return json(res, 500, { error: (e as Error).message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/shell/resize') {
      const body = await readBody(req).catch(() => ({}));
      if (!shellSession?.pty) return json(res, 409, { error: 'sem PTY nesta sessão' });
      const cols = Math.min(400, Math.max(20, Number(body?.cols) || 120));
      const rows = Math.min(200, Math.max(5, Number(body?.rows) || 30));
      shellSession.pty.resize(cols, rows);
      return json(res, 200, { ok: true, cols, rows });
    }

    if (req.method === 'POST' && url.pathname === '/api/shell/session/stop') {
      if (shellSession) {
        const id = shellSession.id;
        if (shellSession.pty) shellSession.pty.kill();
        else killTree(shellSession.child.pid);
        shellSession = null;
        broadcast({ type: 'shell.end', id, code: 0, ms: 0, session: true });
      }
      return json(res, 200, { ok: true });
    }

    // ---------------------------------------------------------------- time
    if (req.method === 'GET' && url.pathname === '/api/team') {
      const proj = projectById(url.searchParams.get('projectId') ?? undefined);
      return json(res, 200, {
        ok: true,
        project: proj.id,
        orchestrator: proj.orchestrator ?? null,
        team: teamOf(proj).map((a) => ({ id: a.id, label: a.label, kind: a.kind, models: a.models ?? (a.model ? [a.model] : []), canRecruit: Boolean(a.canRecruit) })),
        fora: cfg.agents.filter((a) => !teamOf(proj).some((t) => t.id === a.id)).map((a) => a.id),
      });
    }

    // ---------------------------------------------------------------- papéis
    if (req.method === 'GET' && url.pathname === '/api/roles') {
      const proj = projectById(url.searchParams.get('projectId') ?? undefined);
      const roles = listRoles(proj).map(({ id, nome, descricao }) => ({ id, nome, descricao }));
      return json(res, 200, { ok: true, project: proj.id, roles });
    }

    // ---------------------------------------------------------------- github
    // Tudo passa pelo `gh` já autenticado na máquina; o hub não guarda token.
    if (url.pathname.startsWith('/api/github')) {
      const body = req.method === 'GET' ? {} : await readBody(req).catch(() => ({}));
      const pid = (req.method === 'GET' ? url.searchParams.get('projectId') : body?.projectId) ?? undefined;
      const proj = projectById(pid);
      const gh = (args: string[], timeoutMs = 30_000) => execOnce('gh', args, { cwd: proj.root, timeoutMs });

      if (req.method === 'GET' && url.pathname === '/api/github/status') {
        const r = await gh(['repo', 'view', '--json', 'nameWithOwner,url', '--jq', '.nameWithOwner + " " + .url']);
        if (r.code !== 0) {
          return json(res, 200, { ok: false, error: (r.stderr || 'sem repositório do GitHub neste projeto').slice(0, 300) });
        }
        const [name, link] = r.stdout.split(' ');
        return json(res, 200, { ok: true, repo: name, url: link });
      }

      if (req.method === 'GET' && url.pathname === '/api/github/search') {
        const q = (url.searchParams.get('q') ?? '').trim();
        if (q.length < 2) return json(res, 200, { ok: true, items: [] });
        const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 12));
        const repoName = (await gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'])).stdout;
        if (!repoName) return json(res, 200, { ok: false, items: [], error: 'projeto sem repositório do GitHub' });

        // `gh search issues` só aceita open|closed: busca nos dois e junta
        const fields = 'number,title,state,url,updatedAt,author';
        const runs = await Promise.all(['open', 'closed'].map((state) => gh([
          'search', 'issues', q,
          '--repo', repoName,
          '--state', state,
          '--limit', String(limit),
          '--json', fields,
        ], 45_000)));

        const failed = runs.find((r) => r.code !== 0);
        if (failed && runs.every((r) => r.code !== 0)) {
          return json(res, 200, { ok: false, items: [], error: failed.stderr.slice(0, 300) });
        }

        const items = runs
          .filter((r) => r.code === 0)
          .flatMap((r) => { try { return JSON.parse(r.stdout || '[]'); } catch { return []; } })
          .map((x) => ({
            number: x.number, title: x.title, state: x.state, url: x.url,
            updatedAt: x.updatedAt, author: x.author?.login,
          }))
          .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
          .slice(0, limit);

        return json(res, 200, { ok: true, repo: repoName, items });
      }

      // ---- um PR: metadados, arquivos, patch, comentário, review e checkout
      const prOne = url.pathname.match(/^\/api\/github\/pr\/(\d+)(?:\/([\w-]+))?$/);
      if (prOne) {
        const number = prOne[1];
        const action = prOne[2] ?? '';

        if (req.method === 'GET' && !action) {
          const view = await gh([
            'pr', 'view', number,
            '--json', 'number,title,state,url,body,author,headRefName,baseRefName,additions,deletions,changedFiles,mergeable,mergeStateStatus,isDraft,reviewDecision,statusCheckRollup',
          ]);
          if (view.code !== 0) return json(res, 404, { ok: false, error: view.stderr.slice(0, 300) });
          const meta = JSON.parse(view.stdout || '{}');
          const patch = await gh(['pr', 'diff', number], 45_000);
          const files = patch.code === 0 ? splitPatch(patch.stdout).map(({ path, add, del }) => ({ path, add, del })) : [];
          return json(res, 200, {
            ok: true,
            pr: {
              number: meta.number, title: meta.title, state: meta.state, url: meta.url,
              body: meta.body, author: meta.author?.login, head: meta.headRefName,
              base: meta.baseRefName, additions: meta.additions, deletions: meta.deletions,
              changedFiles: meta.changedFiles, reviewDecision: meta.reviewDecision,
              mergeable: meta.mergeable, mergeStateStatus: meta.mergeStateStatus,
              isDraft: Boolean(meta.isDraft),
              ci: summarizeChecks(meta.statusCheckRollup),
              ready: meta.state === 'OPEN' && !meta.isDraft && meta.mergeStateStatus === 'CLEAN',
            },
            files,
            patch: patch.code === 0 ? patch.stdout.slice(0, 400_000) : '',
          });
        }

        if (req.method === 'GET' && action === 'files') {
          const patch = await gh(['pr', 'diff', number], 45_000);
          if (patch.code !== 0) return json(res, 404, { error: patch.stderr.slice(0, 300) });
          return json(res, 200, { files: splitPatch(patch.stdout).map(({ path, add, del }) => ({ path, add, del })) });
        }

        if (req.method === 'POST' && action === 'comment') {
          const text = String(body?.body ?? '').trim().slice(0, 20_000);
          if (!text) return json(res, 400, { error: 'comentário vazio' });
          const r = await gh(['pr', 'comment', number, '--body', text], 45_000);
          return json(res, r.code === 0 ? 200 : 400, {
            ok: r.code === 0, detail: (r.stdout || r.stderr).slice(0, 400),
          });
        }

        if (req.method === 'POST' && action === 'review') {
          const event = String(body?.event ?? 'comment');
          const text = String(body?.body ?? '').trim().slice(0, 20_000);
          const flag = event === 'approve' ? '--approve' : event === 'request-changes' ? '--request-changes' : '--comment';
          const args = ['pr', 'review', number, flag];
          if (text) args.push('--body', text);
          const r = await gh(args, 45_000);
          return json(res, r.code === 0 ? 200 : 400, {
            ok: r.code === 0, detail: (r.stdout || r.stderr).slice(0, 400),
          });
        }

        // checkout local da branch do PR num worktree, para rodar/testar
        if (req.method === 'POST' && action === 'checkout') {
          const view = await gh(['pr', 'view', number, '--json', 'headRefName'], 20_000);
          const head = view.code === 0 ? JSON.parse(view.stdout || '{}').headRefName : '';
          if (!head) return json(res, 400, { error: 'não consegui ler a branch do PR' });

          const wt = await ensurePrWorktree(proj, Number(number), head);
          if ('error' in wt) return json(res, 400, { error: wt.error });
          return json(res, 200, { ok: true, dir: wt.dir, branch: wt.branch });
        }

        if (req.method === 'POST' && action === 'cleanup') {
          const dir = join(STATE, 'worktrees', `pr-${number}`);
          const branch = `pr-${number}`;
          // não remove o worktree se uma task de quarentena ainda depende dele
          const busy = tasks.find((t) => t.quarantine && t.prNumber === Number(number) && t.state === 'running');
          if (busy) return json(res, 409, { error: `task ${busy.id} ainda está rodando nesse worktree` });
          if (existsSync(dir)) {
            await execOnce('git', ['worktree', 'remove', '--force', dir], { cwd: proj.root });
          }
          await execOnce('git', ['branch', '-D', branch], { cwd: proj.root });
          return json(res, 200, { ok: true });
        }

        // revisão por agente: manda o patch e devolve (ou posta) o parecer
        if (req.method === 'POST' && action === 'ask-agent') {
          const budget = budgetStatus();
          if (budget.over) {
            return json(res, 402, { error: `orçamento diário estourado (US$ ${budget.spent.toFixed(2)} de ${budget.limit.toFixed(2)})` });
          }
          const patch = await gh(['pr', 'diff', number], 45_000);
          if (patch.code !== 0) return json(res, 400, { error: 'não consegui ler o diff do PR' });
          const diff = patch.stdout.slice(0, 60_000);
          if (!diff.trim()) return json(res, 400, { error: 'PR sem diff' });

          const view = await gh(['pr', 'view', number, '--json', 'title,body'], 20_000);
          const meta = view.code === 0 ? JSON.parse(view.stdout || '{}') : {};

          const wanted = String(body?.agentId ?? '').trim();
          const usable = cfg.agents.filter((a) => quota.isAvailable(a.id));
          const pick = (wanted && usable.find((a) => a.id === wanted)) ?? usable[0];
          if (!pick) return json(res, 409, { error: 'nenhum agente disponível agora' });

          const prompt = [
            `Revise o pull request #${number}${meta.title ? ` — ${meta.title}` : ''}.`,
            meta.body ? `Descrição do autor:\n${String(meta.body).slice(0, 2000)}` : '',
            'Aponte, em markdown curto (máx. 12 linhas): riscos reais, bugs prováveis,',
            'o que falta de teste e uma sugestão concreta. Sem elogio, sem resumo do diff.',
            'Não escreva arquivos nem rode comandos que mudam o repositório.',
            '',
            'Diff:',
            '```diff',
            diff,
            '```',
          ].filter(Boolean).join('\n');

          const t0 = Date.now();
          try {
            const handle = getAdapter(pick.kind).run({
              agent: pick,
              prompt,
              cwd: proj.root,
              model: typeof body?.model === 'string' && body.model ? body.model : undefined,
              effort: 'high',
              access: 'sandbox',
              permissionMode: 'default',
              systemAppend: HUB_PREAMBLE,
              timeoutMs: 240_000,
            }, () => { /* revisão espera o texto final */ });
            const r = await handle.done;
            const ms = r.ms || Date.now() - t0;

            recordUsage({
              ts: Date.now(), agent: pick.id, kind: 'review', ok: r.ok, reason: r.reason,
              ms, input: r.usage?.input ?? 0, output: r.usage?.output ?? 0,
              costUsd: r.costUsd ?? 0, costKnown: r.costUsd != null,
            });

            const text = (r.text || '').trim();
            if (!r.ok || !text) {
              return json(res, 400, { ok: false, agent: pick.id, error: r.reason || 'agente não devolveu texto', ms });
            }

            let posted = false;
            if (body?.post === true) {
              const header = `**revisão do agente \`${pick.id}\`** (HUB)\n\n`;
              const c = await gh(['pr', 'comment', number, '--body', header + text], 45_000);
              posted = c.code === 0;
            }

            return json(res, 200, {
              ok: true, agent: pick.id, text, ms, posted,
              costUsd: r.costUsd ?? 0, costKnown: r.costUsd != null,
            });
          } catch (e) {
            return json(res, 500, { ok: false, error: (e as Error).message });
          }
        }

        // merge só quando o GitHub diz que está limpo (CLEAN); `force` é explícito
        if (req.method === 'POST' && action === 'merge') {
          const view = await gh([
            'pr', 'view', number,
            '--json', 'state,isDraft,mergeable,mergeStateStatus,reviewDecision,url',
          ], 25_000);
          if (view.code !== 0) return json(res, 400, { error: view.stderr.slice(0, 300) });
          const meta = JSON.parse(view.stdout || '{}');

          if (meta.state !== 'OPEN') return json(res, 400, { error: `PR está ${meta.state}` });
          if (meta.isDraft) return json(res, 400, { error: 'PR ainda é rascunho' });
          const ready = meta.mergeStateStatus === 'CLEAN';
          if (!ready && body?.force !== true) {
            return json(res, 409, {
              error: `não está pronto: ${meta.mergeStateStatus ?? 'desconhecido'}${meta.mergeable === 'CONFLICTING' ? ' (conflitos)' : ''}`,
              mergeStateStatus: meta.mergeStateStatus, mergeable: meta.mergeable, ready: false,
            });
          }

          const method = body?.method === 'merge' ? '--merge' : body?.method === 'rebase' ? '--rebase' : '--squash';
          const args = ['pr', 'merge', number, method, '--subject', `merge: PR #${number} (HUB)`];
          if (body?.deleteBranch !== false) args.push('--delete-branch');

          const r = await gh(args, 90_000);
          if (r.code !== 0) return json(res, 400, { ok: false, error: (r.stderr || r.stdout).slice(0, 500) });

          for (const t of tasks.filter((x) => x.prNumber === Number(number) && x.prState !== 'MERGED')) {
            t.prState = 'MERGED';
            t.prCheckedAt = Date.now();
          }
          saveTasks();
          broadcastTasks();
          return json(res, 200, { ok: true, url: meta.url, method: method.replace('--', '') });
        }

        return json(res, 404, { error: 'ação de PR desconhecida' });
      }

      // sincroniza o estado dos PRs que o hub abriu
      if (req.method === 'POST' && url.pathname === '/api/github/prs/refresh') {
        const mine = tasks.filter((t) => t.prNumber && (!body?.projectId || t.projectId === body.projectId)).slice(0, 10);
        let changed = 0;
        for (const t of mine) {
          const v = await gh(['pr', 'view', String(t.prNumber), '--json', 'state,mergeStateStatus'], 20_000);
          if (v.code !== 0) continue;
          const meta = JSON.parse(v.stdout || '{}');
          if (meta.state && meta.state !== t.prState) { t.prState = meta.state; changed += 1; }
          const ready = meta.state === 'OPEN' && meta.mergeStateStatus === 'CLEAN';
          if (ready !== Boolean(t.prReady)) { t.prReady = ready; changed += 1; }
          t.prCheckedAt = Date.now();
        }
        if (mine.length) { saveTasks(); broadcastTasks(); }
        return json(res, 200, { ok: true, checked: mine.length, changed });
      }

      if (req.method === 'GET' && url.pathname === '/api/github/list') {
        const kind = url.searchParams.get('kind') === 'issue' ? 'issue' : 'pr';
        const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 20));
        const fields = 'number,title,state,url,updatedAt,author';
        const r = await gh(kind === 'pr'
          ? ['pr', 'list', '--limit', String(limit), '--json',
             `${fields},isDraft,additions,deletions,changedFiles,headRefName,baseRefName,reviewDecision,statusCheckRollup`]
          : ['issue', 'list', '--limit', String(limit), '--json', `${fields},labels`]);
        if (r.code !== 0) {
          return json(res, 200, { ok: false, kind, items: [], error: r.stderr.slice(0, 300) });
        }
        let raw: any[] = [];
        try { raw = JSON.parse(r.stdout || '[]'); } catch { raw = []; }
        return json(res, 200, {
          ok: true,
          kind,
          items: raw.map((x) => ({
            number: x.number,
            title: x.title,
            state: x.state,
            url: x.url,
            updatedAt: x.updatedAt,
            author: x.author?.login,
            draft: Boolean(x.isDraft),
            labels: (x.labels ?? []).map((l: any) => l.name),
            additions: x.additions,
            deletions: x.deletions,
            changedFiles: x.changedFiles,
            head: x.headRefName,
            base: x.baseRefName,
            reviewDecision: x.reviewDecision ?? null,
            ci: summarizeChecks(x.statusCheckRollup),
          })),
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/github/issue') {
        const title = String(body?.title ?? '').trim().slice(0, 200);
        if (!title) return json(res, 400, { error: 'título obrigatório' });
        const text = String(body?.body ?? '').trim().slice(0, 20_000);
        const r = await gh(['issue', 'create', '--title', title, '--body', text || '(sem descrição)'], 45_000);
        if (r.code !== 0) return json(res, 400, { ok: false, error: (r.stderr || r.stdout).slice(0, 500) });
        return json(res, 200, { ok: true, url: r.stdout.trim() });
      }

      if (req.method === 'POST' && url.pathname === '/api/github/pr') {
        const title = String(body?.title ?? '').trim().slice(0, 200);
        if (!title) return json(res, 400, { error: 'título obrigatório' });
        const text = String(body?.body ?? '').trim().slice(0, 20_000);
        const base = String(body?.base ?? '').trim();
        const args = ['pr', 'create', '--title', title, '--body', text || '(sem descrição)'];
        if (base) args.push('--base', base);
        const r = await gh(args, 60_000);
        if (r.code !== 0) return json(res, 400, { ok: false, error: (r.stderr || r.stdout).slice(0, 500) });
        return json(res, 200, { ok: true, url: r.stdout.trim() });
      }

      return json(res, 404, { error: 'rota github desconhecida' });
    }

    // ---------------------------------------------------------------- watcher
    if (url.pathname.startsWith('/api/watch')) {
      if (req.method === 'GET' && url.pathname === '/api/watch') {
        const g = cfg.watch ?? {};
        return json(res, 200, {
          ok: true,
          // campos globais (compatibilidade com a UI antiga)
          enabled: Boolean(g.enabled),
          intervalSec: g.intervalSec ?? 120,
          agentId: g.agentId ?? '',
          maxPerHour: g.maxPerHour ?? 3,
          commentedLastHour: commentsLastHour(),
          handled: Object.keys(watchState.handled).length,
          global: {
            enabled: Boolean(g.enabled),
            intervalSec: g.intervalSec ?? 120,
            agentId: g.agentId ?? '',
            maxPerHour: g.maxPerHour ?? 3,
          },
          projects: cfg.projects.map((p) => {
            const w = watchFor(p);
            return {
              id: p.id,
              name: p.name,
              enabled: w.enabled,
              own: Boolean(p.watch),
              intervalSec: w.intervalSec,
              agentId: w.agentId ?? '',
              maxPerHour: w.maxPerHour,
              commentedLastHour: commentsLastHour(p.id),
              handled: Object.values(watchState.handled).filter((h) => h?.project === p.id).length,
            };
          }),
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/watch') {
        const body = await readBody(req).catch(() => ({}));
        const file = join(REPO_ROOT, 'hub.config.json');
        const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        const pid = typeof body?.projectId === 'string' ? body.projectId : '';

        const patch: Record<string, unknown> = {};
        if (body?.enabled !== undefined) patch.enabled = Boolean(body.enabled);
        if (body?.agentId !== undefined) patch.agentId = String(body.agentId || '') || undefined;
        if (Number(body?.maxPerHour) > 0) patch.maxPerHour = Math.min(20, Math.max(1, Number(body.maxPerHour)));
        if (Number(body?.intervalSec) > 0) patch.intervalSec = Math.min(3600, Math.max(30, Number(body.intervalSec)));
        if (body?.quarantine !== undefined) patch.quarantine = Boolean(body.quarantine);

        if (pid) {
          const proj = cfg.projects.find((p) => p.id === pid);
          if (!proj) return json(res, 404, { error: 'projeto inexistente' });
          proj.watch = { ...(proj.watch ?? {}), ...patch };

          const list = Array.isArray(raw.projects) ? raw.projects : [];
          const target = list.find((p: any) => p?.id === pid);
          if (target) target.watch = { ...(target.watch ?? {}), ...patch };
          else if (list.length === 1) list[0].watch = { ...(list[0].watch ?? {}), ...patch };
          raw.projects = list;
          saveConfig(raw);
          return json(res, 200, { ok: true, projectId: pid, ...watchFor(proj) });
        }

        const next = {
          enabled: body?.enabled === undefined ? Boolean(cfg.watch?.enabled) : Boolean(body.enabled),
          intervalSec: Math.min(3600, Math.max(30, Number(body?.intervalSec) || cfg.watch?.intervalSec || 120)),
          agentId: typeof body?.agentId === 'string' && body.agentId ? body.agentId : undefined,
          maxPerHour: Math.min(20, Math.max(1, Number(body?.maxPerHour) || cfg.watch?.maxPerHour || 3)),
          quarantine: body?.quarantine === undefined ? Boolean(cfg.watch?.quarantine ?? true) : Boolean(body.quarantine),
        };
        cfg.watch = next;
        raw.watch = next;
        saveConfig(raw);
        return json(res, 200, { ok: true, ...next });
      }

      if (req.method === 'POST' && url.pathname === '/api/watch/tick') {
        const r = await watchTick(true);
        return json(res, 200, { ok: true, ...r });
      }

      return json(res, 404, { error: 'rota watch desconhecida' });
    }

    // ---------------------------------------------------------------- shell
    // Runner direto na raiz do projeto, com streaming pelo SSE. Sem PTY: o que
    // interativo de verdade continua sendo trabalho dos agentes.
    if (req.method === 'POST' && url.pathname === '/api/shell') {
      if (process.env.HUB_SHELL === 'off') {
        return json(res, 403, { error: 'shell desligado (HUB_SHELL=off)' });
      }
      const body = await readBody(req).catch(() => ({}));
      const cmd = String(body?.cmd ?? '').trim();
      if (!cmd) return json(res, 400, { error: 'comando vazio' });
      if (cmd.length > 2000) return json(res, 400, { error: 'comando grande demais' });

      // comando que apaga/mexe em disco pede confirmação explícita
      const risk = SHELL_RISKS.find((r) => r.re.test(cmd));
      if (risk && body?.confirm !== true) {
        return json(res, 428, { error: `confirmação necessária: ${risk.why}`, risk: risk.why });
      }

      const proj = projectById(body?.projectId);
      const id = randomUUID().slice(0, 8);
      const win = process.platform === 'win32';
      const h = runProcess({
        // PowerShell com saída forçada em UTF-8: cmd.exe responde em CP850 e os
        // acentos viram lixo quando a saída é um pipe (sem console).
        bin: win ? 'powershell.exe' : '/bin/sh',
        args: win
          ? ['-NoProfile', '-NonInteractive', '-Command',
             `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${cmd}`]
          : ['-lc', cmd],
        cwd: proj.root,
        timeoutMs: 120_000,
        onLine: (line) => broadcast({ type: 'shell.out', id, line }),
        onStderr: (chunk) => {
          const text = chunk.trimEnd();
          if (text) broadcast({ type: 'shell.out', id, line: text, err: true });
        },
      });
      shellRuns.set(id, h.cancel);
      void h.done.then((r) => {
        shellRuns.delete(id);
        broadcast({ type: 'shell.end', id, code: r.code, timedOut: r.timedOut, ms: r.ms });
      });
      return json(res, 202, { id, cwd: proj.root });
    }

    const shellCancel = url.pathname.match(/^\/api\/shell\/([\w-]+)\/cancel$/);
    if (req.method === 'POST' && shellCancel) {
      shellRuns.get(shellCancel[1])?.();
      return json(res, 200, { ok: true });
    }

    // ---------------------------------------------------------------- git
    // Só roda dentro do project.root, com argumentos fixos (sem shell).
    if (url.pathname.startsWith('/api/git/')) {
      const pid = req.method === 'GET' ? (url.searchParams.get('projectId') ?? undefined) : undefined;
      const body = req.method === 'GET' ? {} : await readBody(req).catch(() => ({}));
      const proj = projectById(pid ?? body?.projectId);
      const git = (args: string[], timeoutMs = 20_000) =>
        execOnce('git', args, { cwd: proj.root, timeoutMs });

      const inside = await git(['rev-parse', '--is-inside-work-tree']);
      if (inside.code !== 0) return json(res, 200, { repo: false, root: proj.root });

      if (req.method === 'GET' && url.pathname === '/api/git/status') {
        const [br, st, ab] = await Promise.all([
          git(['rev-parse', '--abbrev-ref', 'HEAD']),
          git(['status', '--porcelain=v1', '-uall']),
          git(['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']),
        ]);
        let ahead = 0;
        let behind = 0;
        if (ab.code === 0) {
          const [a, b] = ab.stdout.split(/\s+/).map(Number);
          ahead = Number.isFinite(a) ? a : 0;
          behind = Number.isFinite(b) ? b : 0;
        }
        const files = st.stdout.split('\n').filter(Boolean).map((line) => {
          const index = line[0] ?? ' ';
          const work = line[1] ?? ' ';
          return {
            path: line.slice(3).replace(/^"(.*)"$/, '$1'),
            index,
            work,
            staged: index !== ' ' && index !== '?',
            untracked: index === '?',
          };
        });
        return json(res, 200, {
          repo: true, root: proj.root, branch: br.stdout || '?',
          ahead, behind, files,
          clean: files.length === 0,
        });
      }

      if (req.method === 'GET' && url.pathname === '/api/git/log') {
        const log = await git(['log', '--oneline', '--decorate', '-n', '12']);
        return json(res, 200, { log: log.stdout ? log.stdout.split('\n') : [] });
      }

      if (req.method === 'POST' && url.pathname === '/api/git/stage') {
        const paths = gitPaths(body?.paths);
        if (paths === null) return json(res, 400, { error: 'caminho inválido' });
        const r = paths.length ? await git(['add', '--', ...paths]) : await git(['add', '-A']);
        return json(res, r.code === 0 ? 200 : 400, { ok: r.code === 0, detail: r.stderr || r.stdout });
      }

      if (req.method === 'POST' && url.pathname === '/api/git/unstage') {
        const paths = gitPaths(body?.paths);
        if (paths === null) return json(res, 400, { error: 'caminho inválido' });
        const r = paths.length
          ? await git(['restore', '--staged', '--', ...paths])
          : await git(['restore', '--staged', '.']);
        return json(res, r.code === 0 ? 200 : 400, { ok: r.code === 0, detail: r.stderr || r.stdout });
      }

      if (req.method === 'POST' && url.pathname === '/api/git/commit') {
        const message = String(body?.message ?? '').trim().slice(0, 2000);
        if (!message) return json(res, 400, { error: 'mensagem obrigatória' });
        const paths = gitPaths(body?.paths);
        if (paths === null) return json(res, 400, { error: 'caminho inválido' });
        const add = paths.length ? await git(['add', '--', ...paths]) : await git(['add', '-A']);
        if (add.code !== 0) return json(res, 400, { ok: false, error: add.stderr || 'git add falhou' });
        const c = await git(['commit', '-m', message]);
        return json(res, c.code === 0 ? 200 : 400, {
          ok: c.code === 0,
          stdout: c.stdout.slice(0, 2000),
          error: c.code === 0 ? undefined : (c.stderr || c.stdout).slice(0, 2000),
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/git/push') {
        const p = await git(['push'], 60_000);
        return json(res, p.code === 0 ? 200 : 400, {
          ok: p.code === 0,
          detail: (p.stdout || p.stderr).slice(0, 2000),
        });
      }

      return json(res, 404, { error: 'rota git desconhecida' });
    }

    if (req.method === 'GET' && url.pathname === '/api/threads') {
      const pid = url.searchParams.get('projectId');
      const list = threads.filter((t) => !pid || (t.projectId ?? cfg.projects[0].id) === pid);
      return json(res, 200, {
        threads: list.slice(-40).reverse().map((t) => ({
          id: t.id, title: t.title, createdAt: t.createdAt, projectId: t.projectId,
          count: t.messages.length, pinned: Boolean(t.pinned), archived: Boolean(t.archived),
        })),
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/threads') {
      const body = await readBody(req).catch(() => ({}));
      const pid = projectById(body?.projectId).id;
      const t: Thread = {
        id: randomUUID(),
        title: (body?.title ?? 'Nova conversa').slice(0, 60),
        createdAt: Date.now(),
        projectId: pid,
        messages: [],
      };
      threads.push(t);
      saveThreads();
      broadcast({ type: 'thread.created', thread: { id: t.id, title: t.title, createdAt: t.createdAt, projectId: pid, count: 0 } });
      return json(res, 201, t);
    }

    const threadMatch = url.pathname.match(/^\/api\/threads\/([\w-]+)$/);
    const exportMatch = url.pathname.match(/^\/api\/threads\/([\w-]+)\/export$/);
    if (req.method === 'GET' && exportMatch) {
      const t = threads.find((x) => x.id === exportMatch[1]);
      if (!t) return json(res, 404, { error: 'thread inexistente' });
      const slug = t.title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'conversa';
      res.writeHead(200, {
        'content-type': 'text/markdown; charset=utf-8',
        'content-disposition': `attachment; filename="${slug}.md"`,
        'cache-control': 'no-store',
      });
      return res.end(threadMarkdown(t));
    }
    if (req.method === 'PATCH' && threadMatch) {
      const body = await readBody(req).catch(() => ({}));
      const t = threads.find((x) => x.id === threadMatch[1]);
      if (!t) return json(res, 404, { error: 'thread inexistente' });

      if (typeof body?.pinned === 'boolean') t.pinned = body.pinned;
      if (typeof body?.archived === 'boolean') t.archived = body.archived;

      const title = typeof body?.title === 'string'
        ? body.title.trim().replace(/\s+/g, ' ').slice(0, 80)
        : undefined;
      if (title !== undefined) {
        if (!title) return json(res, 400, { error: 'título vazio' });
        t.title = title;
      }
      if (title === undefined && typeof body?.pinned !== 'boolean' && typeof body?.archived !== 'boolean') {
        return json(res, 400, { error: 'nada para mudar' });
      }

      saveThreads();
      broadcast({
        type: 'thread.updated', threadId: t.id, title: t.title,
        pinned: Boolean(t.pinned), archived: Boolean(t.archived),
      });
      return json(res, 200, { ok: true, title: t.title, pinned: Boolean(t.pinned), archived: Boolean(t.archived) });
    }

    if (req.method === 'DELETE' && threadMatch) {
      const i = threads.findIndex((x) => x.id === threadMatch[1]);
      if (i < 0) return json(res, 404, { error: 'thread inexistente' });
      threads.splice(i, 1);
      saveThreads();
      broadcast({ type: 'thread.deleted', threadId: threadMatch[1] });
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/projects') {
      const body = await readBody(req).catch(() => ({}));
      const name = String(body?.name ?? '').trim().slice(0, 40);
      if (!name) return json(res, 400, { error: 'nome obrigatório' });

      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)
        || `p${cfg.projects.length + 1}`;
      if (cfg.projects.some((p) => p.id === id)) return json(res, 409, { error: 'já existe um projeto com esse id' });

      const rawRoot = String(body?.root ?? '').trim();
      const root = rawRoot ? resolve(rawRoot) : join(REPO_ROOT, 'sandbox', id);
      try {
        mkdirSync(root, { recursive: true });
      } catch (e) {
        return json(res, 400, { error: `não consegui criar a pasta: ${(e as Error).message}` });
      }

      const entry = { id, name, root, baseBranch: 'main' };
      cfg.projects.push(entry);

      const w = new Workspace({ root, worktreesDir: join(STATE, 'worktrees', id), baseBranch: 'main' });
      workspaces.set(id, w);
      repoModeById.set(id, await w.isRepo());

      const file = join(REPO_ROOT, 'hub.config.json');
      const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      // preserva campos por projeto (watch, etc.): o upsert não pode apagar config
      const prev = new Map<string, Record<string, unknown>>(
        (Array.isArray(raw.projects) ? raw.projects : []).map((p: any) => [String(p?.id), p]),
      );
      raw.projects = cfg.projects.map(({ id: pid, name: pname, root: proot, baseBranch }) => ({
        ...(prev.get(pid) ?? {}), id: pid, name: pname, root: proot, baseBranch,
      }));
      saveConfig(raw);

      return json(res, 201, { ok: true, project: { ...entry, repoMode: repoModeById.get(id) ?? false } });
    }

    if (req.method === 'GET' && threadMatch) {
      const t = threads.find((x) => x.id === threadMatch[1]);
      if (!t) return json(res, 404, { error: 'thread inexistente' });
      return json(res, 200, t);
    }

    if (req.method === 'GET' && url.pathname === '/api/tasks') {
      const pid = url.searchParams.get('projectId') ?? undefined;
      return json(res, 200, {
        tasks: tasksSnapshot(pid),
        repoMode: repoModeById.get(projectById(pid).id) ?? false,
      });
    }

    const filesMatch = url.pathname.match(/^\/api\/tasks\/([\w-]+)\/files$/);
    if (req.method === 'GET' && filesMatch) {
      const task = tasks.find((t) => t.id === filesMatch[1]);
      if (!task) return json(res, 404, { error: 'task inexistente' });
      const w = workspaces.get(projectById(task.projectId).id)!;
      const patch = await w.diffText(task.dir, task.base);
      const files = splitPatch(patch);
      const only = url.searchParams.get('path');
      if (only) {
        const hit = files.find((f) => f.path === only);
        if (!hit) return json(res, 404, { error: 'arquivo fora do patch' });
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        return res.end(hit.patch);
      }
      return json(res, 200, {
        files: files.map(({ path, add, del }) => ({ path, add, del })),
        total: { files: files.length, add: files.reduce((s, f) => s + f.add, 0), del: files.reduce((s, f) => s + f.del, 0) },
      });
    }

    const diffMatch = url.pathname.match(/^\/api\/tasks\/([\w-]+)\/diff$/);
    if (req.method === 'GET' && diffMatch) {
      const task = tasks.find((t) => t.id === diffMatch[1]);
      if (!task) return json(res, 404, { error: 'task inexistente' });
      const w = workspaces.get(projectById(task.projectId).id)!;
      const patch = await w.diffText(task.dir, task.base);
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end(patch || '(sem mudanças ainda)');
    }

    // PR a partir da branch do worktree: push + gh pr create
    const prMatch = url.pathname.match(/^\/api\/tasks\/([\w-]+)\/pr$/);
    if (req.method === 'POST' && prMatch) {
      const task = tasks.find((t) => t.id === prMatch[1]);
      if (!task) return json(res, 404, { error: 'task inexistente' });
      if (!task.diff?.files) return json(res, 400, { error: 'a task não tem mudanças para propor' });

      const proj = projectById(task.projectId);
      const body = await readBody(req).catch(() => ({}));
      const title = String(body?.title ?? '').trim().slice(0, 200)
        || (task.prompt ?? '').trim().replace(/\s+/g, ' ').slice(0, 120)
        || `hub: ${task.kind}`;
      const text = String(body?.body ?? '').trim().slice(0, 20_000)
        || `${(task.prompt ?? '').slice(0, 2000)}\n\n---\ngerado pelo HUB · agente \`${task.agentId}\` · task \`${task.id}\``;
      const base = String(body?.base ?? proj.baseBranch ?? 'main').trim();

      const repo = await execOnce('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { cwd: proj.root });
      if (repo.code !== 0) return json(res, 400, { error: 'este projeto não tem repositório do GitHub' });

      // o worktree tem mudanças soltas: vira commit na branch antes de subir
      const w = workspaces.get(proj.id)!;
      await w.commitTask(task.dir, `${title}\n\nvia HUB · agente ${task.agentId} · task ${task.id}`);

      const ahead = await execOnce('git', ['rev-list', '--count', `${task.base}..${task.branch}`], { cwd: proj.root });
      if (ahead.code !== 0 || Number(ahead.stdout) === 0) {
        return json(res, 400, { error: 'a branch do worktree não tem commits próprios' });
      }

      const push = await execOnce('git', ['push', '-u', 'origin', task.branch], { cwd: proj.root, timeoutMs: 90_000 });
      if (push.code !== 0) {
        return json(res, 400, { error: `push falhou: ${(push.stderr || push.stdout).slice(0, 400)}` });
      }

      const pr = await execOnce('gh', [
        'pr', 'create',
        '--head', task.branch,
        '--base', base,
        '--title', title,
        '--body', text,
      ], { cwd: proj.root, timeoutMs: 90_000 });

      if (pr.code !== 0) {
        const out = (pr.stderr || pr.stdout).slice(0, 600);
        // PR já existe para essa branch? devolve o link em vez de erro seco
        const existing = await execOnce('gh', ['pr', 'view', task.branch, '--json', 'url', '--jq', '.url'], { cwd: proj.root });
        if (existing.code === 0 && existing.stdout) {
          const url = existing.stdout.trim();
          task.prUrl = url;
          task.prNumber = Number((url.match(/\/pull\/(\d+)/) ?? [])[1]) || undefined;
          task.prState = 'OPEN';
          task.prCheckedAt = Date.now();
          saveTasks();
          broadcastTasks();
          return json(res, 200, {
            ok: true, url, existing: true,
            repo: repo.stdout, branch: task.branch, base,
          });
        }
        return json(res, 400, { ok: false, error: out });
      }

      const url = pr.stdout.trim();
      task.prUrl = url;
      task.prNumber = Number((url.match(/\/pull\/(\d+)/) ?? [])[1]) || undefined;
      task.prState = 'OPEN';
      task.prCheckedAt = Date.now();
      saveTasks();
      broadcastTasks();
      return json(res, 200, { ok: true, url, repo: repo.stdout, branch: task.branch, base });
    }

    // ------------------------------------------------ canal entre agentes
    // Cada task tem um SHARED.md no worktree: recruta escreve, maestro lê, e o
    // dono vê tudo no card. Documento, não mensagem — sobrevive ao restart.
    const sayMatch = url.pathname.match(/^\/api\/tasks\/([\w-]+)\/say$/);
    if (req.method === 'POST' && sayMatch) {
      const task = tasks.find((t) => t.id === sayMatch[1]);
      if (!task) return json(res, 404, { error: 'task inexistente' });
      const body = await readBody(req).catch(() => ({}));
      const texto = String(body?.texto ?? '').trim().slice(0, 2000);
      if (!texto) return json(res, 400, { error: 'texto vazio' });

      const de = String(body?.de ?? 'agente');
      const linha = `\n## ${new Date().toISOString()} · ${de}\n${texto}\n`;
      try {
        appendFileSync(join(task.dir, 'SHARED.md'), linha, 'utf8');
      } catch (e) {
        return json(res, 500, { error: `não consegui escrever SHARED.md: ${(e as Error).message}` });
      }
      broadcast({ type: 'say', taskId: task.id, de, texto, ts: Date.now() });
      return json(res, 200, { ok: true, taskId: task.id });
    }

    // maestro pede decisão do dono: a task acende o ponto de atenção
    if (req.method === 'POST' && url.pathname === '/api/ask') {
      const body = await readBody(req).catch(() => ({}));
      const pergunta = String(body?.pergunta ?? '').trim().slice(0, 2000);
      if (!pergunta) return json(res, 400, { error: 'pergunta vazia' });

      const rq = body?.requestId ? requests.get(String(body.requestId)) : undefined;
      const task = rq?.taskId ? tasks.find((t) => t.id === rq.taskId) : undefined;
      if (task) {
        task.precisaVoce = true;
        task.pergunta = pergunta;
        saveTasks();
      }
      broadcast({
        type: 'ask',
        taskId: task?.id,
        requestId: body?.requestId,
        threadId: rq?.id ? threads.find((t) => t.messages.some((m) => m.runId))?.id : undefined,
        pergunta,
        ts: Date.now(),
      });
      return json(res, 202, { ok: true, taskId: task?.id });
    }

    // definição do maestro pelo dono (cabeça + modelo + esforço + time)
    if (req.method === 'POST' && url.pathname === '/api/project/maestro') {
      const body = await readBody(req).catch(() => ({}));
      const proj = projectById(String(body?.projectId ?? '') || undefined);

      if (body?.agentId && !cfg.agents.some((a) => a.id === body.agentId)) {
        return json(res, 400, { error: `agente inexistente: ${body.agentId}` });
      }
      const time = Array.isArray(body?.team) ? body.team.filter((id: string) => cfg.agents.some((a) => a.id === id)) : [];

      proj.orchestrator = body?.agentId
        ? { agentId: String(body.agentId), model: body?.model ? String(body.model) : undefined, effort: body?.effort ? String(body.effort) : undefined }
        : undefined;
      proj.team = time.length ? time : undefined;

      const entry = cfg.projects.find((p) => p.id === proj.id);
      if (entry) {
        entry.orchestrator = proj.orchestrator;
        entry.team = proj.team;
      }
      // grava no arquivo base (projetos não vivem no config local)
      try {
        const file = join(REPO_ROOT, 'hub.config.json');
        const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        const alvo = (raw.projects ?? []).find((p: any) => p.id === proj.id);
        if (alvo) {
          if (proj.orchestrator) alvo.orchestrator = proj.orchestrator; else delete alvo.orchestrator;
          if (proj.team?.length) alvo.team = proj.team; else delete alvo.team;
          saveConfig(raw);
        }
      } catch (e) {
        return json(res, 500, { error: `não consegui gravar a config: ${(e as Error).message}` });
      }
      capsCache.delete(proj.id);
      broadcast({ type: 'team', projectId: proj.id, orchestrator: proj.orchestrator ?? null, team: proj.team ?? [] });
      return json(res, 200, { ok: true, project: proj.id, orchestrator: proj.orchestrator ?? null, team: proj.team ?? [] });
    }

    // capacidades medidas agora (o maestro consulta antes de decidir)
    if (req.method === 'GET' && url.pathname === '/api/capabilities') {
      const proj = projectById(url.searchParams.get('projectId') ?? undefined);
      const fresh = url.searchParams.get('fresh') === '1';
      return json(res, 200, { ok: true, project: proj.id, measuredAt: Date.now(), agents: await capabilities(proj, fresh) });
    }

    // pré-voo do landing (conflito com a base, não commitado, commits à frente)
    const landingMatch = url.pathname.match(/^\/api\/tasks\/([\w-]+)\/landing$/);
    if (req.method === 'GET' && landingMatch) {
      const task = tasks.find((t) => t.id === landingMatch[1]);
      if (!task) return json(res, 404, { error: 'task inexistente' });
      return json(res, 200, await landingPreview(task));
    }

    // retomar a mesma sessão do agente: reusa a task e o sessionKey
    const retryMatch = url.pathname.match(/^\/api\/tasks\/([\w-]+)\/retry$/);
    if (req.method === 'POST' && retryMatch) {
      const task = tasks.find((t) => t.id === retryMatch[1]);
      if (!task) return json(res, 404, { error: 'task inexistente' });

      const proj = projectById(task.projectId);
      const pre = await landingPreview(task);
      if (pre.conflitos.length) {
        return json(res, 409, { error: `a branch conflita com ${pre.base}`, conflitos: pre.conflitos });
      }

      const novo = randomUUID().slice(0, 8);
      requests.set(novo, {
        id: novo, state: 'running', startedAt: Date.now(), depth: 0, rootId: novo,
        taskId: task.id, agentId: task.agentId, sig: delegationSignature(task.prompt, task.agentId),
        role: task.role, budgetMax: task.budgetMax, root: proj.id,
      } as RequestRec);

      task.state = 'running';
      task.interrompida = false;
      saveTasks();
      broadcastTasks();

      void executeRun({
        prompt: task.prompt, agentId: task.agentId, projectId: task.projectId,
        requestId: novo, kind: task.kind, role: task.role, budgetMax: task.budgetMax,
        threadId: task.threadId, echo: false,
        // mesma sessão: o agente retoma o contexto em vez de começar do zero
        retryTaskId: task.id,
      } as Parameters<typeof executeRun>[0]).catch((e: Error) => {
        const r = requests.get(novo);
        if (r) { r.state = 'done'; r.ok = false; r.reason = 'error'; r.text = e.message; r.endedAt = Date.now(); }
        broadcast({ type: 'warn', kind: 'retry_falhou', message: e.message });
      });

      return json(res, 202, { ok: true, requestId: novo, taskId: task.id, mesmasesao: true });
    }

    const actionMatch = url.pathname.match(/^\/api\/tasks\/([\w-]+)\/(apply|reject)$/);
    if (req.method === 'POST' && actionMatch) {
      const [, id, action] = actionMatch;
      const r = action === 'apply' ? await applyTask(id) : await rejectTask(id);
      // 404 para task que não existe, 409 para estado que impede a ação
      const code = r.ok ? 200 : /inexistente/i.test(r.message) ? 404 : 409;
      return json(res, code, r);
    }

    if (req.method === 'POST' && url.pathname === '/api/quota') {
      try {
        const results = await refreshQuotas();
        return json(res, 200, { ok: true, results });
      } catch (e) {
        return json(res, 500, { ok: false, error: (e as Error).message });
      }
    }

    // abre a janela de login oficial do CLI (o OAuth acontece no navegador)
    const loginMatch = url.pathname.match(/^\/api\/accounts\/([\w-]+)\/login$/);
    if (req.method === 'POST' && loginMatch) {
      const agent = cfg.agents.find((a) => a.id === loginMatch[1]);
      if (!agent) return json(res, 404, { error: 'agente inexistente' });
      if (agent.kind === 'deepseek') return json(res, 400, { error: 'DeepSeek usa chave em .env, não login' });

      const dir = agent.profileDir ?? REPO_ROOT;
      const cmd = agent.kind === 'claude'
        ? `set "CLAUDE_CONFIG_DIR=${dir}" && claude`
        : agent.kind === 'codex'
          ? `set "CODEX_HOME=${dir}" && codex login`
          : `set "USERPROFILE=${dir}" && set "HOME=${dir}" && agy`;

      try {
        const child = spawn('wt.exe', ['-d', dir, 'cmd.exe', '/k', cmd], {
          detached: true, stdio: 'ignore', windowsHide: false,
        });
        child.unref();
        return json(res, 200, { ok: true, command: cmd });
      } catch (e) {
        return json(res, 500, { ok: false, error: (e as Error).message });
      }
    }

    if (req.method === 'PUT' && url.pathname === '/api/policy') {
      try {
        const body = await readBody(req);
        const mode = body?.mode === 'sequence' ? 'sequence' : 'auto';
        const sequence = Array.isArray(body?.sequence)
          ? body.sequence.filter((s: any) => s && typeof s.agent === 'string').map((s: any) => ({
              agent: s.agent,
              model: typeof s.model === 'string' && s.model ? s.model : undefined,
              effort: ['low', 'medium', 'high', 'max'].includes(s.effort) ? s.effort : undefined,
            }))
          : [];

        cfg.policy = { mode, sequence };

        const file = join(REPO_ROOT, 'hub.config.json');
        const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        raw.policy = cfg.policy;
        saveConfig(raw);

        broadcastAgents();
        return json(res, 200, { ok: true, policy: cfg.policy });
      } catch (e) {
        return json(res, 500, { ok: false, error: (e as Error).message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/budget') {
      try {
        const body = await readBody(req);
        const dailyUsd = Math.max(0, Math.min(10_000, Number(body?.dailyUsd) || 0));
        cfg.budget = { dailyUsd };
        const file = join(REPO_ROOT, 'hub.config.json');
        const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        raw.budget = { dailyUsd };
        saveConfig(raw);
        return json(res, 200, { ok: true, dailyUsd });
      } catch (e) {
        return json(res, 500, { ok: false, error: (e as Error).message });
      }
    }

    // contexto de outro projeto: a "porta" para o agente puxar conhecimento
    const ctxMatch = url.pathname.match(/^\/api\/projects\/([\w-]+)\/context$/);
    if (req.method === 'GET' && ctxMatch) {
      const proj = projectById(ctxMatch[1]);
      const readIf = (f: string) => {
        const p = join(proj.root, f);
        return existsSync(p) ? readFileSync(p, 'utf8').slice(0, 6000) : '';
      };
      const context = readIf('CONTEXT.md') || readIf('AGENTS.md') || readIf('CLAUDE.md') || readIf('README.md');
      return json(res, 200, {
        project: { id: proj.id, name: proj.name, root: proj.root },
        context,
        decisions: readIf('decisions.md'),
        tasks: tasks.filter((t) => t.projectId === proj.id).slice(-8).map((t) => ({ prompt: t.prompt, state: t.state, agentId: t.agentId })),
        threads: threads.filter((t) => t.projectId === proj.id).slice(-8).map((t) => t.title),
      });
    }

    const logoutMatch = url.pathname.match(/^\/api\/accounts\/([\w-]+)\/logout$/);
    if (req.method === 'POST' && logoutMatch) {
      const agent = cfg.agents.find((a) => a.id === logoutMatch[1]);
      if (!agent) return json(res, 404, { error: 'agente inexistente' });
      if (agent.kind === 'deepseek') return json(res, 400, { error: 'DeepSeek não tem sessão' });

      let bin: string | undefined;
      let args: string[] = [];
      let env: Record<string, string> | undefined;

      if (agent.kind === 'claude') {
        bin = 'claude';
        args = ['-p', '/logout'];
        env = agent.profileDir ? { CLAUDE_CONFIG_DIR: agent.profileDir } : undefined;
      } else if (agent.kind === 'codex') {
        const base = join(process.env.LOCALAPPDATA ?? '', 'OpenAI', 'Codex', 'bin');
        try {
          const dirs = await readdir(base);
          bin = dirs.map((d) => join(base, d, 'codex.exe')).find((p) => existsSync(p));
        } catch { /* sem binário */ }
        args = ['logout'];
        env = agent.profileDir ? { CODEX_HOME: agent.profileDir } : undefined;
      } else {
        bin = join(REPO_ROOT, 'tools', 'agy', 'agy.exe');
        args = ['-p', '/logout'];
        env = { USERPROFILE: agent.profileDir ?? REPO_ROOT, HOME: agent.profileDir ?? REPO_ROOT };
      }

      if (!bin) return json(res, 500, { error: 'binário não encontrado' });

      const r = await execOnce(bin, args, { timeoutMs: 30_000, env });
      return json(res, 200, {
        ok: r.code === 0,
        output: (r.stdout || r.stderr || '').slice(0, 400),
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/login') {
      // abre a janela oficial de login de um agente
      const body = await readBody(req).catch(() => ({}));
      const agent = cfg.agents.find((a) => a.id === body?.agentId);
      if (!agent) return json(res, 404, { error: 'agente inexistente' });
      if (agent.kind === 'deepseek') return json(res, 400, { error: 'DeepSeek usa chave em .env' });
      const dir = agent.profileDir ?? REPO_ROOT;
      const cmd = agent.kind === 'claude'
        ? `set "CLAUDE_CONFIG_DIR=${dir}" && claude`
        : agent.kind === 'codex'
          ? `set "CODEX_HOME=${dir}" && codex login`
          : `set "USERPROFILE=${dir}" && set "HOME=${dir}" && agy`;
      try {
        spawn('wt.exe', ['-d', dir, 'cmd.exe', '/k', cmd], { detached: true, stdio: 'ignore' }).unref();
        return json(res, 200, { ok: true });
      } catch (e) {
        return json(res, 500, { ok: false, error: (e as Error).message });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/net') {
      // o token só sai para o loopback (na LAN quem lê já está autenticado;
      // mesmo assim não devolvemos a credencial para o navegador do celular)
      const local = isLoopback(clientIp(req));
      return json(res, 200, {
        host: HOST,
        port: PORT,
        remote: REMOTE,
        isRemote: !local,
        readOnly: Boolean(cfg.remote?.readOnly),
        urls: REMOTE
          ? orderedLan().map((i) => ({ url: `http://${i.address}:${PORT}`, name: i.name }))
          : [],
        token: REMOTE && local ? TOKEN : undefined,
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/remote-mode') {
      const body = await readBody(req).catch(() => ({}));
      const readOnly = Boolean(body?.readOnly);
      cfg.remote = { readOnly };
      const file = join(REPO_ROOT, 'hub.config.json');
      const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      raw.remote = { readOnly };
      saveConfig(raw);
      return json(res, 200, { ok: true, readOnly });
    }

    // --------------------------------------------------------------- diagnóstico
    if (url.pathname.startsWith('/api/diagnostics')) {
      if (req.method === 'GET' && url.pathname === '/api/diagnostics') {
        let errorsBytes = 0;
        let errorsLines = 0;
        try {
          errorsBytes = statSync(ERRORS_FILE).size;
          errorsLines = readFileSync(ERRORS_FILE, 'utf8').split('\n').filter(Boolean).length;
        } catch { /* sem arquivo ainda */ }

        return json(res, 200, {
          ok: true,
          uptimeSec: Math.round(process.uptime()),
          node: process.version,
          pid: process.pid,
          memoria: {
            rssMb: Math.round(process.memoryUsage().rss / 1048576),
            heapMb: Math.round(process.memoryUsage().heapUsed / 1048576),
          },
          erros: {
            arquivoBytes: errorsBytes,
            arquivoLinhas: errorsLines,
            rotMaxBytes: ERRORS_MAX_BYTES,
            rotMaxLinhas: ERRORS_MAX_LINES,
            totalSessao: errRecent.length,
            ultimaHora: errRecent.filter((e) => Date.now() - e.ts < 3_600_000).length,
          },
          contadores: [...errAgg.entries()]
            .map(([sig, v]) => ({ sig: redact(sig), n: v.n, primeira: v.first, ultima: v.last }))
            .sort((a, b) => b.ultima - a.ultima)
            .slice(0, 15),
          recentes: errRecent.slice(-20).reverse(),
          pecas: {
            sse: clients.size,
            shell: Boolean(shellSession),
            tasks: { rodando: tasks.filter((t) => t.state === 'running').length, total: tasks.length },
            watcher: cfg.projects.map((p) => ({ id: p.id, enabled: watchFor(p).enabled })),
            orcamento: budgetStatus(),
            debug: process.env.HUB_DEBUG === '1',
            ciclo: process.env.HUB_LIFECYCLE === 'app' ? 'app (encerra ao fechar a janela)' : 'manual',
          },
        });
      }

      // erro vindo do navegador: no máximo 6 por assinatura por minuto
      if (req.method === 'POST' && url.pathname === '/api/diagnostics/client') {
        const body = await readBody(req).catch(() => ({}));
        const mensagem = String(body?.mensagem ?? '').slice(0, 400);
        if (!mensagem) return json(res, 400, { error: 'mensagem obrigatória' });

        const sig = `${body?.rota ?? ''}|${mensagem.slice(0, 80)}`;
        const now = Date.now();
        const rec = CLIENT_HITS.get(sig);
        if (rec && rec.resetAt > now && rec.n >= 6) {
          return json(res, 429, { ok: false, error: 'muitos erros iguais; agregado' });
        }
        CLIENT_HITS.set(sig, { n: (rec && rec.resetAt > now ? rec.n : 0) + 1, resetAt: now + 60_000 });

        logError({ origem: 'cliente', rota: String(body?.rota ?? '/'), mensagem, stack: body?.stack });
        return json(res, 202, { ok: true });
      }

      // sonda de teste: só existe com HUB_DEBUG=1, para provar que a rota registra e o hub sobrevive
      if (req.method === 'POST' && url.pathname === '/api/diagnostics/probe') {
        if (process.env.HUB_DEBUG !== '1') return json(res, 404, { error: 'rota desconhecida' });
        throw new Error('erro de sonda (HUB_DEBUG)');
      }

      return json(res, 404, { error: 'rota de diagnóstico desconhecida' });
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return json(res, 200, {
        ok: true, port: PORT, agents: cfg.agents.length,
        projects: cfg.projects.map((p) => ({ id: p.id, repoMode: repoModeById.get(p.id) ?? false })),
      });
    }

    if (req.method === 'GET') return serveStatic(res, url.pathname);

    return json(res, 404, { error: 'rota desconhecida' });
  } catch (e) {
    const err = e as Error;
    const msg = err.message ?? 'erro';
    // corpo grande / JSON quebrado são erro do cliente, não do servidor
    const code = /body grande demais/.test(msg) ? 413 : /JSON/i.test(msg) ? 400 : 500;
    if (code === 500) logError({ origem: 'rota', rota: new URL(req.url ?? '/', 'http://x').pathname, mensagem: msg, stack: err.stack });
    // drena o que sobrou do corpo: sem isso o cliente vê reset em vez do erro
    try { req.resume(); } catch { /* já consumido */ }
    return json(res, code, { error: msg });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`hubd ouvindo em http://${HOST}:${PORT}`);
  if (REMOTE) {
    console.log('acesso remoto LIGADO — token obrigatório fora desta máquina');
    for (const i of orderedLan()) console.log(`  celular (${i.name}): http://${i.address}:${PORT}/?t=${TOKEN}`);
    console.log('  (o mesmo link está no botão "remoto" da UI; token em state/token.txt)');
    console.log('  para desligar: HUB_HOST=127.0.0.1 (ou omitir a variável)');
  } else {
    console.log('acesso remoto desligado (só esta máquina) — HUB_HOST=0.0.0.0 liga com token');
  }
  console.log(`projetos: ${cfg.projects.map((p) => `${p.id}${repoModeById.get(p.id) ? ' (git)' : ''}`).join(', ')}`);
  console.log(`agentes: ${cfg.agents.map((a) => a.id).join(', ')}`);
  broadcastAgents();
  const recovery = quota.nextRecovery();
  if (recovery) console.log(`proxima recuperacao de cota: ${new Date(recovery).toLocaleString('pt-BR')}`);

  // sondagem inicial em background (não bloqueia o boot)
  setTimeout(() => { void refreshQuotas().catch(() => { /* opcional */ }); }, 1200);

  if (cfg.watch?.enabled) {
    console.log(`revisão automática LIGADA — CI de PR a cada ${cfg.watch.intervalSec}s, máx ${cfg.watch.maxPerHour}/h`);
  }
});

// watcher: checa o relógio a cada 15s; o intervalo de verdade é por projeto
setInterval(() => {
  if (!cfg.projects.some((p) => watchFor(p).enabled)) return;
  void watchTick().catch((e) => console.error('[watch]', (e as Error).message));
}, 15_000);

// erro que ninguém pegou: registra e continua de pé (um hub caído é pior que um
// hub com estado estranho — e o painel de diagnóstico mostra o que aconteceu)
process.on('unhandledRejection', (reason) => {
  const e = reason instanceof Error ? reason : new Error(String(reason));
  logError({ origem: 'server', mensagem: `unhandledRejection: ${e.message}`, stack: e.stack });
});
process.on('uncaughtException', (e) => {
  logError({ origem: 'server', mensagem: `uncaughtException: ${e.message}`, stack: e.stack });
});

/** Encerra o hub com limpeza (SSE, shell, sessões) antes de sair. */
function shutdown(code: number, motivo: string): void {
  console.log(`\n[hub] encerrando (${motivo})`);
  try { server.close(); } catch { /* noop */ }
  if (shellSession) killTree(shellSession.child.pid);
  killAllSessions();
  releaseLock();
  setTimeout(() => process.exit(code), 300);
}

// encerramento limpo: fecha SSE, mata sessões persistentes e processos filhos
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => shutdown(0, `${sig} recebido`));
}

// Modo app: o hub foi aberto pelo atalho do aplicativo, então ele vive enquanto
// a janela viver. Sem nenhum cliente SSE por 45s, encerra sozinho — fechar o app
// fecha o servidor e não sobra processo ocupando a máquina.
if (process.env.HUB_LIFECYCLE === 'app') {
  const GRACE_MS = 45_000;
  let idleDesde = Date.now();
  console.log('[hub] modo app: encerra sozinho quando a janela fechar (45s sem cliente)');
  setInterval(() => {
    if (clients.size > 0) { idleDesde = Date.now(); return; }
    if (Date.now() - idleDesde < GRACE_MS) return;
    shutdown(0, 'app fechado — nenhum cliente conectado');
  }, 5_000);
}

