/**
 * F2-01 — handlers do Remote `btw` (transporte `(b)`), direto no FONTE e com
 * núcleo FALSO: nenhum DSH, nenhum LLM, nenhum servidor. Cobre `start`
 * (ACK/recusas de fio), `watch` (baseline/ao vivo, terminal sintetizado,
 * isolamento por sessão), `cancel` (aborto < 1 s), `dispose`, JSON puro,
 * `status`/`list`/`clear`/`promote` e concorrência.
 */

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { transpileSrc } from '../helpers/transpile-src.ts'
import { errorChunk } from '../../src/shared/errors.ts'
import type { BtwAskRequest, BtwChunk, BtwExchange } from '../../src/shared/wire.ts'
import type { BtwCorePort, BtwPromotePort, BtwRemoteApi, BtwRemoteDeps, BtwThreadPort } from '../../src/host/remote.ts'

interface RemoteModule {
  createBtwRemoteApi(deps: BtwRemoteDeps): BtwRemoteApi
}

const src = transpileSrc()
const remoteModule = await src.load<RemoteModule>('src/host/remote.ts')
after(() => { src.dispose() })

/** Cada caso tem teto de 5 s: um bug nunca trava o runner. */
const it = (name: string, fn: () => Promise<void>): void => {
  test(name, { timeout: 5000 }, fn)
}

/** Erro de fio que o `fail` injetado lança (espelha o `RemoteError` do DSH). */
class FakeRemoteError extends Error {
  readonly code: string
  readonly details: { readonly retryable?: boolean; readonly reason?: string }

  constructor(code: string, message: string, details: { readonly retryable?: boolean; readonly reason?: string }) {
    super(message)
    this.name = 'RemoteError'
    this.code = code
    this.details = details
  }
}

/** Uma chamada ao núcleo falso. */
interface CoreCall {
  readonly sessionId: string
  readonly question: string
  readonly clientRequestId: string
  readonly signal: AbortSignal
  abortedAt: number
}

/** `Promise` que nunca resolve (suspensão do núcleo falso). */
const NEVER: Promise<void> = new Promise<void>(() => {})

/** Resolve quando o sinal abortar (ou já está abortado). */
function abortPromise(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => { resolve() }, { once: true })
  })
}

/** Chunk `accepted` de fábrica (ACK). */
function accepted(exchangeId = 'ex-1', openTurn = false): BtwChunk {
  return { kind: 'accepted', exchangeId, openTurn, route: { provider: 'fake', model: 'fake-model' } }
}

/** Amostra de troca completa (JSON puro). */
function doneChunk(exchangeId = 'ex-1'): BtwChunk {
  return {
    kind: 'done',
    exchange: {
      id: exchangeId,
      question: 'q',
      answer: 'a',
      at: '2026-12-04T00:00:00.000Z',
      openTurn: false,
      usage: {
        inputTokens: 1,
        cacheReadTokens: 2,
        cacheWriteTokens: 0,
        outputTokens: 3,
        cacheHitRatio: 2,
        costUsd: null,
      },
    },
  }
}

/** Núcleo falso scriptável (nunca toca o DSH). */
class FakeCore implements BtwCorePort {
  readonly calls: CoreCall[] = []
  enabled = true
  compat: 'ok' | 'degraded' = 'ok'
  persistence: 'memory' | 'none' | 'private-jsonl' = 'memory'
  readonly busy = new Set<string>()
  /** Recusa antes do `accepted`, por `${sessionId}:${question}`. */
  readonly refusals = new Map<string, BtwChunk>()
  /** Chunks entregues na ordem (deve incluir o `accepted` e o terminal). */
  script: BtwChunk[] = []
  /** Suspende ANTES de entregar o chunk do índice (simula o 1º token). */
  gateAfter = Number.POSITIVE_INFINITY
  /** Suspensão; `undefined` = nunca abre (só o abort a libera). */
  gate: (() => Promise<void>) | undefined
  /** Lança no índice do script (teste de falha inesperada). */
  throwAfter = Number.POSITIVE_INFINITY
  throwError: unknown = new Error('boom sk-SECRET')
  /** Termina sem chunk terminal. */
  endWithoutTerminal = false
  /** Suspende DEPOIS do script todo (a troca fica em voo). */
  hangAfterScript = false
  /** Terminal emitido ao ver o abort (o `BtwCore` real emite `btw/aborted`). */
  abortTerminal: BtwChunk = errorChunk('btw/aborted', 'A troca lateral foi cancelada.', false)

