// Estado de cota — a peça que permite "acabou o limite, troca sozinho".
//
// Lição do P0: cota é uma MATRIZ (conta × modelo), não um número por conta.
// Um 429 do gemini-4-argon não pode derrubar a conta inteira se o mesmo
// perfil ainda tem 61% no gemini-3.8-flash.
//
// Por isso o bloqueio é registrado por modelo (`blocked`), e só vira
// cooling de conta quando o próprio provedor diz que a conta acabou.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type AccountState = 'ready' | 'busy' | 'cooling' | 'exhausted';

export interface ModelPool {
  pool: string;
  window: string;
  remainingPct: number;
  resetsAt?: number;
}

export interface AccountRecord {
  id: string;
  state: AccountState;
  /** epoch ms em que a conta volta (só quando o bloqueio é da conta) */
  until?: number;
  reason?: string;
  lastUsedAt?: number;
  lastRunMs?: number;
  pools?: ModelPool[];
  /** saldo real em USD (DeepSeek) */
  balanceUsd?: number;
  /** consumo nativo por janela (Codex) */
  native?: { plan?: string; tokens5h?: number; tokens7d?: number };
  /** modelo -> epoch ms de liberação */
  blocked?: Record<string, number>;
}

interface FileShape {
  version: 1;
  accounts: Record<string, AccountRecord>;
}

export class QuotaStore {
  private accounts = new Map<string, AccountRecord>();
  private file: string;
  private saveTimer: NodeJS.Timeout | undefined;

  constructor(file: string) {
    this.file = file;
    this.load();
  }

  private load(): void {
    if (!existsSync(this.file)) return;
    try {
      const j = JSON.parse(readFileSync(this.file, 'utf8')) as FileShape;
      for (const [id, rec] of Object.entries(j.accounts ?? {})) this.accounts.set(id, rec);
    } catch { /* arquivo corrompido: recomeça */ }
    this.prune();
  }

