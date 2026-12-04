# Spike F0-08 — zero-write (`spikes/zero-write/`)

Harness descartável (fora de `src/`, de `files` e dos tsconfig de build) que mede,
com a composição **real** do Host contra o `llm-mock-server`, o que uma chamada
lateral (`ctx.llm.prepareCall` + `prepared.stream`, espelhando
`core/agent-loop/src/agent.ts:716-723`) escreve/provoca na sessão-pai conforme
`sessionId`, `purpose` e `registerExclusion`; decide o ADR-04 com evidência
offline e deixa a API estável que a **F1-06** promove para `test/helpers/`.

Resultados: [`results/zero-write.json`](results/zero-write.json) (gerado por
`run-matrix.ts`) e [`docs/spikes/zero-write.md`](../../docs/spikes/zero-write.md).
Nada aqui roda no Acer (G1): execute no Mac mini, com o checkout do DSH buildado.

```bash
# testes (32 casos: 12 células, 4 n/a, 4 controles, self-tests)
scripts/remote/mac.sh -- 'export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness; node --test spikes/zero-write/zero-write.test.ts'

# matriz completa (grava results/zero-write.json e imprime a tabela Markdown)
scripts/remote/mac.sh -- 'export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness; node spikes/zero-write/run-matrix.ts'
```

Tudo é offline: a única rede é `127.0.0.1` do mock. A chave usada é a fictícia
`mock-key-btw-spike` (qualquer outra recebe HTTP 401 do mock), instalada em
`process.env.DEEPSEEK_API_KEY` e restaurada no `close()`; `DSH_HOME` é um
`mkdtempSync` descartável sob `/Volumes/Ext2TB/tmp`.

## Módulos (`harness/`)

Nomes e assinaturas fixados pela F1-06 (promoção por `git mv` para
`test/helpers/`, sem reescrita).

### `dsh-loader.ts`

```ts
DSH_LIBS: { cordis, llm, session, sessionProjection, agent, agentLoop, tools,
            toolRegistryNative, systemPrompt, toolTestkit, agentLoopTestkit,
            llmMockServer, llmReplay, deepseekAuth, llmDeepseekApiKey,
            deepseekExtensions, sessionLogDeepseek, sessionCheckpointPolicy,
            sessionPersistenceJsonl, launchEnvironment }   // chave → caminho relativo
resolveCheckout(): string | undefined     // DSH_CHECKOUT > checkout padrão do Mac
missingLibs(libs?, checkout?): string[]
dshSkip(libs?): string | false            // "set DSH_CHECKOUT to a built DeepSeek Harness checkout (missing: …)"
loadDsh(libs?): Promise<{ [key]: namespace }>   // memoizado, import por pathToFileURL
pluginOf(dsh, key): any                   // mod.default ?? mod
```

Todos os imports de runtime do DSH passam por `pathToFileURL(<checkout>/<pkg>/lib/index.js)`
(nunca pelo `node_modules` do plugin: 2ª cópia dos singletons). Só `import type`
de `@deepseek-ai/*` é permitido; o harness atual não importa nenhum.

### `composition.ts`

```ts
MOCK_API_KEY = 'mock-key-btw-spike'
spikeTmpBase(): string
composeReal(o: { sessionLog: boolean; checkpoint: boolean; persistence: boolean;
                 exclusion: 'none' | 'btw' }): Promise<Composition>
Composition = { dsh, ctx, server, root, sessionsRoot, options,
                flushCount(): number,
                newParent(o?: { id?, scenario?, system?, tools?, route? }): Promise<SessionBuilder>,
                close(): Promise<void> }
```

Monta `Context` do checkout + `mountAgentLoopTestDependencies` e, nesta ordem:
Extensions, SessionLog (`{}`; só se `sessionLog`), Jsonl
(`{ root: <root>/sessions, compression: 'none' }`; só se `persistence`),
Checkpoint (só se `checkpoint`; exige `persistence`), DeepSeekAuth,
LlmDeepSeek/`llm-deepseek-api-key` (`{ baseURL: server.baseURL }`).
`exclusion: 'btw'` registra `ctx.sessionLogDeepSeek.registerExclusion(r => r.purpose === 'btw')`.
`flushCount()` conta eventos `session/flush` no contexto. `newParent` cria a
sessão no store, faz `ctx.sessionPersistence.create(header)` **antes** do
primeiro evento (se `persistence`) e aplica o cenário pedido.

### `session-builder.ts`

