/**
 * F3-01 — isolamento estrito entre sessões (N5) — **critério de saída da
 * Fase 3**.
 *
 * Duas sessões-pai com marcadores únicos (`ZEBRA-1`, `QUOKKA-2`) no prefixo e
 * nas perguntas; 4 `ask()` intercalados + 2 concorrentes (`Promise.all`). O
 * corpo de fio de cada follow-up contém o SEU marcador e NUNCA o da outra
 * sessão; `list(A)` só tem trocas de A; `clear(A)` não toca B. G7 no fim.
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

/** Marcador único da sessão A (no prefixo e nas perguntas). */
const MARK_A = 'ZEBRA-1'
/** Marcador único da sessão B (no prefixo e nas perguntas). */
const MARK_B = 'QUOKKA-2'

/** Mundo do teste: duas sessões-pai semeadas e um store/core compartilhados. */
interface World {
  readonly composition: RealComposition
  readonly core: BtwCore
  readonly store: BtwThreadStore
  readonly idA: string
  readonly idB: string
  readonly sessionA: Session
  readonly sessionB: Session
}

/**
 * Monta o mundo e roda o caso (fecha a composição no `finally`).
 * @param run - corpo do caso.
 */
async function withWorld<T>(run: (world: World) => Promise<T>): Promise<T> {
  const composition = await composeReal({
    agents: 'fake',
    mock: { sequence: ['success'], repeatLast: true, successText: 'resposta do modelo falso', chunkSize: 512, chunkDelayMs: 0 },
  })
  try {
    const builderA = composition.newSession({ id: 'parent-zebra' })
    builderA.user(`${MARK_A} pergunta do pai`).assistantText(`${MARK_A} resposta do pai`).endStep().endTurn()
    const builderB = composition.newSession({ id: 'parent-quokka' })
    builderB.user(`${MARK_B} pergunta do pai`).assistantText(`${MARK_B} resposta do pai`).endStep().endTurn()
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
      idA: builderA.id,
      idB: builderB.id,
      sessionA: builderA.session as Session,
      sessionB: builderB.session as Session,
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

describe('followup-isolation (F3-01/N5 — critério de saída da Fase 3)', { skip }, () => {
  it('2 sessões com 4 asks intercalados + 2 concorrentes nunca misturam marcadores', async () => {
    await withWorld(async ({ composition, core, store, idA, idB, sessionA, sessionB }) => {
      const beforeA = await snapshotWorld(composition, sessionA)
      const beforeB = await snapshotWorld(composition, sessionB)

      // 4 intercalados (A1, B1, A2, B2) + 2 concorrentes (A3/B3).
      const sequence: BtwChunk[][] = []
      sequence.push(await drain(core.ask(idA, `${MARK_A} pergunta 1`)))
      sequence.push(await drain(core.ask(idB, `${MARK_B} pergunta 1`)))
      sequence.push(await drain(core.ask(idA, `${MARK_A} pergunta 2`)))
      sequence.push(await drain(core.ask(idB, `${MARK_B} pergunta 2`)))
      const [a3, b3] = await Promise.all([
        drain(core.ask(idA, `${MARK_A} pergunta 3`)),
        drain(core.ask(idB, `${MARK_B} pergunta 3`)),
      ])
      sequence.push(a3, b3)
      for (const chunks of sequence) assert.equal(chunks.at(-1)?.kind, 'done')

      // Isolamento dos fios em memória.
      const ringA = store.list(idA)
      const ringB = store.list(idB)
      assert.equal(ringA.length, 3)
      assert.equal(ringB.length, 3)
      for (const entry of ringA) {
        assert.ok(entry.question.includes(MARK_A), `troca de A sem seu marcador: ${entry.question}`)
        assert.equal(entry.question.includes(MARK_B), false, 'vazamento B → A no anel')
      }
      for (const entry of ringB) {
        assert.ok(entry.question.includes(MARK_B))
        assert.equal(entry.question.includes(MARK_A), false, 'vazamento A → B no anel')
      }

      // Corpo de fio: cada follow-up contém seu marcador e NUNCA o da outra.
      const sides = composition.server.requests
        .map((_, index) => wireBody(composition.server, index))
        .filter(isSideBody)
      assert.equal(sides.length, 6, `corpos laterais: ${sides.length}`)
      const textOfA = sides.filter(body => JSON.stringify(body).includes(MARK_A))
      const textOfB = sides.filter(body => JSON.stringify(body).includes(MARK_B))
      assert.equal(textOfA.length, 3, 'cada ask de A deveria carregar ZEBRA-1 (prefixo + histórico)')
      assert.equal(textOfB.length, 3, 'cada ask de B deveria carregar QUOKKA-2 (prefixo + histórico)')
      for (const body of textOfA) {
        const text = JSON.stringify(body)
        assert.equal(text.includes(MARK_B), false, 'corpo de A contém marcador de B')
        assert.match(lastMessageText(body), /<previous-side-exchanges>/)
      }
      for (const body of textOfB) {
        const text = JSON.stringify(body)
        assert.equal(text.includes(MARK_A), false, 'corpo de B contém marcador de A')
        assert.match(lastMessageText(body), /<previous-side-exchanges>/)
      }

      // `clear(A)` não toca B.
      store.clear(idA)
      assert.deepEqual(store.list(idA), [])
      assert.equal(store.list(idB).length, 3)
      assert.ok(store.list(idB).every(entry => entry.question.includes(MARK_B)))

      // G7: zero escrita nas duas sessões-pai, 0 command/* e 0 sessões novas.
      const afterA = await snapshotWorld(composition, sessionA)
      const afterB = await snapshotWorld(composition, sessionB)
      assertWorldUnchanged(beforeA, afterA)
      assertWorldUnchanged(beforeB, afterB)
      for (const session of [sessionA, sessionB]) {
        assert.deepEqual(eventsOf(session).filter(event => String(event.type).startsWith('command/')), [])
      }
      assert.deepEqual(afterA.sessionIds, beforeA.sessionIds)
    })
  })
})
