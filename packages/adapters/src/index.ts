import type { RuntimeAdapter, RuntimeKind } from '../../core/src/types.ts';
import { claudeAdapter } from './claude.ts';
import { codexAdapter } from './codex.ts';
import { antigravityAdapter } from './antigravity.ts';
import { deepseekAdapter } from './deepseek.ts';

export const adapters: Record<RuntimeKind, RuntimeAdapter> = {
  claude: claudeAdapter,
  codex: codexAdapter,
  antigravity: antigravityAdapter,
  deepseek: deepseekAdapter,
};

export function getAdapter(kind: RuntimeKind): RuntimeAdapter {
  const a = adapters[kind];
  if (!a) throw new Error(`runtime desconhecido: ${kind}`);
  return a;
}

export { claudeAdapter, codexAdapter, antigravityAdapter, deepseekAdapter };
