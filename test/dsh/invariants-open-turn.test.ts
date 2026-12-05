/**
 * (C) Turno aberto e R1 não bloqueante — R5/R1 (ROADMAP F1-09, PASSO 4;
 * ADR-05/06/08; §7.3 R1/R5).
 *
 * - **C1**: pai REAL em turno aberto (ferramenta `slow` pendurada) no MESMO mock
 *   que o lateral: `accepted.openTurn=true`, pedido válido no serializador real,
 *   paridade de fio com `fusedLast=true`, R1 (1.º `text-delta` com o `gate`
 *   fechado, inbox/status inalterados, mundo estável) e o pai termina com os
 *   MESMOS tipos de evento de uma execução de controle sem `/btw`.
 * - **C2**: lote paralelo parcial real (A `fast`, B `slow`, C `slow2` num só
 *   `assistant`); barreiras por evento `session/event` (sem tempo).
 * - **C3–C6**: sessões fabricadas (`agents:'fake'` + serializador real):
 *   `streamingFirstStep`, `pendingToolCall`, `partialParallelBatch`,
 *   `allAnsweredOpenStep` ⇒ `done`, `openTurn=true` e corpo com tool-calls
 *   PAREADOS (`wirePairingOk`).
 * - **C7**: órfão em turno fechado (caso #13790) — a fixture do kit (corte
 *   balanceado) e um histórico com órfão no MEIO de um turno fechado (caminho do
 *   `sanitizeClosedOrphansDetailed`), ambos sem `btw/invalid-request`.
 *
 * O pai do C1/C2 fala pelo ROTEADOR (`parentRouter`) ou pelo mock; o lateral
 * sempre pelo mock real. `sequence` documentada em cada teste.
 */

import { describe, it } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { Message } from '@deepseek-ai/dsh-llm'
import type { BtwChunk } from '../../src/shared/wire.ts'
import type { Session } from '@deepseek-ai/dsh-session'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { composeReal } from '../helpers/composition.ts'
import type { CompositionAgent, RealComposition, ToolFixtureOptions } from '../helpers/composition.ts'
import { eventsOf, normalizedTypes, snapshotWorld } from '../helpers/diff-session.ts'
import {
  allAnsweredOpenStep, DEFAULT_TOOLS, orphanInClosedTurn, partialParallelBatch, pendingToolCall,
  sessionFromMessages, streamingFirstStep,
} from '../helpers/session-builder.ts'
import { assertPrefixParity, wireBody } from '../helpers/wire-diff.ts'
import { asAccepted, asDone, assertGrammar, collect } from './support/grammar.ts'
import {
  assertZeroWrite, deferredGate, deferredSignal, installSessionEventRecorder, installStreamRecorder,
  lastWireText, mountCore, realRoute, retryFixtureFlake, seedRequestHeader, sessionsOf, waitForFixture,
  waitForToolStart, type Gate, type SessionEventRecorder, type Signal, wirePairingOk,
} from './support/world.ts'

const skipWorld = dshSkip()

/** Ferramenta do pai que sinaliza o arranque e espera um portão. */
function gatedTool(name: string, started: Signal, gate: Gate): ToolFixtureOptions {
  return {
    name,
    description: `Tool ${name} that runs until the test releases its gate.`,
    parameters: { ms: { type: 'string', description: 'milliseconds' } },
    async execute() {
      started.signal()
      await gate.until
      return [{ type: 'text', text: `${name} done` }]
    },
  }
}

/** Ferramenta que resolve imediatamente. */
function instantTool(name: string): ToolFixtureOptions {
  return {
    name,
    description: `Tool ${name} that resolves immediately.`,
    parameters: { ms: { type: 'string', description: 'milliseconds' } },
    async execute() {
      return [{ type: 'text', text: `${name} done` }]
    },
  }
}