  get config(): { readonly enabled: boolean; readonly persistence: 'memory' | 'none' | 'private-jsonl' } {
    return { enabled: this.enabled, persistence: this.persistence }
  }

  isBusy(sessionId: string): boolean {
    return this.busy.has(sessionId)
  }

  ask(
    sessionId: string,
    question: string,
    options: { readonly signal?: AbortSignal; readonly clientRequestId?: string } = {},
  ): AsyncIterable<BtwChunk> {
    const signal = options.signal ?? new AbortController().signal
    const call: CoreCall = {
      sessionId,
      question,
      clientRequestId: options.clientRequestId ?? '',
      signal,
      abortedAt: 0,
    }
    if (signal.aborted) call.abortedAt = performance.now()
    else signal.addEventListener('abort', () => { call.abortedAt = performance.now() }, { once: true })
    this.calls.push(call)
    const core = this
    return (async function* (): AsyncGenerator<BtwChunk, void, void> {
      const refusal = core.refusals.get(`${sessionId}:${question}`)
      if (refusal !== undefined) {
        yield refusal
        return
      }
      for (let index = 0; index < core.script.length; index += 1) {
        if (index === core.throwAfter) throw core.throwError
        if (index === core.gateAfter) {
          await Promise.race([core.gate?.() ?? NEVER, abortPromise(signal)])
          if (signal.aborted) {
            yield core.abortTerminal
            return
          }
        }
        const chunk = core.script[index]
        if (chunk === undefined) break
        yield chunk
      }
      if (core.endWithoutTerminal) return
      if (core.hangAfterScript || core.script.length === 0) {
        await Promise.race([core.gate?.() ?? NEVER, abortPromise(signal)])
        if (signal.aborted) yield core.abortTerminal
      }
    })()
  }
}

/** Fio lateral falso (F3-01). */
class FakeThread implements BtwThreadPort {
  readonly ring = new Map<string, BtwExchange[]>()
  clearCalls: string[] = []

  list(sessionId: string): readonly BtwExchange[] {
    return this.ring.get(sessionId) ?? []
  }

  clear(sessionId: string): void {
    this.clearCalls.push(sessionId)
    this.ring.delete(sessionId)
  }
}

/** Monta a API com o núcleo falso e (opcionalmente) as portas. */
function harness(options: {
  readonly core?: FakeCore
  readonly thread?: BtwThreadPort | null
  readonly promote?: BtwPromotePort
  readonly maxFinishedPerSession?: number
} = {}): { readonly api: BtwRemoteApi; readonly core: FakeCore; readonly thread: FakeThread; readonly logs: string[] } {
  const core = options.core ?? new FakeCore()
  const threadPort = options.thread === null ? undefined : options.thread ?? new FakeThread()
  const logs: string[] = []
  const deps: BtwRemoteDeps = {
    core,
    ...(threadPort === undefined ? {} : { thread: threadPort }),
    ...(options.promote === undefined ? {} : { promote: options.promote }),
    ...(options.maxFinishedPerSession === undefined ? {} : { maxFinishedPerSession: options.maxFinishedPerSession }),
    fail: (code, message, details) => {
      throw new FakeRemoteError(code, message, details)
    },
    log: (line) => { logs.push(line) },
  }
  return {
    api: remoteModule.createBtwRemoteApi(deps),
    core,
    thread: threadPort instanceof FakeThread ? threadPort : new FakeThread(),
    logs,
  }
}

/** Coleta todos os chunks de um `watch` (com timeout de segurança). */
async function collect(iterable: AsyncIterable<BtwChunk>, timeoutMs = 2000): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  const deadline = performance.now() + timeoutMs
  for await (const chunk of iterable) {
    chunks.push(chunk)
    if (performance.now() > deadline) throw new Error('watch não terminou no prazo')
  }
  return chunks
}

/** Executa e devolve a rejeição (falha se resolver). */
async function rejection(promise: Promise<unknown>): Promise<FakeRemoteError> {
  let failed = false
  let captured: unknown
  try {
    await promise
  } catch (error) {
    failed = true
    captured = error
  }
  assert.ok(failed, 'esperava uma rejeição')
  assert.ok(captured instanceof FakeRemoteError, `esperava FakeRemoteError, veio ${String(captured)}`)
  return captured
}

