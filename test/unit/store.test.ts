/**
 * F3-01 — store do fio lateral (`BtwThreadStore`): os **14** casos nomeados no
 * PASSO 5 do ROADMAP. Sem DSH, sem Cordis, sem `sleep` e sem leitura direta
 * do relógio (relógio injetado); cada caso usa um store NOVO.
 *
 * O store é a fonte única de R7 (anel de 20 + follow-up só no sufixo), R6
 * (efêmero; `none` zera a retenção) e N5 (isolamento estrito por sessão).
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BtwThreadStore,
  createThreadStore,
  DEFAULT_THREAD_CAPS,
  type ThreadPersistencePort,
  type ThreadStoreCaps,
  type ThreadStoreOptions,
} from '../../src/host/store.ts'
import { resolveConfig } from '../../src/shared/config.ts'
import type { BtwConfig } from '../../src/shared/config.ts'
import type { BtwExchange } from '../../src/shared/wire.ts'

/** Troca de fábrica (JSON puro; sobrescrita por caso). */
function exchange(id: string, overrides: Partial<BtwExchange> = {}): BtwExchange {
  return {
    id,
    question: `q-${id}`,
    answer: `a-${id}`,
    at: '2026-12-04T00:00:00.000Z',
    openTurn: false,
    ...overrides,
  }
}

/** Manivela do relógio injetado (avanço explícito, nunca `sleep`). */
interface TestClock {
  now(): number
  advance(ms: number): void
}

/** Mundo de teste: store novo, config reativa e relógio controlado. */
interface StoreWorld {
  readonly store: BtwThreadStore
  readonly clock: TestClock
  /** Troca a config do store (leitura reativa a cada operação). */
  configure(partial: Parameters<typeof resolveConfig>[0]): void
  /** Fixed config atual (para asserções). */
  config(): BtwConfig
  /** `begin` + `commit` em um passo (o caminho de produção do `ask`). */
  push(sessionId: string, value: BtwExchange): boolean
  /** Ids da lista, na ordem. */
  ids(sessionId: string): string[]
}

/**
 * Cria o mundo de teste.
 * @param initialConfig - config inicial (resolvida por `resolveConfig`).
 * @param extra - opções extras do store (persistence, caps, memoryTtlMs, warn).
 */
function makeStore(
  initialConfig: Parameters<typeof resolveConfig>[0] = {},
  extra: Partial<Omit<ThreadStoreOptions, 'getConfig' | 'clock'>> = {},
): StoreWorld {
  let config = resolveConfig(initialConfig)
  let current = 1_000
  const clock: TestClock = {
    now: () => current,
    advance: (ms) => { current += ms },
  }
  const store = createThreadStore({ getConfig: () => config, clock, ...extra })
  return {
    store,
    clock,
    configure(partial) { config = resolveConfig(partial) },
    config: () => config,
    push(sessionId, value) {
      store.begin(sessionId, value.id)
      return store.commit(sessionId, value)
    },
    ids: (sessionId) => store.list(sessionId).map(entry => entry.id),
  }
}

/** Porta de persistência falsa e observável (nunca toca o FS). */
class FakePersistence implements ThreadPersistencePort {
  readonly stored = new Map<string, BtwExchange[]>()
  readonly saves: { readonly sessionId: string; readonly exchanges: readonly BtwExchange[] }[] = []
  readonly removes: string[] = []
  degraded = false
  disposed = 0

  async loadAll(): Promise<ReadonlyMap<string, readonly BtwExchange[]>> {
    return new Map([...this.stored].map(([sessionId, exchanges]) => [sessionId, [...exchanges]]))
  }

  async save(sessionId: string, exchanges: readonly BtwExchange[]): Promise<void> {
    this.saves.push({ sessionId, exchanges: [...exchanges] })
  }

  async remove(sessionId: string): Promise<void> {
    this.removes.push(sessionId)
    this.stored.delete(sessionId)
  }

  async purge(): Promise<{ removedRecords: number; removedFiles: number }> {
    return { removedRecords: 0, removedFiles: 0 }
  }

  async dispose(): Promise<void> {
    this.disposed += 1
  }
}