/** Texto da última mensagem derivada (para conferir o turno do pai). */
function lastDerivedText(session: Session): string {
  const messages = session.deriveMessages()
  const last = messages[messages.length - 1] as Message | undefined
  return (last?.content ?? []).map(block => (block.type === 'text' ? block.text : '')).join('')
}

/** `tool/call` de `callId` presente no log? */
function hasToolCallEvent(events: readonly { readonly type: string; readonly data: Record<string, unknown> }[], callId: string): boolean {
  return events.some(event => event.type === 'tool/call' && String(event.data['callId'] ?? '') === callId)
}

/** `tool/result` de `callId` presente no log? */
function hasToolResultEvent(events: readonly { readonly type: string; readonly data: Record<string, unknown> }[], callId: string): boolean {
  return events.some((event) => {
    if (event.type !== 'tool/result') return false
    const message = event.data['message'] as { readonly toolCallId?: unknown } | undefined
    return String(message?.toolCallId ?? '') === callId
  })
}

/** Normaliza o formato de um histórico para a mensagem de falha do K5/C. */
function describeHistoryShape(messages: readonly Message[]): string {
  return messages.map(message => `${message.role}(<${message.id}>)`).join(' → ')
}

// ────────────────────────────────────────────────────────────────────────────
// C1 — pai real em turno aberto (ferramenta pendurada) + R1
// ────────────────────────────────────────────────────────────────────────────

describe('C1 turno aberto: pai com ferramenta pendurada', { skip: skipWorld }, () => {
  it('C1 lateral usa o prefixo balanceado, R1 antes do gate e o pai termina como o controle', async (t: TestContext) => {
    const setup = await retryFixtureFlake(async () => {
      const started = deferredSignal()
      const hang = deferredGate()
      const composition = await composeReal({
        // Consumo por ordem de chegada: pai passo 1 (tool_call) → lateral
        // (success) → pai passo 2 após o gate (success).
        mock: { sequence: ['tool_call_success', 'success', 'success'], toolName: 'slow', toolArguments: '{}' },
        model: 'mock-model',
        tools: [gatedTool('slow', started, hang)],
      })
      try {
        const parent = await composition.createParent('c1-parent')
        const settled = composition.send(parent, 'use slow')
        await waitForToolStart(started, 'C1: ferramenta slow começou', {
          diagnose: () => `requests=${composition.server.requests.length}`,
        })
        return { composition, hang, parent, settled }
      } catch (error) {
        hang.release()
        await composition.close().catch(() => {})
        throw error
      }
    }, { onRetry: (error, attempt) => t.diagnostic(`C1 retry=${attempt} motivo=${error.message.slice(0, 240)}`) })
    const { composition, hang, parent, settled } = setup
    try {
      assert.equal(parent.status, 'running', 'o pai está em turno aberto')
      assert.equal(composition.server.requests.length, 1, 'apenas o passo 1 do pai foi ao mock')

      const inboxBefore = composition.observed.inbox.length
      const statusesBefore = composition.observed.statuses.length
      const before = await snapshotWorld(composition, parent.session)

      const core = await mountCore(composition)
      const chunks: BtwChunk[] = []
      let firstDeltaWhileClosed = false
      for await (const chunk of core.ask(String(parent.session.id), 'what is it doing?')) {
        chunks.push(chunk)
        if (chunk.kind === 'text-delta' && !firstDeltaWhileClosed) {
          firstDeltaWhileClosed = true
          assert.equal(parent.status, 'running', 'R1: 1.º text-delta com o pai ainda no turno')
        }
      }
      const after = await snapshotWorld(composition, parent.session)
      assertGrammar(chunks)
      const accepted = asAccepted(chunks)
      assert.equal(accepted.openTurn, true, 'o pai está com turno aberto')
      const done = asDone(chunks)
      assert.equal(done.exchange.openTurn, true, 'accepted × done: openTurn igual')
      assert.equal(firstDeltaWhileClosed, true, 'R1: o lateral streamou ANTES de liberar o gate')
      assert.deepEqual(composition.observed.inbox.slice(inboxBefore), [], 'R1: inbox do agente intocado')
      assert.deepEqual(composition.observed.statuses.slice(statusesBefore), [], 'R1: status do pai sem transição')
      assertZeroWrite(t, before, after, 'C1-open-turn')

      // Pedido do pai (índice 0) × lateral (índice 1): fusão da última user.
      const requests = composition.server.requests
      assert.equal(requests.length, 2, 'pai passo 1 + lateral')
      const parentBody = wireBody(composition.server, 0)
      const lateralBody = wireBody(composition.server, 1)
      const report = assertPrefixParity(parentBody, lateralBody, { mode: 'append' })
      assert.equal(report.fusedLast, true, 'a pergunta funde no user do pai (serialize.ts:125-128)')
      assert.equal(lateralBody.tools === undefined, false, 'tools do pai mantidas no lateral')
      t.diagnostic(`C1 parity fusedLast=${String(report.fusedLast)} shared=${report.sharedMessages}`)

      hang.release()
      await settled
      assert.equal(parent.status, 'idle', 'o pai termina')
      assert.equal((eventsOf(parent.session).at(-1) as { type: string }).type, 'turn/end')
      assert.deepEqual(composition.observed.toolExecutions, ['slow'], 'a ferramenta executou UMA vez')

      // Controle sem `/btw`: mesmos tipos de evento no pai.
      const control = await composeReal({
        mock: { sequence: ['tool_call_success', 'success'], toolName: 'slow', toolArguments: '{}' },
        model: 'mock-model',
        tools: [instantTool('slow')],
      })
      let controlTypes: string[]
      try {
        const controlParent = await control.createParent('c1-control')
        await control.send(controlParent, 'use slow')
        controlTypes = normalizedTypes(controlParent.session)
      } finally {
        await control.close()
      }
      assert.deepEqual(normalizedTypes(parent.session), controlTypes, 'o turno do pai termina no MESMO estado do controle')
    } finally {
      hang.release()
      await composition.close()
    }
  })
})

