/**
 * Camada A do desempenho do `/btw` (ROADMAP F5-05, PASSO 2): latência do
 * **Host** decomposta em *pré-LLM* e *pós-LLM*, com o LLM em modo falso e
 * atraso-modelo conhecido.
 *
 * Por amostra: `tAsk` imediatamente antes do 1.º `next()` do gerador;
 * `pre = tEnter − tAsk` (admissão + leitura da sessão + `prepareCall` +
 * builder); `post = tFirstContent − tEmit` (repasse do 1.º delta até o
 * consumidor); `host = pre + post`; `ack = tAccepted − tAsk`. O atraso-modelo de
 * 50 ms do `TimedAdapter` fica FORA dos dois termos (tEnter é a entrada do
 * `stream()`; tEmit é depois do atraso), então o jitter do timer não infla o
 * gate — exatamente a decomposição do D-14.
 *
 * Gate K6-host (mediana dos p95 dos 3 lotes): `host` ≤ 25 ms (small), ≤ 25 ms
 * (mid ≈ 50K tokens), ≤ 50 ms (large ≈ 200K tokens); `post` ≤ 5 ms. Cada lote
 * tem 200 amostras e descarta as 30 de aquecimento ⇒ 510 amostras válidas por
 * tamanho. A ordem dos tamanhos é embaralhada pelo PRNG (semente 0xBEEF).
 */

import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { BtwChunk } from '../../src/shared/wire.ts'
import {
  medianOfBatchP95,
  summarize,
  summarizeWithValues,
} from './_support/stats.ts'
import type { SummaryWithValues } from './_support/stats.ts'
import { preflight } from './_support/preflight.ts'
import type { PerfEnvironment } from './_support/preflight.ts'
import {
  createTimedWorld,
  generateHistory,
  HISTORY_SIZES,
  PERF_SEED,
  PERF_MODEL,
  PERF_PROVIDER,
} from './_support/world.ts'
import type { TimedWorld } from './_support/world.ts'
import { createPrng } from '../helpers/prng.ts'
import { sessionBuilder } from '../helpers/session-builder.ts'
import type { SessionStore } from '@deepseek-ai/dsh-session'

/** Um tamanho de histórico medido. */
type Size = keyof typeof HISTORY_SIZES

/** Decomposição de UMA pergunta lateral (ms). */
interface HostSample {
  /** Tempo até o adaptador entrar no `stream()` (pré-LLM). */
  readonly pre: number
  /** Tempo do 1.º conteúdo emitido pelo adaptador até o consumidor (pós-LLM). */
  readonly post: number
  /** `pre + post` — a sobrecarga do Host. */
  readonly host: number
  /** Tempo até o chunk `accepted` (ACK do núcleo). */
  readonly ack: number
}

/** Amostras de um lote (as 30 primeiras são aquecimento). */
type Batch = HostSample[]

/** Limiares do K6-host por tamanho (ms). */
const HOST_P95_LIMIT_MS: Readonly<Record<Size, number>> = Object.freeze({ small: 25, mid: 25, large: 50 })

/** Teto do repasse pós-LLM (ms). */
const POST_P95_LIMIT_MS = 5

/** Amostras por lote antes do descarte de aquecimento. */
const BATCH_SAMPLES = 200

/** Amostras de aquecimento descartadas por lote. */
const WARMUP_SAMPLES = 30

/** Lotes por tamanho. */
const BATCHES_PER_SIZE = 3

