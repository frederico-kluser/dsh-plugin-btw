/**
 * `replay-world` — a ÚNICA porta do replay (T5) da matriz determinística F5-01
 * (ROADMAP F5-01, PASSO 1): monta um `Context` REAL do checkout com o *loop*
 * do agente (fio principal) sob `@deepseek-ai/dsh-llm-replay` em modo
 * *override-only*, intercepta a chamada lateral `/btw` num listener
 * `llm/stream` com `{ prepend: true }` e monta o caminho de produção do plugin
 * (`BtwCore` + `BtwThreadStore` + `BtwPromoter`) com relógio falso e PRNG com
 * semente injetados.
 *
 * Contrato (fixado pelo ROADMAP; assinaturas adaptadas só onde a API real
 * exigiu — tudo documentado nos tipos):
 *
 * - `parent`: `'none'` = sem replay; string = `test/fixtures/replay/<nome>.override.json`;
 *   inline = `ReplayEntry[]`. O token `<READY:nome>` de qualquer fixture vira o
 *   caminho de `world.readyFile('nome')` (o replay grava esse arquivo no
 *   `hang`; o teste espera por ele — nunca dorme).
 * - Disciplina: `installLlmReplay(` existe SÓ neste arquivo; `close()` chama
 *   `assertConsumed()` em 100% das instalações e falha se `violations` não
 *   estiver vazia.
 * - Determinismo: `FakeClock` (F1-06) no watchdog/backoff/stall; PRNG com
 *   semente no jitter; `now = baseEpoch + clock.now()` (sábado fora do pico);
 *   portas/arquivos temporários; nenhum `sleep` fixo.
 * - A face pública (`ask`/`status`/`list`/`promote`) é um adaptador fino sobre
 *   as MESMAS classes de produção (`BtwCore`, `BtwThreadStore`, `BtwPromoter`)
 *   — o mesmo caminho de F1-09 (`mountCore`) estendido com o fio e a promoção
 *   da F3-01/F3-04.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm'
import { FakeClock } from '../../helpers/clock.ts'
import type { Scheduler } from '../../helpers/clock.ts'
import { createPrng } from '../../helpers/prng.ts'
import { dshCheckout, dshSkip, loadDsh } from '../../helpers/dsh-loader.ts'
import type { Dsh, DshLib } from '../../helpers/dsh-loader.ts'
import { BtwCore } from '../../../src/host/service.ts'
import type { BtwCoreDeps } from '../../../src/host/service.ts'
import { BtwPromoter, toPromotedSnapshot } from '../../../src/host/promote.ts'
import type { PromoteAgentLike, SubagentsLike } from '../../../src/host/promote.ts'
import { createPrivateJsonlPort } from '../../../src/host/persistence.ts'
import { createThreadStore } from '../../../src/host/store.ts'
import type { BtwThreadStore, ThreadPersistencePort } from '../../../src/host/store.ts'
import { getAgent, getSubagents } from '../../../src/host/dsh-compat.ts'
import { resolveConfig } from '../../../src/shared/config.ts'
import type { BtwConfig, DeepPartial } from '../../../src/shared/config.ts'
import { BtwError } from '../../../src/shared/errors.ts'
import type { BtwChunk, BtwExchange, BtwPromoteReceipt, BtwProviderPolicyInfo, BtwUsage } from '../../../src/shared/wire.ts'
import { mountSubagentStack } from './compose-subagents.ts'
import { eventSignatures, sha256, treeSha256 } from './oracles.ts'
import type { RecordedEvent } from './oracles.ts'
import { gate, waitFor } from './waits.ts'
import type { Gate } from './waits.ts'

// ────────────────────────────────────────────────────────────────────────────
// Tipos do fixture do replay (estruturais: nenhum VALOR de `@deepseek-ai/*`)
// ────────────────────────────────────────────────────────────────────────────

/** Uma entrada de script do replay (mesma união de `llm-replay/src/index.ts`). */
export type ReplayEntry =
  | { readonly kind: 'chunks'; readonly chunks: StreamChunk[] }
  | { readonly kind: 'throw'; readonly chunks: StreamChunk[]; readonly message: string; readonly code: string; readonly accepted?: boolean }
  | { readonly kind: 'hang'; readonly readyFile?: string }

/** Handle mínimo de `installLlmReplay` (estrutural, sem import de valor). */
interface ReplayHandle {
  dispose(this: void): void
  assertConsumed(this: void): void
}

/** Catálogo de um modelo (`ReplayModelConfig` estrutural). */
export interface ReplayModelConfig {
  readonly id: string
  readonly name?: string
  readonly contextWindow?: number
  readonly toolUpdate?: unknown
  readonly systemPromptUpdate?: unknown
  readonly reasoningEfforts?: readonly string[]
  readonly defaultReasoningEffort?: string
  readonly defaultMaxTokens?: number
}

/** Módulo `llm-replay` do checkout (carregado por `import()` de file URL). */
interface ReplayModule {
  installLlmReplay(ctx: Context, config: {
    file: string
    overrideFile?: string
    childFiles?: string[]
    providers?: readonly {
      readonly id: string
      readonly name?: string
      readonly models?: readonly ReplayModelConfig[]
      readonly retryPolicy?: unknown
    }[]
  }): ReplayHandle
  loadReplayScript(config: { file: string; overrideFile?: string }): ReplayEntry[]
}

/** Rota padrão do mundo: preço conhecido (`deepseek-flash`) e replay. */
export const DEFAULT_ROUTE = Object.freeze({ provider: 'deepseek-official', model: 'deepseek-flash' })

/**
 * Instante base do relógio do mundo: **sábado 2026-12-05T12:00:00Z** (fora do
 * pico DeepSeek ⇒ `costUsd` do C1 é determinístico). `world.clock.advance()`
 * move `now` adiante mantendo a mesma tarifa enquanto o dia não mudar.
 */
export const BASE_EPOCH = Date.parse('2026-12-05T12:00:00Z')

