/**
 * Suíte do compat do cliente (F2-02, PASSO 8): o `probeClient` detecta
 * ausência/forma dos cinco serviços e o `createWarner` emite no máximo uma
 * linha `[dsh-btw] …` por montagem.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BASE_SERVICES,
  LATE_SERVICES,
  createWarner,
  isComplete,
  probeClient,
} from '../../src/client/compat.ts'
import type { BtwClientServices } from '../../src/client/compat.ts'

/** Serviços bem formados (o cliente saudável do alpha.3). */
function fullServices(): Record<string, unknown> {
  return {
    remote: { $mount: async (): Promise<() => Promise<void>> => async () => {} },
    slots: { inject: () => () => {}, register: () => () => {} },
    locale: { register: () => () => {}, bind: () => (key: string) => key },
    sessions: {
      subagentAddress: () => undefined,
      list: {
        getSnapshot: () => ({ ids: [] as string[], phase: 'ready' }),
        subscribe: () => () => {},
      },
    },
    inputTriggers: { registerSource: () => () => {} },
  }
}

/** Contexto mínimo com `ctx.get` sobre um mapa de serviços. */
function ctxWith(services: Record<string, unknown>): unknown {
  return { get: (name: string) => services[name] }
}

test('serviço ausente entra em missing e não em services', () => {
  const services = fullServices()
  delete services['inputTriggers']
  const probe = probeClient(ctxWith(services))
  assert.deepEqual(probe.missing, ['inputTriggers'])
  assert.equal(probe.services.inputTriggers, undefined)
  assert.deepEqual(probe.malformed, [])
  assert.equal(isComplete(probe), false)
})

test('serviço presente sem a função esperada é malformed e fica fora de services', async (t) => {
  const cases: { name: string; service: string; member: string }[] = [
    { name: 'remote.$mount', service: 'remote', member: '$mount' },
    { name: 'slots.inject', service: 'slots', member: 'inject' },
    { name: 'slots.register', service: 'slots', member: 'register' },
    { name: 'locale.register', service: 'locale', member: 'register' },
    { name: 'locale.bind', service: 'locale', member: 'bind' },
    { name: 'inputTriggers.registerSource', service: 'inputTriggers', member: 'registerSource' },
  ]
  for (const item of cases) {
    const services = fullServices()
    const target = services[item.service] as Record<string, unknown>
    delete target[item.member]
    const probe = probeClient(ctxWith(services))
    await t.test(item.name, () => {
      assert.ok(probe.malformed.includes(item.name), `malformed deve citar ${item.name}: ${probe.malformed.join(', ')}`)
      assert.equal(probe.services[item.service as keyof BtwClientServices], undefined)
      assert.equal(isComplete(probe), false)
    })
  }
})

test('sessions sem subagentAddress/list gera só warnings (o serviço continua)', () => {
  const services = fullServices()
  services['sessions'] = {}
  const probe = probeClient(ctxWith(services))
  assert.deepEqual(probe.malformed, [])
  assert.ok(probe.warnings.includes('sessions.subagentAddress'))
  assert.ok(probe.warnings.includes('sessions.list'))
  assert.notEqual(probe.services.sessions, undefined)
  assert.equal(isComplete(probe), true, 'sessões sem os opcionais ainda completam os 5 serviços')
})

test('isComplete só com os CINCO serviços bem formados', () => {
  const complete = probeClient(ctxWith(fullServices()))
  assert.equal(isComplete(complete), true)
  assert.deepEqual(BASE_SERVICES, ['remote', 'slots', 'locale'])
  assert.deepEqual(LATE_SERVICES, ['sessions', 'inputTriggers'])
  for (const name of LATE_SERVICES) {
    const services = fullServices()
    delete services[name]
    assert.equal(isComplete(probeClient(ctxWith(services))), false, `sem ${name}`)
  }
  const malformed = fullServices()
  ;(malformed['remote'] as Record<string, unknown>)['$mount'] = 42
  assert.equal(isComplete(probeClient(ctxWith(malformed))), false, 'forma errada não completa')
})

test('ctx nulo/primitivo/getter que lança vira tudo em missing, sem lançar', () => {
  for (const ctx of [null, undefined, 42, 'texto', true]) {
    const probe = probeClient(ctx)
    assert.deepEqual(probe.missing, [...BASE_SERVICES, ...LATE_SERVICES])
    assert.deepEqual(probe.malformed, [])
    assert.deepEqual(probe.services, {})
  }
  const throwing = { get(): unknown { throw new Error('cannot get property "remote" without inject') } }
  const probe = probeClient(throwing)
  assert.deepEqual(probe.missing, [...BASE_SERVICES, ...LATE_SERVICES])
  assert.doesNotThrow(() => probeClient({ get: undefined }))
})

test('createWarner emite 1 linha [dsh-btw] mesmo chamado 3 vezes', () => {
  const lines: string[] = []
  const warn = createWarner((line) => { lines.push(line) })
  warn('primeiro')
  warn('segundo')
  warn('terceiro')
  assert.deepEqual(lines, ['[dsh-btw] primeiro'])
})

test('createWarner engole um sink que lança', () => {
  const warn = createWarner(() => { throw new Error('sink quebrado') })
  assert.doesNotThrow(() => warn('qualquer'))
})
