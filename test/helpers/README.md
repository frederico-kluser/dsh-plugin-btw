# Kit de testes do Host (`test/helpers/`)

API estável promovida do harness do spike F0-08 (`spikes/zero-write/harness/`,
que permanece intacto e descartável). É a base de **F1-07, F1-08, F1-09, F5-01**:
essas tarefas citam este README, então as assinaturas abaixo são contrato.

Todo teste que usa o DSH deve rodar com **`DSH_CHECKOUT` apontando para um
checkout buildado** e declarar `describe(nome, { skip: dshSkip() })`; sem a
variável a suíte é pulada com a mensagem `set DSH_CHECKOUT to a built DeepSeek
Harness checkout (missing: …)`. O kit nunca importa **valor** de
`@deepseek-ai/*`: tipos por `import type` (uma linha só, para o grep do critério
não dar falso positivo) e runtime por `import()` de
`pathToFileURL(join(DSH_CHECKOUT, …))` — assim existe **uma** cópia dos
singletons (`Context`, `LlmAdapter`, `LlmError`) e o `instanceof` funciona
(ADR-11/RC-33).

```bash
# Mac (G1: nunca no Acer)
DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness pnpm run test:dsh
env -u DSH_CHECKOUT pnpm run test:dsh        # todas as suítes do DSH puladas
```

## Mapa de nomes spike F0-08 → kit F1-06

| Spike (`spikes/zero-write/harness/`) | Kit (`test/helpers/`) | Observação |
|---|---|---|
| `dsh-loader.ts` `resolveCheckout()` | `dsh-loader.ts` **`dshCheckout(env?)`** | agora só `$DSH_CHECKOUT` (sem fallback `/Volumes/Ext2TB`): o skip sem a variável é critério de aceite |
| `dsh-loader.ts` `missingLibs`/`loadDsh`/`pluginOf` | mesmos nomes | `loadDsh(libs?, env?)` memoizado por `(checkout, libs)`; retorno carrega `checkout` |
| `composition.ts` `composeReal({ sessionLog, checkpoint, persistence, exclusion })` | `composition.ts` **`composeReal({ mock, agents, model, … })`** | F1-06 fixa o mock como entrada; `sessionLog`/`persistence` viram booleanos e a exclusão some (F1-07 registra a dela) |
| `composition.ts` `flushCount()` | `observed.flushes` | |
| `composition.ts` `newParent(o?)` | `createParent(id, o?)` + `newSession(o?)` | |
| `session-builder.ts` `applyScenario`/`SCENARIOS` | funções nomeadas (`idleConversation`, `pendingToolCall`, …) | os 6 cenários do ROADMAP |
| `session-builder.ts` `.assistantCalls(calls, text)` | `.assistantCalls(calls, { text? })` | assinatura fixa da F1-06 |
| `session-builder.ts` `.toolResult(ref)` | `.toolResult(id, text, { isError? })` | assinatura fixa da F1-06 |
| `diff-session.ts` `snapshotWorld`/`diffWorld`/`assertWorldUnchanged` | mesmos nomes + `eventsOf`, `normalizedTypes`, `hashText` | `eventsOf` é a única chamada a `snapshotEvents()` |
| `wire-diff.ts` `wireFacts`/`comparePrefix` | `wireBody`/`comparePrefix`/`assertPrefixParity`/`compareOptionsPrefix` | relatório `PrefixReport` com `fusedLast`/`extraKeysInLateral` |
| `side-call.ts` | **não promovido** | era o chamador do spike; F1-07/F1-09 trazem o caminho de produção |

## Regras de ouro (valem para todo o kit)

1. **Zero escrita no caminho lateral**: fixtures usam `session.append`; o oráculo é
   `diffWorld`, e o controle negativo RC-07 em
   `test/dsh/helpers/diff-session.test.ts` prova que ele **não é vacuoso**.
