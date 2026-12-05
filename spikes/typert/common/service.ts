/**
 * `BtwSidecarService` do spike F0-07: um serviço Remote de ECO com a MESMA
 * forma do Remote real do plugin (1º parâmetro `sessionId: string`, Q14),
 * mais métodos `spike*` de instrumentação/medição.
 *
 * Regras de assinatura que o Typert exige (cookbook §1):
 * - parâmetros = identificadores simples, sem destructuring/default/rest;
 * - `signal: AbortSignal` por ÚLTIMO quando há cancelamento;
 * - retornos = tipos JSON-only NOMEADOS e exportados por um subpath público.
 */

import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  BtwAskRequest,
  BtwChunk,
  BtwErrorDetails,
  BtwExchange,
  BtwPromoteReceipt,
  BtwStatus,
  BtwUsage,
  ProbeCall,
  ProbeLog,
  ProbeSample,
  SpikeStartResult,
  SpikeTick,
  SpikeUnaryResult,
  SpikeWatchItem,
} from './types.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** O serviço está ocupado com outra troca (ou recusa antes de abrir o stream). */
    'btw/busy': BtwErrorDetails
    /** Sessão desconhecida ou pedido inválido. */
    'btw/invalid-request': BtwErrorDetails
  }
}

/** Endpoints do serviço — o probe confere todos no descritor strict. */
const ENDPOINTS = [
  'btw/ask',
  'btw/list',
  'btw/clear',
  'btw/status',
  'btw/promote',
  'btw/spikeProbe',
  'btw/spikeStart',
  'btw/spikeWatch',
  'btw/spikeCancel',
  'btw/spikeUnary',
] as const

/** Anel de trocas por sessão (o serviço real guarda ≤ 20). */
const RING = 20
/** Padrão do eco `echo:<n>:<delayMs>`. */
const DEFAULT_COUNT = 5
const DEFAULT_DELAY_MS = 20
/** Teto de chamadas guardadas no probe. */
const CALL_LIMIT = 400

const NEVER_ABORTED = new AbortController().signal

interface BufferState {
  readonly exchangeId: string
  readonly sessionId: string
  readonly ticks: SpikeTick[]
  cancelled: boolean
  released: boolean
  finished: boolean
  readonly waiters: (() => void)[]
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, ms)
  })
}

/** `setTimeout` cancelável: rejeita com o motivo do abort assim que ele chega. */
function delayAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
      return
    }
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Espera o abort; resolve imediatamente se ele já aconteceu. */
function waitForAbort(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise(resolve => {
    signal.addEventListener('abort', () => {
      resolve()
    }, { once: true })
  })
}

