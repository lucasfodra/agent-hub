// Regra de cota: qualquer janela zerada bloqueia, e fim de run não limpa isso.
//   node ops/test-quota.mjs
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QuotaStore } from '../packages/core/src/quota.ts';

const problemas = [];
const note = (ok, msg) => { if (!ok) problemas.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

const dir = mkdtempSync(join(tmpdir(), 'hub-quota-'));
const store = new QuotaStore(join(dir, 'quota.json'));
const HORA = 3_600_000;

try {
  const agora = Date.now();

  // 1. sessão de 5h esgotada + semana com folga → cooling (não ready)
  store.setPools('claude-1', [
    { pool: 'Sessão 5h', window: '5h', remainingPct: 0, resetsAt: agora + 2 * HORA },
    { pool: 'Semana', window: 'week', remainingPct: 72, resetsAt: agora + 6 * HORA },
  ]);
  note(store.get('claude-1')?.state === 'cooling', 'janela 5h zerada coloca em cooling');
  note(/5h esgotada/.test(store.get('claude-1')?.reason ?? ''), `motivo explica a janela (${store.get('claude-1')?.reason})`);
  note(store.isAvailable('claude-1') === false, 'conta em cooling não está disponível');
  note(Number(store.get('claude-1')?.until) === agora + 2 * HORA, 'until = reset da janela zerada');

  // 2. fim de run NÃO limpa o cooling
  store.setReady('claude-1', 1234);
  note(store.get('claude-1')?.state === 'cooling', 'setReady preserva cooling de janela zerada');
  note(store.isAvailable('claude-1') === false, 'continua indisponível depois do fim de run');

  // 3. janela zerada com reset no passado não bloqueia
  store.setPools('claude-2', [
    { pool: 'Sessão 5h', window: '5h', remainingPct: 0, resetsAt: agora - HORA },
  ]);
  note(store.get('claude-2')?.state !== 'cooling', 'reset que já passou libera a conta');

  // 4. todos os pools com folga → ready
  store.setPools('claude-3', [
    { pool: 'Sessão 5h', window: '5h', remainingPct: 40, resetsAt: agora + 3 * HORA },
  ]);
  note(store.get('claude-3')?.state === 'ready', 'com folga a conta fica ready');
  note(store.isAvailable('claude-3') === true, 'conta com folga está disponível');

  // 5. cooling vence com o tempo (prune)
  store.setPools('claude-4', [
    { pool: 'Sessão 5h', window: '5h', remainingPct: 0, resetsAt: agora - 1000 },
  ]);
  note(store.isAvailable('claude-4', undefined, agora) === true, 'cooling vencido volta a disponível');
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(problemas.length ? `\n${problemas.length} PROBLEMA(S):\n- ${problemas.join('\n- ')}` : '\ntudo certo');
process.exit(problemas.length ? 1 : 0);