// ────────────────────────────────────────────────────────────────────────────
// C2 — lote paralelo parcial REAL (barreiras por session/event)
// ────────────────────────────────────────────────────────────────────────────

describe('C2 lote paralelo parcial real', { skip: skipWorld }, () => {
  it('C2 três tool-calls num assistant: lateral válido, openTurn e pai conclui', async (t: TestContext) => {
    interface C2Setup {
      readonly composition: RealComposition
      readonly events: SessionEventRecorder
      readonly parent: CompositionAgent
      readonly settled: Promise<void>
      readonly slowGate: Gate
      readonly slow2Gate: Gate
    }
    const setup = await retryFixtureFlake<C2Setup>(async () => {
      const fastStarted = deferredSignal()
      const slowStarted = deferredSignal()
      const slowGate = deferredGate()
      const slow2Gate = deferredGate()
      const composition = await composeReal({
        mock: { sequence: ['success'], repeatLast: true },
        model: 'mock-model',
        tools: [
          {
            name: 'fast',
            description: 'Resolves immediately.',
            parameters: { ms: { type: 'string', description: 'ms' } },
            async execute() {
              fastStarted.signal()
              return [{ type: 'text' as const, text: 'fast done' }]
            },
          },
          gatedTool('slow', slowStarted, slowGate),
          gatedTool('slow2', deferredSignal(), slow2Gate),
        ],
        parentRouter: [
          {
            blocks: [
              { type: 'text', text: 'vou ler os três' },
              { type: 'tool-call', id: 'call-a', name: 'fast', arguments: '{}' },
              { type: 'tool-call', id: 'call-b', name: 'slow', arguments: '{}' },
              { type: 'tool-call', id: 'call-c', name: 'slow2', arguments: '{}' },
            ],
          },
          { blocks: [{ type: 'text', text: 'pronto' }] },
        ],
      })
      try {
        const events = installSessionEventRecorder(composition.ctx)
        const parent = await composition.createParent('c2-parent')
        const settled = composition.send(parent, 'leia os três')
        // Barreira por EVENTO durável (não por tempo): resultado de A commitado e
        // a chamada de B já começou a executar.
        await waitForFixture(
          () => fastStarted.fired && slowStarted.fired
            && hasToolResultEvent(events.events, 'call-a') && hasToolCallEvent(events.events, 'call-b'),
          'C2: tool/result de call-a e tool/call de call-b',
          {
            diagnose: () => `events=${events.events.length} requests=${composition.server.requests.length}`
              + ` fast=${String(fastStarted.fired)} slow=${String(slowStarted.fired)}`,
          },
        )
        return { composition, events, parent, settled, slowGate, slow2Gate }
      } catch (error) {
        slowGate.release()
        slow2Gate.release()
        await composition.close().catch(() => {})
        throw error
      }
    }, { onRetry: (error, attempt) => t.diagnostic(`C2 retry=${attempt} motivo=${error.message.slice(0, 240)}`) })
    const { composition, parent, settled, slowGate, slow2Gate } = setup
    try {
      assert.equal(composition.server.requests.length, 0, 'o pai fala pelo router; o mock só verá o lateral')

      const before = await snapshotWorld(composition, parent.session)
      const core = await mountCore(composition)
      const chunks = await collect(core.ask(String(parent.session.id), 'e agora?'))
      const after = await snapshotWorld(composition, parent.session)
      assertGrammar(chunks)
      const accepted = asAccepted(chunks)
      assert.equal(accepted.openTurn, true, 'lote paralelo com passo aberto')
      const done = asDone(chunks)
      assert.equal(done.exchange.openTurn, true)
      assertZeroWrite(t, before, after, 'C2-partial-batch')

      assert.equal(composition.server.requests.length, 1, 'só o lateral foi ao mock')
      const lateralBody = wireBody(composition.server, 0)
      const pairing = wirePairingOk(lateralBody.messages)
      assert.equal(pairing.ok, true, pairing.ok ? '' : pairing.reason)
      assert.match(lastWireText(lateralBody), /e agora\?/)
      assert.equal('tool_choice' in lateralBody, false)
      t.diagnostic(`C2 tools=${JSON.stringify(((lateralBody.tools ?? []) as readonly { name: string }[]).map(tool => tool.name))}`)

      slowGate.release()
      slow2Gate.release()
      await settled
      assert.equal(parent.status, 'idle')
      const tail = eventsOf(parent.session).at(-1) as { type: string; data: { reason?: { kind?: string } } }
      assert.equal(tail.type, 'turn/end')
      assert.equal(tail.data.reason?.kind, 'completed')
      assert.deepEqual(composition.observed.toolExecutions, ['fast', 'slow', 'slow2'])
      assert.match(lastDerivedText(parent.session), /pronto/)
    } finally {
      slowGate.release()
      slow2Gate.release()
      await composition.close()
    }
  })
})

