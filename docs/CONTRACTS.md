# Contratos do DSH (lock)

> **Gerado por `scripts/gen-contract-lock.mjs` — não edite à mão.**
>
> Este documento e `contracts/dsh-contract.lock.json` são a forma executável do contrato
> entre o plugin e o DSH (ROADMAP §4.4/§4.5): o T3 (`test/contract/dsh-source.test.ts`)
> falha nomeando o *seam* quando o checkout muda, e `pnpm run lint:banned` impõe as
> proibições da seção final sobre `src/`. O lock é a referência da F1-01 (`dsh-compat`),
> da F4-04 (outros checkouts) e do F0-GATE.

## Como regenerar

Com um checkout do DSH **buildado** (somente leitura):

```bash
DSH_CHECKOUT=/caminho/do/checkout pnpm run gen:contract-lock
git diff -- contracts/dsh-contract.lock.json docs/CONTRACTS.md   # revise CADA mudança
```

Regenerar é ato humano: revise o diff do lock antes de aceitar. Nunca edite este
arquivo à mão — `test/unit/contract-lock-sync.test.ts` (roda no `pnpm test`, sem DSH)
compara este documento byte a byte com `renderDoc(lock, RULES)`.

Opções do gerador: `--checkout DIR` (sobrepõe `DSH_CHECKOUT`), `--print` (só imprime
o lock) e `--shadow DIR` (cópia mínima do checkout para provas de adulteração).

## Como ler uma falha do T3

`pnpm run test:contract` roda com `DSH_CONTRACT_REQUIRED=1` e falha assim quando um
seam muda no DSH:

    Erro: seam '<id>' (<arquivo>) mudou no DSH — esperado «<texto do lock>» achado
    «<texto atual>» — Solução: releia o contrato no checkout, ajuste
    src/host/dsh-compat.ts (e as tarefas que o usam) e regenere com
    pnpm run gen:contract-lock revisando o diff

O teste T4 (`test/contract/dsh-runtime.test.ts`) confirma o comportamento em runtime
real, importando o `lib/` do próprio checkout. Nenhum teste fixa a versão do DSH.

## Ambiente

- `DSH_CHECKOUT` — checkout do DSH usado pelo gerador e pelos testes de contrato
  (padrão: `/Volumes/Ext2TB/Projects/deepseek-harness`).
- `DSH_CONTRACT_CHECKOUT` — sobrepõe `DSH_CHECKOUT` nos testes de contrato (a F4-04
  usa para rodar a matriz contra outros checkouts/versões).
- `DSH_CONTRACT_REQUIRED=1` — checkout ausente/inválido ou sem `lib/` **falha** o teste
  em vez de pular (é o que `pnpm run test:contract` define; o CI roda `pnpm test`
  sem DSH e os arquivos de contrato pulam com mensagem).
- `DSH_CONTRACT_SKIP_RANGE=1` — desliga SÓ a checagem de `engines.dsh` (não afeta os
  seams); útil sem o `semver` do checkout (ex.: cópia `--shadow`).

## Checkout de referência

- `dsh.version`: 0.2.3-alpha.3 — **informativo**; nenhum teste o afirma (sem pino de versão).
- `dsh.describe`: dsh-v0.2.3-alpha.3
- `dsh.commit`: 841f76d3c51966375ebed9b25512ebce4ac02079
- Seams: **78** em **11** grupos.

## Grupos e seams

### session — F1-01/F1-03: leitura síncrona do estado da sessão-pai (ADR-03)

