/**
 * Teste REAL opt-in do 1.º chunk do `/btw` (ROADMAP F5-05, PASSO 6 — OPCIONAL,
 * HITL): compara o TTFT (time-to-first-token) de uma chamada DIRETA
 * (`ctx.llm.stream(opções)` com as opções capturadas da própria pergunta
 * lateral) com o do `service.ask`, em 10 pares intercalados, descartando o 1.º.
 *
 * **Este teste NUNCA roda por padrão.** Duplo opt-in:
 * `DSH_E2E_REAL=1` **e** a chave da rota real no ambiente. A única rota real
 * validada neste repositório é a **OpenRouter** (`deepseek/deepseek-v4.1-flash`,
 * provedor pinado `Wafer`) — a rota oficial DeepSeek está com chave inválida
 * (HTTP 401) desde a F0-GATE. Gasto máximo: **US$ 0,10**, com o guarda de 90%
 * do `scripts/live/lib/spend.mjs` (nunca envia a chamada que passaria do teto).
 *
 * Se o gate falhar, o teste é **pulado** com a razão na saída; na F5-05 ele foi
 * registrado como "não executada" (ver `docs/PERFORMANCE.md`).
 *
 * Rodar (somente após confirmação explícita do titular):
 *
 *   DSH_E2E_REAL=1 OPENROUTER_API_KEY=… DSH_CHECKOUT=<checkout> pnpm run test:perf:real
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions, StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import type { BtwChunk } from '../../../src/shared/wire.ts'
import { percentile, summarize } from '../_support/stats.ts'
import { requireCheckout } from '../_support/preflight.ts'

/** Teto duro desta medição (ROADMAP: ≤ US$ 0,10). */
const SPEND_CAP_USD = 0.1

/** Pares A×B (o 1.º é descartado) e modelo da rota real autorizada. */
const PAIRS = 10
const MODEL = 'deepseek/deepseek-v4.1-flash'
const PROVIDER = 'openrouter'

/** Razão de skip (string vazia = rodar): duplo opt-in + rota real disponível. */
function skipReason(): string | false {
  if (process.env['DSH_E2E_REAL'] !== '1') return 'DSH_E2E_REAL=1 ausente (teste real opt-in desligado)'
  if ((process.env['OPENROUTER_API_KEY'] ?? '') === '') return 'OPENROUTER_API_KEY ausente (rota real autorizada é OpenRouter)'
  return false
}

/** Uma composição LIVE real (subconjunto estrutural do `composeLive`). */
interface LiveAgent {
  readonly id: unknown
  readonly session: Session
  readonly status: string
  followup(message: unknown): void
  whenIdle(): Promise<void>
}

/** Resultado do TTFT de UMA chamada (ms) + usage reportado. */
interface Ttft {
  readonly firstTokenMs: number
  readonly usage?: TokenUsage
}

/** Composição live mínima usada por este teste. */
interface LiveComposition {
  readonly ctx: { readonly llm: { stream(options: GenerateOptions): AsyncIterable<StreamChunk> } }
  readonly core: { ask(sessionId: string, question: string): AsyncGenerator<BtwChunk, void, void> }
  readonly wire: { readonly records: readonly { usage?: TokenUsage | null }[]; dispose(): void }
  createParent(id: string): Promise<LiveAgent>
  send(agent: LiveAgent, text: string): Promise<void>
  close(): Promise<void>
}

/** Módulo live real (importado por caminho dinâmico: o `.mjs` não é tipado). */
interface LiveModules {
  composeLive(options: Record<string, unknown>): Promise<LiveComposition>
  routeOverride(route: { provider?: string; model: string }, pricing: Record<string, number>): Record<string, unknown>
  OPENROUTER_PESSIMISTIC_PRICING: Record<string, number>
}