it('(1) start devolve o ACK e watch repassa os chunks idênticos e na ordem', async () => {
  const { api, core } = harness()
  core.script = [
    accepted('ex-order'),
    { kind: 'reasoning-delta', text: 'r' },
    { kind: 'text-delta', text: 'a' },
    { kind: 'text-delta', text: 'b' },
    doneChunk('ex-order'),
  ]
  const ack = await api.start('S1', { question: 'q', clientRequestId: 'req-1' })
  assert.deepEqual(ack, { exchangeId: 'ex-order', route: { provider: 'fake', model: 'fake-model' }, openTurn: false })
  const chunks = await collect(api.watch('S1', ack.exchangeId, new AbortController().signal))
  assert.deepEqual(chunks, core.script)
  assert.equal(chunks[0]?.kind, 'accepted')
  assert.equal(chunks.at(-1)?.kind, 'done')
})

it('(2) o ACK sai com o núcleo suspenso (aceitação antes do 1º token)', async () => {
  const { api, core } = harness()
  let openGate: () => void = () => {}
  const gatePromise = new Promise<void>((resolve) => { openGate = resolve })
  core.script = [accepted('ex-slow'), { kind: 'text-delta', text: 'a' }, doneChunk('ex-slow')]
  core.gateAfter = 1
  core.gate = () => gatePromise
  const ack = await api.start('S1', { question: 'q', clientRequestId: 'req-2' })
  assert.equal(ack.exchangeId, 'ex-slow')
  // O núcleo continua suspenso: nenhum chunk depois do accepted foi produzido ainda.
  assert.equal(core.script.length, 3)
  openGate()
  const chunks = await collect(api.watch('S1', ack.exchangeId, new AbortController().signal))
  assert.deepEqual(chunks, core.script)
})

it('(3) entrada inválida em start ⇒ btw/invalid-request e núcleo 0× (sem eco)', async () => {
  const { api, core } = harness()
  const bad: Array<readonly [unknown, unknown]> = [
    ['', { question: 'q', clientRequestId: 'r' }],
    [42, { question: 'q', clientRequestId: 'r' }],
    ['S1', null],
    ['S1', { question: '', clientRequestId: 'r' }],
    ['S1', { question: '   ', clientRequestId: 'r' }],
    ['S1', { question: 7, clientRequestId: 'r' }],
    ['S1', { question: 'q', clientRequestId: '' }],
    ['S1', { question: 'q', clientRequestId: 'a'.repeat(129) }],
    ['S1', { question: 'q', clientRequestId: 'a b' }],
  ]
  for (const [sessionId, request] of bad) {
    const error = await rejection(api.start(sessionId as string, request as BtwAskRequest))
    assert.equal(error.code, 'btw/invalid-request')
    assert.equal(error.details.retryable, false)
    assert.ok(!String(error.message).includes('a b'))
    assert.ok(!String(error.message).includes('42'))
  }
  assert.equal(core.calls.length, 0)
})

it('(4) troca de OUTRA sessão não vaza: watch/cancel ⇒ btw/invalid-request/false', async () => {
  const { api, core } = harness()
  core.script = [accepted('ex-s1'), { kind: 'text-delta', text: 'segredo' }, doneChunk('ex-s1')]
  const ack = await api.start('S1', { question: 'q', clientRequestId: 'req-4' })
  const foreign = await collect(api.watch('S2', ack.exchangeId, new AbortController().signal))
  assert.deepEqual(foreign, [{ kind: 'error', code: 'btw/invalid-request', message: 'Troca desconhecida nesta sessão.', retryable: false }])
  assert.equal(String(JSON.stringify(foreign)).includes('segredo'), false)
  assert.equal(await api.cancel('S2', ack.exchangeId), false)
  const own = await collect(api.watch('S1', ack.exchangeId, new AbortController().signal))
  assert.deepEqual(own, core.script)
})

it('(5) falha inesperada após accepted ⇒ btw/internal sem boom/sk-SECRET/stack', async () => {
  const { api, core, logs } = harness()
  core.script = [accepted('ex-throw'), { kind: 'text-delta', text: 'parcial' }, doneChunk('ex-throw')]
  core.throwAfter = 1
  const ack = await api.start('S1', { question: 'q', clientRequestId: 'req-5' })
  const chunks = await collect(api.watch('S1', ack.exchangeId, new AbortController().signal))
  assert.equal(chunks.length, 2)
  const terminal = chunks.at(-1)
  assert.deepEqual(terminal, { kind: 'error', code: 'btw/internal', message: 'Erro interno do serviço /btw.', retryable: false })
  const serialized = JSON.stringify(chunks)
  for (const secret of ['boom', 'sk-SECRET', 'at ']) assert.equal(serialized.includes(secret), false)
  assert.equal(logs.length, 1)
  assert.equal(logs[0]?.includes('boom'), false)
  assert.equal(logs[0]?.includes('sk-SECRET'), false)
})

