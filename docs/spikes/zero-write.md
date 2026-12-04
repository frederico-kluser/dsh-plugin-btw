# Spike F0-08 — zero-write: efeitos de `sessionId`, `purpose` e `registerExclusion`

> Executado no Mac mini contra o checkout buildado do DSH (somente leitura), com a
> **composição real** do Host e o `llm-mock-server` em `127.0.0.1` — zero rede
> externa, zero chave real. Dados completos por chamada em
> [`spikes/zero-write/results/zero-write.json`](../../spikes/zero-write/results/zero-write.json)
> (gerado por [`run-matrix.ts`](../../spikes/zero-write/run-matrix.ts) e commitado pelo Mac).
> Harness e API em [`spikes/zero-write/README.md`](../../spikes/zero-write/README.md).

## Resultado

- **V1 (passar `sessionId` sem exclusão) viola o R2**: em C0 cada chamada lateral
  acrescenta exatamente **1 evento `session-log-deepseek/delivery-accepted`** ao log
  do pai (`seq +1`), altera o JSONL persistido e sobe o campo `dsh_session_log`
  (1ª chamada com os **14** eventos do pai; 2ª/3ª com 1 evento — o `accept()` da
  chamada anterior). `V4 ≈ V1`: a exclusão só casa `purpose === 'btw'`.
- **V2 (passar `sessionId` + `registerExclusion(r => r.purpose === 'btw')`) é
  zero-write de fato**: 0 eventos novos, 0 arquivo novo/alterado, **sem
  `dsh_session_log`**; o único efeito é o **`flush` do checkpoint** (1 por chamada
  em C0/C1), que é o desenho do `session-checkpoint-policy`.
- **V3 (omitir `sessionId`) é zero-write por construção**: 0 eventos, sem campo,
  sem header `x-deepseek-harness-session-id` e **sem flush** (o checkpoint ignora
  pedidos sem `sessionId`).
- **C1/C3** (sem `session-log-deepseek`) não têm efeito de log em nenhuma
  variante; **C2/C3** (sem checkpoint) não têm `flush` por pedido.
- **Custo medido**: `flush` do checkpoint ≈ **+0,269 ms** na mediana de TTFB
  (20 chamadas, C0-V2 2,287 ms × C0-V3 2,018 ms — abaixo do limiar de 5 ms,
  não conclusivo; latência real fica para a F0-09/F1-10). Corpo: `dsh_session_log`
  leva o corpo de **777 B** (V2/V3) para **3354 B** na 1ª chamada V1/V4 e
  **1114 B** nas seguintes (tabela abaixo).
- **Controles K1–K3 confirmados**: o pedido de loop do pai continua subindo o log
  (a exclusão é por `purpose`), `registerExclusion` posterior não desfaz evento já
  escrito e o corte balanceado é aceito pelo serializador real em `pendingToolCall`
  e `partialParallelBatch` (HTTP 200 do mock).
