// Reescreve o caminho raiz do projeto dentro do estado e do config.
//   node ops/move-root.mjs "./old-agent-hub" "./agent-hub"
// Mexe só em hub.config.json e state/*.json — e valida o JSON depois.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [oldRoot, newRoot] = process.argv.slice(2);
if (!oldRoot || !newRoot) {
  console.error('uso: node ops/move-root.mjs <raiz antiga> <raiz nova>');
  process.exit(1);
}

const esc = (p) => p.replace(/\\/g, '\\\\');
const pairs = [
  [esc(oldRoot), esc(newRoot)], // como aparece dentro de JSON ("C:\\Users\\...")
  [oldRoot, newRoot],           // texto puro
];

const targets = ['hub.config.json', ...readdirSync(join(ROOT, 'state'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => join('state', f))];

let total = 0;
for (const rel of targets) {
  const file = join(ROOT, rel);
  if (!existsSync(file)) continue;
  const before = readFileSync(file, 'utf8');
  let after = before;
  let hits = 0;
  for (const [from, to] of pairs) {
    hits += after.split(from).length - 1;
    after = after.split(from).join(to);
  }
  if (!hits) continue;
  if (rel.endsWith('.json')) JSON.parse(after); // não grava lixo
  writeFileSync(file, after, 'utf8');
  total += hits;
  console.log(`${rel}: ${hits} caminho(s)`);
}
console.log(total ? `${total} caminho(s) reescrito(s)` : 'nada para reescrever');