/** Janela de contexto declarada pela rota de replay (catálogo do mundo). */
const CONTEXT_WINDOW = 1_048_576

/** Libs do kit que o `World` monta. */
const WORLD_LIBS: readonly DshLib[] = [
  'cordis', 'llm', 'session', 'sessionProjection', 'agent', 'agentLoop', 'tools',
  'toolRegistryNative', 'systemPrompt', 'agentLoopTestkit', 'toolTestkit', 'sessionPersistenceJsonl',
]

/** `mkdir -p` silencioso. */
function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true })
}

/** Cache do módulo de replay por processo (uma cópia dos singletons do checkout). */
let replayModulePromise: Promise<ReplayModule> | undefined

/**
 * Importa `@deepseek-ai/dsh-llm-replay` do CHECKOUT por file URL (nunca do npm).
 * @returns o módulo de replay.
 */
async function loadReplayModule(): Promise<ReplayModule> {
  if (replayModulePromise === undefined) {
    const checkout = dshCheckout()
    if (checkout === undefined) throw new Error('set DSH_CHECKOUT to a built DeepSeek Harness checkout')
    const url = pathToFileURL(join(checkout, 'packages/test-support/llm-replay/lib/index.js')).href
    replayModulePromise = import(url) as Promise<ReplayModule>
  }
  return replayModulePromise
}

/**
 * Motivo de skip das suítes do mundo: `DSH_CHECKOUT` buildado (libs do kit +
 * o pacote de replay). A matriz NÃO roda sem checkout (critério da F1-06).
 * @param env - ambiente (padrão `process.env`).
 * @returns `false` quando dá para rodar; senão a mensagem do skip.
 */
export function worldSkip(env: NodeJS.ProcessEnv = process.env): string | false {
  return dshSkip(WORLD_LIBS, env)
}

/** Caminho absoluto de uma fixture `test/fixtures/replay/<nome>.override.json`. */
export function fixturePath(name: string): string {
  return join(import.meta.dirname, '..', '..', 'fixtures', 'replay', `${name}.override.json`)
}

/**
 * Carrega as entradas de uma `*.override.json` pelo MESMO parser do replay
 * (`loadReplayScript` com um `file` primário inexistente) — o meta-teste usa
 * esta função para validar TODAS as fixtures sem duplicar o parser.
 * @param overrideFile - caminho do sidecar `ReplayEntry[]`.
 * @returns as entradas validadas.
 */
export async function loadReplayEntries(overrideFile: string): Promise<ReplayEntry[]> {
  const module = await loadReplayModule()
  const absent = join(tmpdir(), 'btw-replay-primary-absent.jsonl')
  return module.loadReplayScript({ file: absent, overrideFile })
}

// ────────────────────────────────────────────────────────────────────────────
// Scripts laterais e ferramentas determinísticas
// ────────────────────────────────────────────────────────────────────────────

/** Script de UMA chamada lateral `/btw` (respondida pelo listener, sem replay). */
export type SideScript =
  | { readonly chunks: StreamChunk[] }
  | { readonly error: { readonly code: string; readonly message: string; readonly status?: number } }
  | { readonly hang: string }
  | { readonly stepped: StreamChunk[]; readonly gate: string }
  | ((options: GenerateOptions) => AsyncIterable<StreamChunk>)

/** Opções de uma pergunta lateral (extensão: `onChunk` para cancelar/liberar no meio). */
export interface WorldAskOptions {
  /** Sinal do chamador; aborta a lateral. */
  readonly signal?: AbortSignal
  /** Observador síncrono/assíncrono de cada chunk (o teste age no meio do stream). */
  readonly onChunk?: (chunk: BtwChunk, index: number) => void | Promise<void>
}

/** Resultado de {@link World.ask}. */
export interface AskResult {
  /** Chunks na ordem de chegada. */
  readonly chunks: readonly BtwChunk[]
  /** Texto concatenado dos `text-delta`. */
  readonly answer: string
  /** `usage` do terminal (quando o provedor reportou). */
  readonly usage?: BtwUsage
  /** Terminal `error` (quando houve). */
  readonly error?: Extract<BtwChunk, { kind: 'error' }>
  /** Motivo de degradação (quando houve `degraded`). */
  readonly degraded?: 'tool-call-attempt' | 'max-tokens'
}

/** Ferramenta de fixture do PAI (todas declaram `isConcurrencySafe: () => true`). */
export interface WorldTool {
  /** Nome chamado pelo modelo. */
  readonly name: string
  /** `true` ⇒ a execução bloqueia até `world.gates[name].release()`. */
  readonly gate?: boolean
  /** Texto devolvido ao modelo (padrão: `result:<name>`). */
  readonly result?: string
}

/** Opções de {@link createWorld}. */
export interface WorldOptions {
  /** Fixture do pai: nome, inline, ou `'none'` (o pai nunca chama o modelo). */
  readonly parent: string | ReplayEntry[] | 'none'
  /** Rota do mundo (padrão {@link DEFAULT_ROUTE}). */
  readonly route?: { readonly provider: string; readonly model: string }
  /** Catálogo extra do modelo (contextWindow sempre presente). */
  readonly catalog?: Partial<ReplayModelConfig>
  /** Ferramentas de fixture do PAI. */
  readonly tools?: readonly WorldTool[]
  /** Scripts das chamadas laterais, em ordem. */
  readonly side?: readonly SideScript[]
  /** Parcial de `BtwConfig` (persistence, limits, sessionIdPolicy…). */
  readonly btw?: DeepPartial<BtwConfig>
  /** Resposta do filho promovido (só C7; interceptada ANTES do replay). */
  readonly childResponder?: (options: GenerateOptions) => AsyncIterable<StreamChunk>
  /** Relógio injetado; padrão `BASE_EPOCH + clock.now()`. */
  readonly now?: () => number
  /** Monta a pilha de delegação (`ctx.subagents` + provider `fork` + aprovação). */
  readonly subagents?: boolean
  /** Id do agente-pai (padrão `parent`). */
  readonly parentId?: string
  /** Semente do PRNG do jitter (padrão 20261205). */
  readonly seed?: number
}