- **ADRs**: as 7 hipóteses do PASSO 3 foram confirmadas. A F0-08 **não descarta**
  D0: V2 em C0 cumpre (0 eventos, sem campo) e `registerExclusion` existe, então o
  **ADR-04 permanece `Provisório — D1` até a F0-09/F0-GATE** (ver
  [Decisão do ADR-04](#decisão-do-adr-04)).

## Método

- **Versões** (medidas na execução de `2026-12-04T23:07:34Z`):
  DSH `0.2.3-alpha.3` (commit `841f76d3c5`, build fresco), `node v24.19.0`,
  `darwin/arm64` (macOS 27.2), checkout `/Volumes/Ext2TB/Projects/deepseek-harness`.
  Nenhum teste fixa versão: `DSH_CHECKOUT` é entrada e `loadDsh` importa por
  `pathToFileURL`.
- **Composição real** (`composeReal`): `Context` do checkout +
  `mountAgentLoopTestDependencies` (LlmRuntime, SessionStore, SessionProjection,
  SystemPrompt, ToolRuntime, ToolRegistry nativo, AgentRegistry) e, nesta ordem:
  `deepseek-llm-api-extensions`, `session-log-deepseek` (só em C0/C2),
  `session-persistence-jsonl` (`{ root: <tmp>/sessions, compression: 'none' }`; só
  com persistence), `session-checkpoint-policy` (só em C0/C1),
  `deepseek-auth`, `llm-deepseek-api-key` (`{ baseURL: mock.baseURL }` — o
  **adaptador DeepSeek real** e o serializador real). `llm-mock-server` responde
  `{ sequence: ['success'], repeatLast: true, apiKey: 'mock-key-btw-spike' }`.
- **Chave fictícia**: `process.env.DEEPSEEK_API_KEY = 'mock-key-btw-spike'`
  (restaurada no `close()`); o mock rejeita qualquer outra com 401 (teste
  dedicado). `DSH_HOME` = `fs.mkdtempSync` sob `/Volumes/Ext2TB/tmp` (o
  `.anonymous-user-id` nunca toca `~/.dsh`).
- **Medição**: cada célula = 1 composição nova + 1 pai `idleConversation` + **3
  chamadas laterais consecutivas**. Antes/depois de cada chamada,
  `snapshotWorld` (oráculo) hasheia o log de eventos e os `*.jsonl` do
  `sessionsRoot`; o `flushCount()` é lido **antes** do flush do oráculo. Δ
  `session.seq`, tipos novos, hash dos eventos, arquivos novos/alterados, Δ
  flush, `dsh_session_log` (presença/nº de eventos/contém `delivery-accepted`),
  headers `x-deepseek-harness-*` e `bodyBytes` saem do **registro HTTP real** do
  mock. TTFB = `performance.now()` até o 1º chunk, 20 chamadas na mesma
  composição (mediana); informativo, mock de milissegundos.
- **Comandos** (Mac; `scripts/remote/mac.sh` a partir do Acer — G1):

  ```bash
  # testes (32 casos)
  scripts/remote/mac.sh -- 'export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness; node --test spikes/zero-write/zero-write.test.ts'

  # matriz completa (grava spikes/zero-write/results/zero-write.json)
  scripts/remote/mac.sh -- 'export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness; node spikes/zero-write/run-matrix.ts'

  # inventário do perfil web
  scripts/remote/mac.sh -- 'export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness; DSH_HOME=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/zero-write/home node "$DSH_CHECKOUT/apps/cli/lib/bin.js" --profile web --dump-config 2>/dev/null | grep -nE "session-log-deepseek|session-checkpoint-policy|session-title|timeline"'
  ```

## Matriz

Composições: **C0** = persistence + SessionLog + Checkpoint; **C1** = persistence +
Checkpoint (sem SessionLog); **C2** = persistence + SessionLog (sem Checkpoint);
**C3** = nua. Variantes: **V1** = `sessionId` do pai, sem exclusão; **V2** =
`sessionId` + exclusão `purpose === 'btw'`; **V3** = sem `sessionId`; **V4** =
`sessionId` + exclusão registrada, `purpose` ausente (controle negativo). V2/V4
são **n/a** em C1/C3 (sem SessionLog não há exclusão nem campo a medir).

Visão 4×4 (`Δ seq` / `dsh_session_log` / `Δ flush` por chamada):

| Composição | V1 | V2 | V3 | V4 |
|---|---|---|---|---|
| **C0** | +1 / sim (14,1,1) / 1 | 0 / não / 1 | 0 / não / 0 | +1 / sim (14,1,1) / 1 |
| **C1** | 0 / não / 1 | n/a | 0 / não / 0 | n/a |
| **C2** | +1 / sim (14,1,1) / 0 | 0 / não / 0 | 0 / não / 0 | +1 / sim (14,1,1) / 0 |
| **C3** | 0 / não / 0 | n/a | 0 / não / 0 | n/a |

Detalhe das 12 células medidas (3 chamadas consecutivas; hash sha256 do log em
10 hex **antes→depois** de cada chamada; valores de uma execução — os eventos
carregam `time`/ids, então o invariante é *muda × não muda*):

| Célula | Δ `seq` | Eventos novos | Hash dos eventos (antes→depois) | Arquivos novos | Arquivo alterado | Δ flush | `dsh_session_log` (nº eventos; accepted) | Headers `x-deepseek-harness-*` | bodyBytes |
|---|---|---|---|---|---|---|---|---|---|
| C0-V1 | 1,1,1 | `session-log-deepseek/delivery-accepted×1` (3×) | 113e1819bd→7ea6c9a8ab · 7ea6c9a8ab→9ad6bf53e7 · 9ad6bf53e7→5aa1f17968 | — | `_no-cwd/btw-spike-parent-1/session.v4.jsonl` | 1,1,1 | 14,1,1; não,sim,sim | `user-id`, `session-id` | 3354,1114,1114 |
| C0-V2 | 0,0,0 | — | e851bbe893→e851bbe893 (3×) | — | — | 1,1,1 | não | `user-id`, `session-id` | 777,777,777 |
| C0-V3 | 0,0,0 | — | 0421211975→0421211975 (3×) | — | — | 0,0,0 | não | `user-id` | 777,777,777 |
| C0-V4 | 1,1,1 | `delivery-accepted×1` (3×) | 7907b6ae0d→38e243986f · 38e243986f→ea59428fff · ea59428fff→f69782f112 | — | `_no-cwd/btw-spike-parent-1/session.v4.jsonl` | 1,1,1 | 14,1,1; não,sim,sim | `user-id`, `session-id` | 3354,1114,1114 |
| C1-V1 | 0,0,0 | — | 68358ec468→68358ec468 (3×) | — | — | 1,1,1 | não | `user-id`, `session-id` | 777,777,777 |
| C1-V3 | 0,0,0 | — | ee2bdf962c→ee2bdf962c (3×) | — | — | 0,0,0 | não | `user-id` | 777,777,777 |
| C2-V1 | 1,1,1 | `delivery-accepted×1` (3×) | c25ac21402→1bd4e170a1 · 1bd4e170a1→8e4d2f0180 · 8e4d2f0180→0bc54f41e0 | — | `_no-cwd/btw-spike-parent-1/session.v4.jsonl` | 0,0,0 | 14,1,1; não,sim,sim | `user-id`, `session-id` | 3354,1114,1114 |
| C2-V2 | 0,0,0 | — | 0c95893220→0c95893220 (3×) | — | — | 0,0,0 | não | `user-id`, `session-id` | 777,777,777 |
| C2-V3 | 0,0,0 | — | f85678ff25→f85678ff25 (3×) | — | — | 0,0,0 | não | `user-id` | 777,777,777 |
| C2-V4 | 1,1,1 | `delivery-accepted×1` (3×) | 3b6745bf31→d8f2e6e47c · d8f2e6e47c→58246577f6 · 58246577f6→23a70b3b58 | — | `_no-cwd/btw-spike-parent-1/session.v4.jsonl` | 0,0,0 | 14,1,1; não,sim,sim | `user-id`, `session-id` | 3354,1114,1114 |
| C3-V1 | 0,0,0 | — | 659fa82ffd→659fa82ffd (3×) | — | — | 0,0,0 | não | `user-id`, `session-id` | 777,777,777 |
| C3-V3 | 0,0,0 | — | 9ba6335bb5→9ba6335bb5 (3×) | — | — | 0,0,0 | não | `user-id` | 777,777,777 |

Leituras da tabela:

- O **pai `idleConversation` tem 14 eventos**; a 1ª chamada V1/V4 sobe esses 14 e
  grava o aceite; as chamadas 2-3 só reenviam o aceite anterior (1 evento) —
  é o efeito do `accept()` no sufixo seguinte (H7).
- `bodyBytes` 777 (sem campo) × 3354 (campo com 14 eventos) × 1114 (campo com 1
  evento); os headers não entram no corpo.
- `x-deepseek-harness-session-id` aparece sempre que `sessionId` é passado (mesmo
  sem SessionLog: C1-V1/C3-V1), e `-compact` nunca aparece (`purpose` é `'btw'`,
  não `'compaction'`).
- `x-deepseek-harness-session-type`/`-subagent-parent-session-id` não aparecem:
  o pai não é subagente (esses headers são do `session-log-deepseek`, linhas
  204-209, e só para `header.origin === 'subagent'`).

### TTFB (informativo, C0, 20 chamadas consecutivas na mesma composição)

| Variante | Mediana | Mín | Máx | bodyBytes mediano |
|---|---|---|---|---|
| C0-V2 (com flush do checkpoint) | **2,287 ms** | 2,090 | 72,540 | 759 |
| C0-V3 (sem flush) | **2,018 ms** | 0,729 | 2,203 | 759 |
| Δ mediano (custo do flush) | **+0,269 ms** | — | — | — |

Diferença < 5 ms: **não conclusivo** (mock local de milissegundos); o custo real
do `flush` em rede/armazenamento fica para F0-09/F1-10. Os valores acima são da
execução registrada em `results/zero-write.json`; uma reexecução de aceitação deu
C0-V2 4,122 ms × C0-V3 1,955 ms (Δ +2,167 ms) — a mesma conclusão (abaixo do
limiar de 5 ms, spread do mock), por isso TTFB é informativo e run-scoped.

### Hipóteses do PASSO 3 × observado

| ID | Hipótese | Observado (números) | Resultado |
|---|---|---|---|
| H1 | V1 ⇒ +1 `delivery-accepted` e campo `dsh_session_log` | C0-V1: Δseq 1,1,1; campo sim; eventos 14,1,1; JSONL alterado | ✅ confirmada |
| H2 | V2 ⇒ 0 eventos, sem campo, com flush (C0/C1) | C0-V2: Δseq 0,0,0; sem campo; Δflush 1,1,1 (C1-V2 = n/a: sem SessionLog) | ✅ confirmada |
| H3 | V3 ⇒ 0 eventos, sem campo, sem header `session-id`, sem flush | C0-V3: Δseq 0; sem campo; sem header; Δflush 0 | ✅ confirmada |
| H4 | V4 ≈ V1 (`purpose` ausente não casa a exclusão) | C0-V4: Δseq 1,1,1; campo sim; eventos 14,1,1 | ✅ confirmada |
| H5 | C1/C3 sem efeito de log | C1-V1/V3 e C3-V1/V3: sem `dsh_session_log` em todas as chamadas | ✅ confirmada |
| H6 | C2/C3 sem flush | C2-V1/V2/V3/V4 e C3-V1/V3: Δflush 0 em todas as chamadas | ✅ confirmada |
| H7 | O aceite anterior reaparece no sufixo seguinte | C0-V1: eventos 14→1→1; accepted não→sim→sim; bodyBytes 3354→1114→1114 | ✅ confirmada |

Nenhuma hipótese foi refutada; as asserções de `zero-write.test.ts` fixam estes
números e o `run-matrix.ts` os regrava em `results/zero-write.json`.

## Controles K1–K3

- **K1 (CONFIRMADO)** — depois de laterais V2, um pedido **"de loop"**
  (`sessionId`, sem `purpose`, forma de `agent-loop/src/agent.ts:716-723`) volta a
  enviar `dsh_session_log`: HTTP 200, `finish=stop`, Δrequests=1, campo presente
  com os **14 eventos** do pai e header `session-id` do pai; o próprio aceite grava
  `seq +1`. Prova que a exclusão é por `purpose` e que o pai continua íntegro —
  sem este controle a matriz poderia estar "toda zero" por montagem errada.
- **K2 (CONFIRMADO)** — ordem registrada: 1) lateral V1 **sem** exclusão →
  `seq=15` e `dsh_session_log=true`; 2) `registerExclusion(r => r.purpose === 'btw')`
  **depois**; 3) lateral V2 → `Δseq=0` e `dsh_session_log=false`, e o
  `delivery-accepted` da 1ª chamada **continua no log** (não há rollback nem
  reescrita). A exclusão vale daqui para frente.
