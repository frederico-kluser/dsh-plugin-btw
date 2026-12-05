/**
 * F2-01 — descritor Remote GERADO (Plano A) × Host: 7 endpoints, `ask`…
 * na verdade `start`/`watch` (transporte `(b)`), `cancellation.parameter ===
 * 'signal'` no `watch`, nenhum parâmetro `lookup` e o codec da união
 * `BtwChunk` aceitando os 7 `kind`/rejeitando um `kind` desconhecido.
 *
 * Carrega os artefatos commitados (`lib/typert.remote-client.js` e
 * `lib/typert.host.js`). Sem `@deepseek-ai/dsh-typert-protocol`/`zod`
 * resolvíveis (CI sem o checkout) a suíte é pulada com mensagem clara — no Mac
 * ela roda por inteiro (artefatos + peers ligados por `setup:dev`).
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { BtwChunk } from '../../src/shared/wire.ts'

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const DESCRIPTOR = join(ROOT, 'lib', 'typert.remote-client.js')
const HOST = join(ROOT, 'lib', 'typert.host.js')

/** Descritor gerado + manifesto do Host, ou o motivo do skip. */
interface Loaded {
  readonly remote?: any
  readonly host?: any
  readonly reason?: string
}

/** Carrega os dois artefatos; falha de resolução vira motivo de skip. */
async function loadArtifacts(): Promise<Loaded> {
  if (!existsSync(DESCRIPTOR)) return { reason: 'lib/typert.remote-client.js ausente — rode "pnpm run gen:typert"' }
  if (!existsSync(HOST)) return { reason: 'lib/typert.host.js ausente — rode "pnpm run gen:typert"' }
  try {
    const remoteModule = (await import(pathToFileURL(DESCRIPTOR).href)) as { default?: any; TYPERT_REMOTE?: any }
    const hostModule = (await import(pathToFileURL(HOST).href)) as { TYPERT?: any }
    const remote = remoteModule.default ?? remoteModule.TYPERT_REMOTE
    if (remote === undefined) return { reason: 'lib/typert.remote-client.js não exporta TYPERT_REMOTE' }
    if (hostModule.TYPERT === undefined) return { reason: 'lib/typert.host.js não exporta TYPERT' }
    return { remote, host: hostModule.TYPERT }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      reason: `artefatos Typert não carregam (${message}); rode "pnpm run setup:dev" no Mac `
        + '(precisa de zod + @deepseek-ai/dsh-typert-protocol/remote-info)',
    }
  }
}

const loaded = await loadArtifacts()

/** Caso com teto de 5 s. */
const it = (name: string, fn: () => void): void => {
  test(name, { timeout: 5000 }, fn)
}

/** Amostras válidas de cada um dos 7 `kind` de `BtwChunk` (JSON puro). */
function samples(): BtwChunk[] {
  return [
    { kind: 'accepted', exchangeId: 'ex-1', openTurn: true, route: { provider: 'p', model: 'm', effort: 'high' } },
    { kind: 'reasoning-delta', text: 'r' },
    { kind: 'text-delta', text: 'a' },
    { kind: 'degraded', reason: 'tool-call-attempt' },
    {
      kind: 'usage',
      usage: {
        inputTokens: 1,
        cacheReadTokens: 2,
        cacheWriteTokens: 0,
        outputTokens: 3,
        cacheHitRatio: 2,
        costUsd: 0.25,
      },
    },
    {
      kind: 'done',
      exchange: {
        id: 'ex-1',
        question: 'q',
        answer: 'a',
        reasoning: 'r',
        at: '2026-12-04T12:00:00.000Z',
        openTurn: false,
        usage: {
          inputTokens: 1,
          cacheReadTokens: 2,
          cacheWriteTokens: 0,
          outputTokens: 3,
          cacheHitRatio: null,
          costUsd: null,
        },
      },
    },
    { kind: 'error', code: 'btw/busy', message: 'ocupado', retryable: true },
  ]
}

