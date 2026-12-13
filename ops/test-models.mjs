// Modelos medidos: roda cada CLI e checa os parsers com a saída real desta máquina.
//   node ops/test-models.mjs
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseAgyModels, parseClaudeHelp, parseClaudeUsage, mergeModelos,
} from '../packages/core/src/models-probe.ts';

const problemas = [];
const note = (ok, msg) => { if (!ok) problemas.push(msg); console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`); };

try {
  // ---------- 1. parsers com amostras reais
  const agyAmostra = [
    'gemini-4-argon-medium\tGemini 4 Argon (Medium)',
    'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
    'claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)',
    'gpt-oss-120b-medium\tGPT-OSS 120B (Medium)',
    '',
  ].join('\n');
  const agy = parseAgyModels(agyAmostra);
  note(agy.length === 4, `parseAgyModels leu ${agy.length} modelos`);
  note(agy[0].id === 'gemini-4-argon-medium' && agy[0].nome === 'Gemini 4 Argon (Medium)', 'id e nome separados por tab');
  note(agy.every((m) => m.fonte === 'agy-models'), 'fonte marcada como medida');

  const helpAmostra = `--model <model>   Model for the current session. Provide
                    an alias for the latest model (e.g.
                    'fable', 'opus', or 'sonnet') or a
                    model's full name.`;
  const claudeHelp = parseClaudeHelp(helpAmostra);
  const idsHelp = claudeHelp.map((m) => m.id);
  note(idsHelp.includes('fable') && idsHelp.includes('opus') && idsHelp.includes('sonnet'),
    `parseClaudeHelp achou os aliases (${idsHelp.join(', ')})`);
  note(!idsHelp.includes('an') && !idsHelp.includes('model'), 'parser descarta palavras do texto');

  const usageAmostra = `Current session: 100% used · resets Nov 12, 2:10am
Current week (all models): 28% used · resets Nov 11, 11pm
Current week (Fable): 37% used · resets Nov 11, 11pm`;
  const doUsage = parseClaudeUsage(usageAmostra);
  note(doUsage.length === 1 && doUsage[0].nome === 'Fable', `parseClaudeUsage achou o modelo da conta (${doUsage[0]?.nome})`);
  note(!doUsage.some((m) => /all models/i.test(m.nome)), 'ignora o pool "all models"');

  const juntos = mergeModelos([...claudeHelp, ...doUsage], ['opus', 'sonnet', 'haiku']);
  const ids = juntos.map((m) => m.id);
  note(ids.includes('fable'), 'fable entra na lista (alias + uso)');
  note(new Set(ids).size === ids.length, 'sem duplicata depois do merge');
  note(juntos.find((m) => m.id === 'haiku')?.fonte === 'declarado', 'o que não veio do CLI é marcado como declarado');

  // ---------- 2. agy de verdade, se o binário existir
  const agyBin = ['tools/agy/agy.exe'].find((p) => existsSync(p));
  if (agyBin) {
    const saida = execFileSync(agyBin, ['models'], { encoding: 'utf8', timeout: 60_000 });
    const reais = parseAgyModels(saida);
    note(reais.length >= 5, `agy models ao vivo devolveu ${reais.length} modelos`);
    note(reais.some((m) => /gemini/i.test(m.id)), `inclui Gemini (${reais.find((m) => /gemini/i.test(m.id))?.nome})`);
    note(reais.some((m) => /claude-opus/i.test(m.id)), `inclui Claude Opus (${reais.find((m) => /claude-opus/i.test(m.id))?.nome})`);
  } else {
    note(true, 'agy.exe ausente: teste de CLI ao vivo pulado');
  }
} catch (e) {
  note(false, `erro: ${e.message}`);
}

console.log(problemas.length ? `\n${problemas.length} PROBLEMA(S):\n- ${problemas.join('\n- ')}` : '\ntudo certo');
process.exit(problemas.length ? 1 : 0);
