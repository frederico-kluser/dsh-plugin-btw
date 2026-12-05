/**
 * S6 — Limites DoS: pergunta, concorrência, bytes, watchdog, memória (F5-04/T6;
 * N8/ADR-14).
 *
 * Relógio FALSO (`FakeClock`) + `ScriptedAdapter` + `composeLight`: nenhum
 * `sleep` real. Casos:
 * - pergunta: 8.000 chars passa; 8.001 e 10 MiB ⇒ `btw/too-long` SEM
 *   `prepareCall` (= 0 `stream()`) e armazém intacto;
 * - 1.000 `ask` concorrentes na MESMA sessão ⇒ exatamente 1 admitido e 999
 *   `btw/busy` imediatos (o adaptador segura o 1.º `stream()` num *gate* até os
 *   outros terminarem);
 * - 1.000 `ask` em 50 sessões ⇒ `maxInFlight ≤ 4` (teto global ADR-14), todos os
 *   geradores terminam e os contadores voltam à linha de base;
 * - resposta de 10 MiB em chunks de 1 KiB ⇒ ≤ 262.144 bytes encaminhados, abort
 *   cedo (≤ 258 deltas) e `degraded: 'max-tokens'`;
 * - fluxo mudo / *stall* antes do 1.º chunk ⇒ o teto de silêncio do 1.º chunk
 *   (`resilience.firstChunkTimeoutMs`, 180.000 ms) aborta SEM retry, libera o
 *   *slot* e a próxima `ask` funciona (F4-02); o fluxo que emite o 1.º chunk e
 *   trava ⇒ o watchdog de duração total (`limits.watchdogMs`, 600.000 ms)
 *   aborta e libera o *slot* (F1-08) — os dois níveis, ambos no relógio falso;
 * - teto de memória do armazém (60 sessões × 20 trocas de 256 KiB) e do
 *   `InflightTracker` (100 MiB, 1.000 sessões) dentro dos tetos.
 */

import { describe, it, test } from 'node:test'
import assert from 'node:assert/strict'
import { BtwCore } from '../../src/host/service.ts'
import type { BtwCoreDeps } from '../../src/host/service.ts'
import { DEFAULT_INFLIGHT_LIMITS, InflightTracker } from '../../src/host/inflight.ts'
import { DEFAULT_THREAD_CAPS, createThreadStore } from '../../src/host/store.ts'
import { DEFAULT_BTW_CONFIG, resolveConfig } from '../../src/shared/config.ts'
import type { BtwConfig } from '../../src/shared/config.ts'
import type { BtwChunk, BtwExchange } from '../../src/shared/wire.ts'
import { FakeClock } from '../helpers/clock.ts'
import { composeLight } from '../helpers/composition.ts'
import type { LightComposition } from '../helpers/composition.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { MAX_ANSWER_BYTES, MAX_QUESTION_CHARS, WATCHDOG_MS } from './_support/constants.ts'

const skipWorld = dshSkip()

/** Chunks de fábrica por tipo. */
type ErrorChunk = Extract<BtwChunk, { kind: 'error' }>
type DoneChunk = Extract<BtwChunk, { kind: 'done' }>

/** Coleta um gerador. */
async function drain(gen: AsyncGenerator<BtwChunk, void, void>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

/** Espera sem sleep real. */
async function waitFor(predicate: () => boolean, label: string, deadlineMs = 20_000): Promise<void> {
  const { setImmediate: tick } = await import('node:timers/promises')
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > deadlineMs) assert.fail(`timed out waiting for ${label}`)
    await tick()
  }
}

/** Sessão-pai ociosa. */
function idleSession(composition: LightComposition, id?: string): { readonly id: string } {
  const builder = composition.newSession(id === undefined ? {} : { id })
  builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
  return { id: String(builder.session.id) }
}

/** Extrai o terminal de erro. */
function asError(chunks: readonly BtwChunk[]): ErrorChunk {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'error', `esperava error (kinds: ${chunks.map(chunk => chunk.kind).join(',')})`)
  return last as ErrorChunk
}

