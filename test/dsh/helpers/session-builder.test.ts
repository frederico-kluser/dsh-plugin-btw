/**
 * Self-tests of `test/helpers/session-builder.ts` (F1-06): the six tail shapes,
 * header/tool history, durable origin, `seedMessages` on a store-owned session,
 * and the round-trip `deriveMessages()` ≈ input for ≥ 200 generated histories
 * (`gen-history.ts`, F1-02) covering every `TailKind`.
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Message } from '@deepseek-ai/dsh-llm'
import { dshSkip, loadDsh } from '../../helpers/dsh-loader.ts'
import { composeLight } from '../../helpers/composition.ts'
import { eventsOf } from '../../helpers/diff-session.ts'
import { genHistory, TAIL_KINDS, type TailKind } from '../../helpers/gen-history.ts'
import {
  allAnsweredOpenStep, DEFAULT_ROUTE, DEFAULT_SYSTEM, DEFAULT_TOOLS, idleConversation, orphanInClosedTurn,
  partialParallelBatch, pendingToolCall, seedMessages, sessionBuilder, sessionFromMessages, streamingFirstStep,
} from '../../helpers/session-builder.ts'

const skip = dshSkip()

/** Last derived message of a session (throws when the surface is empty). */
function tailOf(session: { deriveMessages(): readonly Message[] }): Message {
  const messages = session.deriveMessages()
  return messages[messages.length - 1] as Message
}

/** Drop volatile identities and normalize optional fields before comparing. */
function normalizeMessage(message: Message): unknown {
  const { id: _id, ...rest } = message as unknown as Record<string, unknown>
  const normalized: Record<string, unknown> = { ...rest }
  if (normalized['role'] === 'tool' && normalized['isError'] === undefined) normalized['isError'] = false
  return normalized
}

/** Normalize a message list for the round-trip comparison. */
function normalizeMessages(messages: readonly Message[]): unknown[] {
  return messages.map(normalizeMessage)
}

/** The tool-call ids of an assistant message. */
function callIdsOf(message: Message): string[] {
  return message.content.filter(block => block.type === 'tool-call').map(block => String(block.id))
}

describe('session-builder: cenários (caudas)', { skip }, () => {
  it('idleConversation: dois turnos fechados, cauda = assistant texto', async () => {
    const dsh = await loadDsh()
    const session = idleConversation(dsh)
    const messages = session.deriveMessages()
    assert.equal(messages[0]?.role, 'system')
    assert.equal((messages[0] as { content: readonly { text?: string }[] }).content[0]?.text, DEFAULT_SYSTEM)
    assert.equal(messages.length, 5)
    assert.equal(tailOf(session).role, 'assistant')
    assert.deepEqual(callIdsOf(tailOf(session)), [])
  })

  it('streamingFirstStep: turno aberto antes do assistant, cauda = user', async () => {
    const dsh = await loadDsh()
    const session = streamingFirstStep(dsh)
    assert.equal(tailOf(session).role, 'user')
  })

  it('pendingToolCall: cauda = assistant{A} sem resultado', async () => {
    const dsh = await loadDsh()
    const tail = tailOf(pendingToolCall(dsh))
    assert.equal(tail.role, 'assistant')
    assert.deepEqual(callIdsOf(tail), ['call-a'])
  })

  it('partialParallelBatch: cauda = [assistant{A,B,C}, tool(A)]', async () => {
    const dsh = await loadDsh()
    const messages = partialParallelBatch(dsh).deriveMessages()
    const assistant = messages[messages.length - 2] as Message
    const tool = messages[messages.length - 1] as Message
    assert.deepEqual(callIdsOf(assistant), ['call-a', 'call-b', 'call-c'])
    assert.equal(tool.role, 'tool')
    assert.equal((tool as unknown as { toolCallId: string }).toolCallId, 'call-a')
  })

  it('allAnsweredOpenStep: cauda = assistant{A,B} + tool(A) + tool(B)', async () => {
    const dsh = await loadDsh()
    const messages = allAnsweredOpenStep(dsh).deriveMessages()
    assert.deepEqual(callIdsOf(messages[messages.length - 3] as Message), ['call-a', 'call-b'])
    assert.equal((messages[messages.length - 2] as Message).role, 'tool')
    assert.equal((messages[messages.length - 1] as Message).role, 'tool')
  })

  it('orphanInClosedTurn: chamada órfã num turno fechado (#13790)', async () => {
    const dsh = await loadDsh()
    const session = orphanInClosedTurn(dsh)
    const tail = tailOf(session)
    assert.equal(tail.role, 'assistant')
    assert.deepEqual(callIdsOf(tail), ['call-orphan'])
  })
})

