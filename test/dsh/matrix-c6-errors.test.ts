/**
 * C6 — matriz determinística (ROADMAP F5-01, PASSO 3): **erros** (N8, R1/R2) sob
 * replay (lateral) e no fio real (mock-server).
 *
 * Replay (lateral servida pelo listener; backoff no `FakeClock`):
 * - transitórios (`RATE_LIMIT`, `SERVER`, `TIMEOUT`, `TRANSPORT`) com
 *   `[error, SIDE_OK]` ⇒ 2 chamadas, `done`, ≥ 1 `status{retrying}` e 0 timers
 *   vazados no relógio injetado;
 * - exaustão (`error` sempre) ⇒ `1 + retryAllowance(retryPolicy)` chamadas (lido
 *   do `prepareCall`, nunca 5 fixo) e terminal `btw/provider`;
 * - permanentes (`AUTH`, `QUOTA` 402, `INVALID_REQUEST`,
 *   `CONTEXT_WINDOW_EXCEEDED`, `HTTP_422`) ⇒ 1 chamada, código da tabela e
 *   mensagem acionável de uma linha sem stack;
 * - falha DEPOIS de conteúdo ⇒ 1 chamada, sem retry, nenhuma troca guardada;
 * - pai com `c6-parent-throw` termina em erro e a `/btw` ainda responde sem
 *   alterá-lo (`assertConsumed` 1/1 no `close()`).
 *
 * Fio real (`composeReal` + `BtwCore`, sem replay): 7 cenários do mock-server
 * com backoff no relógio injetado (o teste avança o relógio ao ver
 * `status{retrying}` — nunca dorme).
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { SIDE_RETRY_CEILING } from '../../src/host/retry.ts'
import { FakeClock } from '../helpers/clock.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { composeReal } from '../helpers/composition.ts'
import type { CompositionAgent, MockLlmBehavior } from '../helpers/composition.ts'
import { snapshotWorld } from '../helpers/diff-session.ts'
import { asDone, asError, assertGrammar, collect } from './support/grammar.ts'
import { mountCore, waitForRequestCount } from './support/world.ts'
import type { RetryNotice } from '../../src/host/service.ts'
import { createWorld, errorSide, textSide, worldSkip } from './_support/replay-world.ts'
import type { SideScript, World } from './_support/replay-world.ts'
import { waitFor as waitUntil } from './_support/waits.ts'

const skipWorld = worldSkip()
const skipAll = dshSkip()

/** Teto próprio do retry do plugin (o efetivo é `retryAllowance(policy)`). */
const OWN_CEILING = SIDE_RETRY_CEILING

/** Política de retry efetiva de um `prepareCall` da rota do mundo (sem fixar 5). */
async function preparedRetryPolicy(world: World): Promise<{ readonly mode: string; readonly maxRetries?: number }> {
  const llm = (world.ctx as unknown as {
    llm: {
      prepareCall(config: unknown): Promise<{ retryPolicy: { readonly mode: string; readonly maxRetries?: number } }>
    }
  }).llm
  const prepared = await llm.prepareCall({ provider: 'deepseek-official', model: 'deepseek-flash' })
  return prepared.retryPolicy
}

/** Repetições efetivas autorizadas (teto próprio do plugin). */
function allowanceOf(policy: { readonly mode: string; readonly maxRetries?: number }): number {
  return policy.mode === 'always' ? OWN_CEILING : Math.min(policy.maxRetries ?? 0, OWN_CEILING)
}

/** Executa uma pergunta lateral num mundo já com o pai idle. */
async function runReplayCase(scripts: readonly SideScript[]): Promise<{
  readonly world: World
  readonly chunks: readonly BtwChunk[]
  readonly answer: string
  readonly terminal: BtwChunk | undefined
  readonly before: Awaited<ReturnType<World['fingerprint']>>
  readonly after: Awaited<ReturnType<World['fingerprint']>>
}> {
  const world = await createWorld({ parent: 'c1-idle', side: scripts })
  try {
    await world.runParent('pergunta do pai')
    const before = await world.fingerprint()
    const result = await world.ask('pergunta lateral com falha')
    const after = await world.fingerprint()
    return {
      world,
      chunks: result.chunks,
      answer: result.answer,
      terminal: result.chunks.at(-1),
      before,
      after,
    }
  } catch (error) {
    await world.close().catch(() => {})
    throw error
  }
}

