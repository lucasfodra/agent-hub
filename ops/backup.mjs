// Backup do estado do HUB num repositório git próprio.
//   node ops/backup.mjs                 -> commit local
//   node ops/backup.mjs --remote URL    -> configura remote e faz push
//   node ops/backup.mjs --list          -> mostra commits
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';

const ROOT = process.cwd();
const STATE = join(ROOT, 'state');
const REPO = join(ROOT, 'backup');

const args = process.argv.slice(2);
const remoteIdx = args.indexOf('--remote');
const remote = remoteIdx >= 0 ? args[remoteIdx + 1] : undefined;

function git(...a) {
  return execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

if (!existsSync(STATE)) {
  console.error('nada para versionar: state/ não existe');
  process.exit(1);
}

mkdirSync(REPO, { recursive: true });
if (!existsSync(join(REPO, '.git'))) {
  git('init', '-q');
  git('config', 'user.name', 'HUB');
  git('config', 'user.email', 'hub@local');
  console.log('repositório de backup criado em backup/');
}

if (args.includes('--list')) {
  console.log(git('log', '--oneline', '-15') || '(sem commits)');
  process.exit(0);
}

// espelho simples do estado (sem credenciais: profiles/ fica de fora)
try {
  git('rm', '-r', '--cached', '-q', '.');
} catch { /* primeiro commit */ }

rmSync(join(REPO, 'state'), { recursive: true, force: true });
cpSync(STATE, join(REPO, 'state'), {
  recursive: true,
  // token de acesso remoto e perfis de conta nunca vão para o git de backup
  filter: (src) => !src.includes(`${sep}profiles`) && !src.includes(`${sep}node_modules`)
    && !src.endsWith(`${sep}token.txt`),
});

writeFileSync(join(REPO, '.gitignore'), 'state/uploads/*\n!state/uploads/.keep\n*.log\n', 'utf8');

git('add', '-A');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
try {
  git('commit', '-q', '-m', `backup ${stamp}`);
} catch {
  console.log('nada mudou desde o último backup');
}

if (remote) {
  try { git('remote', 'remove', 'origin'); } catch { /* sem remote */ }
  git('remote', 'add', 'origin', remote);
  git('push', '-q', '-u', 'origin', 'HEAD');
  console.log(`enviado para ${remote}`);
}

const files = git('ls-files').split('\n').filter(Boolean).length;
console.log(`backup ok · ${files} arquivos · ${git('log', '--oneline', '-1')}`);
