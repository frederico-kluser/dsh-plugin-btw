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
