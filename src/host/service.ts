/**
 * Núcleo do `ask()` do `/btw` (ROADMAP F1-07; requisitos R1–R4, P1, A4;
 * ADR-03/04/05/06/08): um *async generator* de {@link BtwChunk} que lê a
 * sessão-pai de forma SÍNCRONA e consistente, monta o pedido lateral
 * cache-safe (F1-03), resolve a rota com `prepareCall`, consome o *stream* sem
 * executar ferramenta (aborta no 1.º sinal de *tool-call* e degrada), expõe
 * `usage`/taxa de acerto/custo e **nunca escreve** na sessão-pai.
 *
 * Contratos para as tarefas seguintes:
 * - F1-08 envolve `#attempt` num laço de retry/limites/watchdog (o retorno
 *   `AttemptOutcome` carrega `contentEmitted` justamente para isso);
 * - F2-01 compõe o serviço Cordis `ctx.btw` sobre a MESMA instância e o mesmo
 *   gerador (sem transporte);
 * - F3-01 liga `onExchangeDone` ao *store* do fio lateral e relê
 *   `completeExchange`;
 * - F3-04 usa a troca devolvida para a promoção.
 *
 * Regras do arquivo (G6/G7): nenhuma escrita na sessão-pai, nenhuma sessão
 * filha, nenhum serviço do DSH acessado fora do `dsh-compat`; `import type`
 * apenas de `@deepseek-ai/*`; limites e políticas SOMENTE de `this.config`.
 */

