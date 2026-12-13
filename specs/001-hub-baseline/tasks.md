# Tarefas: HUB — baseline entregue

**Spec**: [spec.md](./spec.md) | **Plano**: [plan.md](./plan.md)

Tudo abaixo está implementado e verificado por script. O que **não** está feito
aparece em `specs/002-diagnostico/` e nas issues do repositório.

## Fase 1 — Núcleo

- [x] T001 Servidor HTTP + SSE em `apps/hubd/src/server.ts` (sem framework)
- [x] T002 UI em DOM puro com streaming e histórico (`apps/web/app.js`)
- [x] T003 Adapters para claude/codex/antigravity/deepseek com timeout e kill da árvore
- [x] T004 Roteamento por habilidade, custo e cota; failover em limite
- [x] T005 Auto-roteamento por heurística do pedido (`planAuto`)
- [x] T006 Ledger de uso com `costKnown` (n/d quando o provedor não informa)

## Fase 2 — Isolamento de trabalho

- [x] T010 `Workspace` com `git worktree` por task (`hub/<id>`)
- [x] T011 Diff stat + patch por arquivo no card da task
- [x] T012 `aplicar` (merge) e `descartar` (remove worktree e branch)
- [x] T013 Botão `PR`: commit + push + `gh pr create` com guardas
- [x] T014 Reaproveitamento de PR existente em vez de erro

## Fase 3 — GitHub

- [x] T020 Endpoints `status/list/issue/pr/search` via `gh`
- [x] T021 Ferramenta MCP `hub_github` para os agentes
- [x] T022 Fila de PRs com estado de CI (`summarizeChecks`)
- [x] T023 Revisão: metadados, arquivos, patch filtrável, comentar/aprovar
- [x] T024 Revisão por agente (diff + briefing, post opcional)
- [x] T025 Checkout local do PR em worktree, com limpeza
- [x] T026 `prNumber`/`prState`/`prReady` na task + refresh de estado
- [x] T027 Gate de merge (`CLEAN` no servidor, 409 fora de CLEAN, sync `MERGED`)

## Fase 4 — Automação de CI

- [x] T030 Watcher opt-in: varre PRs, lê log do job que falhou, comenta diagnóstico
- [x] T031 Watcher por projeto (chip por repo, agente e teto por projeto)
- [x] T032 Quarentena: task de correção no worktree do PR, `enviar ao PR` após aprovação
- [x] T033 Idempotência (`repo#pr`) e teto por hora

## Fase 5 — Confiança

- [x] T040 `SECURITY.md` + `ops/test-security.mjs` (25 checagens)
- [x] T041 `safePath` em toda rota de arquivo; estático restrito a `apps/web`
- [x] T042 `Host`/`Origin` sempre; token fora do loopback; cookie `HttpOnly`
- [x] T043 Limites: corpo 1 MB, arquivo 300 KB, comando 2 KB, busca 30 itens
- [x] T044 Orçamento diário em run, compare, revisão e watcher
- [x] T045 Gravação atômica de estado e config
- [x] T046 PWA instalável (manifest, service worker, ícones)
- [x] T047 Polimento de UI (topbar quebra linha, foco visível, scrollbar)

## Pendente (virou backlog)

- [ ] Rodar mais suítes no CI (hoje só `test-limits`)
- [ ] Painel de diagnóstico / log persistente (`specs/002-diagnostico/`)
- [ ] PTY real no shell
- [ ] Custo real de Codex/agy
- [ ] Lock entre processos e runs sobrevivendo ao restart
- [ ] Migração de schema do estado
- [ ] Topbar em 3 linhas no celular
