/**
 * Suíte da store por sessão (F2-02, PASSO 8 — S1…S19).
 *
 * Sem `sleep`/`setTimeout` real: o ACK/stream são determinísticos
 * (`FakeBtwRemote` + microtasks) e o timeout usa `mock.timers`.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BtwAskError,
  BtwStores,
  INITIAL_VIEW,
  reduceChunk,
} from '../../src/client/store.ts'
import type { BtwRemoteResult, BtwStoreDeps } from '../../src/client/store.ts'
import { en } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'
import type { BtwStartResult, BtwUsage } from '../../src/shared/wire.ts'
import { FakeBtwRemote, flushMicrotasks } from './helpers/fake-remote.ts'

/** Uso de tokens fixo dos testes. */
const USAGE: BtwUsage = {
  inputTokens: 40,
  cacheReadTokens: 900,
  cacheWriteTokens: 0,
  outputTokens: 60,
  cacheHitRatio: 900 / 940,
  costUsd: 0.0001,
}

/** `t` de teste sobre o dicionário inglês. */
function translate(key: BtwKey, params: Record<string, unknown> = {}): string {
  const template = en[key]
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match)
}

/** ACK padrão devolvido pelo fake (troca 1). */
function ackResult(openTurn = false): BtwRemoteResult<BtwStartResult> {
  return { ok: true, value: { exchangeId: 'exchange-1', route: { provider: 'test', model: 'test-model' }, openTurn } }
}

/** Cria a raiz de stores com ids determinísticos. */
function createStores(remote: FakeBtwRemote, overrides: Partial<BtwStoreDeps> = {}): BtwStores {
  let counter = 0
  return new BtwStores({
    remote,
    newId: () => {
      counter += 1
      return `req-${counter}`
    },
    t: translate,
    ackTimeoutMs: 15_000,
    ...overrides,
  })
}

/** Abre uma pergunta e devolve o handle do stream já aberto. */
async function openAsk(remote: FakeBtwRemote, store: { ask(question: string): Promise<void> }, question = 'pergunta') {
  const pending = store.ask(question)
  await pending
  const ask = remote.asks.at(-1)
  assert.ok(ask !== undefined, 'o fake precisa ter registrado o start')
  assert.equal(ask.handle.disposed, false)
  return ask
}

test('S1: o ACK resolve em `accepted` com o stream AINDA ABERTO', async () => {
  const remote = new FakeBtwRemote()
  const stores = createStores(remote)
  const store = stores.of('s1')
  const pending = store.ask('pergunta lateral')
  assert.equal(remote.asks.length, 1)
  assert.equal(remote.asks[0]?.request.question, 'pergunta lateral')
  assert.match(String(remote.asks[0]?.request.clientRequestId), /^req-\d+$/)
  await pending
  const view = store.view.getSnapshot()
  assert.equal(view.state, 'streaming')
  assert.equal(view.exchangeId, 'exchange-1')
  assert.equal(view.openTurn, false)
  assert.deepEqual(view.route, { provider: 'test', model: 'test-model' })
  assert.equal(remote.asks[0]?.watched, true)
  assert.equal(remote.asks[0]?.handle.disposed, false, 'o stream continua aberto depois do ACK')
  store.dispose()
})

test('S2: reasoning/texto acumulam na ordem', async () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  const ask = await openAsk(remote, store)
  ask.handle.push({ kind: 'reasoning-delta', text: 'passo ' })
  ask.handle.push({ kind: 'reasoning-delta', text: 'dois' })
  ask.handle.push({ kind: 'text-delta', text: 'resposta ' })
  ask.handle.push({ kind: 'text-delta', text: 'parcial' })
  await flushMicrotasks()
  const view = store.view.getSnapshot()
  assert.equal(view.reasoning, 'passo dois')
  assert.equal(view.text, 'resposta parcial')
  assert.equal(view.state, 'streaming')
  store.dispose()
})

test('S3: usage + done ⇒ texto final = exchange.answer', async () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  const ask = await openAsk(remote, store)
  ask.handle.push({ kind: 'usage', usage: USAGE })
  ask.handle.push({
    kind: 'done',
    exchange: { id: 'exchange-1', question: 'pergunta', answer: 'resposta final', reasoning: 'r', at: '2026-12-04T00:00:00.000Z', usage: USAGE, openTurn: false },
  })
  await flushMicrotasks()
  const view = store.view.getSnapshot()
  assert.equal(view.state, 'done')
  assert.equal(view.text, 'resposta final')
  assert.equal(view.reasoning, 'r')
  assert.deepEqual(view.usage, USAGE)
})

