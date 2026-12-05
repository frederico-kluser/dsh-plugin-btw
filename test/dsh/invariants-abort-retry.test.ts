/**
 * (F)+(G) Abort/cancelamento e retry só antes do 1.º chunk — R1/N2/N8
 * (ROADMAP F1-09, PASSO 7; F1-08; ADR-05; §7.3 R1).
 *
 * - **F1**: lateral `slow_success` (deltas com atraso real do mock); abortar
 *   após o 1.º `text-delta` ⇒ terminal `error{btw/aborted}`, texto recebido ≪
 *   total, `activeCount()===0`, mundo inalterado e a 2.ª pergunta funciona.
 * - **F2**: abort com o PAI em turno aberto (mesma barreira do C1) ⇒ o pai
 *   conclui com os MESMOS tipos de evento de uma execução de controle sem `/btw`.
 * - **G1–G10**: retry PRÓPRIO do `BtwCore` com a política padrão do adaptador
 *   (`retry: { maxRetries: 5 }`), `deps.scheduler = FakeClock` e
 *   `random = () => 0.5`: números de requisições, atrasos honorosos, corpos
 *   REENVIADOS idênticos (`deepEqual`), `assertZeroWrite` e nenhum timer vazado.
 *
 * Nenhum `sleep` fixo: o tempo é dirigido pelo `FakeClock` (backoff) ou pelo
 * timer REAL do adaptador (`streamIdleTimeoutMs`, caso `stall`).
 */

import { describe, it } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { BtwChunk } from '../../src/shared/wire.ts'
import type { RetryNotice } from '../../src/host/service.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { FakeClock } from '../helpers/clock.ts'
import { composeReal } from '../helpers/composition.ts'
import type { CompositionAgent, MockLlmBehavior, MockOptions, RealComposition, ToolFixtureOptions } from '../helpers/composition.ts'
import { normalizedTypes, snapshotWorld } from '../helpers/diff-session.ts'
import { asDone, asError, assertGrammar, collect } from './support/grammar.ts'
import {
  assertZeroWrite, deferredGate, deferredSignal, idleParentBuilder, installSessionEventRecorder, mountCore,
  retryFixtureFlake, waitForToolStart, type Gate, type SessionEventRecorder, type Signal, waitFor,
} from './support/world.ts'

const skipWorld = dshSkip()

/** Ferramenta que sinaliza o arranque e espera o portão. */
function gatedTool(name: string, started: Signal, gate: Gate): ToolFixtureOptions {
  return {
    name,
    description: `Tool ${name} that runs until the test releases its gate.`,
    parameters: { ms: { type: 'string', description: 'milliseconds' } },
    async execute() {
      started.signal()
      await gate.until
      return [{ type: 'text', text: `${name} done` }]
    },
  }
}

/** Ferramenta que resolve imediatamente (controle). */
function instantTool(name: string): ToolFixtureOptions {
  return {
    name,
    description: `Tool ${name} that resolves immediately.`,
    parameters: { ms: { type: 'string', description: 'milliseconds' } },
    async execute() {
      return [{ type: 'text', text: `${name} done` }]
    },
  }
}

// ────────────────────────────────────────────────────────────────────────────
// F1 — abort do chamador (lateral em voo)
// ────────────────────────────────────────────────────────────────────────────

/**
 * Drena um gerador abortando o `AbortController` no 1.º `text-delta`.
 * @returns os chunks colhidos e o texto recebido.
 */
async function drainAbortingOnFirstDelta(
  gen: AsyncGenerator<BtwChunk, void, void>,
  controller: AbortController,
): Promise<{ chunks: BtwChunk[]; text: string }> {
  const chunks: BtwChunk[] = []
  let text = ''
  let aborted = false
  for await (const chunk of gen) {
    chunks.push(chunk)
    if (chunk.kind === 'text-delta') {
      text += chunk.text
      if (!aborted) {
        aborted = true
        controller.abort()
      }
    }
  }
  assert.equal(aborted, true, 'o stream deveria ter emitido ao menos um text-delta antes do abort')
  return { chunks, text }
}

