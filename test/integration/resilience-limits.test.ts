/**
 * Limites e orçamento de resposta do `/btw` (ROADMAP F1-08, PASSO 5 — L1…L7):
 * `LimitsGuard` (pergunta, concorrência por sessão/global sem fila),
 * `AnswerBudget` (bytes UTF-8, corte por *code point*, degradação
 * `max-tokens`), limites vindos SÓ de `resolveConfig` e liberação de *slots* em
 * done/error/abort/abandono.
 *
 * A parte pura (`LimitsGuard`/`AnswerBudget`) roda sem o DSH; a parte de mundo
 * (`composeLight` + `ScriptedAdapter` + `FakeClock`) pula sem `DSH_CHECKOUT`.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { BtwCore } from '../../src/host/service.ts'
import { AnswerBudget, LimitsGuard } from '../../src/host/limits.ts'
import { DEFAULT_BTW_CONFIG } from '../../src/shared/config.ts'
import type { BtwConfig } from '../../src/shared/config.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { FakeClock } from '../helpers/clock.ts'
import { composeLight } from '../helpers/composition.ts'
import type { LightComposition } from '../helpers/composition.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'

type ErrorChunk = Extract<BtwChunk, { kind: 'error' }>
type DoneChunk = Extract<BtwChunk, { kind: 'done' }>
type DegradedChunk = Extract<BtwChunk, { kind: 'degraded' }>

const skipWorld = dshSkip()

/** Tipos de chunk na ordem de chegada. */
function kindsOf(chunks: readonly BtwChunk[]): string[] {
  return chunks.map(chunk => chunk.kind)
}

