// Descobre o catálogo real de cada agente, com fallback estático.
import { execOnce } from '../../core/src/proc.ts';
import {
  CLAUDE_MODELS, CODEX_MODELS, parseAgyModels, parseDeepseekModels, staticModels,
  type ModelInfo,
} from '../../core/src/catalog.ts';
import { parseClaudeHelp, parseClaudeUsage } from '../../core/src/models-probe.ts';
import type { AgentProfile } from '../../core/src/types.ts';
import { homeEnv, resolveBin as agyBin } from './antigravity.ts';
import { resolveBin as claudeBin } from './claude.ts';

/** Rótulo bonito para o que o Claude anuncia só como alias. */
function rotuloClaude(id: string): string {
  const nomes: Record<string, string> = {
    fable: 'Fable', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku',
  };
  return nomes[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
}

/**
 * Claude não tem `models`: os aliases válidos aparecem no texto do `--help` e os
 * modelos da conta aparecem nos pools do `/usage` (`Current week (Fable)`).
 * Junta os dois — é o que a conta realmente aceita hoje.
 */
async function modelosDoClaude(agent: AgentProfile): Promise<ModelInfo[]> {
  const bin = claudeBin(agent);
  const env = agent.profileDir ? { CLAUDE_CONFIG_DIR: agent.profileDir } : undefined;
  const vistos = new Map<string, ModelInfo>();

  const juntar = (ids: { id: string; nome?: string }[], via: 'help' | 'usage') => {
    for (const m of ids) {
      const chave = m.id.toLowerCase();
      if (vistos.has(chave)) continue;
      vistos.set(chave, describeClaude(agent.id, m.id, m.nome ?? rotuloClaude(m.id), via));
    }
  };

  try {
    const h = await execOnce(bin, ['--help'], { timeoutMs: 30_000, env });
    juntar(parseClaudeHelp(h.stdout), 'help');
  } catch { /* sem help: segue para o usage */ }

  try {
    const u = await execOnce(bin, ['-p', '/usage'], { timeoutMs: 45_000, env });
    juntar(parseClaudeUsage(u.stdout), 'usage');
  } catch { /* limite de cota também responde; erro de rede cai no estático */ }

  return [...vistos.values()];
}

function describeClaude(via: string, id: string, label: string, fonte: 'help' | 'usage'): ModelInfo {
  // janela de contexto dos modelos Claude atuais (200k); desconhecido fica undefined
  const contexto: Record<string, number> = { fable: 200, opus: 200, sonnet: 200, haiku: 200 };
  return {
    id,
    provider: 'claude',
    family: 'claude',
    label,
    efforts: [],
    skills: [],
    via,
    contextK: contexto[id.toLowerCase()],
    source: fonte === 'usage' ? 'conta' : 'cli',
  };
}

export async function listModelsFor(agent: AgentProfile): Promise<ModelInfo[]> {
  switch (agent.kind) {
    case 'antigravity': {
      try {
        const r = await execOnce(agyBin(agent), ['models'], {
          timeoutMs: 60_000,
          env: homeEnv(agent.profileDir),
        });
        const parsed = parseAgyModels(r.stdout, agent.id);
        if (parsed.length) return parsed;
      } catch { /* cai no estático */ }
      return staticModels('antigravity', agent.id, agent.models ?? []);
    }

    case 'deepseek': {
      const key = process.env.DEEPSEEK_API_KEY;
      if (key) {
        try {
          const res = await fetch('https://api.deepseek.com/models', { headers: { authorization: `Bearer ${key}` } });
          if (res.ok) {
            const parsed = parseDeepseekModels(await res.json(), agent.id);
            if (parsed.length) return parsed;
          }
        } catch { /* cai no estático */ }
      }
      return staticModels('deepseek', agent.id, agent.models?.length ? agent.models : ['deepseek-flash']);
    }

    case 'claude': {
      const medidos = await modelosDoClaude(agent);
      if (medidos.length) return medidos;
      return staticModels('claude', agent.id, agent.models?.length ? agent.models : CLAUDE_MODELS);
    }

    case 'codex':
      return staticModels('codex', agent.id, agent.models?.length ? agent.models : CODEX_MODELS);

    default:
      return [];
  }
}