2. **Prefixo byte-a-byte**: `comparePrefix` compara `JSON.stringify` (ordem de
   chaves importa) e aceita só a fusão que o serializador real faz; `fusedLast`
   e a fusão "antes do `system` final" vêm com a razão escrita.
3. **Offline e determinístico**: `127.0.0.1:0` no mock, `FakeClock` no lugar de
   `sleep`, `prng.ts` no lugar de `Math.random`, `DSH_HOME`/chave falsa
   temporários e restaurados no `close()`.
4. **Sem 2ª cópia**: só `loadDsh` importa `@deepseek-ai/*` em runtime.

## Módulos

### `dsh-loader.ts`

```ts
export const DSH_LIBS: Readonly<Record<DshLib, string>>   // 20 chaves
export type DshLib = keyof typeof DSH_LIBS
export interface Dsh { checkout: string; cordis; llm; session; agent; [k: string]: unknown }
export function dshCheckout(env?: NodeJS.ProcessEnv): string | undefined
export function missingLibs(libs?: readonly DshLib[], checkout?: string): string[]
export function dshSkip(libs?: readonly DshLib[], env?: NodeJS.ProcessEnv): string | false
export function loadDsh(libs?: readonly DshLib[], env?: NodeJS.ProcessEnv): Promise<Dsh>
export function pluginOf(dsh: Dsh, key: DshLib): unknown   // mod.default ?? mod
```

```ts
import { dshSkip, loadDsh, pluginOf } from './test/helpers/dsh-loader.ts'
const skip = dshSkip()
describe('meu teste', { skip }, () => {
  it('monta o Context do checkout', async () => {
    const dsh = await loadDsh(['cordis'])
    const ctx = new dsh.cordis.Context()
    await ctx.plugin(pluginOf(dsh, 'llm'))
    await ctx.fiber.dispose()
  })
})
```

Formas de export no `alpha.3`: **DEFAULT** (classe de serviço:
`llm`, `session`, `sessionProjection`, `tools`, `systemPrompt`, `agent`,
`agentLoop`, `deepseekAuth`, `deepseekExtensions`) e **NAMESPACE**
`{ name, apply, inject? }` (`llmDeepseekApiKey`, `sessionLogDeepseek`,
`sessionCheckpointPolicy`, `sessionPersistenceJsonl`, `toolRegistryNative`).
`test/dsh/helpers/loader.test.ts` falha **nomeando a chave** se a forma mudar.
Estender: acrescente a chave em `DSH_LIBS` e a linha em `installEnvironment`
do `composition.ts`, se o plugin precisar de `LAUNCH_ENVIRONMENT`.

### `prng.ts` — determinismo

```ts
export interface Prng { next(): number; int(maxExclusive: number): number; pick<T>(xs: readonly T[]): T; bool(p?: number): boolean; fork(label: string): Prng }
export function createPrng(seed: number): Prng
export function seedFromEnv(name?: string, fallback?: number): number   // BTW_SEED (20261204)
export { mulberry32 }   // cópia canônica em gen-history.ts (F1-02)
```

```ts
import { createPrng, seedFromEnv } from './test/helpers/prng.ts'
const prng = createPrng(seedFromEnv())
const turn = prng.pick(['idle', 'running'])
const child = prng.fork('caso-1')   // não consome o pai
```

### `clock.ts` — relógio injetável

```ts
export interface Scheduler { now(): number; setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void; sleep(ms: number, signal?: AbortSignal): Promise<boolean> }
export class FakeClock implements Scheduler {
  advance(ms: number): Promise<void>   // dispara vencidos em ordem e drena microtarefas
  pending(): number                    // timers vivos (detector de vazamento)
  untilPending(n?: number): Promise<void>
  timers(): { at: number; ms: number }[]
}
```

```ts
import { FakeClock } from './test/helpers/clock.ts'
const clock = new FakeClock()
const sleeping = clock.sleep(1000)
await clock.untilPending()          // espera o código registrar o timer (sem polling)
await clock.advance(999)
assert.equal(clock.pending(), 1)
await clock.advance(1)
assert.equal(await sleeping, true)
```

