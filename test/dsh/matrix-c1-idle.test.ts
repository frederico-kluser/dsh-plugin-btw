/**
 * C1 — matriz determinística (ROADMAP F5-01, PASSO 3): **pai ocioso** e
 * zero-write (R1/R2/R3) com o fio principal sob replay override-only e a
 * lateral servida pelo listener `llm/stream` (sem replay).
 *
 * (1) `c1-idle`: fingerprint idêntico antes×depois; 0 ferramentas; 0
 *     `command/*`; 1 lateral com `purpose:'btw'`; gramática accepted→done;
 *     resposta e `usage` (hit-rate/custo do flash fora do pico).
 * (2) `c1-two-turns`: a lateral NÃO desloca o cursor do replay — o 2.º turno
 *     do pai responde `PARENT_2` e `close()` (assertConsumed) passa.
 * (3) pai sem header (`btw/no-header`): recusa de 1 chunk, 0 laterais ao
 *     listener, pai inalterado.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { asAccepted, asDone, assertGrammar } from './support/grammar.ts'
import { SIDE_USAGE, createWorld, textSide, worldSkip } from './_support/replay-world.ts'
import type { World } from './_support/replay-world.ts'

const skip = worldSkip()

/** Texto do último `assistant` do histórico derivado do pai. */
function lastAssistantText(world: World): string {
  const messages = world.agent.session.deriveMessages()
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'assistant') continue
    return (message.content ?? [])
      .filter(block => block.type === 'text')
      .map(block => block.text ?? '')
      .join('')
  }
  return ''
}

describe('C1 — pai ocioso, lateral efêmera e zero-write (replay T5)', { skip }, () => {
  it('C1(1) fingerprint idêntico, gramática accepted→done e usage do flash fora do pico', { skip }, async (t) => {
    const world = await createWorld({ parent: 'c1-idle', side: [textSide('SIDE_A1', SIDE_USAGE)] })
    try {
      await world.runParent('pergunta do pai')
      const before = await world.fingerprint()
      const result = await world.ask('o que ficou pendente?')
      const after = await world.fingerprint()

      assertGrammar(result.chunks)
      const accepted = asAccepted(result.chunks)
      const done = asDone(result.chunks)
      assert.equal(accepted.openTurn, false, 'o pai está ocioso na admissão')
      assert.equal(accepted.route.provider, 'deepseek-official')
      assert.equal(accepted.route.model, 'deepseek-flash')
      assert.equal(result.answer, 'SIDE_A1')
      assert.equal(result.error, undefined)

      // R2/K4: o MUNDO do pai não mudou (seq, hash, inbox, sessões, arquivo).
      assert.deepEqual(after, before, 'zero-write: fingerprint do pai idêntico antes×depois')
      assert.equal(before.inbox[0], 0)
      assert.equal(before.inbox[1], 0)
      assert.equal(before.sessions, 1)
      assert.equal(typeof before.persistedSha256, 'string')
      assert.ok((before.persistedSha256 as string).length === 64)

      // R4: nenhuma ferramenta executou; R2: nenhum comando durável.
      assert.deepEqual(Object.values(world.toolRuns), [])
      assert.deepEqual(world.events.filter(event => event.type.startsWith('command/')), [])
      assert.deepEqual(world.violations, [])

      // A lateral foi UMA, com purpose btw, e nunca chegou ao replay.
      assert.equal(world.sideCalls.length, 1)
      const side = world.sideCalls[0] as { purpose?: string; sessionId?: unknown; system?: unknown }
      assert.equal(side.purpose, 'btw')
      assert.equal(side.sessionId, undefined, 'ADR-0004 D1: sessionId omitido')
      assert.equal(side.system, undefined, 'lateral sem system (nó 0 vai no histórico)')
      assert.deepEqual(world.parentCalls.length, 1)

      // usage: hit-rate e custo exatos do cenário do passo (flash off-peak).
      const usage = done.exchange.usage
      assert.ok(usage !== undefined, 'a troca carrega usage (o script declara usage explícito)')
      assert.equal(usage.inputTokens, 300)
      assert.equal(usage.cacheReadTokens, 7680)
      assert.equal(usage.cacheWriteTokens, 0)
      assert.equal(usage.outputTokens, 40)
      assert.ok(Math.abs((usage.cacheHitRatio ?? 0) - 0.9624) <= 1e-4, `cacheHitRatio=${String(usage.cacheHitRatio)}`)
      assert.ok(Math.abs((usage.costUsd ?? 0) - 9.204e-5) <= 1e-6, `costUsd=${String(usage.costUsd)}`)
      assert.equal(done.exchange.openTurn, false)
      t.diagnostic(
        `C1(1) seq=${before.seq} events=${before.count} sha=${before.sha256.slice(0, 12)}`
        + ` hit=${String(usage.cacheHitRatio)} cost=${String(usage.costUsd)}`,
      )
    } finally {
      await world.close()
    }
  })

  it('C1(2) a lateral não desloca o cursor do replay: PARENT_1 → /btw → PARENT_2', { skip }, async (t) => {
    const world = await createWorld({ parent: 'c1-two-turns', side: [textSide('SIDE_A1')] })
    try {
      await world.runParent('primeira pergunta')
      assert.equal(lastAssistantText(world), 'PARENT_1')
      assert.equal(world.parentCalls.length, 1)

      const result = await world.ask('lateral entre os dois turnos')
      assert.equal(result.answer, 'SIDE_A1')
      assert.equal(world.sideCalls.length, 1)
      assert.equal(world.parentCalls.length, 1, 'a lateral não é vista como pedido do pai')

      await world.runParent('segunda pergunta')
      assert.equal(lastAssistantText(world), 'PARENT_2', 'o cursor do replay seguiu no 2.º turno')
      assert.equal(world.parentCalls.length, 2)
      t.diagnostic(`C1(2) parentCalls=${world.parentCalls.length} sideCalls=${world.sideCalls.length}`)
      // `close()` chama assertConsumed(): se a lateral tivesse consumido o
      // cursor do pai, este `finally` falharia.
    } finally {
      await world.close()
    }
  })

  it('C1(3) sem pedido do pai ainda ⇒ btw/no-header, nenhuma lateral e pai inalterado', { skip }, async (t) => {
    const world = await createWorld({ parent: 'none' })
    try {
      const before = await world.fingerprint()
      const result = await world.ask('cedo demais')
      const after = await world.fingerprint()

      assertGrammar(result.chunks)
      assert.equal(result.chunks.length, 1, 'recusa antes da admissão: UM chunk')
      assert.equal(result.error?.code, 'btw/no-header')
      assert.equal(result.error?.retryable, false)
      assert.equal(world.sideCalls.length, 0, 'sem header nada chega ao llm/stream')
      assert.deepEqual(after, before)
      t.diagnostic(`C1(3) error=${String(result.error?.code)} sideCalls=0 seq=${after.seq}`)
    } finally {
      await world.close()
    }
  })
})
