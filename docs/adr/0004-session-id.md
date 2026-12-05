# ADR-0004 — Política de `sessionId`

- **Status:** ✅ **Aceito — D1 (omitir `sessionId`)**, decidido no spike **F0-09**
  (Q5: Δ = +0,015 p.p. < 5 p.p.) e consolidado no **F0-GATE**; **V1 proibida**
- **Fonte:** ROADMAP.md §5.1 (`ADR-04`)
- **Status no ROADMAP:** 🟡 (D1) → ✅
- **Tarefas afetadas:** F0-08 (spike), F0-09 (Q5), **F1-01** (detecta
  `registerExclusion`), **F1-07** (registra a exclusão se D0 for adotado), **F1-09**
  (teste de composição obrigatório), F5-01

## Contexto

RC-07, Q5. A chamada lateral pode (ou não) repetir o `sessionId` do pai no pedido
ao LLM. O `sessionId` não é um campo neutro no Host:

- `session-log-deepseek` contribui o campo `dsh_session_log` **somente** quando o
  pedido traz `sessionId` de sessão viva e nenhuma exclusão casa
  (`packages/session/session-log-deepseek/src/index.ts:210-224`). Após HTTP 2xx o
  adaptador chama `extensions.accept()`
  (`packages/llm/llm-deepseek/src/adapter.ts:176`), e o aceite **grava
  `session-log-deepseek/delivery-accepted` no log do pai**
  (`session-log-deepseek/src/index.ts:266-274`) — o que **viola o R2** (zero
  escrita na sessão-pai).
- `session-checkpoint-policy` faz `await ctx.sessions.flush(session)` antes de
  todo `llm/stream` com `sessionId` vivo (`session-checkpoint-policy/src/index.ts:64-68`),
  um custo de durabilidade por pedido lateral.
- O adaptador envia `x-deepseek-harness-session-id` só com `sessionId`
  (`llm-deepseek/src/adapter.ts:157-161`); o header pode dar afinidade/atribuição
  ao cache do provedor (Q5, o *ganho* real é medido na F0-09).

A tensão: omitir `sessionId` (D1) é comprovadamente zero-write, mas pode perder
afinidade de cache; passar `sessionId` (D0) exige neutralizar o upload e o aceite
via `registerExclusion`.

## Decisão

**Política de `sessionId`.** **D1 (padrão provisório): omitir `sessionId`** na
chamada lateral (evita `dsh_session_log`/`delivery-accepted` no log do pai e o
`flush` fail-closed; o *cursor* do replay não interfere). **D0 alternativo:**
passar `sessionId` **+** `ctx.sessionLogDeepSeek.registerExclusion(r => r.purpose === 'btw')`,
só se `typeof ctx.sessionLogDeepSeek?.registerExclusion === 'function'` no host
em execução; se a função não existir, **degradar para omitir** (nunca passar
`sessionId` sem exclusão). **V1 (passar `sessionId` sem exclusão) é proibida**:
é a única variante que escreve `delivery-accepted` no log do pai. **Regra de
troca:** adotar D0 só se o *spike* medir ganho de *hit-rate* ≥ 5 p.p. (mediana,
≥ 10 tentativas) com `sessionId`. **Em qualquer caso**: teste de composição real
(adaptador DeepSeek + `session-log-deepseek` + `llm-mock-server`) provando
**0 eventos novos no pai** e **sem `dsh_session_log`** no corpo.

## Alternativas

- **D1** — omitir `sessionId` na chamada lateral (padrão provisório). Zero efeito
  no pai por construção; custo: sem `x-deepseek-harness-session-id`, possível
  perda de afinidade de cache (a medir na F0-09).
- **D0** — passar `sessionId` **+** `registerExclusion(r => r.purpose === 'btw')`.
  Zero efeito no pai desde que a exclusão exista; custo: 1 `flush` do checkpoint
  por chamada e o corpo `dsh_session_log` do upload (medidos na F0-08, abaixo).
- **V1 — passar `sessionId` sem exclusão.** Descartada **por violar o R2** com
  evidência: `seq +1` e `session-log-deepseek/delivery-accepted` no log do pai em
  cada chamada (F0-08).

## Consequências

- Positivas: D1 mantém a chamada lateral zero-write sem depender da versão do
  host; D0 fica como caminho de otimização de cache com custo conhecido e
  elegível só após a medição real da F0-09.
- Negativas / custos: D1 abre mão de qualquer afinidade por `sessionId`; D0 paga
  o `flush` do checkpoint (~+0,3 ms local, inconclusivo) e o corpo de upload
  (`dsh_session_log` de 3354 B na 1ª chamada / 1114 B nas seguintes no spike).
- Riscos residuais: `registerExclusion` ausente em hosts/versões futuras (regra
  de compat: degradar para omitir) e a medição de hit-rate da F0-09 ainda poder
  favorecer D1.

## Regra de troca

Adotar **D0** só se o *spike* medir ganho de *hit-rate* ≥ 5 p.p. (mediana, ≥ 10
tentativas) com `sessionId`. Em qualquer caso: teste de composição real
(adaptador DeepSeek + `session-log-deepseek` + `llm-mock-server`) provando
**0 eventos novos no pai** e **sem `dsh_session_log`** no corpo.

## Tarefas