`Scheduler` é a **forma exata** que `src/host/watchdog.ts` (F1-08) declara; a
produção traz o `realScheduler`, o kit traz o `FakeClock`.

### `scripted-adapter.ts` — modelo roteirizado

```ts
export type ScriptedBlock = { type: 'text' | 'reasoning'; text: string; deltas?: number } | { type: 'tool-call'; id: string; name: string; arguments?: string }
export interface ScriptedTurn { blocks?; usage?; finish?; gate?: { afterChunks: number; until: Promise<void> }; hang?: true; throwAfterChunks?: { chunks: number; code: string; message?; status?; providerRetryAfterMs? } }
export interface ScriptedAdapterOptions { script?; repeatLast?; modelInfo?; retryPolicy?; onResolve? }
export interface ScriptedAdapterHandle { adapter; calls; lastOptions?; resolveCalls; aborted; inFlight; hangReady(n); setScript(t, o?); register(ctx, providers) }
export function createScriptedAdapter(dsh: Dsh, o?: ScriptedAdapterOptions): ScriptedAdapterHandle
export function chunksOf(turn: ScriptedTurn, signal?: AbortSignal): AsyncGenerator<StreamChunk>
```

```ts
import { createScriptedAdapter } from './test/helpers/scripted-adapter.ts'
const handle = createScriptedAdapter(dsh, { script: [{ blocks: [{ type: 'text', text: 'ok' }] }], repeatLast: true })
const dispose = handle.register(ctx, ['spin'])
// … ctx.llm.prepareCall({ provider: 'spin', model: 'm' }) …
assert.equal(handle.calls.length, 1)
dispose()
```

`hang` é o fixture do watchdog: emite os blocos, resolve `hangReady(call)`, espera
`signal.abort` e falha com `LlmError('ABORTED')` ⇒ `finish.kind === 'aborted'`.
`throwAfterChunks` preserva `code`/`status`/`providerRetryAfterMs` no `finish`.

### `recording-adapter.ts`

```ts
export function createRecordingAdapter(dsh: Dsh, o?: { reply?: string; modelInfo? }): ScriptedAdapterHandle & { requests: readonly GenerateOptions[] }
```

```ts
const recorder = createRecordingAdapter(dsh, { reply: 'ok' })
recorder.register(ctx, ['rec'])
// … exercita o loop …
assert.equal(recorder.requests.length, 2)
```

### `stream-router.ts` — metade do waterfall

```ts
export type StreamRouterSide = 'btw' | 'non-btw'
export interface StreamRouterOptions { serve: StreamRouterSide; script: readonly ScriptedTurn[]; repeatLast?: boolean }
export interface StreamRouterHandle { calls: readonly GenerateOptions[]; remaining(): number; dispose(): void }
export function installStreamRouter(dsh: Dsh, ctx: Context, o: StreamRouterOptions): StreamRouterHandle
```

```ts
const router = installStreamRouter(dsh, ctx, { serve: 'non-btw', script: [{ blocks: [{ type: 'text', text: 'pai' }] }], repeatLast: true })
// o pedido do pai vem do script; o `purpose: 'btw'` segue ao adaptador real (F5-01)
router.dispose()
```

Regra do mock: o script é consumido **por ordem de chegada**; para misturar pai e
lateral use barreiras (`gate`) ou `serve` para deixar um dos lados ir ao fio.

### `session-builder.ts` — fixtures de sessão

