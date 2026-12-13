// Salva o código no GitHub em um comando.
//   node ops/push.mjs "mensagem do commit"
// Sem mensagem, usa "wip <data>". Nada para commitar? Só empurra o que faltar.
import { execFileSync } from 'node:child_process';

const msg = process.argv.slice(2).join(' ').trim() || `wip ${new Date().toISOString()}`;
const git = (...args) => execFileSync('git', args, { stdio: 'inherit' });
const out = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

let branch = 'main';
try { branch = out('rev-parse', '--abbrev-ref', 'HEAD'); } catch { console.error('não é um repositório git'); process.exit(1); }

git('add', '-A');
const dirty = out('status', '--porcelain').length > 0;

if (dirty) git('commit', '-m', msg);
else console.log('nada para commitar');

try {
  git('push', '-u', 'origin', branch);
} catch {
  console.error('push falhou — confira `gh auth status` e o remote `origin`');
  process.exit(1);
}

console.log(`\n${out('log', '--oneline', '-1')}`);
console.log(out('remote', 'get-url', 'origin'));
