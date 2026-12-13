// Separa o que é da máquina do que pode ir para o repositório.
// Vai para hub.config.local.json (gitignored): a lista de agentes com
// e-mail, prefixo de chave e perfil. O resto fica no base (projetos usam
// caminhos relativos, então funcionam em qualquer máquina).
//   node ops/split-config.mjs [--check]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const BASE = 'hub.config.json';
const LOCAL = 'hub.config.local.json';
const check = process.argv.includes('--check');

const base = JSON.parse(readFileSync(BASE, 'utf8').replace(/^\uFEFF/, ''));
const temLocal = existsSync(LOCAL);
const efetivo = temLocal ? JSON.parse(readFileSync(LOCAL, 'utf8').replace(/^\uFEFF/, '')) : base;

const PII = (a) => Boolean(a.email || a.keyPrefix || a.profileDir);
const piiBase = (base.agents ?? []).filter(PII).map((a) => a.id);
const absRoot = (base.projects ?? []).filter((p) => /^([A-Za-z]:|[\\/])/.test(p.root ?? '')).map((p) => p.id);

if (check) {
  const problemas = [];
  if (piiBase.length) problemas.push(`agentes com dado de máquina no base: ${piiBase.join(', ')}`);
  if (absRoot.length) problemas.push(`projetos com caminho absoluto no base: ${absRoot.join(', ')}`);
  if (!temLocal) problemas.push('hub.config.local.json ausente — os agentes reais vivem lá');
  console.log(problemas.length ? problemas.join('\n') : 'ok: base sem e-mail/chave/perfil e sem caminho absoluto');
  process.exit(problemas.length ? 1 : 0);
}

// grava o local com a lista efetiva de agentes (a que o hub usa hoje)
const local = {
  schemaVersion: efetivo.schemaVersion ?? 1,
  agents: efetivo.agents,
};
writeFileSync(LOCAL, `${JSON.stringify(local, null, 2)}\n`, 'utf8');

// o base fica com os agentes sem os campos de máquina
const limpo = {
  ...base,
  agents: (base.agents ?? []).map(({ email, keyPrefix, profileDir, ...resto }) => resto),
};
writeFileSync(BASE, `${JSON.stringify(limpo, null, 2)}\n`, 'utf8');

console.log(`local: ${local.agents?.length ?? 0} agente(s) com perfil/e-mail`);
console.log(`base:  ${limpo.agents.length} agente(s) sem e-mail, perfil ou prefixo de chave`);