**F0-08**, F0-09; teste F1-09. Consumidores: F1-01 (compat de
`registerExclusion`), F1-03/F1-07 (política e `apply`).

## Evidência (F0-08)

Spike offline, composição real do Host (LlmRuntime + adaptador DeepSeek real +
serializador real + `session-log-deepseek` + `session-checkpoint-policy` +
`session-persistence-jsonl`) contra `llm-mock-server` em `127.0.0.1`, DSH
`0.2.3-alpha.3` (commit `841f76d3c5`), node `v24.19.0`, executado no Mac mini.
Matriz 4 composições × 4 variantes, 3 chamadas laterais consecutivas por célula;
protocolo, tabela completa, controles K1–K3 e inventário em
[`docs/spikes/zero-write.md`](../spikes/zero-write.md) e
`spikes/zero-write/results/zero-write.json`. 32 testes (12 células + 4 "n/a" +
K1–K3/K3b + self-tests) verdes em ~1,9 s.

| Composição | V1 (sem exclusão) | V2 (`sessionId` + exclusão) | V3 (sem `sessionId`) | V4 (`purpose` ausente) |
|---|---|---|---|---|
| C0 = persistence + log + checkpoint | **`seq +1`** / `dsh_session_log` sim / Δflush 1 | `seq +0` / sem campo / Δflush 1 | `seq +0` / sem campo / Δflush 0 | ≈ V1 (`seq +1` / campo sim / Δflush 1) |
| C1 = persistence + checkpoint | `seq +0` / sem campo / Δflush 1 | n/a (sem SessionLog) | `seq +0` / sem campo / Δflush 0 | n/a |
| C2 = persistence + log | `seq +1` / campo sim / Δflush 0 | `seq +0` / sem campo / Δflush 0 | `seq +0` / sem campo / Δflush 0 | ≈ V1 |
| C3 = nua | `seq +0` / sem campo / Δflush 0 | n/a (sem SessionLog) | `seq +0` / sem campo / Δflush 0 | n/a |

Números que sustentam a decisão:

- **V2 em C0 = zero-write**: 0 eventos novos, 0 arquivo novo/alterado, sem
  `dsh_session_log`; o único efeito é 1 `flush` do checkpoint por chamada
  (C1 idem com `sessionId`). `registerExclusion` existe e é função.
- **V1/V4 em C0 violam o R2**: +1 evento
  `session-log-deepseek/delivery-accepted` por chamada, JSONL do pai alterado e
  `dsh_session_log` com 14 eventos na 1ª chamada / 1 nas seguintes (o aceite
  anterior), `bodyBytes` 3354/1114×2 contra 777 B sem o campo.
- **Custo do flush (Q5)**: TTFB mediano de 20 chamadas C0-V2 = 2,287 ms × C0-V3 =
  2,018 ms → **Δ +0,269 ms** na execução registrada (reexecução de aceitação:
  Δ +2,167 ms), sempre abaixo do limiar de 5 ms ⇒ **inconclusivo** local; a
  comparação real (rede/provedor) fica para F0-09/F1-10.
- **K1**: pedido de loop do pai (sem `purpose`) continua enviando
  `dsh_session_log` (14 eventos) depois de laterais V2 — a exclusão é por
  `purpose` e não machuca o pai.
- **K2**: exclusão registrada depois de uma chamada V1 não desfaz o evento já
  escrito (sem rollback); **K3/K3b**: corte balanceado aceito pelo serializador
  real com `pendingToolCall` e `partialParallelBatch` (HTTP 200).

Portanto: a F0-08 **não** descarta D0 (V2 em C0 cumpre e `registerExclusion`
existe), mas a F0-09 mediu o ganho e ele ficou abaixo do limiar: a chamada
"pass-and-exclude" deu **99,65%** de hit e a "omit" deu **99,63%** (n=10+10) ⇒
**Δ = +0,015 p.p. < 5 p.p.** ⇒ **D1 (omitir `sessionId`)**. D0 continua
documentado como alternativa e só pode ser adotado se (i) `typeof
ctx.sessionLogDeepSeek?.registerExclusion === 'function'` e (ii) um novo spike
medir Δ ≥ 5 p.p. na rota oficial. O teste obrigatório da F1-09 é o de composição
real descrito na Decisão (0 eventos/0 `delivery-accepted`/sem campo), nos
caminhos D1 e D0, com o controle K1.

## Evidência (F0-09)

- Q5 em `docs/spikes/cache-viability.md`: `pass-and-exclude` 99,65% × `omit`
  99,63% (n=10+10) ⇒ Δ **+0,015 p.p.**; o veredito é conservador porque a rota
  OpenRouter usada na medição não transporta o header
  `x-deepseek-harness-session-id` — o efeito literal do header fica para a
  revalidação na API oficial (F1-10/F5-03).
- Matriz 4×4 de `docs/spikes/zero-write.md` (F0-08): V1/V4 violam o R2
  (`delivery-accepted` no log do pai, `dsh_session_log` presente, `bodyBytes`
  3354/1114×2 contra 777 B); V2 (D0 com exclusão) é zero-write mas custa 1
  `flush` por chamada; V3 (D1) é zero-write sem `flush`.
- Custo real da medição: US$ 1,2338 (113/113 repetições válidas; ver a seção
  "Desvio de rota" do gate). A decisão **não muda** o padrão provisório.
