/**
 * TEMPORARY probe (F1-09) — delete before delivery.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions, Message, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { BtwCore } from '../../src/host/service.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { composeReal } from '../helpers/composition.ts'
import { orphanInClosedTurn, sessionFromMessages, DEFAULT_TOOLS } from '../helpers/session-builder.ts'
import { genHistory } from '../helpers/gen-history.ts'
import { assertPrefixParity, compareOptionsPrefix, wireBody } from '../helpers/wire-diff.ts'
import { FakeClock } from '../helpers/clock.ts'
import { registerBtwExclusion } from '../../src/host/dsh-compat.ts'
import { diffWorld, snapshotWorld } from '../helpers/diff-session.ts'

const skip = dshSkip()

function lookupTool() {
  return {
    name: 'lookup',
    description: 'Look up one stored value by key.',
    parameters: { key: { type: 'string', description: 'The key to look up.' } },
    async execute(args: Record<string, unknown>) {
      return [{ type: 'text' as const, text: `value(${String(args['key'])}) = azul` }]
    },
  }
}

function slowTool(onStart: () => void, gate: Promise<void>) {
  return {
    name: 'slow',
    description: 'Wait for the requested number of milliseconds.',
    parameters: { ms: { type: 'number', description: 'ms' } },
    async execute() {
      onStart()
      await gate
      return [{ type: 'text' as const, text: 'slow done' }]
    },
  }
}

function lateTool() {
  return {
    name: 'late_tool',
    description: 'Registered mid-session.',
    parameters: { note: { type: 'string', description: 'note' } },
    async execute() {
      return [{ type: 'text' as const, text: 'late' }]
    },
  }
}

async function collect(gen: AsyncGenerator<BtwChunk, void, void>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

function gate(): { until: Promise<void>; release(): void } {
  let release: () => void = () => {}
  const until = new Promise<void>((resolve) => { release = resolve })
  return { until, release: () => release() }
}

async function waitFor(predicate: () => boolean, label: string, deadlineMs = 10_000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > deadlineMs) throw new Error(`timed out: ${label}`)
    await new Promise(resolve => setImmediate(resolve))
  }
}

function startedSignal(): { until: Promise<void>; signal(): void } {
  let signal: () => void = () => {}
  const until = new Promise<void>((resolve) => { signal = resolve })
  return { until, signal: () => signal() }
}

const sequence = ['tool_call_success', 'success', 'reasoning_success', 'success'] as const

describe('probe', { skip }, () => {
  it('A mock-model tool-added cell', async (t) => {
    const composition = await composeReal({
      mock: { sequence: [...sequence], toolName: 'lookup', toolArguments: '{"key":"deploy-color"}' },
      model: 'mock-model',
      tools: [lookupTool()],
    })
    try {
      const parent = await composition.createParent('probe-mock-added')
      await composition.send(parent, 'use lookup')
      composition.registerTool(lateTool())
      await composition.send(parent, 'e agora?')
      const core = new BtwCore(composition.ctx)
      const chunks = await collect(core.ask(String(parent.session.id), 'Why?'))
      t.diagnostic(`chunks ${chunks.map((c) => c.kind).join(',')}`)
      const n = composition.server.requests.length
      t.diagnostic(`requests=${n}`)
      const parentBody = wireBody(composition.server, n - 2)
      const lateralBody = wireBody(composition.server, n - 1)
      t.diagnostic(`parentTools=${JSON.stringify(parentBody.tools).slice(0, 400)}`)
      t.diagnostic(`parentMsgs=${JSON.stringify(parentBody.messages).slice(0, 1200)}`)
      t.diagnostic(`lateralMsgs=${JSON.stringify(lateralBody.messages).slice(0, 1600)}`)
      const report = assertPrefixParity(parentBody, lateralBody)
      t.diagnostic(`parity ok fused=${report.fusedLast} shared=${report.sharedMessages} extra=${JSON.stringify(report.extraKeysInLateral)}`)
      t.diagnostic(`maxTokens parent=${String(parentBody.max_tokens)} lateral=${String(lateralBody.max_tokens)}`)
    } finally {
      await composition.close()
    }
  })

  it('B zero-write + NEG1/NEG2', async (t) => {
    const composition = await composeReal({
      mock: { sequence: ['tool_call_success', 'success', 'success', 'success'], toolName: 'lookup', toolArguments: '{"key":"x"}' },
      model: 'mock-model',
      tools: [lookupTool()],
      sessionLog: true,
      persistence: true,
    })
    try {
      const streams: GenerateOptions[] = []
      ;(composition.ctx as unknown as { on(n: string, l: unknown): () => void }).on(
        'llm/stream',
        (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => {
          streams.push(options)
          return next()
        },
      )
      const parent = await composition.createParent('probe-b')
      await composition.send(parent, 'use lookup')
      t.diagnostic(`streams=${streams.length}`)
      const parentBody = wireBody(composition.server, 1)
      t.diagnostic(`parentHasLog=${parentBody['dsh_session_log'] !== undefined}`)

      const before = await snapshotWorld(composition, parent.session)
      const core = new BtwCore(composition.ctx)
      const chunks = await collect(core.ask(String(parent.session.id), 'q'))
      const after = await snapshotWorld(composition, parent.session)
      const diff = diffWorld(before, after)
      t.diagnostic(`ask done=${chunks.at(-1)?.kind} diff=${JSON.stringify(diff.reasons)}`)
      const lateral = wireBody(composition.server, 2)
      t.diagnostic(`lateralHasLog=${lateral['dsh_session_log'] !== undefined} lateralSidHeader=${String(composition.server.requests[2]?.headers['x-deepseek-harness-session-id'])}`)
      t.diagnostic(`lateralBodyKeys=${Object.keys(lateral).join(',')}`)

      // B-NEG1: replay the parent request with the parent sessionId and no exclusion.
      const parentOptions = streams.at(-1) as GenerateOptions
      const llm = (composition.ctx as unknown as { llm: { stream(o: GenerateOptions): AsyncIterable<StreamChunk> } }).llm
      const controller = new AbortController()
      const replayOptions = { ...parentOptions, sessionId: parent.session.id, purpose: 'btw', signal: controller.signal } as GenerateOptions
      for await (const _chunk of llm.stream(replayOptions)) { /* consume */ }
      const afterNeg1 = await snapshotWorld(composition, parent.session)
      const neg1Diff = diffWorld(before, afterNeg1)
      t.diagnostic(`neg1 diff=${JSON.stringify(neg1Diff.reasons)}`)
      const neg1Body = wireBody(composition.server, 3)
      t.diagnostic(`neg1HasLog=${neg1Body['dsh_session_log'] !== undefined}`)

      // B-NEG2: same with the F1-01 exclusion registered.
      const exclusion = registerBtwExclusion(composition.ctx, 'btw')
      t.diagnostic(`exclusion registered=${exclusion.registered}`)
      const before2 = await snapshotWorld(composition, parent.session)
      const controller2 = new AbortController()
      for await (const _chunk of llm.stream({ ...parentOptions, sessionId: parent.session.id, purpose: 'btw', signal: controller2.signal } as GenerateOptions)) { /* consume */ }
      const afterNeg2 = await snapshotWorld(composition, parent.session)
      t.diagnostic(`neg2 diff=${JSON.stringify(diffWorld(before2, afterNeg2).reasons)}`)
      const neg2Body = wireBody(composition.server, 4)
      t.diagnostic(`neg2HasLog=${neg2Body['dsh_session_log'] !== undefined}`)
      exclusion.dispose()
      const types = Object.keys(afterNeg1.typeCounts)
      t.diagnostic(`types=${types.join(',')}`)
    } finally {
      await composition.close()
    }
  })

  it('C1 open turn: lateral while tool hangs', async (t) => {
    const started = startedSignal()
    const hang = gate()
    const composition = await composeReal({
      mock: { sequence: ['tool_call_success', 'success', 'success'], toolName: 'slow', toolArguments: '{}' },
      tools: [slowTool(() => started.signal(), hang.until)],
      model: 'mock-model',
    })
    try {
      const parent = await composition.createParent('probe-c1')
      const streams: GenerateOptions[] = []
      ;(composition.ctx as unknown as { on(n: string, l: unknown): () => void }).on(
        'llm/stream',
        (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => {
          streams.push(options)
          return next()
        },
      )
      const settled = composition.send(parent, 'use slow')
      await started.until
      t.diagnostic(`parentStatus=${parent.status} requests=${composition.server.requests.length} streams=${streams.length}`)
      const core = new BtwCore(composition.ctx)
      let firstDeltaWhileClosed = false
      // Drive manually to observe the first delta before releasing the gate.
      const gen = core.ask(String(parent.session.id), 'what is it doing?')
      const manual: BtwChunk[] = []
      for (;;) {
        const step = await gen.next()
        if (step.done === true) break
        manual.push(step.value)
        if (step.value.kind === 'text-delta') {
          firstDeltaWhileClosed = true
          break
        }
      }
      t.diagnostic(`manual chunks=${manual.map((c) => c.kind).join(',')} firstDelta=${firstDeltaWhileClosed}`)
      // drain the rest
      for (;;) {
        const step = await gen.next()
        if (step.done === true) break
        manual.push(step.value)
      }
      const accepted = manual[0] as Extract<BtwChunk, { kind: 'accepted' }>
      const done = manual.at(-1) as Extract<BtwChunk, { kind: 'done' }>
      t.diagnostic(`accepted.openTurn=${accepted.openTurn} done=${done.kind} lastReq=${composition.server.requests.length}`)
      const n = composition.server.requests.length
      const body0 = wireBody(composition.server, 0)
      const body1 = wireBody(composition.server, 1)
      t.diagnostic(`c1 parentBody=${JSON.stringify(body0).slice(0, 900)}`)
      t.diagnostic(`c1 lateralBody=${JSON.stringify(body1).slice(0, 1600)}`)
      const report = assertPrefixParity(body0, body1)
      t.diagnostic(`c1 parity fused=${report.fusedLast} shared=${report.sharedMessages}`)
      t.diagnostic(`c1 lastLateralText=${JSON.stringify(body1.messages?.at(-1)).slice(0, 600)}`)
      t.diagnostic(`c1 preOpts=${JSON.stringify(compareOptionsPrefix(streams[0] as GenerateOptions, streams[1] as GenerateOptions))}`)
      hang.release()
      await settled
      t.diagnostic(`c1 parent finished status=${parent.status}`)
      t.diagnostic(`requests final=${n} / ${composition.server.requests.length}`)
      // close pending duplicate ask (it was started twice in this probe; harmless)
      void chunks
    } finally {
      await composition.close()
    }
  })

  it('E lateral tool-call degrades', async (t) => {
    const composition = await composeReal({
      mock: { sequence: ['tool_call_success', 'success', 'tool_call_success'], toolName: 'lookup', toolArguments: '{"key":"x"}' },
      tools: [lookupTool()],
      model: 'mock-model',
    })
    try {
      const parent = await composition.createParent('probe-e')
      await composition.send(parent, 'use lookup')
      t.diagnostic(`executions=${JSON.stringify(composition.observed.toolExecutions)}`)
      const core = new BtwCore(composition.ctx)
      const chunks = await collect(core.ask(String(parent.session.id), 'q'))
      t.diagnostic(`chunks=${chunks.map((c) => c.kind).join(',')} degraded=${JSON.stringify(chunks.filter(c => c.kind === 'degraded'))}`)
      t.diagnostic(`executionsAfter=${JSON.stringify(composition.observed.toolExecutions)}`)
      const n = composition.server.requests.length
      t.diagnostic(`requests=${n}`)
      const parentBody = wireBody(composition.server, n - 2)
      const lateralBody = wireBody(composition.server, n - 1)
      t.diagnostic(`e toolsEqual=${JSON.stringify(parentBody.tools) === JSON.stringify(lateralBody.tools)} toolChoice=${'tool_choice' in lateralBody}`)
    } finally {
      await composition.close()
    }
  })

  it('F abort slow_success', async (t) => {
    const composition = await composeReal({
      mock: {
        sequence: ['slow_success', 'success'],
        repeatLast: true,
        chunkDelayMs: 20,
        chunkSize: 4,
        successText: 'x'.repeat(400),
      },
      agents: 'fake',
      model: 'mock-model',
      sessionLog: false,
      persistence: false,
    })
    try {
      const builder = composition.newSession()
      builder.user('q').assistantText('a').endStep().endTurn()
      const session = builder.session
      const core = new BtwCore(composition.ctx)
      const controller = new AbortController()
      const gen = core.ask(String(session.id), 'q', { signal: controller.signal })
      let text = ''
      const kinds: string[] = []
      for (;;) {
        const step = await gen.next()
        if (step.done === true) break
        kinds.push(step.value.kind)
        if (step.value.kind === 'text-delta') {
          text += step.value.text
          controller.abort()
        }
      }
      t.diagnostic(`f1 kinds=${kinds.join(',')} textLen=${text.length} active=${core.activeCount()}`)
      const chunks2 = await collect(core.ask(String(session.id), 'again'))
      t.diagnostic(`f1 second=${chunks2.map((c) => c.kind).join(',')}`)
    } finally {
      await composition.close()
    }
  })

  it('G rate_limit retry with FakeClock', async (t) => {
    const composition = await composeReal({
      mock: { sequence: ['rate_limit', 'success'], retryAfterMs: 1000 },
      agents: 'fake',
      model: 'mock-model',
      sessionLog: false,
      persistence: false,
      retry: { maxRetries: 5 },
    })
    try {
      const builder = composition.newSession()
      builder.user('q').assistantText('a').endStep().endTurn()
      const clock = new FakeClock()
      const retries: Array<{ attempt: number; delayMs: number; code: string }> = []
      const core = new BtwCore(composition.ctx, {}, {
        scheduler: clock,
        random: () => 0.5,
        onRetry: (info) => { retries.push({ ...info }) },
      })
      const pending = collect(core.ask(String(builder.session.id), 'q'))
      await waitFor(() => retries.length === 1, 'onRetry')
      t.diagnostic(`g1 retry=${JSON.stringify(retries)} pending=${clock.pending()} timers=${JSON.stringify(clock.timers())}`)
      await clock.untilPending()
      await clock.advance(1000)
      const chunks = await pending
      t.diagnostic(`g1 chunks=${chunks.map((c) => c.kind).join(',')} requests=${composition.server.requests.length}`)
      t.diagnostic(`g1 bodyEq=${JSON.stringify(composition.server.requests[0]?.body) === JSON.stringify(composition.server.requests[1]?.body)}`)
    } finally {
      await composition.close()
    }
  })

  it('property seeding fixed header', async (t) => {
    const composition = await composeReal({
      mock: { sequence: ['success'], repeatLast: true, chunkDelayMs: 0 },
      agents: 'fake',
      model: 'deepseek-flash',
      sessionLog: false,
      persistence: false,
    })
    try {
      const dsh = composition.dsh
      const fake = composition.fakeAgents
      assert.ok(fake !== undefined)
      const history = genHistory({ seed: 1234, tailKind: 'open-partial' })
      const session: Session = sessionFromMessages(dsh, history.messages as readonly Message[], {
        id: 'probe-prop',
        openTail: true,
      })
      ;(session as unknown as { append(type: string, data: unknown): unknown }).append('request/header', {
        header: {
          config: { provider: 'deepseek-official', model: 'deepseek-flash' },
          tools: [...DEFAULT_TOOLS],
        },
        reason: 'initial',
      })
      fake.registerSession(session)
      const core = new BtwCore(composition.ctx)
      const chunks = await collect(core.ask('probe-prop', 'Why?'))
      t.diagnostic(`prop chunks=${chunks.map((c) => c.kind).join(',')} openTurn=${JSON.stringify(chunks[0])}`)
      t.diagnostic(`prop body=${JSON.stringify(wireBody(composition.server, 0)).slice(0, 2200)}`)
    } finally {
      await composition.close()
    }
  })

  it('orphan fixture body + openTurn', async (t) => {
    const composition = await composeReal({
      mock: { sequence: ['success'], repeatLast: true },
      agents: 'fake',
      model: 'deepseek-flash',
      sessionLog: false,
      persistence: false,
    })
    try {
      const fake = composition.fakeAgents
      assert.ok(fake !== undefined)
      const session = orphanInClosedTurn(composition.dsh, {
        id: 'probe-orphan',
        route: { provider: 'deepseek-official', model: 'deepseek-flash' },
      })
      fake.registerSession(session)
      const core = new BtwCore(composition.ctx)
      const chunks = await collect(core.ask('probe-orphan', 'q'))
      t.diagnostic(`orphan kinds=${chunks.map((c) => c.kind).join(',')}`)
      const accepted = chunks[0] as Extract<BtwChunk, { kind: 'accepted' }>
      const done = chunks.at(-1) as Extract<BtwChunk, { kind: 'done' }>
      t.diagnostic(`orphan openTurn accepted=${accepted.openTurn} done=${done.exchange.openTurn}`)
    } finally {
      await composition.close()
    }
  })
})