- `session.requestHeader` — packages/core/session/src/index.ts:706 — `requestHeader(): EpochHeader | undefined {` — F1-01/F1-03: leitura síncrona do estado da sessão-pai (ADR-03)
- `session.deriveMessages` — packages/core/session/src/index.ts:778 — `deriveMessages(): Message[] {` — F1-01/F1-03: leitura síncrona do estado da sessão-pai (ADR-03)
- `session.toolHistory` — packages/core/session/src/index.ts:747 — `toolHistory(): ToolHistory {` — F1-01/F1-03: leitura síncrona do estado da sessão-pai (ADR-03)
- `session.seq` — packages/core/session/src/index.ts:490 — `get seq(): SessionLogOffset {` — F1-01/F1-03: leitura síncrona do estado da sessão-pai (ADR-03)
- `session.create` — packages/core/session/src/index.ts:366 — `static create( id: SessionId, seed?: readonly SessionEvent[], header?: SessionHeader,` — F1-01/F1-03: leitura síncrona do estado da sessão-pai (ADR-03)
- `session.EpochHeader` — packages/core/session/src/types.ts:261 — `export interface EpochHeader { config: LlmCallConfig adapterDefaults?: LlmCallConfigAdapterDefaults tools?: ToolSchema[] system?: never }` — F1-01/F1-03: leitura síncrona do estado da sessão-pai (ADR-03)
- `session.SessionHeader` — packages/core/session/src/types.ts:95 — `export interface SessionHeader { readonly version: typeof SESSION_FORMAT_VERSION readonly id: SessionId readonly createdAt: number readonly cwd?: string readonly parentSession?: SessionId readonly isSeeded: boolean readonly origin?: SessionOrigin readonly delegationDepth?: number readonly agentPreset?: string }` — F1-01/F1-03: leitura síncrona do estado da sessão-pai (ADR-03)
- `session.formatVersion` — packages/core/session/src/types.ts:90 — `export const SESSION_FORMAT_VERSION = 4` — F1-01/F1-03: leitura síncrona do estado da sessão-pai (ADR-03)
- `session.headerEquals` — packages/core/session/src/request-header.ts:43 — `export function headerEquals(a: EpochHeader, b: EpochHeader): boolean {` — F1-01/F1-03: leitura síncrona do estado da sessão-pai (ADR-03)

### llm — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)