```ts
DEFAULT_ROUTE = { provider: 'deepseek-official', model: 'deepseek-flash' }
PARENT_TOOLS = [<1 ToolSchema de leitura>]
DEFAULT_SYSTEM
SCENARIOS = ['idleConversation', 'pendingToolCall', 'partialParallelBatch']
sessionBuilder(dsh, o?: { id?, system?, tools?, route?, store? }): SessionBuilder
applyScenario(builder, name): SessionBuilder
// SessionBuilder: .session, .id, .seq, .turn, .step
//   .user(text) .assistantText(text) .assistantCalls(calls, text?)
//   .toolResult({ callId, text?, isError? }) .endStep() .endTurn()
```

Acrescenta os eventos na ordem e com os payloads de
`compaction/compaction-basic/tests/compaction-basic.spec.ts:123-211`
(`request/header { reason: 'initial', header: { config, tools: [1] } }`,
`assistant/message { stream: [] }`, `{ surfaceOp: 'append' }` nos eventos de
superfície). Cenários: `idleConversation` (2 turnos fechados, cauda assistant),
`pendingToolCall` (assistant{A} + `tool/call`, sem resultado) e
`partialParallelBatch` (assistant{A,B,C} + `tool/result` só de A).

### `side-call.ts`

```ts
SIDE_MAX_TOKENS = 64
balancedPrefixLength(messages): number
requestHeaderAndMessages(session): { header, messages, toolHistory, session }
buildSideRequest(dsh, prepared, reads, o): GenerateOptions
runSide(dsh, c, session, { sessionId: 'parent' | 'omit', purpose: 'btw' | undefined,
                           question, signal? }): Promise<{ ttfbMs, finishKind,
                           record, request, requestDelta }>
runLoopLike(dsh, c, session): Promise<{ finishKind, record, request, requestDelta }>
```

`runSide` é a chamada lateral: lê `requestHeader()`/`deriveMessages()`/
`toolHistory()` na MESMA tick, corta a cauda aberta (`balancedPrefixLength`, as
regras de `llm-deepseek/src/serialize.ts:131-146`), faz
`prepareCall({ ...header.config, maxTokens: 64 }, signal)`, despacha
`prepared.stream({ ...prepared.config, messages: [...prefixo, user], tools:
header.tools, toolHistory, sessionId?, purpose?, signal })` e consome até o
`finish`. Sem `system`, sem `tool_choice`; nunca faz `session.append`,
`inject`, `followup`/`steer` nem cria sessão (G7/R2). `runLoopLike` é o
controle: envia o pedido de loop (`{ ...header.config, messages, toolHistory,
tools, sessionId }`, sem purpose).

### `diff-session.ts`

```ts
snapshotWorld(world: { ctx, sessionsRoot }, session, { flush?: boolean }): Promise<WorldSnapshot>
diffWorld(a, b): { identical: boolean, reasons: string[] }
assertWorldUnchanged(a, b): void
hashText(text): string
// WorldSnapshot: { seq, eventCount, eventsSha256, typeCounts, sessionIds,
//                  files: { path, bytes, sha256 }[] }
```

`snapshotWorld` é a **única** chamada de `session.snapshotEvents()` do harness
(oráculo de teste; API deprecated). `flush` padrão: `await ctx.sessions.flush(session)`
(a matriz lê o `flushCount()` antes do flush do oráculo). `files` varre
recursivamente `*.jsonl` de `sessionsRoot`.

### `wire-diff.ts`

```ts
wireFacts(record): { behavior, hasDshSessionLog, logEvents, logHasAccepted,
                     logAfterSeq, logThroughSeq, headers, bodyBytes,
                     hasSystem, toolsCount, messageCount }
comparePrefix(parentRecord, lateralRecord): { identical, systemEqual, toolsEqual,
                     commonLength, parentMessages, lateralMessages,
                     firstMessageMismatch, reasons }
```

`headers` só reporta `x-deepseek-harness-*` (user-id, session-id, compact,
session-type…) — o corpo vem do pedido HTTP real capturado pelo mock.
`comparePrefix` exige `system`/`tools` idênticos por `JSON.stringify` e todas as
mensagens em comum idênticas (é a prova de cache-safety do prefixo).

## Promoção pela F1-06

1. `git mv spikes/zero-write/harness/*.ts test/helpers/`.
2. Em `composition.ts`, manter a assinatura reduzida que a F1-06 fixa
   (`mock`, `sessionLog`, `persistence`) e passar `checkpoint`/`exclusion`
   adiante no objeto de opções quando existirem.
3. Cada teste novo usa `describe(nome, { skip: dshSkip() })` (o `dshSkip` do
   `dsh-loader` devolve a string acionável); não editar `dsh-loader.ts` (a F0-09
   reutiliza as 20 chaves sem edição).
4. Levar junto o padrão dos self-tests: `Context` do checkout (não do
   `node_modules`), prefixo byte-idêntico e chave fictícia no mock.
