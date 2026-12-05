/**
 * Watchdog de duração total do `/btw` (ROADMAP F1-08, PASSO 5 — W1…W4):
 * `advance(999)` não expira, `advance(1)` expira; conclusão normal desarma; a
 * expiração durante o *backoff* impede nova tentativa; abort do chamador vence
 * com `btw/aborted` e limpa o timer.
 *
 * Tudo com o `FakeClock` injetado em `deps.scheduler` (sem `sleep` real e sem
 * `mock.timers`); `clock.pending()===0` ao fim de TODOS os casos.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { BtwCore } from '../../src/host/service.ts'
import type { RetryNotice } from '../../src/host/service.ts'
import { armWatchdog } from '../../src/host/watchdog.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { FakeClock } from '../helpers/clock.ts'
import { composeLight } from '../helpers/composition.ts'
import type { LightComposition } from '../helpers/composition.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import type { ScriptedTurn } from '../helpers/scripted-adapter.ts'

type ErrorChunk = Extract<BtwChunk, { kind: 'error' }>
type DoneChunk = Extract<BtwChunk, { kind: 'done' }>

const skipWorld = dshSkip()

/** Tipos de chunk na ordem de chegada. */
function kindsOf(chunks: readonly BtwChunk[]): string[] {
  return chunks.map(chunk => chunk.kind)
}

/** Gramática do stream: terminal único por último. */
function assertGrammar(chunks: readonly BtwChunk[]): void {
  assert.ok(chunks.length > 0)
  const terminals = chunks.filter(chunk => chunk.kind === 'done' || chunk.kind === 'error')
  assert.equal(terminals.length, 1, `exatamente um terminal (kinds: ${kindsOf(chunks).join(', ')})`)
  assert.equal(chunks.at(-1)?.kind, terminals[0]?.kind)
}

/** Extrai o terminal `error`. */
function asError(chunks: readonly BtwChunk[]): ErrorChunk {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'error', `esperava error, veio ${kindsOf(chunks).join(', ')}`)
  return last as ErrorChunk
}

/** Extrai o terminal `done`. */
function asDone(chunks: readonly BtwChunk[]): DoneChunk {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'done', `esperava done, veio ${kindsOf(chunks).join(', ')}`)
  return last as DoneChunk
}

/** Drena um gerador de chunks. */
async function drain(gen: AsyncGenerator<BtwChunk, void, void>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

/** Espera (sem sleep fixo) até o predicado ficar verdadeiro. */
async function waitFor(predicate: () => boolean, label: string, deadlineMs = 10_000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > deadlineMs) assert.fail(`timed out waiting for ${label}`)
    await tick()
  }
}

/** Espera o `FakeClock` registrar um timer de `ms`. */
async function waitForTimer(clock: FakeClock, ms: number, label: string): Promise<void> {
  await waitFor(() => clock.timers().some(timer => timer.ms === ms), label)
}

/** Sessão-pai ociosa. */
function idleSession(comp: LightComposition): string {
  const builder = comp.newSession()
  builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
  return String(builder.session.id)
}

/** Executa um mundo `composeLight` e fecha no `finally`. */
async function withWorld<T>(
  options: Parameters<typeof composeLight>[0],
  run: (composition: LightComposition) => Promise<T>,
): Promise<T> {
  const composition = await composeLight(options)
  try {
    return await run(composition)
  } finally {
    await composition.close()
  }
}

describe('armWatchdog: timer, sinal-pai e desarme (sem DSH)', () => {
  it('timer decorre ⇒ signal aborta, expired=true e disarm é idempotente', async () => {
    const clock = new FakeClock()
    const watchdog = armWatchdog(clock, 1000)
    assert.equal(watchdog.expired, false)
    assert.equal(clock.pending(), 1)
    await clock.advance(999)
    assert.equal(watchdog.signal.aborted, false)
    await clock.advance(1)
    assert.equal(watchdog.signal.aborted, true)
    assert.equal(watchdog.expired, true)
    assert.equal(clock.pending(), 0)
    watchdog.disarm()
    watchdog.disarm()
    assert.equal(clock.pending(), 0)
  })

  it('sinal-pai aborta antes ⇒ signal aborta com expired=false e limpa o timer', async () => {
    const clock = new FakeClock()
    const parent = new AbortController()
    const watchdog = armWatchdog(clock, 1000, parent.signal)
    assert.equal(clock.pending(), 1)
    parent.abort()
    assert.equal(watchdog.signal.aborted, true)
    assert.equal(watchdog.expired, false, 'abort do pai não é expiração do watchdog')
    assert.equal(clock.pending(), 0)
    watchdog.disarm()
  })

  it('sinal-pai já abortado ⇒ nasce abortado (sem timer)', () => {
    const clock = new FakeClock()
    const parent = new AbortController()
    parent.abort()
    const watchdog = armWatchdog(clock, 1000, parent.signal)
    assert.equal(watchdog.signal.aborted, true)
    assert.equal(watchdog.expired, false)
    assert.equal(clock.pending(), 0)
  })

  it('disarm antes do prazo limpa o timer (não expira depois)', async () => {
    const clock = new FakeClock()
    const watchdog = armWatchdog(clock, 1000)
    watchdog.disarm()
    assert.equal(clock.pending(), 0)
    await clock.advance(1000)
    assert.equal(watchdog.signal.aborted, false)
    assert.equal(watchdog.expired, false)
  })
})

