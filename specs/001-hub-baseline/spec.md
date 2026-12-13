# Especificação: HUB — orquestrador local de agentes (baseline)

**Feature Branch**: `001-hub-baseline`

**Criada**: 2026-11-01

**Status**: Implementada (baseline do que já existe)

**Entrada**: sistema em produção local em `./agent-hub`, servido por
`node apps/hubd/src/server.ts` em `http://127.0.0.1:4310`.

## Cenários de usuário e teste

### História 1 — Conversar com um agente no meu projeto (Prioridade: P1)

Como dono do projeto, escrevo um pedido e recebo a resposta em streaming, com o
agente certo escolhido pelo roteador (ou fixado por mim), sabendo qual modelo
respondeu e quanto custou.

**Por que P1**: é o uso diário; sem isso o resto não existe.

**Teste independente**: `node ops/test-cycle.mjs` e `ops/test-ui-threads.mjs`
(histórico, renomear, título) mais uso manual no navegador.

**Cenários de aceite**:

1. **Dado** o hub no ar, **quando** envio um prompt, **então** vejo a resposta
   aparecer em streaming com o agente/modelo identificado.
2. **Dado** um agente sem cota, **quando** envio o prompt, **então** o roteador
   troca de agente e a UI mostra o failover.
3. **Dado** uma conversa anterior, **quando** reabro, **então** o histórico está
   completo e a última conversa do projeto é a ativa.

---

### História 2 — Trabalho de código isolado, com diff antes de aplicar (P1)

Peço uma alteração de código; ela roda num worktree próprio (`hub/<id>`), o card
mostra arquivos e `+/-`, e eu escolho aplicar, abrir PR ou descartar.

**Por que P1**: é o que impede agente de mexer na minha árvore sem revisão.

**Teste independente**: `ops/test-task-files.mjs`, `ops/test-task-pr.mjs`.

**Cenários de aceite**:

1. **Dado** um pedido de código, **quando** o agente termina, **então** existe uma
   task com worktree, diff e lista de arquivos.
2. **Dado** uma task com diff, **quando** clico `aplicar`, **então** o merge
   acontece e o worktree é removido.
3. **Dado** uma task com diff, **quando** clico `PR`, **então** a branch é
   empurrada e o pull request é aberto (ou o link existente é devolvido).

---

### História 3 — Revisar e fechar o ciclo no GitHub sem sair do hub (P2)

Vejo a fila de PRs com estado do CI, abro a revisão com patch filtrável, peço
revisão a um agente, faço checkout local e, quando o GitHub diz `CLEAN`, mergeio.

**Por que P2**: fecha o ciclo entre escrever e entregar.

**Teste independente**: `ops/test-pr-ui.mjs`, `ops/test-review-queue.mjs`,
`ops/test-merge-gate.mjs`.

**Cenários de aceite**:

1. **Dado** um PR aberto com CI falhando, **quando** abro a revisão, **então**
   vejo o estado, os arquivos e o patch.
2. **Dado** um PR `CLEAN`, **quando** abro a revisão, **então** o botão de merge
   está habilitado; fora de `CLEAN` o servidor responde 409.
3. **Dado** um PR com CI quebrado e o watcher ligado, **então** recebo diagnóstico
   comentado e uma task de quarentena com a correção proposta.

---

### História 4 — Trabalhar do celular sem abrir a máquina (P3)

Ligo o modo remoto, pareio com token e leio/opero o hub pelo navegador do celular;
fora do loopback nada altera estado quando `readOnly` está ligado.

**Por que P3**: conveniência; o uso principal é na máquina.

**Teste independente**: `ops/test-remote.mjs` (23 casos), `ops/test-security.mjs`.

**Cenários de aceite**:

1. **Dado** `HUB_HOST=0.0.0.0`, **quando** acesso por IP sem token, **então**
   recebo 401 e a página de pareamento.
2. **Dado** o token correto, **quando** acesso com `?t=`, **então** ganho cookie
   `HttpOnly` e a sessão funciona.
3. **Dado** `remote.readOnly`, **quando** tento um POST remoto, **então** recebo 403.

### Casos de borda

- Corpo > 1 MB → 413 sem derrubar o processo.
- JSON inválido → 400 com mensagem, conexão drenada.
- Caminho com `..` ou absoluto → 403/400 em toda rota de arquivo e git.
- Agente estoura o tempo → task marcada `failed`, worktree preservado para inspeção.
- Orçamento diário estourado → 402 antes de gastar (run, compare, revisão, watcher).
- Hub reiniciado no meio de uma run → nada fica "running" para sempre.

## Requisitos

### Funcionais

- **FR-001**: O sistema DEVE rotear cada pedido para um agente por habilidade,
  cota e custo, com failover automático quando um bate limite.
- **FR-002**: O sistema DEVE isolar cada trabalho de código num worktree e
  apresentar o diff antes de qualquer aplicação.
- **FR-003**: O sistema DEVE expor cota, custo diário e estado de cada agente.
- **FR-004**: O sistema DEVE permitir delegar tarefas entre agentes via MCP,
  com limite de profundidade e de fanout.
- **FR-005**: O sistema DEVE integrar GitHub (issues, PRs, revisão, merge) por
  `gh` autenticado, sem guardar token próprio.
- **FR-006**: O sistema DEVE vigiar o CI de PRs abertos (opt-in) e, ao falhar,
  comentar diagnóstico e abrir quarentena com a correção proposta.
- **FR-007**: O sistema DEVE servir UI instalável (PWA) e acessível por teclado.
- **FR-008**: O sistema DEVE aplicar orçamento diário em todo caminho que gasta.
- **FR-009**: O sistema DEVE recusar qualquer caminho que escape do projeto.
- **FR-010**: O sistema DEVE persistir conversas, tasks e config de forma atômica.

### Entidades principais

- **Conversa (thread)**: título, projeto, mensagens com agente, uso e custo.
- **Task**: worktree, branch, base, estado, diff, vínculo opcional com PR/quarentena.
- **Agente**: conta, runtime, modelos, cota, estado.
- **Projeto**: raiz, branch base, modo git, config de watcher.
- **Uso (ledger)**: amostra por run com custo conhecido ou `n/d`.

## Critérios de sucesso

- **SC-001**: 12 suítes de teste verdes em sequência, sem intervenção manual.
- **SC-002**: Nenhuma rota de arquivo aceita escape de diretório (25 checagens).
- **SC-003**: Custo por run visível quando o provedor informa; `n/d` quando não.
- **SC-004**: Toda entrega desta spec tem screenshot em `ops/out/` e CI verde.

## Premissas

- Uso em máquina única, usuário único; sem multiusuário concorrente.
- Os CLIs dos agentes estão instalados e autenticados na máquina.
- Windows é o alvo principal (PowerShell), com código portável onde é barato.
- Sem TLS: acesso remoto é para rede confiável.