describe('BtwThreadStore (F3-01)', () => {
  test('ring drops the oldest on the 21st commit', () => {
    const world = makeStore()
    for (let index = 1; index <= 21; index += 1) {
      assert.equal(world.push('s1', exchange(`e${index}`)), true)
    }
    const ring = world.store.list('s1')
    assert.equal(ring.length, 20)
    assert.deepEqual(world.ids('s1'), Array.from({ length: 20 }, (_, index) => `e${index + 2}`))
    assert.equal(world.store.last('s1')?.id, 'e21')
  })

  test('ring size follows config at the next commit', () => {
    const world = makeStore()
    for (let index = 1; index <= 5; index += 1) world.push('s1', exchange(`e${index}`))
    assert.equal(world.store.list('s1').length, 5)
    world.configure({ history: { maxExchanges: 2 } })
    world.push('s1', exchange('e6'))
    assert.deepEqual(world.ids('s1'), ['e5', 'e6'])
  })

  test('clear empties the thread and invalidates in-flight asks', () => {
    const world = makeStore()
    world.push('s1', exchange('e1'))
    world.push('s1', exchange('e2'))
    // `ask` em voo: `begin` fixou a época antes do `clear`.
    world.store.begin('s1', 'inflight')
    world.store.clear('s1')
    assert.deepEqual(world.store.list('s1'), [])
    assert.equal(world.store.last('s1'), undefined)
    // A troca que termina depois do `clear` NÃO ressuscita no anel.
    assert.equal(world.store.commit('s1', exchange('inflight')), false)
    assert.deepEqual(world.store.list('s1'), [])
    // Um `ask` NOVO (novo `begin`) volta a entrar normalmente.
    assert.equal(world.push('s1', exchange('e3')), true)
    assert.deepEqual(world.ids('s1'), ['e3'])
    // `clear` de sessão desconhecida é no-op (não cria estado).
    world.store.clear('ghost')
    assert.deepEqual(world.store.list('ghost'), [])
  })

  test('two sessions never share exchanges', () => {
    const world = makeStore()
    world.push('A', exchange('a1'))
    world.push('B', exchange('b1'))
    world.push('A', exchange('a2'))
    assert.deepEqual(world.ids('A'), ['a1', 'a2'])
    assert.deepEqual(world.ids('B'), ['b1'])
    world.store.clear('A')
    assert.deepEqual(world.ids('A'), [])
    assert.deepEqual(world.ids('B'), ['b1'], 'clear(A) não pode tocar B')
  })

  test('none mode retains nothing and returns empty snapshots', () => {
    const world = makeStore({ persistence: 'none' })
    assert.equal(world.store.effectiveMode(), 'none')
    world.store.begin('s1', 'e1')
    assert.equal(world.store.commit('s1', exchange('e1')), false)
    assert.deepEqual(world.store.list('s1'), [])
    assert.equal(world.store.last('s1'), undefined)
  })

  test('last returns the newest exchange', () => {
    const world = makeStore()
    assert.equal(world.store.last('s1'), undefined)
    world.push('s1', exchange('e1'))
    world.push('s1', exchange('e2'))
    assert.equal(world.store.last('s1')?.id, 'e2')
    assert.equal(world.store.last('other'), undefined)
  })

  test('reasoning is truncated and total memory is capped (LRU session evicted first)', () => {
    // Teto total 70: cada troca ocupa 2 (pergunta) + 20 (resposta) + 20 (razão
    // truncada) = 42 ⇒ duas sessões (84) estouram; a LRU (A) sai primeiro.
    const world = makeStore({}, {
      caps: { maxReasoningChars: 20, maxTotalChars: 70 },
    })
    const longReasoning = 'r'.repeat(500)
    world.push('A', exchange('a1', { question: 'qa', answer: 'a'.repeat(20), reasoning: longReasoning }))
    world.push('B', exchange('b1', { question: 'qb', answer: 'b'.repeat(20), reasoning: longReasoning }))
    assert.deepEqual(world.ids('A'), [], 'a sessão LRU deveria ter sido evictada')
    assert.deepEqual(world.ids('B'), ['b1'])
    const stored = world.store.list('B')[0]
    assert.ok(stored !== undefined)
    assert.match(stored.reasoning ?? '', /…\[truncated\]$/)
    assert.ok((stored.reasoning ?? '').length <= 20)
    // Com UMA sessão só, o excedente corta as trocas mais antigas (não a sessão).
    const single = makeStore({}, { caps: { maxTotalChars: 50 } })
    single.push('S', exchange('e1', { question: 'q', answer: 'x'.repeat(40) }))
    single.push('S', exchange('e2', { question: 'q', answer: 'y'.repeat(40) }))
    assert.deepEqual(single.ids('S'), ['e2'], 'a troca mais antiga sai primeiro')
  })

  test('memory ttl drops idle sessions lazily', () => {
    const world = makeStore({}, { memoryTtlMs: 1_000 })
    world.push('s1', exchange('e1'))
    world.clock.advance(999)
    assert.deepEqual(world.ids('s1'), ['e1'])
    world.clock.advance(2)
    assert.deepEqual(world.ids('s1'), [], 'TTL vencido descarta no próximo acesso')
    // Não ressuscita: o estado foi descartado (não só escondido).
    assert.deepEqual(world.ids('s1'), [])
  })

  test('stored exchanges are frozen deep copies', () => {
    const world = makeStore()
    const source = exchange('e1', {
      reasoning: 'pensando',
      usage: {
        inputTokens: 1,
        cacheReadTokens: 2,
        cacheWriteTokens: 0,
        outputTokens: 3,
        cacheHitRatio: 0.5,
        costUsd: null,
      },
    })
    world.store.begin('s1', 'e1')
    assert.equal(world.store.commit('s1', source), true)
    // A fonte continua mutável; o store guardou cópia profunda congelada.
    const mutable = source as unknown as {
      question: string
      usage: { inputTokens: number }
    }
    mutable.question = 'mutado'
    mutable.usage.inputTokens = 999
    const snapshot = world.store.list('s1')
    assert.ok(Object.isFrozen(snapshot), 'a lista devolvida é congelada')
    const stored = snapshot[0]
    assert.ok(stored !== undefined)
    assert.ok(Object.isFrozen(stored), 'a troca guardada é congelada')
    assert.ok(Object.isFrozen(stored.usage), 'o usage é congelado em profundidade')
    assert.equal(stored.question, 'q-e1')
    assert.equal(stored.usage?.inputTokens, 1)
    assert.throws(() => { (snapshot as BtwExchange[]).push(exchange('x')) }, TypeError)
  })

  test('ready merges persisted threads and respects the ring max', async () => {
    const port = new FakePersistence()
    port.stored.set('s1', Array.from({ length: 25 }, (_, index) => exchange(`e${index + 1}`)))
    port.stored.set('s2', [exchange('only')])
    const world = makeStore({ persistence: 'private-jsonl' }, { persistence: port })
    await world.store.ready
    assert.equal(world.store.effectiveMode(), 'private-jsonl')
    assert.deepEqual(world.ids('s1'), Array.from({ length: 20 }, (_, index) => `e${index + 6}`))
    assert.deepEqual(world.ids('s2'), ['only'])
    // A hidratação não grava de volta sozinha.
    assert.equal(port.saves.length, 0)
  })

  test('commit writes through and a degraded port is ignored with one warning', async () => {
    const port = new FakePersistence()
    const warns: string[] = []
    const world = makeStore({ persistence: 'private-jsonl' }, {
      persistence: port,
      warn: (line) => { warns.push(line) },
    })
    await world.store.ready
    assert.equal(world.push('s1', exchange('e1')), true)
    await world.store.flush()
    assert.equal(port.saves.length, 1)
    assert.equal(port.saves[0]?.sessionId, 's1')
    assert.deepEqual(port.saves[0]?.exchanges.map(entry => entry.id), ['e1'])
    // Porta degradada: o store continua em memória (commit verdadeiro) e NÃO
    // grava; um ÚNICO aviso é emitido e o modo efetivo vira `memory`.
    port.degraded = true
    assert.equal(world.push('s1', exchange('e2')), true)
    await world.store.flush()
    assert.equal(port.saves.length, 1, 'porta degradada não recebe mais escrita')
    assert.deepEqual(world.ids('s1'), ['e1', 'e2'])
    assert.equal(world.store.effectiveMode(), 'memory')
    assert.equal(warns.length, 1, `avisos: ${warns.join(' | ')}`)
    assert.match(warns[0] ?? '', /private-jsonl|memory/i)
  })

  test('dropSession deletes in memory mode and keeps in private-jsonl mode', async () => {
    const memory = makeStore()
    memory.push('s1', exchange('e1'))
    memory.store.dropSession('s1')
    assert.deepEqual(memory.store.list('s1'), [])

    const port = new FakePersistence()
    const jsonl = makeStore({ persistence: 'private-jsonl' }, { persistence: port })
    await jsonl.store.ready
    jsonl.push('s1', exchange('e1'))
    await jsonl.store.flush()
    jsonl.store.dropSession('s1')
    assert.deepEqual(jsonl.ids('s1'), ['e1'], 'private-jsonl mantém (a persistência é o ponto)')
  })

  test('abandon discards the pending exchange', () => {
    const world = makeStore()
    world.store.begin('s1', 'pending')
    world.store.abandon('s1', 'pending')
    assert.equal(world.store.commit('s1', exchange('pending')), false)
    assert.deepEqual(world.store.list('s1'), [])
    // `abandon` de id/sessão desconhecida é no-op (nunca lança).
    world.store.abandon('ghost', 'nada')
  })

  test('commit is refused for an id that was never begun', () => {
    const world = makeStore()
    assert.equal(world.store.commit('s1', exchange('e1')), false)
    assert.deepEqual(world.store.list('s1'), [])
    // Um `begin` de OUTRO id não autoriza este `commit`.
    world.store.begin('s1', 'e2')
    assert.equal(world.store.commit('s1', exchange('e1')), false)
    assert.equal(world.store.commit('s1', exchange('e2')), true)
    assert.deepEqual(world.ids('s1'), ['e2'])
  })

  test('defaults and factory surface', () => {
    assert.deepEqual(DEFAULT_THREAD_CAPS, { maxSessions: 64, maxTotalChars: 16 * 1024 * 1024, maxReasoningChars: 32_768 })
    const world = makeStore()
    assert.ok(world.store instanceof BtwThreadStore)
    assert.equal(typeof world.store.list, 'function')
    assert.equal(typeof world.store.clear, 'function')
    assert.equal(world.store.snapshot('nada'), world.store.snapshot('nada'))
    // Sem porta de persistência o modo `private-jsonl` degrada para `memory`
    // com UM aviso (e nunca escreve).
    const warns: string[] = []
    const degraded = makeStore({ persistence: 'private-jsonl' }, { warn: (line) => { warns.push(line) } })
    assert.equal(degraded.store.effectiveMode(), 'memory')
    assert.equal(degraded.store.effectiveMode(), 'memory')
    assert.equal(warns.length, 1)
    assert.equal(degraded.push('s1', exchange('e1')), true)
  })
})
