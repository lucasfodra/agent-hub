// Remove "você" duplicado em sequência — resíduo do bug do regenerar, que
// deixava duas perguntas iguais seguidas (a primeira sem resposta).
//   node ops/dedupe-threads.mjs          → só mostra o que faria
//   node ops/dedupe-threads.mjs --apply  → grava (rode o backup antes)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../packages/core/src/config.ts';

const FILE = join(REPO_ROOT, 'state', 'threads.json');
const apply = process.argv.includes('--apply');
const raw = JSON.parse(readFileSync(FILE, 'utf8'));
// formato atual: { schemaVersion, items }; antigo: array puro
const threads = Array.isArray(raw) ? raw : (raw.items ?? []);
const schemaVersion = Array.isArray(raw) ? 1 : (raw.schemaVersion ?? 1);

let total = 0;
for (const t of threads) {
  if (!Array.isArray(t.messages)) continue;
  const before = t.messages.length;
  const out = [];

  for (const m of t.messages) {
    const prev = out.at(-1);
    const sameAsk = prev && prev.role === 'user' && m.role === 'user'
      && (prev.text ?? '').trim() === (m.text ?? '').trim();
    if (sameAsk) {
      out[out.length - 1] = m; // fica a pergunta mais recente
      continue;
    }
    out.push(m);
  }

  const removed = before - out.length;
  if (!removed) continue;
  total += removed;
  console.log(`${t.title}: ${before} → ${out.length} (${removed} duplicada(s))`);
  t.messages = out;
}

if (!total) {
  console.log('nada para limpar');
} else if (apply) {
  writeFileSync(FILE, JSON.stringify({ schemaVersion, items: threads.slice(-30) }, null, 2), 'utf8');
  console.log(`\n${total} mensagem(ns) removida(s)`);
} else {
  console.log(`\n${total} mensagem(ns) seriam removidas (rode com --apply)`);
}