// ────────────────────────────────────────────────────────────────────────────
// C3–C6 — sessões fabricadas (agents:'fake' + serializador real)
// ────────────────────────────────────────────────────────────────────────────

const FABRICATED_SCENARIOS = [
  { name: 'streamingFirstStep', make: streamingFirstStep, openTurn: true },
  { name: 'pendingToolCall', make: pendingToolCall, openTurn: true },
  { name: 'partialParallelBatch', make: partialParallelBatch, openTurn: true },
  { name: 'allAnsweredOpenStep', make: allAnsweredOpenStep, openTurn: true },
] as const

for (const scenario of FABRICATED_SCENARIOS) {
  it(
    `C ${scenario.name}: pedido válido no serializador real, openTurn=${String(scenario.openTurn)}`,
    { skip: skipWorld },
    async (t: TestContext) => {
      const composition = await composeReal({
        mock: { sequence: ['success'], repeatLast: true },
        agents: 'fake',
        model: 'mock-model',
        sessionLog: false,
        persistence: false,
      })
      try {
        const fake = composition.fakeAgents
        assert.ok(fake !== undefined, 'composição fake monta o serviço de agentes')
        const route = realRoute(composition.model)
        const session = scenario.make(composition.dsh, { id: `c-${scenario.name}`, route, store: sessionsOf(composition) })
        seedRequestHeader(session, route)
        fake.registerSession(session)
        const derived = session.deriveMessages()
        const before = await snapshotWorld(composition, session)
        const recorder = installStreamRecorder(composition.ctx)
        const core = await mountCore(composition)
        const chunks = await collect(core.ask(String(session.id), 'por quê?'))
        const after = await snapshotWorld(composition, session)
        recorder.dispose()

        assertGrammar(chunks)
        const accepted = asAccepted(chunks)
        assert.equal(accepted.openTurn, scenario.openTurn, `${scenario.name}: accepted.openTurn`)
        const done = asDone(chunks)
        assert.equal(done.exchange.openTurn, scenario.openTurn, `${scenario.name}: accepted × done`)
        assertZeroWrite(t, before, after, `C-${scenario.name}`)

        assert.equal(composition.server.requests.length, 1)
        const lateralBody = wireBody(composition.server, 0)
        const pairing = wirePairingOk(lateralBody.messages)
        assert.equal(pairing.ok, true, `${scenario.name}: ${pairing.ok ? '' : pairing.reason}`)
        assert.match(lastWireText(lateralBody), /por quê\?/)
        assert.equal(recorder.options.length, 1, 'o pai é falso: só o lateral despacha no llm/stream')
        assert.equal('system' in (recorder.options[0] as object), false, 'lateral sem `system`')
        t.diagnostic(`C scenario=${scenario.name} openTurn=${String(accepted.openTurn)} messages=${String(lateralBody.messages?.length ?? 0)} derived=${derived.length}`)
      } finally {
        await composition.close()
      }
    },
  )
}

