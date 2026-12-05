/**
 * Camada C do desempenho (ROADMAP F5-05, PASSO 3): *soak* de memória.
 *
 * **Sessão única**: `N` perguntas sequenciais (padrão `N = 500`; modo rápido
 * `DSH_PERF_SOAK_N=100`) com UM `AbortController` de vida longa cujo `signal`
 * vai a todas, adaptador sem atraso e resposta de ~2 KiB. Oráculos diretos:
 * `heap(N) − heap(N/2) ≤ 1 MiB`, inclinação da 2.ª metade ≤ 2 KiB/pergunta,
 * **zero** listeners residuais no `signal` de vida longa, `Timeout` na linha de
 * base (watchdog desarmado), `status().busy === false` e `openStreams === 0`.
 *
 * **50 sessões × 20 trocas**: o retido não passa de `4 × bytes teóricos + 8 MiB`
 * e, depois de `clear` em todas, de 2 MiB acima da linha de base (tudo
 * liberado). Com `persistence: 'none'` o heap fica plano.
 *
 * **Descarregamento**: fechar o mundo devolve os `Timeout` à linha de base e o
 * `InflightTracker` não retém sessões.
 *
 * Nada de `sleep` fixo: as esperas são só voltas do event loop (`until`).
 */

import { getEventListeners } from 'node:events'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { BtwCore } from '../../src/host/service.ts'
import { InflightTracker } from '../../src/host/inflight.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { mib, slope } from './_support/stats.ts'
import type { Point } from './_support/stats.ts'
import { preflight } from './_support/preflight.ts'
import {
  createTextWorld,
  drain,
  PERF_SEED,
  settleHeap,
  until,
} from './_support/world.ts'
import type { TextWorld } from './_support/world.ts'
import { createPrng } from '../helpers/prng.ts'

/** Tamanho padrão do soak (ROADMAP). */
const DEFAULT_SOAK_N = 500

/** Intervalo (perguntas) entre amostras de heap no soak padrão. */
const HEAP_EVERY = 50

/** Intervalo menor no modo rápido (amostra curta precisa de mais pontos para a inclinação). */
const HEAP_EVERY_FAST = 5

/** Teto da diferença heap(N) − heap(N/2). */
const HEAP_HALF_WINDOW_BYTES = 1024 * 1024

/** Teto da inclinação da 2.ª metade (bytes/pergunta). */
const SLOPE_LIMIT_BYTES_PER_ASK = 2 * 1024

/** Sessões e trocas do teste de 50×20. */
const MANY_SESSIONS = 50
const MANY_EXCHANGES = 20

/** Teto do retido: 4 × teórico + 8 MiB. */
const RETENTION_BYTES = 8 * 1024 * 1024

/** Teto depois do clear em todas as sessões. */
const AFTER_CLEAR_BYTES = 2 * 1024 * 1024

/** Teto do heap com `persistence: 'none'` (plano). */
const NONE_MODE_BYTES = 1024 * 1024

/** Resposta de ~2 KiB do adaptador. */
const ANSWER = 'y'.repeat(2048)

/** Conta `Timeout` vivos em `process.getActiveResourcesInfo()`. */
function countTimeouts(): number {
  return process.getActiveResourcesInfo().filter(resource => resource === 'Timeout').length
}

/** Número de perguntas do soak (env `DSH_PERF_SOAK_N`). */
function soakN(): number {
  const raw = process.env['DSH_PERF_SOAK_N']
  if (raw === undefined || raw.trim() === '') return DEFAULT_SOAK_N
  const parsed = Number(raw)
  if (!Number.isSafeInteger(parsed) || parsed < 20) {
    throw new Error(`Erro: DSH_PERF_SOAK_N inválido (${raw}) — Solução: use um inteiro >= 20 (ex.: 100)`)
  }
  return parsed
}

/** Drena uma pergunta e valida o terminal `done`. */
async function askOnce(core: BtwCore, sessionId: string, question: string, signal?: AbortSignal): Promise<BtwChunk> {
  const chunks = await drain(core.ask(sessionId, question, signal === undefined ? {} : { signal }))
  const terminal = chunks.at(-1)
  assert.equal(terminal?.kind, 'done', `a pergunta deveria concluir em done (veio ${String(terminal?.kind)})`)
  return terminal as BtwChunk
}

/** Amostra de heap num ponto de controle (perguntas respondidas). */
interface HeapSample extends Point {
  /** Heap estabilizado em bytes. */
  readonly heap: number
}

