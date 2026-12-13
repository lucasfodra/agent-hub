# Tarefas: Diagnóstico e observabilidade

**Spec**: [spec.md](./spec.md) | **Plano**: [plan.md](./plan.md)

## Fase 1 — Núcleo do log (P1)

- [x]  `logError({origem, rota?, mensagem, stack?, meta?})` em `server.ts` com redação e `try/catch` total
- [x]  Rotação: > 512 KB ou 500 linhas → `errors.1.jsonl` (rename atômico)
- [x]  Agregação por assinatura (`origem|rota|mensagem`) com contador e `ultimaVez`
- [x]  Handler `unhandledRejection` (registra, não derruba)
- [x]  Handler `uncaughtException` (registra, encerra limpo **só** se o processo estiver inconsistente)

## Fase 2 — Endpoint (P1)

- [x]  `GET /api/diagnostics`: uptime, node, memória (rss/heap), tamanho do `state/`,
      contadores por hora, últimas 20 entradas, estado das peças (SSE, shell, watcher)
- [x]  `POST /api/diagnostics/client` com rate-limit por assinatura (6/min)
- [x]  `catch` do handler HTTP passa a registrar origem `rota` com o `pathname`

## Fase 3 — UI (P1)

- [x]  Modal "diagnóstico" aberto pela paleta (`Ctrl+K` → diagnóstico)
- [x]  Tabela: hora, origem, rota, mensagem, contador; ordem decrescente
- [x]  Botão `copiar diagnóstico` (JSON com snapshot + últimas 20)
- [x]  Faixa discreta quando há erro nas últimas 24 h (contagem + abrir painel)
- [x]  `window.onerror` + `unhandledrejection` → envia ao servidor (1/min por assinatura)

## Fase 4 — Prova (P1)

- [x]  `ops/test-diagnostics.mjs`: força exceção em rota, confere 200 no health depois,
      entrada no log, redação de `?t=` e rotação
- [x]  `verify-ui.mjs`: painel abre, mostra contagem e copia JSON válido
- [x]  Screenshot `ops/out/ui-diagnostico.png`

## Fase 5 — Fechamento

- [x] T040 `README.md`: seção "Diagnóstico"
- [x] T041 `SECURITY.md`: o que é redigido no log
- [x] T042 CI passa a rodar `test-diagnostics` (junto com `test-limits`)