it('(6) núcleo termina sem terminal ⇒ btw/internal sintetizado uma única vez', async () => {
  const { api, core } = harness()
  core.script = [accepted('ex-end')]
  core.endWithoutTerminal = true
  const ack = await api.start('S1', { question: 'q', clientRequestId: 'req-6' })
  const chunks = await collect(api.watch('S1', ack.exchangeId, new AbortController().signal))
  assert.deepEqual(chunks, [
    accepted('ex-end'),
    { kind: 'error', code: 'btw/internal', message: 'O núcleo encerrou sem concluir a resposta.', retryable: false },
  ])
  // O terminal já está no buffer: outro watch vê o MESMO stream, sem duplicar.
  const again = await collect(api.watch('S1', ack.exchangeId, new AbortController().signal))
  assert.deepEqual(again, chunks)
})

it('(7) cancel aborta o núcleo em < 1000 ms, entrega o terminal e libera o buffer', async () => {
  const { api, core } = harness()
  core.script = [accepted('ex-cancel')]
  core.gateAfter = 1
  core.gate = () => NEVER
  core.hangAfterScript = true
  const ack = await api.start('S1', { question: 'q', clientRequestId: 'req-7' })
  const controller = new AbortController()
  const iterator = api.watch('S1', ack.exchangeId, controller.signal)[Symbol.asyncIterator]()
  assert.equal((await iterator.next()).value?.kind, 'accepted')
  const startedAt = performance.now()
  assert.equal(await api.cancel('S1', ack.exchangeId), true)
  assert.equal(core.calls[0]?.signal.aborted, true)
  const elapsed = (core.calls[0]?.abortedAt ?? 0) - startedAt
  console.log(`cancel → abort do núcleo: ${elapsed.toFixed(1)} ms`)
  assert.ok(elapsed >= 0 && elapsed < 1000, `cancel levou ${elapsed} ms`)
  const seen: BtwChunk[] = []
  for (;;) {
    const step = await iterator.next()
    if (step.done === true) break
    seen.push(step.value)
  }
  assert.equal(seen.length, 1, 'depois do accepted já consumido, só o terminal')
  assert.equal(seen.at(-1)?.kind, 'error')
  assert.equal((seen.at(-1) as { code?: string }).code, 'btw/aborted')
  assert.equal(await api.cancel('S1', ack.exchangeId), false)
  const released = await collect(api.watch('S1', ack.exchangeId, new AbortController().signal))
  assert.equal(released.length, 1)
  assert.equal(released[0]?.kind, 'error')
  assert.equal((released[0] as { code?: string }).code, 'btw/invalid-request')
})

it('(8) abortar o signal do watch encerra SÓ o stream; a troca continua no Host', async () => {
  const { api, core } = harness()
  core.script = [accepted('ex-stream-abort')]
  core.hangAfterScript = true
  core.gate = () => NEVER
  const ack = await api.start('S1', { question: 'q', clientRequestId: 'req-8' })
  const controller = new AbortController()
  const startedAt = performance.now()
  const iterator = api.watch('S1', ack.exchangeId, controller.signal)[Symbol.asyncIterator]()
  assert.equal((await iterator.next()).value?.kind, 'accepted')
  controller.abort()
  const step = await iterator.next()
  assert.equal(step.done, true)
  const elapsed = performance.now() - startedAt
  console.log(`abort do watch → fim do stream: ${elapsed.toFixed(1)} ms`)
  assert.ok(elapsed < 1000, `abort do watch levou ${elapsed} ms`)
  assert.equal(core.calls[0]?.signal.aborted, false, 'o signal do watch não pode abortar a troca')
  await api.cancel('S1', ack.exchangeId)
})

it('(9) dispose aborta a troca em voo e recusa start/watch seguintes', async () => {
  const { api, core } = harness()
  core.script = [accepted('ex-dispose')]
  core.hangAfterScript = true
  core.gate = () => NEVER
  const ack = await api.start('S1', { question: 'q', clientRequestId: 'req-9' })
  api.dispose()
  assert.equal(core.calls[0]?.signal.aborted, true)
  const startError = await rejection(api.start('S1', { question: 'q', clientRequestId: 'req-9b' }))
  assert.equal(startError.code, 'btw/disabled')
  const watched = await collect(api.watch('S1', ack.exchangeId, new AbortController().signal))
  assert.equal(watched.length, 1)
  assert.equal((watched[0] as { code?: string }).code, 'btw/disabled')
  api.dispose() // idempotente
})