describe('F abort/cancelamento', { skip: skipWorld }, () => {
  it('F1 abort após o 1.º text-delta ⇒ btw/aborted, slots livres e 2.ª pergunta funciona', async (t: TestContext) => {
    const totalText = 'x'.repeat(400)
    const composition = await composeReal({
      mock: {
        sequence: ['slow_success', 'success'],
        chunkDelayMs: 20,
        chunkSize: 4,
        successText: totalText,
      },
      agents: 'fake',
      model: 'mock-model',
      sessionLog: false,
      persistence: false,
    })
    try {
      const builder = idleParentBuilder(composition)
      const session = builder.session
      const before = await snapshotWorld(composition, session)
      const core = await mountCore(composition)
      const controller = new AbortController()
      const { chunks, text } = await drainAbortingOnFirstDelta(
        core.ask(String(session.id), 'pergunta que será cancelada', { signal: controller.signal }),
        controller,
      )
      const after = await snapshotWorld(composition, session)

      assertGrammar(chunks)
      const error = asError(chunks)
      assert.equal(error.code, 'btw/aborted')
      assert.equal(error.retryable, false)
      assert.ok(text.length > 0, 'ao menos um delta chegou antes do abort')
      assert.ok(text.length < totalText.length / 2, `texto recebido (${text.length}) ≪ total (${totalText.length})`)
      assert.equal(core.activeCount(), 0, 'activeCount após abort')
      assert.equal(core.isBusy(String(session.id)), false)
      assertZeroWrite(t, before, after, 'F1-abort')

      const second = await collect(core.ask(String(session.id), 'pergunta seguinte'))
      assertGrammar(second)
      const done = asDone(second)
      assert.equal(done.exchange.answer, totalText, 'a 2.ª pergunta da mesma sessão funciona')
      t.diagnostic(`F1 received=${text.length}/${totalText.length} terminal=${error.code}`)
    } finally {
      await composition.close()
    }
  })

  it('F2 abort com o PAI em turno aberto ⇒ o pai conclui como o controle sem /btw', async (t: TestContext) => {
    interface F2Setup {
      readonly composition: RealComposition
      readonly events: SessionEventRecorder
      readonly parent: CompositionAgent
      readonly settled: Promise<void>
      readonly gate: Gate
    }
    const setup = await retryFixtureFlake<F2Setup>(async () => {
      const started = deferredSignal()
      const gate = deferredGate()
      const composition = await composeReal({
        // Ordem de chegada: pai passo 1 (tool_call) → lateral (slow_success) →
        // pai passo 2 após o gate (success).
        mock: {
          sequence: ['tool_call_success', 'slow_success', 'success'],
          toolName: 'slow',
          toolArguments: '{}',
          chunkDelayMs: 20,
          chunkSize: 4,
          successText: 'x'.repeat(400),
        },
        model: 'mock-model',
        tools: [gatedTool('slow', started, gate)],
      })
      try {
        const events = installSessionEventRecorder(composition.ctx)
        const parent = await composition.createParent('f2-parent')
        const settled = composition.send(parent, 'use slow')
        await waitForToolStart(started, 'F2: ferramenta slow começou', {
          diagnose: () => `requests=${composition.server.requests.length}`,
        })
        return { composition, events, parent, settled, gate }
      } catch (error) {
        gate.release()
        await composition.close().catch(() => {})
        throw error
      }
    }, { onRetry: (error, attempt) => t.diagnostic(`F2 retry=${attempt} motivo=${error.message.slice(0, 240)}`) })
    const { composition, events, parent, settled, gate } = setup
    try {
      assert.equal(parent.status, 'running')
      const eventsBefore = events.events.length
      const before = await snapshotWorld(composition, parent.session)
      const core = await mountCore(composition)
      const controller = new AbortController()
      const { chunks } = await drainAbortingOnFirstDelta(
        core.ask(String(parent.session.id), 'e agora?', { signal: controller.signal }),
        controller,
      )
      const after = await snapshotWorld(composition, parent.session)
      assertGrammar(chunks)
      assert.equal(asError(chunks).code, 'btw/aborted')
      assert.equal(events.events.length, eventsBefore, 'R1: nenhum evento de sessão novo durante o ask')
      assertZeroWrite(t, before, after, 'F2-abort-open-turn')
      assert.equal(parent.status, 'running', 'o pai continua no turno')

      gate.release()
      await settled
      assert.equal(parent.status, 'idle')
      const control = await composeReal({
        mock: { sequence: ['tool_call_success', 'success'], toolName: 'slow', toolArguments: '{}' },
        model: 'mock-model',
        tools: [instantTool('slow')],
      })
      let controlTypes: string[]
      try {
        const controlParent = await control.createParent('f2-control')
        await control.send(controlParent, 'use slow')
        controlTypes = normalizedTypes(controlParent.session)
      } finally {
        await control.close()
      }
      assert.deepEqual(normalizedTypes(parent.session), controlTypes, 'o pai termina no MESMO estado do controle')
      assert.deepEqual(composition.observed.toolExecutions, ['slow'])
    } finally {
      gate.release()
      await composition.close()
    }
  })
})

