/**
 * Metade Client do pacote do spike F0-07.
 *
 * Monta a contribuição Remote gerada (Plano A) ou o descritor manual (Plano B)
 * com `ctx.remote.$mount(...)` e publica `globalThis.__btwSpike`, a API que o
 * driver de medição (`drive.mjs`) chama de dentro da página.
 *
 * O `ask` usa o handle BRUTO (`for await` + `dispose()`), nunca `$stream()` —
 * a chamada de LLM não é repetível. `$stream()` só é usado em `wrapped(...)`
 * sobre o `spikeWatch` (buffer idempotente) para provar a retomada após queda.
 */

import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import remote from 'dsh-btw-spike-typert/remote'

/** Serviços Cordis exigidos: o Remote (Gateway client) com `$mount`. */
export const inject = ['remote']

interface ChunkRecord {
  t: number
  kind: string
  text?: string
  exchangeId?: string
  code?: string
  retryable?: boolean
}

interface Terminal {
  kind: 'end' | 'cancelled' | 'error'
  code?: string
  message?: string
  name?: string
  via?: string
  details?: unknown
}

interface AskOptions {
  cancelAt?: number
  via?: 'dispose' | 'abort'
  stateKey?: string
  request?: Record<string, unknown>
}

interface UnaryOutcome {
  ms: number
  ok?: boolean
  value?: unknown
  error?: { code?: string; message?: string }
  threw?: Terminal
}

interface WatchOptions {
  maxItems?: number
  timeoutMs?: number
}

interface WatchOutcome {
  items: { kind: 'baseline' | 'live'; seq: number; count: number; generation: number; at: number }[]
  terminal: Terminal
  generations: number
  ms: number
}

interface WrappedOutcome extends WatchOutcome {
  offline?: boolean
}

let requestSeq = 0

/** Escreve o estado observável da última chamada para o driver ler. */
function publish(stateKey: string | undefined, value: Record<string, unknown>): void {
  if (stateKey === undefined) return
  const scope = globalThis as unknown as { __btwStates?: Record<string, unknown> }
  scope.__btwStates ??= {}
  scope.__btwStates[stateKey] = value
}

/** Classifica um erro de transporte/chamada sem `instanceof` (mesmo realm não é garantido). */
function classify(error: unknown): Terminal {
  const failure = remoteErrorOf(error)
  if (failure !== undefined) {
    return {
      kind: 'error',
      code: failure.code,
      message: String(failure.message).slice(0, 300),
      name: 'RemoteError',
      details: failure.details,
    }
  }
  const value = error as { name?: unknown; message?: unknown; code?: unknown } | null
  return {
    kind: 'error',
    code: typeof value?.code === 'string' ? value.code : undefined,
    message: String(value?.message ?? error).slice(0, 300),
    name: typeof value?.name === 'string' ? value.name : undefined,
  }
}

/**
 * API do spike exposta na página. Todo método é async e devolve JSON (o
 * `page.evaluate` do Playwright serializa o resultado).
 */