import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { FinishReason, GenerateOptions, LlmCallConfig, PreparedLlmCall, StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm'
import type { EpochHeader } from '@deepseek-ai/dsh-session'
import {
  getAgent,
  getLlm,
  getTurnBoundary,
  headersEqual,
  initDshCompat,
  readSessionSnapshot,
  registerBtwExclusion,
} from './dsh-compat.ts'
import type { CompatHandle, DshAgent, SessionSnapshot } from './dsh-compat.ts'
import { balancedPrefix } from './snapshot.ts'
import { attachInflightTracker, InflightTracker } from './inflight.ts'
import { estimateCost, hitRatio, normalizePriceOverride } from './cost.ts'
import type { PriceTable } from './cost.ts'
import { applySideControls, buildSideRequest, BtwBuildError } from './request-builder.ts'
import type { SideRequest, SideRequestConfig } from './request-builder.ts'
import { resolveConfig } from '../shared/config.ts'
import type { BtwConfig, SessionIdPolicy } from '../shared/config.ts'
import type { BtwChunk, BtwErrorCode, BtwExchange, BtwRoute, BtwUsage } from '../shared/wire.ts'
import { errorChunk, oneLine } from '../shared/errors.ts'

/** Motivo de degradação da troca (`wire.ts`): sem ferramentas ou teto de saída. */
type DegradedReason = 'tool-call-attempt' | 'max-tokens'

/** Chunk terminal `error` do fio lateral. */
type ErrorChunk = Extract<BtwChunk, { kind: 'error' }>

/** Opções de uma pergunta lateral (contrato fixo com F2-01/F3-01). */
export interface AskOptions {
  /** Sinal do chamador (Remote/TUI); aborta a tentativa em curso. */
  readonly signal?: AbortSignal
  /** Correlação apenas em log — NÃO entra no pedido (`wire.ts`). */
  readonly clientRequestId?: string
  /** Trocas anteriores do mesmo fio, do mais antigo ao mais novo (só no sufixo). */
  readonly sideHistory?: readonly BtwExchange[]
}

/**
 * Dependências injetáveis (testes e composições). Tudo opcional: os padrões são
 * os módulos de produção (`dsh-compat`, `request-builder`, `inflight`).
 */
export interface BtwCoreDeps {
  /** Relógio em ms (padrão `Date.now`); usado em `at`/custo — nunca dorme. */
  now?: () => number
  /** Gerador de ids de troca (padrão `` `bx_` + 8 bytes hex ``). */
  newId?: () => string
  /** Tracker injetado; se omitido, o serviço cria um e liga os 3 observadores. */
  tracker?: InflightTracker
  /** Compat injetado (testes de degradação); se omitido, `initDshCompat(ctx)`. */
  compat?: Pick<CompatHandle, 'degraded' | 'problemSummary' | 'compatError' | 'reprobe' | 'dispose'>
  /** Construtor do pedido lateral injetável (paridade com F1-03). */
  buildRequest?: typeof buildSideRequest
  /** Seam do *stream* lateral (§7.4.2): padrão `(prepared, options) => prepared.stream(options)`. */
  streamSide?: (prepared: PreparedLlmCall, options: GenerateOptions) => AsyncIterable<StreamChunk>
  /** Chamado UMA vez, imediatamente antes do chunk `done` (F3-01 liga o *store*). */
  onExchangeDone?: (sessionId: string, exchange: BtwExchange) => void
}

/**
 * Falha de uma tentativa antes do mapeamento provisório para o fio. `code` é o
 * código cru (`LlmFailure.code` ou interno); `btwCode`/`retryable` permitem ao
 * serviço fixar a classificação sem esperar a F1-08.
 */
interface AttemptFailure {
  /** Código cru da falha (ex.: `AUTH`, `RATE_LIMIT`, `btw/internal`). */
  readonly code: string
  /** Mensagem acionável (a UI a exibe como está). */
  readonly message: string
  /** Código de fio já decidido (vence o mapeamento provisório). */
  readonly btwCode?: BtwErrorCode
  /** Sobrepõe o `retryable` do mapeamento provisório. */
  readonly retryable?: boolean
}

/**
 * Resultado interno de UMA tentativa — a F1-08 envolve isto num laço de retry.
 * `refused` é uma recusa JÁ pronta para o fio (o pedido nunca foi enviado);
 * `cancelled` significa abort do chamador/ciclo de vida/dispose.
 */
type AttemptOutcome =
  | {
    readonly kind: 'completed'
    readonly answer: string
    readonly reasoning: string
    readonly usage?: TokenUsage
    readonly finish?: FinishReason
    readonly toolAttempt: boolean
    readonly contentEmitted: boolean
    readonly built: SideRequest
  }
  | { readonly kind: 'failed'; readonly failure: AttemptFailure; readonly contentEmitted: boolean }
  | { readonly kind: 'refused'; readonly chunk: ErrorChunk }
  | { readonly kind: 'cancelled' }

/** Entrada interna de `#attempt` (montada pela admissão de `ask`). */
interface AttemptInput {
  readonly agent: DshAgent
  readonly header: EpochHeader
  readonly question: string
  readonly signal: AbortSignal
  readonly controller: AbortController
  readonly sideHistory: readonly BtwExchange[]
}

/** Entrada de `#completeExchange` (ponto ÚNICO em que a troca é montada). */
interface CompleteExchangeInput {
  readonly sessionId: string
  readonly exchangeId: string
  readonly question: string
  readonly answer: string
  readonly reasoning: string
  readonly usage?: TokenUsage
  readonly degraded?: DegradedReason
  readonly built: SideRequest
}

/** Tarefa ativa observável pelo `dispose()` (resolvida no `release`). */
interface ActiveTask {
  /** Resolve quando o *slot* é liberado (abort/fim/abandono+abort). */
  readonly promise: Promise<void>
  /** Idempotente. */
  resolve(): void
}

/** Cria um {@link ActiveTask} já resolvível. */
function activeTask(): ActiveTask {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((settle) => { resolve = settle })
  return { promise, resolve }
}

/** Extrai uma mensagem legível de qualquer `unknown` (nunca lança). */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message === '' ? error.name : error.message
  if (typeof error === 'string') return error
  try {
    return String(error)
  } catch {
    return 'unknown error'
  }
}

/** Reconhece uma falha com `.code` string (`LlmError`/`LlmFailure`) por duck typing. */
function failureOf(error: unknown): AttemptFailure | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const candidate = error as { readonly code?: unknown; readonly message?: unknown }
  if (typeof candidate.code !== 'string' || candidate.code === '') return undefined
  const message = typeof candidate.message === 'string' && candidate.message !== ''
    ? candidate.message
    : candidate.code
  return { code: candidate.code, message }
}