// ────────────────────────────────────────────────────────────────────────────
// C7a — órfão em turno fechado (fixture do kit): corte balanceado
// ────────────────────────────────────────────────────────────────────────────

describe('C7 órfão em turno fechado (#13790)', { skip: skipWorld }, () => {
  it('C7a orphanInClosedTurn: só o órfão fica fora do pedido e o prefixo anterior é idêntico', async (t: TestContext) => {
    const composition = await composeReal({
      mock: { sequence: ['success'], repeatLast: true },
      agents: 'fake',
      model: 'mock-model',
      sessionLog: false,
      persistence: false,
    })
    try {
      const fake = composition.fakeAgents
      assert.ok(fake !== undefined)
      const route = realRoute(composition.model)
      const session = orphanInClosedTurn(composition.dsh, { id: 'c7-orphan', route, store: sessionsOf(composition) })
      fake.registerSession(session)
      const derived = session.deriveMessages()
      const before = await snapshotWorld(composition, session)
      const recorder = installStreamRecorder(composition.ctx)
      const core = await mountCore(composition)
      const chunks = await collect(core.ask(String(session.id), 'e o resultado?'))
      const after = await snapshotWorld(composition, session)
      recorder.dispose()

      assertGrammar(chunks)
      const accepted = asAccepted(chunks)
      // NOTA (G11): o ROADMAP F1-09 descreve `openTurn=false` para esta fixture,
      // mas a fórmula da F1-03 (`droppedTail>0 ∨ turnOpen ∨ stepOpen`) e o teste
      // mesclado da F1-07 (C21–C23) dão `true`; o comportamento mesclado prevalece
      // e a divergência fica registrada no relatório.
      assert.equal(accepted.openTurn, true, 'corte do assistant órfão ⇒ droppedTail > 0')
      const done = asDone(chunks)
      assert.equal(done.exchange.openTurn, true)
      assertZeroWrite(t, before, after, 'C7-orphan-fixture')

      const options = recorder.options.at(-1) as { readonly messages: readonly Message[] }
      assert.equal(options.messages.length, derived.length, 'prefixo balanceado + 1 pergunta')
      assert.equal(
        JSON.stringify(options.messages.slice(0, -1)),
        JSON.stringify(derived.slice(0, -1)),
        'o prefixo ANTERIOR ao órfão é byte-idêntico ao do pai',
      )
      const lateralBody = wireBody(composition.server, 0)
      assert.equal(wirePairingOk(lateralBody.messages).ok, true)
      assert.equal(JSON.stringify(lateralBody).includes('call-orphan'), false, 'o órfão não entra no fio')
      assert.match(lastWireText(lateralBody), /e o resultado\?/)
    } finally {
      await composition.close()
    }
  })

  it('C7b órfão no MEIO de um turno fechado: sanitização remove só o órfão e openTurn=false', async (t: TestContext) => {
    const composition = await composeReal({
      mock: { sequence: ['success'], repeatLast: true },
      agents: 'fake',
      model: 'mock-model',
      sessionLog: false,
      persistence: false,
    })
    try {
      const fake = composition.fakeAgents
      assert.ok(fake !== undefined)
      const dsh = composition.dsh
      const route = realRoute(composition.model)
      const user1 = dsh.llm.createUserMessage({ content: [{ type: 'text', text: 'primeira pergunta' }], source: { kind: 'user' } })
      const assistant1 = dsh.llm.createMessage({
        role: 'assistant',
        content: [{ type: 'text', text: 'primeira resposta' }],
        source: { kind: 'model', provider: route.provider, model: route.model },
      } as never) as Message
      const ghost = dsh.llm.createToolResultMessage({
        callId: 'ghost-orphan' as never,
        content: [{ type: 'text', text: 'resultado sem chamada' }],
        isError: false,
      }) as Message
      const user2 = dsh.llm.createUserMessage({ content: [{ type: 'text', text: 'segunda pergunta' }], source: { kind: 'user' } })
      const assistant2 = dsh.llm.createMessage({
        role: 'assistant',
        content: [{ type: 'text', text: 'segunda resposta' }],
        source: { kind: 'model', provider: route.provider, model: route.model },
      } as never) as Message
      const messages: Message[] = [user1, assistant1, ghost, user2, assistant2]
      const session = sessionFromMessages(dsh, messages, { id: 'c7-mid-orphan', route, store: sessionsOf(composition) })
      seedRequestHeader(session, route)
      fake.registerSession(session)
      const derived = session.deriveMessages()
      assert.equal(derived.length, messages.length)
      const before = await snapshotWorld(composition, session)
      const recorder = installStreamRecorder(composition.ctx)
      const core = await mountCore(composition)
      const chunks = await collect(core.ask(String(session.id), 'e o resultado?'))
      const after = await snapshotWorld(composition, session)
      recorder.dispose()

      assertGrammar(chunks)
      const accepted = asAccepted(chunks)
      assert.equal(accepted.openTurn, false, 'turno FECHADO com órfão no meio não é turno aberto')
      const done = asDone(chunks)
      assert.equal(done.exchange.openTurn, false)
      assertZeroWrite(t, before, after, 'C7-orphan-mid-history')

      const options = recorder.options.at(-1) as { readonly messages: readonly Message[] }
      const expected = [derived[0], derived[1], derived[3], derived[4]]
      assert.equal(options.messages.length, expected.length + 1, 'só o órfão foi removido')
      assert.equal(
        JSON.stringify(options.messages.slice(0, -1)),
        JSON.stringify(expected),
        'prefixo anterior preservado; só o resultado órfão saiu',
      )
      assert.equal(JSON.stringify(options.messages).includes('ghost-orphan'), false)
      const lateralBody = wireBody(composition.server, 0)
      assert.equal(wirePairingOk(lateralBody.messages).ok, true)
      assert.match(lastWireText(lateralBody), /e o resultado\?/)
      t.diagnostic(`C7b sanitized messages=${String(options.messages.length)} derived=${String(derived.length)}`)
    } finally {
      await composition.close()
    }
  })
})
