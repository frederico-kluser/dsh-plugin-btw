/**
 * Self-tests of `test/helpers/clock.ts` (F1-06): firing order, exact deadline,
 * abortable sleep, leak detection (`pending`), `untilPending` as the
 * non-polling barrier, and `timers()`.
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { FakeClock, type Scheduler } from '../../helpers/clock.ts'

describe('clock: FakeClock como Scheduler', () => {
  it('é compatível com a interface Scheduler', () => {
    const scheduler: Scheduler = new FakeClock()
    assert.equal(typeof scheduler.now, 'function')
    assert.equal(typeof scheduler.setTimeout, 'function')
    assert.equal(typeof scheduler.clearTimeout, 'function')
    assert.equal(typeof scheduler.sleep, 'function')
    assert.equal(scheduler.now(), 0)
  })

  it('dispara em ordem de vencimento', async () => {
    const clock = new FakeClock()
    const fired: string[] = []
    clock.setTimeout(() => fired.push('c'), 30)
    clock.setTimeout(() => fired.push('a'), 10)
    clock.setTimeout(() => fired.push('b'), 20)
    await clock.advance(30)
    assert.deepEqual(fired, ['a', 'b', 'c'])
    assert.equal(clock.now(), 30)
    assert.equal(clock.pending(), 0)
  })

  it('advance(ms-1) não dispara e advance(1) dispara no prazo exato', async () => {
    const clock = new FakeClock()
    let fired = 0
    clock.setTimeout(() => { fired += 1 }, 10)
    await clock.advance(9)
    assert.equal(fired, 0)
    assert.equal(clock.now(), 9)
    await clock.advance(1)
    assert.equal(fired, 1)
    assert.equal(clock.now(), 10)
  })

  it('sleep resolve true quando o prazo decorre', async () => {
    const clock = new FakeClock()
    let result: boolean | undefined
    const pending = clock.sleep(50).then((value) => { result = value })
    assert.equal(clock.pending(), 1)
    await clock.advance(50)
    await pending
    assert.equal(result, true)
    assert.equal(clock.pending(), 0)
  })

  it('sleep resolve false quando o signal aborta primeiro', async () => {
    const clock = new FakeClock()
    const controller = new AbortController()
    const pending = clock.sleep(50, controller.signal)
    controller.abort()
    assert.equal(await pending, false)
    assert.equal(clock.pending(), 0)
    await clock.advance(60)
    assert.equal(clock.pending(), 0)
  })

  it('sleep com signal já abortado resolve false sem registrar timer', async () => {
    const clock = new FakeClock()
    const controller = new AbortController()
    controller.abort()
    assert.equal(await clock.sleep(10, controller.signal), false)
    assert.equal(clock.pending(), 0)
  })

  it('clearTimeout remove o timer e zera pending()', async () => {
    const clock = new FakeClock()
    const handle = clock.setTimeout(() => { throw new Error('não deveria disparar') }, 10)
    assert.equal(clock.pending(), 1)
    clock.clearTimeout(handle)
    assert.equal(clock.pending(), 0)
    await clock.advance(10)
    assert.equal(clock.pending(), 0)
  })
})

describe('clock: untilPending e timers', () => {
  it('untilPending resolve exatamente quando o sleep é registrado', async () => {
    const clock = new FakeClock()
    let registered = false
    const waiting = clock.untilPending().then(() => { registered = true })
    await Promise.resolve()
    assert.equal(registered, false)
    const sleeper = clock.sleep(100)
    await waiting
    assert.equal(registered, true)
    assert.deepEqual(clock.timers(), [{ at: 100, ms: 100 }])
    await clock.advance(100)
    assert.equal(await sleeper, true)
  })

  it('untilPending(n) espera n timers vivos', async () => {
    const clock = new FakeClock()
    let resolved = false
    const waiting = clock.untilPending(2).then(() => { resolved = true })
    clock.setTimeout(() => {}, 5)
    await Promise.resolve()
    assert.equal(resolved, false)
    clock.setTimeout(() => {}, 10)
    await waiting
    assert.equal(resolved, true)
  })

  it('timers() ordena por prazo e ignora timers já disparados', async () => {
    const clock = new FakeClock()
    clock.setTimeout(() => {}, 20)
    clock.setTimeout(() => {}, 5)
    assert.deepEqual(clock.timers(), [{ at: 5, ms: 5 }, { at: 20, ms: 20 }])
    await clock.advance(10)
    assert.deepEqual(clock.timers(), [{ at: 20, ms: 20 }])
  })

  it('dispara timers encadeados registrados dentro do callback', async () => {
    const clock = new FakeClock()
    const fired: number[] = []
    clock.setTimeout(() => {
      fired.push(clock.now())
      clock.setTimeout(() => fired.push(clock.now()), 5)
    }, 10)
    await clock.advance(100)
    assert.deepEqual(fired, [10, 15])
    assert.equal(clock.now(), 100)
  })

  it('advance drena microtarefas: um await dentro do callback roda antes da asserção', async () => {
    const clock = new FakeClock()
    let value = 'pendente'
    clock.setTimeout(() => { void Promise.resolve().then(() => { value = 'pronto' }) }, 1)
    await clock.advance(1)
    assert.equal(value, 'pronto')
  })

  it('recusa durações inválidas', async () => {
    const clock = new FakeClock()
    await assert.rejects(clock.advance(-1), /non-negative finite duration/)
    await assert.rejects(clock.advance(Number.NaN), /non-negative finite duration/)
    assert.throws(() => clock.setTimeout(() => {}, -1), /non-negative finite delay/)
    await assert.rejects(clock.untilPending(0), /positive integer/)
  })
})
