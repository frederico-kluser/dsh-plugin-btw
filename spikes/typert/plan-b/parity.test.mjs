/**
 * Teste de paridade do Plano B (descritor manual × artefato BUILD do Host).
 *
 *   node --test spikes/typert/plan-b/parity.test.mjs        # default: plano b
 *   SPIKE_PLAN=a node --test spikes/typert/plan-b/parity.test.mjs
 *
 * O Host é lido do BUILD (`out/<plano>/pkg/lib/index.js`, decoradores
 * baixados, sem minificar) — nunca da fonte — porque o fallback SRC do
 * Gateway lê os nomes dos parâmetros de `Function.prototype.toString`
 * (`api/gateway/src/index.ts:1563-1597`); um bundler que renomeie parâmetros
 * quebra o despacho, e este teste é o que acusa.
 *
 * Requisitos cobertos:
 * 1. cada marcador de `remoteMethods(instância)` ↔ endpoint do descritor;
 * 2. nomes/ordem/wire dos parâmetros ↔ nomes lidos de `Function.prototype.toString`;
 * 3. `signal` final ⇔ `cancellation`;
 * 4. `mode` ⇔ `stream`;
 * 5. codec do resultado aceita 1 amostra de cada `kind` de BtwChunk e rejeita
 *    `{ kind: 'nope' }`;
 * 6. 4 controles negativos: subtestes `negativo: …` PASSAM quando o detector
 *    acusa a divergência injectada.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ensureLinks } from '../link-deps.mjs'

const SELF = dirname(fileURLToPath(import.meta.url))
const PLAN = process.env.SPIKE_PLAN ?? 'b'
const PKG = join(SELF, '..', 'out', PLAN, 'pkg')

ensureLinks()

const { remoteMethods } = await import('@deepseek-ai/dsh-typert-protocol')
const { Context } = await import('@deepseek-ai/cordis')
const hostModule = await import(pathToFileURL(join(PKG, 'lib', 'index.js')).href)
const remoteFile = PLAN === 'a' ? 'typert.remote-client.js' : 'remote.js'
const remoteModule = await import(pathToFileURL(join(PKG, 'lib', remoteFile)).href)
const contribution = remoteModule.TYPERT_REMOTE ?? remoteModule.default

/** Lê os nomes de parâmetros de uma função como o SRC do Gateway faz. */
function parameterNamesOf(fn) {
  const source = Function.prototype.toString.call(fn)
  const open = source.indexOf('(')
  const close = source.indexOf(')', open + 1)
  assert.ok(open >= 0 && close > open, `assinatura ilegível: ${source.slice(0, 120)}`)
  const body = source.slice(open + 1, close).trim()
  if (body === '') return []
  return body.split(',').map(part => {
    const name = part.trim()
    assert.match(name, /^[$A-Z_a-z][$\w]*$/, `parâmetro não-identificador no Host: ${JSON.stringify(name)}`)
    return name
  })
}

/** Fatos do Host BUILD (marcadores + nomes reais dos parâmetros). */
function hostFacts(instance) {
  const markers = remoteMethods(instance)
  const names = {}
  for (const marker of markers) {
    let prototype = Object.getPrototypeOf(instance)
    let fn
    while (prototype !== null && fn === undefined) {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, marker.method)
      if (descriptor !== undefined && typeof descriptor.value === 'function') fn = descriptor.value
      prototype = Object.getPrototypeOf(prototype)
    }
    assert.ok(fn !== undefined, `método ${marker.method} não existe no protótipo`)
    names[marker.method] = parameterNamesOf(fn)
  }
  return {
    markers: markers.map(marker => ({
      endpoint: `btw/${marker.exportName ?? marker.method}`,
      method: marker.method,
      mode: marker.mode ?? null,
      kind: marker.invocation.kind,
    })),
    names,
  }
}

/**
 * Compara os fatos do Host com o descritor e devolve a lista de divergências.
 * @param facts fatos lidos do Host (ou uma cópia mutada nos controles negativos).
 * @param contribution descritor montável (`TYPERT_REMOTE`).
 * @returns problemas; vazio = paridade.
 */