/** Evento do pai capturado por `ctx.on('session/event')`. */
export interface ParentEvent extends RecordedEvent {
  /** `seq` durável do evento (para diagnóstico). */
  readonly seq: number
}

/** O mundo determinístico de um cenário (a API que os `matrix-c*.test.ts` usam). */
export interface World {
  readonly dsh: Dsh
  readonly ctx: Context
  readonly service: WorldService
  readonly core: BtwCore
  readonly store: BtwThreadStore
  readonly clock: WorldClock
  readonly agent: AgentLike
  readonly parentId: string
  readonly events: readonly ParentEvent[]
  readonly sideCalls: readonly GenerateOptions[]
  readonly parentCalls: readonly GenerateOptions[]
  readonly violations: readonly string[]
  readonly toolRuns: Readonly<Record<string, number>>
  readonly gates: Readonly<Record<string, Gate>>
  readonly retries: readonly { readonly attempt: number; readonly delayMs: number; readonly code: string }[]
  readonly home: string
  readonly sessionsRoot: string
  readonly workspace: string
  /** Porta `private-jsonl` do fio lateral (quando o modo a montou). */
  readonly threadPersistence?: ThreadPersistencePort
  readyFile(name: string): string
  runParent(prompt: string): Promise<void>
  startParent(prompt: string): void
  cancelParent(): Promise<void>
  ask(question: string, options?: WorldAskOptions): Promise<AskResult>
  promote(sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt>
  fingerprint(): Promise<WorldFingerprint>
  eventsOf(sessionId: string): readonly ParentEvent[]
  sessionOf(sessionId: string): ChildObservation['session'] | undefined
  waitForChildSettled(childId: string): Promise<void>
  waitForSubagentEvent(predicate: (payload: Record<string, unknown>) => boolean): Promise<Record<string, unknown>>
  createThreadService(): Promise<{ readonly core: BtwCore; readonly store: BtwThreadStore }>
  close(): Promise<void>
}

/** `fingerprint()` do mundo — a prova estrutural de K4/zero-write. */
export interface WorldFingerprint {
  /** `session.seq` do pai. */
  readonly seq: number
  /** Eventos do pai capturados pelo listener. */
  readonly count: number
  /** sha256 das assinaturas estáveis dos eventos do pai. */
  readonly sha256: string
  /**
   * Estado LIVE do inbox do agente pai: `[pendentes (inseridos−reivindicados),
   * descartados]` — `[0,0]` depois de um turno concluído. Uma escrita no
   * inbox pela lateral apareceria como pendente/descartado ≠ 0.
   */
  readonly inbox: readonly [number, number]
  /** Sessões conhecidas por `ctx.sessions.list()`. */
  readonly sessions: number
  /** sha256 dos arquivos persistidos sob a raiz de sessões (quando montada). */
  readonly persistedSha256?: string
}

/**
 * Face pública do plugin usada pelos testes (subconjunto de `BtwApi`):
 * `ask`/`status`/`list`/`promote` delegam às mesmas classes de produção.
 */
export interface WorldService {
  ask(sessionId: string, question: string, options?: { readonly signal?: AbortSignal }): AsyncIterable<BtwChunk>
  status(sessionId?: string): {
    readonly enabled: boolean
    readonly compat: 'ok' | 'degraded'
    readonly busy: boolean
    readonly persistence: 'memory' | 'none' | 'private-jsonl'
    readonly promotion: 'available' | 'unavailable'
    readonly promotionDelivery: 'parent' | 'caller'
    readonly providerPolicy?: BtwProviderPolicyInfo
  }
  list(sessionId: string): readonly BtwExchange[]
  promote(sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt>
}

/** Sessão real do checkout (estrutural). */
export interface SessionLike {
  readonly id: unknown
  readonly seq: unknown
  readonly header: { readonly cwd?: string; readonly origin?: string; readonly delegationDepth?: number }
  deriveMessages(): readonly { readonly role?: string; readonly content?: readonly { readonly type?: string; readonly text?: string }[] }[]
}

/** `Agent` real do checkout (estrutural: sem import de valor). */
export interface AgentLike {
  readonly session: SessionLike
  readonly status: string
  followup(message: unknown): void
  whenIdle(): Promise<void>
  cancel(cause: { readonly kind: 'user' }): void
}

/** Relógio do mundo: `FakeClock` + espera pelo `sleep` do backoff. */
export class WorldClock implements Scheduler {
  readonly #clock = new FakeClock()
  #sleepWaiters: (() => void)[] = []
  #lastSleepMs: number | undefined
  #sleepPending = 0

  /** Tempo falso atual (ms desde a criação). */
  now(): number {
    return this.#clock.now()
  }

  /** Registra um timer (watchdog, stall, backoff). */
  ['setTimeout'](fn: () => void, ms: number): unknown {
    return this.#clock['setTimeout'](fn, ms)
  }

  /** Cancela um timer. */
  clearTimeout(handle: unknown): void {
    this.#clock.clearTimeout(handle)
  }