describe('watchdog do ask(): W1–W4', { skip: skipWorld }, () => {
  it('W1 watchdogMs 1000 com adapter em hang: advance(999) nada; advance(1) ⇒ error watchdog', async () => {
    await withWorld({
      script: [{ hang: true, blocks: [{ type: 'text', text: 'pendura' }] }],
    }, async (comp) => {
      const sessionId = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, { limits: { watchdogMs: 1000 } }, {
        scheduler: clock,
        random: () => 0.5,
      })
      let settled = false
      const pending = drain(core.ask(sessionId, 'q')).then((chunks) => {
        settled = true
        return chunks
      })
      await comp.adapter.hangReady(1)
      await clock.advance(999)
      await tick()
      await tick()
      assert.equal(settled, false, 'watchdog não pode expirar antes do teto')
      assert.equal(clock.pending(), 1, 'só o timer do watchdog vive')
      await clock.advance(1)
      const chunks = await pending
      assertGrammar(chunks)
      assert.deepEqual(kindsOf(chunks), ['accepted', 'text-delta', 'error'])
      const error = asError(chunks)
      assert.equal(error.code, 'btw/provider')
      assert.equal(error.retryable, true)
      assert.match(error.message, /watchdog de 1 s/)
      assert.equal(comp.adapter.aborted, 1, 'o adaptador viu o abort')
      assert.equal(comp.adapter.inFlight, 0)
      assert.equal(clock.pending(), 0, 'timer do watchdog limpo')
      assert.equal(core.activeCount(), 0)
    })
  })

  it('W2 conclusão normal desarma o timer (pending()===0)', async () => {
    await withWorld({
      script: [{ blocks: [{ type: 'text', text: 'ok' }] }],
    }, async (comp) => {
      const sessionId = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, { limits: { watchdogMs: 1000 } }, {
        scheduler: clock,
        random: () => 0.5,
      })
      const done = asDone(await drain(core.ask(sessionId, 'q')))
      assert.equal(done.exchange.answer, 'ok')
      assert.equal(clock.pending(), 0)
    })
  })

  it('W3 expiração DURANTE o backoff ⇒ sem nova tentativa e error watchdog', async () => {
    const failingTurn: ScriptedTurn = {
      blocks: [{ type: 'text', text: 'x' }],
      throwAfterChunks: { chunks: 1, code: 'SERVER', message: '503' },
    }
    await withWorld({
      script: [failingTurn],
      repeatLast: true,
      retryPolicy: { maxRetries: 5, initialDelayMs: 5000, maxDelayMs: 10_000 },
    }, async (comp) => {
      const sessionId = idleSession(comp)
      const clock = new FakeClock()
      const retries: RetryNotice[] = []
      const core = new BtwCore(comp.ctx, { limits: { watchdogMs: 1000 } }, {
        scheduler: clock,
        random: () => 0.5,
        onRetry: (info) => { retries.push(info) },
      })
      const pending = drain(core.ask(sessionId, 'q'))
      await waitForTimer(clock, 5000, 'backoff de 5000 ms armado')
      assert.equal(retries.length, 1)
      await clock.advance(1000)
      const chunks = await pending
      assertGrammar(chunks)
      assert.equal(comp.adapter.calls.length, 1, 'watchdog expirado durante o backoff não retenta')
      const error = asError(chunks)
      assert.equal(error.code, 'btw/provider')
      assert.equal(error.retryable, true)
      assert.match(error.message, /watchdog/)
      assert.equal(clock.pending(), 0)
    })
  })

  it('W4 abort do chamador antes do prazo ⇒ btw/aborted (não watchdog) e timer limpo', async () => {
    await withWorld({
      script: [{ hang: true, blocks: [{ type: 'text', text: 'pendura' }] }],
    }, async (comp) => {
      const sessionId = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, { limits: { watchdogMs: 5000 } }, {
        scheduler: clock,
        random: () => 0.5,
      })
      const controller = new AbortController()
      const pending = drain(core.ask(sessionId, 'q', { signal: controller.signal }))
      await comp.adapter.hangReady(1)
      controller.abort()
      const chunks = await pending
      assertGrammar(chunks)
      const error = asError(chunks)
      assert.equal(error.code, 'btw/aborted')
      assert.doesNotMatch(error.message, /watchdog/)
      assert.equal(clock.pending(), 0, 'timer do watchdog limpo no abort')
      assert.equal(comp.adapter.aborted, 1)
    })
  })
})
