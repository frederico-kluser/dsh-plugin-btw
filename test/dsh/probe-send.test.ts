/** TEMPORARY probe (F1-09): does `composeReal.send` ever return without the turn's request? */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { composeReal } from '../helpers/composition.ts'
import { eventsOf } from '../helpers/diff-session.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'

const skip = dshSkip()

describe('probe-send', { skip }, () => {
  it('200 turnos: request por turno', async (t) => {
    const composition = await composeReal({
      mock: { sequence: ['success'], repeatLast: true },
      model: 'mock-model',
      sessionLog: false,
      persistence: false,
    })
    try {
      const parent = await composition.createParent('probe-send')
      const before = composition.server.requests.length
      for (let turn = 0; turn < 200; turn += 1) {
        await composition.send(parent, `pergunta ${turn}`)
        const captured = composition.server.requests.length - before
        if (captured !== turn + 1) {
          const agent = parent as unknown as { status?: string; inbox?: { hasPending?: boolean } }
          const events = eventsOf(parent.session)
          const last = events.at(-1) as { type?: string; data?: { reason?: unknown } } | undefined
          t.diagnostic(
            `MISMATCH turn=${turn} captured=${captured} status=${String(agent.status)}`
            + ` inboxPending=${String(agent.inbox?.hasPending)} events=${events.length}`
            + ` last=${String(last?.type)}/${JSON.stringify(last?.data?.reason ?? '').slice(0, 120)}`
            + ` messages=${parent.session.deriveMessages().length}`,
          )
          assert.fail('send retornou sem a requisição do turno')
        }
      }
      t.diagnostic(`OK 200 turnos requests=${composition.server.requests.length - before}`)
    } finally {
      await composition.close()
    }
  })
})
