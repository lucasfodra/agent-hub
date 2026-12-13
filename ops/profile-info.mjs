// Lê metadados de identidade de um perfil do Claude Code (SEM tocar em token/credencial).
// Uso: node ops/profile-info.mjs [dir-do-perfil ...]
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const dirs = process.argv.slice(2);
if (!dirs.length) {
  dirs.push(join(homedir(), '.hub', 'accounts', 'claude-pro-1'));
  dirs.push(join(homedir(), '.hub', 'accounts', 'claude-pro-2'));
}

for (const d of dirs) {
  const dir = resolve(d);
  console.log(`\n== ${dir}`);
  const cfg = join(dir, '.claude.json');
  if (!existsSync(cfg)) {
    console.log('   (perfil sem .claude.json — nunca inicializado)');
    continue;
  }
  let j;
  try { j = JSON.parse(readFileSync(cfg, 'utf8')); } catch (e) {
    console.log(`   (json ilegivel: ${e.message})`);
    continue;
  }
  const acc = j.oauthAccount;
  if (!acc) {
    console.log('   .claude.json existe, mas sem oauthAccount → NAO LOGADO');
    continue;
  }
  console.log(`   email      : ${acc.emailAddress ?? '(n/d)'}`);
  console.log(`   organizacao: ${acc.organizationName ?? '(n/d)'}`);
  console.log(`   plano      : ${acc.organizationRole ?? acc.subscriptionType ?? '(n/d)'}`);
  const uid = acc.accountUuid ?? acc.organizationUuid ?? '';
  if (uid) console.log(`   id         : ${String(uid).slice(0, 8)}…`);
  console.log('   status     : LOGADO');
}