// ────────────────────────────────────────────────────────────────────────────
// G — retry próprio (10 casos com números fixos)
// ────────────────────────────────────────────────────────────────────────────

/** Um caso de retry do PASSO 7. */
interface RetryCase {
  /** Rótulo do caso (G1…G10). */
  readonly name: string
  /** `sequence` do mock (por ordem de chegada). */
  readonly sequence: readonly MockLlmBehavior[]
  /** Nº de requisições HTTP esperado (retries inclusos). */
  readonly expectedRequests: number
  /** Atrasos de backoff esperados (na ordem). */
  readonly expectedDelays: readonly number[]
  /** Terminal esperado. */
  readonly terminal: 'done' | { readonly code: string; readonly retryable: boolean }
  /** `retryAfterMs` do mock (429). */
  readonly retryAfterMs?: number
  /** Timeout de idle do adaptador (timer REAL). */
  readonly streamIdleTimeoutMs?: number
  /** Texto parcial do mock (caso `partial_disconnect`). */
  readonly partialText?: string
  /** Texto parcial esperado nos deltas antes do erro. */
  readonly expectPartialText?: string
}

const RETRY_CASES: readonly RetryCase[] = [
  {
    name: 'G1-rate-limit',
    sequence: ['rate_limit', 'success'],
    retryAfterMs: 1000,
    expectedRequests: 2,
    expectedDelays: [1000],
    terminal: 'done',
  },
  {
    name: 'G2-stream-disconnect',
    sequence: ['stream_disconnect', 'success'],
    expectedRequests: 2,
    expectedDelays: [500],
    terminal: 'done',
  },
  {
    name: 'G3-partial-disconnect',
    sequence: ['partial_disconnect', 'success'],
    partialText: 'parcial',
    expectedRequests: 1,
    expectedDelays: [],
    terminal: { code: 'btw/provider', retryable: true },
    expectPartialText: 'parcial',
  },
  {
    name: 'G4-auth-error',
    sequence: ['auth_error', 'success'],
    expectedRequests: 1,
    expectedDelays: [],
    terminal: { code: 'btw/provider', retryable: false },
  },
  {
    name: 'G5-invalid-request',
    sequence: ['invalid_request', 'success'],
    expectedRequests: 1,
    expectedDelays: [],
    terminal: { code: 'btw/invalid-request', retryable: false },
  },
  {
    name: 'G6-quota-exceeded',
    sequence: ['quota_exceeded', 'success'],
    expectedRequests: 1,
    expectedDelays: [],
    terminal: { code: 'btw/provider', retryable: false },
  },
  {
    name: 'G7-context-overflow',
    sequence: ['context_overflow', 'success'],
    expectedRequests: 1,
    expectedDelays: [],
    terminal: { code: 'btw/too-long', retryable: false },
  },
  {
    name: 'G8-server-error-x4',
    sequence: ['server_error', 'server_error', 'server_error', 'server_error', 'success'],
    expectedRequests: 4,
    expectedDelays: [500, 1000, 2000],
    terminal: { code: 'btw/provider', retryable: true },
  },
  {
    name: 'G9-empty-response',
    sequence: ['empty', 'success'],
    expectedRequests: 2,
    expectedDelays: [500],
    terminal: 'done',
  },
  {
    name: 'G10-stall-timeout',
    sequence: ['stall', 'success'],
    streamIdleTimeoutMs: 500,
    expectedRequests: 2,
    expectedDelays: [500],
    terminal: 'done',
  },
]