function createApi(remoteService: any, namespace: any, connection: { reconnect(): void } | undefined) {
  async function ask(sessionId: string, sentinel: string, options: AskOptions = {}) {
    const request = options.request ?? {
      question: sentinel,
      clientRequestId: `spike-${Date.now()}-${++requestSeq}`,
    }
    const via = options.via ?? 'dispose'
    const stateKey = options.stateKey ?? 'last'
    const controller = new AbortController()
    const chunks: ChunkRecord[] = []
    const startedAt = Date.now()
    let cancelAtWall = 0
    let cancelled = false
    let handle: any
    let terminal: Terminal
    try {
      handle = namespace.ask(sessionId, request, controller.signal)
      for await (const chunk of handle) {
        const record: ChunkRecord = {
          t: Date.now(),
          kind: typeof chunk?.kind === 'string' ? chunk.kind : 'unknown',
        }
        if (typeof chunk?.text === 'string') record.text = chunk.text
        if (typeof chunk?.exchangeId === 'string') record.exchangeId = chunk.exchangeId
        if (typeof chunk?.code === 'string') record.code = chunk.code
        if (typeof chunk?.retryable === 'boolean') record.retryable = chunk.retryable
        chunks.push(record)
        publish(stateKey, { chunks: chunks.length, at: record.t })
        if (typeof options.cancelAt === 'number' && chunks.length >= options.cancelAt && !cancelled) {
          cancelled = true
          cancelAtWall = Date.now()
          publish(stateKey, { chunks: chunks.length, at: record.t, cancelAtWall, cancelling: true })
          if (via === 'dispose') handle.dispose()
          else controller.abort(new Error('spike: client abort'))
        }
      }
      terminal = cancelled ? { kind: 'cancelled', via } : { kind: 'end' }
    } catch (error) {
      terminal = classify(error)
    } finally {
      try {
        handle?.dispose()
      } catch {
        /* já terminado */
      }
    }
    const endedAt = Date.now()
    publish(stateKey, { chunks: chunks.length, cancelAtWall, endedAt, terminal: terminal.kind, via })
    return {
      chunks,
      terminal,
      startedAt,
      endedAt,
      firstChunkAt: chunks[0]?.t ?? 0,
      lastChunkAt: chunks[chunks.length - 1]?.t ?? 0,
      cancelAtWall,
      via,
    }
  }

  async function unary(name: string, args: unknown[]): Promise<UnaryOutcome> {
    const startedAt = Date.now()
    try {
      const result = await namespace[name](...args)
      return {
        ms: Date.now() - startedAt,
        ok: result?.ok === true,
        value: result?.value,
        ...(result?.ok === true ? {} : { error: { code: result?.error?.code, message: result?.error?.message } }),
      }
    } catch (error) {
      return { ms: Date.now() - startedAt, threw: classify(error) }
    }
  }

  async function watch(sessionId: string, exchangeId: string, options: WatchOptions = {}): Promise<WatchOutcome> {
    const startedAt = Date.now()
    const controller = new AbortController()
    const maxItems = options.maxItems ?? 40
    const deadline = startedAt + (options.timeoutMs ?? 20000)
    const items: WatchOutcome['items'] = []
    let handle: any
    let terminal: Terminal
    try {
      handle = namespace.spikeWatch(sessionId, exchangeId, controller.signal)
      for await (const item of handle) {
        items.push({
          kind: item?.kind === 'live' ? 'live' : 'baseline',
          seq: typeof item?.seq === 'number' ? item.seq : -1,
          count: typeof item?.count === 'number' ? item.count : 0,
          generation: 0,
          at: Date.now(),
        })
        if (items.length >= maxItems) {
          controller.abort(new Error('spike: watch item budget'))
          break
        }
        if (Date.now() > deadline) throw new Error('spike: watch timeout')
      }
      terminal = { kind: 'end' }
    } catch (error) {
      terminal = classify(error)
    } finally {
      try {
        handle?.dispose()
      } catch {
        /* já terminado */
      }
    }
    return { items, terminal, generations: 1, ms: Date.now() - startedAt }
  }

  /**
   * `spikeWatch` embrulhado em `$stream({ name, open, ended })`: o `ended`
   * devolve `gateway/carrier-lost` para a supervisão reconectar a geração
   * física e a baseline do buffer cobrir a lacuna sem duplicatas.
   */
  async function wrapped(sessionId: string, exchangeId: string, options: WatchOptions = {}): Promise<WrappedOutcome> {
    if (typeof remoteService?.$stream !== 'function') throw new Error('spike: $stream indisponível')
    const startedAt = Date.now()
    const maxItems = options.maxItems ?? 40
    const deadline = startedAt + (options.timeoutMs ?? 20000)
    const items: WrappedOutcome['items'] = []
    let generations = 0
    let terminal: Terminal
    const stream = remoteService.$stream({
      name: 'btw-spike-watch',
      open: (signal: AbortSignal) => namespace.spikeWatch(sessionId, exchangeId, signal),
      ended: () => Object.assign(new Error('spike: watch generation ended'), { code: 'gateway/carrier-lost' }),
    })
    try {
      for await (const item of stream) {
        generations = Math.max(generations, item?.generation ?? 0)
        const value = item?.value ?? {}
        items.push({
          kind: value.kind === 'live' ? 'live' : 'baseline',
          seq: typeof value.seq === 'number' ? value.seq : -1,
          count: typeof value.count === 'number' ? value.count : 0,
          generation: item?.generation ?? 0,
          at: Date.now(),
        })
        // A baseline é aceita só depois de validada: é o que habilita o
        // consumidor a retomar sem duplicatas.
        item?.accept?.()
        if (items.length >= maxItems) break
        if (Date.now() > deadline) throw new Error('spike: wrapped watch timeout')
      }
      terminal = { kind: 'end' }
    } catch (error) {
      terminal = classify(error)
    } finally {
      try {
        await stream.dispose()
      } catch {
        /* já terminado */
      }
    }
    return { items, terminal, generations, ms: Date.now() - startedAt }
  }

  return {
    async ping() {
      return { ok: true, namespace: typeof namespace }
    },
    ask,
    start: (sessionId: string, count: number, delayMs: number) => unary('spikeStart', [sessionId, count, delayMs]),
    cancel: (sessionId: string, exchangeId: string) => unary('spikeCancel', [sessionId, exchangeId]),
    unaryCall: (sessionId: string, delayMs: number) => unary('spikeUnary', [sessionId, delayMs]),
    list: (sessionId: string) => unary('list', [sessionId]),
    status: (sessionId: string) => unary('status', [sessionId]),
    promote: (sessionId: string, exchangeId: string) => unary('promote', [sessionId, exchangeId]),
    clear: (sessionId: string) => unary('clear', [sessionId]),
    probe: async (sessionId: string) => {
      const outcome = await unary('spikeProbe', [sessionId])
      return outcome.ok === true ? outcome.value : { error: outcome.error, threw: outcome.threw }
    },
    watch,
    wrapped,
    async reconnect() {
      if (connection === undefined) return { ok: false }
      connection.reconnect()
      return { ok: true }
    },
    /** Casos inválidos de M8; o 1º chunk/falha é o que interessa. */
    invalid: async (sessionId: string, kind: string) => {
      const requests: Record<string, Record<string, unknown>> = {
        'question-number': { question: 42, clientRequestId: 'm8' },
        'missing-client-request-id': { question: 'echo:1:0' },
        'extra-field': { question: 'echo:1:0', clientRequestId: 'm8', extra: true },
      }
      const request = requests[kind]
      if (request === undefined) return { error: `caso inválido desconhecido: ${kind}` }
      const outcome = await ask(sessionId, '', { request, stateKey: `invalid-${kind}` })
      return { chunks: outcome.chunks, terminal: outcome.terminal }
    },
  }
}

/**
 * Monta a contribuição Remote e publica `globalThis.__btwSpike`.
 * @returns o disposer que desmonta a API e o Remote.
 */
export async function apply(ctx: any): Promise<() => Promise<void>> {
  const remoteService = ctx.remote
  const unmountRemote = await remoteService.$mount(remote)
  const namespace = ctx.get('remote.btw') ?? ctx.remote.btw
  if (namespace === undefined) throw new Error('dsh-btw-spike-typert: namespace "btw" ausente após $mount')
  const connection = ctx.get('connection')
  const api = createApi(remoteService, namespace, connection)
  ;(globalThis as unknown as { __btwSpike?: unknown }).__btwSpike = api
  console.info('[dsh-btw-spike] cliente ativo')
  return async () => {
    delete (globalThis as unknown as { __btwSpike?: unknown }).__btwSpike
    await unmountRemote()
  }
}

