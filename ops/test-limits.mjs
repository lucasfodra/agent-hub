// Testa a política de delegação sem tocar em agente nenhum.
import { checkDelegation, delegationSignature, DEFAULT_POLICY as P } from '../packages/core/src/limits.ts';

const now = Date.parse('2026-10-25T20:00:00Z');
const base = { policy: P, runsInRoot: 1, siblings: 0, rootStartedAt: now - 60_000, now };

const casos = [
  { nome: 'raiz normal', c: { ...base, depth: 0 }, esperado: true },
  { nome: 'filho (depth 1)', c: { ...base, depth: 1 }, esperado: true },
  { nome: 'neto (depth 3, no limite)', c: { ...base, depth: 3 }, esperado: true },
  { nome: 'bisneto (depth 4)', c: { ...base, depth: 4 }, esperado: false, code: 'depth' },
  { nome: 'muitas runs na raiz', c: { ...base, depth: 1, runsInRoot: 12 }, esperado: false, code: 'runs' },
  { nome: 'fanout estourado', c: { ...base, depth: 1, siblings: 3 }, esperado: false, code: 'fanout' },
  { nome: 'arvore velha (61 min)', c: { ...base, depth: 1, rootStartedAt: now - 61 * 60_000 }, esperado: false, code: 'wall' },
  { nome: 'delegacao repetida', c: { ...base, depth: 1, duplicate: true }, esperado: false, code: 'cycle' },
  { nome: 'auto-delegacao', c: { ...base, depth: 1, selfDelegation: true }, esperado: false, code: 'self' },
];

// assinatura ignora caixa, pontuação e espaços
const a = delegationSignature('  Crie um ARQUIVO notas.md  ', 'codex');
const b = delegationSignature('crie um arquivo notasmd', 'codex');
const c = delegationSignature('crie um arquivo notasmd', 'claude-2');
console.log(`signature igual (mesmo agente): ${a === b}`);
console.log(`signature diferente (outro agente): ${b !== c}`);

let falhas = 0;
for (const t of casos) {
  const v = checkDelegation(t.c);
  const passou = v.ok === t.esperado && (v.ok || v.code === t.code);
  if (!passou) falhas++;
  const detalhe = v.ok ? 'liberado' : `bloqueado [${v.code}] ${v.error.slice(0, 60)}…`;
  console.log(`${passou ? 'PASS' : 'FALHA'}  ${t.nome.padEnd(28)} ${detalhe}`);
}

console.log(`\n${casos.length - falhas}/${casos.length} casos ok`);
process.exit(falhas ? 1 : 0);