/** Monta as opções do mock de um caso. */
function mockOptionsOf(testCase: RetryCase): MockOptions {
  return {
    sequence: [...testCase.sequence],
    ...testCase.retryAfterMs === undefined ? {} : { retryAfterMs: testCase.retryAfterMs },
    ...testCase.partialText === undefined ? {} : { partialText: testCase.partialText },
  }
}

/**
 * Executa um caso de retry: drena o ask avançando o `FakeClock` a cada
 * `onRetry`, e confere números, corpos reenviados, terminal e mundo.
 */
async function runRetryCase(t: TestContext, testCase: RetryCase): Promise<void> {
  const composition = await composeReal({
    mock: mockOptionsOf(testCase),
    agents: 'fake',
    model: 'mock-model',
    sessionLog: false,
    persistence: false,
    retry: { maxRetries: 5 },
    ...testCase.streamIdleTimeoutMs === undefined ? {} : { streamIdleTimeoutMs: testCase.streamIdleTimeoutMs },
  })
  try {
    const builder = idleParentBuilder(composition)
    const session = builder.session
    const before = await snapshotWorld(composition, session)
    const clock = new FakeClock()
    const retries: RetryNotice[] = []
    const core = await mountCore(composition, {}, {
      scheduler: clock,
      random: () => 0.5,
      onRetry: (info) => { retries.push(info) },
    })
    let chunks: BtwChunk[] = []
    let finished = false
    void collect(core.ask(String(session.id), 'q')).then((value) => {
      chunks = value
      finished = true
    })
    let handled = 0
    for (;;) {
      await waitFor(
        () => finished || retries.length > handled,
        `${testCase.name}: retry ou fim do ask`,
        20_000,
      )
      if (finished) break
      await clock.untilPending()
      await clock.advance((retries[handled] as RetryNotice).delayMs)
      handled += 1
    }
    const after = await snapshotWorld(composition, session)

    assertGrammar(chunks)
    const requests = composition.server.requests
    assert.equal(
      requests.length,
      testCase.expectedRequests,
      `${testCase.name}: nº de requisições (behavior=${requests.map(request => request.behavior).join(' → ')})`,
    )
    assert.deepEqual(retries.map(info => info.delayMs), [...testCase.expectedDelays], `${testCase.name}: atrasos`)
    assert.deepEqual(
      retries.map(info => info.attempt),
      testCase.expectedDelays.map((_delay, index) => index + 2),
      `${testCase.name}: numeração das tentativas`,
    )
    for (let index = 1; index < requests.length; index += 1) {
      assert.deepEqual(
        requests[index]?.body,
        requests[0]?.body,
        `${testCase.name}: corpo do pedido ${index} idêntico ao 1.º (retry reenvia o mesmo pedido)`,
      )
    }
    if (testCase.terminal === 'done') {
      const done = asDone(chunks)
      assert.equal(done.exchange.answer, 'mock response recovered', `${testCase.name}: resposta do 2.º pedido`)
    } else {
      const error = asError(chunks)
      assert.equal(error.code, testCase.terminal.code, `${testCase.name}: código de erro`)
      assert.equal(error.retryable, testCase.terminal.retryable, `${testCase.name}: retryable`)
    }
    if (testCase.expectPartialText !== undefined) {
      const deltas = chunks.filter(chunk => chunk.kind === 'text-delta')
      assert.equal(deltas.map(chunk => chunk.text).join(''), testCase.expectPartialText, `${testCase.name}: texto parcial`)
    }
    assertZeroWrite(t, before, after, testCase.name)
    assert.equal(core.activeCount(), 0, `${testCase.name}: nenhum slot vazado`)
    assert.equal(clock.pending(), 0, `${testCase.name}: nenhum timer de backoff/watchdog vazado`)
    t.diagnostic(
      `${testCase.name} requests=${requests.length} delays=${retries.map(info => info.delayMs).join('/')}`
      + ` terminal=${testCase.terminal === 'done' ? 'done' : testCase.terminal.code}`,
    )
  } finally {
    await composition.close()
  }
}

describe('G retry próprio (F1-08) no caminho integrado', { skip: skipWorld }, () => {
  for (const testCase of RETRY_CASES) {
    it(`${testCase.name}: requisições/atrasos/terminal do PASSO 7`, { skip: skipWorld }, async (t: TestContext) => {
      await runRetryCase(t, testCase)
    })
  }
})