describe('remote-descriptor (F2-01, Plano A)', { skip: loaded.reason ?? false }, () => {
  it('package, ids e os 7 endpoints do transporte (b)', () => {
    const remote = loaded.remote as any
    assert.equal(remote.package, 'dsh-btw-sidecar')
    const endpoints = Object.keys(remote.methods).sort()
    assert.deepEqual(endpoints, [
      'btw/cancel',
      'btw/clear',
      'btw/list',
      'btw/promote',
      'btw/start',
      'btw/status',
      'btw/watch',
    ])
    for (const endpoint of endpoints) {
      assert.equal(remote.methods[endpoint].id, `dsh-btw-sidecar#${endpoint}`)
      assert.equal(remote.methods[endpoint].service, 'btw')
      assert.equal(remote.methods[endpoint].namespace, 'btw')
    }
  })

  it('start é unário; watch é stream com cancellation.parameter=signal', () => {
    const remote = loaded.remote as any
    assert.equal(remote.methods['btw/start'].mode, undefined)
    assert.equal(remote.methods['btw/start'].cancellation, undefined)
    assert.equal(remote.methods['btw/watch'].mode, 'stream')
    assert.deepEqual(remote.methods['btw/watch'].cancellation, { parameter: 'signal' })
    // `signal` NÃO entra em `parameters` (é o slot de cancelamento).
    const names = remote.methods['btw/watch'].parameters.map((parameter: any) => parameter.name)
    assert.deepEqual(names, ['sessionId', 'exchangeId'])
    for (const endpoint of Object.keys(remote.methods)) {
      for (const parameter of remote.methods[endpoint].parameters) {
        assert.equal(parameter.source, 'json', `${endpoint}:${parameter.name} não pode ser lookup`)
        assert.equal(parameter.codec.mode, 'strict')
      }
    }
  })

  it('nomes dos parâmetros do descritor == os do Host (paridade)', () => {
    const remote = loaded.remote as any
    const host = loaded.host as any
    const invocations: any[] = host.invocations
    assert.equal(invocations.length, 7, 'o manifesto do Host deve ter 7 endpoints')
    for (const invocation of invocations) {
      const endpoint = `btw/${invocation.method}`
      const method = remote.methods[endpoint as keyof typeof remote.methods]
      assert.ok(method, `descritor sem ${endpoint}`)
      assert.deepEqual(
        method.parameters.map((parameter: any) => parameter.name),
        invocation.parameters.map((parameter: any) => parameter.name),
        `${endpoint}: parâmetros divergem do Host`,
      )
      assert.equal(method.mode, invocation.mode, `${endpoint}: modo divergem do Host`)
      assert.deepEqual(method.cancellation, invocation.cancellation, `${endpoint}: cancelamento divergem do Host`)
      assert.equal(invocation.parameters.every((parameter: any) => parameter.source === 'json'), true)
    }
  })

  it('codec do watch aceita os 7 kind e rejeita kind desconhecido', () => {
    const remote = loaded.remote as any
    const codec = remote.methods['btw/watch'].result
    assert.equal(codec.mode, 'strict')
    const schema = codec.create()
    const valid = samples()
    assert.equal(valid.length, 7)
    for (const sample of valid) {
      const parsed = schema.safeParse(sample)
      assert.equal(parsed.success, true, `codec rejeitou kind=${sample.kind}: ${JSON.stringify(parsed.error ?? '')}`)
    }
    assert.equal(schema.safeParse({ kind: 'nope' }).success, false)
  })

  it('resultados unários têm codec strict (status/list/clear/promote/cancel/start)', () => {
    const remote = loaded.remote as any
    for (const endpoint of ['btw/start', 'btw/cancel', 'btw/list', 'btw/clear', 'btw/status', 'btw/promote']) {
      assert.equal(remote.methods[endpoint].result.mode, 'strict', `${endpoint}: result sem codec strict`)
      assert.equal(typeof remote.methods[endpoint].result.create, 'function')
    }
    assert.equal(remote.methods['btw/status'].result.create().safeParse({
      enabled: true,
      compat: 'ok',
      busy: false,
      persistence: 'memory',
      promotion: 'unavailable',
      history: { max: 20 },
      promotionDelivery: 'parent',
    }).success, true)
    assert.equal(remote.methods['btw/list'].result.create().safeParse([]).success, true)
  })
})
