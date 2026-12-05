/**
 * test/e2e/mock-log.test.ts — testes OFFLINE da lib do log do LLM falso (F2-08).
 *
 * Funções PURAS de `scripts/e2e/lib/btw-mock.mjs` sobre arrays sintéticos
 * (esquema de `docs/ENVIRONMENT.md` §8.5): filtros por `purpose`, `abortedOf`,
 * `prefixOk` (prova de prefixo byte-a-byte do R3), `settled` (nenhum pedido
 * vivo antes do `S0`) e `lastParentRequest`.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  abortedOf,
  auxRequests,
  eventKinds,
  lastParentRequest,
  lastSideRequest,
  parentRequests,
  prefixOk,
  settled,
  sideRequests,
  terminalOf,
} from '../../scripts/e2e/lib/btw-mock.mjs'

/** Pedido do mock (linha `event:"request"`). */
function request(n: number, purpose: string | null, extra: Record<string, unknown> = {}) {
  return {
    event: 'request',
    n,
    at: n,
    purpose,
    provider: 'e2e-mock',
    model: 'e2e-mock',
    hasSessionId: false,
    reasoningEffort: 'off',
    maxTokens: 1536,
    toolCount: 2,
    toolsSha: 'aaaa',
    hasSystem: true,
    messageCount: 1,
    messageShas: ['s1'],
    lastRole: 'user',
    lastUserText: 'oi',
    sentinel: null,
    ...extra,
  }
}

/** Evento terminal (`finished` ou `aborted`). */
function terminal(event: string, n: number, extra: Record<string, unknown> = {}) {
  return { event, n, at: n, purpose: null, ...extra }
}

test('filtros por purpose: pai (null), lateral (btw) e auxiliares', () => {
  const log = [
    request(1, null),
    request(2, 'btw'),
    request(3, 'title'),
    { event: 'first-chunk', n: 1, purpose: null, at: 1 },
  ]
  assert.deepEqual(parentRequests(log).map((entry) => entry.n), [1])
  assert.deepEqual(sideRequests(log).map((entry) => entry.n), [2])
  assert.deepEqual(auxRequests(log).map((entry) => entry.n), [3])
  assert.equal(lastParentRequest(log)?.n, 1)
  assert.equal(lastSideRequest(log)?.n, 2)
  assert.deepEqual(eventKinds(log), ['request', 'request', 'request', 'first-chunk'])
})

test('abortedOf acha o aborto por n e por propósito', () => {
  const log = [request(1, null), request(2, 'btw'), request(3, 'btw'), terminal('aborted', 3, { purpose: 'btw' })]
  assert.equal(abortedOf(log, 3)?.n, 3)
  assert.equal(abortedOf(log, 2), null)
  assert.equal(abortedOf(log, 3, 'btw')?.n, 3)
  assert.equal(abortedOf(log, 3, null), null, 'purpose do aborto não casa o pai')
  assert.equal(abortedOf(log)?.n, 3, 'sem n acha qualquer aborto')
})

test('terminalOf prefere finished e aceita aborted', () => {
  assert.equal(terminalOf([request(1, null), terminal('finished', 1)], 1)?.event, 'finished')
  assert.equal(terminalOf([request(1, null), terminal('aborted', 1)], 1)?.event, 'aborted')
  assert.equal(terminalOf([request(1, null)], 1), null)
})

test('settled só vale quando todo pedido terminou', () => {
  const log = [request(1, null), terminal('finished', 1), request(2, 'btw'), terminal('finished', 2)]
  assert.equal(settled(log), true)
  assert.equal(settled([...log, request(3, 'title')]), false)
  assert.equal(settled([]), true)
})

test('prefixOk prova prefixo byte-a-byte e sufixo novo', () => {
  const parent = request(1, null, { messageCount: 2, messageShas: ['a', 'b'] })
  const side = request(2, 'btw', { messageCount: 3, messageShas: ['a', 'b', 'c'] })
  assert.equal(prefixOk(parent, side), true)
  assert.equal(prefixOk(parent, request(2, 'btw', { messageCount: 3, messageShas: ['a', 'X', 'c'] })), false, 'sha divergente')
  assert.equal(prefixOk(parent, request(2, 'btw', { messageCount: 2, messageShas: ['a', 'b'] })), false, 'sem sufixo')
  assert.equal(prefixOk(parent, request(2, 'btw', { messageCount: 1, messageShas: ['a'] })), false, 'prefixo curto demais')
  assert.equal(prefixOk(request(1, null), request(2, 'btw')), false, 'defaults não provam prefixo')
})