/** Módulo de gasto real (importado por caminho dinâmico). */
interface SpendModules {
  SpendTracker: new (capUsd: number, options?: { route?: { provider?: string; model: string }; pricingOverride?: unknown }) => {
    readonly capUsd: number
    total(): number
    requests(): number
    guard(estimateUsd: number, label?: string): void
    add(usage: TokenUsage, model: string, now?: number, options?: unknown): number
  }
  pessimisticEstimate(input: { prefixTokens: number; maxOutputTokens: number; route: { provider?: string; model: string }; pricingOverride?: unknown }): number
}

/** Importa o módulo live real sem arrastar tipos do `.mjs` para o typecheck. */
async function importLive(): Promise<{ live: LiveModules; spend: SpendModules }> {
  const livePath = '../../../scripts/live/lib/compose-live.mjs'
  const spendPath = '../../../scripts/live/lib/spend.mjs'
  const live = await import(livePath) as LiveModules
  const spend = await import(spendPath) as SpendModules
  return { live, spend }
}

/** Consome um stream medindo o TTFT (1.º `text-delta`/`reasoning-delta`). */
async function measureTtft(stream: AsyncIterable<StreamChunk>, started: number): Promise<Ttft> {
  let usage: TokenUsage | undefined
  for await (const chunk of stream) {
    if (chunk.type === 'usage') usage = chunk.usage
    if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
      return { firstTokenMs: performance.now() - started, ...usage === undefined ? {} : { usage } }
    }
  }
  throw new Error('stream real terminou sem delta de conteúdo')
}

/** Consome o `/btw` medindo o TTFT a partir do 1.º `next()` do gerador. */
async function measureAskTtft(core: LiveComposition['core'], sessionId: string, question: string): Promise<Ttft> {
  const generator = core.ask(sessionId, question)
  const iterator = generator[Symbol.asyncIterator]()
  const started = performance.now()
  let usage: TokenUsage | undefined
  for (;;) {
    const step = await iterator.next()
    if (step.done === true) break
    const chunk = step.value as BtwChunk
    if (chunk.kind === 'usage') usage = chunk.usage
    if (chunk.kind === 'text-delta' || chunk.kind === 'reasoning-delta') {
      const firstTokenMs = performance.now() - started
      // Drena o resto (o custo do stream inteiro entra no teto de gasto).
      for (;;) {
        const rest = await iterator.next()
        if (rest.done === true) return { firstTokenMs, ...usage === undefined ? {} : { usage } }
        if ((rest.value as BtwChunk).kind === 'usage') usage = (rest.value as { usage: TokenUsage }).usage
      }
    }
  }
  throw new Error('ask real terminou sem delta de conteúdo')
}