test('S4: chunk degraded ⇒ estado degraded com o motivo', async () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  const ask = await openAsk(remote, store)
  ask.handle.push({ kind: 'degraded', reason: 'tool-call-attempt' })
  await flushMicrotasks()
  assert.equal(store.view.getSnapshot().state, 'degraded')
  assert.equal(store.view.getSnapshot().degraded, 'tool-call-attempt')
  store.dispose()
})

test('S5: error depois do accepted ⇒ estado error', async () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  const ask = await openAsk(remote, store)
  ask.handle.push({ kind: 'error', code: 'btw/provider', message: 'falhou', retryable: true })
  await flushMicrotasks()
  const view = store.view.getSnapshot()
  assert.equal(view.state, 'error')
  assert.equal(view.error?.code, 'btw/provider')
  assert.equal(view.error?.message, 'falhou')
  assert.equal(view.error?.retryable, true)
})

test('S6: error ANTES do accepted ⇒ rejeita e a view volta a prev', async () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  const ask = await openAsk(remote, store)
  ask.handle.push({
    kind: 'done',
    exchange: { id: 'exchange-1', question: 'pergunta', answer: 'anterior', at: '2026-12-04T00:00:00.000Z', openTurn: false },
  })
  await flushMicrotasks()
  const previous = store.view.getSnapshot()
  assert.equal(previous.state, 'done')
  remote.startResults.push({ ok: false, error: { code: 'btw/no-header', message: 'sem histórico' } })
  await assert.rejects(store.ask('segunda'), (error: unknown) => {
    assert.ok(error instanceof BtwAskError)
    assert.equal(error.code, 'btw/no-header')
    assert.equal(error.message, en['btw.error.noHeader'])
    return true
  })
  assert.equal(store.view.getSnapshot(), previous, 'a troca anterior fica intacta')
})

test('S7: start lança antes do ACK ⇒ rejeita sem abrir o cartão', async () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  remote.startThrows.push(new Error('boom'))
  await assert.rejects(store.ask('pergunta'), (error: unknown) => {
    assert.ok(error instanceof BtwAskError)
    assert.equal(error.code, 'btw/internal')
    assert.match(error.message, /boom/)
    return true
  })
  assert.equal(store.view.getSnapshot(), INITIAL_VIEW)
})

test('S8: fim do stream sem terminal ⇒ error.interrupted', async () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  const ask = await openAsk(remote, store)
  ask.handle.end()
  await flushMicrotasks()
  const view = store.view.getSnapshot()
  assert.equal(view.state, 'error')
  assert.equal(view.error?.code, 'btw/internal')
  assert.equal(view.error?.message, en['btw.error.interrupted'])
})

test('S9: cancel aborta, descarta o handle, mantém texto e ignora chunks tardios', async () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  const ask = await openAsk(remote, store)
  ask.handle.push({ kind: 'text-delta', text: 'parcial' })
  await flushMicrotasks()
  store.cancel()
  assert.equal(ask.signal?.aborted, true, 'o signal do watch foi abortado')
  assert.equal(ask.handle.disposed, true, 'o handle bruto foi descartado')
  assert.deepEqual(remote.cancelled, [{ sessionId: 's1', exchangeId: 'exchange-1' }])
  const view = store.view.getSnapshot()
  assert.equal(view.state, 'idle')
  assert.equal(view.visible, true)
  assert.equal(view.cancelled, true)
  assert.equal(view.text, 'parcial')
  store.cancel()
  ask.handle.push({ kind: 'text-delta', text: 'TARDIO' })
  await flushMicrotasks()
  assert.equal(store.view.getSnapshot().text, 'parcial')
  store.dispose()
})

test('S10: ask com stream ativo ⇒ btw/busy e NENHUM start novo', async () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  await openAsk(remote, store)
  await assert.rejects(store.ask('outra'), (error: unknown) => {
    assert.ok(error instanceof BtwAskError)
    assert.equal(error.code, 'btw/busy')
    assert.equal(error.message, en['btw.error.busy'])
    return true
  })
  assert.equal(remote.asks.length, 1)
  store.dispose()
})

