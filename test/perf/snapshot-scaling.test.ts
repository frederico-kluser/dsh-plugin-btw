/**
 * Camada B do desempenho (ROADMAP F5-05, PASSO 2): escalabilidade do corte
 * balanceado e da revalidação do serializador.
 *
 * - `balancedPrefixLength` com cauda `k = 8`: o custo é O(k), não O(n) — a razão
 *   entre o tempo médio de 20.000 chamadas em n = 100.000 e em n = 1.000 deve
 *   ser ≤ 3, e a média em n = 20.000 ≤ 50 µs.
 * - `validateAgainstSerializerRules` é O(n) por desenho: n = 4.000 com p95 ≤ 2 ms
 *   (n = 100.000 apenas reportado, sem gate).
 *
 * As funções são puras (não precisam do DSH), mas o histórico validado vem do
 * mesmo gerador determinístico do mundo (PRNG com semente 0xBEEF), para cobrir
 * `reasoning`, `tool-call`, `system` e `developer`.
 */

import { before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Message } from '@deepseek-ai/dsh-llm'
import { balancedPrefixLength, validateAgainstSerializerRules } from '../../src/host/snapshot.ts'
import { percentile, summarize, summarizeWithValues } from './_support/stats.ts'
import { preflight } from './_support/preflight.ts'
import { generateHistory, PERF_SEED } from './_support/world.ts'

/** Cauda sintética do balancedPrefixLength (8 resultados após o assistant). */
const TAIL = 8

/** Caminho quente de `balancedPrefixLength`: as duas primeiras varreduras O(n). */
const WARMUP_CALLS = 5_000

/** Chamadas medidas por tamanho (média de 20.000 chamadas). */
const MEASURED_CALLS = 20_000

/** Tamanhos do teste de escalabilidade (mensagens). */
const SCALING_SIZES = Object.freeze([1_000, 20_000, 100_000])

/** Histórico sintético com cauda de `k` chamadas/resultados no último assistant. */
function tailHistory(n: number, k = TAIL): Message[] {
  const filler = {
    id: 'fill',
    role: 'user',
    content: [{ type: 'text', text: 'preenchimento do histórico fechado' }],
    source: { kind: 'user' },
  } as unknown as Message
  const messages = new Array<Message>(n).fill(filler)
  const assistant = {
    id: 'tail-assistant',
    role: 'assistant',
    content: Array.from({ length: k }, (_, index) => ({
      type: 'tool-call' as const,
      id: `tail-call-${index}`,
      name: 'lookup',
      arguments: '{}',
    })),
    source: { kind: 'model', provider: 'perf', model: 'perf-model' },
  } as unknown as Message
  messages[n - k - 1] = assistant
  for (let index = 0; index < k; index += 1) {
    messages[n - k + index] = {
      id: `tail-result-${index}`,
      role: 'tool',
      toolCallId: `tail-call-${index}`,
      content: [{ type: 'text', text: 'resultado' }],
      source: { kind: 'tool', callId: `tail-call-${index}` },
    } as unknown as Message
  }
  return messages
}

/** Tempo médio (µs) de `calls` chamadas de `balancedPrefixLength` em `messages`. */
function meanBalancedPrefixMicros(messages: readonly Message[], calls: number): number {
  const started = performance.now()
  let sink = 0
  for (let index = 0; index < calls; index += 1) {
    sink += balancedPrefixLength(messages)
  }
  const elapsed = performance.now() - started
  assert.ok(sink > 0)
  return (elapsed * 1_000) / calls
}

/** Formata um resumo em ms com 3 casas. */
function formatMs(summary: ReturnType<typeof summarize>): string {
  return `n=${summary.n} min=${summary.min.toFixed(3)} p50=${summary.p50.toFixed(3)} p95=${summary.p95.toFixed(3)} p99=${summary.p99.toFixed(3)} max=${summary.max.toFixed(3)} mean=${summary.mean.toFixed(3)} ms`
}

