/**
 * Self-tests of `test/helpers/composition.ts` — LIGHT composition (F1-06):
 * real `llm`/`sessions` services, a fake `agents` service that satisfies
 * `probeDsh`, the six tail fixtures through `turnBoundaryOf`, `mountService`
 * disposal and environment hygiene.
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Session } from '@deepseek-ai/dsh-session'
import { probeDsh } from '../../../src/host/dsh-compat.ts'
import { dshSkip, loadDsh } from '../../helpers/dsh-loader.ts'
import { composeLight, type LightComposition } from '../../helpers/composition.ts'
import {
  allAnsweredOpenStep, idleConversation, orphanInClosedTurn, partialParallelBatch, pendingToolCall, streamingFirstStep,
} from '../../helpers/session-builder.ts'

const skip = dshSkip()

/** Run one light composition and close it in the `finally`. */
async function withLight<T>(run: (composition: LightComposition) => Promise<T>): Promise<T> {
  const composition = await composeLight({})
  try {
    return await run(composition)
  } finally {
    await composition.close()
  }
}

describe('composition-light: serviços reais + agents falso', { skip }, () => {
  it('monta llm, sessions e agents, e o probeDsh da F1-01 fica ok', async () => {
    await withLight(async (composition) => {
      assert.notEqual(composition.ctx.get('llm'), undefined)
      assert.notEqual(composition.ctx.get('sessions'), undefined)
      assert.notEqual(composition.ctx.get('agents'), undefined)
      const probe = probeDsh(composition.ctx)
      assert.equal(probe.ok, true, `probeDsh falhou: ${probe.problems.join(', ')}`)
      assert.equal(probe.features.llmPrepareCall, true)
      assert.equal(probe.features.llmStream, true)
      assert.equal(probe.features.agentsGet, true)
      assert.equal(probe.features.agentsList, true)
      assert.equal(probe.features.turnBoundaryOf, true)
    })
  })

  it('newSession cria sessão store-owned e a registra no agents falso', async () => {
    await withLight(async (composition) => {
      const builder = composition.newSession({ id: 'sessao-clara' })
      assert.ok(composition.ctx.sessions.list().some(entry => String(entry.id) === 'sessao-clara'))
      const agent = composition.agents.get(builder.session.id)
      assert.notEqual(agent, undefined)
      assert.equal(agent?.status, 'idle')
      assert.equal(composition.agents.list().length, 1)
    })
  })

  it('agent.followup/steer/inject/send/cancel lançam e contam', async () => {
    await withLight(async (composition) => {
      const builder = composition.newSession()
      const agent = composition.agents.get(builder.session.id)
      assert.notEqual(agent, undefined)
      const fail = agent as NonNullable<typeof agent>
      assert.throws(() => fail.followup({}), /BTW must not call agent\.followup/)
      assert.throws(() => fail.steer({}), /BTW must not call agent\.steer/)
      assert.throws(() => fail.inject({}), /BTW must not call agent\.inject/)
      assert.throws(() => fail.send({}), /BTW must not call agent\.send/)
      assert.throws(() => fail.cancel(), /BTW must not call agent\.cancel/)
      assert.deepEqual(composition.agents.attempts, { followup: 1, steer: 1, inject: 1, send: 1, cancel: 1 })
    })
  })

  it('agent.setStatus emite agent/status no contexto', async () => {
    await withLight(async (composition) => {
      const statuses: string[] = []
      ;(composition.ctx as unknown as { on(name: string, listener: (payload: never) => void): () => void })
        .on('agent/status', (payload) => statuses.push(String((payload as unknown as { status: unknown }).status)))
      const builder = composition.newSession()
      const agent = composition.agents.get(builder.session.id)
      agent?.setStatus('running')
      agent?.setStatus('idle')
      assert.deepEqual(statuses, ['running', 'idle'])
      assert.equal(agent?.status, 'idle')
    })
  })

  it('turnBoundaryOf reproduz os seis cenários do session-builder', async () => {
    await withLight(async (composition) => {
      const dsh = await loadDsh()
      const store = composition.ctx.sessions
      const cases: { name: string; session: Session; open: boolean; stepStart: boolean }[] = [
        { name: 'idleConversation', session: idleConversation(dsh, { store }), open: false, stepStart: false },
        { name: 'streamingFirstStep', session: streamingFirstStep(dsh, { store }), open: true, stepStart: false },
        { name: 'pendingToolCall', session: pendingToolCall(dsh, { store }), open: true, stepStart: true },
        { name: 'partialParallelBatch', session: partialParallelBatch(dsh, { store }), open: true, stepStart: true },
        { name: 'allAnsweredOpenStep', session: allAnsweredOpenStep(dsh, { store }), open: true, stepStart: true },
        { name: 'orphanInClosedTurn', session: orphanInClosedTurn(dsh, { store }), open: false, stepStart: false },
      ]
      for (const item of cases) {
        const projection = composition.agents.turnBoundaryOf(item.session)
        assert.equal(projection.openTurnStartSeq !== null, item.open, `${item.name}: turno aberto`)
        assert.equal(projection.lastStepBoundary?.kind === 'start', item.stepStart, `${item.name}: passo aberto`)
      }
    })
  })

  it('o adapter scripted responde pela rota configurada', async () => {
    await withLight(async (composition) => {
      const chunks: unknown[] = []
      for await (const chunk of composition.ctx.llm.stream({
        provider: 'scripted',
        model: 'scripted-model',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'oi' }] }],
      })) chunks.push(chunk)
      assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'stop' } })
      assert.equal(composition.adapter.calls.length, 1)
    })
  })
})

describe('composition-light: mountService e higiene', { skip }, () => {
  it('mountService devolve o serviço e o descarta no close()', async () => {
    const composition = await composeLight({})
    let disposed = false
    const service = await composition.mountService((scope) => {
      scope.effect(() => () => { disposed = true })
      return { ping: 'pong' as const }
    })
    assert.deepEqual(service, { ping: 'pong' })
    assert.equal(disposed, false)
    await composition.close()
    assert.equal(disposed, true)
  })

  it('mountService com inject só ativa quando o serviço existe', async () => {
    await withLight(async (composition) => {
      const service = await composition.mountService(
        (scope) => ({ hasLlm: scope.get('llm') !== undefined }),
        { inject: ['llm'] },
      )
      assert.deepEqual(service, { hasLlm: true })
    })
  })

  it('close restaura DSH_HOME e DEEPSEEK_API_KEY', async () => {
    const previousHome = process.env.DSH_HOME
    const previousKey = process.env.DEEPSEEK_API_KEY
    process.env.DSH_HOME = '/tmp/btw-canary-home'
    process.env.DEEPSEEK_API_KEY = 'canary-real-key-btw-test'
    try {
      const composition = await composeLight({})
      assert.notEqual(process.env.DSH_HOME, '/tmp/btw-canary-home')
      assert.equal(process.env.DEEPSEEK_API_KEY, 'mock-key-btw-test')
      const home = composition.home
      await composition.close()
      assert.equal(process.env.DSH_HOME, '/tmp/btw-canary-home')
      assert.equal(process.env.DEEPSEEK_API_KEY, 'canary-real-key-btw-test')
      const { existsSync } = await import('node:fs')
      assert.equal(existsSync(home), false, 'DSH_HOME temporário deveria ser removido')
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY
      else process.env.DEEPSEEK_API_KEY = previousKey
    }
  })
})