test('S11: timeout do ACK ⇒ rejeita, aborta e cancela a troca atrasada', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const remote = new FakeBtwRemote()
  remote.manualStart = true
  const store = createStores(remote).of('s1')
  const pending = store.ask('pergunta')
  t.mock.timers.tick(15_000)
  await assert.rejects(pending, (error: unknown) => {
    assert.ok(error instanceof BtwAskError)
    assert.equal(error.code, 'btw/internal')
    assert.equal(error.retryable, true)
    assert.equal(error.message, en['btw.error.ackTimeout'])
    return true
  })
  assert.equal(store.view.getSnapshot(), INITIAL_VIEW)
  const ask = remote.asks[0]
  assert.ok(ask !== undefined)
  ask.resolveStart(ackResult())
  await flushMicrotasks()
  assert.deepEqual(remote.cancelled, [{ sessionId: 's1', exchangeId: 'exchange-1' }], 'ACK atrasado é cancelado no Host')
  store.dispose()
})

test('S12: hide/reopen preservam estado e texto', async () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  const ask = await openAsk(remote, store)
  ask.handle.push({
    kind: 'done',
    exchange: { id: 'exchange-1', question: 'pergunta', answer: 'resposta', at: '2026-12-04T00:00:00.000Z', openTurn: false },
  })
  await flushMicrotasks()
  assert.equal(store.view.getSnapshot().state, 'done')
  store.hide()
  assert.equal(store.view.getSnapshot().visible, false)
  assert.equal(store.view.getSnapshot().state, 'done')
  assert.equal(store.view.getSnapshot().text, 'resposta')
  store.reopen()
  assert.equal(store.view.getSnapshot().visible, true)
  assert.equal(store.view.getSnapshot().state, 'done')
})

test('S13: clear chama remote.clear 1× e falha não lança', async () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  await openAsk(remote, store)
  store.clear()
  assert.deepEqual(remote.cleared, ['s1'])
  assert.equal(store.view.getSnapshot().state, 'idle')
  assert.equal(store.view.getSnapshot().visible, false)
  remote.clearError = { code: 'gateway/x', message: 'sem conexão' }
  assert.doesNotThrow(() => store.clear())
  await flushMicrotasks()
  assert.deepEqual(remote.cleared, ['s1', 's1'])
})

test('S14: dispose é idempotente e trava ask futuros', async () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  store.dispose()
  assert.doesNotThrow(() => store.dispose())
  await assert.rejects(store.ask('depois'), (error: unknown) => {
    assert.ok(error instanceof BtwAskError)
    assert.equal(error.code, 'btw/disabled')
    return true
  })
  assert.equal(remote.asks.length, 0)
})

test('S15: duas sessões independentes', async () => {
  const remote = new FakeBtwRemote()
  const stores = createStores(remote)
  const a = stores.of('a')
  const b = stores.of('b')
  assert.notEqual(a.view, b.view)
  const pendingA = a.ask('pergunta A')
  const pendingB = b.ask('pergunta B')
  await Promise.all([pendingA, pendingB])
  assert.equal(remote.asks.length, 2)
  assert.equal(remote.asks[0]?.sessionId, 'a')
  assert.equal(remote.asks[1]?.sessionId, 'b')
  assert.equal(a.view.getSnapshot().state, 'streaming')
  assert.equal(b.view.getSnapshot().state, 'streaming')
  assert.equal(a.view.getSnapshot().question, 'pergunta A')
  assert.equal(b.view.getSnapshot().question, 'pergunta B')
  a.cancel()
  assert.equal(a.view.getSnapshot().state, 'idle')
  assert.equal(b.view.getSnapshot().state, 'streaming')
  b.dispose()
  a.dispose()
})

test('S16: sweep só remove id visto e depois sumido; id nunca listado sobrevive', () => {
  const remote = new FakeBtwRemote()
  const stores = createStores(remote)
  const seen = stores.of('vista')
  const unseen = stores.of('nunca-listada')
  assert.equal(stores.peek('vista'), seen)
  stores.sweep(new Set(['vista']))
  stores.sweep(new Set())
  assert.equal(stores.peek('vista'), undefined, 'id visto e removido foi descartado')
  assert.equal(stores.peek('nunca-listada'), unseen, 'id nunca listado é mantido')
  stores.disposeAll()
})

