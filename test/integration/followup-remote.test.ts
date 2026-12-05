/**
 * F3-01 — Remote `status`/`list`/`clear` com o fio REAL em memória (sem DSH):
 * `status` devolve `history.max` e `promotionDelivery` (aditivos, F3-01), a
 * `persistence` reportada é a **efetiva** (degradação do `private-jsonl` vira
 * `memory`) e `list`/`clear` de sessão desconhecida são `[]`/no-op.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBtwRemoteApi } from '../../src/host/remote.ts'
import type { BtwCorePort, BtwRemoteApi } from '../../src/host/remote.ts'
import { createThreadStore } from '../../src/host/store.ts'
import type { BtwThreadStore } from '../../src/host/store.ts'
import { resolveConfig } from '../../src/shared/config.ts'
import type { DeepPartial, BtwConfig } from '../../src/shared/config.ts'
import type { BtwErrorDetails } from '../../src/shared/errors.ts'
import type { BtwExchange } from '../../src/shared/wire.ts'

/** Erro de fio que o `fail` injetado lança (espelha o `RemoteError` do DSH). */
class FakeRemoteFailure extends Error {
  readonly code: string
  readonly details: BtwErrorDetails

  constructor(code: string, message: string, details: BtwErrorDetails) {
    super(message)
    this.name = 'RemoteError'
    this.code = code
    this.details = details
  }
}

/** Config observável do núcleo falso (subconjunto do `BtwCorePort`). */
interface FakeCoreConfig {
  readonly enabled?: boolean
  readonly persistence?: BtwConfig['persistence']
  readonly history?: { readonly maxExchanges: number }
  readonly promotion?: { readonly delivery: 'parent' | 'caller' }
}

/** Núcleo falso mínimo (o foco é `status`/`list`/`clear`). */
function fakeCore(overrides: FakeCoreConfig = {}): BtwCorePort {
  return {
    async *ask() { /* sem transporte neste teste */ },
    isBusy: () => false,
    compat: 'ok',
    config: {
      enabled: overrides.enabled ?? true,
      persistence: overrides.persistence ?? 'memory',
      ...overrides.history === undefined ? {} : { history: overrides.history },
      ...overrides.promotion === undefined ? {} : { promotion: overrides.promotion },
    },
  }
}

/** Troca de fábrica. */
function exchange(id: string): BtwExchange {
  return { id, question: `q-${id}`, answer: `a-${id}`, at: '2026-12-04T00:00:00.000Z', openTurn: false }
}

/** Mundo do teste: store REAL + núcleo falso + API do Remote. */
interface Harness {
  readonly api: BtwRemoteApi
  readonly store: BtwThreadStore
  readonly warns: string[]
}

/**
 * Monta a API do Remote.
 * @param config - config efetiva do store (`resolveConfig`).
 * @param core - overrides do núcleo falso.
 */
function harness(config: DeepPartial<BtwConfig> = {}, core: FakeCoreConfig = {}): Harness {
  const resolved = resolveConfig(config)
  const warns: string[] = []
  const store = createThreadStore({ getConfig: () => resolved, warn: (line) => { warns.push(line) } })
  const api = createBtwRemoteApi({
    core: fakeCore(core),
    thread: store,
    fail: (code, message, details) => { throw new FakeRemoteFailure(code, message, details) },
    log: () => {},
  })
  return { api, store, warns }
}

/** `true` quando o valor é uma `Promise` rejeitada com o código `btw/*` dado. */
async function rejection(promise: Promise<unknown>): Promise<FakeRemoteFailure> {
  try {
    await promise
  } catch (error) {
    assert.ok(error instanceof FakeRemoteFailure, 'esperava o erro de fio injetado')
    return error
  }
  assert.fail('esperava rejeição do Remote')
}

test('F3-01 status: history.max=20 e promotionDelivery=parent por padrão', async () => {
  const { api, warns } = harness()
  assert.deepEqual(await api.status('S1'), {
    enabled: true,
    compat: 'ok',
    busy: false,
    persistence: 'memory',
    promotion: 'unavailable',
    history: { max: 20 },
    promotionDelivery: 'parent',
  })
  assert.deepEqual(warns, [])
})

test('F3-01 status: usa history/promotion do núcleo quando presentes', async () => {
  const { api } = harness({}, {
    history: { maxExchanges: 5 },
    promotion: { delivery: 'caller' },
  })
  const status = await api.status('S1')
  assert.equal(status.history?.max, 5)
  assert.equal(status.promotionDelivery, 'caller')
})

test('F3-01 status: persistence efetiva (private-jsonl sem porta degrada p/ memory)', async () => {
  const { api, warns } = harness({ persistence: 'private-jsonl' }, { persistence: 'private-jsonl' })
  const status = await api.status('S1')
  assert.equal(status.persistence, 'memory', 'sem porta de persistência o modo efetivo é memory')
  assert.equal(warns.length, 1, 'a degradação avisa UMA vez')
  assert.match(warns[0] ?? '', /private-jsonl/)
  // nova consulta não duplica o aviso
  await api.status('S1')
  assert.equal(warns.length, 1)
})

test('F3-01 list/clear: fio real, cópia e sessão desconhecida = [] / no-op', async () => {
  const { api, store } = harness()
  // Sessão desconhecida: `[]` e `clear` é no-op (nem lança).
  assert.deepEqual(await api.list('ghost'), [])
  await api.clear('ghost')
  assert.deepEqual(await api.list('ghost'), [])

  // Duas trocas confirmadas em S1 entram no fio.
  for (const id of ['e1', 'e2']) {
    store.begin('S1', id)
    assert.equal(store.commit('S1', exchange(id)), true)
  }
  const listed = await api.list('S1')
  assert.deepEqual(listed.map(entry => entry.id), ['e1', 'e2'])
  assert.deepEqual(await api.list('S2'), [], 'list é estritamente por sessão')
  listed.push(exchange('mutacao'))
  assert.equal((await api.list('S1')).length, 2, 'list devolve cópia')

  // `clear` esvazia o fio da sessão pedida.
  await api.clear('S1')
  assert.deepEqual(await api.list('S1'), [])
})

test('F3-01 status rejeita sessionId fora do fio com btw/invalid-request', async () => {
  const { api } = harness()
  const error = await rejection(api.status(''))
  assert.equal(error.code, 'btw/invalid-request')
})
