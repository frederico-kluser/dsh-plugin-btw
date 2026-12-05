/**
 * F3-01 — só trocas CONCLUÍDAS entram no anel (R7):
 * - aborto do chamador não grava;
 * - erro de provedor não grava;
 * - troca `degraded: 'tool-call-attempt'` GRAVA e entra no sufixo seguinte.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Session } from '@deepseek-ai/dsh-session'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { BtwCore } from '../../src/host/service.ts'
import { createThreadStore } from '../../src/host/store.ts'
import type { BtwThreadStore } from '../../src/host/store.ts'
import { resolveConfig } from '../../src/shared/config.ts'
import { composeReal } from '../helpers/composition.ts'
import type { MockOptions, RealComposition } from '../helpers/composition.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { wireBody } from '../helpers/wire-diff.ts'
import type { WireBody } from '../helpers/wire-diff.ts'
import { assertWorldUnchanged, eventsOf, snapshotWorld } from '../helpers/diff-session.ts'

/** Motivo de skip sem checkout buildado do DSH. */
const skip = dshSkip()

/** Mundo do teste (composição real, agentes falsos, sessão-pai semeada). */
interface World {
  readonly composition: RealComposition
  readonly core: BtwCore
  readonly store: BtwThreadStore
  readonly sessionId: string
  readonly session: Session
}

/**
 * Monta o mundo com um script de mock próprio e roda o caso.
 * @param mock - script do `llm-mock-server`.
 * @param run - corpo do caso.
 */
async function withWorld<T>(mock: MockOptions, run: (world: World) => Promise<T>): Promise<T> {
  const composition = await composeReal({ agents: 'fake', mock })
  try {
    const builder = composition.newSession({ id: 'parent-no-commit' })
    builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
    const config = resolveConfig()
    const store = createThreadStore({ getConfig: () => config })
    const core = new BtwCore(composition.ctx, {}, {
      thread: store,
      onExchangeDone: (sessionId, exchange) => { store.commit(sessionId, exchange) },
    })
    return await run({
      composition,
      core,
      store,
      sessionId: builder.id,
      session: builder.session as Session,
    })
  } finally {
    await composition.close()
  }
}

