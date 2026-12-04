# ADR-0003 — Pedido lateral = espelho do pedido do loop (cache-safe)

- **Status:** ✅ Aceito
- **Fonte:** ROADMAP.md §5.1 (`ADR-03`)
- **Status no ROADMAP:** ✅
- **Tarefas afetadas:** F1-02/03; F1-09

## Contexto

RC-01, RC-03, RC-04, RC-09, RC-10.

## Decisão

**Pedido lateral = espelho do pedido do loop** (`agent-loop/src/agent.ts:716-723`): leituras **síncronas na mesma tick** `requestHeader()` + `deriveMessages()` + `toolHistory()`; rota = `requestHeader().config` via `prepareCall(config, signal, configure)`; `messages = [...derived.slice(0, cut), RequestUserInput]`; `tools = header.tools`; `toolHistory`; **sem `system`**; **sem `tool_choice`**; `maxTokens` limitado; `purpose: 'btw'`; revalidar o prefixo com a lógica do serializador e **falhar fechado**. Sem `requestHeader()` (nenhum pedido ainda) → recusar com mensagem clara (não há cache a preservar).

## Alternativas

- Não registadas como alternativas no ROADMAP §5.1: o padrão é o espelho do pedido do loop (`agent-loop/src/agent.ts:716-723`).

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

## Regra de troca

Não aplicável — decisão aceita (✅). O prefixo é revalidado pela lógica do serializador e falha fechado.

## Tarefas

F1-02/03; F1-09

## Evidência (F0-09)

Spike de viabilidade com API real **bloqueado na autenticação**: o endpoint oficial
`https://api.deepseek.com/anthropic` respondeu **HTTP 401** ("api key inválida") ao
pedido mínimo de pré-voo e ao turno do pai, com a única chave exportada no ambiente
do Mac (`DEEPCLAUDE_API_KEY`, o mesmo nome usado pelo row `llm-deepseek` do perfil
`web` real). Nenhuma chamada paga ocorreu (ledger: US$ 0,0002, só mock) e os
critérios de cache (Q1–Q3, Q5–Q7, Q11, controlos C0–C3, K2) ficaram **não medidos**
— ver [`docs/spikes/cache-viability.md`](../spikes/cache-viability.md).

O que a F0-09 entrega mesmo assim: harness reproduzível (`spikes/cache/`), smoke
offline `--mock --reps 1` com exit 0, `--dry-run` com custo nominal por fase,
fixtures rotulados de mock e as regras numéricas do PASSO 6 já codificadas em
`analyze.ts`. O pedido lateral continua a ser o espelho do loop (**sem `system`,
sem `tool_choice`, com `tools`/`toolHistory` do pai**) e a revalidação do prefixo
continua fail-closed — a decisão de arquitetura não muda. Os números reais
(hit-rate por cenário, K2') ficam pendentes para a **F1-10** ou para uma
reexecução da F0-09 com chave válida; a regra de troca desta ADR não foi aplicada.