```ts
export const DEFAULT_ROUTE, DEFAULT_SYSTEM, DEFAULT_TOOLS
export interface BuilderOptions { id?; route?; system?; tools?; origin?: 'subagent' | 'side'; store?: SessionStore }
export interface SessionBuilder { session; id; seq; turn; step; user(t); assistantText(t, o?); assistantCalls(calls, o?); toolResult(id, text, o?); endStep(); endTurn(); developerAddsTool(name) }
export function sessionBuilder(dsh: Dsh, o?: BuilderOptions): SessionBuilder
export function idleConversation(dsh, o?): Session
export function streamingFirstStep(dsh, o?): Session
export function pendingToolCall(dsh, o?): Session
export function partialParallelBatch(dsh, o?): Session
export function allAnsweredOpenStep(dsh, o?): Session
export function orphanInClosedTurn(dsh, o?): Session
export function sessionFromMessages(dsh: Dsh, messages: readonly Message[], o?: SeedOptions): Session
export function seedMessages(dsh: Dsh, session: Session, messages: readonly Message[], o?: SeedOptions): void
```

```ts
import { pendingToolCall } from './test/helpers/session-builder.ts'
const session = pendingToolCall(dsh)
assert.equal(session.deriveMessages().at(-1)?.role, 'assistant')
```

Ordem dos eventos igual ao fixture de referência
(`compaction-basic.spec.ts:123-211`): `turn/start`, `system/message` (nó 0),
`user/message`, `step/start`, `request/header{reason:'initial'}`,
`assistant/message{stream:[]}`, `tool/call`, `tool/result`, `step/end`,
`turn/end`. `seedMessages` exige sessão **vazia** (`seq === 0`) e infere os
turnos: segundo `user` abre turno novo, cada `assistant` é um passo, os
`tool/result` fecham o lote. `openTail: true` deixa o último turno/passo aberto
(fixtures em voo); `withRequestHeader: false` (padrão) deixa o loop real gravar o
próprio `request/header`.

### `diff-session.ts` — oráculo de mundo

```ts
export interface WorldSnapshot { seq; eventsSha256; typeCounts; sessionIds; files: { path; bytes; sha256 }[] }
export function eventsOf(s: Session): readonly SessionEvent[]
export function normalizedTypes(s: Session): string[]
export function snapshotWorld(w: { ctx; sessionsRoot? }, s: Session, o?: { flush?: boolean }): Promise<WorldSnapshot>
export function diffWorld(a: WorldSnapshot, b: WorldSnapshot): { identical: boolean; reasons: string[] }
export function assertWorldUnchanged(a: WorldSnapshot, b: WorldSnapshot): void
export function hashText(text: string): string
```

```ts
const before = await snapshotWorld(composition, parent.session)
await lateralCall()
const after = await snapshotWorld(composition, parent.session)
assertWorldUnchanged(before, after)   // zero-write: usuário/pai sem eventos novos
```

Regra de ouro: `flush` (padrão `true`) antes de cada snapshot, e `sessionsRoot`
para enxergar o JSONL persistido. `eventsOf` é a **única** chamada a
`snapshotEvents()` do kit (API deprecated permitida em arquivo de teste).
`normalizedTypes` ordena cada bloco do preâmbulo do passo
(`step/start|system/message|developer/message|user/message`) para comparar
fixtures de loop real sem pinar detalhe de implementação.

### `wire-diff.ts` — prefixo no fio e pré-serializador

```ts
export type WireBody, WireMessage
export interface PrefixReport { ok; reasons; systemEqual; toolsEqual; modelFieldsEqual; sharedMessages; fusedLast; extraKeysInLateral }
export function wireBody(server: { requests: readonly { body: unknown }[] }, i: number): WireBody
export function comparePrefix(parent: WireBody, lateral: WireBody, o?: { mode?: 'append' | 'through-last-assistant' }): PrefixReport
export function assertPrefixParity(parent: WireBody, lateral: WireBody, o?): PrefixReport
export function compareOptionsPrefix(parent: GenerateOptions, lateral: GenerateOptions): { toolsEqual; toolHistoryEqual; systemAbsent; sharedMessages; parentMessages }
```

```ts
const parent = wireBody(composition.server, 0)
const lateral = wireBody(composition.server, 1)
const report = assertPrefixParity(parent, lateral)   // lança com as razões
assert.equal(report.fusedLast, true)
```