function detect(facts, contribution) {
  const problems = []
  const methods = contribution?.methods ?? {}
  const descriptorEndpoints = new Set(Object.keys(methods))
  const markerEndpoints = new Set(facts.markers.map(marker => marker.endpoint))
  for (const endpoint of markerEndpoints) if (!descriptorEndpoints.has(endpoint)) problems.push(`endpoint sem descritor: ${endpoint}`)
  for (const endpoint of descriptorEndpoints) if (!markerEndpoints.has(endpoint)) problems.push(`descritor sem endpoint no Host: ${endpoint}`)
  for (const marker of facts.markers) {
    const descriptor = methods[marker.endpoint]
    if (descriptor === undefined) continue
    const raw = facts.names[marker.method] ?? []
    const hasSignal = raw[raw.length - 1] === 'signal'
    const business = hasSignal ? raw.slice(0, -1) : raw
    const wire = descriptor.parameters.map(parameter => parameter.wire ?? parameter.name)
    if (JSON.stringify(wire) !== JSON.stringify(business)) {
      problems.push(`${marker.endpoint}: parâmetros ${JSON.stringify(wire)} != Host ${JSON.stringify(business)}`)
    }
    if (hasSignal !== (descriptor.cancellation?.parameter === 'signal')) {
      problems.push(`${marker.endpoint}: cancellation ${JSON.stringify(descriptor.cancellation ?? null)} != Host signal=${hasSignal}`)
    }
    if ((marker.mode === 'stream') !== (descriptor.mode === 'stream')) {
      problems.push(`${marker.endpoint}: mode ${String(descriptor.mode)} != Host ${String(marker.mode)}`)
    }
  }
  return problems
}

/** Amostra válida de cada `kind` de BtwChunk (o codec strict do `ask`). */
const CHUNK_SAMPLES = [
  ['accepted', { kind: 'accepted', exchangeId: 'ex-1', openTurn: false, route: { provider: 'spike', model: 'echo' } }],
  ['reasoning-delta', { kind: 'reasoning-delta', text: 'r0' }],
  ['text-delta', { kind: 'text-delta', text: 't1' }],
  ['degraded', { kind: 'degraded', reason: 'tool-call-attempt' }],
  ['usage', { kind: 'usage', usage: { inputTokens: 1, cacheReadTokens: 2, cacheWriteTokens: 0, outputTokens: 3, cacheHitRatio: 2, costUsd: null } }],
  ['done', {
    kind: 'done',
    exchange: { id: 'ex-1', question: 'echo:1:0', answer: 'a', at: new Date(0).toISOString(), openTurn: false },
  }],
  ['error', { kind: 'error', code: 'btw/busy', message: 'm', retryable: false }],
]

function resultCodecOf(contribution, endpoint) {
  const method = contribution.methods[endpoint]
  assert.ok(method !== undefined, `descritor sem ${endpoint}`)
  return method.result
}

/** Instância real do serviço a partir do BUILD (o Host monta via Cordis). */
const ctx = new Context()
const instance = new hostModule.default(ctx)
const facts = hostFacts(instance)

test('positivo: endpoints, parâmetros, cancellation e mode batem com o Host', () => {
  assert.deepEqual(detect(facts, contribution), [])
  assert.ok(facts.markers.length >= 10, `marcadores=${facts.markers.length}`)
})

test('positivo: result.create().safeParse aceita cada kind e rejeita kind desconhecido', () => {
  const codec = resultCodecOf(contribution, 'btw/ask')
  const schema = codec.create()
  for (const [kind, sample] of CHUNK_SAMPLES) {
    const parsed = schema.safeParse(sample)
    assert.ok(parsed.success, `kind ${kind} rejeitado pelo codec: ${JSON.stringify(parsed.error?.issues ?? parsed)}`)
  }
  assert.equal(schema.safeParse({ kind: 'nope' }).success, false)
})

test('negativo: renomear um parâmetro no Host é detectado', () => {
  const mutated = structuredClone(facts)
  mutated.names.ask = ['session', 'request', 'signal']
  assert.ok(detect(mutated, contribution).some(problem => problem.includes('parâmetros')), 'o detector NÃO acusou a renomeação')
})

test('negativo: trocar a ordem dos parâmetros no Host é detectado', () => {
  const mutated = structuredClone(facts)
  mutated.names.ask = ['request', 'sessionId', 'signal']
  assert.ok(detect(mutated, contribution).some(problem => problem.includes('parâmetros')), 'o detector NÃO acusou a ordem')
})

test('negativo: remover mode stream do descritor é detectado', () => {
  const mutated = structuredClone(facts)
  const marker = mutated.markers.find(candidate => candidate.endpoint === 'btw/ask')
  marker.mode = null
  assert.ok(detect(mutated, contribution).some(problem => problem.includes('mode')), 'o detector NÃO acusou o mode')
})

test('negativo: método do Host sem descritor é detectado', () => {
  const mutated = structuredClone(facts)
  mutated.markers.push({ endpoint: 'btw/spikeGhost', method: 'spikeGhost', mode: null, kind: 'direct' })
  mutated.names.spikeGhost = ['sessionId']
  assert.ok(detect(mutated, contribution).some(problem => problem.includes('endpoint sem descritor')), 'o detector NÃO acusou o método sem descritor')
})

test('positivo: descriptor e Host cobrem os MESMOS 10 endpoints', () => {
  const descriptorEndpoints = Object.keys(contribution.methods).sort()
  const hostEndpoints = facts.markers.map(marker => marker.endpoint).sort()
  assert.deepEqual(descriptorEndpoints, hostEndpoints)
})