- `llm.prepareCall` — packages/llm/llm/src/index.ts:955 — `async prepareCall( config: LlmCallConfig, signal?: AbortSignal, configure?: ConfigureCall, ): Promise<PreparedLlmCall> {` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.stream` — packages/llm/llm/src/index.ts:1165 — `stream(options: GenerateOptions): AsyncIterable<StreamChunk> { return this.streamWithRegistration(options)` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.PreparedLlmCall` — packages/llm/llm/src/index.ts:151 — `export interface PreparedLlmCall { readonly config: LlmCallConfig readonly retryPolicy: ResolvedRetryPolicy readonly context?: LlmModelContext readonly inputModalities?: readonly ModelModality[] readonly systemPromptUpdate?: SystemPromptUpdate readonly toolUpdate?: ToolUpdate readonly adapterDefaults: LlmCallConfigAdapterDefaults stream(options: GenerateOptions): AsyncIterable<StreamChunk> }` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.prepared-dispatch-once` — packages/llm/llm/src/index.ts:996 — `a prepared LLM call can only be dispatched once` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.prepared-config-match` — packages/llm/llm/src/index.ts:998 — `if (!callConfigEquals(options, resolvedConfig)) { throw new LlmError( 'prepared LLM call config changed before adapter dispatch',` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.fromFailure` — packages/llm/llm/src/index.ts:144 — `static fromFailure(failure: LlmFailure, options?: ErrorOptions): LlmError {` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.LlmAdapter.stream` — packages/llm/llm/src/index.ts:284 — `abstract stream(options: GenerateOptions): AsyncIterable<StreamChunk>` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.LlmAdapter.resolveModel` — packages/llm/llm/src/index.ts:255 — `resolveModel( provider: string, model: string, _signal?: AbortSignal, ): Promise<LlmResolvedModelInfo> {` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.LlmAdapter.listModels` — packages/llm/llm/src/index.ts:242 — `listModels(_provider: string): Promise<readonly LlmModelInfo[]> {` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.registerAdapter` — packages/llm/llm/src/index.ts:383 — `registerAdapter(providers: string[], adapter: LlmAdapter): AdapterRegistrationHandle {` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.LlmRuntime` — packages/llm/llm/src/index.ts:336 — `export class LlmRuntime extends TypertRemoteService {` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.GenerateOptions` — packages/llm/llm/src/types.ts:564 — `export interface GenerateOptions<Purpose extends string = LlmRequestPurpose> { provider: string model: string reasoningEffort?: ReasoningEffortId messages: RequestMessage[] system?: string tools?: ToolSchema[] toolHistory?: ToolHistory temperature?: number maxTokens?: number stop?: string[] signal?: AbortSignal sessionId?: Branded<'SessionId'> purpose?: Purpose }` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.RequestUserInput` — packages/llm/llm/src/types.ts:531 — `export interface RequestUserInput { readonly role: 'user' readonly content: UserMessage['content'] readonly id?: never readonly source?: never }` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.StreamChunk` — packages/llm/llm/src/types.ts:496 — `export type StreamChunk = | { type: 'block-start'; index: number; blockType: ContentBlockType } | { type: 'text-delta'; index: number; text: string } | { type: 'reasoning-delta'; index: number; text: string } | { type: 'tool-call-delta'; index: number; id: ToolCallId; name?: string; argumentsDelta: string } | { type: 'block-end'; index: number; block: ContentBlock } | { type: 'usage'; usage: TokenUsage } | { type: 'finish' reason: FinishReason replayState?: ReplayEnvelope }` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.TokenUsage` — packages/llm/llm/src/types.ts:182 — `export interface TokenUsage { inputTokens: number outputTokens: number totalTokens?: number cacheReadTokens?: number cacheWriteTokens?: number reasoningTokens?: number }` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.FinishReasonMap` — packages/llm/llm/src/types.ts:163 — `export interface FinishReasonMap { 'stop': { kind: 'stop' } 'tool-calls': { kind: 'tool-calls' } 'max-tokens': { kind: 'max-tokens' } 'aborted': { kind: 'aborted'; failure: LlmFailure } 'error': { kind: 'error'; failure: LlmFailure } }` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.LlmFailure` — packages/llm/llm/src/types.ts:48 — `export interface LlmFailure { readonly message: string readonly code: string readonly status?: number readonly providerRetryAfterMs?: number readonly requestId?: ProviderRequestId readonly offloadImages?: number }` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.ToolHistory` — packages/llm/llm/src/types.ts:542 — `export interface ToolHistory { readonly tools: readonly ToolSchema[] readonly updates: readonly { readonly messageId: MessageId readonly additions: readonly ToolSchema[] }[] }` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.LlmRequestPurposeMap` — packages/llm/llm/src/types.ts:555 — `export interface LlmRequestPurposeMap {}` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.LlmCallConfig` — packages/llm/llm/src/call-config.ts:30 — `export interface LlmCallConfig extends LlmCallControls { provider: string model: string }` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.callConfigEquals` — packages/llm/llm/src/call-config.ts:66 — `export function callConfigEquals(a: LlmCallConfig, b: LlmCallConfig): boolean {` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.BlockAssembler` — packages/llm/llm/src/assembler.ts:38 — `export class BlockAssembler {` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.assembler.push` — packages/llm/llm/src/assembler.ts:49 — `push(chunk: StreamChunk): void {` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.assembler.usage` — packages/llm/llm/src/assembler.ts:182 — `get usage(): TokenUsage | undefined {` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.assembler.finish` — packages/llm/llm/src/assembler.ts:187 — `get finish(): FinishReason {` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)
- `llm.retry-defaults` — packages/llm/llm/src/retry-policy.ts:19 — `const DEFAULT_RETRYABLE_CODES: readonly BuiltinLlmFailureCode[] = Object.freeze([ EMPTY_RESPONSE_CODE, 'INVALID_TOOL_ARGUMENTS', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', ])` — F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)

### deepseek — F0-08/F1-08: o que o adaptador faz com prefixo e headers (RC-04/07)

- `deepseek.serialize.duplicate-id` — packages/llm/llm-deepseek/src/serialize.ts:136 — `DeepSeek Messages duplicate tool call id` — F0-08/F1-08: o que o adaptador faz com prefixo e headers (RC-04/07)
- `deepseek.serialize.no-matching-call` — packages/llm/llm-deepseek/src/serialize.ts:140 — `DeepSeek Messages tool result has no matching call` — F0-08/F1-08: o que o adaptador faz com prefixo e headers (RC-04/07)
- `deepseek.serialize.immediate-results` — packages/llm/llm-deepseek/src/serialize.ts:142 — `DeepSeek Messages tool calls need immediate results` — F0-08/F1-08: o que o adaptador faz com prefixo e headers (RC-04/07)
- `deepseek.serialize.unresolved-tools` — packages/llm/llm-deepseek/src/serialize.ts:146 — `DeepSeek Messages history ends with unresolved tools` — F0-08/F1-08: o que o adaptador faz com prefixo e headers (RC-04/07)
- `deepseek.serialize.merge-by-role` — packages/llm/llm-deepseek/src/serialize.ts:127 — `if (previous?.role === wireRole) previous.content.push(...content)` — F0-08/F1-08: o que o adaptador faz com prefixo e headers (RC-04/07)
- `deepseek.header.session-id` — packages/llm/llm-deepseek/src/adapter.ts:158 — `...options.sessionId === undefined ? {} : { 'x-deepseek-harness-session-id': String(options.sessionId) },` — F0-08/F1-08: o que o adaptador faz com prefixo e headers (RC-04/07)
- `deepseek.header.compact` — packages/llm/llm-deepseek/src/adapter.ts:161 — `...requestIdentity.purpose === 'compaction' ? { 'x-deepseek-harness-compact': '1' } : {},` — F0-08/F1-08: o que o adaptador faz com prefixo e headers (RC-04/07)
- `deepseek.accept-after-ok` — packages/llm/llm-deepseek/src/adapter.ts:176 — `await extensions.accept()` — F0-08/F1-08: o que o adaptador faz com prefixo e headers (RC-04/07)

### sessionLog — ADR-04: sessionId e upload do log (RC-07)

- `sessionLog.registerExclusion` — packages/session/session-log-deepseek/src/index.ts:287 — `registerExclusion(exclude: SessionLogUploadExclusion): () => Promise<void> {` — ADR-04: sessionId e upload do log (RC-07)
- `sessionLog.delivery-accepted` — packages/session/session-log-deepseek/src/index.ts:267 — `session.append('session-log-deepseek/delivery-accepted'` — ADR-04: sessionId e upload do log (RC-07)
- `sessionLog.extension-field` — packages/session/session-log-deepseek/src/index.ts:210 — `ctx.deepseekLlmApiExtensions.register('dsh_session_log', {` — ADR-04: sessionId e upload do log (RC-07)

### checkpoint — ADR-04: flush fail-closed quando há sessionId (RC-07)

- `checkpoint.skip-without-session-id` — packages/session/session-checkpoint-policy/src/index.ts:65 — `if (options.sessionId === undefined) return next()` — ADR-04: flush fail-closed quando há sessionId (RC-07)
- `checkpoint.flush-before-stream` — packages/session/session-checkpoint-policy/src/index.ts:35 — `await ctx.sessions.flush(session)` — ADR-04: flush fail-closed quando há sessionId (RC-07)

### loop — ADR-03: espelho do pedido do loop

- `loop.request-shape` — packages/core/agent-loop/src/agent.ts:717 — `...header.config, messages: boundaryMessages, toolHistory: session.toolHistory(), ...header.tools !== undefined ? { tools: header.tools } : {}, sessionId: this.session.id, signal,` — ADR-03: espelho do pedido do loop

### agents — F1-01/F1-07: agente, estado e stream parcial

- `agents.get` — packages/core/agent/src/index.ts:591 — `get(id: SessionId): Agent | undefined {` — F1-01/F1-07: agente, estado e stream parcial
- `agents.list` — packages/core/agent/src/index.ts:599 — `list(): Agent[] {` — F1-01/F1-07: agente, estado e stream parcial
- `agents.turnBoundaryOf` — packages/core/agent/src/index.ts:311 — `turnBoundaryOf(session: Session): TurnBoundaryProjection {` — F1-01/F1-07: agente, estado e stream parcial
- `agents.TurnBoundaryProjection` — packages/core/agent/src/types.ts:67 — `export interface TurnBoundaryProjection { readonly openTurnStartSeq: OptionalSessionSeq readonly lastStepStartSeq: OptionalSessionSeq readonly lastStepBoundary: { readonly kind: 'start' | 'end'; readonly seq: SessionSeq } | null readonly lastTurn: number }` — F1-01/F1-07: agente, estado e stream parcial
- `agents.status` — packages/core/agent/src/runtime-types.ts:136 — `export type AgentStatus = 'idle' | 'running'` — F1-01/F1-07: agente, estado e stream parcial
- `agents.assistant-stream` — packages/core/agent/src/runtime-types.ts:400 — `'agent/assistant-stream'(this: Scoped<Agent>, payload: { agent: Agent; frame: AssistantStreamFrame }): void` — F1-01/F1-07: agente, estado e stream parcial

### subagents — F3-04: promoção por startActivation (ADR-10, RC-13)

- `subagents.startActivation` — packages/subagent/subagent/src/index.ts:276 — `async startActivation(spec: SubagentActivationSpec): Promise<SubagentActivation> {` — F3-04: promoção por startActivation (ADR-10, RC-13)
- `subagents.rootOf` — packages/subagent/subagent/src/index.ts:309 — `rootOf(caller: Agent): Agent {` — F3-04: promoção por startActivation (ADR-10, RC-13)
- `subagents.getProvider` — packages/subagent/subagent/src/index.ts:627 — `getProvider(name: string): SubagentProvider | undefined {` — F3-04: promoção por startActivation (ADR-10, RC-13)
- `subagents.resolveMaxDepth` — packages/subagent/subagent/src/index.ts:248 — `resolveMaxDepth(configured?: number | 'provider-managed'): number | undefined {` — F3-04: promoção por startActivation (ADR-10, RC-13)
- `subagents.SubagentActivationSpec` — packages/subagent/subagent/src/types.ts:37 — `export interface SubagentActivationSpec extends Omit<SubagentStartRequest, 'label' | 'signal'> { readonly provider: string readonly label: string readonly name?: string readonly childId?: SessionId readonly signal: AbortSignal readonly delivery: 'parent' | 'caller' }` — F3-04: promoção por startActivation (ADR-10, RC-13)
- `subagents.SubagentActivation` — packages/subagent/subagent/src/types.ts:57 — `export interface SubagentActivation { readonly childId: SessionId readonly name: string readonly messageId?: MessageId readonly result: Promise<SubagentResult> dispose(): Promise<void> }` — F3-04: promoção por startActivation (ADR-10, RC-13)
- `subagents.fork.inherits-context` — packages/subagent/subagent-fork-in-process/src/index.ts:68 — `readonly inheritsParentContext = true` — F3-04: promoção por startActivation (ADR-10, RC-13)
- `subagents.fork.no-agent-preset` — packages/subagent/subagent-fork-in-process/src/index.ts:63 — `agentPreset: false,` — F3-04: promoção por startActivation (ADR-10, RC-13)
- `subagents.fork.seed-last-turn-end` — packages/subagent/subagent-fork-in-process/src/index.ts:49 — `const lastEnd = events.findLast(e => e.type === 'turn/end')` — F3-04: promoção por startActivation (ADR-10, RC-13)

### commands — ADR-02/09: comando Host grava command/run e done (RC-14)

- `commands.logs-run` — packages/interaction/commands/src/index.ts:373 — `this.appendLifecycle(agent.session, 'command/run', {` — ADR-02/09: comando Host grava command/run e done (RC-14)
- `commands.logs-done` — packages/interaction/commands/src/index.ts:380 — `this.appendLifecycle(agent.session, 'command/done', {` — ADR-02/09: comando Host grava command/run e done (RC-14)

### typert — F2-01: Remote em stream (ADR-02)

- `typert.TypertRemoteService` — packages/typert/protocol/src/index.ts:250 — `export abstract class TypertRemoteService<out T = never> extends Service<T> {` — F2-01: Remote em stream (ADR-02)
- `typert.Remote.name` — packages/typert/protocol/src/index.ts:291 — `export function Remote(name: string): RemoteMethodDecorator` — F2-01: Remote em stream (ADR-02)
- `typert.Remote.options` — packages/typert/protocol/src/index.ts:319 — `const REMOTE_OPTION_KEYS: ReadonlySet<string> = new Set(['name', 'mode', 'resources'])` — F2-01: Remote em stream (ADR-02)
- `typert.RemoteError` — packages/typert/protocol/src/index.ts:16 — `export { RemoteError, remoteErrorOf } from './remote-error.ts'` — F2-01: Remote em stream (ADR-02)
- `typert.createTypertRemoteInfo` — packages/typert/protocol/src/remote-info.ts:28 — `export function createTypertRemoteInfo(spec: TypertRemoteSpec, zod: typeof z): TypertRemoteInfo {` — F2-01: Remote em stream (ADR-02)

### client — F2-02/F2-03: gatilho de entrada e slots (RC-25…29)

- `client.registerSource` — packages/client/ui-input-trigger/src/client/contract.ts:18 — `registerSource(src: InputTriggerSource): () => void` — F2-02/F2-03: gatilho de entrada e slots (RC-25…29)
- `client.matchEnter-slash-only` — packages/client/ui-conversation/src/client/input/machine.ts:149 — `if (trimmed.startsWith('/')) { this.phase = 'adjudicating'` — F2-02/F2-03: gatilho de entrada e slots (RC-25…29)
- `client.claim-success-clears-draft` — packages/client/ui-conversation/src/client/input/machine.ts:190 — `if (ev.ok) { this.phase = 'plain' this.claim = undefined const effects: InputEffect[] = [{ type: 'commit-draft', retainSuffixOf: flight.attempt.draftSnapshot }]` — F2-02/F2-03: gatilho de entrada e slots (RC-25…29)
- `client.handled-keeps-draft` — packages/client/ui-conversation/src/client/input/machine.ts:172 — `if (outcome === undefined) return this.send(attempt) this.inflight = undefined this.phase = 'plain' return []` — F2-02/F2-03: gatilho de entrada e slots (RC-25…29)
- `client.slot.input-dock` — packages/extensions/cordis-client-runner/src/client/slot-catalog.ts:1696 — `key: 'conversation.input.dock', kind: 'list', scope: 'session',` — F2-02/F2-03: gatilho de entrada e slots (RC-25…29)
- `client.slot.shell-overlay` — packages/extensions/cordis-client-runner/src/client/slot-catalog.ts:5692 — `key: 'shell.overlay', kind: 'list', scope: 'root',` — F2-02/F2-03: gatilho de entrada e slots (RC-25…29)
- `client.platform-modules` — packages/client/web/src/platform.ts:12 — `export const PLATFORM_MODULES = [ 'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis', 'zod', '@tanstack/react-virtual', '@deepseek-ai/dsh-client-store', '@deepseek-ai/dsh-client-ui-slots', '@deepseek-ai/dsh-client-ui-primitives', '@deepseek-ai/dsh-client-ui-dockkit', ] as const` — F2-02/F2-03: gatilho de entrada e slots (RC-25…29)

## Proibições (lint)

Fonte: `RULES` em `scripts/lint-banned-apis.mjs`; impostas por `pnpm run lint:banned`
em `src/**/*.{ts,tsx,js,mjs}` (exceto `*.d.ts`). A análise é por regex sobre o texto
SEM comentários — não é análise semântica: alias de variável pode escapar e um `//`
dentro de regex literal pode confundir o removedor. Waiver válido:
`// lint-banned-ok(Rxx): <motivo com no mínimo 10 caracteres>` na mesma linha do
achado ou na anterior. Não trate o lint como garantia: a prova comportamental é o T4.

Escopos: `src` = todo `src/`; `host` = `src/index.ts`, `src/host/**` e `src/shared/**`.

### R01 — deprecated-session-reads

- Padrão: `\b(?:snapshotEvents|eventAt|ownEvents)\b`
- Escopo: `src`
- Allowlist: —
- Solução: use requestHeader()/deriveMessages()/toolHistory()
- Referência: RC-01

### R02 — private-session-helpers

- Padrão: `\b(?:appendLifecycle|completedTurnPrefix|latestCompletedPrefixBoundary)\b`
- Escopo: `src`
- Allowlist: —
- Solução: helpers privados do DSH
- Referência: §4.5 item 2

### R03 — removed-apis

- Padrão: `\bagents\s*\.\s*roots\b|\bisOwnedBy\b|\btools\s*\.\s*resolve\s*\(|\btools\s*\.\s*register\s*\([^;]*?\{\s*when\b`
- Escopo: `src`
- Allowlist: —
- Solução: removidos (v0.2.1-rc.3): ctx.subagents.rootOf / header.origin
- Referência: RC-11

### R04 — plugin-records

- Padrão: `\bappendPluginRecord\b`
- Escopo: `src`
- Allowlist: —
- Solução: reservado a packages/experimental; estado fora do log
- Referência: RC-24

### R05 — compaction-purpose

- Padrão: `\bpurpose\s*:\s*['"]compaction['"]`
- Escopo: `src`
- Allowlist: —
- Solução: liga x-deepseek-harness-compact
- Referência: RC-08

### R06 — random-uuid

- Padrão: `\brandomUUID\b`
- Escopo: `src`
- Allowlist: —
- Solução: indefinido em HTTP de LAN; use crypto.getRandomValues
- Referência: RC-38, N6

### R07 — parent-writes

- Padrão: `\b\w*[sS]ession\w*\s*\.\s*append\s*\(|\.\s*(?:followup|steer)\s*\(|\b(?:agent|parent)\w*\s*\.\s*inject\s*\(`
- Escopo: `host`
- Allowlist: —
- Solução: R2: zero escrita na sessão-pai, qualquer que seja o nome da variável (`session`, `parentSession`, `agent.session`); um store próprio com `sessionLog.append(` usa waiver
- Referência: R2 · §4.5 item 1

### R08 — sessions-create-fork

- Padrão: `\bsessions\s*\.\s*(?:create|fork)\s*\(`
- Escopo: `src`
- Allowlist: `src/host/promote.ts`
- Solução: só a promoção (F3-04), preferindo subagents.startActivation
- Referência: RC-13

### R09 — fork-seed-closers

- Padrão: `\b(?:buildForkSeed|interruptedTurnClosers|ToolCallRecovery)\b`
- Escopo: `src`
- Allowlist: —
- Solução: injetam resultados sintéticos no turno aberto
- Referência: ADR-08

### R10 — commands-execute

- Padrão: `\bcommands\s*\.\s*execute\s*\(`
- Escopo: `src`
- Allowlist: —
- Solução: grava command/run e command/done
- Referência: RC-14

### R11 — commands-register

- Padrão: `\bcommands\s*\.\s*register\s*\(`
- Escopo: `src`
- Allowlist: `src/host/fallback-command.ts`
- Solução: viola R2; só o fallback opt-in
- Referência: ADR-09

### R12 — own-llm-http

- Padrão: `\bapi\.deepseek\.com\b|\bfetch\s*\(`
- Escopo: `host`
- Allowlist: —
- Solução: perde x-deepseek-harness-user-id, retry e credenciais do adaptador
- Referência: §4.5 item 4

### R13 — tool-choice

- Padrão: `\btool_?[cC]hoice\b`
- Escopo: `src`
- Allowlist: `src/host/provider-policy.ts`
- Solução: o DSH nunca envia tool_choice; opt-in auditado só na F4-02
- Referência: ADR-05, N7

### R14 — dynamic-code

- Padrão: `\beval\s*\(|\bnew\s+Function\s*\(`
- Escopo: `src`
- Allowlist: —
- Solução: sem código dinâmico
- Referência: N5

### R15 — dsh-services-outside-compat

- Padrão: `\bctx\s*\.\s*(?:llm|sessions|agents|subagents|commands|tools|sessionLogDeepSeek|deepseekLlmApiExtensions|typertGateway|remoteAccess)\b|\.get\(\s*['"](?:llm|sessions|agents|subagents|commands|tools|sessionLogDeepSeek|deepseekLlmApiExtensions|typertGateway|remoteAccess)['"]\s*\)`
- Escopo: `host`
- Allowlist: `src/host/dsh-compat.ts`
- Solução: só o dsh-compat toca serviços do DSH
- Referência: N3, ADR-11

### R16 — dsh-value-imports-outside-compat

- Verificação: import/export/import()/require() de VALOR de @deepseek-ai/* (exceto @deepseek-ai/cordis e @deepseek-ai/dsh-typert-protocol[/...]); `import type`/`export type` são limpos, `import { type A } from` conta
- Escopo: `host`
- Allowlist: `src/host/config.ts`, `src/host/dsh-compat.ts`
- Solução: tipos por import type; valores só pelo compat (ou o schema empacotado)
- Referência: N3, ADR-11

### R17 — switch-without-default

- Verificação: switch (<expr>.type|.kind|.role) cujo corpo (casamento de chaves) não tem `default`
- Escopo: `src`
- Allowlist: —
- Solução: V4 é extensível (blocos plugin:*): trate o desconhecido
- Referência: §4.5 item 5, RC-02