/**
 * Mapeamento PROVISÓRIO código cru → código do fio (a F1-08 troca por
 * `classifyFailure` total). Mensagem sempre por `oneLine` (sem stack/quebra).
 * @param failure - a falha crua da tentativa.
 * @returns código, mensagem de 1 linha e `retryable`.
 */
function mapFailure(failure: AttemptFailure): { code: BtwErrorCode; message: string; retryable: boolean } {
  const message = oneLine(failure.message)
  if (failure.btwCode !== undefined) {
    return { code: failure.btwCode, message, retryable: failure.retryable ?? false }
  }
  const code = failure.code
  const mapped: { code: BtwErrorCode; retryable: boolean } =
    code === 'ABORTED' ? { code: 'btw/aborted', retryable: false }
      : code === 'AUTH' || code === 'QUOTA' ? { code: 'btw/provider', retryable: false }
        : code === 'INVALID_REQUEST' ? { code: 'btw/invalid-request', retryable: false }
          : code === 'CONTEXT_WINDOW_EXCEEDED' ? { code: 'btw/too-long', retryable: false }
            : code === 'RATE_LIMIT' || code === 'SERVER' || code === 'TIMEOUT' || code === 'TRANSPORT'
              ? { code: 'btw/provider', retryable: true }
              : { code: 'btw/internal', retryable: false }
  return { code: mapped.code, message, retryable: failure.retryable ?? mapped.retryable }
}

/**
 * Núcleo do `/btw`: admite, envia e acompanha UMA pergunta lateral por vez em
 * nome de uma sessão-pai. O mesmo gerador serve o serviço Cordis `ctx.btw`
 * (F4-01) e o Remote (F2-01) — o corpo só roda no 1.º `next()`.
 */
export class BtwCore {
  /** Configuração efetiva e congelada (`resolveConfig`). */
  readonly config: BtwConfig

  readonly #ctx: Context
  readonly #now: () => number
  readonly #newId: () => string
  readonly #buildRequest: typeof buildSideRequest
  readonly #streamSide: (prepared: PreparedLlmCall, options: GenerateOptions) => AsyncIterable<StreamChunk>
  readonly #onExchangeDone: ((sessionId: string, exchange: BtwExchange) => void) | undefined
  readonly #compat: NonNullable<BtwCoreDeps['compat']>
  readonly #tracker: InflightTracker
  #trackerDispose: () => void = () => {}
  #exclusionDispose: () => void = () => {}
  #priceOverride: PriceTable | undefined
  #sideConfig: SideRequestConfig
  #exclusionRegistered = false
  #slots = new Map<string, Set<object>>()
  #active = 0
  readonly #tasks = new Set<ActiveTask>()
  readonly #lifecycle = new AbortController()
  #disposePromise: Promise<void> | undefined

