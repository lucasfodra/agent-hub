# Plano de implementação: HUB — baseline

**Branch**: `001-hub-baseline` | **Data**: 2026-11-01 | **Spec**: [spec.md](./spec.md)

## Resumo

Servidor HTTP local + UI web sem framework + orquestração de 4 runtimes de agente
(Claude, Codex, Antigravity, DeepSeek), com isolamento por `git worktree`,
roteamento por cota/custo, delegação via MCP e integração GitHub pelo `gh` da
máquina. Zero dependências de runtime e zero etapa de build.

## Contexto técnico

**Linguagem/Versão**: Node ≥ 22.6 (rodando 24.x) executando TypeScript por type
stripping; JavaScript puro no navegador (ES2022).

**Dependências primárias**: nenhuma em runtime. `gh` e `git` são binários do
sistema; `puppeteer` existe só para os testes de UI (instalado global, fora do
repositório).

**Armazenamento**: JSON em `state/` (`threads.json`, `tasks.json`, `usage.jsonl`,
`quota.json`, `watch.json`) + `hub.config.json` versionado. Escrita atômica
(tmp + rename).

**Testes**: 36 scripts em `ops/` (HTTP, git real, puppeteer/Edge para UI). CI roda
`node --check` em tudo + `test-limits`.

**Plataforma**: Windows (alvo principal) e Linux (CI). PWA instalável em
`127.0.0.1`.

**Tipo**: aplicação local (servidor + UI), não SaaS.

**Metas**: resposta em streaming < 1 s para o primeiro token; UI utilizável em
1440×900 e 1200×800; boot < 2 s.

**Restrições**: sem dependências, sem build, sem TLS, sem multiusuário.

**Escala**: uma máquina, um usuário, dezenas de conversas e tasks.

## Verificação com a constituição

| Princípio | Como este plano cumpre |
|---|---|
| I. Verificação | toda feature tem script em `ops/` + screenshot quando há UI |
| II. Honestidade numérica | `costKnown` no ledger; `†`/`n/d` na UI |
| III. Zero deps | stdlib + DOM puro; sem bundler |
| IV. Local por padrão | bind 127.0.0.1; token só fora do loopback |
| V. Ação externa explícita | push/PR/merge/comentário exigem clique |
| VI. Estado recuperável | `writeJsonAtomic`/`saveConfig` (tmp + rename) |

## Estrutura do projeto

```text
apps/hubd/src/server.ts      # HTTP + SSE, rotas, execução, quotas, watcher
apps/web/{index.html,app.js,sw.js,manifest.webmanifest,icon-*.png}
apps/mcp-hub/src/server.ts   # servidor MCP (delegação entre agentes)
packages/core/src/           # auth, config, quota, workspace (git), adapters
ops/                         # testes, screenshots, backup, handoff, push
specs/                       # especificações (spec-kit)
.specify/                    # constituição, templates e scripts do spec-kit
```

## Decisões técnicas (e por quê)

| Decisão | Motivo | Custo aceito |
|---|---|---|
| SSE em vez de WebSocket | uma direção, reconexão automática, sem handshake | sem full-duplex |
| DOM puro | zero build, depuração direta no navegador | mais código manual |
| `git worktree` por task | isola sem clonar; merge é revisável | worktrees acumulam se não limpar |
| `gh` da máquina | nenhum token novo para guardar | depende de sessão autenticada |
| JSON em disco | inspecionável, versionável, sem servidor de banco | sem consulta concorrente |
| Type stripping | sem transpilador, sem build | sem enums/decorators |

## Riscos

- **Worktrees órfãos** se o processo morrer no meio → `rejectTask` e `worktree
  prune` no boot.
- **Custo invisível** de Codex/agy (não reportam USD) → marcado `n/d`, nunca zero.
- **Path traversal** em rota nova → `safePath` obrigatório + `test-security`.
- **Regressão silenciosa** → cada suíte é um script independente disparado à mão
  (vira requisito do backlog: rodar no CI).
