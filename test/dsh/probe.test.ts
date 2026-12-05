/**
 * TEMPORARY probe v3 (F1-09) — delete before delivery.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions, Message, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { BtwCore } from '../../src/host/service.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { composeReal } from '../helpers/composition.ts'
import {
  allAnsweredOpenStep, DEFAULT_TOOLS, orphanInClosedTurn, partialParallelBatch, pendingToolCall,
  sessionFromMessages, streamingFirstStep,
} from '../helpers/session-builder.ts'
import { corruptHistory, genHistory, TAIL_KINDS } from '../helpers/gen-history.ts'
import { wireBody } from '../helpers/wire-diff.ts'
import { snapshotWorld, diffWorld } from '../helpers/diff-session.ts'

const skip = dshSkip()

function toolFixture(name: string, onStart?: () => void, gate?: Promise<void>) {
  return {
    name,
    description: `Fixture tool ${name}.`,
    parameters: { ms: { type: 'number', description: 'ms' } },
    async execute(): Promise<readonly { type: 'text'; text: string }[]> {
      onStart?.()
      if (gate !== undefined) await gate
      return [{ type: 'text' as const, text: `${name} done` }]
    },
  }
}

function gate(): { until: Promise<void>; release(): void } {
  let release: () => void = () => {}
  const until = new Promise<void>((resolve) => { release = resolve })
  return { until, release: () => release() }
}

async function collect(gen: AsyncGenerator<BtwChunk, void, void>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

const ROUTE = { provider: 'deepseek-official', model: 'mock-model' } as const

/** Log the request/header the real loop would already have written. */
function ensureHeader(session: Session, route: { provider: string; model: string }, tools = true): void {
  if (session.requestHeader() !== undefined) return
  ;(session as unknown as { append(type: string, data: unknown): unknown }).append('request/header', {
    header: {
      config: { ...route },
      ...tools ? { tools: [...DEFAULT_TOOLS] } : {},
    },
    reason: 'initial',
  })
}

