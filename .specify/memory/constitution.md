# Constituição do HUB

> Orquestrador local de agentes (Claude, Codex, Antigravity, DeepSeek) sobre um
> projeto de código, com isolamento por worktree, cota e custo visíveis.
> Esta constituição vale para todo spec/plan/task deste repositório.

## Princípios fundamentais

### I. Verificação antes de "pronto" (NÃO NEGOCIÁVEL)

Nenhuma mudança é declarada pronta sem **prova executada**: teste rodado,
comando executado ou screenshot capturado na mesma sessão. "Deve funcionar" não é
evidência. Quando algo não puder ser verificado (ex.: clique de instalação em
navegador headless), isso é dito explicitamente na entrega, com o motivo.

### II. Honestidade numérica

Custo, uso e tempo só aparecem com número **medido**. O que é estimativa leva
`†`; o que não é reportado pelo provedor leva `n/d`. Proibido preencher lacuna com
número plausível, inventar duração de run antiga ou apresentar estimativa como
medição.

### III. Zero dependências, zero build

Node ≥ 22.6 executando TypeScript por *type stripping*; frontend em DOM puro, sem
framework; nenhum `npm install` no caminho de execução. Biblioteca nova só entra
se for impossível fazer com a stdlib — e a justificativa fica no `plan.md`.

### IV. Local por padrão, remoto é opt-in

O hub escuta em `127.0.0.1`. Expor na rede exige `HUB_HOST`, token e, de
preferência, `remote.readOnly`. Toda defesa de entrada (`Host`, `Origin`, token,
`safePath`, limites de corpo e de arquivo) é pré-requisito, não enfeite.

### V. Ação externa é explícita

O que sai da máquina — `git push`, abrir PR, comentar, mergear, publicar issue —
só acontece depois de um clique/confirmação humana, mesmo quando o agente executa
o resto sozinho. Automação que gasta cota ou escreve no GitHub é opt-in e tem
teto por hora.

### VI. Estado recuperável

`threads.json`, `tasks.json`, `hub.config.json` e correlatos são gravados de
forma atômica (temporário + rename). Crash não pode truncar conversa nem config;
no pior caso, a versão anterior permanece.

## Restrições de segurança

- Caminho recebido de fora passa por `safePath` (resolve + prefixo com separador).
- Estático serve apenas `apps/web`, comparando com separador.
- Corpo de requisição ≤ 1 MB; arquivo lido/editado ≤ 300 KB; comando de shell ≤ 2000 chars.
- Orçamento diário vale em **todos** os pontos que gastam (run, compare, revisão, watcher).
- O shell é PowerShell real com os poderes do usuário: o guarda de risco é
  tripwire, não sandbox — e isso está escrito em `SECURITY.md`.

## Fluxo de trabalho (Spec-Driven Development)

1. `spec` — o que e por quê, com critérios de aceite testáveis.
2. `plan` — como, com restrições técnicas e estratégia de teste.
3. `tasks` — passos pequenos, ordenados, cada um verificável.
4. Implementação **com teste junto**; cada item fecha com teste + screenshot
   quando há UI + `commit` + `push` + CI verde.
5. `converge` — comparar o que foi especificado com o que existe e transformar a
   diferença em novas tasks.

## Governança

Esta constituição vence qualquer prática que a contradiga. Emenda exige mudança
neste arquivo, justificativa no `plan.md` da feature afetada e registro em
`CONTEXT.md` (decisões). Complexidade nova precisa de justificativa explícita;
simplicidade é o padrão.

**Versão**: 1.0.0 | **Ratificada**: 2026-11-01 | **Última emenda**: 2026-11-01