  /**
   * Monta o núcleo: resolve a config, o compat degradável, o tracker (com os
   * observadores da F1-04), o override de preços e a política de `sessionId`
   * (ADR-04). Registra a limpeza na fibra do Cordis (`ctx.effect`), se houver.
   * @param ctx - contexto Cordis do plugin.
   * @param config - parcial de `BtwConfig` (validado por `resolveConfig`).
   * @param deps - dependências injetáveis (relógio, ids, tracker, compat, seams).
   */
  constructor(ctx: Context, config?: Parameters<typeof resolveConfig>[0], deps: BtwCoreDeps = {}) {
    this.config = resolveConfig(config)
    this.#ctx = ctx
    this.#now = deps.now ?? (() => Date.now())
    this.#newId = deps.newId ?? (() => `bx_${randomBytes(8).toString('hex')}`)
    this.#buildRequest = deps.buildRequest ?? buildSideRequest
    this.#streamSide = deps.streamSide ?? ((prepared, options) => prepared.stream(options))
    this.#onExchangeDone = deps.onExchangeDone
    this.#compat = deps.compat ?? initDshCompat(ctx)

    const pricingOverride = this.config.cost.pricingOverride
    if (pricingOverride !== undefined) {
      const normalized = normalizePriceOverride(pricingOverride)
      this.#priceOverride = normalized.table
      if (normalized.problems.length > 0) {
        this.#warn(`[dsh-btw] cost.pricingOverride: ${oneLine(normalized.problems.join('; '), 160)}`)
      }
    }

    this.#tracker = deps.tracker ?? new InflightTracker()
    const trackerDispose = deps.tracker === undefined ? attachInflightTracker(ctx, this.#tracker) : undefined
    if (trackerDispose !== undefined) this.#trackerDispose = trackerDispose

    if (this.config.sessionIdPolicy === 'pass-and-exclude') {
      const exclusion = registerBtwExclusion(ctx, 'btw')
      this.#exclusionDispose = exclusion.dispose
      this.#exclusionRegistered = exclusion.registered
      if (!exclusion.registered) {
        this.#warn('[dsh-btw] session-log exclusion is unavailable; side requests fall back to omitting the session id')
      }
    }

    this.#sideConfig = {
      sessionIdPolicy: this.#effectivePolicy(),
      suffixFraming: this.config.suffixFraming,
      limits: { maxQuestionChars: this.config.limits.maxQuestionChars },
    }

    const effect = (ctx as unknown as { readonly effect?: unknown }).effect
    if (typeof effect === 'function') {
      try {
        ;(effect as (body: () => () => void) => unknown).call(ctx, () => () => {
          this.#trackerDispose()
          void this.dispose()
        })
      } catch {
        /* fibra já descartada: nada a registrar (nunca lança no construtor) */
      }
    }
  }

  /** Estado de compatibilidade do DSH: `'degraded'` faz `ask` recusar com `btw/compat`. */
  get compat(): 'ok' | 'degraded' {
    return this.#compat.degraded ? 'degraded' : 'ok'
  }

  /**
   * Quantas perguntas laterais estão ativas (globais ou de uma sessão).
   * @param sessionId - sessão a contar; omitida ⇒ total global.
   */
  activeCount(sessionId?: string): number {
    if (sessionId === undefined) return this.#active
    return this.#slots.get(sessionId)?.size ?? 0
  }

  /**
   * `true` quando a sessão atingiu `limits.maxActivePerSession` (a próxima
   * pergunta receberia `btw/busy`).
   * @param sessionId - sessão do pai.
   */
  isBusy(sessionId: string): boolean {
    return this.activeCount(sessionId) >= this.config.limits.maxActivePerSession
  }