- **K3 (CONFIRMADO)** — pai `pendingToolCall` (assistant{A} + `tool/call`, sem
  resultado) com corte balanceado: o serializador real **aceita** (HTTP 200 do
  mock, `behavior=success`, `wire messages=3`); idem para
  `partialParallelBatch` (assistant{A,B,C} + result de A) — K3b no teste.
  Sem o corte, o serializador lançaria `INVALID_REQUEST` (*"tool calls need
  immediate results"*) antes de qualquer HTTP.

## Inventário de plugins (arquivo:linha)

Plugins do **perfil web oficial** que reagem a `sessionId`/`purpose` (verificado
por `--dump-config` filtrado, abaixo, e por busca no código):

| Plugin | O que faz | Evidência no código |
|---|---|---|
| `session-log-deepseek` | Campo `dsh_session_log` só com `sessionId` de sessão viva e sem exclusão; `accept()` grava `session-log-deepseek/delivery-accepted` **no log do pai**; `registerExclusion(pred)` remove o campo e o aceite; registra headers de atribuição de subagente | `packages/session/session-log-deepseek/src/index.ts:210-224` (campo + exclusões), `:266-274` (`accept` → `session.append`), `:287-294` (`registerExclusion`), `:204-209` (headers `-session-type`/`-subagent-parent-session-id`) |
| `session-checkpoint-policy` | Todo `llm/stream` com `sessionId` vivo faz `await ctx.sessions.flush(session)` **antes** do adaptador (fail-closed); sem `sessionId`, passa direto | `index.ts:64-68` (listener), `:35` (`await ctx.sessions.flush(session)`) |
| `session-title` | Reage a `llm/stream` mas só age em **pedido marcado pelo loop** (`isAgentLoopRequest`) com `sessionId`; inerte para a lateral (`purpose: 'btw'`) | `packages/session/session-title/src/index.ts:358-361` (listener global/prepend) e `:554` (`!isAgentLoopRequest(options)` → return) |
| `timeline` (experimental, opt-in; **não** montado no perfil web) | Snapshot de contexto principal só com `sessionId !== undefined` **e** `purpose === undefined` **e** `signal === agent request signal`; inerte para a lateral | `packages/experimental/timeline/src/reports.ts:494-497` (condição), `:499` (identidade do `signal`) |
| `llm-replay` (só testes; **não** montado) | Indexa fixtures por `options.sessionId ?? ANON` e reexecuta efeitos de aceite de extensões no replay | `packages/test-support/llm-replay/src/index.ts:1032-1056` (chave/cursor) e `:1088-1092` (aceite de extensões) |
| `session-persistence-jsonl` (durabilidade, não semântica de log) | Ouve `session/flush` e drena/grava o JSONL do pai | `packages/session/session-persistence-jsonl/src/storage.ts:567-572` |
| Adaptador DeepSeek real (`llm-deepseek-api-key`) | Header `-session-id` só com `sessionId`; `-compact` só com `purpose === 'compaction'`; `await extensions.accept()` **após HTTP 2xx e antes do corpo SSE** | `packages/llm/llm-deepseek/src/adapter.ts:157-161` (headers) e `:176` (`accept` após 2xx) |
| Núcleo LLM/loop (contrato) | `prepareCall(config, signal?, configure?)` devolve um despacho único; o pedido do loop é `{ ...header.config, messages, toolHistory, tools, sessionId, signal }` marcado com `markAgentLoopRequest` | `packages/llm/llm/src/index.ts:955-1013`; `packages/core/agent-loop/src/agent.ts:716-723`; `packages/llm/llm/src/call-config.ts:83-95` |

Saída do `--dump-config` filtrada (perfil `web`, `DSH_HOME` descartável em
`/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/zero-write/home`):

```text
17:- id: deepseek-llm-api-extensions
18:  name: '@deepseek-ai/dsh-deepseek-llm-api-extensions'
21:- id: session-log-deepseek
22:  name: '@deepseek-ai/dsh-session-log-deepseek'
31:- id: session-title
32:  name: '@deepseek-ai/dsh-session-title'
73:- id: deepseek-auth
74:  name: '@deepseek-ai/dsh-deepseek-auth'
79:- id: session-persistence-jsonl
80:  name: '@deepseek-ai/dsh-session-persistence-jsonl'
343:- id: session-checkpoint-policy
344:  name: '@deepseek-ai/dsh-session-checkpoint-policy'
423:- id: llm-deepseek
424:  name: '@deepseek-ai/dsh-llm-deepseek-api-key'
```

(`timeline` não aparece: é experimental e opt-in.)

## Perfis sem os plugins

Comportamento do `/btw` (pedido lateral) nas composições medidas e nos perfis que
não montam os plugins:

- **C0 (web oficial, com os dois):** V1/V4 **escrevem** (`delivery-accepted`) —
  proibido pelo R2; V2 fica zero-write mas paga 1 `flush` por chamada; V3 é
  zero-write e não flusha.
- **C1 (sem `session-log-deepseek`, ex.: `headless`/`acp` enxutos):** sem campo
  `dsh_session_log`, sem aceite e sem header `-session-type`; com `sessionId` o
  checkpoint ainda flusha (1 por chamada). A lateral permanece R2-safe em
  qualquer variante.
- **C2 (sem checkpoint, ex.: hosts sem política de durabilidade):** o log ainda
  sofre o aceite em V1/V4 (SessionLog), mas **não** há flush por pedido. A
  durabilidade do prefixo fica a cargo de quem chama; nada muda no R2/R3.
- **C3 (nua: sem persistence/log/checkpoint):** nenhum efeito de log/flush; o
  adaptador ainda envia `-session-id` se a variante passar `sessionId`, mas não
  há outro consumidor. Útil como prova de que a matriz não mede efeitos do
  harness de teste.
- **`sdk-minimal`:** o bundle **inclui** `session-log-deepseek`
  (`packages/bundle/sdk-minimal/cordis.patch.yml:20-21`) e
  `session-checkpoint-policy` (`:178-179`) — portanto o comportamento ali é o de
  **C0** (V1 viola o R2; o plugin precisa de D1 omitir ou D0+exclusão).
- **Perfis sem `session-log-deepseek`**: a política de `sessionId` do plugin
  `/btw` pode continuar D1 sem perda funcional; os headers `-session-id` são
  inofensivos e não há campo/aceite.

## API do harness (para a F1-06)

Resumo das assinaturas (detalhe e semântica em
[`spikes/zero-write/README.md`](../../spikes/zero-write/README.md)):

| Módulo | API |
|---|---|
| `dsh-loader.ts` | `DSH_LIBS` (20 chaves), `resolveCheckout()`, `missingLibs()`, `dshSkip(libs?) => string \| false`, `loadDsh(libs?)` (memoizado, `pathToFileURL`), `pluginOf(dsh, key) = mod.default ?? mod` |
| `composition.ts` | `composeReal({ sessionLog, checkpoint, persistence, exclusion }) => { dsh, ctx, server, root, sessionsRoot, flushCount(), newParent(o?), close() }`; `newParent(o)` faz o `sessionPersistence.create(header)` **antes** do 1º evento |
| `session-builder.ts` | `sessionBuilder(dsh, { id?, system?, tools?, route?, store? })` fluente (`.user`, `.assistantText`, `.assistantCalls`, `.toolResult`, `.endStep`, `.endTurn`; `.session`/`.id`/`.seq`) e `applyScenario(builder, 'idleConversation' \| 'pendingToolCall' \| 'partialParallelBatch')` |
| `side-call.ts` | `runSide(dsh, c, session, { sessionId: 'parent' \| 'omit', purpose: 'btw' \| undefined, question, signal? }) => { ttfbMs, finishKind, record, request, requestDelta }`; `balancedPrefixLength(messages)`; `requestHeaderAndMessages(session)`; `runLoopLike(dsh, c, session)` (K1) |
| `diff-session.ts` | `snapshotWorld({ ctx, sessionsRoot }, session, { flush? }) => WorldSnapshot` (única chamada de `snapshotEvents`), `diffWorld(a, b) => { identical, reasons }`, `assertWorldUnchanged(a, b)` |
| `wire-diff.ts` | `wireFacts(record)` e `comparePrefix(parentRecord, lateralRecord)` (prefixo cache-safe por `JSON.stringify`) |

Promoção (F1-06): `git mv spikes/zero-write/harness/*.ts test/helpers/`; reduzir
`composition.ts` à assinatura que a F1-06 fixa (`mock`, `sessionLog`,
`persistence`, repassando `checkpoint`/`exclusion`); nos testes, usar
`describe(nome, { skip: dshSkip() })` — **não** editar `dsh-loader.ts`, que a
F0-09 reutiliza sem edição. O harness só precisa de `import type` de
`@deepseek-ai/*` (hoje: nenhum import) e todo import de runtime do DSH é por
`pathToFileURL` do checkout — uma 2ª cópia dos singletons falharia no self-test
do `Context`.

## Decisão do ADR-04

O PASSO 5 fixa: **D0 só é descartado se V2 em C0 não der (0 eventos, sem campo)
ou se `registerExclusion` não existir**. Aqui V2 em C0 deu **0 eventos, sem
campo, sem arquivo alterado**, e `ctx.sessionLogDeepSeek.registerExclusion` existe
e é um `function` — logo **D0 não está descartado** e o ADR-04 fica:

- **Status: 🟡 Provisório — D1 (omitir) vale até a F0-09/F0-GATE** (não
  `Aceito — D1`).
- **V1 é PROIBIDA** (viola o R2; `seq +1` com
  `session-log-deepseek/delivery-accepted` em C0 e gravação no JSONL) — a
  variante de referência do ADR não pode ser "passar `sessionId`" sem exclusão.
- **D0 (passar `sessionId` + exclusão) só é adotado se**: (a) a F0-09 medir ganho
  de *hit-rate* ≥ 5 p.p. (mediana, ≥ 10 tentativas) — regra de troca inalterada;
  e (b) `typeof ctx.sessionLogDeepSeek?.registerExclusion === 'function'` no host
  em execução; caso contrário **degradar para omitir** (`sessionId` só se houver
  como excluir o upload).
- **Custos medidos para a comparação D0 × D1**: flush do checkpoint ≈ +0,269 ms
  de TTFB mediano (inconclusivo, mock local; refazer na F0-09) e corpo
  `dsh_session_log` de 777 B → **3354 B** na 1ª chamada / **1114 B** nas
  seguintes (payload de upload a cada pedido lateral em D0).
- **Teste obrigatório da F1-09** (composição real: adaptador DeepSeek +
  `session-log-deepseek` + `llm-mock-server`): para a lateral **0 eventos novos
  no pai**, **sem `dsh_session_log`** no corpo e **0 `delivery-accepted` novo** —
  nos dois caminhos (D1: sem `sessionId`; D0: com `sessionId` + exclusão com
  `purpose === 'btw'`), mais o controle K1 (pedido do loop do pai continua
  subindo o log).
- O F0-GATE aplica a decisão; se D0 vencer, a F1-01 (`dsh-compat`) testa a
  ausência de `registerExclusion` e a F1-07 registra a exclusão no `apply`.

## Riscos

- **Falso verde por adaptador falso** — mitigado: o adaptador é o **DeepSeek
  real** contra o mock (o serializador valida o prefixo) e o controle K1 prova
  que o pai continua subindo o log; sem K1 a matriz poderia estar "toda zero".
- **Script do mock consumido por outras requisições** — `repeatLast: true` + 1
  servidor por composição + `requestDelta === 1` conferido em cada chamada
  (`behavior: 'success'`).
- **2ª cópia dos singletons** — `loadDsh` só importa por `pathToFileURL` do
  checkout; self-test carrega as 20 entradas e o `Context` é o mesmo objeto.
- **Ordem de efeitos** — o aceite roda após o HTTP 2xx e **antes** do corpo SSE;
  o teste observa os eventos depois do `finish` (e a matriz mostra o sufixo da
  chamada seguinte carregando o aceite anterior).
- **Contar `flush` errado** — contador por `ctx.on('session/flush')`, lido antes
  do flush do oráculo; C2/C3 são "sem flush por construção", não defeito.
- **Latência do mock de milissegundos** — TTFB é informativo (mediana de 20);
  nenhuma conclusão abaixo de 5 ms; o custo real do flush vai à F0-09/F1-10.
- **Chave real herdada do ambiente** — sobrescrita pela fictícia e restaurada no
  `close()`; o mock rejeita qualquer outra (teste 401) e o e2e nunca toca rede
  externa.
- **Escopo/limites do spike** — a matriz usa o cenário `idleConversation` em
  todas as células; `pendingToolCall`/`partialParallelBatch` entram nos controles
  K3/K3b. Hashes e TTFB são de uma execução (eventos carregam tempo/UUIDs); a
  comparação válida é "muda × não muda" e está em `results/zero-write.json`.
