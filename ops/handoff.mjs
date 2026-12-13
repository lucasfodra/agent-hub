// Handoff: escreve CONTEXT.md com o estado real do hub para a próxima sessão.
//   node ops/handoff.mjs
// Fatos são regerados; as seções "Decisões" e "Pendências" do arquivo anterior
// são preservadas (é onde você escreve o que nenhum JSON sabe).
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { REPO_ROOT } from '../packages/core/src/config.ts';

const STATE = join(REPO_ROOT, 'state');
const OUT = join(REPO_ROOT, 'CONTEXT.md');

const readJson = (file, fallback) => {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
};

const when = (ts) => {
  if (!ts) return '?';
  const min = Math.round((Date.now() - ts) / 60_000);
  if (min < 60) return `${min}min`;
  if (min < 1440) return `${Math.round(min / 60)}h`;
  return `${Math.round(min / 1440)}d`;
};

/** Lê estado no formato atual ({schemaVersion, items}) ou no antigo (array puro). */
const readList = (file) => {
  const raw = readJson(file, []);
  if (Array.isArray(raw)) return raw;
  return Array.isArray(raw?.items) ? raw.items : [];
};

const threads = readList(join(STATE, 'threads.json'));
const tasks = readList(join(STATE, 'tasks.json'));
const quota = readJson(join(STATE, 'quota.json'), { accounts: {} });
const cfg = readJson(join(REPO_ROOT, 'hub.config.json'), { agents: [], projects: [] });

// ---- seções manuais preservadas
function keepSection(text, title) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === `## ${title}`);
  if (start < 0) return '';
  const body = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^## /.test(lines[i])) break;
    body.push(lines[i]);
  }
  return body.join('\n').trim();
}
const previous = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
const decisions = keepSection(previous, 'Decisões')
  || '- (escreva aqui o que foi decidido e por quê — sobrevive ao handoff)';
const pending = keepSection(previous, 'Pendências')
  || '- (escreva aqui o que falta, com critério de pronto)';

// ---- fatos
const agents = cfg.agents.map((a) => {
  const acc = quota.accounts?.[a.id];
  const pools = (acc?.pools ?? []).map((p) => `${p.pool} ${p.remainingPct}%`).join(' · ');
  return `- \`${a.id}\` (${a.kind}) — ${acc?.state ?? 'sem leitura'}${pools ? ` · ${pools}` : ''}`;
});

const projects = (cfg.projects ?? []).map((p) => `- \`${p.id}\` → ${p.root}`);

const recent = [...threads]
  .sort((a, b) => (b.messages?.at(-1)?.ts ?? b.createdAt) - (a.messages?.at(-1)?.ts ?? a.createdAt))
  .slice(0, 8)
  .map((t) => `- ${t.title} (${when(t.messages?.at(-1)?.ts ?? t.createdAt)} atrás, ${t.messages?.length ?? 0} msgs)`);

const recentTasks = [...tasks]
  .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
  .slice(0, 6)
  .map((t) => `- \`${t.id.slice(0, 8)}\` ${t.state ?? '?'} · ${t.agentId ?? '?'} · ${(t.prompt ?? '').slice(0, 70)}`);

let backup = 'sem backup';
try {
  backup = execFileSync('git', ['-C', join(REPO_ROOT, 'backup'), 'log', '--oneline', '-1'], { encoding: 'utf8' }).trim();
} catch { /* backup ainda não criado */ }

const guideFiles = readdirSync(REPO_ROOT).filter((f) => /^(STATUS|README|PLAYBOOK|PLANO)\.md$/.test(f));

const body = `# CONTEXT — estado do HUB

Gerado por \`node ops/handoff.mjs\` em ${new Date().toISOString()} (${Math.round(threads.length)} conversas, ${tasks.length} tasks).
Leia este arquivo antes de agir; se divergir do código, o código está certo.

## Onde roda

- raiz: \`${REPO_ROOT}\`
- servidor: \`node apps/hubd/src/server.ts\` → http://127.0.0.1:4310
- docs: ${guideFiles.join(' · ')}
- backup do estado: \`node ops/backup.mjs\` · último commit: ${backup || 'nenhum'}

## Projetos

${projects.join('\n') || '- (nenhum)'}

## Agentes e cota

${agents.join('\n') || '- (nenhum)'}

## Conversas recentes

${recent.join('\n') || '- (nenhuma)'}

## Tarefas recentes

${recentTasks.join('\n') || '- (nenhuma)'}

## Decisões

${decisions}

## Pendências

${pending}
`;

writeFileSync(OUT, body, 'utf8');
console.log(`CONTEXT.md escrito (${body.length} bytes)`);
console.log(`preservado: decisões ${decisions.startsWith('- (') ? 'vazio' : 'ok'} · pendências ${pending.startsWith('- (') ? 'vazio' : 'ok'}`);