  /** Dorme no relógio falso; notifica os interessados no registro. */
  ['sleep'](ms: number, signal?: AbortSignal): Promise<boolean> {
    this.#lastSleepMs = ms
    this.#sleepPending += 1
    const waiting = this.#clock['sleep'](ms, signal)
    const settled = (): void => { this.#sleepPending = Math.max(0, this.#sleepPending - 1) }
    void waiting.then(settled, settled)
    const waiters = this.#sleepWaiters
    this.#sleepWaiters = []
    for (const wake of waiters) wake()
    return waiting
  }

  /** Dispara timers vencidos até `now + ms` e drena microtarefas. */
  async advance(ms: number): Promise<void> {
    await this.#clock.advance(ms)
  }

  /** Timers vivos (detector de vazamento). */
  pending(): number {
    return this.#clock.pending()
  }

  /** Timers vivos `{at, ms}` ordenados. */
  timers(): { at: number; ms: number }[] {
    return this.#clock.timers()
  }

  /** Resolve quando ao menos `n` timers estiverem vivos (delegado ao `FakeClock`). */
  async untilPending(n = 1): Promise<void> {
    await this.#clock.untilPending(n)
  }

  /** Último `ms` pedido a `sleep` (diagnóstico/avanço). */
  get lastSleepMs(): number | undefined {
    return this.#lastSleepMs
  }

  /** Espera o próximo `sleep` (backoff) OU a resolução de `promise`, o que vier antes. */
  nextSleepOr<T>(
    promise: Promise<T>,
  ): Promise<{ readonly kind: 'sleep' } | { readonly kind: 'step'; readonly value: T } | { readonly kind: 'error'; readonly error: unknown }> {
    // O `sleep` pode ter sido registrado ANTES desta chamada (o gerador chama
    // `onRetry` e `scheduler.sleep` na mesma microtarefa): nesse caso ele já
    // está pendente — não há notificação futura, então resolvemos agora.
    if (this.#sleepPending > 0) return Promise.resolve({ kind: 'sleep' })
    return new Promise((resolve) => {
      let settled = false
      const onSleep = (): void => {
        if (settled) return
        settled = true
        resolve({ kind: 'sleep' })
      }
      this.#sleepWaiters.push(onSleep)
      const removeWaiter = (): void => {
        const index = this.#sleepWaiters.indexOf(onSleep)
        if (index >= 0) this.#sleepWaiters.splice(index, 1)
      }
      promise.then(
        (value) => {
          if (settled) return
          settled = true
          removeWaiter()
          resolve({ kind: 'step', value })
        },
        (error: unknown) => {
          if (settled) return
          settled = true
          removeWaiter()
          resolve({ kind: 'error', error })
        },
      )
    })
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Chunks de conveniência (scripts laterais e childResponder)
// ────────────────────────────────────────────────────────────────────────────

/** Uso padrão de um script lateral (explícito, como o PASSO 2 exige). */
export const SIDE_USAGE: TokenUsage = Object.freeze({ inputTokens: 300, cacheReadTokens: 7680, outputTokens: 40 })

/**
 * Chunks de um texto simples (block-start/text-delta/block-end/usage/finish).
 * @param text - texto do assistant.
 * @param usage - uso explícito (padrão {@link SIDE_USAGE}).
 * @returns os chunks prontos para um `SideScript`/`childResponder`.
 */
export function textChunks(text: string, usage: TokenUsage = SIDE_USAGE): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

/**
 * Chunks de um tool-call no idioma de `StreamChunk`.
 * @param index - índice do bloco no stream.
 * @param id - id da chamada.
 * @param name - nome da ferramenta.
 * @param args - argumentos JSON.
 * @returns os chunks do bloco.
 */
export function toolCallChunks(index: number, id: string, name: string, args: string): StreamChunk[] {
  return [
    { type: 'block-start', index, blockType: 'tool-call' },
    { type: 'tool-call-delta', index, id: id as never, name, argumentsDelta: args },
    { type: 'block-end', index, block: { type: 'tool-call', id: id as never, name, arguments: args } },
  ]
}

/** Resposta lateral padrão de um texto (com `usage` explícito). */
export function textSide(text: string, usage: TokenUsage = SIDE_USAGE): SideScript {
  return { chunks: textChunks(text, usage) }
}

/** Erro de provider como script lateral (`finish` com `kind:'error'`). */
export function errorSide(code: string, message = `simulated ${code}`, status?: number): SideScript {
  return { error: { code, message, ...status === undefined ? {} : { status } } }
}

/**
 * Script lateral que emite `chunks` e conta o que foi CONSUMIDO pelo serviço
 * (prova do abort cedo do C4); expõe o sinal observado.
 */
export function countedSide(chunks: readonly StreamChunk[]): {
  readonly script: (options: GenerateOptions) => AsyncIterable<StreamChunk>
  readonly consumed: readonly StreamChunk[]
  readonly aborted: () => boolean
} {
  const consumed: StreamChunk[] = []
  let aborted = false
  const script = (options: GenerateOptions): AsyncIterable<StreamChunk> => (async function* (): AsyncGenerator<StreamChunk> {
    try {
      for (const chunk of chunks) {
        yield chunk
        consumed.push(chunk)
      }
    } finally {
      aborted = options.signal?.aborted === true
    }
  })()
  return { script, consumed, aborted: () => aborted }
}

/**
 * `childResponder` que devolve um texto (só C7) e registra as opções.
 * @param text - texto do filho.
 * @returns `{ respond, calls }`.
 */
export function childText(text: string): {
  readonly respond: (options: GenerateOptions) => AsyncIterable<StreamChunk>
  readonly calls: GenerateOptions[]
} {
  const calls: GenerateOptions[] = []
  const respond = (options: GenerateOptions): AsyncIterable<StreamChunk> => {
    calls.push(options)
    return (async function* (): AsyncGenerator<StreamChunk> {
      yield* textChunks(text)
    })()
  }
  return { respond, calls }
}

// ────────────────────────────────────────────────────────────────────────────
// Criação do mundo
// ────────────────────────────────────────────────────────────────────────────

/** Serviço por nome (narrowing estrutural). */
function serviceOf<T>(ctx: Context, name: string): T {
  const value = (ctx as unknown as { get: (key: string) => unknown }).get(name)
  if (value === undefined) throw new Error(`replay-world: serviço "${name}" ausente`)
  return value as T
}

/** Chama `ctx.plugin` esperando a ativação. */
async function mount(ctx: Context, plugin: unknown, config?: unknown): Promise<void> {
  await (ctx as unknown as { plugin: (value: unknown, cfg?: unknown) => PromiseLike<unknown> }).plugin(plugin, config)
}

/** Verifica a forma de uma `ReplayEntry[]` vinda de fixture (falha explicativa). */
function assertReplayEntries(value: unknown, label: string): ReplayEntry[] {
  if (!Array.isArray(value)) throw new Error(`replay-world: ${label} precisa ser ReplayEntry[]`)
  return value as ReplayEntry[]
}

/** Substitui `<READY:nome>` recursivamente por caminhos do mundo. */
function materializeReadyTokens(value: unknown, readyFile: (name: string) => string): unknown {
  if (typeof value === 'string') {
    const match = /^<READY:([a-z0-9_-]+)>$/.exec(value)
    return match === null ? value : readyFile(match[1] as string)
  }
  if (Array.isArray(value)) return value.map(entry => materializeReadyTokens(entry, readyFile))
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) out[key] = materializeReadyTokens(entry, readyFile)
    return out
  }
  return value
}

/** `true` para objeto não nulo (exclui arrays). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Extrai o id do agente de um payload de evento do inbox (nunca lança). */
function agentIdOf(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined
  const agent = payload['agent']
  if (!isRecord(agent)) return undefined
  const id = agent['id']
  if (typeof id === 'string' || typeof id === 'number') return String(id)
  const session = agent['session']
  if (isRecord(session) && (typeof session['id'] === 'string' || typeof session['id'] === 'number')) {
    return String(session['id'])
  }
  return undefined
}

/** Monta o iterável de chunks de um {@link SideScript}. */
function sideIterable(
  script: SideScript,
  world: { readyFile: (name: string) => string; gates: Record<string, Gate> },
  options: GenerateOptions,
): AsyncIterable<StreamChunk> {
  if (typeof script === 'function') return script(options)
  if ('chunks' in script) {
    return (async function* (): AsyncGenerator<StreamChunk> { yield* script.chunks })()
  }
  if ('error' in script) {
    return (async function* (): AsyncGenerator<StreamChunk> {
      yield {
        type: 'finish',
        reason: {
          kind: 'error',
          failure: {
            code: script.error.code,
            message: script.error.message,
            ...script.error.status === undefined ? {} : { status: script.error.status },
          },
        },
      }
    })()
  }
  if ('hang' in script) {
    return (async function* (): AsyncGenerator<StreamChunk> {
      writeFileSync(world.readyFile(script.hang), '')
      await new Promise<void>((resolve) => {
        if (options.signal?.aborted === true) { resolve(); return }
        options.signal?.addEventListener('abort', () => { resolve() }, { once: true })
      })
    })()
  }
  return (async function* (): AsyncGenerator<StreamChunk> {
    const first = script.stepped[0]
    if (first !== undefined) yield first
    const current = world.gates[script.gate] ?? (world.gates[script.gate] = gate())
    await current.until
    yield* script.stepped.slice(1)
  })()
}

/** Assinatura da criação de agente do `agent-loop-testkit`. */
interface TestHarness {
  create(id: unknown, options?: unknown, meta?: unknown): Promise<AgentLike>
}

/** Assinatura do tool-testkit do checkout. */
interface ToolTestkit {
  defineContentToolFixture(options: unknown): unknown
}

/** Sessão capturada de um filho (continua legível depois do dispose). */
export interface ChildObservation {
  /** Cabeçalho + id da sessão do filho. */
  readonly session: SessionLike
  /** Eventos duráveis do filho. */
  readonly events: readonly ParentEvent[]
}

/**
 * Cria o mundo determinístico de um cenário da matriz.
 * @param options - fixture do pai, scripts laterais, ferramentas e config.
 * @returns o mundo pronto (chamar `close()` no `finally`).
 */
export async function createWorld(options: WorldOptions): Promise<World> {
  const dsh = await loadDsh(WORLD_LIBS)
  const route = options.route ?? DEFAULT_ROUTE
  const root = mkdtempSync(join(tmpdir(), 'btw-world-'))
  const home = join(root, 'home')
  const sessionsRoot = join(root, 'sessions')
  const workspace = join(root, 'ws')
  const readyDir = join(root, 'ready')
  ensureDir(home)
  ensureDir(sessionsRoot)
  ensureDir(workspace)
  ensureDir(readyDir)
  const parentId = options.parentId ?? 'parent'
  const ctx = new dsh.cordis.Context()
  const clock = new WorldClock()
  const prng = createPrng(options.seed ?? 20261205)
  const now = options.now ?? (() => BASE_EPOCH + clock.now())
  const config = resolveConfig(options.btw)
  const events: ParentEvent[] = []
  const allEvents = new Map<string, ParentEvent[]>()
  const sessions = new Map<string, SessionLike>()
  const sideCalls: GenerateOptions[] = []
  const parentCalls: GenerateOptions[] = []
  const violations: string[] = []
  const toolRuns: Record<string, number> = {}
  const gates: Record<string, Gate> = {}
  const retries: { attempt: number; delayMs: number; code: string }[] = []
  const inbox = { inserted: 0, claimed: 0, discarded: 0 }
  const subagentEvents: Record<string, unknown>[] = []
  const settledChildren = new Set<string>()
  const toolDisposers: (() => void)[] = []
  const previousHome = process.env['DSH_HOME']
  process.env['DSH_HOME'] = home

  let replay: ReplayHandle | undefined
  let store: BtwThreadStore | undefined
  let persistence: ThreadPersistencePort | undefined
  let core: BtwCore | undefined
  let promoter: BtwPromoter | undefined
  let service: WorldService | undefined
  let agent: AgentLike | undefined
  let closed = false
  let threadServiceCount = 0

  const readyFile = (name: string): string => join(readyDir, `${name}.ready`)
  const worldRef = { readyFile, gates }

  const requireStore = (): BtwThreadStore => {
    if (store === undefined) throw new Error('replay-world: fio lateral ausente')
    return store
  }
  const requireCore = (): BtwCore => {
    if (core === undefined) throw new Error('replay-world: núcleo ausente')
    return core
  }
  const requireService = (): WorldService => {
    if (service === undefined) throw new Error('replay-world: serviço ausente')
    return service
  }

  const close = async (): Promise<void> => {
    if (closed) return
    closed = true
    const failures: unknown[] = []
    // 1) cancela o pai pendente e espera assentar (nunca deixa `hang` vivo).
    const currentAgent = agent
    if (currentAgent !== undefined) {
      try {
        if (currentAgent.status !== 'idle') currentAgent.cancel({ kind: 'user' })
        await waitFor(() => currentAgent.status === 'idle', 'o agente-pai ficar idle no close', { deadlineMs: 15_000 })
      } catch (error) {
        failures.push(error)
      }
    }
    // 2) consome a prova do replay (100% das instalações) ANTES de descartar o ctx.
    if (replay !== undefined) {
      try {
        replay.assertConsumed()
      } catch (error) {
        failures.push(error)
      }
      try {
        replay.dispose()
      } catch (error) {
        failures.push(error)
      }
    }
    // 3) descarta o serviço/promoter/store e o contexto.
    try { if (promoter !== undefined) await promoter.dispose() } catch (error) { failures.push(error) }
    try { if (core !== undefined) await core.dispose() } catch (error) { failures.push(error) }
    try { if (store !== undefined) await store.dispose() } catch (error) { failures.push(error) }
    try {
      await (ctx as unknown as { fiber: { dispose(): Promise<void> } }).fiber.dispose()
    } catch (error) {
      failures.push(error)
    }
    if (previousHome === undefined) delete process.env['DSH_HOME']
    else process.env['DSH_HOME'] = previousHome
    try { rmSync(root, { recursive: true, force: true }) } catch (error) { failures.push(error) }
    if (violations.length > 0) {
      failures.push(new Error(`replay-world: ${violations.length} violação(ões) do listener: ${violations.join(' | ')}`))
    }
    if (failures.length === 1) throw failures[0]
    if (failures.length > 1) throw new AggregateError(failures, 'replay-world: close falhou')
  }

  try {
    // ── serviços do loop (testkit do checkout) ─────────────────────────────
    const testkit = dsh.agentLoopTestkit as {
      mountAgentLoopTestDependencies(ctx: Context, options?: unknown): Promise<void>
      mountAgentLoopTestHarness(ctx: Context): Promise<TestHarness>
    }
    await testkit.mountAgentLoopTestDependencies(ctx, {
      systemPrompt: { personaPrefix: 'You are a test assistant.' },
    })

    // ── pilha de delegação (só C7) ou persistência simples ────────────────
    if (options.subagents === true) {
      await mountSubagentStack({ dsh, ctx, workspace, sessionsRoot })
    } else {
      await mount(ctx, dsh.sessionPersistenceJsonl, { root: sessionsRoot, compression: 'none' })
    }

    // ── ferramentas de fixture do PAI ──────────────────────────────────────
    const tools = serviceOf<{ register(tool: unknown): () => void }>(ctx, 'tools')
    const toolTestkit = dsh.toolTestkit as ToolTestkit
    for (const spec of options.tools ?? []) {
      toolRuns[spec.name] = 0
      const fixture = toolTestkit.defineContentToolFixture({
        name: spec.name,
        description: `Fixture tool ${spec.name}.`,
        parameters: { note: { type: 'string', description: 'A note.' } },
        isConcurrencySafe: () => true,
        async execute(): Promise<readonly { readonly type: 'text'; readonly text: string }[]> {
          toolRuns[spec.name] = (toolRuns[spec.name] ?? 0) + 1
          if (spec.gate === true) {
            const current = gates[spec.name] ?? (gates[spec.name] = gate())
            current.enter()
            await current.until
          }
          return [{ type: 'text', text: spec.result ?? `result:${spec.name}` }]
        },
      })
      toolDisposers.push(tools.register(fixture))
    }

    // ── replay do fio principal (override-only) + listener prepend ─────────
    if (options.parent !== 'none') {
      const replayModule = await loadReplayModule()
      const overridePath = join(root, 'override.json')
      const entries = typeof options.parent === 'string'
        ? assertReplayEntries(JSON.parse(readFileSync(fixturePath(options.parent), 'utf8')), `fixture ${options.parent}`)
        : assertReplayEntries(options.parent, 'parent inline')
      writeFileSync(overridePath, `${JSON.stringify(materializeReadyTokens(entries, readyFile), null, 2)}\n`)
      replay = replayModule.installLlmReplay(ctx, {
        // Override-only: o primário é intencionalmente INEXISTENTE (sem JSONL).
        file: join(root, 'primary-absent.jsonl'),
        overrideFile: overridePath,
        providers: [{
          id: route.provider,
          name: route.provider,
          models: [{
            id: route.model,
            name: route.model,
            contextWindow: CONTEXT_WINDOW,
            ...options.catalog ?? {},
          }],
          retryPolicy: {
            mode: 'normal',
            maxRetries: 2,
            backoff: { initialDelayMs: 500, maxDelayMs: 10_000, jitterRatio: 0.1 },
          },
        }],
      })
    }

    // Listener do waterfall: lateral e filho são servidos AQUI (o replay só vê
    // o pai); `prepend: true` garante que a lateral nunca chega ao adaptador.
    type EventSource = {
      on(name: string, listener: (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>, options?: { prepend?: boolean }): () => unknown
    }
    const streamEvents = ctx as unknown as EventSource
    const sideScripts = [...options.side ?? []]
    let sideCursor = 0
    const handler = (request: GenerateOptions, next: () => AsyncIterable<StreamChunk>): AsyncIterable<StreamChunk> => {
      const purpose = (request as { purpose?: unknown }).purpose
      const sessionId = (request as { sessionId?: unknown }).sessionId
      const sessionKey = sessionId === undefined ? undefined : String(sessionId)
      if (purpose === 'btw') {
        sideCalls.push(request)
        const script = sideScripts[sideCursor]
        sideCursor += 1
        if (script === undefined) {
          violations.push(`lateral #${sideCalls.length} chegou ao listener sem script`)
          return sideIterable(errorSide('SERVER', 'no side script'), worldRef, request)
        }
        return sideIterable(script, worldRef, request)
      }
      if (sessionKey !== undefined && sessionKey !== parentId) {
        if (options.childResponder === undefined) {
          violations.push(`pedido de sessão filha "${sessionKey}" sem childResponder`)
          return sideIterable(errorSide('SERVER', 'no child responder'), worldRef, request)
        }
        return options.childResponder(request)
      }
      if (sessionKey === undefined) {
        violations.push('pedido sem purpose e sem sessionId (o replay o ligaria ao cursor errado)')
        return next()
      }
      parentCalls.push(request)
      return next()
    }
    streamEvents.on('llm/stream', handler, { prepend: true })

    // ── AgentLoop real + agente-pai ─────────────────────────────────────────
    const harness = await testkit.mountAgentLoopTestHarness(ctx)
    agent = await harness.create(parentId, { provider: route.provider, model: route.model }, { cwd: workspace })
    const parentAgent = agent

    // ── núcleo real + fio + promoção (caminho de F1-09 estendido) ──────────
    // O relógio da PERSISTÊNCIA é de época (Â«world.now()»): o `at` gravado e o
    // TTL usam o MESMO instante (o `clock` do `FakeClock` é relativo ao boot).
    const epochClock = { now }
    if (config.persistence === 'private-jsonl') {
      persistence = createPrivateJsonlPort({
        homeDir: home,
        getConfig: () => config,
        clock: epochClock,
        scheduler: { every: () => () => {} },
        warn: () => {},
        info: () => {},
      })
    }
    store = createThreadStore({
      getConfig: () => config,
      clock: epochClock,
      ...persistence === undefined ? {} : { persistence },
      warn: () => {},
    })
    await store.ready
    const coreDeps: BtwCoreDeps = {
      getConfig: () => config,
      thread: store,
      scheduler: clock,
      random: () => prng.next(),
      now,
      onRetry: (info) => { retries.push({ attempt: info.attempt, delayMs: info.delayMs, code: info.code }) },
      onExchangeDone: (sessionId, exchange) => { requireStore().commit(sessionId, exchange) },
    }
    let createdCore: BtwCore | undefined
    await mount(ctx, {
      name: 'btw-world-core',
      inject: ['llm', 'agents'],
      apply: async (scope: Context): Promise<void> => {
        createdCore = new BtwCore(scope, undefined, coreDeps)
      },
    })
    if (createdCore === undefined) throw new Error('replay-world: BtwCore não montado')
    core = createdCore
    const mountedCore = core
    if (options.subagents === true) {
      promoter = new BtwPromoter({
        getSubagents: () => getSubagents(ctx) as unknown as SubagentsLike | undefined,
        getAgent: sessionId => getAgent(ctx, sessionId) as unknown as PromoteAgentLike | undefined,
        findExchange: (sessionId, exchangeId) => requireStore().list(sessionId).find(exchange => exchange.id === exchangeId),
        snapshotOf: sessionId => toPromotedSnapshot(mountedCore.inflightSummary(sessionId)),
        getConfig: () => config,
        logger: { info: () => {}, warn: () => {} },
      })
    }
    service = {
      ask: (sessionId, question, askOptions) => mountedCore.ask(sessionId, question, askOptions),
      status: (sessionId?: string) => ({
        enabled: config.enabled,
        compat: mountedCore.compat,
        busy: sessionId === undefined ? false : mountedCore.isBusy(sessionId),
        persistence: requireStore().effectiveMode(),
        promotion: sessionId !== undefined && promoter !== undefined
          ? promoter.availability(sessionId)
          : 'unavailable',
        promotionDelivery: config.promotion.delivery,
        ...mountedCore.providerPolicy === undefined ? {} : { providerPolicy: mountedCore.providerPolicy() },
      }),
      list: sessionId => requireStore().list(sessionId),
      promote: (sessionId, exchangeId) => {
        if (promoter === undefined) {
          return Promise.reject(new BtwError('btw/disabled', 'promotion is not available in this world'))
        }
        return promoter.promote(sessionId, exchangeId)
      },
    }

    // ── observadores passivos (depois de criar o pai) ──────────────────────
    type SessionEventSource = { on(name: string, listener: (...args: never[]) => void): () => unknown }
    const sessionEvents = ctx as unknown as SessionEventSource
    sessionEvents.on('session/event', (...args: never[]) => {
      const session = args[0] as unknown as { readonly id?: unknown; readonly header?: SessionLike['header'] }
      const event = args[1] as unknown as { readonly type?: unknown; readonly data?: unknown; readonly seq?: unknown }
      if (session === undefined || event === undefined) return
      const id = String(session.id)
      const record: ParentEvent = {
        type: String(event.type),
        seq: Number(event.seq),
        data: isRecord(event.data) ? event.data : {},
      }
      const list = allEvents.get(id)
      if (list === undefined) allEvents.set(id, [record])
      else list.push(record)
      if (!sessions.has(id)) {
        sessions.set(id, {
          id: session.id,
          seq: 0,
          header: session.header ?? {},
          deriveMessages: () => [],
        })
      }
      if (id === parentId) events.push(record)
    })
    for (const name of ['agent/inbox/inserted', 'agent/inbox/claimed', 'agent/inbox/discarded'] as const) {
      sessionEvents.on(name, (...args: never[]) => {
        if (agentIdOf(args[0]) !== parentId) return
        if (name === 'agent/inbox/inserted') inbox.inserted += 1
        else if (name === 'agent/inbox/claimed') inbox.claimed += 1
        else inbox.discarded += 1
      })
    }
    for (const name of ['subagent/start', 'subagent/end'] as const) {
      sessionEvents.on(name, (...args: never[]) => {
        const payload = args[0]
        if (!isRecord(payload)) return
        subagentEvents.push(payload)
        if (name === 'subagent/end') {
          const id = payload['id']
          if (typeof id === 'string' || typeof id === 'number') settledChildren.add(String(id))
        }
      })
    }

    const world: World = {
      dsh,
      ctx,
      service: requireService(),
      core: requireCore(),
      store: requireStore(),
      clock,
      agent: parentAgent,
      parentId,
      events,
      sideCalls,
      parentCalls,
      violations,
      toolRuns,
      gates,
      retries,
      home,
      sessionsRoot,
      workspace,
      ...persistence === undefined ? {} : { threadPersistence: persistence },
      readyFile,
      async runParent(prompt: string): Promise<void> {
        const createUserMessage = (dsh.llm as unknown as { createUserMessage(input: unknown): unknown }).createUserMessage
        parentAgent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
        await parentAgent.whenIdle()
      },
      startParent(prompt: string): void {
        const createUserMessage = (dsh.llm as unknown as { createUserMessage(input: unknown): unknown }).createUserMessage
        parentAgent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
      },
      async cancelParent(): Promise<void> {
        parentAgent.cancel({ kind: 'user' })
        await parentAgent.whenIdle()
      },
      async ask(question: string, askOptions: WorldAskOptions = {}): Promise<AskResult> {
        const controller = new AbortController()
        const relay = (): void => { controller.abort() }
        if (askOptions.signal?.aborted === true) controller.abort()
        else askOptions.signal?.addEventListener('abort', relay, { once: true })
        const chunks: BtwChunk[] = []
        let answer = ''
        let usage: BtwUsage | undefined
        let error: AskResult['error']
        let degraded: AskResult['degraded']
        let handledRetries = 0
        const iterator = requireCore().ask(parentId, question, { signal: controller.signal })[Symbol.asyncIterator]()
        const consume = async (chunk: BtwChunk): Promise<void> => {
          chunks.push(chunk)
          if (chunk.kind === 'text-delta') answer += chunk.text
          else if (chunk.kind === 'usage') usage = chunk.usage
          else if (chunk.kind === 'error') error = chunk
          else if (chunk.kind === 'degraded') degraded = chunk.reason
          await askOptions.onChunk?.(chunk, chunks.length - 1)
        }
        try {
          for (;;) {
            const stepPromise = iterator.next()
            const outcome = await clock.nextSleepOr(stepPromise)
            if (outcome.kind === 'error') throw outcome.error
            if (outcome.kind === 'sleep') {
              const retry = retries[handledRetries]
              await clock.advance(retry?.delayMs ?? clock.lastSleepMs ?? 1)
              handledRetries += 1
              const resumed = await stepPromise
              if (resumed.done === true) break
              await consume(resumed.value)
              continue
            }
            if (outcome.value.done === true) break
            await consume(outcome.value.value)
          }
        } finally {
          askOptions.signal?.removeEventListener('abort', relay)
          await iterator.return?.(undefined)
        }
        return { chunks, answer, usage, error, degraded }
      },
      promote(sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt> {
        return requireService().promote(sessionId, exchangeId)
      },
      async fingerprint(): Promise<WorldFingerprint> {
        const session = parentAgent.session
        await (ctx as unknown as { sessions: { flush(session: unknown): Promise<void> } }).sessions.flush(session)
        const sessionIds = (ctx as unknown as { sessions: { list(): readonly { id: unknown }[] } }).sessions.list()
        return {
          seq: Number(session.seq),
          count: events.length,
          sha256: sha256(JSON.stringify(eventSignatures(events))),
          inbox: [Math.max(0, inbox.inserted - inbox.claimed), inbox.discarded] as const,
          sessions: sessionIds.length,
          persistedSha256: treeSha256(sessionsRoot),
        }
      },
      eventsOf(sessionId: string): readonly ParentEvent[] {
        return allEvents.get(sessionId) ?? []
      },
      sessionOf(sessionId: string): ChildObservation['session'] | undefined {
        const captured = sessions.get(sessionId)
        if (captured !== undefined) return captured
        const live = (ctx as unknown as { sessions: { get(id: unknown): unknown } }).sessions.get(sessionId) as
          | { readonly id?: unknown; readonly header?: SessionLike['header'] }
          | undefined
        if (live === undefined || live.header === undefined) return undefined
        return { id: live.id, seq: 0, header: live.header, deriveMessages: () => [] }
      },
      async waitForChildSettled(childId: string): Promise<void> {
        await waitFor(() => settledChildren.has(childId), `o subagente ${childId} assentar (subagent/end)`, {
          deadlineMs: 20_000,
          diagnose: () => `subagent/end vistos: ${subagentEvents.map(event => String(event['id'] ?? '?')).join(',')}`,
        })
      },
      async waitForSubagentEvent(predicate: (payload: Record<string, unknown>) => boolean): Promise<Record<string, unknown>> {
        let found: Record<string, unknown> | undefined
        await waitFor(() => {
          found = subagentEvents.find(predicate)
          return found !== undefined
        }, 'um evento subagent/* esperado', { deadlineMs: 20_000 })
        return found as Record<string, unknown>
      },
      async createThreadService(): Promise<{ core: BtwCore; store: BtwThreadStore }> {
        const epochClock = { now }
        const port = config.persistence === 'private-jsonl'
          ? createPrivateJsonlPort({
            homeDir: home,
            getConfig: () => config,
            clock: epochClock,
            scheduler: { every: () => () => {} },
            warn: () => {},
            info: () => {},
          })
          : undefined
        const freshStore = createThreadStore({
          getConfig: () => config,
          clock: epochClock,
          ...port === undefined ? {} : { persistence: port },
          warn: () => {},
        })
        await freshStore.ready
        let created: BtwCore | undefined
        threadServiceCount += 1
        await mount(ctx, {
          name: `btw-world-thread-${threadServiceCount}`,
          inject: ['llm', 'agents'],
          apply: async (scope: Context): Promise<void> => {
            created = new BtwCore(scope, undefined, {
              getConfig: () => config,
              thread: freshStore,
              scheduler: clock,
              random: () => prng.next(),
              now,
              onExchangeDone: (sessionId, exchange) => { freshStore.commit(sessionId, exchange) },
            })
          },
        })
        if (created === undefined) throw new Error('replay-world: núcleo do novo fio não montado')
        return { core: created, store: freshStore }
      },
      close,
    }
    return world
  } catch (error) {
    await close().catch(() => {})
    throw error
  }
}