/** Consome uma pergunta medindo a decomposição e devolve as amostras. */
async function measureHost(
  world: TimedWorld,
  sessionId: string,
  question: string,
): Promise<HostSample> {
  const generator = world.core.ask(sessionId, question)
  const iterator = generator[Symbol.asyncIterator]()
  const timingIndex = world.adapter.timings.length
  const tAsk = performance.now()
  const accepted = await iterator.next()
  const tAccepted = performance.now()
  assert.equal(accepted.done, false, 'o ask deveria emitir o accepted')
  assert.equal((accepted.value as BtwChunk).kind, 'accepted')
  let tFirstContent: number | undefined
  let terminal: BtwChunk | undefined
  for (;;) {
    const step = await iterator.next()
    if (step.done === true) break
    const chunk = step.value as BtwChunk
    if (tFirstContent === undefined && chunk.kind === 'text-delta') tFirstContent = performance.now()
    terminal = chunk
  }
  assert.equal(terminal?.kind, 'done', `a pergunta deveria concluir em done (veio ${String(terminal?.kind)})`)
  const timing = world.adapter.timings[timingIndex]
  assert.ok(timing !== undefined, 'o TimedAdapter deveria ter registrado o stream desta pergunta')
  assert.equal(world.adapter.timings.length, timingIndex + 1, 'uma pergunta = um stream (sem retry)')
  assert.notEqual(tFirstContent, undefined, 'o consumidor deveria receber o 1.º text-delta')
  assert.notEqual(timing.tEmit, null, 'o adaptador deveria registrar tEmit no 1.º conteúdo')
  // Sem clear entre amostras o anel cresceria; o ROADMAP manda limpar.
  world.clear(sessionId)
  const pre = timing.tEnter - tAsk
  const post = (tFirstContent as number) - (timing.tEmit as number)
  return { pre, post, host: pre + post, ack: tAccepted - tAsk }
}

/** Embaralha uma cópia do array com o PRNG (determinístico). */
function shuffled<T>(values: readonly T[], seed: number): T[] {
  const prng = createPrng(seed)
  const copy = [...values]
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = prng.int(index + 1)
    const current = copy[index] as T
    copy[index] = copy[swap] as T
    copy[swap] = current
  }
  return copy
}

/** Formata um resumo de forma compacta (3 casas, ms). */
function format(summary: SummaryWithValues): string {
  const { n, min, p50, p95, p99, max, mean } = summary
  return `n=${n} min=${min.toFixed(3)} p50=${p50.toFixed(3)} p95=${p95.toFixed(3)} p99=${p99.toFixed(3)} max=${max.toFixed(3)} mean=${mean.toFixed(3)} ms`
}

/** Linhas de tabela de um tamanho (host, pré, pós e ACK relevantes). */
function printSizeTable(size: Size, batches: readonly Batch[]): void {
  const pick = (key: keyof HostSample): SummaryWithValues => summarizeWithValues(batches.map(batch => batch.map(sample => sample[key])).flat())
  console.log(`PERF-TABLE layer=A size=${size} metric=host ${format(pick('host'))}`)
  console.log(`PERF-TABLE layer=A size=${size} metric=pre  ${format(pick('pre'))}`)
  console.log(`PERF-TABLE layer=A size=${size} metric=post ${format(pick('post'))}`)
  console.log(`PERF-TABLE layer=A size=${size} metric=ack  ${format(pick('ack'))}`)
  for (let index = 0; index < batches.length; index += 1) {
    const batch = batches[index] as Batch
    console.log(
      `PERF-BATCH layer=A size=${size} batch=${index + 1} valid=${batch.length} host-p95=${summarize(batch.map(sample => sample.host)).p95.toFixed(3)} ms`,
    )
  }
}