describe('F5-05 camada B — escalabilidade do snapshot', () => {
  before(() => {
    preflight()
    console.log(`PERF-SEED 0x${PERF_SEED.toString(16)}`)
  })

  it('balancedPrefixLength com cauda k=8 é O(k): razão(n=100k/n=1k) ≤ 3 e média(n=20k) ≤ 50 µs', () => {
    const histories = new Map<number, Message[]>()
    for (const size of SCALING_SIZES) histories.set(size, tailHistory(size))
    // Aquecimento do caminho quente (JIT + cache da cauda).
    for (const size of SCALING_SIZES) meanBalancedPrefixMicros(histories.get(size) as Message[], WARMUP_CALLS)
    const means = new Map<number, number>()
    for (const size of SCALING_SIZES) {
      const value = meanBalancedPrefixMicros(histories.get(size) as Message[], MEASURED_CALLS)
      means.set(size, value)
      console.log(`PERF-TABLE layer=B metric=balancedPrefixLength messages=${size} mean_us=${value.toFixed(3)} calls=${MEASURED_CALLS}`)
    }
    const small = means.get(1_000) as number
    const twentyK = means.get(20_000) as number
    const large = means.get(100_000) as number
    const ratio = large / small
    console.log(`PERF-CHECK layer=B balancedPrefixLength ratio(100k/1k)=${ratio.toFixed(3)} limit=3`)
    console.log(`PERF-CHECK layer=B balancedPrefixLength mean(20k)=${twentyK.toFixed(3)} us limit=50 us`)
    assert.ok(ratio <= 3, `razão de escalabilidade ${ratio.toFixed(3)} > 3 (custo deveria ser O(k), não O(n))`)
    assert.ok(twentyK <= 50, `média em n=20.000 = ${twentyK.toFixed(3)} µs > 50 µs`)
    // A amostra com n=100.000 precisa continuar válida (corte = n, cauda inteira respondida).
    assert.equal(balancedPrefixLength(histories.get(100_000) as Message[]), 100_000)
  })

  it('validateAgainstSerializerRules: n=4.000 p95 ≤ 2 ms (n=100.000 reportado)', () => {
    const history4000 = generateHistory(4_000, PERF_SEED)
    const messages4000 = history4000.messages
    const first = validateAgainstSerializerRules([...messages4000])
    assert.equal(first.ok, true, `histórico de 4.000 mensagens deveria ser válido (${JSON.stringify(first)})`)
    // Aquecimento + 100 medições (p95 com 30 amostras é o 2.º pior caso e oscila
    // com pausas de GC; 100 amostras estabilizam o p95 sem mascarar o O(n)).
    for (let index = 0; index < 20; index += 1) validateAgainstSerializerRules([...messages4000])
    const samples: number[] = []
    for (let index = 0; index < 100; index += 1) {
      const started = performance.now()
      const result = validateAgainstSerializerRules([...messages4000])
      samples.push(performance.now() - started)
      assert.equal(result.ok, true)
    }
    const summary = summarizeWithValues(samples)
    console.log(`PERF-TABLE layer=B metric=validateAgainstSerializerRules messages=4000 ${formatMs(summary)}`)
    assert.ok(summary.p95 <= 2, `p95 em n=4.000 = ${summary.p95.toFixed(3)} ms > 2 ms`)

    const large = generateHistory(100_000, PERF_SEED)
    const largeMessages = large.messages
    const started = performance.now()
    const largeResult = validateAgainstSerializerRules([...largeMessages])
    const elapsed = performance.now() - started
    assert.equal(largeResult.ok, true, `histórico de 100.000 mensagens deveria ser válido (${JSON.stringify(largeResult)})`)
    console.log(`PERF-TABLE layer=B metric=validateAgainstSerializerRules messages=100000 single_ms=${elapsed.toFixed(3)} (sem gate)`)
    console.log(`PERF-TABLE layer=B metric=validateAgainstSerializerRules messages=100000 p95_ms=${percentile([elapsed], 95).toFixed(3)} (sem gate)`)
  })
})