/** Formata um ponto de controle. */
function formatSample(sample: HeapSample): string {
  return `asks=${sample.x} heap=${mib(sample.heap)}`
}

describe('F5-05 camada C — soak de memória', () => {
  before(() => {
    preflight()
    console.log(`PERF-SEED 0x${PERF_SEED.toString(16)}`)
    console.log(`PERF-SOAK N=${soakN()}`)
  })

  it(`sessão única: N=${soakN()} perguntas com ±1 MiB e inclinação ≤ 2 KiB/pergunta`, async () => {
    const n = soakN()
    const half = Math.floor(n / 2)
    const world = await createTextWorld({ text: ANSWER, messageCount: 10 })
    try {
      const life = new AbortController()
      const baselineTimeouts = countTimeouts()
      await settleHeap()
      const samples: HeapSample[] = []
      const heapEvery = n <= 200 ? HEAP_EVERY_FAST : HEAP_EVERY
      for (let index = 0; index < n; index += 1) {
        await askOnce(world.core, world.session.id, `pergunta-${index}`, life.signal)
        const done = index + 1
        if (done % heapEvery === 0 || done === half || done === n) {
          const heap = await settleHeap()
          samples.push({ x: done, y: heap, heap })
        }
      }
      const final = samples[samples.length - 1] as HeapSample
      const atHalf = samples.find(sample => sample.x >= half) as HeapSample
      const delta = final.heap - atHalf.heap
      const secondHalf = samples.filter(sample => sample.x >= half)
      const bytesPerAsk = slope(secondHalf)
      const residualListeners = getEventListeners(life.signal, 'abort').length
      const status = await world.api.status(world.session.id)
      const retained = world.store.list(world.session.id)
      console.log(`PERF-SOAK heap-every=${heapEvery}`)
      for (const sample of samples) console.log(`PERF-HEAP layer=C point=${formatSample(sample)}`)
      console.log(`PERF-TABLE layer=C metric=heap-half-window delta=${mib(delta)} limit=1 MiB`)
      console.log(`PERF-TABLE layer=C metric=heap-slope bytes_per_ask=${bytesPerAsk.toFixed(1)} limit=2048`)
      console.log(`PERF-TABLE layer=C metric=residual-abort-listeners actual=${residualListeners} limit=0`)
      console.log(`PERF-TABLE layer=C metric=timeouts actual=${countTimeouts()} baseline=${baselineTimeouts}`)
      console.log(`PERF-TABLE layer=C metric=status-busy actual=${status.busy} limit=false`)
      console.log(`PERF-TABLE layer=C metric=open-streams actual=${world.adapter.openStreams} limit=0`)
      console.log(`PERF-TABLE layer=C metric=ring size=${retained.length} max=${world.config.history.maxExchanges}`)
      assert.ok(delta <= HEAP_HALF_WINDOW_BYTES, `heap(N)−heap(N/2) = ${mib(delta)} > 1 MiB (vazamento?)`)
      assert.ok(bytesPerAsk <= SLOPE_LIMIT_BYTES_PER_ASK, `inclinação = ${bytesPerAsk.toFixed(1)} bytes/pergunta > 2048`)
      assert.equal(residualListeners, 0, `listeners residuais no signal de vida longa: ${residualListeners}`)
      assert.equal(countTimeouts(), baselineTimeouts, 'timers do watchdog deveriam estar na linha de base')
      assert.equal(status.busy, false)
      assert.equal(status.compat, 'ok')
      assert.equal(world.adapter.openStreams, 0)
      assert.ok(retained.length <= world.config.history.maxExchanges, `anel com ${retained.length} trocas > ${world.config.history.maxExchanges}`)
      // O serviço volta a aceitar (slot liberado) e o fio continua isolado.
      await askOnce(world.core, world.session.id, 'pergunta-final')
      assert.equal(world.core.activeCount(), 0)
    } finally {
      await world.close()
    }
  })

  it(`50 sessões × 20 trocas: retido ≤ 4×teórico + 8 MiB e ≤ 2 MiB após clear`, async () => {
    const world = await createTextWorld({ text: ANSWER, messageCount: 10 })
    try {
      const sessions = [world.session]
      for (let index = 1; index < MANY_SESSIONS; index += 1) {
        sessions.push(world.addSession({ id: `soak-session-${index}`, messageCount: 10, seed: PERF_SEED + index }))
      }
      await settleHeap()
      const baseline = await settleHeap()
      let theoreticalBytes = 0
      for (let sessionIndex = 0; sessionIndex < sessions.length; sessionIndex += 1) {
        const session = sessions[sessionIndex] as { id: string }
        for (let exchange = 0; exchange < MANY_EXCHANGES; exchange += 1) {
          const question = `s${sessionIndex}-q${exchange}`
          const terminal = await askOnce(world.core, session.id, question)
          const exchangeObject = (terminal as Extract<BtwChunk, { kind: 'done' }>).exchange
          theoreticalBytes += Buffer.byteLength(question, 'utf8') + Buffer.byteLength(exchangeObject.answer, 'utf8')
        }
      }
      const after = await settleHeap()
      const retained = after - baseline
      const limit = 4 * theoreticalBytes + RETENTION_BYTES
      for (let index = 0; index < sessions.length; index += 1) assert.equal(world.store.list(sessions[index]!.id).length, 20)
      console.log(`PERF-TABLE layer=C metric=retained-50x20 heap=${mib(retained)} theoretical=${mib(theoreticalBytes)} limit=${mib(limit)}`)
      console.log(`PERF-TABLE layer=C metric=retained-50x20 ratio_retained_over_theoretical=${(retained / theoreticalBytes).toFixed(3)}`)
      assert.ok(retained <= limit, `retido ${mib(retained)} > 4×teórico + 8 MiB (${mib(limit)})`)
      for (const session of sessions) world.clear(session.id)
      await settleHeap()
      const afterClear = (await settleHeap()) - baseline
      console.log(`PERF-TABLE layer=C metric=retained-after-clear heap=${mib(afterClear)} limit=2 MiB`)
      assert.ok(afterClear <= AFTER_CLEAR_BYTES, `depois do clear: ${mib(afterClear)} > 2 MiB (não liberou)`)
      for (const session of sessions) assert.equal(world.store.list(session.id).length, 0)
      assert.equal(world.core.activeCount(), 0)
    } finally {
      await world.close()
    }
  })

  it("persistence: 'none' mantém o heap plano (nada retido no fio)", async () => {
    const world = await createTextWorld({ text: ANSWER, messageCount: 10, config: { persistence: 'none' } })
    try {
      await settleHeap()
      const baseline = await settleHeap()
      for (let index = 0; index < 100; index += 1) {
        await askOnce(world.core, world.session.id, `none-${index}`)
      }
      const delta = (await settleHeap()) - baseline
      console.log(`PERF-TABLE layer=C metric=heap-none-mode delta=${mib(delta)} limit=1 MiB`)
      assert.ok(delta <= NONE_MODE_BYTES, `modo none: ${mib(delta)} > 1 MiB (deveria ficar plano)`)
      assert.equal(world.store.list(world.session.id).length, 0, 'modo none não retém trocas')
    } finally {
      await world.close()
    }
  })

  it('descarregamento: Timeout volta à linha de base e o InflightTracker não retém sessões', async () => {
    // InflightTracker: 50 streams sintéticos abertos e 50 agent/disposed ⇒ nada retido.
    const tracker = new InflightTracker()
    for (let index = 0; index < 50; index += 1) {
      const sessionId = `tracked-${index}`
      tracker.handleAssistantStream({
        agent: { session: { id: sessionId } },
        frame: { type: 'start', attemptId: `a${index}`, revision: 1, turn: 1, step: 1 },
      })
      tracker.handleAssistantStream({
        agent: { session: { id: sessionId } },
        frame: { type: 'chunk', attemptId: `a${index}`, revision: 2, index: 0, time: 1, chunk: { type: 'text-delta', index: 0, text: 'parcial' } },
      })
      assert.ok(tracker.snapshot(sessionId) !== undefined, `tracker deveria ter o parcial de ${sessionId}`)
    }
    for (let index = 0; index < 50; index += 1) {
      tracker.handleAgentDisposed({ agent: { session: { id: `tracked-${index}` } } })
      assert.equal(tracker.snapshot(`tracked-${index}`), undefined, `tracker reteve ${String(index)} após agent/disposed`)
    }

    const baseline = countTimeouts()
    const world = await createTextWorld({ text: ANSWER, messageCount: 10 })
    for (let index = 0; index < 30; index += 1) await askOnce(world.core, world.session.id, `unload-${index}`)
    await world.close()
    await until(() => countTimeouts() <= baseline, 'Timeout voltar à linha de base', 5_000)
    console.log(`PERF-TABLE layer=C metric=timeouts-after-close actual=${countTimeouts()} baseline=${baseline}`)
    assert.ok(countTimeouts() <= baseline, `Timeout após close: ${countTimeouts()} > ${baseline}`)
  })
})
