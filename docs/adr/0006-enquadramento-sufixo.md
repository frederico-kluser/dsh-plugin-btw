# ADR-0006 — Enquadramento do sufixo

- **Status:** ✅ Aceito — **D0 (anexar/fundir)** (decidido por números na F0-09; confirmação final no F0-GATE)
- **Fonte:** ROADMAP.md §5.1 (`ADR-06`)
- **Status no ROADMAP:** 🟡→ aplicação no F0-GATE (medição F0-09 concluída: D0)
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
**Medido na F0-09: Δ_pool = −0,14 p.p.** nos 28 pares (b-live + c + d + e) ⇒ a
regra **não** troca; **D0 mantém-se**.

## Tarefas

**F0-09**

## Evidência (F0-09)

Medição **real** da rota OpenRouter autorizada em 2026-12-04/05
(`deepseek/deepseek-v4.1-flash`, provedor pinado `Wafer`; desvio de rota em
[`docs/spikes/cache-viability.md`](../spikes/cache-viability.md)). Pares D0 × D1
despachados no mesmo snapshot, concorrentes e em ordem aleatória, n=7 por cenário
(28 pares no pool de decisão); custo real **US$ 1,2338**; hit-rate mediano:

| Cenário (n=7 pares) | D0 | D1 | Δ (D1−D0) |
|---|---|---|---|
| b-live (1.º chunk do stream, input 3K) | 94,91% | **99,09%** | **+4,20 p.p.** |
| b-hold (pedido do pai segurado) — informativo | 94,89% | **99,09%** | +4,20 p.p. |
| c (ferramenta `hold` a correr) | **99,71%** | 99,58% | −0,03 p.p. |
| d (lote paralelo parcial `lookup`+`hold`) | **99,70%** | 99,51% | −0,27 p.p. |
| e (2.º passo segurado, `tool(A)` commitada) | **99,47%** | 99,45% | +0,02 p.p. |
| **Pool de decisão (28 pares)** | **medição D0 = 99,70%** | D1 = 99,55% | **Δ_pool = −0,14 p.p.** |

- A regra exige **Δ_pool ≥ +10 p.p.** e **nenhum cenário < −5 p.p.**:
  Δ_pool = **−0,14 p.p.** e todos os cenários dentro de ±4,2 p.p. ⇒ **D0
  (anexar/fundir)** continua a ser a decisão, agora **com números**.
- Nota: em turnos abertos com input grande (b-live/b-hold) D1 é +4,2 p.p.
  melhor, porque o input de ~3K do turno ainda não está cacheado; o ganho não se
  generaliza aos restantes estados nem atinge o limiar de troca.
- Recomendação para F1-03: framing **D0**; a nota de b-live fica registada para
  eventual revisão se o produto quiser otimizar especificamente o 1.º passo de
  um turno com input grande.