describe('session-builder: header, tool history e origem', { skip }, () => {
  it('requestHeader() devolve a rota e as ferramentas declaradas', async () => {
    const dsh = await loadDsh()
    const builder = sessionBuilder(dsh)
    builder.user('pergunta').assistantText('resposta')
    const header = builder.session.requestHeader() as { config: unknown; tools?: readonly { name: string }[] }
    assert.deepEqual(header.config, DEFAULT_ROUTE)
    assert.deepEqual(header.tools?.map(tool => tool.name), DEFAULT_TOOLS.map(tool => tool.name))
  })

  it('toolHistory().updates inclui a ferramenta adicionada por developerAddsTool', async () => {
    const dsh = await loadDsh()
    const builder = sessionBuilder(dsh)
    builder.user('pergunta').assistantText('resposta').developerAddsTool('slow')
    const history = builder.session.toolHistory() as { updates: readonly { additions: readonly { name: string }[] }[] }
    assert.equal(history.updates.length, 1)
    assert.deepEqual(history.updates[0]?.additions.map(tool => tool.name), ['slow'])
  })

  it("origin: 'subagent' aparece em session.header", async () => {
    const dsh = await loadDsh()
    const session = sessionBuilder(dsh, { origin: 'subagent' }).session
    const header = session.header as { origin?: string; delegationDepth?: number }
    assert.equal(header.origin, 'subagent')
    assert.equal(header.delegationDepth, 1)
  })

  it('route, system e tools são configuráveis', async () => {
    const dsh = await loadDsh()
    const builder = sessionBuilder(dsh, {
      id: 'custom',
      route: { provider: 'outro', model: 'modelo-x' },
      system: 'prompt custom',
      tools: DEFAULT_TOOLS,
    })
    builder.user('x').assistantText('y')
    const header = builder.session.requestHeader() as { config: { provider: string; model: string } }
    assert.equal(header.config.provider, 'outro')
    const messages = builder.session.deriveMessages()
    assert.equal((messages[0] as { content: readonly { text?: string }[] }).content[0]?.text, 'prompt custom')
    assert.equal(builder.id, 'custom')
  })
})

describe('session-builder: seedMessages e sessionFromMessages', { skip }, () => {
  it('seedMessages preserva papéis, toolCallIds e conteúdo numa sessão store-owned', async () => {
    const dsh = await loadDsh()
    const composition = await composeLight({})
    try {
      const builder = composition.newSession({ id: 'seeded-store-owned' })
      const messages: Message[] = [
        dsh.llm.createUserMessage({ content: [{ type: 'text', text: 'pergunta' }], source: { kind: 'user' } }),
        dsh.llm.createMessage({
          role: 'assistant',
          content: [{ type: 'tool-call', id: 'call-x' as never, name: 'lookup', arguments: '{"key":"a"}' }],
          source: { kind: 'model', provider: 'p', model: 'm' },
        } as never) as unknown as Message,
        dsh.llm.createToolResultMessage({
          callId: 'call-x' as never,
          content: [{ type: 'text', text: 'resultado' }],
          isError: false,
        }) as unknown as Message,
      ]
      seedMessages(dsh, builder.session, messages)
      const derived = builder.session.deriveMessages()
      assert.deepEqual(normalizeMessages(derived), normalizeMessages(messages))
      assert.deepEqual(callIdsOf(derived[1] as Message), ['call-x'])
      // A store-owned session is visible to the composition's store.
      assert.ok(composition.ctx.sessions.list().some(entry => String(entry.id) === 'seeded-store-owned'))
    } finally {
      await composition.close()
    }
  })

  it('sessionFromMessages devolve uma sessão destacada com a cauda pedida', async () => {
    const dsh = await loadDsh()
    const history = genHistory({ seed: 3, tailKind: 'open-partial' })
    const closed = sessionFromMessages(dsh, history.messages)
    const open = sessionFromMessages(dsh, history.messages, { openTail: true })
    assert.deepEqual(normalizeMessages(closed.deriveMessages()), normalizeMessages(history.messages))
    assert.deepEqual(normalizeMessages(open.deriveMessages()), normalizeMessages(history.messages))
    // Closed closes the last turn; open leaves it open.
    const closedTurnEnd = eventsOf(closed).at(-1)
    assert.equal(closedTurnEnd?.type, 'turn/end')
  })

  it('seedMessages recusa uma sessão que já tem eventos', async () => {
    const dsh = await loadDsh()
    const builder = sessionBuilder(dsh)
    builder.user('já tem evento')
    assert.throws(
      () => seedMessages(dsh, builder.session, genHistory({ seed: 1 }).messages),
      /fresh session/,
    )
  })

  it('ida e volta deriveMessages() ≈ entrada para ≥ 200 históricos de todos os tailKinds', async () => {
    const dsh = await loadDsh()
    let checked = 0
    for (let seed = 1; seed <= 200; seed += 1) {
      const tailKind = TAIL_KINDS[seed % TAIL_KINDS.length] as TailKind
      const history = genHistory({ seed, tailKind })
      const session = sessionFromMessages(dsh, history.messages)
      assert.deepEqual(
        normalizeMessages(session.deriveMessages()),
        normalizeMessages(history.messages),
        `histórico seed=${seed} tailKind=${tailKind} não sobreviveu à ida e volta`,
      )
      checked += 1
    }
    assert.equal(checked, 200)
  })
})
