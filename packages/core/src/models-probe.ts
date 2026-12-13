// Descoberta dos modelos que a conta realmente tem — por CLI, não por lista fixa.
// Cada parser é puro para poder ser testado sem executar nada.
//   node ops/test-models.mjs

export interface ModeloMedido {
  id: string;
  nome?: string;
  fonte: 'agy-models' | 'claude-help' | 'claude-usage' | 'deepseek-api' | 'declarado';
}

/** `agy models` imprime  id<TAB>Nome  por linha. */
export function parseAgyModels(saida: string): ModeloMedido[] {
  const out: ModeloMedido[] = [];
  for (const linha of saida.split(/\r?\n/)) {
    const m = linha.match(/^([a-z0-9][a-z0-9._-]{2,60})\t+(.+)$/i);
    if (!m) continue;
    out.push({ id: m[1].trim(), nome: m[2].trim(), fonte: 'agy-models' });
  }
  return out;
}

/**
 * `claude --help` documenta os aliases no texto de `--model`:
 *   Provide an alias for the latest model (e.g. 'fable', 'opus', or 'sonnet')
 */
export function parseClaudeHelp(help: string): ModeloMedido[] {
  const i = help.indexOf('--model');
  if (i < 0) return [];
  const bloco = help.slice(i, i + 600);
  const aliases = new Set<string>();
  for (const m of bloco.matchAll(/'([a-z][a-z0-9.-]{2,24})'/g)) aliases.add(m[1]);
  for (const m of bloco.matchAll(/\(([a-z][a-z0-9.-]{2,24})\)/g)) aliases.add(m[1]);
  return [...aliases]
    .filter((a) => !['the', 'comma', 'and', 'or', 'model', 'latest', 'session'].includes(a))
    .map((id) => ({ id, fonte: 'claude-help' as const }));
}

/** `/usage` cita os pools por modelo: `Current week (Fable): 37% used`. */
export function parseClaudeUsage(usage: string): ModeloMedido[] {
  const out = new Map<string, ModeloMedido>();
  for (const m of usage.matchAll(/Current week \(([^)]+)\):/gi)) {
    const nome = m[1].trim();
    if (/all models/i.test(nome)) continue;
    out.set(nome.toLowerCase(), { id: nome.toLowerCase(), nome, fonte: 'claude-usage' });
  }
  return [...out.values()];
}

/** Resposta da API compatível com OpenAI: { data: [{ id }] }. */
export function parseOpenAiModels(json: any): ModeloMedido[] {
  const linhas = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
  return linhas
    .map((x: any) => (typeof x === 'string' ? x : x?.id))
    .filter((id: any) => typeof id === 'string' && id.length > 2)
    .map((id: string) => ({ id, fonte: 'deepseek-api' as const }));
}

/** Junta fontes, preservando a ordem (medido antes do declarado) e sem repetir id. */
export function mergeModelos(medidos: ModeloMedido[], declarados: string[]): ModeloMedido[] {
  const out: ModeloMedido[] = [];
  const vistos = new Set<string>();
  for (const m of medidos) {
    const chave = m.id.toLowerCase();
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    out.push(m);
  }
  for (const d of declarados) {
    const chave = d.toLowerCase();
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    out.push({ id: d, fonte: 'declarado' });
  }
  return out;
}