it('(10) todo chunk e o ACK são JSON puro (round-trip exato)', async () => {
  const { api, core } = harness()
  core.script = [
    accepted('ex-json', true),
    { kind: 'reasoning-delta', text: 'r' },
    { kind: 'text-delta', text: 'a' },
    { kind: 'degraded', reason: 'tool-call-attempt' },
    {
      kind: 'usage',
      usage: { inputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 2, cacheHitRatio: null, costUsd: null },
    },
    doneChunk('ex-json'),
  ]
  const ack = await api.start('S1', { question: 'q', clientRequestId: 'req-10' })
  assert.deepEqual(JSON.parse(JSON.stringify(ack)), ack)
  const chunks = await collect(api.watch('S1', ack.exchangeId, new AbortController().signal))
  const visit = (value: unknown): void => {
    assert.notEqual(value, undefined, 'JSON puro não tem undefined')
    if (Array.isArray(value)) { for (const item of value) visit(item); return }
    if (typeof value === 'object' && value !== null) {
      assert.equal(Object.getPrototypeOf(value), Object.prototype, 'chunk não pode ter classe/Date')
      for (const item of Object.values(value)) visit(item)
    }
  }
  for (const chunk of chunks) {
    assert.deepEqual(JSON.parse(JSON.stringify(chunk)), chunk)
    visit(chunk)
  }
})

it('(11) status compõe enabled/compat/busy/persistence/promotion + history/promotionDelivery por sessão', async () => {
  const promote: BtwPromotePort = { promote: async () => ({ childId: 'c', name: 'n' }) }
  const { api, core } = harness({ promote })
  core.busy.add('S2')
  const s1 = await api.status('S1')
  const s2 = await api.status('S2')
  // F3-01: `history`/`promotionDelivery` são aditivos e sempre preenchidos
  // (fallback em DEFAULT_BTW_CONFIG quando o núcleo não os expõe).
  assert.deepEqual(s1, {
    enabled: true,
    compat: 'ok',
    busy: false,
    persistence: 'memory',
    promotion: 'available',
    history: { max: 20 },
    promotionDelivery: 'parent',
  })
  assert.equal(s2.busy, true)
  core.enabled = false
  core.compat = 'degraded'
  core.persistence = 'none'
  assert.deepEqual(await api.status('S1'), {
    enabled: false,
    compat: 'degraded',
    busy: false,
    persistence: 'none',
    promotion: 'available',
    history: { max: 20 },
    promotionDelivery: 'parent',
  })
  const without = harness()
  assert.equal((await without.api.status('S1')).promotion, 'unavailable')
})

it('(12) list devolve cópia; clear delega e aborta as trocas em voo da sessão', async () => {
  const { api, core, thread } = harness()
  const exchange: BtwExchange = {
    id: 'old', question: 'q', answer: 'a', at: '2026-12-04T00:00:00.000Z', openTurn: false,
  }
  thread.ring.set('S1', [exchange])
  const listed = await api.list('S1')
  assert.deepEqual(listed, [exchange])
  listed.push(exchange)
  assert.equal((await api.list('S1')).length, 1, 'list devolve cópia')
  core.script = [accepted('ex-clear')]
  core.hangAfterScript = true
  core.gate = () => NEVER
  const ack = await api.start('S1', { question: 'q', clientRequestId: 'req-12' })
  await api.clear('S1')
  assert.deepEqual(thread.clearCalls, ['S1'])
  assert.equal(core.calls[0]?.signal.aborted, true)
  assert.equal(await api.cancel('S1', ack.exchangeId), false)
  // Sem porta de fio: [] e no-op.
  const bare = harness({ thread: null })
  assert.deepEqual(await bare.api.list('S1'), [])
  await bare.api.clear('S1')
})

