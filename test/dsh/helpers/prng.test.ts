/**
 * Self-tests of `test/helpers/prng.ts` (F1-06): determinism, bounds, mean over
 * 10 000 draws, independent forks, and the single shared `mulberry32` (the
 * canonical copy lives in `test/helpers/gen-history.ts`, F1-02).
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createPrng, mulberry32, seedFromEnv } from '../../helpers/prng.ts'
import { mulberry32 as genHistoryMulberry32 } from '../../helpers/gen-history.ts'

describe('prng: determinismo e compartilhamento', () => {
  it('a mesma semente devolve a mesma sequência e sementes diferentes divergem', () => {
    const first = createPrng(7)
    const second = createPrng(7)
    const other = createPrng(8)
    const sequence = [first.next(), first.next(), first.next()]
    assert.deepEqual([second.next(), second.next(), second.next()], sequence)
    assert.notDeepEqual([other.next(), other.next(), other.next()], sequence)
  })

  it('createPrng usa exatamente o mulberry32 de gen-history.ts (5 primeiras saídas de seed=1)', () => {
    const reference = mulberry32(1)
    const expected = [reference(), reference(), reference(), reference(), reference()]
    const prng = createPrng(1)
    assert.deepEqual([prng.next(), prng.next(), prng.next(), prng.next(), prng.next()], expected)
    const canonical = genHistoryMulberry32(1)
    assert.deepEqual([canonical(), canonical(), canonical(), canonical(), canonical()], expected)
  })

  it('next() fica em [0, 1)', () => {
    const prng = createPrng(123)
    for (let index = 0; index < 10_000; index += 1) {
      const value = prng.next()
      assert.ok(value >= 0 && value < 1, `saída fora de [0, 1): ${String(value)}`)
    }
  })
})

describe('prng: int, pick e bool', () => {
  it('int respeita o limite exclusive', () => {
    const prng = createPrng(99)
    const seen = new Set<number>()
    for (let index = 0; index < 10_000; index += 1) {
      const value = prng.int(4)
      assert.ok(Number.isInteger(value) && value >= 0 && value < 4, `int(4) fora do limite: ${String(value)}`)
      seen.add(value)
    }
    assert.deepEqual([...seen].sort(), [0, 1, 2, 3])
    assert.equal(prng.int(1), 0)
    assert.throws(() => prng.int(0), /positive safe integer/)
    assert.throws(() => prng.int(-1), /positive safe integer/)
  })

  it('pick só devolve elementos do array e recusa o vazio', () => {
    const prng = createPrng(5)
    const values = ['a', 'b', 'c'] as const
    for (let index = 0; index < 100; index += 1) assert.ok(values.includes(prng.pick(values)))
    assert.throws(() => prng.pick([] as readonly string[]), /non-empty/)
  })

  it('bool respeita a probabilidade e recusa p inválido', () => {
    const prng = createPrng(11)
    let trues = 0
    for (let index = 0; index < 10_000; index += 1) if (prng.bool(0.25)) trues += 1
    assert.ok(Math.abs(trues / 10_000 - 0.25) < 0.02, `bool(0.25) deu ${String(trues / 10_000)}`)
    assert.equal(createPrng(3).bool(0), false)
    assert.equal(createPrng(3).bool(1), true)
    assert.throws(() => createPrng(3).bool(1.5), /probability/)
  })

  it('a média de 10 000 sorteios fica em 0,5 ± 0,02', () => {
    const prng = createPrng(2026)
    let sum = 0
    for (let index = 0; index < 10_000; index += 1) sum += prng.next()
    const mean = sum / 10_000
    assert.ok(Math.abs(mean - 0.5) < 0.02, `média fora da faixa: ${String(mean)}`)
  })
})

describe('prng: fork e seedFromEnv', () => {
  it('fork é determinístico e independente do fluxo do pai', () => {
    const parent = createPrng(42)
    const first = parent.next()
    const forked = parent.fork('caso-a')
    const second = parent.next()
    const forkedValues = [forked.next(), forked.next(), forked.next()]

    const replayParent = createPrng(42)
    assert.equal(replayParent.next(), first)
    const replayFork = replayParent.fork('caso-a')
    assert.equal(replayParent.next(), second)
    assert.deepEqual([replayFork.next(), replayFork.next(), replayFork.next()], forkedValues)

    const otherFork = createPrng(42).fork('caso-b')
    assert.notDeepEqual([otherFork.next(), otherFork.next(), otherFork.next()], forkedValues)
  })

  it('seedFromEnv lê BTW_SEED e valida o valor', () => {
    const previous = process.env['BTW_SEED']
    try {
      delete process.env['BTW_SEED']
      assert.equal(seedFromEnv(), 20261204)
      process.env['BTW_SEED'] = '1234'
      assert.equal(seedFromEnv(), 1234)
      process.env['BTW_SEED'] = '   '
      assert.equal(seedFromEnv(), 20261204)
      process.env['BTW_SEED'] = 'not-a-number'
      assert.throws(() => seedFromEnv(), /integer seed/)
      delete process.env['BTW_SEED']
      assert.equal(seedFromEnv(), 20261204)
      assert.equal(seedFromEnv('BTW_SEED', 9), 9)
    } finally {
      if (previous === undefined) delete process.env['BTW_SEED']
      else process.env['BTW_SEED'] = previous
    }
  })
})
