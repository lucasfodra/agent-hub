# Especificação: Diagnóstico e observabilidade

**Feature Branch**: `002-diagnostico`

**Criada**: 2026-11-01

**Status**: Draft (próxima a implementar)

**Entrada**: "não temos sistema de bug nenhum; quando algo falha à noite eu fico
cego" — hoje só existe `/api/health`, mensagens na tela e o ledger de uso.

## Cenários de usuário e teste

### História 1 — Descobrir o que quebrou sem estar na frente da máquina (P1)

Como dono, quero abrir o hub e ver **quando** e **por quê** algo falhou nas
últimas horas: erro do servidor, requisição recusada, agente que estourou tempo,
watchdog que não rodou.

**Por que P1**: hoje um `unhandledRejection` derruba o processo sem deixar rastro.

**Teste independente**: `node ops/test-diagnostics.mjs` — provoca um erro de rota,
lê `/api/diagnostics`, confere a entrada e o resumo.

**Cenários de aceite**:

1. **Dado** o hub no ar, **quando** uma rota interna lança exceção, **então** o
   erro aparece em `/api/diagnostics` com hora, rota, mensagem e stack curta, e o
   processo **continua vivo**.
2. **Dado** um `unhandledRejection`, **então** ele é registrado e o hub continua
   servindo.
3. **Dado** o painel de diagnóstico aberto, **quando** clico `copiar`, **então**
   recebo um JSON com versão, uptime, contadores e os últimos 20 erros.

---

### História 2 — Ver o erro no navegador (P2)

Como usuário, quero que erro de JS na UI não desapareça: fica registrado e
aparece numa faixa discreta com "copiar diagnóstico".

**Por que P2**: hoje o erro só existe no console de quem estava olhando.

**Teste independente**: teste de UI injeta `throw` e confere a entrada em
`/api/diagnostics` (client) e a faixa visível.

**Cenários de aceite**:

1. **Dado** um `window.onerror`, **então** o evento vai para o servidor com a rota
   e a mensagem (sem dados sensíveis).
2. **Dado** erro recente, **então** a faixa mostra contagem e botão de copiar.

### Casos de borda

- Log cresce sem limite → rotação por tamanho (máx. 500 entradas / 512 KB).
- Erro repetido 100x/s → agregação por assinatura (mensagem + rota) com contador.
- Token ou caminho sensível na mensagem → redigir `?t=`, `token` e caminho do usuário.
- Disco cheio → falha de escrita não derruba o hub (só loga no console).

## Requisitos

### Funcionais

- **FR-001**: O sistema DEVE registrar erro de servidor, de rota, de agente e de
  cliente em `state/errors.jsonl`, com rotação.
- **FR-002**: O sistema DEVE expor `GET /api/diagnostics` com uptime, versão do
  Node, memória, contadores por hora e últimas entradas.
- **FR-003**: O sistema DEVE instalar handlers de `unhandledRejection` e
  `uncaughtException` que registram e **não** derrubam o processo.
- **FR-004**: A UI DEVE ter um painel de diagnóstico acessível pela paleta
  (`Ctrl+K` → "diagnóstico") com botão `copiar`.
- **FR-005**: A UI DEVE capturar `window.onerror`/`unhandledrejection` e enviar
  ao servidor no máximo 1 evento por minuto por assinatura.
- **FR-006**: Toda entrada DEVE ser redigida (token, query `?t=`, caminho do
  usuário trocado por `~`).
- **FR-007**: O painel DEVE mostrar o estado das peças: SSE conectado, sessão de
  shell, watcher por projeto e espaço em disco do `state/`.

### Entidades

- **EntradaDeErro**: `ts`, `origem` (server|rota|agente|cliente), `rota`,
  `mensagem`, `stack?`, `contador`, `assinatura`.
- **Diagnóstico**: snapshot calculado (não persistido).

## Critérios de sucesso

- **SC-001**: Um erro forçado em rota aparece em `/api/diagnostics` em < 1 s e o
  hub segue respondendo `200` em `/api/health`.
- **SC-002**: `unhandledRejection` não encerra o processo (verificado por teste).
- **SC-003**: `state/errors.jsonl` nunca passa de 512 KB.
- **SC-004**: `copiar diagnóstico` produz JSON válido com as últimas 20 entradas.

## Premissas

- Um usuário por máquina: não há separação de logs por usuário.
- Sem telemetria externa: nada sai da máquina.
- O painel é local; em modo remoto, diagnóstico é somente leitura.