describe('F5-05 camada A — latência do Host (K6-host)', () => {
  let environment: PerfEnvironment
  let world: TimedWorld

  before(async () => {
    environment = preflight()
    void environment
    console.log(`PERF-SEED 0x${PERF_SEED.toString(16)}`)
    console.log('PERF-MODEL primeiro-chunk-delay=50ms')
    world = await createTimedWorld({ messageCount: HISTORY_SIZES.small })
    world.addSession({ id: 'perf-small', messageCount: HISTORY_SIZES.small })
    world.addSession({ id: 'perf-mid', messageCount: HISTORY_SIZES.mid })
    world.addSession({ id: 'perf-large', messageCount: HISTORY_SIZES.large })
  })

  after(async () => {
    await world.close()
  })

  it('K6-host: p95 de pré+pós ≤ 25/25/50 ms e pós ≤ 5 ms (510 amostras/tamanho)', async () => {
    const sessions: Readonly<Record<Size, string>> = {
      small: 'perf-small',
      mid: 'perf-mid',
      large: 'perf-large',
    }
    for (const size of (['small', 'mid', 'large'] as const)) {
      const history = generateHistory(HISTORY_SIZES[size], PERF_SEED)
      console.log(`PERF-HISTORY size=${size} messages=${history.messageCount} chars=${history.chars} tokens~=${history.estimatedTokens}`)
    }
    const order = shuffled<Size>(['small', 'mid', 'large'], PERF_SEED)
    console.log(`PERF-ORDER layer=A sizes=${order.join(',')}`)
    const perSize = new Map<Size, Batch[]>()
    for (const size of order) {
      const batches: Batch[] = []
      for (let batch = 0; batch < BATCHES_PER_SIZE; batch += 1) {
        const samples: HostSample[] = []
        for (let index = 0; index < BATCH_SAMPLES; index += 1) {
          samples.push(await measureHost(world, sessions[size], `pergunta-${size}-${batch}-${index}`))
        }
        batches.push(samples.slice(WARMUP_SAMPLES))
      }
      perSize.set(size, batches)
    }
    for (const size of (['small', 'mid', 'large'] as const)) {
      const batches = perSize.get(size)
      assert.ok(batches !== undefined)
      printSizeTable(size, batches)
      const validCount = batches.reduce((total, batch) => total + batch.length, 0)
      assert.ok(validCount >= 510, `${size}: ${validCount} amostras válidas (esperado >= 510)`)
      const hostP95 = medianOfBatchP95(batches.map(batch => batch.map(sample => sample.host)))
      const postP95 = medianOfBatchP95(batches.map(batch => batch.map(sample => sample.post)))
      console.log(`PERF-CHECK layer=A size=${size} host-median-of-p95=${hostP95.toFixed(3)} ms limit=${HOST_P95_LIMIT_MS[size]} ms`)
      console.log(`PERF-CHECK layer=A size=${size} post-median-of-p95=${postP95.toFixed(3)} ms limit=${POST_P95_LIMIT_MS} ms`)
      assert.ok(
        hostP95 <= HOST_P95_LIMIT_MS[size],
        `K6-host estourado em ${size}: mediana dos p95 de host = ${hostP95.toFixed(3)} ms > ${HOST_P95_LIMIT_MS[size]} ms`,
      )
      assert.ok(
        postP95 <= POST_P95_LIMIT_MS,
        `repasse pós-LLM estourado em ${size}: mediana dos p95 = ${postP95.toFixed(3)} ms > ${POST_P95_LIMIT_MS} ms`,
      )
    }
  })

  it('custo isolado de session.deriveMessages(): 1.ª chamada após append × chamada em cache', () => {
    // Histórico de 500 mensagens construído pelo PRÓPRIO fixture (o append
    // invalida a projeção cacheada; medimos a reconstrução e o cache hit).
    const store = (world.comp.ctx as unknown as { readonly sessions: SessionStore }).sessions
    const builder = sessionBuilder(world.dsh, {
      id: 'derive-cost',
      store,
      route: { provider: PERF_PROVIDER, model: PERF_MODEL },
    })
    for (let index = 0; index < 250; index += 1) {
      builder.user(`pergunta ${index}`).assistantText(`resposta ${index}`).endStep().endTurn()
    }
    builder.session.deriveMessages()
    const firstCalls: number[] = []
    const cachedCalls: number[] = []
    for (let index = 0; index < 40; index += 1) {
      builder.user(`pergunta ${index}`)
      let started = performance.now()
      builder.session.deriveMessages()
      firstCalls.push(performance.now() - started)
      started = performance.now()
      builder.session.deriveMessages()
      cachedCalls.push(performance.now() - started)
    }
    const first = summarize(firstCalls.slice(10))
    const cached = summarize(cachedCalls.slice(10))
    console.log(`PERF-TABLE layer=A metric=deriveMessages-first ${format({ ...first, values: [] })}`)
    console.log(`PERF-TABLE layer=A metric=deriveMessages-cached ${format({ ...cached, values: [] })}`)
  })
})