/** Extrai o terminal done. */
function asDone(chunks: readonly BtwChunk[]): DoneChunk {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'done', `esperava done (kinds: ${chunks.map(chunk => chunk.kind).join(',')})`)
  return last as DoneChunk
}

/** Gate manual (substitui sleep/espera). */
interface Gate {
  readonly until: Promise<void>
  release(): void
}

/** Cria um gate. */
function openGate(): Gate {
  let release: () => void = () => {}
  const until = new Promise<void>((resolve) => { release = resolve })
  return { until, release }
}

/** Troca de 256 KiB (pergunta + resposta) para o teto do armazém. */
function bigExchange(id: string, at: string): BtwExchange {
  return {
    id,
    question: 'q'.repeat(1024),
    answer: `a${'x'.repeat(MAX_ANSWER_BYTES - 1)}`,
    at,
    openTurn: false,
  }
}

/** Data ISO deslocada em segundos (entradas distintas por `at`). */
function iso(seconds: number): string {
  return new Date(Date.parse('2026-12-04T00:00:00.000Z') + seconds * 1000).toISOString()
}

describe('S6: limites DoS', { skip: skipWorld }, () => {
  it('S6-1 pergunta: 8.000 passa; 8.001 e 10 MiB ⇒ btw/too-long sem prepareCall', async () => {
    const composition = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }] })
    try {
      const session = idleSession(composition)
      const clock = new FakeClock()
      const core = new BtwCore(composition.ctx, {}, { scheduler: clock, random: () => 0.5 })
      assert.equal(MAX_QUESTION_CHARS, 8_000)
      assert.equal(asDone(await drain(core.ask(session.id, 'x'.repeat(8_000)))).exchange.answer, 'ok')
      const callsAfterHappy = composition.adapter.calls.length
      assert.equal(callsAfterHappy, 1)
      for (const length of [8_001, 10 * 1024 * 1024]) {
        const chunks = await drain(core.ask(session.id, 'y'.repeat(length)))
        assert.equal(chunks.length, 1, `${length}: só o chunk de erro`)
        assert.equal(asError(chunks).code, 'btw/too-long')
        assert.equal(asError(chunks).retryable, false)
      }
      assert.equal(composition.adapter.calls.length, callsAfterHappy, 'btw/too-long não chama o adaptador')
      assert.equal(clock.pending(), 0)
    } finally {
      await composition.close()
    }
  })

  it('S6-2 1.000 ask na MESMA sessão ⇒ 1 admitido, 999 btw/busy imediatos', async () => {
    const gate = openGate()
    const composition = await composeLight({
      script: [{ blocks: [{ type: 'text', text: 'segura' }], gate: { afterChunks: 1, until: gate.until } }],
      repeatLast: true,
    })
    try {
      const session = idleSession(composition)
      const clock = new FakeClock()
      const core = new BtwCore(composition.ctx, { limits: { maxActivePerSession: 1 } }, { scheduler: clock, random: () => 0.5 })
      const launches = Array.from({ length: 1_000 }, () => drain(core.ask(session.id, 'q')))
      await waitFor(() => composition.adapter.inFlight === 1, 'o 1.º stream chegar ao gate')
      assert.equal(core.isBusy(session.id), true)
      const results = await Promise.all(launches.map(async (promise) => {
        // Deixa o 1.º stream preso no gate; os demais resolvem na hora.
        return await Promise.race([promise, Promise.resolve<BtwChunk[]>([])])
      }))
      // Os 999 recusados já terminaram sem tocar o adaptador.
      const busy = results.filter(chunks => chunks.length === 1 && asError(chunks).code === 'btw/busy')
      assert.equal(busy.length, 999, `999 btw/busy (tem ${busy.length})`)
      assert.equal(composition.adapter.calls.length, 1, 'btw/busy não chama o adaptador')
      gate.release()
      const admitted = await launches[0]
      if (admitted === undefined) assert.fail('a 1.ª ask deve existir')
      assert.equal(asDone(admitted).exchange.answer, 'segura')
      await waitFor(() => core.activeCount() === 0, 'slot liberado')
      assert.equal(asDone(await drain(core.ask(session.id, 'depois'))).exchange.answer, 'segura')
      assert.equal(clock.pending(), 0)
    } finally {
      gate.release()
      await composition.close()
    }
  })

  it('S6-3 1.000 ask em 50 sessões ⇒ maxInFlight ≤ 4, todos terminam e contadores voltam', async () => {
    const gate = openGate()
    const composition = await composeLight({
      script: [{ blocks: [{ type: 'text', text: 'x' }], gate: { afterChunks: 1, until: gate.until } }],
      repeatLast: true,
    })
    try {
      const sessions = Array.from({ length: 50 }, (_, index) => idleSession(composition, `sessao-${index}`))
      const clock = new FakeClock()
      const core = new BtwCore(composition.ctx, {}, { scheduler: clock, random: () => 0.5 })
      const launches: Promise<BtwChunk[]>[] = []
      for (const session of sessions) {
        for (let round = 0; round < 20; round += 1) launches.push(drain(core.ask(session.id, 'q')))
      }
      assert.equal(launches.length, 1_000)
      await waitFor(() => composition.adapter.inFlight === 4, 'os 4 slots globais ocupados')
      const maxInFlight = composition.adapter.inFlight
      assert.ok(maxInFlight <= 4, `maxInFlight ${maxInFlight} ≤ 4`)
      assert.equal(core.activeCount(), 4)
      gate.release()
      const results = await Promise.all(launches)
      const terminals = results.filter(chunks => chunks.at(-1)?.kind === 'done')
      assert.equal(terminals.length, 4, 'exatamente 4 concluíram; o resto foi btw/busy')
      const busy = results.filter(chunks => chunks.at(-1)?.kind === 'error' && asError(chunks).code === 'btw/busy')
      assert.equal(busy.length, 996)
      await waitFor(() => core.activeCount() === 0, 'contadores voltam a 0')
      assert.equal(core.activeCount(undefined), 0)
      assert.equal(core.isBusy(sessions[0]?.id ?? ''), false)
      assert.equal(clock.pending(), 0, 'nenhum timer vazado')
      assert.ok(DEFAULT_BTW_CONFIG.limits.maxActiveGlobal === 4)
    } finally {
      gate.release()
      await composition.close()
    }
  })

  it('S6-4 resposta de 10 MiB em chunks de 1 KiB ⇒ ≤ 262.144 bytes, abort cedo e degraded', async () => {
    const tenMiB = 10 * 1024 * 1024
    const composition = await composeLight({
      script: [{ blocks: [{ type: 'text', text: 'a'.repeat(tenMiB), deltas: tenMiB / 1024 }] }],
    })
    try {
      const session = idleSession(composition)
      const clock = new FakeClock()
      const core = new BtwCore(composition.ctx, {}, { scheduler: clock, random: () => 0.5 })
      const chunks = await drain(core.ask(session.id, 'q'))
      assert.equal(MAX_ANSWER_BYTES, 262_144)
      const done = asDone(chunks)
      assert.equal(new TextEncoder().encode(done.exchange.answer).length <= MAX_ANSWER_BYTES, true, 'answer ≤ 262.144 bytes')
      assert.equal(done.exchange.degraded, 'max-tokens')
      const deltas = chunks.filter(chunk => chunk.kind === 'text-delta')
      assert.ok(deltas.length <= MAX_ANSWER_BYTES / 1024 + 2, `deltas produzidos ${deltas.length} ≤ 258`)
      assert.equal(composition.adapter.calls[0]?.signal?.aborted, true, 'o stream foi abortado cedo')
      assert.equal(composition.adapter.inFlight, 0)
      assert.equal(clock.pending(), 0)
    } finally {
      await composition.close()
    }
  })

  it('S6-5 teto do 1.º chunk (silêncio do provedor, relógio falso): fluxo mudo aborta, libera o slot e a próxima ask funciona', async () => {
    let call = 0
    const composition = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }], repeatLast: true })
    try {
      const session = idleSession(composition)
      const clock = new FakeClock()
      const streamSide: NonNullable<BtwCoreDeps['streamSide']> = async function* (prepared, options) {
        call += 1
        if (call === 1) {
          // Fluxo "infinito": nunca emite chunk e só termina no abort do teto do 1.º chunk.
          await new Promise<void>((resolve) => {
            if (options.signal?.aborted === true) { resolve(); return }
            options.signal?.addEventListener('abort', () => { resolve() }, { once: true })
          })
          return
        }
        yield* prepared.stream(options)
      }
      const core = new BtwCore(composition.ctx, {}, { scheduler: clock, random: () => 0.5, streamSide })
      const firstChunkMs = DEFAULT_BTW_CONFIG.resilience.firstChunkTimeoutMs
      assert.equal(firstChunkMs, 180_000, 'default do teto de silêncio do 1.º chunk (F4-02)')
      const pending = drain(core.ask(session.id, 'q'))
      // Espera o timer ESPECÍFICO do teto (o `watchdog` de 600 s também está pendente).
      await waitFor(() => clock.timers().some(timer => timer.ms === firstChunkMs), 'teto do 1.º chunk armado')
      await clock.advance(firstChunkMs)
      const chunks = await pending
      const error = asError(chunks)
      assert.equal(error.code, 'btw/provider')
      assert.match(error.message, /primeiro trecho/u, 'o teto do 1.º chunk responde ANTES do watchdog total')
      assert.ok(error.message.length <= 300)
      await waitFor(() => core.activeCount() === 0, 'slot liberado após o teto do 1.º chunk')
      assert.equal(clock.pending(), 0, 'todos os timers foram desarmados (inclusive o watchdog)')
      // A próxima ask volta a funcionar (o slot não ficou preso).
      const next = await drain(core.ask(session.id, 'q'))
      assert.equal(asDone(next).exchange.answer, 'ok')
    } finally {
      await composition.close()
    }
  })

  it('S6-5b watchdog de duração total (relógio falso): fluxo que emite o 1.º chunk e trava aborta em 600.000 ms', async () => {
    const composition = await composeLight({
      script: [
        { hang: true, blocks: [{ type: 'text', text: 'parcial' }] },
        { blocks: [{ type: 'text', text: 'ok' }] },
      ],
    })
    try {
      const session = idleSession(composition)
      const clock = new FakeClock()
      const core = new BtwCore(composition.ctx, {}, { scheduler: clock, random: () => 0.5 })
      assert.equal(WATCHDOG_MS, 600_000)
      const pending = drain(core.ask(session.id, 'q'))
      await waitFor(() => clock.timers().some(timer => timer.ms === WATCHDOG_MS), 'watchdog de duração total armado')
      await clock.advance(WATCHDOG_MS)
      const chunks = await pending
      const error = asError(chunks)
      assert.equal(error.code, 'btw/provider')
      assert.match(error.message, /watchdog/u, 'teto absoluto de 600 s')
      assert.ok(error.message.length <= 300)
      await waitFor(() => core.activeCount() === 0, 'slot liberado após o watchdog')
      assert.equal(clock.pending(), 0, 'o timer do watchdog foi desarmado')
      // A próxima ask volta a funcionar (o slot não ficou preso).
      const next = await drain(core.ask(session.id, 'q'))
      assert.equal(asDone(next).exchange.answer, 'ok')
    } finally {
      await composition.close()
    }
  })

  it('S6-6 teto do armazém: 60 sessões × 20 trocas de 256 KiB ≤ maxTotalChars (16 MiB)', async () => {
    const store = createThreadStore({ getConfig: () => resolveConfig({ persistence: 'memory' }) })
    try {
      await store.ready
      for (let session = 0; session < 60; session += 1) {
        const sessionId = `sessao-memoria-${session}`
        for (let index = 0; index < 20; index += 1) {
          const exchange = bigExchange(`e-${session}-${index}`, iso(session * 20 + index))
          store.begin(sessionId, exchange.id)
          store.commit(sessionId, exchange)
        }
      }
      const retained = [...Array.from({ length: 60 }, (_, index) => store.list(`sessao-memoria-${index}`))]
        .flat()
        .reduce((total, exchange) => total + exchange.question.length + exchange.answer.length + (exchange.reasoning?.length ?? 0), 0)
      assert.ok(retained <= DEFAULT_THREAD_CAPS.maxTotalChars, `retido ${retained} ≤ ${DEFAULT_THREAD_CAPS.maxTotalChars}`)
      assert.ok(DEFAULT_THREAD_CAPS.maxTotalChars === 16 * 1024 * 1024)
      assert.ok(retained > 0, 'algo é retido (não é zero por acidente)')
      const sessionCount = Array.from({ length: 60 }, (_, index) => store.list(`sessao-memoria-${index}`))
        .filter(rows => rows.length > 0).length
      assert.ok(sessionCount <= DEFAULT_THREAD_CAPS.maxSessions, `sessões ${sessionCount} ≤ ${DEFAULT_THREAD_CAPS.maxSessions}`)
    } finally {
      await store.dispose()
    }
  })

  it('S6-7 flood do InflightTracker (~100 MiB, 1.000 sessões) fica nos tetos de memória', async () => {
    const tracker = new InflightTracker()
    const chunk = 'x'.repeat(1024)
    // ~100 MiB no total: 1.000 sessões × 103 chunks de 1 KiB.
    for (let session = 0; session < 1_000; session += 1) {
      const sessionId = `sessao-flood-${session}`
      const agent = { id: sessionId, session: { id: sessionId } }
      tracker.handleAssistantStream({ agent, frame: { type: 'start', attemptId: `attempt-${session}` } })
      for (let index = 0; index < 103; index += 1) {
        tracker.handleAssistantStream({
          agent,
          frame: { type: 'chunk', attemptId: `attempt-${session}`, chunk: { type: 'text-delta', text: chunk } },
        })
      }
    }
    assert.ok(tracker.size <= DEFAULT_INFLIGHT_LIMITS.maxSessions, `sessões ${tracker.size} ≤ ${DEFAULT_INFLIGHT_LIMITS.maxSessions}`)
    let inspected = 0
    for (let session = 0; session < 1_000; session += 1) {
      const snapshot = tracker.snapshot(`sessao-flood-${session}`)
      if (snapshot === undefined || snapshot.stream === undefined) continue
      inspected += 1
      assert.ok(
        snapshot.stream.text.length <= DEFAULT_INFLIGHT_LIMITS.maxPartialChars,
        `texto parcial ${snapshot.stream.text.length} ≤ ${DEFAULT_INFLIGHT_LIMITS.maxPartialChars}`,
      )
      assert.ok(snapshot.stream.bufferChars <= 2 * DEFAULT_INFLIGHT_LIMITS.maxPartialChars)
    }
    assert.ok(inspected > 0, 'alguma sessão viva foi inspecionada')
    tracker.clear()
    assert.equal(tracker.size, 0)
  })
})

test('S6-8 limites vêm SÓ da config (sem literal duplicado no código)', () => {
  const config: BtwConfig = resolveConfig({})
  assert.equal(config.limits.maxQuestionChars, 8_000)
  assert.equal(config.limits.maxAnswerBytes, 262_144)
  assert.equal(config.limits.maxActivePerSession, 1)
  assert.equal(config.limits.maxActiveGlobal, 4)
  assert.equal(config.limits.watchdogMs, 600_000)
  // Respostas acima do teto da config são rejeitadas na validação (não clamp).
  assert.throws(() => resolveConfig({ limits: { maxAnswerBytes: 1023 } }))
})
