/**
 * F3-01 — anel de 20 trocas (R7): 21 perguntas seguidas com respostas de
 * 4.000 chars provam que (a) o anel descarta a mais antiga no 21.º `commit`,
 * (b) a 21.ª chamada carregava as 20 anteriores (`<exchange n="20">`), (c) o
 * orçamento de 24.000 chars do framing descarta as mais ANTIGAS primeiro (a
 * pergunta 1 não aparece; a mais nova sim) e (d) o prefixo composto continua
 * byte-idêntico ao da 1.ª chamada.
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

/** Resposta longa que força o orçamento de histórico do framing. */
const LONG_ANSWER = 'R'.repeat(4_000)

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
      successText: LONG_ANSWER,
      chunkSize: 4096,
      chunkDelayMs: 0,
    },
  })
  try {
    const builder = composition.newSession({ id: 'parent-ring' })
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

/** Índice do primeiro byte divergente entre duas strings (-1 = iguais). */
function firstDivergence(a: string, b: string): number {
  const limit = Math.min(a.length, b.length)
  for (let index = 0; index < limit; index += 1) {
    if (a[index] !== b[index]) return index
  }
  return a.length === b.length ? -1 : limit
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

/** Pergunta numerada com dois dígitos (`pergunta-01` … `pergunta-21`). */
function question(n: number): string {
  return `pergunta-${String(n).padStart(2, '0')}`
}

describe('followup-ring (F3-01/R7)', { skip }, () => {
  it('21 perguntas: anel = 20, a mais antiga sai primeiro no sufixo e o prefixo continua idêntico', async () => {
    await withWorld(async ({ composition, core, store, sessionId, session }) => {
      const before = await snapshotWorld(composition, session)
      const exchanges: { readonly id: string }[] = []
      for (let index = 1; index <= 21; index += 1) {
        const chunks = await drain(core.ask(sessionId, question(index)))
        const last = chunks.at(-1)
        assert.equal(last?.kind, 'done', `pergunta ${index} não concluiu: ${chunks.at(-1)?.kind}`)
        const done = last as Extract<BtwChunk, { kind: 'done' }>
        assert.equal(done.exchange.answer.length, LONG_ANSWER.length)
        exchanges.push({ id: done.exchange.id })
      }

      // (a) anel de 20: a pergunta 1 saiu e a 21 entrou.
      const ring = store.list(sessionId)
      assert.equal(ring.length, 20)
      assert.equal(ring[0]?.question, question(2))
      assert.equal(ring.at(-1)?.question, question(21))
      assert.deepEqual(ring.map(entry => entry.id), exchanges.slice(1).map(entry => entry.id))

      // (b) a 21.ª chamada carregava as 20 anteriores.
      const bodies = composition.server.requests.map((_, index) => wireBody(composition.server, index))
      const sides = bodies.filter(isSideBody)
      assert.equal(sides.length, 21, `corpos laterais: ${sides.length}`)
      const lastSuffix = lastMessageText(sides[20] as WireBody)
      // O bloco mantém as trocas MAIS NOVAS (n absoluto): n=20 é a última.
      assert.match(lastSuffix, /<previous-side-exchanges>\n<exchange n="\d+">/)
      assert.match(lastSuffix, /<exchange n="20">/)
      // (c) orçamento de 24.000 chars: só as mais novas cabem; a 1.ª não aparece.
      assert.match(lastSuffix, /pergunta-20/)
      assert.equal(lastSuffix.includes('pergunta-01'), false, 'a troca mais antiga deveria sair primeiro')
      assert.doesNotMatch(lastSuffix, /<exchange n="1">/)

      // (d) prefixo byte-idêntico entre a 1.ª e a 21.ª chamada (só o sufixo varia).
      const firstBody = sides[0] as WireBody
      const text1 = JSON.stringify(firstBody)
      const text21 = JSON.stringify(sides[20] as WireBody)
      const markerOffset = text1.indexOf('<side-question-context>')
      assert.ok(markerOffset >= 0)
      const divergence = firstDivergence(text1, text21)
      console.log(`followup-ring: firstDivergence=${divergence} markerOffset=${markerOffset}`)
      assert.ok(divergence > markerOffset, `divergência ${divergence} <= marcador ${markerOffset}`)
      assert.deepEqual(firstBody.tools, (sides[20] as WireBody).tools)

      // G7: zero escrita na sessão-pai, 0 command/* e 0 sessões novas.
      const after = await snapshotWorld(composition, session)
      assertWorldUnchanged(before, after)
      assert.deepEqual(eventsOf(session).filter(event => String(event.type).startsWith('command/')), [])
      assert.deepEqual(after.sessionIds, before.sessionIds)
    })
  })
})
