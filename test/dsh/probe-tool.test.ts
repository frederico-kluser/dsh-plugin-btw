/** TEMPORARY probe (F1-09): tool turns under load — does any request go missing? */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { composeReal } from '../helpers/composition.ts'
import type { MockLlmBehavior } from '../helpers/composition.ts'
import { eventsOf } from '../helpers/diff-session.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'

const skip = dshSkip()

describe('probe-tool-turns', { skip }, () => {
  it('100 turnos de ferramenta', async (t) => {
    const sequence: MockLlmBehavior[] = []
    for (let index = 0; index < 100; index += 1) sequence.push('tool_call_success', 'success')
    const composition = await composeReal({
      mock: { sequence, toolName: 'lookup', toolArguments: '{"key":"x"}' },
      model: 'mock-model',
      tools: [{
        name: 'lookup',
        description: 'Look up one stored value by key.',
        parameters: { key: { type: 'string', description: 'key' } },
        async execute() { return [{ type: 'text' as const, text: 'ok' }] },
      }],
      sessionLog: false,
      persistence: false,
    })
    try {
      const streams: GenerateOptions[] = []
      ;(composition.ctx as unknown as { on(n: string, l: unknown): () => void }).on(
        'llm/stream',
        (options: GenerateOptions, next: () => AsyncIterable<unknown>) => {
          streams.push(options)
          return next()
        },
      )
      const parent = await composition.createParent('probe-tool')
      const before = composition.server.requests.length
      for (let turn = 0; turn < 100; turn += 1) {
        const streamsBefore = streams.length
        await composition.send(parent, `use lookup ${turn}`)
        const captured = composition.server.requests.length - before
        if (captured !== (turn + 1) * 2) {
          const agent = parent as unknown as { status?: string; inbox?: { hasPending?: boolean } }
          const events = eventsOf(parent.session)
          const last = events.at(-1) as { type?: string; data?: { reason?: unknown } } | undefined
          t.diagnostic(
            `MISMATCH turn=${turn} captured=${captured} streamsDelta=${streams.length - streamsBefore}`
            + ` status=${String(agent.status)} inboxPending=${String(agent.inbox?.hasPending)}`
            + ` events=${events.length} last=${String(last?.type)}/${JSON.stringify(last?.data?.reason ?? '').slice(0, 160)}`,
          )
          assert.fail('tool turn without its 2 requests')
        }
      }
      t.diagnostic(`OK 100 tool turns requests=${composition.server.requests.length - before}`)
    } finally {
      await composition.close()
    }
  })
})