describe('probe v3', { skip }, () => {
  it('C2 partial parallel real batch', async (t) => {
    const startedFast = { done: false }
    const startedSlow = gate()
    let slowStarted = false
    const slow2Gate = gate()
    let slow2Started = false
    const composition = await composeReal({
      mock: { sequence: ['success'], repeatLast: true },
      model: 'mock-model',
      tools: [
        toolFixture('fast', () => { startedFast.done = true }),
        toolFixture('slow', () => { slowStarted = true }, startedSlow.until),
        toolFixture('slow2', () => { slow2Started = true }, slow2Gate.until),
      ],
      parentRouter: [
        {
          blocks: [
            { type: 'text', text: 'vou ler os três' },
            { type: 'tool-call', id: 'call-a', name: 'fast', arguments: '{}' },
            { type: 'tool-call', id: 'call-b', name: 'slow', arguments: '{}' },
            { type: 'tool-call', id: 'call-c', name: 'slow2', arguments: '{}' },
          ],
        },
        { blocks: [{ type: 'text', text: 'pronto' }] },
      ],
    })
    let settled: Promise<void> | undefined
    try {
      const parent = await composition.createParent('probe-c2')
      const seen: string[] = []
      ;(composition.ctx as unknown as { on(n: string, l: unknown): () => void }).on(
        'session/event',
        (session: Session, event: SessionEvent) => {
          const data = event.data as { callId?: string; message?: { toolCallId?: string } }
          seen.push(`${event.type}:${data.callId ?? data.message?.toolCallId ?? ''}`)
        },
      )
      settled = composition.send(parent, 'leia os três')
      const waitFor = async (predicate: () => boolean, label: string): Promise<void> => {
        const started = Date.now()
        while (!predicate()) {
          if (Date.now() - started > 10_000) throw new Error(`timeout ${label}`)
          await new Promise(resolve => setImmediate(resolve))
        }
      }
      await waitFor(
        () => seen.includes('tool/call:call-b') && seen.includes('tool/call:call-c') && seen.includes('tool/result:call-a'),
        'A result + B/C start',
      )
      t.diagnostic(`c2 seen=${seen.join('|')}`)
      t.diagnostic(`c2 status=${parent.status} requests=${composition.server.requests.length}`)
      assert.equal(startedFast.done, true)
      assert.equal(slowStarted, true)
      assert.equal(slow2Started, true)
      const before = await snapshotWorld(composition, parent.session)
      const core = new BtwCore(composition.ctx)
      const chunks = await collect(core.ask(String(parent.session.id), 'e agora?'))
      const after = await snapshotWorld(composition, parent.session)
      const accepted = chunks[0] as Extract<BtwChunk, { kind: 'accepted' }>
      t.diagnostic(`c2 chunks=${chunks.map((c) => c.kind).join(',')} openTurn=${accepted.openTurn}`)
      t.diagnostic(`c2 diff=${JSON.stringify(diffWorld(before, after).reasons)}`)
      t.diagnostic(`c2 reqCount=${composition.server.requests.length}`)
      t.diagnostic(`c2 body=${JSON.stringify(wireBody(composition.server, 0)).slice(0, 2000)}`)
      startedSlow.release()
      slow2Gate.release()
      await settled
      t.diagnostic(`c2 finished status=${parent.status} requests=${composition.server.requests.length}`)
    } finally {
      startedSlow.release()
      slow2Gate.release()
      await settled?.catch(() => {})
      await composition.close()
    }
  })

  it('C3-C6 fabricated scenarios with route + header', async (t) => {
    const composition = await composeReal({
      mock: { sequence: ['success'], repeatLast: true },
      agents: 'fake',
      model: 'mock-model',
      sessionLog: false,
      persistence: false,
    })
    try {
      const fake = composition.fakeAgents
      assert.ok(fake !== undefined)
      const store = (composition.ctx as unknown as { sessions: never }).sessions
      const cases = [
        ['streamingFirstStep', streamingFirstStep],
        ['pendingToolCall', pendingToolCall],
        ['partialParallelBatch', partialParallelBatch],
        ['allAnsweredOpenStep', allAnsweredOpenStep],
        ['orphanInClosedTurn', orphanInClosedTurn],
      ] as const
      const core = new BtwCore(composition.ctx)
      for (const [name, make] of cases) {
        const session = make(composition.dsh, { id: `probe-${name}`, route: ROUTE, store })
        ensureHeader(session, ROUTE)
        fake.registerSession(session)
        const chunks = await collect(core.ask(`probe-${name}`, 'por quê?'))
        const accepted = chunks[0] as Extract<BtwChunk, { kind: 'accepted' }>
        const done = chunks.at(-1) as { kind: string; exchange?: { openTurn: boolean } }
        t.diagnostic(`c3 ${name} kinds=${chunks.map((c) => c.kind).join(',')} openTurn=${String(accepted.openTurn)} doneOpen=${String(done.exchange?.openTurn)} reqs=${composition.server.requests.length}`)
        if (done.kind === 'error') t.diagnostic(`c3 ${name} ERROR=${JSON.stringify(done)}`)
        const body = wireBody(composition.server, composition.server.requests.length - 1)
        t.diagnostic(`c3 ${name} body=${JSON.stringify(body.messages).slice(0, 700)}`)
      }
    } finally {
      await composition.close()
    }
  })

  it('D2 corrupted history seeding + timing', async (t) => {
    const composition = await composeReal({
      mock: { sequence: ['success'], repeatLast: true, chunkDelayMs: 0 },
      agents: 'fake',
      model: 'deepseek-flash',
      sessionLog: false,
      persistence: false,
    })
    try {
      const fake = composition.fakeAgents
      assert.ok(fake !== undefined)
      const dsh = composition.dsh
      const core = new BtwCore(composition.ctx, { suffixFraming: 'append' })
      const n = 60
      const started = Date.now()
      let ok = 0
      let failures = 0
      for (let i = 0; i < n; i++) {
        const tailKind = TAIL_KINDS[i % TAIL_KINDS.length] as (typeof TAIL_KINDS)[number]
        const history = genHistory({ seed: 1000 + i, tailKind })
        const corrupted = tailKind === 'idle' || tailKind === 'in-flight-request'
          ? corruptHistory(history, 55 + i)
          : undefined
        const messages = (corrupted?.messages ?? history.messages) as readonly Message[]
        let session: Session
        try {
          session = sessionFromMessages(dsh, messages, { id: `probe-d-${i}`, openTail: tailKind !== 'idle' })
        } catch (error) {
          failures += 1
          t.diagnostic(`d2 seed-fail i=${i} tail=${tailKind} err=${String(error).slice(0, 180)}`)
          continue
        }
        ;(session as unknown as { append(type: string, data: unknown): unknown }).append('request/header', {
          header: { config: { provider: 'deepseek-official', model: 'deepseek-flash' }, tools: [...DEFAULT_TOOLS] },
          reason: 'initial',
        })
        fake.registerSession(session)
        const chunks = await collect(core.ask(`probe-d-${i}`, 'Why?'))
        const done = chunks.at(-1)
        if (done?.kind === 'done') ok += 1
        else t.diagnostic(`d2 ask-fail i=${i} tail=${tailKind} corrupted=${corrupted !== undefined} last=${JSON.stringify(done).slice(0, 300)}`)
      }
      t.diagnostic(`d2 timing=${Date.now() - started}ms ok=${ok} seedFailures=${failures} requests=${composition.server.requests.length}`)
    } finally {
      await composition.close()
    }
  })

  it('E textual tool call variant + G stall/G8', async (t) => {
    const textual = await composeReal({
      mock: {
        sequence: ['tool_call_success', 'success', 'success'],
        successText: 'I would call <tool_call>{"name":"lookup","arguments":{"key":"x"}}</tool_call>',
        toolName: 'lookup',
        toolArguments: '{"key":"x"}',
      },
      model: 'mock-model',
      tools: [{
        name: 'lookup',
        description: 'Look up one stored value by key.',
        parameters: { key: { type: 'string', description: 'key' } },
        async execute() { return [{ type: 'text' as const, text: 'v' }] },
      }],
    })
    try {
      const parent = await textual.createParent('probe-etext')
      await textual.send(parent, 'use lookup')
      t.diagnostic(`etext execs=${JSON.stringify(textual.observed.toolExecutions)}`)
      const core = new BtwCore(textual.ctx)
      const chunks = await collect(core.ask(String(parent.session.id), 'q'))
      t.diagnostic(`etext chunks=${chunks.map((c) => c.kind).join(',')} execsAfter=${JSON.stringify(textual.observed.toolExecutions)}`)
    } finally {
      await textual.close()
    }

    for (const scenario of [
      { name: 'g10-stall', sequence: ['stall', 'success'], timeout: 500 },
      { name: 'g8-server', sequence: ['server_error', 'server_error', 'server_error', 'server_error', 'success'], timeout: 1000 },
    ] as const) {
      const composition = await composeReal({
        mock: { sequence: [...scenario.sequence], retryAfterMs: 1000 },
        agents: 'fake',
        model: 'mock-model',
        sessionLog: false,
        persistence: false,
        retry: { maxRetries: 5 },
        streamIdleTimeoutMs: scenario.timeout,
      })
      try {
        const builder = composition.newSession()
        builder.user('q').assistantText('a').endStep().endTurn()
        const { FakeClock } = await import('../helpers/clock.ts')
        const clock = new FakeClock()
        const retries: Array<{ attempt: number; delayMs: number; code: string }> = []
        const core = new BtwCore(composition.ctx, {}, {
          scheduler: clock,
          random: () => 0.5,
          onRetry: (info) => { retries.push({ ...info }) },
        })
        const pending = collect(core.ask(String(builder.session.id), 'q'))
        let finished = false
        let finalChunks: BtwChunk[] = []
        void pending.then((value) => { finalChunks = value; finished = true })
        const waitFor = async (predicate: () => boolean, label: string): Promise<void> => {
          const started = Date.now()
          while (!predicate()) {
            if (Date.now() - started > 20_000) throw new Error(`timeout ${label}`)
            await new Promise(resolve => setImmediate(resolve))
          }
        }
        let handled = 0
        for (;;) {
          await waitFor(() => finished || retries.length > handled, `${scenario.name} retry-or-finish`)
          if (finished) break
          await clock.untilPending()
          await clock.advance(retries[handled]!.delayMs)
          handled += 1
        }
        t.diagnostic(`${scenario.name} final=${finalChunks.map((c) => c.kind).join(',')} retries=${JSON.stringify(retries)} requests=${composition.server.requests.length}`)
      } finally {
        await composition.close()
      }
    }
  })

  it('C1 statuses/inbox deltas during ask', async (t) => {
    const started = { done: false }
    const hang = gate()
    const composition = await composeReal({
      mock: { sequence: ['tool_call_success', 'success', 'success'], toolName: 'slow', toolArguments: '{}' },
      tools: [toolFixture('slow', () => { started.done = true }, hang.until)],
      model: 'mock-model',
    })
    try {
      const parent = await composition.createParent('probe-c1b')
      const settled = composition.send(parent, 'use slow')
      const waitFor = async (predicate: () => boolean, label: string): Promise<void> => {
        const startedAt = Date.now()
        while (!predicate()) {
          if (Date.now() - startedAt > 10_000) throw new Error(`timeout ${label}`)
          await new Promise(resolve => setImmediate(resolve))
        }
      }
      await waitFor(() => started.done, 'slow started')
      const inboxBefore = composition.observed.inbox.length
      const statusesBefore = composition.observed.statuses.length
      const core = new BtwCore(composition.ctx)
      const pending = collect(core.ask(String(parent.session.id), 'what is it doing?'))
      await waitFor(() => composition.server.requests.length === 2, 'lateral request')
      const statusesDuring = composition.observed.statuses.slice(statusesBefore)
      const inboxDuring = composition.observed.inbox.slice(inboxBefore)
      const chunks = await pending
      const accepted = chunks[0] as Extract<BtwChunk, { kind: 'accepted' }>
      const done = chunks.at(-1) as Extract<BtwChunk, { kind: 'done' }>
      const statusesAfter = composition.observed.statuses.slice(statusesBefore)
      const inboxAfter = composition.observed.inbox.slice(inboxBefore)
      t.diagnostic(`c1b acceptedOpen=${accepted.openTurn} doneOpen=${done.exchange.openTurn} statusDuring=${JSON.stringify(statusesDuring)} statusAfter=${JSON.stringify(statusesAfter)} inbox=${JSON.stringify(inboxAfter)}`)
      hang.release()
      await settled
      t.diagnostic(`c1b parent status=${parent.status}`)
    } finally {
      await composition.close()
    }
  })
})