Regra de ouro: nunca ordenar chaves (a ordem faz parte dos bytes). Modo `append`
(ADR-06 D0) aceita a fusão da última mensagem; `through-last-assistant` (D1)
compara só até a última resposta do modelo. `extraKeysInLateral` denuncia
`dsh_session_log` num corpo lateral.

### `composition.ts` — composições

```ts
export const MOCK_API_KEY = 'mock-key-btw-test'
export interface BaseComposition { dsh: Dsh; ctx: Context; mountService<T>(factory, o?): Promise<T>; close(): Promise<void> }
export interface LightComposition extends BaseComposition { adapter; agents: FakeAgentService; routes; home; sessionsRoot; newSession(o?): SessionBuilder }
export interface RealComposition extends BaseComposition {
  server; home; sessionsRoot; model; agentsMode: 'real' | 'fake'
  observed: { toolExecutions: string[]; inbox: string[]; statuses: string[]; flushes: number }
  createParent(id, o?): Promise<CompositionAgent>
  send(agent, text): Promise<void>
  registerTool(spec): () => void
  newSession(o?): SessionBuilder
}
export function composeLight(o?: { routes?; script?; repeatLast?; modelInfo?; retryPolicy?; onResolve? }): Promise<LightComposition>
export function composeReal(o: RealOptions): Promise<RealComposition>
```

```ts
import { composeLight } from './test/helpers/composition.ts'
const composition = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }] })
try {
  const session = composition.newSession().user('q').assistantText('a').session
  assert.equal(composition.agents.turnBoundaryOf(session).openTurnStartSeq, null)
} finally {
  await composition.close()   // restaura DSH_HOME/chave e remove os temporários
}
```

- **light**: `LlmRuntime`, `SessionStore` e `SessionProjectionRegistry` reais (a
  mesma ordem de `request-cache.e2e.ts:44-48`), modelo roteirizado e um serviço
  `agents` falso que satisfaz `probeDsh`; os mutadores (`followup`, `steer`,
  `inject`, `send`, `cancel`) **contam e lançam** `BTW must not call agent.<m>`.
- **real**: `AgentLoop` + adaptador DeepSeek real contra o `llm-mock-server` +
  `session-log-deepseek`/`session-checkpoint-policy`/`session-persistence-jsonl`
  (ordem fixa no `composeReal`). `mock.sequence` é obrigatório; `agents: 'fake'`
  troca o loop por `LlmRuntime`+`SessionStore`+`SessionProjection`+`ToolRuntime`
  + agents falso; `parentRouter` roteiriza o pai e deixa só o `purpose: 'btw'`
  chegar ao adaptador. Higiene: `DSH_HOME` temporário, `DEEPSEEK_API_KEY =
  'mock-key-btw-test'` (também no serviço `launchEnvironment`, então um canário
  exportado não vaza), tudo restaurado/removido no `close()`.
- `mountService(factory, { inject })`: monta um serviço de teste na fibra do
  contexto (descartado junto); use `scope.effect(() => () => …)` para provar a
  limpeza.

## Estender (F1-07/F1-09/F5-01)

1. Novo plugin no Host real? Acrescente a chave em `DSH_LIBS` **e** o
   `mount()` na ordem certa do `composeReal` (inject list manda).
2. Novo cenário de sessão? Função nomeada em `session-builder.ts` (mesma ordem
   de eventos) + um caso em `composition-light.test.ts` (`turnBoundaryOf`).
3. Nova mutação de prefixo? Um `it` em `wire-diff.test.ts` falhando nomeando o
   motivo **e** o índice.
4. Novo comportamento do mock? Estenda `MockLlmBehavior` em `composition.ts`
   (é a lista literal do checkout; nenhum valor é importado).
5. Toda promessa de "não escreve" precisa de controle negativo: prove que o
   oráculo **detecta** a escrita (ver RC-07 em `diff-session.test.ts`).
