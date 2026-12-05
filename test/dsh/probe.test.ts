/**
 * TEMPORARY probe (F1-09) — delete before delivery.
 *
 * Validates the assumptions of the invariants suite against the REAL
 * composition: wire bodies, headers, session-id policy, tool-addition
 * projection, openTurn of the orphan fixture and the property-test seeding.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Message } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { BtwCore } from '../../src/host/service.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { composeReal } from '../helpers/composition.ts'
import type { CompositionAgent, RealComposition } from '../helpers/composition.ts'
import { orphanInClosedTurn, sessionFromMessages } from '../helpers/session-builder.ts'
import { genHistory } from '../helpers/gen-history.ts'
import { assertPrefixParity, wireBody } from '../helpers/wire-diff.ts'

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

async function collect(gen: AsyncGenerator<unknown, void, void>): Promise<unknown[]> {
  const chunks: unknown[] = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

const sequence = ['tool_call_success', 'success', 'reasoning_success', 'success'] as const

async function runParity(model: string, toolAdded: boolean, policy: 'omit' | 'pass-and-exclude', framing: 'append' | 'cut-to-assistant') {
  const composition = await composeReal({
    mock: { sequence: [...sequence], toolName: 'lookup', toolArguments: '{"key":"deploy-color"}' },
    model,
    systemPrompt: 'You are a test assistant.',
    tools: [lookupTool()],
  })
  try {
    const parent = await composition.createParent(`probe-${model}-${toolAdded}-${policy}-${framing}`)
    await composition.send(parent, 'use a ferramenta lookup para a cor de deploy')
    if (toolAdded) composition.registerTool(lateTool())
    await composition.send(parent, 'e agora?')
    const before = composition.server.requests.length
    const core = new BtwCore(composition.ctx, {
      sessionIdPolicy: policy,
      suffixFraming: framing,
      ...(model === 'deepseek-flash' ? {} : {}),
    })
    const chunks = await collect(core.ask(String(parent.session.id), 'Why?') as unknown as AsyncGenerator<unknown, void, void>)
    const last = chunks.at(-1) as { kind: string }
    return {
      composition,
      parent,
      chunks,
      last,
      requests: composition.server.requests.length,
      before,
      parentBody: wireBody(composition.server, composition.server.requests.length - 2),
      lateralBody: wireBody(composition.server, composition.server.requests.length - 1),
    }
  } finally {
    // caller inspects then closes
  }
}

describe('probe', { skip }, () => {
  it('A cell mock-model omit append no-tool', async (t) => {
    const result = await runParity('mock-model', false, 'omit', 'append')
    const { composition } = result
    try {
      t.diagnostic(`chunks ${JSON.stringify(result.chunks.map((c) => (c as { kind: string }).kind))}`)
      t.diagnostic(`requests=${result.requests} parental=${result.before} last=${result.last.kind}`)
      t.diagnostic(`parentBody=${JSON.stringify(result.parentBody).slice(0, 3000)}`)
      t.diagnostic(`lateralBody=${JSON.stringify(result.lateralBody).slice(0, 3000)}`)
      t.diagnostic(`parentHeaders=${JSON.stringify(composition.server.requests.at(-2)?.headers)}`)
      t.diagnostic(`lateralHeaders=${JSON.stringify(composition.server.requests.at(-1)?.headers)}`)
      const report = assertPrefixParity(result.parentBody, result.lateralBody)
      t.diagnostic(`parity fusedLast=${report.fusedLast} shared=${report.sharedMessages} extra=${JSON.stringify(report.extraKeysInLateral)}`)
    } finally {
      await composition.close()
    }
  })

  it('A cell deepseek-flash pass-and-exclude cut-to-assistant tool-added', async (t) => {
    const result = await runParity('deepseek-flash', true, 'pass-and-exclude', 'cut-to-assistant')
    const { composition } = result
    try {
      t.diagnostic(`chunks ${JSON.stringify(result.chunks.map((c) => (c as { kind: string }).kind))}`)
      t.diagnostic(`requests=${result.requests} last=${result.last.kind}`)
      t.diagnostic(`parentBody=${JSON.stringify(result.parentBody).slice(0, 4000)}`)
      t.diagnostic(`lateralBody=${JSON.stringify(result.lateralBody).slice(0, 4000)}`)
      t.diagnostic(`parentHeaders=${JSON.stringify(composition.server.requests.at(-2)?.headers)}`)
      t.diagnostic(`lateralHeaders=${JSON.stringify(composition.server.requests.at(-1)?.headers)}`)
      const report = assertPrefixParity(result.parentBody, result.lateralBody)
      t.diagnostic(`parity fusedLast=${report.fusedLast} shared=${report.sharedMessages} extra=${JSON.stringify(report.extraKeysInLateral)}`)
    } finally {
      await composition.close()
    }
  })

  it('orphanInClosedTurn openTurn + sanitize mid-history', async (t) => {
    const composition = await composeReal({
      mock: { sequence: ['success', 'success'], repeatLast: true },
      agents: 'fake',
      model: 'deepseek-flash',
      sessionLog: false,
      persistence: false,
    })
    try {
      const fake = composition.fakeAgents
      assert.ok(fake !== undefined)
      const route = { provider: 'deepseek-official', model: 'deepseek-flash' }
      const orphan = orphanInClosedTurn(composition.dsh, { store: (composition.ctx as unknown as { sessions: never }).sessions, id: 'probe-orphan', route })
      fake.registerSession(orphan)
      const core = new BtwCore(composition.ctx)
      const chunks = await collect(core.ask('probe-orphan', 'q') as unknown as AsyncGenerator<unknown, void, void>)
      t.diagnostic(`orphan chunks=${JSON.stringify(chunks.map((c) => (c as { kind: string }).kind))}`)
      const accepted = chunks[0] as { kind: string; openTurn?: boolean }
      const done = chunks.at(-1) as { kind: string; exchange?: { openTurn?: boolean } }
      t.diagnostic(`orphan accepted.openTurn=${String(accepted.openTurn)} done.openTurn=${String(done.exchange?.openTurn)}`)
      t.diagnostic(`orphan body=${JSON.stringify(wireBody(composition.server, 0)).slice(0, 2500)}`)
    } finally {
      await composition.close()
    }
  })

  it('property seeding: genHistory + header + ask', async (t) => {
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
      // The real loop logs a request/header before dispatch; the kit fixture only
      // does it for developer tool additions, so the probe logs it explicitly.
      ;(session as unknown as { append(type: string, data: unknown): unknown }).append('request/header', {
        header: {
          config: { provider: 'deepseek-official', model: 'deepseek-flash' },
          tools: [],
        },
        reason: 'initial',
      })
      fake.registerSession(session)
      const core = new BtwCore(composition.ctx)
      const chunks = await collect(core.ask('probe-prop', 'Why?') as unknown as AsyncGenerator<unknown, void, void>)
      t.diagnostic(`prop chunks=${JSON.stringify(chunks.map((c) => (c as { kind: string }).kind))}`)
      t.diagnostic(`prop body=${JSON.stringify(wireBody(composition.server, 0)).slice(0, 3000)}`)
      assert.equal((chunks.at(-1) as { kind: string }).kind, 'done')
    } finally {
      await composition.close()
    }
  })
})