/** Drena um gerador de chunks. */
async function drain(iterable: AsyncIterable<BtwChunk>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

/** `true` quando o corpo de fio é de uma pergunta lateral. */
function isSideBody(body: WireBody): boolean {
  return JSON.stringify(body).includes('<side-question-context>')
}

/** Texto da ÚLTIMA mensagem do corpo (o sufixo lateral). */
function lastMessageText(body: WireBody): string {
  const last = (body.messages ?? []).at(-1) as { content?: readonly { type?: string; text?: string }[] } | undefined
  return (last?.content ?? [])
    .filter(block => block.type === 'text')
    .map(block => block.text ?? '')
    .join('')
}

describe('followup-no-commit (F3-01/R7)', { skip }, () => {
  it('aborto do chamador NÃO grava e a pergunta seguinte não vê histórico', async () => {
    await withWorld(
      { sequence: ['success'], repeatLast: true, chunkSize: 512, chunkDelayMs: 0 },
      async ({ composition, core, store, sessionId, session }) => {
        const before = await snapshotWorld(composition, session)
        const controller = new AbortController()
        const generator = core.ask(sessionId, 'pergunta abortada', { signal: controller.signal })
        const first = await generator.next()
        assert.equal(first.done, false)
        assert.equal(first.value?.kind, 'accepted')
        controller.abort()
        const rest = await drain(generator)
        const terminal = rest.at(-1)
        assert.equal(terminal?.kind, 'error')
        assert.equal((terminal as Extract<BtwChunk, { kind: 'error' }>).code, 'btw/aborted')
        assert.deepEqual(store.list(sessionId), [], 'aborto não pode gravar a troca')

        // A pergunta seguinte não carrega histórico e conclui normalmente.
        const chunks = await drain(core.ask(sessionId, 'pergunta seguinte'))
        assert.equal(chunks.at(-1)?.kind, 'done')
        assert.equal(store.list(sessionId).length, 1)
        const sides = composition.server.requests
          .map((_, index) => wireBody(composition.server, index))
          .filter(isSideBody)
        const lastSide = sides.at(-1) as WireBody
        assert.doesNotMatch(lastMessageText(lastSide), /<exchange n="\d+">/)

        const after = await snapshotWorld(composition, session)
        assertWorldUnchanged(before, after)
        assert.deepEqual(eventsOf(session).filter(event => String(event.type).startsWith('command/')), [])
        assert.deepEqual(after.sessionIds, before.sessionIds)
      },
    )
  })

  it('erro de provedor NÃO grava e a pergunta seguinte não vê histórico', async () => {
    await withWorld(
      { sequence: ['auth_error', 'success'], repeatLast: true, chunkSize: 512, chunkDelayMs: 0 },
      async ({ composition, core, store, sessionId, session }) => {
        const before = await snapshotWorld(composition, session)
        const failed = await drain(core.ask(sessionId, 'pergunta que falha'))
        const terminal = failed.at(-1)
        assert.equal(terminal?.kind, 'error')
        assert.equal((terminal as Extract<BtwChunk, { kind: 'error' }>).code, 'btw/provider')
        assert.deepEqual(store.list(sessionId), [], 'erro de provedor não pode gravar')

        const chunks = await drain(core.ask(sessionId, 'pergunta seguinte'))
        assert.equal(chunks.at(-1)?.kind, 'done')
        const sides = composition.server.requests
          .map((_, index) => wireBody(composition.server, index))
          .filter(isSideBody)
        const lastSide = sides.at(-1) as WireBody
        assert.doesNotMatch(lastMessageText(lastSide), /<exchange n="\d+">/)

        const after = await snapshotWorld(composition, session)
        assertWorldUnchanged(before, after)
        assert.deepEqual(eventsOf(session).filter(event => String(event.type).startsWith('command/')), [])
        assert.deepEqual(after.sessionIds, before.sessionIds)
      },
    )
  })

  it('troca degradada (tool-call-attempt) GRAVA e entra no sufixo seguinte', async () => {
    await withWorld(
      {
        sequence: ['tool_call_success', 'success'],
        repeatLast: true,
        toolName: 'lookup',
        toolArguments: '{"key":"a"}',
        chunkSize: 512,
        chunkDelayMs: 0,
      },
      async ({ composition, core, store, sessionId, session }) => {
        const before = await snapshotWorld(composition, session)
        const chunks = await drain(core.ask(sessionId, 'pergunta com ferramenta'))
        const terminal = chunks.at(-1)
        assert.equal(terminal?.kind, 'done')
        const done = terminal as Extract<BtwChunk, { kind: 'done' }>
        assert.equal(done.exchange.degraded, 'tool-call-attempt')
        assert.deepEqual(store.list(sessionId).map(entry => entry.id), [done.exchange.id])

        const next = await drain(core.ask(sessionId, 'pergunta seguinte'))
        assert.equal(next.at(-1)?.kind, 'done')
        const sides = composition.server.requests
          .map((_, index) => wireBody(composition.server, index))
          .filter(isSideBody)
        assert.equal(sides.length, 2)
        const suffix = lastMessageText(sides[1] as WireBody)
        assert.match(suffix, /<previous-side-exchanges>\n<exchange n="1">/)
        assert.match(suffix, /pergunta com ferramenta/)

        const after = await snapshotWorld(composition, session)
        assertWorldUnchanged(before, after)
        assert.deepEqual(eventsOf(session).filter(event => String(event.type).startsWith('command/')), [])
        assert.deepEqual(after.sessionIds, before.sessionIds)
      },
    )
  })
})