test('S17: kind desconhecido/null/42 devolvem a MESMA referência', () => {
  const remote = new FakeBtwRemote()
  const store = createStores(remote).of('s1')
  const view = store.view.getSnapshot()
  assert.equal(reduceChunk(view, { kind: 'status', ok: true }), view)
  assert.equal(reduceChunk(view, null), view)
  assert.equal(reduceChunk(view, 42), view)
  assert.equal(reduceChunk(view, 'x'), view)
})

test('S18: clientRequestId vem de newId e não depende do UUID nativo', async () => {
  // Sem `randomUUID` (RC-38): o fallback real usa `getRandomValues`.
  const original = globalThis.crypto as unknown as { getRandomValues<T>(array: T): T }
  const stub: { getRandomValues<T>(array: T): T } = {
    getRandomValues: <T,>(array: T): T => original.getRandomValues(array),
  }
  Object.defineProperty(globalThis, 'crypto', { value: stub, configurable: true, writable: true })
  try {
    const remote = new FakeBtwRemote()
    const stores = new BtwStores({
      remote,
      newId: () => {
        const bytes = new Uint8Array(8)
        stub.getRandomValues(bytes)
        return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
      },
      t: translate,
      ackTimeoutMs: 15_000,
    })
    const store = stores.of('s1')
    let ask = await openAsk(remote, store)
    ask.handle.push({ kind: 'error', code: 'btw/aborted', message: '', retryable: false })
    await flushMicrotasks()
    store.cancel()
    ask = await openAsk(remote, store, 'segunda')
    const ids = remote.asks.map((item) => item.request.clientRequestId)
    assert.equal(ids.length, 2)
    assert.equal(new Set(ids).size, 2, 'ids de pedido são únicos')
    assert.match(String(ids[0]), /^[0-9a-f]{16}$/)
    store.dispose()
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: original, configurable: true, writable: true })
  }
})

test('S19: reduceChunk cobre todos os 7 kinds do fio', () => {
  const base = { ...INITIAL_VIEW, visible: true, text: 'x' }
  const accepted = reduceChunk(base, {
    kind: 'accepted',
    exchangeId: 'e1',
    openTurn: true,
    route: { provider: 'p', model: 'm', effort: 'high' },
  })
  assert.equal(accepted.state, 'streaming')
  assert.equal(accepted.exchangeId, 'e1')
  assert.equal(accepted.openTurn, true)
  assert.deepEqual(accepted.route, { provider: 'p', model: 'm', effort: 'high' })

  const reasoning = reduceChunk(base, { kind: 'reasoning-delta', text: 'r' })
  assert.equal(reasoning.reasoning, 'r')
  const text = reduceChunk(base, { kind: 'text-delta', text: 't' })
  assert.equal(text.text, 'xt')

  const degraded = reduceChunk(base, { kind: 'degraded', reason: 'max-tokens' })
  assert.equal(degraded.state, 'degraded')
  assert.equal(degraded.degraded, 'max-tokens')

  const usage = reduceChunk(base, { kind: 'usage', usage: USAGE })
  assert.deepEqual(usage.usage, USAGE)

  const done = reduceChunk(base, {
    kind: 'done',
    exchange: { id: 'e2', question: 'q', answer: 'a', at: '2026-12-04T00:00:00.000Z', usage: USAGE, openTurn: false },
  })
  assert.equal(done.state, 'done')
  assert.equal(done.text, 'a')
  assert.equal(done.exchangeId, 'e2')

  const aborted = reduceChunk(base, {
    kind: 'done',
    exchange: { id: 'e3', question: 'q', answer: 'a', at: '2026-12-04T00:00:00.000Z', degraded: 'aborted', openTurn: false },
  })
  assert.equal(aborted.state, 'idle')
  assert.equal(aborted.cancelled, true)

  const error = reduceChunk(base, { kind: 'error', code: 'btw/disabled', message: 'off', retryable: false })
  assert.equal(error.state, 'error')
  assert.deepEqual(error.error, { code: 'btw/disabled', message: 'off' })
})