  /**
   * Encerra o núcleo: aborta o sinal de ciclo de vida (todas as tentativas em
   * voo), solta os observadores e aguarda a liberação dos *slots*. Idempotente.
   */
  async dispose(): Promise<void> {
    if (this.#disposePromise === undefined) this.#disposePromise = this.#dispose()
    await this.#disposePromise
  }

  /**
   * Pergunta lateral sobre a sessão-pai. Nunca lança: toda falha vira o ÚNICO
   * chunk terminal `error` (precedido de `accepted` quando a sessão foi
   * admitida). O corpo só roda no 1.º `next()`.
   * @param sessionId - sessão-pai viva (`ctx.agents`).
   * @param question - pergunta já em texto (validada por `limits.maxQuestionChars`).
   * @param options - sinal do chamador, correlação e histórico do fio lateral.
   * @returns o gerador de chunks (`accepted` primero, salvo recusa).
   */
  async *ask(sessionId: string, question: string, options: AskOptions = {}): AsyncGenerator<BtwChunk, void, void> {
    const task = activeTask()
    let ticket: object | undefined
    let released = false
    let detachAbort: (() => void) | undefined
    const release = (): void => {
      if (released) return
      released = true
      detachAbort?.()
      detachAbort = undefined
      if (ticket !== undefined) this.#release(sessionId, ticket)
      this.#tasks.delete(task)
      task.resolve()
    }
    try {
      // A. Admissão SÍNCRONA (sem `await` entre a checagem e a aquisição do slot).
      if (!this.config.enabled) {
        yield errorChunk('btw/disabled', 'the /btw sidecar is disabled by configuration')
        return
      }
      if (this.#compat.degraded) {
        this.#compat.reprobe()
        if (this.#compat.degraded) {
          const compatFailure = this.#compat.compatError()
          yield errorChunk(
            'btw/compat',
            compatFailure?.message ?? `DSH seam missing: ${this.#compat.problemSummary}`,
            false,
          )
          return
        }
      }
      const maxQuestionChars = this.config.limits.maxQuestionChars
      if (typeof question !== 'string' || question.trim() === '') {
        yield errorChunk('btw/invalid-request', 'the side question is empty')
        return
      }
      if (question.length > maxQuestionChars) {
        yield errorChunk(
          'btw/too-long',
          `the side question has ${question.length} characters; the limit is ${maxQuestionChars}`,
        )
        return
      }
      const agent = getAgent(this.#ctx, sessionId)
      if (agent === undefined) {
        yield errorChunk('btw/invalid-request', 'session not found or not active')
        return
      }
      if (!this.config.allowSubagentSessions && agent.session.header.origin === 'subagent') {
        yield errorChunk('btw/subagent-unsupported', 'side questions in subagent sessions are disabled by configuration')
        return
      }
      const initial = readSessionSnapshot(agent.session)
      if (!initial.ok) {
        yield errorChunk(
          'btw/compat',
          initial.error ?? `session state unavailable: ${initial.missing.join(', ')}`,
          false,
        )
        return
      }
      const header = initial.snapshot.header
      if (header === undefined) {
        yield errorChunk(
          'btw/no-header',
          'no request header yet: the parent has not sent a request, so there is no cache to preserve',
        )
        return
      }
      if (this.isBusy(sessionId)) {
        yield errorChunk('btw/busy', 'too many side questions in flight for this session', true)
        return
      }
      ticket = {}
      this.#acquire(sessionId, ticket)
      this.#tasks.add(task)
      const exchangeId = this.#newId()
      const controller = new AbortController()

      // C. Controle: sinal combinado (chamador + ciclo de vida + tentativa) e
      // `release` ligado ao `finally` E ao abort — gerador abandonado não vaza slot.
      const combined = AbortSignal.any([
        ...options.signal === undefined ? [] : [options.signal],
        this.#lifecycle.signal,
        controller.signal,
      ])
      const onAbort = (): void => { release() }
      if (!combined.aborted) combined.addEventListener('abort', onAbort, { once: true })
      detachAbort = () => { combined.removeEventListener('abort', onAbort) }

      // B. Aceite: id + rota + dica de turno aberto, ANTES de qualquer `await`.
      const balanced = balancedPrefix(initial.snapshot.derived)
      const summary = this.#tracker.summarize(
        agent.session,
        balanced.tail,
        getTurnBoundary(this.#ctx, agent.session),
      )
      const route: BtwRoute = {
        provider: header.config.provider,
        model: header.config.model,
        ...header.config.reasoningEffort === undefined
          ? {}
          : { effort: String(header.config.reasoningEffort) },
      }
      yield {
        kind: 'accepted',
        exchangeId,
        openTurn: balanced.droppedTail > 0 || summary.turnOpen || summary.stepOpen,
        route,
      }

      // D. Tentativa isolada: só deltas saem daqui; o resultado é classificado abaixo.
      const iterator = this.#attempt({
        agent,
        header,
        question,
        signal: combined,
        controller,
        sideHistory: options.sideHistory ?? [],
      })[Symbol.asyncIterator]()
      let outcome: AttemptOutcome | undefined
      while (outcome === undefined) {
        const step = await iterator.next()
        if (step.done === true) outcome = step.value
        else yield step.value
      }

      // E. Terminal: erro mapeado, recusa pronta ou troca completa.
      if (outcome.kind === 'cancelled') {
        yield errorChunk('btw/aborted', 'the side question was aborted', false)
        return
      }
      if (outcome.kind === 'refused') {
        yield outcome.chunk
        return
      }
      if (outcome.kind === 'failed') {
        const mapped = mapFailure(outcome.failure)
        yield errorChunk(mapped.code, mapped.message, mapped.retryable)
        return
      }
      const toolAttempt = outcome.toolAttempt || outcome.finish?.kind === 'tool-calls'
      if (!outcome.contentEmitted && !toolAttempt && outcome.finish?.kind !== 'max-tokens') {
        yield errorChunk('btw/provider', 'the provider returned an empty answer', true)
        return
      }
      const degraded: DegradedReason | undefined = toolAttempt
        ? 'tool-call-attempt'
        : outcome.finish?.kind === 'max-tokens' ? 'max-tokens' : undefined
      yield* this.#completeExchange({
        sessionId,
        exchangeId,
        question,
        answer: outcome.answer,
        reasoning: outcome.reasoning,
        ...outcome.usage === undefined ? {} : { usage: outcome.usage },
        ...degraded === undefined ? {} : { degraded },
        built: outcome.built,
      })
    } catch (error) {
      // F. Falha inesperada: um ÚNICO terminal `btw/internal`, nunca stack/prompt.
      this.#warn(`[dsh-btw] internal error: ${oneLine(messageOf(error), 160)}`)
      yield errorChunk('btw/internal', oneLine(messageOf(error)))
    } finally {
      release()
    }
  }

  // ── internos ─────────────────────────────────────────────────────────────

  /** Política de `sessionId` efetiva: sem exclusão registrada, degrada para omitir (ADR-04). */
  #effectivePolicy(): SessionIdPolicy {
    if (this.config.sessionIdPolicy !== 'pass-and-exclude') return this.config.sessionIdPolicy
    return this.#exclusionRegistered ? this.config.sessionIdPolicy : 'omit'
  }

  /** Adquire um *slot* de concorrência por sessão (síncrono). */
  #acquire(sessionId: string, ticket: object): void {
    const bucket = this.#slots.get(sessionId)
    if (bucket === undefined) {
      this.#slots.set(sessionId, new Set([ticket]))
    } else {
      bucket.add(ticket)
    }
    this.#active += 1
  }

  /** Devolve o *slot* (idempotente por identidade do ticket). */
  #release(sessionId: string, ticket: object): void {
    const bucket = this.#slots.get(sessionId)
    if (bucket === undefined || !bucket.delete(ticket)) return
    this.#active -= 1
    if (bucket.size === 0) this.#slots.delete(sessionId)
  }

  /** Uma linha de aviso (logger do Cordis quando existir; nunca lança). */
  #warn(line: string): void {
    try {
      const logger = (this.#ctx as unknown as { readonly logger?: { readonly warn?: (text: string) => void } }).logger
      if (logger !== undefined && typeof logger.warn === 'function') logger.warn(line)
    } catch {
      /* diagnóstico nunca derruba o fluxo */
    }
  }

  /** Libera *slots*, observadores e compat; aguarda as tarefas ativas. */
  async #dispose(): Promise<void> {
    const pending = [...this.#tasks].map(task => task.promise)
    this.#lifecycle.abort()
    this.#trackerDispose()
    this.#exclusionDispose()
    await Promise.allSettled(pending)
    this.#compat.dispose()
  }

  /** Converte `TokenUsage` real em `BtwUsage` (hit-rate + custo quando mostrado). */
  #toUsage(usage: TokenUsage, route: { readonly provider: string; readonly model: string }): BtwUsage {
    const costUsd = this.config.cost.show
      ? estimateCost(
        usage,
        route,
        this.#now(),
        this.#priceOverride === undefined ? undefined : { pricingOverride: this.#priceOverride },
      )
      : null
    return Object.freeze({
      inputTokens: usage.inputTokens,
      cacheReadTokens: usage.cacheReadTokens ?? 0,
      cacheWriteTokens: usage.cacheWriteTokens ?? 0,
      outputTokens: usage.outputTokens,
      cacheHitRatio: hitRatio(usage),
      costUsd,
    })
  }

  /**
   * Monta a troca UMA vez e emite `degraded` → `usage` → `onExchangeDone` →
   * `done` (F3-01 relê este método). `openTurn` é SEMPRE `built.openTurn`.
   */
  async *#completeExchange(input: CompleteExchangeInput): AsyncGenerator<BtwChunk, void, void> {
    const options = input.built.options
    const usage = input.usage === undefined
      ? undefined
      : this.#toUsage(input.usage, { provider: options.provider, model: options.model })
    const exchange: BtwExchange = Object.freeze({
      id: input.exchangeId,
      question: input.question,
      answer: input.answer,
      ...input.reasoning === '' ? {} : { reasoning: input.reasoning },
      at: new Date(this.#now()).toISOString(),
      ...usage === undefined ? {} : { usage },
      ...input.degraded === undefined ? {} : { degraded: input.degraded },
      openTurn: input.built.openTurn,
    })
    if (input.degraded !== undefined) yield { kind: 'degraded', reason: input.degraded }
    if (usage !== undefined) yield { kind: 'usage', usage }
    this.#onExchangeDone?.(input.sessionId, exchange)
    yield { kind: 'done', exchange }
  }

  /**
   * Tenta UMA vez: `prepareCall` (com releitura fresca e uma refeita se o header
   * mudou), pedido cache-safe da F1-03, *stream* sem ferramentas. Só *yielda*
   * deltas; devolve o resultado para `ask` classificar.
   */
  async *#attempt(input: AttemptInput): AsyncGenerator<BtwChunk, AttemptOutcome, void> {
    const llm = getLlm(this.#ctx)
    if (llm === undefined) {
      return {
        kind: 'failed',
        failure: { code: 'btw/compat', message: 'the llm service is unavailable', btwCode: 'btw/compat' },
        contentEmitted: false,
      }
    }

    let header: EpochHeader = input.header
    let prepared: PreparedLlmCall | undefined
    let fresh: SessionSnapshot | undefined
    for (let round = 0; round < 2; round += 1) {
      let candidate: PreparedLlmCall
      try {
        candidate = await llm.prepareCall(
          header.config,
          input.signal,
          controls => applySideControls(controls, {
            maxTokens: this.config.model.maxTokens,
            sideEffort: this.config.model.sideEffort,
          }),
        )
      } catch (error) {
        if (input.signal.aborted) return { kind: 'cancelled' }
        return {
          kind: 'failed',
          failure: failureOf(error) ?? { code: 'btw/internal', message: messageOf(error) },
          contentEmitted: false,
        }
      }
      if (input.signal.aborted) return { kind: 'cancelled' }
      const read = readSessionSnapshot(input.agent.session)
      if (!read.ok) {
        if (input.signal.aborted) return { kind: 'cancelled' }
        return {
          kind: 'failed',
          failure: {
            code: 'btw/internal',
            message: read.error ?? `session state unavailable: ${read.missing.join(', ')}`,
          },
          contentEmitted: false,
        }
      }
      if (headersEqual(header, read.snapshot.header)) {
        prepared = candidate
        fresh = read.snapshot
        break
      }
      if (round >= 1) {
        return {
          kind: 'failed',
          failure: {
            code: 'btw/internal',
            message: 'the request header changed while preparing the side call',
            btwCode: 'btw/internal',
            retryable: true,
          },
          contentEmitted: false,
        }
      }
      const nextHeader = read.snapshot.header
      if (nextHeader === undefined) {
        return {
          kind: 'refused',
          chunk: errorChunk('btw/no-header', 'no request header yet: there is no cache to preserve', false),
        }
      }
      header = nextHeader
    }
    if (prepared === undefined || fresh === undefined) {
      return {
        kind: 'failed',
        failure: { code: 'btw/internal', message: 'could not prepare the side call' },
        contentEmitted: false,
      }
    }

    const balanced = balancedPrefix(fresh.derived)
    const summary = this.#tracker.summarize(
      input.agent.session,
      balanced.tail,
      getTurnBoundary(this.#ctx, input.agent.session),
    )
    let built: SideRequest
    try {
      built = this.#buildRequest({
        session: input.agent.session,
        header: fresh.header,
        derived: fresh.derived,
        toolHistory: fresh.toolHistory,
        route: prepared.config,
        question: input.question,
        sideHistory: input.sideHistory,
        inflight: summary,
        config: this.#sideConfig,
        signal: input.signal,
      })
    } catch (error) {
      if (error instanceof BtwBuildError) {
        return { kind: 'refused', chunk: errorChunk(error.code, oneLine(error.message), false) }
      }
      return {
        kind: 'failed',
        failure: { code: 'btw/internal', message: messageOf(error) },
        contentEmitted: false,
      }
    }

    let stream: AsyncIterable<StreamChunk>
    try {
      stream = this.#streamSide(prepared, built.options)
    } catch (error) {
      return {
        kind: 'failed',
        failure: failureOf(error) ?? { code: 'btw/internal', message: messageOf(error) },
        contentEmitted: false,
      }
    }

    let answer = ''
    let reasoning = ''
    let contentEmitted = false
    let toolAttempt = false
    let usage: TokenUsage | undefined
    let finish: FinishReason | undefined
    let answerBytes = 0
    let tooLong = false
    const maxAnswerBytes = this.config.limits.maxAnswerBytes
    try {
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
          const text = chunk.text
          const bytes = Buffer.byteLength(text, 'utf8')
          if (answerBytes + bytes > maxAnswerBytes) {
            tooLong = true
            input.controller.abort()
            break
          }
          answerBytes += bytes
          contentEmitted = true
          if (chunk.type === 'text-delta') {
            answer += text
            yield { kind: 'text-delta', text }
          } else {
            reasoning += text
            yield { kind: 'reasoning-delta', text }
          }
          continue
        }
        if (chunk.type === 'block-start') {
          if (chunk.blockType === 'tool-call') {
            toolAttempt = true
            input.controller.abort()
            break
          }
          continue
        }
        if (chunk.type === 'tool-call-delta') {
          toolAttempt = true
          input.controller.abort()
          break
        }
        if (chunk.type === 'usage') {
          usage = chunk.usage
          continue
        }
        if (chunk.type === 'finish') {
          finish = chunk.reason
          if (chunk.reason.kind === 'tool-calls') {
            toolAttempt = true
            input.controller.abort()
          }
          continue
        }
        // `block-end` e variantes desconhecidas (merge-extensível): ignorar.
      }
    } catch (error) {
      // O adapter do DSH normaliza falhas em `finish`, mas o seam é injetável:
      // exceção só vira falha se não for o abort que NÓS disparamos.
      if (!toolAttempt && !tooLong && !input.signal.aborted) {
        return {
          kind: 'failed',
          failure: failureOf(error) ?? { code: 'btw/internal', message: messageOf(error) },
          contentEmitted,
        }
      }
    }

    if (tooLong) {
      return {
        kind: 'refused',
        chunk: errorChunk('btw/too-long', 'the side answer exceeded the configured byte limit', false),
      }
    }
    if (input.signal.aborted && !toolAttempt) return { kind: 'cancelled' }
    const finishKind = finish?.kind
    if (finishKind === 'tool-calls') toolAttempt = true
    if (finishKind === 'error' || finishKind === 'aborted') {
      const failure: AttemptFailure = finish !== undefined && (finish.kind === 'error' || finish.kind === 'aborted')
        ? { code: finish.failure.code, message: finish.failure.message }
        : { code: 'btw/internal', message: 'the side stream ended without a terminal reason' }
      return { kind: 'failed', failure, contentEmitted }
    }
    if (!contentEmitted && !toolAttempt && finishKind !== 'max-tokens') {
      return {
        kind: 'refused',
        chunk: errorChunk('btw/provider', 'the provider returned an empty answer', true),
      }
    }
    return {
      kind: 'completed',
      answer,
      reasoning,
      ...usage === undefined ? {} : { usage },
      ...finish === undefined ? {} : { finish },
      toolAttempt,
      contentEmitted,
      built,
    }
  }
}
