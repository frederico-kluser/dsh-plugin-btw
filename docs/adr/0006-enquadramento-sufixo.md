# ADR-0006 — Enquadramento do sufixo

- **Status:** 🟡 Provisório — o padrão **D0** (`append`) vale até F0-09
- **Fonte:** ROADMAP.md §5.1 (`ADR-06`)
- **Status no ROADMAP:** 🟡 (D0)
- **Tarefas afetadas:** **F0-09**

## Contexto

RC-22, Q2.

## Decisão

**Enquadramento do sufixo.** **D0:** anexar o `RequestUserInput` ao prefixo balanceado (o serializador **funde** com a última mensagem `user` do fio). **D1 alternativo:** cortar um nível a mais (até o último `assistant`) e **reinjetar o texto da cauda dentro da pergunta lateral**, formando um turno `user` novo após uma "saída do modelo" (unidade de cache exata). **Regra de troca:** adotar D1 se o hit-rate medido for ≥ 10 p.p. melhor.

## Alternativas

- **D0** — anexar o `RequestUserInput` ao prefixo balanceado; o serializador funde com a última mensagem `user` do fio (padrão provisório).
- **D1** — cortar um nível a mais (até o último `assistant`) e reinjetar o texto da cauda dentro da pergunta lateral, formando um turno `user` novo após uma "saída do modelo" (unidade de cache exata).

## Consequências

Padrão provisório (🟡): as tarefas do ROADMAP §9 já o assumem; o *spike* **F0-09** decide e, se a decisão mudar, este ADR é atualizado e as tarefas afetadas são reabertas (ROADMAP §5, preâmbulo).

## Regra de troca

Adotar **D1** se o *hit-rate* medido for ≥ 10 p.p. melhor que **D0**.

## Tarefas

**F0-09**

## Evidência (F0-09)

Spike real **bloqueado na autenticação (HTTP 401)** com a chave disponível no
ambiente do Mac; nenhuma chamada paga. Δ = mediana(D1) − mediana(D0) e Δ_pool dos
28 pares (b-live + c + d + e) ficaram **não medidos**, portanto a **regra de troca
não foi aplicada** e o status permanece **🟡 Provisório — D0** (anexar/fundir)
até a F0-GATE ou uma reexecução da F0-09 com chave válida — ver
[`docs/spikes/cache-viability.md`](../spikes/cache-viability.md).

O harness da F0-09 já implementa as duas variantes exatamente como descritas
(`side.ts`: D0 = prefixo balanceado + sufixo; D1 = corte até ao último `assistant`
sem `tool-call` + reinjeção da cauda em `<recent-activity>`, args ≤ 400 chars),
com par despachado concorrente no mesmo snapshot, ordem aleatória e Δ por par —
pronto para medir D0 × D1 em b-live, b-hold, c, d e e.