function numberOr(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

/**
 * Visões mínimas dos serviços do DSH usadas pelo spike. O pacote NÃO importa
 * os tipos de `@deepseek-ai/dsh-agent`/`dsh-typert-registry` (o scaffold da
 * F0-04 ainda não os ligou e o spike não pode editar `setup-dev-env.mjs`):
 * o cast local mantém o programa do gerador pequeno e explícito.
 */
interface AgentView {
  readonly id: string
}

interface DshServiceViews {
  readonly agents?: { get(id: string): AgentView | undefined }
  readonly typert?: { readonly local: { get(endpoint: string): unknown } }
}

/**
 * Serviço Remote de eco do spike. `static inject` é a lista de serviços Cordis
 * exigidos; `typert` entra só para o probe (`ctx.typert.local`).
 */
export class BtwSidecarService extends TypertRemoteService {
  static inject = ['agents', 'typert']

  private readonly exchanges = new Map<string, BtwExchange[]>()
  private readonly buffers = new Map<string, BufferState>()
  private readonly calls: ProbeCall[] = []
  /**
   * Contexto do PLUGIN capturado na construção. O Gateway executa o método num
   * "service view" com o `ctx` rebindado ao contexto da CHAMADA (que injeta só
   * `typert`/`remoteAccess`) — `this.ctx.agents` dentro do método daria
   * "cannot get property without inject". Guardar o ctx do plugin resolve.
   */
  private readonly services: DshServiceViews
  private nextCall = 1
  private nextExchange = 1

  constructor(ctx: Context) {
    super(ctx, 'btw', { namespace: 'btw' })
    this.services = ctx as unknown as DshServiceViews
  }

  /** Pergunta lateral de eco (modo `stream`, cancelamento pelo `signal` final). */
  @Remote({ mode: 'stream' })
  async *ask(sessionId: string, request: BtwAskRequest, signal: AbortSignal): AsyncIterable<BtwChunk> {
    const call = this.begin('ask', signal)
    const instruction = this.parseInstruction(request)
    try {
      this.requireAgent(sessionId)
      if (instruction.mode === 'fail-before') {
        throw new RemoteError('btw/busy', 'spike: busy before the first chunk', { retryable: true, reason: 'fail-before' })
      }
      const exchangeId = `ex-${this.nextExchange++}`
      yield { kind: 'accepted', exchangeId, openTurn: false, route: { provider: 'spike', model: 'echo' } }
      if (instruction.mode === 'chunk-error') {
        call.chunks += 1
        yield { kind: 'error', code: 'btw/busy', message: 'spike: terminal error chunk', retryable: false }
        call.normalEnd = true
        return
      }
      if (instruction.mode === 'hang') {
        await waitForAbort(signal)
        return
      }
      if (instruction.mode === 'deaf') {
        // Ignora o signal DE PROPÓSITO: prova que o `finally` espera o gerador.
        // `deaf:<ms>` — o ms vem no 1º argumento (não no delay padrão do eco).
        await delay(instruction.count)
        call.normalEnd = true
        return
      }
      for (let index = 0; index < instruction.count; index += 1) {
        if (instruction.mode === 'fail-mid' && index === 3) {
          throw new RemoteError('btw/busy', 'spike: busy mid-stream', { retryable: true, reason: 'fail-mid' })
        }
        if (instruction.mode === 'plain-error' && index === 1) {
          throw new Error('boom')
        }
        await delayAbortable(instruction.delayMs, signal)
        if (signal.aborted) return
        call.chunks += 1
        if (index % 2 === 0) yield { kind: 'reasoning-delta', text: `r${index}` }
        else yield { kind: 'text-delta', text: `t${index}` }
      }
      const usage: BtwUsage = {
        inputTokens: 40,
        cacheReadTokens: 900,
        cacheWriteTokens: 0,
        outputTokens: 60,
        cacheHitRatio: 900 / 40,
        costUsd: null,
      }
      const exchange: BtwExchange = {
        id: exchangeId,
        question: instruction.question,
        answer: `spike answer for ${instruction.question}`,
        at: new Date().toISOString(),
        usage,
        openTurn: false,
      }
      this.remember(sessionId, exchange)
      call.chunks += 1
      yield { kind: 'usage', usage }
      call.chunks += 1
      yield { kind: 'done', exchange }
      call.normalEnd = true
    } finally {
      call.finallyRanAt = Date.now()
      this.scheduleAfterDone(call, signal)
    }
  }

  /** Trocas guardadas em memória para a sessão (anel ≤ 20). */
  @Remote
  async list(sessionId: string): Promise<BtwExchange[]> {
    this.requireAgent(sessionId)
    return [...(this.exchanges.get(sessionId) ?? [])]
  }

  /** Descarta o estado em memória da sessão. */
  @Remote
  async clear(sessionId: string): Promise<void> {
    this.requireAgent(sessionId)
    this.exchanges.delete(sessionId)
  }

  /** Estado do serviço (JSON-only, mesmas chaves da F2-01). */
  @Remote
  async status(sessionId: string): Promise<BtwStatus> {
    this.requireAgent(sessionId)
    return { enabled: true, compat: 'ok', busy: false, persistence: 'memory', promotion: 'available' }
  }

  /** Recibo da promoção `f` (no spike, só um eco do exchangeId). */
  @Remote
  async promote(sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt> {
    this.requireAgent(sessionId)
    const known = (this.exchanges.get(sessionId) ?? []).some(exchange => exchange.id === exchangeId)
    if (!known) {
      throw new RemoteError('btw/invalid-request', `spike: unknown exchange ${exchangeId}`, { retryable: false, reason: 'unknown-exchange' })
    }
    return { childId: `child-${exchangeId}`, name: 'spike-promoted' }
  }

  /** Probe do spike: chamadas instrumentadas, descritor strict e buffers vivos. */
  @Remote
  async spikeProbe(sessionId: string): Promise<ProbeLog> {
    const call = this.begin('spikeProbe', NEVER_ABORTED)
    try {
      this.requireAgent(sessionId)
      return this.snapshot(call.id)
    } finally {
      call.finallyRanAt = Date.now()
      call.normalEnd = true
    }
  }

  /** Padrão (b): inicia o trabalho em segundo plano num buffer independente. */
  @Remote
  async spikeStart(sessionId: string, count: number, delayMs: number): Promise<SpikeStartResult> {
    const call = this.begin('spikeStart', NEVER_ABORTED)
    try {
      this.requireAgent(sessionId)
      const exchangeId = `buf-${this.nextExchange++}`
      const state: BufferState = {
        exchangeId,
        sessionId,
        ticks: [],
        cancelled: false,
        released: false,
        finished: false,
        waiters: [],
      }
      this.buffers.set(exchangeId, state)
      void this.fillBuffer(state, numberOr(String(count), 5), numberOr(String(delayMs), 50))
      return { exchangeId }
    } finally {
      call.finallyRanAt = Date.now()
      call.normalEnd = true
    }
  }

  /** Padrão (b): baseline do buffer + ticks ao vivo; retomável por geração. */
  @Remote({ mode: 'stream' })
  async *spikeWatch(sessionId: string, exchangeId: string, signal: AbortSignal): AsyncIterable<SpikeWatchItem> {
    const call = this.begin('spikeWatch', signal)
    try {
      this.requireAgent(sessionId)
      const state = this.buffers.get(exchangeId)
      if (state === undefined || state.released) {
        throw new RemoteError('btw/invalid-request', `spike: unknown exchange ${exchangeId}`, { retryable: false, reason: 'unknown-exchange' })
      }
      // A baseline cobre TODO o prefixo bufferizado; os itens ao vivo começam
      // depois dela (reconectar não re-entrega o prefixo = sem duplicatas).
      const baselineCount = state.ticks.length
      let cursor = baselineCount
      yield { kind: 'baseline', seq: baselineCount - 1, count: baselineCount, at: Date.now() }
      while (!state.cancelled && !state.released) {
        while (cursor < state.ticks.length) {
          const tick = state.ticks[cursor]
          if (tick === undefined) break
          cursor += 1
          call.chunks += 1
          yield { kind: 'live', seq: tick.seq, count: 1, at: Date.now() }
        }
        if (state.finished) {
          call.normalEnd = true
          return
        }
        await this.waitForBuffer(state, signal)
        if (signal.aborted) return
      }
    } finally {
      call.finallyRanAt = Date.now()
      this.scheduleAfterDone(call, signal)
    }
  }

  /** Cancela e LIBERA o buffer do exchange (o probe deve mostrar liveExchanges=0). */
  @Remote
  async spikeCancel(sessionId: string, exchangeId: string): Promise<boolean> {
    const call = this.begin('spikeCancel', NEVER_ABORTED)
    try {
      this.requireAgent(sessionId)
      const state = this.buffers.get(exchangeId)
      if (state === undefined) return false
      state.cancelled = true
      state.released = true
      this.buffers.delete(exchangeId)
      this.notifyBuffer(state)
      return true
    } finally {
      call.finallyRanAt = Date.now()
      call.normalEnd = true
    }
  }

  /** Q13 unário: o Gateway aborta o `signal` quando a chamada termina normalmente? */
  @Remote
  async spikeUnary(sessionId: string, delayMs: number, signal: AbortSignal): Promise<SpikeUnaryResult> {
    const call = this.begin('spikeUnary', signal)
    try {
      this.requireAgent(sessionId)
      await delayAbortable(numberOr(String(delayMs), 0), signal)
      call.normalEnd = true
      return { ok: true }
    } finally {
      call.finallyRanAt = Date.now()
      this.scheduleAfterDone(call, signal)
    }
  }

  // --- internos ------------------------------------------------------------

  private serviceViews(): DshServiceViews {
    return this.services
  }

  private agentOf(sessionId: string): AgentView | undefined {
    return this.serviceViews().agents?.get(sessionId)
  }

  private requireAgent(sessionId: string): void {
    if (typeof sessionId !== 'string' || sessionId === '' || this.agentOf(sessionId) === undefined) {
      throw new RemoteError('btw/invalid-request', `spike: unknown session ${String(sessionId)}`, {
        retryable: false,
        reason: 'unknown-session',
      })
    }
  }

  private parseInstruction(request: BtwAskRequest): {
    readonly mode: string
    readonly count: number
    readonly delayMs: number
    readonly question: string
  } {
    const question = request !== null && typeof request === 'object' && typeof request.question === 'string'
      ? request.question
      : ''
    const parts = question.split(':')
    const mode = parts[0] === undefined || parts[0] === '' ? 'echo' : parts[0]
    return {
      mode,
      count: numberOr(parts[1], DEFAULT_COUNT),
      delayMs: numberOr(parts[2], DEFAULT_DELAY_MS),
      question,
    }
  }

  private remember(sessionId: string, exchange: BtwExchange): void {
    const ring = this.exchanges.get(sessionId) ?? []
    ring.push(exchange)
    while (ring.length > RING) ring.shift()
    this.exchanges.set(sessionId, ring)
  }

  private begin(method: string, signal: AbortSignal): ProbeCall {
    const call: ProbeCall = {
      id: `call-${this.nextCall++}`,
      method,
      openedAt: Date.now(),
      finallyRanAt: 0,
      signalAbortedAt: 0,
      chunks: 0,
      normalEnd: false,
      afterDone: null,
    }
    if (signal.aborted) call.signalAbortedAt = Date.now()
    else signal.addEventListener('abort', () => { call.signalAbortedAt = Date.now() }, { once: true })
    this.calls.push(call)
    if (this.calls.length > CALL_LIMIT) this.calls.splice(0, this.calls.length - CALL_LIMIT)
    return call
  }

  private scheduleAfterDone(call: ProbeCall, signal: AbortSignal): void {
    if (!call.normalEnd) return
    const sample = { t0: false, t100: false, t1000: false }
    setTimeout(() => { sample.t0 = signal.aborted }, 0)
    setTimeout(() => { sample.t100 = signal.aborted }, 100)
    setTimeout(() => {
      sample.t1000 = signal.aborted
      const done: ProbeSample = { t0: sample.t0, t100: sample.t100, t1000: sample.t1000 }
      call.afterDone = done
    }, 1000)
  }

  private snapshot(excludeId: string): ProbeLog {
    return {
      calls: this.calls
        .filter(call => call.id !== excludeId)
        .map(call => ({
          id: call.id,
          method: call.method,
          openedAt: call.openedAt,
          finallyRanAt: call.finallyRanAt,
          signalAbortedAt: call.signalAbortedAt,
          chunks: call.chunks,
          normalEnd: call.normalEnd,
          afterDone: call.afterDone === null ? null : { ...call.afterDone },
        })),
      strictRegistered: ENDPOINTS.map(endpoint => ({
        endpoint,
        strict: this.serviceViews().typert?.local.get(endpoint) !== undefined,
      })),
      liveExchanges: [...this.buffers.values()]
        .filter(state => !state.cancelled && !state.released)
        .map(state => state.exchangeId),
      ts: Date.now(),
    }
  }

  private async fillBuffer(state: BufferState, count: number, delayMs: number): Promise<void> {
    const total = Number.isFinite(count) && count >= 0 ? Math.floor(count) : DEFAULT_COUNT
    const wait = Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : 50
    for (let index = 0; index < total; index += 1) {
      if (state.cancelled) break
      if (wait > 0) await delay(wait)
      if (state.cancelled) break
      state.ticks.push({ seq: state.ticks.length, text: `tick-${state.ticks.length}`, at: Date.now() })
      this.notifyBuffer(state)
    }
    state.finished = true
    this.notifyBuffer(state)
  }

  private notifyBuffer(state: BufferState): void {
    const waiters = state.waiters.splice(0, state.waiters.length)
    for (const wake of waiters) wake()
  }

  private waitForBuffer(state: BufferState, signal: AbortSignal): Promise<void> {
    return new Promise(resolve => {
      if (signal.aborted || state.cancelled || state.released) {
        resolve()
        return
      }
      const wake = (): void => {
        signal.removeEventListener('abort', wake)
        resolve()
      }
      state.waiters.push(wake)
      signal.addEventListener('abort', wake, { once: true })
    })
  }
}

export default BtwSidecarService
