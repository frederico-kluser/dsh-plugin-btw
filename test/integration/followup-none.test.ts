/**
 * F3-01 — modo `persistence: 'none'` (ADR-09): retenção ZERO. A 2.ª pergunta
 * NÃO contém `<previous-side-exchanges>` e `list()` devolve `[]`; o preço do
 * modo `none` é follow-ups sem memória (documentado no TSDoc do store).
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
import type { RealComposition } from '../helpers/composition.ts'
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
 * Monta o mundo com `persistence: 'none'` e roda o caso.
 * @param run - corpo do caso.
 */
async function withWorld<T>(run: (world: World) => Promise<T>): Promise<T> {
  const composition = await composeReal({
    agents: 'fake',
    mock: { sequence: ['success'], repeatLast: true, successText: 'resposta do modelo falso', chunkSize: 512, chunkDelayMs: 0 },
  })
  try {
    const builder = composition.newSession({ id: 'parent-none' })
    builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
    const partial = { persistence: 'none' as const }
    const config = resolveConfig(partial)
    const store = createThreadStore({ getConfig: () => config })
    const core = new BtwCore(composition.ctx, partial, {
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

describe('followup-none (F3-01/R6)', { skip }, () => {
  it("persistence 'none': 2º corpo sem histórico, list() vazio, nada retido", async () => {
    await withWorld(async ({ composition, core, store, sessionId, session }) => {
      const before = await snapshotWorld(composition, session)
      assert.equal(store.effectiveMode(), 'none')
      const first = await drain(core.ask(sessionId, 'primeira pergunta lateral'))
      assert.equal(first.at(-1)?.kind, 'done')
      assert.deepEqual(store.list(sessionId), [], 'modo none não retém nada')
      assert.equal(store.last(sessionId), undefined)

      const second = await drain(core.ask(sessionId, 'segunda pergunta lateral'))
      assert.equal(second.at(-1)?.kind, 'done')
      assert.deepEqual(store.list(sessionId), [])

      const sides = composition.server.requests
        .map((_, index) => wireBody(composition.server, index))
        .filter(isSideBody)
      assert.equal(sides.length, 2)
      for (const body of sides) {
        const suffix = lastMessageText(body)
        assert.doesNotMatch(suffix, /<exchange n="\d+">/, 'modo none não pode reenviar trocas')
        assert.doesNotMatch(suffix, /<previous-side-exchanges>\n<exchange /)
      }

      // G7: zero escrita na sessão-pai, 0 command/* e 0 sessões novas.
      const after = await snapshotWorld(composition, session)
      assertWorldUnchanged(before, after)
      assert.deepEqual(eventsOf(session).filter(event => String(event.type).startsWith('command/')), [])
      assert.deepEqual(after.sessionIds, before.sessionIds)
    })
  })
})