it('(13) promote: stub, exchangeId inválido, recibo da porta e falha sem vazar mensagem', async () => {
  const without = harness()
  assert.equal((await rejection(without.api.promote('S1', 'ex-1'))).code, 'btw/disabled')
  const withPort = harness({ promote: { promote: async () => ({ childId: 'child-1', name: 'btw' }) } })
  // F2-07: o `promote` só delega para uma troca DESTA sessão (`ownsExchange`).
  withPort.thread.ring.set('S1', [{ id: 'ex-1', question: 'q', answer: 'a', at: '2026-12-04T00:00:00.000Z', openTurn: false }])
  assert.deepEqual(await withPort.api.promote('S1', 'ex-1'), { childId: 'child-1', name: 'btw' })
  for (const bad of ['', 'a'.repeat(129)]) {
    assert.equal((await rejection(withPort.api.promote('S1', bad))).code, 'btw/invalid-request')
  }
  const failing = harness({ promote: { promote: async () => { throw new Error('boom sk-SECRET') } } })
  failing.thread.ring.set('S1', [{ id: 'ex-1', question: 'q', answer: 'a', at: '2026-12-04T00:00:00.000Z', openTurn: false }])
  const error = await rejection(failing.api.promote('S1', 'ex-1'))
  assert.equal(error.code, 'btw/internal')
  assert.equal(String(error.message).includes('boom'), false)
})

it('(14) concorrência: 2 sessões recebem o próprio sessionId e não se misturam', async () => {
  const { api, core } = harness()
  core.script = [
    accepted('ex-conc'),
    { kind: 'text-delta', text: 'x' },
    doneChunk('ex-conc'),
  ]
  core.hangAfterScript = true
  core.gate = () => NEVER
  const ackA = await api.start('S1', { question: 'qa', clientRequestId: 'req-a' })
  const ackB = await api.start('S2', { question: 'qb', clientRequestId: 'req-b' })
  assert.deepEqual(core.calls.map(call => call.sessionId), ['S1', 'S2'])
  assert.deepEqual(core.calls.map(call => call.question), ['qa', 'qb'])
  const controller = new AbortController()
  const watchA = collect(api.watch('S1', ackA.exchangeId, controller.signal))
  const chunksA = await watchA
  assert.deepEqual(chunksA, core.script)
  const chunksB = await collect(api.watch('S2', ackB.exchangeId, new AbortController().signal))
  assert.deepEqual(chunksB, core.script)
  controller.abort()
  await api.cancel('S1', ackA.exchangeId)
  await api.cancel('S2', ackB.exchangeId)
})

it('(15) 2 watchers do MESMO exchange veem a mesma sequência completa, sem duplicatas', async () => {
  const { api, core } = harness()
  core.script = [accepted('ex-two'), { kind: 'text-delta', text: 'a' }, doneChunk('ex-two')]
  const ack = await api.start('S1', { question: 'q', clientRequestId: 'req-15' })
  const [first, second] = await Promise.all([
    collect(api.watch('S1', ack.exchangeId, new AbortController().signal)),
    collect(api.watch('S1', ack.exchangeId, new AbortController().signal)),
  ])
  assert.deepEqual(first, core.script)
  assert.deepEqual(second, core.script)
})

it('(16) recusa antes do accepted vira RemoteError com código/retryable do núcleo', async () => {
  const { api, core } = harness()
  core.refusals.set('S1:q-busy', errorChunk('btw/busy', 'too many side questions in flight for this session', true))
  core.refusals.set('S1:q-compat', errorChunk('btw/compat', 'DSH seam missing: llm.prepareCall', false))
  const busy = await rejection(api.start('S1', { question: 'q-busy', clientRequestId: 'req-16' }))
  assert.equal(busy.code, 'btw/busy')
  assert.equal(busy.details.retryable, true)
  const compat = await rejection(api.start('S1', { question: 'q-compat', clientRequestId: 'req-16b' }))
  assert.equal(compat.code, 'btw/compat')
  assert.equal(compat.details.retryable, false)
  // Nada ficou aberto: um novo start com script normal funciona.
  core.script = [accepted('ex-after'), doneChunk('ex-after')]
  const ack = await api.start('S1', { question: 'q-ok', clientRequestId: 'req-16c' })
  assert.equal(ack.exchangeId, 'ex-after')
})

it('(17) o teto de trocas finalizadas libera a mais antiga (buffer não cresce sem limite)', async () => {
  const { api, core } = harness({ maxFinishedPerSession: 2 })
  for (const id of ['ex-1', 'ex-2', 'ex-3']) {
    core.script = [accepted(id), doneChunk(id)]
    await api.start('S1', { question: `q-${id}`, clientRequestId: `req-${id}` })
    await collect(api.watch('S1', id, new AbortController().signal))
  }
  const released = await collect(api.watch('S1', 'ex-1', new AbortController().signal))
  assert.equal((released[0] as { code?: string }).code, 'btw/invalid-request')
  const kept = await collect(api.watch('S1', 'ex-3', new AbortController().signal))
  assert.equal(kept.at(-1)?.kind, 'done')
})
