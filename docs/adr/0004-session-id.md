# ADR-0004 — Política de `sessionId`

- **Status:** 🟡 Provisório — o padrão **D1** (omitir `sessionId`) vale até F0-08/F0-09
- **Fonte:** ROADMAP.md §5.1 (`ADR-04`)
- **Status no ROADMAP:** 🟡 (D1)
- **Tarefas afetadas:** **F0-08**, F0-09; teste F1-09

## Contexto

RC-07, Q5.

## Decisão

**Política de `sessionId`.** **D1 (padrão provisório): omitir `sessionId`** na chamada lateral (evita `dsh_session_log`/`delivery-accepted` no log do pai e o `flush` fail-closed; o *cursor* do replay não interfere). **D0 alternativo:** passar `sessionId` **+** `ctx.sessionLogDeepSeek.registerExclusion(req => req.purpose === 'btw')`. **Regra de troca:** adotar D0 só se o *spike* medir ganho de *hit-rate* ≥ 5 p.p. (mediana, ≥ 10 tentativas) com `sessionId`. **Em qualquer caso**: teste de composição real (adaptador DeepSeek + `session-log-deepseek` + `llm-mock-server`) provando **0 eventos novos no pai** e **sem `dsh_session_log`** no corpo.

## Alternativas

- **D1** — omitir `sessionId` na chamada lateral (padrão provisório).
- **D0** — passar `sessionId` **+** `ctx.sessionLogDeepSeek.registerExclusion(req => req.purpose === 'btw')`.

## Consequências

Padrão provisório (🟡): as tarefas do ROADMAP §9 já o assumem; o *spike* **F0-08/F0-09** decide e, se a decisão mudar, este ADR é atualizado e as tarefas afetadas são reabertas (ROADMAP §5, preâmbulo).

## Regra de troca

Adotar **D0** só se o *spike* medir ganho de *hit-rate* ≥ 5 p.p. (mediana, ≥ 10 tentativas) com `sessionId`. Em qualquer caso: teste de composição real (adaptador DeepSeek + `session-log-deepseek` + `llm-mock-server`) provando **0 eventos novos no pai** e **sem `dsh_session_log`** no corpo.

## Tarefas

**F0-08**, F0-09; teste F1-09
