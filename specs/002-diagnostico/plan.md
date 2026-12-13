# Plano de implementação: Diagnóstico e observabilidade

**Branch**: `002-diagnostico` | **Data**: 2026-11-01 | **Spec**: [spec.md](./spec.md)

## Resumo

Um log de erros em arquivo com rotação, handlers globais que impedem o processo
de morrer, um endpoint `/api/diagnostics` com snapshot do estado e um painel na
UI com botão de copiar. Nada sai da máquina.

## Contexto técnico

**Linguagem**: Node 24 (TS por type stripping) — `process.on('unhandledRejection')`,
`process.on('uncaughtException')`, `process.memoryUsage()`, `os.uptime()`.

**Armazenamento**: `state/errors.jsonl` (uma linha JSON por entrada, append).
Rotação: ao passar de 512 KB ou 500 linhas, renomeia para `errors.1.jsonl`
(um nível) e recomeça.

**API**: `GET /api/diagnostics` (leitura), `POST /api/diagnostics/client`
(recebe erro do navegador, no máximo 6/min por assinatura).

**Testes**: `ops/test-diagnostics.mjs` (provoca erro, lê endpoint, checa rotação e
redação) + verificação no `verify-ui.mjs` (painel abre e copia).

**Restrições**: o handler nunca pode lançar (erro no handler de erro = silêncio);
escrita de log é best-effort, nunca bloqueia a resposta.

## Verificação com a constituição

| Princípio | Cumprimento |
|---|---|
| I. Verificação | teste provoca o erro e lê o resultado real |
| II. Honestidade | contadores e tamanhos reais, sem estimativa |
| III. Zero deps | só stdlib (`fs.appendFileSync`, `process`, `os`) |
| IV. Local por padrão | painel somente leitura no acesso remoto |
| V. Ação externa | nenhuma: diagnóstico não sai da máquina |
| VI. Estado recuperável | escrita em append + rotação por rename |

## Estrutura

```text
apps/hubd/src/server.ts         # handlers globais, logError, /api/diagnostics
apps/web/app.js                 # captura de erro do cliente + painel
apps/web/index.html             # modal de diagnóstico + faixa de erro
ops/test-diagnostics.mjs        # prova das FR-001..FR-006
specs/002-diagnostico/          # esta pasta
```

## Fases

1. **Núcleo**: `logError()` + rotação + handlers globais + `/api/diagnostics`.
2. **Rotas**: o `catch` do handler HTTP passa a registrar (origem `rota`).
3. **Agentes**: falha de adapter/timeout registra (origem `agente`).
4. **Cliente**: captura em `app.js` + endpoint com rate-limit.
5. **UI**: painel com contadores, lista, copiar e estado das peças.

## Riscos

- **Handler que lança** → envolver tudo em `try/catch` e nunca usar nada que possa
  falhar dentro dele.
- **Log inflado por loop** → agregação por assinatura com contador.
- **Dado sensível no log** → redação obrigatória antes de gravar.
