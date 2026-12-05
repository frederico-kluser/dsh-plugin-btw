/**
 * Remote `btw` falso para os testes do cliente (T8): implementa a face
 * estrutural do transporte `(b)` — `start` (ACK), `watch` (handle bruto),
 * `cancel`, `clear`, `list`, `status` e `promote` — e expõe o que os testes
 * precisam inspecionar: cada `ask` com o pedido, o handle e o `signal`.
 */

import type { BtwAskRequest, BtwChunk, BtwExchange, BtwPromoteReceipt, BtwStartResult, BtwStatus } from '../../../src/shared/wire.ts'
import type { BtwRemoteApi, BtwRemoteResult } from '../../../src/client/store.ts'

/** Handle de stream falso: `push`/`end`/`fail`/`dispose` + flag `disposed`. */
export class FakeBtwStream implements AsyncIterable<BtwChunk> {
  /** `true` depois do `dispose()` (o store libera o handle no fim). */
  disposed = false

  private readonly queue: BtwChunk[] = []
  private ended = false
  private failure: unknown
  private waiter: (() => void) | undefined

  /** Enfileira um chunk (sem efeito depois do dispose). */
  push(chunk: BtwChunk): void {
    if (this.disposed) return
    this.queue.push(chunk)
    this.wake()
  }

  /** Termina o stream SEM chunk terminal (end-of-stream). */
  end(): void {
    if (this.disposed) return
    this.ended = true
    this.wake()
  }

  /** Termina o stream lançando um erro (falha de transporte). */
  fail(error: unknown): void {
    if (this.disposed) return
    this.failure = error
    this.wake()
  }

  /** Cancela a leitura (idempotente). */
  dispose(): void {
    this.disposed = true
    this.wake()
  }

  /** Acorda a iteração que espera por chunk. */
  private wake(): void {
    const waiter = this.waiter
    this.waiter = undefined
    waiter?.()
  }

  /** Consome o que foi enfileirado, na ordem, até terminal/dispose. */
  async *[Symbol.asyncIterator](): AsyncGenerator<BtwChunk> {
    while (!this.disposed) {
      const next = this.queue.shift()
      if (next !== undefined) {
        yield next
        continue
      }
      if (this.failure !== undefined) {
        const error = this.failure
        this.failure = undefined
        throw error
      }
      if (this.ended) return
      await new Promise<void>((resolve) => { this.waiter = resolve })
    }
  }
}

/** Registro de um `start` observado pelo fake (o `handle` nasce no ACK). */
export interface FakeBtwAsk {
  readonly sessionId: string
  readonly request: BtwAskRequest
  readonly handle: FakeBtwStream
  /** Resolve/rejeita um `start` pendente (modo `manualStart`). */
  resolveStart: (result: BtwRemoteResult<BtwStartResult>) => void
  rejectStart: (error: unknown) => void
  /** `signal` entregue ao `watch` desta troca. */
  signal: AbortSignal | undefined
  /** `true` depois do `watch` (a store abre o stream no ACK). */
  watched: boolean
}

/** `true` quando o resultado do fake está OK. */
function okStart(index: number, openTurn = false): BtwRemoteResult<BtwStartResult> {
  return {
    ok: true,
    value: {
      exchangeId: `exchange-${index + 1}`,
      route: { provider: 'test', model: 'test-model' },
      openTurn,
    },
  }
}

/** Remote `btw` falso (default feliz: `start` resolve com ACK). */
export class FakeBtwRemote implements BtwRemoteApi {
  /** Cada pergunta lateral aceita pelo `start`. */
  readonly asks: FakeBtwAsk[] = []
  /** Cada `cancel` chamado (troca + sessão). */
  readonly cancelled: { sessionId: string; exchangeId: string }[] = []
  /** Cada `clear` chamado. */
  readonly cleared: string[] = []
  /** Resultados enfileirados para os próximos `start` (antes do default). */
  readonly startResults: BtwRemoteResult<BtwStartResult>[] = []
  /** Erros lançados pelos próximos `start` (antes do default). */
  readonly startThrows: unknown[] = []
  /** Quando `true`, o `start` fica pendente até o teste resolver/rejeitar. */
  manualStart = false
  /** Erro devolvido pelo `clear` (default: sucesso). */
  clearError: { code: string; message: string } | undefined

  /** Abre uma troca (o default resolve no ACK com o índice da pergunta). */
  start(sessionId: string, request: BtwAskRequest): Promise<BtwRemoteResult<BtwStartResult>> {
    const handle = new FakeBtwStream()
    const record: FakeBtwAsk = {
      sessionId,
      request,
      handle,
      resolveStart: () => {},
      rejectStart: () => {},
      signal: undefined,
      watched: false,
    }
    const deferred = new Promise<BtwRemoteResult<BtwStartResult>>((resolve, reject) => {
      record.resolveStart = resolve
      record.rejectStart = reject
    })
    this.asks.push(record)
    if (this.manualStart) return deferred
    const thrown = this.startThrows.shift()
    if (thrown !== undefined) return Promise.reject(thrown)
    const queued = this.startResults.shift()
    if (queued !== undefined) return Promise.resolve(queued)
    return Promise.resolve(okStart(this.asks.length - 1))
  }

  /** Abre o stream da troca aceita (o handle nasceu no `start`). */
  watch(sessionId: string, exchangeId: string, signal?: AbortSignal): FakeBtwStream & { dispose(): void } {
    const record = this.asks.findLast((ask) => this.exchangeIdOf(ask) === exchangeId) ?? this.asks.at(-1)
    if (record === undefined) throw new Error(`watch sem start: ${sessionId}/${exchangeId}`)
    record.signal = signal
    record.watched = true
    return record.handle
  }

  /** Cancela a troca no "Host" (best-effort: nunca lança). */
  cancel(sessionId: string, exchangeId: string): Promise<BtwRemoteResult<boolean>> {
    this.cancelled.push({ sessionId, exchangeId })
    return Promise.resolve({ ok: true, value: true })
  }

  /** Lista vazia (o fio da F3-01 não é exercitado aqui). */
  list(_sessionId: string): Promise<BtwRemoteResult<BtwExchange[]>> {
    return Promise.resolve({ ok: true, value: [] })
  }

  /** `clear` best-effort, configurável para falhar. */
  clear(sessionId: string): Promise<BtwRemoteResult<void>> {
    this.cleared.push(sessionId)
    if (this.clearError !== undefined) return Promise.resolve({ ok: false, error: this.clearError })
    return Promise.resolve({ ok: true, value: undefined })
  }

  /** Status fixo de um perfil saudável. */
  status(_sessionId: string): Promise<BtwRemoteResult<BtwStatus>> {
    return Promise.resolve({
      ok: true,
      value: { enabled: true, compat: 'ok', busy: false, persistence: 'memory', promotion: 'unavailable' },
    })
  }

  /** Promoção stub (F3-04). */
  promote(_sessionId: string, exchangeId: string): Promise<BtwRemoteResult<BtwPromoteReceipt>> {
    return Promise.resolve({ ok: true, value: { childId: `child-${exchangeId}`, name: 'child' } })
  }

  /** `exchangeId` sintético devolvido por este `ask`. */
  private exchangeIdOf(ask: FakeBtwAsk): string {
    const index = this.asks.indexOf(ask)
    return `exchange-${index + 1}`
  }
}

/**
 * Avança os microtasks pendentes o suficiente para o pump/ACK observarem os
 * chunks enfileirados (nunca usa `sleep`/`setTimeout` reais).
 * @param rounds - quantas voltas de microtask aguardar.
 */
export async function flushMicrotasks(rounds = 32): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve()
}