/** Códigos esperados dos permanentes (tabela do plugin). */
const PERMANENT_CODES: readonly {
  readonly name: string
  readonly script: SideScript
  readonly code: string
}[] = [
  { name: 'AUTH', script: errorSide('AUTH', 'invalid api key'), code: 'btw/provider' },
  { name: 'QUOTA (402)', script: errorSide('QUOTA', 'insufficient balance', 402), code: 'btw/provider' },
  { name: 'INVALID_REQUEST', script: errorSide('INVALID_REQUEST', 'bad request'), code: 'btw/invalid-request' },
  {
    name: 'CONTEXT_WINDOW_EXCEEDED',
    script: errorSide('CONTEXT_WINDOW_EXCEEDED', 'too long'),
    code: 'btw/too-long',
  },
  { name: 'HTTP_422', script: errorSide('HTTP_422', 'unprocessable entity'), code: 'btw/invalid-request' },
]

/** Transitórios que o retry próprio deve repetir. */
const TRANSIENT_CODES = ['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'] as const

describe('C6 — erros: transitórios, permanentes, exaustão e pai em erro (replay T5)', { skip: skipWorld }, () => {
  for (const code of TRANSIENT_CODES) {
    it(`C6 transitório ${code}: 2 chamadas, done, status retrying e 0 timers vazados`, { skip: skipWorld }, async (t) => {
      const run = await runReplayCase([errorSide(code, `transient ${code}`), textSide('SIDE_OK')])
      const world = run.world
      try {
        assertGrammar(run.chunks)
        const done = asDone(run.chunks)
        assert.equal(done.exchange.answer, 'SIDE_OK')
        assert.equal(world.sideCalls.length, 2, '1 tentativa + 1 retry')
        assert.equal(world.retries.length, 1, 'uma espera de backoff')
        const statuses = run.chunks.filter(chunk => chunk.kind === 'status')
        assert.ok(statuses.length >= 1, 'a UI recebe ao menos um status')
        assert.ok(statuses.some(chunk => chunk.kind === 'status' && chunk.state === 'retrying'))
        assert.equal(world.clock.pending(), 0, 'nenhum timer de backoff/watchdog vazado')
        assert.deepEqual(run.after, run.before, 'K4: o pai não muda')
        assert.deepEqual(world.violations, [])
        t.diagnostic(`C6 ${code} sideCalls=${world.sideCalls.length} delays=${world.retries.map(info => info.delayMs).join('/')}`)
      } finally {
        await world.close()
      }
    })
  }

  it('C6 exaustão: 1 + retryAllowance(policy) chamadas e terminal btw/provider', { skip: skipWorld }, async (t) => {
    // O script tem MAIS entradas que o teto efetivo: a política é lida do
    // `prepareCall` real deste mundo (não fixamos 5), e sobras de script são
    // inertes (o listener só consome o que for chamado).
    const scripts: SideScript[] = Array.from({ length: OWN_CEILING + 1 }, () => errorSide('SERVER', 'sempre falha'))
    const world = await createWorld({ parent: 'c1-idle', side: scripts })
    try {
      const allowance = allowanceOf(await preparedRetryPolicy(world))
      assert.ok(allowance > 0 && allowance <= OWN_CEILING, `retryAllowance=${allowance}`)
      await world.runParent('pergunta do pai')
      const before = await world.fingerprint()
      const result = await world.ask('pergunta lateral condenada')
      const after = await world.fingerprint()
      assertGrammar(result.chunks)
      const error = asError(result.chunks)
      assert.equal(error.code, 'btw/provider')
      assert.equal(error.retryable, true)
      assert.equal(world.sideCalls.length, allowance + 1, `1 + ${allowance} retries`)
      assert.equal(world.retries.length, allowance)
      assert.equal(world.clock.pending(), 0, '0 timers vazados')
      assert.deepEqual(after, before)
      t.diagnostic(`C6 exaustão maxRetries=${allowance} sideCalls=${world.sideCalls.length}`)
    } finally {
      await world.close()
    }
  })

  for (const permanent of PERMANENT_CODES) {
    it(`C6 permanente ${permanent.name}: 1 chamada e ${permanent.code} acionável`, { skip: skipWorld }, async (t) => {
      const run = await runReplayCase([permanent.script])
      const world = run.world
      try {
        assertGrammar(run.chunks)
        const error = asError(run.chunks)
        assert.equal(error.code, permanent.code, 'código da tabela de erros do plugin')
        assert.equal(error.retryable, false, 'N8: permanente não é retentável')
        assert.equal(world.sideCalls.length, 1, 'sem retry automático')
        assert.equal(world.retries.length, 0)
        assert.equal(error.message.includes('\n'), false, 'mensagem de UMA linha')
        assert.equal(/(^|\s)at\s+\w+\s+\(/.test(error.message), false, 'sem stack')
        assert.ok(error.message.length > 0 && error.message.length <= 300, `len=${error.message.length}`)
        assert.deepEqual(run.after, run.before, 'K4: o pai não muda')
        t.diagnostic(`C6 ${permanent.name} code=${error.code} retryable=${String(error.retryable)}`)
      } finally {
        await world.close()
      }
    })
  }

  it('C6 falha DEPOIS de conteúdo: 1 chamada, sem retry e nenhuma troca guardada', { skip: skipWorld }, async (t) => {
    const partial: SideScript = {
      chunks: [
        { type: 'text-delta', index: 0, text: 'resposta parcial' },
        { type: 'finish', reason: { kind: 'error', failure: { code: 'SERVER', message: 'caiu no meio' } } },
      ],
    }
    const run = await runReplayCase([partial, textSide('NÃO DEVE SER CHAMADO')])
    const world = run.world
    try {
      assertGrammar(run.chunks)
      const error = asError(run.chunks)
      assert.equal(error.code, 'btw/provider')
      assert.equal(world.sideCalls.length, 1, 'conteúdo emitido ⇒ SEM retry')
      assert.equal(world.retries.length, 0)
      assert.equal(run.answer, 'resposta parcial', 'o texto parcial já entregue é preservado')
      assert.deepEqual(world.service.list(world.parentId), [], 'nenhuma troca confirmada no fio')
      assert.deepEqual(run.after, run.before)
      t.diagnostic(`C6 pós-conteúdo sideCalls=${world.sideCalls.length} partial=${JSON.stringify(run.answer)}`)
    } finally {
      await world.close()
    }
  })

  it('C6 pai com c6-parent-throw: turno do pai falha e a /btw ainda responde sem alterá-lo', { skip: skipWorld }, async (t) => {
    const world = await createWorld({ parent: 'c6-parent-throw', side: [textSide('SIDE_AFTER_PARENT_ERROR')] })
    try {
      await world.runParent('pergunta que falha')
      const turnEnds = world.events.filter(event => event.type === 'turn/end')
      const reason = (turnEnds.at(-1)?.data['reason'] ?? {}) as { readonly kind?: unknown }
      assert.equal(reason.kind, 'error', 'o turno do pai terminou em erro')
      const before = await world.fingerprint()
      const result = await world.ask('o que aconteceu?')
      const after = await world.fingerprint()
      assertGrammar(result.chunks)
      const done = asDone(result.chunks)
      assert.equal(done.exchange.answer, 'SIDE_AFTER_PARENT_ERROR')
      assert.equal(world.sideCalls.length, 1)
      assert.deepEqual(after, before, 'K4: a lateral não toca no pai já em erro')
      t.diagnostic(`C6 parent-throw parentEnd=${String(reason.kind)} sideCalls=${world.sideCalls.length}`)
    } finally {
      // `close()` faz assertConsumed: 1 entrada do `c6-parent-throw` consumida.
      await world.close()
    }
  })
})

// ────────────────────────────────────────────────────────────────────────────
// Fio real (mock-server): 7 cenários do PASSO 3
// ────────────────────────────────────────────────────────────────────────────

/** Um cenário do fio: behaviors do mock (1.º é o turno do pai) e o esperado. */
interface WireCase {
  readonly name: string
  readonly sequence: readonly MockLlmBehavior[]
  readonly requests: number
  readonly terminal: 'done' | { readonly code: string }
}

/** Sete cenários (o 1.º comportamento é o turno do pai; os demais, a lateral). */
const WIRE_CASES: readonly WireCase[] = [
  { name: 'rate_limit + sucesso', sequence: ['success', 'rate_limit', 'success'], requests: 3, terminal: 'done' },
  {
    name: 'service_unavailable + server_error + sucesso',
    sequence: ['success', 'service_unavailable', 'server_error', 'success'],
    requests: 4,
    terminal: 'done',
  },
  { name: 'auth_error', sequence: ['success', 'auth_error', 'success'], requests: 2, terminal: { code: 'btw/provider' } },
  { name: 'quota_exceeded', sequence: ['success', 'quota_exceeded', 'success'], requests: 2, terminal: { code: 'btw/provider' } },
  {
    name: 'invalid_request',
    sequence: ['success', 'invalid_request', 'success'],
    requests: 2,
    terminal: { code: 'btw/invalid-request' },
  },
  {
    name: 'context_overflow',
    sequence: ['success', 'context_overflow', 'success'],
    requests: 2,
    terminal: { code: 'btw/too-long' },
  },
  {
    name: 'partial_disconnect',
    sequence: ['success', 'partial_disconnect', 'success'],
    requests: 2,
    terminal: { code: 'btw/provider' },
  },
]

/** Drena uma pergunta lateral avançando o relógio a cada espera de retry. */
async function drainWithClock(
  ask: AsyncIterable<BtwChunk>,
  clock: FakeClock,
  notices: RetryNotice[],
): Promise<BtwChunk[]> {
  let chunks: BtwChunk[] = []
  let finished = false
  void collect(ask).then((value) => {
    chunks = value
    finished = true
  })
  let handled = 0
  for (;;) {
    await waitUntil(() => finished || notices.length > handled, 'retry ou fim da pergunta lateral', { deadlineMs: 20_000 })
    if (finished) break
    await clock.untilPending()
    await clock.advance((notices[handled] as RetryNotice).delayMs)
    handled += 1
  }
  return chunks
}

/** Executa um cenário de fio e devolve o terminal + pedidos capturados. */
async function runWireCase(
  testCase: WireCase,
): Promise<{ chunks: BtwChunk[]; behaviors: string[]; retries: RetryNotice[]; parent: CompositionAgent; before: unknown; after: unknown }> {
  const composition = await composeReal({
    mock: { sequence: [...testCase.sequence] },
    model: 'mock-model',
    sessionLog: false,
    persistence: false,
    retry: { maxRetries: 5 },
  })
  try {
    const parent = await composition.createParent(`c6-wire-${testCase.name.replaceAll(/[^a-z0-9]+/g, '-')}`)
    await composition.send(parent, 'turno do pai no mock')
    await waitForRequestCount(composition, 1, 'o turno do pai no mock')
    const clock = new FakeClock()
    const retries: RetryNotice[] = []
    const core = await mountCore(composition, {}, {
      scheduler: clock,
      random: () => 0.5,
      onRetry: info => { retries.push(info) },
    })
    const before = await snapshotWorld(composition, parent.session)
    const chunks = await drainWithClock(core.ask(String(parent.session.id), 'pergunta lateral'), clock, retries)
    const after = await snapshotWorld(composition, parent.session)
    assert.equal(clock.pending(), 0, `${testCase.name}: nenhum timer de backoff/watchdog vazado`)
    return {
      chunks,
      behaviors: composition.server.requests.map(request => request.behavior),
      retries,
      parent,
      before,
      after,
    }
  } finally {
    await composition.close()
  }
}

describe('C6-fio — erros no fio real do adaptador (mock-server, sem replay)', { skip: skipAll }, () => {
  for (const testCase of WIRE_CASES) {
    it(`C6-fio ${testCase.name}: ${testCase.requests} requisições e terminal ${typeof testCase.terminal === 'string' ? testCase.terminal : testCase.terminal.code}`, { skip: skipAll }, async (t) => {
      const run = await runWireCase(testCase)
      assertGrammar(run.chunks)
      assert.equal(
        run.behaviors.length,
        testCase.requests,
        `requisições: ${run.behaviors.join(' → ')}`,
      )
      assert.deepEqual(run.behaviors, [...testCase.sequence.slice(0, testCase.requests)])
      if (testCase.terminal === 'done') {
        const done = asDone(run.chunks)
        assert.equal(done.exchange.answer, 'mock response recovered', 'a resposta do 2.º/3.º request')
      } else {
        const error = asError(run.chunks)
        assert.equal(error.code, testCase.terminal.code)
      }
      assert.deepEqual(run.after, run.before, 'K4: a lateral não escreve no pai (fio real)')
      const delays = run.retries.map(info => info.delayMs)
      t.diagnostic(
        `C6-fio ${testCase.name} requests=${run.behaviors.length} delays=${delays.join('/') || '-'}`
        + ` terminal=${testCase.terminal === 'done' ? 'done' : testCase.terminal.code}`,
      )
    })
  }
})
