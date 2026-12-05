# ADR-0003 — Pedido lateral = espelho do pedido do loop (cache-safe)

- **Status:** ✅ Aceito (confirmado pela medição real da F0-09)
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

Medição **real** da rota autorizada pelo titular em 2026-12-04/05 (Mac mini,
`deepseek/deepseek-v4.1-flash`, provedor OpenRouter pinado `Wafer`; desvio de rota
registado em [`docs/spikes/cache-viability.md`](../spikes/cache-viability.md) — a
chave DeepSeek oficial do ambiente deu HTTP 401 e o titular autorizou a rota
OpenRouter). 113/113 repetições válidas; custo real **US$ 1,2338** (teto 2,00).

- **Hipótese R3 confirmada**: chamada lateral como espelho do loop acerta
  **mediana de 99,63%** do prefixo em repouso após `turn/end` (a0, n=10;
  p10 = 99,56%; mín 99,56%, máx 99,83%) e **99,84%** no hit-best3.
- **Negativo decisivo**: omitir `tools`/`toolHistory` derruba o hit para
  **0,00%** (n=5) — o prefixo muda desde o token zero.
- Estados de turno aberto: b-live **94,91% (D0)** / **99,09% (D1)**; c 99,71/99,58%;
  d 99,70/99,51%; e 99,47/99,45% (n=7 pares cada) — o desenho mantém-se
  cache-safe em todos os cenários.
- Controlos: C0 99,97%; C1 `cached`=0 na base nova; C2 paridade de fio
  `identical=true`; C3 Δ(input+cacheRead)=0 e cacheRead crescente.
- Regra de troca do ADR-03: **mediana(a0) 0,996 ≥ 0,80** e tools omitidas
  0,000 ≤ 0,996 − 0,30 ⇒ **ADR-03 confirmado**. K2' = 0,90 (limite) e
  K2_OPEN = 0,90; a confirmação do K2 na **API oficial** fica pendente (K2_OPEN
  para o F0-GATE; a rota oficial continua 401).
