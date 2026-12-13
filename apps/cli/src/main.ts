// CLI de bancada do HUB — serve para exercitar os adapters antes da UI.
//
//   node apps/cli/src/main.ts agents
//   node apps/cli/src/main.ts run claude-2 "Responda apenas: OK" --model sonnet
//   node apps/cli/src/main.ts run agy "..." --model gemini-3.8-flash-medium

import { loadConfig, findAgent, loadEnvFile, REPO_ROOT } from '../../../packages/core/src/config.ts';
import { getAdapter } from '../../../packages/adapters/src/index.ts';
import type { NormEvent } from '../../../packages/core/src/types.ts';

const tty = Boolean(process.stdout.isTTY);
const paint = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = paint('2');
const bold = paint('1');
const cyan = paint('36');
const green = paint('32');
const red = paint('31');
const yellow = paint('33');
const violet = paint('35');

function usage(): void {
  console.log(`
${bold('HUB — CLI')}

  ${cyan('agents')}                      lista agentes, versões e status
  ${cyan('run')} <id> "<prompt>" [flags]  executa num agente e mostra o stream

flags do run:
  --model <nome>    sobrescreve o modelo
  --cwd <dir>       diretório de trabalho (default: cwd atual)
  --timeout <min>   tempo máximo

config: ${dim('hub.config.json')}   segredo: ${dim('.env')}
`);
}

function fmtTokens(n?: number): string {
  if (!n) return '0';
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

async function cmdAgents(): Promise<void> {
  const cfg = loadConfig();
  console.log(`\n${bold('Agentes configurados')}  ${dim(`(${cfg.agents.length})`)}\n`);

  const rows = await Promise.all(cfg.agents.map(async (a) => {
    try {
      const r = await getAdapter(a.kind).probe(a);
      return { id: a.id, kind: a.kind, ok: r.ok, info: r.ok ? (r.version ?? '') : (r.detail ?? 'falhou') };
    } catch (e) {
      return { id: a.id, kind: a.kind, ok: false, info: (e as Error).message };
    }
  }));

  const w = Math.max(...rows.map((r) => r.id.length), 4);
  const wk = Math.max(...rows.map((r) => r.kind.length), 4);

  for (const r of rows) {
    const status = r.ok ? green('OK  ') : red('FALHA');
    console.log(`  ${r.id.padEnd(w)}  ${dim(r.kind.padEnd(wk))}  ${status}  ${dim(r.info.slice(0, 60))}`);
  }
  console.log('');
}

async function cmdRun(argv: string[]): Promise<void> {
  const id = argv.shift();
  if (!id) { usage(); process.exitCode = 2; return; }

  let model: string | undefined;
  let cwd = process.cwd();
  let timeoutMin: number | undefined;
  const promptParts: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--model') model = argv[++i];
    else if (a === '--cwd') cwd = argv[++i];
    else if (a === '--timeout') timeoutMin = Number(argv[++i]);
    else promptParts.push(a);
  }

  const prompt = promptParts.join(' ').trim();
  if (!prompt) { console.error(red('prompt vazio')); process.exitCode = 2; return; }

  const agent = findAgent(loadConfig(), id);
  const adapter = getAdapter(agent.kind);
  const t0 = Date.now();

  let atLineStart = true;
  let toolCount = 0;

  const sink = (e: NormEvent): void => {
    switch (e.t) {
      case 'run.start':
        if (!atLineStart) { process.stdout.write('\n'); atLineStart = true; }
        console.log(`${violet('▶')} ${bold(agent.id)} ${dim(`(${e.model ?? agent.model ?? agent.kind})`)}`);
        atLineStart = false;
        break;

      case 'text':
        process.stdout.write(e.text);
        atLineStart = e.text.endsWith('\n');
        break;

      case 'thought':
        if (atLineStart) { process.stdout.write(dim('· ')); atLineStart = false; }
        break;

      case 'tool':
        toolCount++;
        if (!atLineStart) { process.stdout.write('\n'); atLineStart = true; }
        console.log(dim(`  ⚙ ${e.name}${e.input ? ' ' + String(JSON.stringify(e.input)).slice(0, 80) : ''}`));
        break;

      case 'warn':
        if (!atLineStart) { process.stdout.write('\n'); atLineStart = true; }
        console.log(yellow(`  ! ${e.kind}: ${e.message.slice(0, 160)}`));
        break;

      case 'run.end': {
        if (!atLineStart) { process.stdout.write('\n'); atLineStart = true; }
        const ms = Date.now() - t0;
        const u = e.usage;
        const bits = [
          e.ok ? green('✓ ok') : red(`✗ ${e.reason}`),
          `${(ms / 1000).toFixed(1)}s`,
          `out ${fmtTokens(u?.output)}`,
          u?.input ? `in ${fmtTokens(u.input)}` : '',
          u?.cacheRead ? `cache ${fmtTokens(u.cacheRead)}` : '',
          e.costUsd != null ? `$${e.costUsd.toFixed(4)}` : '',
          toolCount ? `${toolCount} tools` : '',
          e.resetAt ? `reset ${new Date(e.resetAt).toLocaleString('pt-BR')}` : '',
        ].filter(Boolean);
        console.log(`\n${dim('─'.repeat(50))}`);
        console.log(`  ${bits.join(dim('  ·  '))}`);
        break;
      }

      default:
        break;
    }
  };

  const handle = adapter.run({
    agent,
    prompt,
    cwd,
    model,
    timeoutMs: timeoutMin ? timeoutMin * 60_000 : undefined,
    permissionMode: 'default',
  }, sink);

  const result = await handle.done;
  if (!result.ok) process.exitCode = 1;
}

const [, , cmd, ...rest] = process.argv;

Object.assign(process.env, loadEnvFile());

try {
  if (cmd === 'agents') await cmdAgents();
  else if (cmd === 'run') await cmdRun(rest);
  else usage();
} catch (e) {
  console.error(red(`erro: ${(e as Error).message}`));
  if (process.env.HUB_DEBUG) console.error(e);
  process.exitCode = 1;
}

void REPO_ROOT;