describe('F5-05 real — TTFT do 1.º chunk (opt-in, HITL, ≤ US$ 0,10)', { skip: skipReason() }, () => {
  let composition: LiveComposition | undefined
  let stateDir = ''
  let tracker: InstanceType<SpendModules['SpendTracker']> | undefined
  let pricingOverride: unknown
  let captured: GenerateOptions | undefined
  let offCapture: (() => void) | undefined

  before(async () => {
    requireCheckout()
    const { live, spend } = await importLive()
    stateDir = mkdtempSync(join(tmpdir(), 'btw-perf-real-'))
    pricingOverride = live.routeOverride(
      { provider: PROVIDER, model: MODEL },
      live.OPENROUTER_PESSIMISTIC_PRICING,
    )
    tracker = new spend.SpendTracker(SPEND_CAP_USD, {
      route: { provider: PROVIDER, model: MODEL },
      pricingOverride,
    })
    // Guarda de gasto ANTES de cada chamada: o `beforeRequest` roda antes do
    // adaptador, então a chamada recusada nunca é enviada.
    const spendTracker = tracker
    composition = await live.composeLive({
      mode: 'live',
      model: MODEL,
      provider: PROVIDER,
      keyEnv: 'OPENROUTER_API_KEY',
      stateDir,
      pricingOverride,
      wireHooks: {
        beforeRequest: (facts: { prefixTokens?: number; maxOutputTokens?: number }) => {
          const estimate = spend.pessimisticEstimate({
            prefixTokens: Number(facts.prefixTokens ?? 0),
            maxOutputTokens: Number(facts.maxOutputTokens ?? 0),
            route: { provider: PROVIDER, model: MODEL },
            pricingOverride,
          })
          spendTracker.guard(estimate, 'chamada real do /btw')
        },
        onUsage: (record: { usage?: TokenUsage | null }) => {
          if (record.usage !== undefined && record.usage !== null) spendTracker.add(record.usage, MODEL)
        },
      },
    })
    // Captura as opções da pergunta lateral (prepend no waterfall `llm/stream`).
    const on = (composition.ctx as unknown as {
      on(name: 'llm/stream', listener: (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>, options?: { prepend?: boolean }): () => unknown
    }).on.bind(composition.ctx)
    offCapture = on('llm/stream', (options, next) => {
      const purpose = (options as { purpose?: unknown }).purpose
      if (purpose === 'btw' && captured === undefined) captured = options
      return next()
    }, { prepend: true })
  })

  after(async () => {
    offCapture?.()
    await composition?.close()
    assert.ok(tracker !== undefined)
    console.log(`PERF-TABLE layer=real metric=spend usd=${tracker.total().toFixed(6)} requests=${tracker.requests()} cap=${SPEND_CAP_USD}`)
    assert.ok(tracker.total() <= SPEND_CAP_USD, `gasto real US$ ${tracker.total().toFixed(6)} > teto US$ ${SPEND_CAP_USD}`)
  })

  it('10 pares A=direto × B=service.ask; p50(B) − p50(A) informativo (vermelho se > 150 ms)', async () => {
    assert.ok(composition !== undefined)
    assert.ok(tracker !== undefined)
    const live = composition
    const parent = await live.createParent('perf-real-parent')
    // Primer: garante `request/header` no pai (o pedido lateral espelha o último).
    await live.send(parent, 'Primer: responda em uma frase curta.')
    const direct: number[] = []
    const ask: number[] = []
    for (let pair = 0; pair < PAIRS; pair += 1) {
      captured = undefined
      const askResult = await measureAskTtft(live.core, String(parent.id), `Pergunta lateral número ${pair}: responda em uma frase curta.`)
      if (captured === undefined) throw new Error('a captura do pedido lateral não viu o `llm/stream`')
      // Réplica DIRETA com as opções capturadas (sem o `signal` da pergunta já encerrada).
      const { signal: _signal, ...options } = captured as GenerateOptions & { signal?: AbortSignal }
      void _signal
      const started = performance.now()
      const directResult = await measureTtft(live.ctx.llm.stream(options as GenerateOptions), started)
      if (pair === 0) continue // 1.º par descartado (aquecimento de conexão/TLS).
      ask.push(askResult.firstTokenMs)
      direct.push(directResult.firstTokenMs)
    }
    const askSummary = summarize(ask)
    const directSummary = summarize(direct)
    const deltaP50 = askSummary.p50 - directSummary.p50
    console.log(`PERF-TABLE layer=real metric=ttft-direct n=${directSummary.n} p50=${directSummary.p50.toFixed(1)} p95=${percentile(direct, 95).toFixed(1)} ms`)
    console.log(`PERF-TABLE layer=real metric=ttft-ask n=${askSummary.n} p50=${askSummary.p50.toFixed(1)} p95=${percentile(ask, 95).toFixed(1)} ms`)
    console.log(`PERF-CHECK layer=real ttft-delta-p50=${deltaP50.toFixed(1)} ms flag=150 ms (informativo; a F5-05 registra se não foi executado)`)
    assert.equal(ask.length, PAIRS - 1)
    assert.equal(direct.length, PAIRS - 1)
    if (deltaP50 > 150) console.log(`PERF-WARN layer=real TTFT do /btw ${deltaP50.toFixed(1)} ms acima do direto (sinal vermelho; investigar antes do F5-RC)`)
  })
})