/** Gramática do stream: ≥ 1 chunk, terminal único por último, `accepted` primeiro. */
function assertGrammar(chunks: readonly BtwChunk[]): void {
  assert.ok(chunks.length > 0, 'o gerador deveria emitir ao menos um chunk')
  const terminals = chunks.filter(chunk => chunk.kind === 'done' || chunk.kind === 'error')
  assert.equal(terminals.length, 1, `exatamente um terminal (kinds: ${kindsOf(chunks).join(', ')})`)
  assert.equal(chunks.at(-1)?.kind, terminals[0]?.kind, 'o terminal é o último chunk')
  if (chunks.length > 1) assert.equal(chunks[0]?.kind, 'accepted', `accepted primeiro (kinds: ${kindsOf(chunks).join(', ')})`)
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

/** Exige uma recusa de 1 chunk com o código dado. */
function singleError(chunks: readonly BtwChunk[], code: string, retryable?: boolean): ErrorChunk {
  assert.equal(chunks.length, 1, `recusa deveria ter 1 chunk (kinds: ${kindsOf(chunks).join(', ')})`)
  const error = asError(chunks)
  assert.equal(error.code, code)
  if (retryable !== undefined) assert.equal(error.retryable, retryable)
  return error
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

/** Sessão-pai ociosa (um turno fechado). */
function idleSession(comp: LightComposition): { id: string } {
  const builder = comp.newSession()
  builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
  return { id: String(builder.session.id) }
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

/** Limites padrão com overrides parciais. */
function limitsWith(overrides: Partial<BtwConfig['limits']>): BtwConfig['limits'] {
  return { ...DEFAULT_BTW_CONFIG.limits, ...overrides }
}

// ────────────────────────────────────────────────────────────────────────────
// Parte pura: LimitsGuard e AnswerBudget (roda sem o DSH)
// ────────────────────────────────────────────────────────────────────────────

describe('LimitsGuard: pergunta e concorrência (sem fila)', () => {
  it('checkQuestion: vazia/branca/não-string ⇒ btw/invalid-request; válida ⇒ ok', () => {
    const guard = new LimitsGuard(DEFAULT_BTW_CONFIG.limits)
    assert.deepEqual(guard.checkQuestion('qual o plano?'), { ok: true })
    for (const question of ['', '   ', '\n\t', undefined as unknown as string]) {
      const refusal = guard.checkQuestion(question)
      assert.equal(refusal.ok, false)
      if (!refusal.ok) {
        assert.equal(refusal.code, 'btw/invalid-request')
        assert.equal(refusal.retryable, false)
      }
    }
  })

  it('checkQuestion: 8000 ok, 8001 too-long (padrão) e 20/21 no limite custom', () => {
    const defaults = new LimitsGuard(DEFAULT_BTW_CONFIG.limits)
    assert.deepEqual(defaults.checkQuestion('x'.repeat(8000)), { ok: true })
    const tooLong = defaults.checkQuestion('x'.repeat(8001))
    assert.equal(tooLong.ok, false)
    if (!tooLong.ok) {
      assert.equal(tooLong.code, 'btw/too-long')
      assert.equal(tooLong.retryable, false)
      assert.match(tooLong.message, /8001/)
    }
    const custom = new LimitsGuard(limitsWith({ maxQuestionChars: 20 }))
    assert.deepEqual(custom.checkQuestion('x'.repeat(20)), { ok: true })
    assert.equal(custom.checkQuestion('x'.repeat(21)).ok, false)
  })

  it('acquire: 1 por sessão ⇒ a 2.ª recusa imediata com scope session; release devolve', () => {
    const guard = new LimitsGuard(limitsWith({ maxActivePerSession: 1 }))
    const first = guard.acquire('s1')
    assert.equal(first.ok, true)
    assert.equal(guard.activeCount('s1'), 1)
    assert.equal(guard.activeCount(), 1)
    const second = guard.acquire('s1')
    assert.equal(second.ok, false)
    if (!second.ok) {
      assert.equal(second.code, 'btw/busy')
      assert.equal(second.retryable, true)
      assert.equal(second.scope, 'session')
      assert.match(second.message, /in flight/)
    }
    assert.equal(guard.acquire('s2').ok, true, 'outra sessão não bloqueia')
    if (first.ok) first.release()
    assert.equal(guard.activeCount('s1'), 0)
    assert.equal(guard.acquire('s1').ok, true)
  })

  it('acquire: release é idempotente (2 chamadas liberam UM slot)', () => {
    const guard = new LimitsGuard(limitsWith({ maxActivePerSession: 1, maxActiveGlobal: 1 }))
    const slot = guard.acquire('s1')
    assert.equal(slot.ok, true)
    if (slot.ok) {
      slot.release()
      slot.release()
    }
    assert.equal(guard.activeCount(), 0)
    assert.equal(guard.activeCount('s1'), 0)
    const again = guard.acquire('s1')
    assert.equal(again.ok, true)
    if (again.ok) again.release()
  })

  it('acquire: global 2 com 3 sessões ⇒ a 3.ª recusa com scope global', () => {
    const guard = new LimitsGuard(limitsWith({ maxActivePerSession: 1, maxActiveGlobal: 2 }))
    const first = guard.acquire('s1')
    const second = guard.acquire('s2')
    assert.equal(first.ok, true)
    assert.equal(second.ok, true)
    const third = guard.acquire('s3')
    assert.equal(third.ok, false)
    if (!third.ok) {
      assert.equal(third.code, 'btw/busy')
      assert.equal(third.scope, 'global')
      assert.equal(third.retryable, true)
    }
    if (first.ok) first.release()
    assert.equal(guard.acquire('s3').ok, true)
    assert.equal(guard.activeCount(), 2)
  })

  it('maxActivePerSession 2: as duas cabem e a 3.ª recusa', () => {
    const guard = new LimitsGuard(limitsWith({ maxActivePerSession: 2 }))
    assert.equal(guard.acquire('s1').ok, true)
    assert.equal(guard.acquire('s1').ok, true)
    assert.equal(guard.activeCount('s1'), 2)
    const third = guard.acquire('s1')
    assert.equal(third.ok, false)
  })
})

describe('AnswerBudget: bytes UTF-8 e corte por code point', () => {
  it('10 bytes sobre "abcdef"+"ghijkl" ⇒ "abcdefghij" e truncated no 2.º push', () => {
    const budget = new AnswerBudget(10)
    assert.deepEqual(budget.push('abcdef'), { text: 'abcdef', truncated: false })
    assert.deepEqual(budget.push('ghijkl'), { text: 'ghij', truncated: true })
    assert.equal(budget.bytes, 10)
    assert.deepEqual(budget.push('x'), { text: '', truncated: true })
    assert.equal(budget.bytes, 10, 'bytes não crescem depois do teto')
  })

  it('5 bytes sobre "ééé" (2 bytes cada) ⇒ "éé" (nunca meio caractere)', () => {
    const budget = new AnswerBudget(5)
    const pushed = budget.push('ééé')
    assert.deepEqual(pushed, { text: 'éé', truncated: true })
    assert.equal(Buffer.byteLength(pushed.text, 'utf8'), 4)
    assert.equal(budget.bytes, 4)
  })

  it('1024 bytes com "a"×600 + "b"×600 ⇒ 600 + 424', () => {
    const budget = new AnswerBudget(1024)
    assert.equal(budget.push('a'.repeat(600)).text.length, 600)
    const second = budget.push('b'.repeat(600))
    assert.equal(second.text.length, 424)
    assert.equal(second.truncated, true)
    assert.equal(budget.bytes, 1024)
  })

  it('1025 bytes com "é"×600 ⇒ 512 caracteres (1024 bytes), sem quebrar code point', () => {
    const budget = new AnswerBudget(1025)
    const pushed = budget.push('é'.repeat(600))
    assert.equal(pushed.text, 'é'.repeat(512))
    assert.equal(pushed.truncated, true)
    assert.equal(budget.bytes, 1024)
    assert.equal(Array.from(pushed.text).length, 512)
  })

  it('delta vazio não consome; ajuste exato não trunca', () => {
    const budget = new AnswerBudget(2)
    assert.deepEqual(budget.push(''), { text: '', truncated: false })
    assert.deepEqual(budget.push('ab'), { text: 'ab', truncated: false })
    assert.deepEqual(budget.push('c'), { text: '', truncated: true })
    assert.equal(budget.bytes, 2)
  })

  it('construtor rejeita maxBytes inválido e push rejeita não-string', () => {
    assert.throws(() => new AnswerBudget(-1), /non-negative/)
    assert.throws(() => new AnswerBudget(Number.NaN), /non-negative/)
    const budget = new AnswerBudget(10)
    assert.throws(() => budget.push(42 as unknown as string), /string delta/)
  })
})

// ────────────────────────────────────────────────────────────────────────────
// Parte de mundo: limites via resolveConfig + orçamento no serviço
// ────────────────────────────────────────────────────────────────────────────

describe('limites no ask() (composeLight)', { skip: skipWorld }, () => {
  it('L1 pergunta: padrão 8000 ok / 8001 too-long; custom 20/21', async () => {
    await withWorld({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }] }, async (comp) => {
      const session = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, {}, { scheduler: clock, random: () => 0.5 })
      const ok = await drain(core.ask(session.id, 'x'.repeat(8000)))
      assertGrammar(ok)
      assert.equal(asDone(ok).exchange.answer, 'ok')
      singleError(await drain(core.ask(session.id, 'x'.repeat(8001))), 'btw/too-long', false)
      assert.equal(clock.pending(), 0)

      const custom = new BtwCore(comp.ctx, { limits: { maxQuestionChars: 20 } }, { scheduler: clock, random: () => 0.5 })
      assertGrammar(await drain(custom.ask(session.id, 'x'.repeat(20))))
      singleError(await drain(custom.ask(session.id, 'x'.repeat(21))), 'btw/too-long', false)
      assert.equal(clock.pending(), 0)
    })
  })

  it('L2 maxActivePerSession=1: 2.ª em voo ⇒ btw/busy imediato; done libera', async () => {
    const gate = openGate()
    await withWorld({
      script: [
        { blocks: [{ type: 'text', text: 'segura' }], gate: { afterChunks: 1, until: gate.until } },
        { blocks: [{ type: 'text', text: 'livre' }] },
      ],
    }, async (comp) => {
      const session = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, { limits: { maxActivePerSession: 1 } }, { scheduler: clock, random: () => 0.5 })
      const first = drain(core.ask(session.id, 'primeira'))
      await waitFor(() => comp.adapter.inFlight === 1, 'o 1.º stream chegar ao gate')
      assert.equal(core.isBusy(session.id), true)
      const busy = singleError(await drain(core.ask(session.id, 'segunda')), 'btw/busy', true)
      assert.match(busy.message, /in flight/)
      assert.equal(comp.adapter.calls.length, 1, 'btw/busy não chama o adaptador')
      gate.release()
      assert.equal(asDone(await first).exchange.answer, 'segura')
      await waitFor(() => core.activeCount() === 0, 'slot liberado após done')
      assert.equal(core.isBusy(session.id), false)
      assertGrammar(await drain(core.ask(session.id, 'terceira')))
      assert.equal(clock.pending(), 0)
    })
  })

  it('L2b maxActivePerSession=2: as duas rodam em paralelo', async () => {
    const gateA = openGate()
    const gateB = openGate()
    await withWorld({
      script: [
        { blocks: [{ type: 'text', text: 'A' }], gate: { afterChunks: 1, until: gateA.until } },
        { blocks: [{ type: 'text', text: 'B' }], gate: { afterChunks: 1, until: gateB.until } },
      ],
    }, async (comp) => {
      const session = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, { limits: { maxActivePerSession: 2 } }, { scheduler: clock, random: () => 0.5 })
      const first = drain(core.ask(session.id, 'um'))
      const second = drain(core.ask(session.id, 'dois'))
      await waitFor(() => comp.adapter.inFlight === 2, 'os dois streams em voo')
      assert.equal(core.activeCount(session.id), 2)
      gateA.release()
      gateB.release()
      const [chunksA, chunksB] = await Promise.all([first, second])
      assertGrammar(chunksA)
      assertGrammar(chunksB)
      assert.equal(core.activeCount(), 0)
      assert.equal(clock.pending(), 0)
    })
  })

  it('L3 maxActiveGlobal=2 com 3 sessões ⇒ a 3.ª busy; done libera', async () => {
    const gateA = openGate()
    const gateB = openGate()
    await withWorld({
      script: [
        { blocks: [{ type: 'text', text: 'A' }], gate: { afterChunks: 1, until: gateA.until } },
        { blocks: [{ type: 'text', text: 'B' }], gate: { afterChunks: 1, until: gateB.until } },
      ],
    }, async (comp) => {
      const sessionA = idleSession(comp)
      const sessionB = idleSession(comp)
      const sessionC = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, { limits: { maxActiveGlobal: 2 } }, { scheduler: clock, random: () => 0.5 })
      const first = drain(core.ask(sessionA.id, 'um'))
      const second = drain(core.ask(sessionB.id, 'dois'))
      await waitFor(() => comp.adapter.inFlight === 2, 'os dois streams em voo')
      singleError(await drain(core.ask(sessionC.id, 'tres')), 'btw/busy', true)
      assert.equal(comp.adapter.calls.length, 2)
      gateA.release()
      gateB.release()
      const [chunksA, chunksB] = await Promise.all([first, second])
      assertGrammar(chunksA)
      assertGrammar(chunksB)
      assert.equal(core.activeCount(), 0)
      assert.equal(clock.pending(), 0)
    })
  })

  it('L4a maxAnswerBytes 1024: "a"×600 + "b"×600 ⇒ answer 1024 bytes, degraded max-tokens, sinal abortado', async () => {
    await withWorld({
      script: [{ blocks: [{ type: 'text', text: 'a'.repeat(600) }, { type: 'text', text: 'b'.repeat(600) }] }],
    }, async (comp) => {
      const session = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, { limits: { maxAnswerBytes: 1024 } }, { scheduler: clock, random: () => 0.5 })
      const chunks = await drain(core.ask(session.id, 'q'))
      assertGrammar(chunks)
      assert.deepEqual(kindsOf(chunks), ['accepted', 'text-delta', 'text-delta', 'degraded', 'done'])
      const done = asDone(chunks)
      assert.equal(done.exchange.answer, 'a'.repeat(600) + 'b'.repeat(424))
      assert.equal(done.exchange.degraded, 'max-tokens')
      const degraded = chunks.find(chunk => chunk.kind === 'degraded') as DegradedChunk
      assert.equal(degraded.reason, 'max-tokens')
      const request = comp.adapter.calls[0]
      assert.equal(request?.signal?.aborted, true, 'o socket é abortado ao truncar')
      assert.equal(comp.adapter.inFlight, 0)
      assert.equal(clock.pending(), 0)
    })
  })

  it('L4b maxAnswerBytes 1025 com "é"×600 ⇒ 512 caracteres (code point inteiro)', async () => {
    await withWorld({
      script: [{ blocks: [{ type: 'text', text: 'é'.repeat(600) }] }],
    }, async (comp) => {
      const session = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, { limits: { maxAnswerBytes: 1025 } }, { scheduler: clock, random: () => 0.5 })
      const done = asDone(await drain(core.ask(session.id, 'q')))
      assert.equal(done.exchange.answer, 'é'.repeat(512))
      assert.equal(done.exchange.degraded, 'max-tokens')
      assert.equal(Array.from(done.exchange.answer).length, 512)
      assert.equal(clock.pending(), 0)
    })
  })

  it('L4c raciocínio também conta no orçamento', async () => {
    await withWorld({
      script: [{ blocks: [{ type: 'reasoning', text: 'r'.repeat(600) }, { type: 'text', text: 'x'.repeat(600) }] }],
    }, async (comp) => {
      const session = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, { limits: { maxAnswerBytes: 1024 } }, { scheduler: clock, random: () => 0.5 })
      const done = asDone(await drain(core.ask(session.id, 'q')))
      assert.equal(done.exchange.reasoning, 'r'.repeat(600))
      assert.equal(done.exchange.answer, 'x'.repeat(424))
      assert.equal(done.exchange.degraded, 'max-tokens')
      assert.equal(clock.pending(), 0)
    })
  })

  it('L5 slots liberados após done/error/abort/return cedo', async () => {
    await withWorld({
      script: [
        { blocks: [{ type: 'text', text: 'ok' }] },
        { blocks: [{ type: 'text', text: 'x' }], throwAfterChunks: { chunks: 1, code: 'AUTH', message: 'sem credencial' } },
        { hang: true, blocks: [{ type: 'text', text: 'pendura' }] },
      ],
    }, async (comp) => {
      const session = idleSession(comp)
      const clock = new FakeClock()
      const make = (): BtwCore => new BtwCore(comp.ctx, {}, { scheduler: clock, random: () => 0.5 })

      const done = make()
      assertGrammar(await drain(done.ask(session.id, 'q')))
      assert.equal(done.activeCount(), 0)

      const failed = make()
      assert.equal(asError(await drain(failed.ask(session.id, 'q'))).code, 'btw/provider')
      assert.equal(failed.activeCount(), 0)

      const aborted = make()
      const controller = new AbortController()
      const pending = drain(aborted.ask(session.id, 'q', { signal: controller.signal }))
      await waitFor(() => comp.adapter.inFlight === 1, 'o stream hang chegar')
      controller.abort()
      assert.equal(asError(await pending).code, 'btw/aborted')
      assert.equal(aborted.activeCount(), 0)

      const returned = make()
      const gen = returned.ask(session.id, 'q')
      const first = await gen.next()
      assert.equal(first.done, false)
      assert.equal(returned.activeCount(), 1)
      await gen.return(undefined)
      assert.equal(returned.activeCount(), 0)
      assert.equal(clock.pending(), 0)
    })
  })

  it('L6 resolveConfig parcial mantém os demais limites', async () => {
    await withWorld({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }] }, async (comp) => {
      const session = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, { limits: { maxQuestionChars: 20 } }, { scheduler: clock, random: () => 0.5 })
      assert.equal(core.config.limits.maxQuestionChars, 20)
      assert.equal(core.config.limits.maxAnswerBytes, DEFAULT_BTW_CONFIG.limits.maxAnswerBytes)
      assert.equal(core.config.limits.maxActivePerSession, DEFAULT_BTW_CONFIG.limits.maxActivePerSession)
      assert.equal(core.config.limits.maxActiveGlobal, DEFAULT_BTW_CONFIG.limits.maxActiveGlobal)
      assert.equal(core.config.limits.watchdogMs, DEFAULT_BTW_CONFIG.limits.watchdogMs)
      assertGrammar(await drain(core.ask(session.id, 'x'.repeat(20))))
      assert.equal(clock.pending(), 0)
    })
  })
})

/** Gate manual (substitui sleep nos casos de concorrência). */
interface Gate {
  readonly until: Promise<void>
  release(): void
}

/** Abre um gate já resolvível. */
function openGate(): Gate {
  let release: () => void = () => {}
  const until = new Promise<void>((resolve) => { release = resolve })
  return { until, release: () => { release() } }
}