  private save(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      mkdirSync(dirname(this.file), { recursive: true });
      const shape: FileShape = { version: 1, accounts: Object.fromEntries(this.accounts) };
      writeFileSync(this.file, JSON.stringify(shape, null, 2), 'utf8');
    }, 150);
  }

  private rec(id: string): AccountRecord {
    let r = this.accounts.get(id);
    if (!r) { r = { id, state: 'ready' }; this.accounts.set(id, r); }
    return r;
  }

  /** Libera o que venceu: cooling da conta e bloqueios por modelo. */
  prune(now = Date.now()): void {
    let dirty = false;
    for (const r of this.accounts.values()) {
      // trava órfã: se o processo morreu no meio, a conta não pode ficar presa em busy
      if (r.state === 'busy' && (r.lastUsedAt ?? 0) < now - 30 * 60_000) {
        r.state = 'ready';
        dirty = true;
      }
      if ((r.state === 'cooling' || r.state === 'exhausted') && r.until && r.until <= now) {
        r.state = 'ready';
        r.until = undefined;
        r.reason = undefined;
        dirty = true;
      }
      if (r.blocked) {
        for (const [model, until] of Object.entries(r.blocked)) {
          if (until <= now) { delete r.blocked[model]; dirty = true; }
        }
        if (!Object.keys(r.blocked).length) delete r.blocked;
      }
    }
    if (dirty) this.save();
  }

  /**
   * A conta atende? `model` é o modelo que seria usado nesta run.
   * Sem `model`, avalia só o estado da conta.
   */
  isAvailable(id: string, model?: string, now = Date.now()): boolean {
    this.prune(now);
    const r = this.accounts.get(id);
    if (!r) return true;
    if (r.state === 'busy') return false;
    if ((r.state === 'cooling' || r.state === 'exhausted') && (r.until ?? 0) > now) return false;
    if (model && r.blocked?.[model] && r.blocked[model] > now) return false;
    return true;
  }

  /** Modelo bloqueado nesta conta (para a UI explicar o pulo). */
  isModelBlocked(id: string, model?: string, now = Date.now()): boolean {
    if (!model) return false;
    const until = this.accounts.get(id)?.blocked?.[model];
    return Boolean(until && until > now);
  }

  /** Conta com pouca folga (qualquer pool abaixo do limite) — deve ser preterida. */
  isLow(id: string, threshold = 5, now = Date.now()): boolean {
    const r = this.accounts.get(id);
    if (!r?.pools?.length) return false;
    return r.pools.some((p) => p.remainingPct > 0 && p.remainingPct < threshold);
  }

  /**
   * Janela zerada que ainda não resetou. É o que impede a conta de rodar:
   * sem sessão de 5h não há run, mesmo com a semana sobrando.
   */
  private janelaZerada(r: AccountRecord, now = Date.now()): ModelPool | undefined {
    const zeradas = (r.pools ?? []).filter((p) => p.remainingPct <= 0 && (!p.resetsAt || p.resetsAt > now));
    return zeradas.find((p) => p.window === '5h') ?? zeradas[0];
  }

  setBusy(id: string): void {
    const r = this.rec(id);
    r.state = 'busy';
    r.lastUsedAt = Date.now();
    this.save();
  }

  /**
   * Fim de run: a conta volta a `ready` **só se** nenhuma janela estiver zerada.
   * Antes, qualquer run "limpava" o cooling vindo da sondagem, e o roteador
   * voltava a escolher uma conta sem cota de 5h.
   */
  setReady(id: string, lastRunMs?: number): void {
    const r = this.rec(id);
    const z = this.janelaZerada(r);

    if (z) {
      r.state = 'cooling';
      r.until = z.resetsAt;
      r.reason = `${z.pool} esgotada${z.resetsAt ? `, volta ${new Date(z.resetsAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}`;
    } else {
      r.state = 'ready';
      r.until = undefined;
      r.reason = undefined;
    }
    if (lastRunMs != null) r.lastRunMs = lastRunMs;
    r.lastUsedAt = Date.now();
    this.save();
  }

  /**
   * Erro de limite. Com `model`, bloqueia só aquele modelo e mantém a conta
   * disponível para os outros. Sem `model`, é a conta que está esgotada.
   */
  setLimit(id: string, resetAt: number | undefined, reason?: string, model?: string): void {
    const r = this.rec(id);
    const until = resetAt ?? Date.now() + 5 * 60 * 60_000;

    if (model) {
      r.blocked = { ...(r.blocked ?? {}), [model]: until };
      r.reason = `${model} bloqueado até ${new Date(until).toLocaleString('pt-BR')}`;
      // a run terminou: a conta volta a ficar livre para outros modelos
      r.state = 'ready';
    } else {
      r.state = 'exhausted';
      r.until = until;
      r.reason = reason ?? 'limite atingido';
    }
    this.save();
  }

  /** Sondagem oficial de saldo (DeepSeek). */
  setBalance(id: string, balanceUsd: number): void {
    const r = this.rec(id);
    r.balanceUsd = balanceUsd;
    this.save();
  }

  /** Consumo nativo lido dos logs do CLI (Codex). */
  setNative(id: string, native: { plan?: string; tokens5h?: number; tokens7d?: number }): void {
    const r = this.rec(id);
    r.native = native;
    this.save();
  }

  /**
   * Pools vindos da sondagem oficial. A conta fica em cooling quando **qualquer
   * janela** está zerada e ainda não resetou — não só quando todas zeram.
   *
   * Por que: Claude reporta `Sessão 5h: 100% used` e `Semana: 72%`. Antes, como
   * a semana tinha folga, a conta continuava "ready" e o roteador escolhia um
   * agente que ia falhar na hora com "limit reached". Agora a janela curta
   * manda: sem sessão de 5h não há run, mesmo com semana sobrando.
   */
  setPools(id: string, pools: ModelPool[]): void {
    const r = this.rec(id);
    r.pools = pools;

    const z = this.janelaZerada(r);
    if (z) {
      r.state = 'cooling';
      r.until = z.resetsAt;
      r.reason = `${z.pool} esgotada${z.resetsAt ? `, volta ${new Date(z.resetsAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}`;
    } else if (r.state === 'cooling') {
      r.state = 'ready';
      r.until = undefined;
      r.reason = undefined;
    }
    this.save();
  }

  get(id: string): AccountRecord | undefined {
    this.prune();
    return this.accounts.get(id);
  }

  snapshot(now = Date.now()): AccountRecord[] {
    this.prune(now);
    return [...this.accounts.values()];
  }

  nextRecovery(now = Date.now()): number | undefined {
    let min: number | undefined;
    for (const r of this.accounts.values()) {
      if (r.until && r.until > now && (!min || r.until < min)) min = r.until;
      for (const until of Object.values(r.blocked ?? {})) {
        if (until > now && (!min || until < min)) min = until;
      }
    }
    return min;
  }
}
