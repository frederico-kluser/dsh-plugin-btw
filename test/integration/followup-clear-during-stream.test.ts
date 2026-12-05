/**
 * F3-01 — `clear` (tecla `x`) DURANTE o *stream*: a troca que termina depois do
 * clear NÃO ressuscita no anel (época por sessão) e o consumidor ainda recebe o
 * chunk terminal `done` normalmente.
 *
 * O adaptador fica em *stream* lento (mock com atraso conhecido) e o `clear`
 * acontece após o 1.º `text-delta` — sem `sleep` fixo, a sincronização é o
 * próprio `next()` do gerador.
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
 * Monta o mundo e roda o caso (fecha a composição no `finally`).
 * @param run - corpo do caso.
 */
async function withWorld<T>(run: (world: World) => Promise<T>): Promise<T> {
  const composition = await composeReal({
    agents: 'fake',
    mock: {
      sequence: ['success'],
      repeatLast: true,
      successText: 'S'.repeat(400),
      chunkSize: 8,
      chunkDelayMs: 5,
    },
  })
  try {
    const builder = composition.newSession({ id: 'parent-clear-stream' })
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

describe('followup-clear-during-stream (F3-01)', { skip }, () => {
  it('clear no meio do stream ⇒ a troca não entra no anel (list() vazio)', async () => {
    await withWorld(async ({ composition, core, store, sessionId, session }) => {
      const before = await snapshotWorld(composition, session)
      const generator = core.ask(sessionId, 'pergunta durante o stream')

      // `accepted` chega antes de o pedido ser despachado.
      const accepted = await generator.next()
      assert.equal(accepted.done, false)
      assert.equal(accepted.value?.kind, 'accepted')

      // Consome até o 1.º texto (o stream continua aberto) e então limpa o fio.
      const seen: BtwChunk[] = []
      let step = await generator.next()
      while (step.done !== true && step.value.kind !== 'text-delta') {
        seen.push(step.value)
        step = await generator.next()
      }
      if (step.done === true) assert.fail('o stream terminou antes do 1.º text-delta')
      assert.equal(step.value.kind, 'text-delta')
      seen.push(step.value)
      store.clear(sessionId)
      assert.deepEqual(store.list(sessionId), [], 'clear esvazia imediatamente')

      // Termina o stream: o consumidor recebe `done` (a resposta chega), mas a
      // troca NÃO é reposta no anel (época diferente do `begin`).
      while (true) {
        step = await generator.next()
        if (step.done === true) break
        seen.push(step.value)
      }
      assert.equal(seen.at(-1)?.kind, 'done')
      assert.deepEqual(store.list(sessionId), [], 'a troca do ask anterior ao clear não pode ressuscitar')
      assert.equal(store.last(sessionId), undefined)

      // G7: zero escrita na sessão-pai, 0 command/* e 0 sessões novas.
      const after = await snapshotWorld(composition, session)
      assertWorldUnchanged(before, after)
      assert.deepEqual(eventsOf(session).filter(event => String(event.type).startsWith('command/')), [])
      assert.deepEqual(after.sessionIds, before.sessionIds)
    })
  })
})
