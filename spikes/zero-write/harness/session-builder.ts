/**
 * Fluent builder for the PARENT session fixtures the zero-write spike measures.
 *
 * F0-08 spike deliverable (`spikes/zero-write/harness/`), promoted by F1-06 to
 * `test/helpers/session-builder.ts` with the same names and signatures.
 *
 * The event order and payloads mirror the DSH reference fixture
 * `compaction/compaction-basic/tests/compaction-basic.spec.ts:123-211`:
 *
 *   turn/start, system/message (node 0), user/message, step/start,
 *   request/header { status: 'initial' }, assistant/message { stream: [] },
 *   [tool/call], [tool/result], step/end, turn/end   (surface events carry
 *   `{ surfaceOp: 'append' }`)
 *
 * The builder is HARNESS-ONLY: it may append and create sessions to build the
 * parent fixture. The lateral call under test never does (G7/R2).
 *
 * API (F1-06 names):
 *   DEFAULT_ROUTE, DEFAULT_SYSTEM, PARENT_TOOLS
 *   sessionBuilder(dsh, o?: { id?, system?, tools?, route?, store? }) => SessionBuilder
 *   applyScenario(builder, name)  name: 'idleConversation' | 'pendingToolCall' | 'partialParallelBatch'
 *   SCENARIOS                     the scenario names
 * SessionBuilder methods: user, assistantText, assistantCalls, toolResult, endStep, endTurn
 * SessionBuilder fields: session, id, seq, turn, step
 */

import type { DSH_LIBS } from './dsh-loader.ts'

/** One model-visible tool, identical in the parent header and the lateral request. */
export const PARENT_TOOL = Object.freeze({
  name: 'read',
  description: 'Read one file from the workspace.',
  parameters: {
    type: 'object',
    properties: { path: { type: 'string' } },
    required: ['path'],
  },
})

/** The parent header declares exactly this one tool (compaction-basic shape). */
export const PARENT_TOOLS = Object.freeze([PARENT_TOOL])

/** Route logged by the parent's `request/header` (a model the official catalog declares). */
export const DEFAULT_ROUTE = Object.freeze({ provider: 'deepseek-official', model: 'deepseek-flash' })

/** Node-0 system prompt of the parent fixture. */
export const DEFAULT_SYSTEM = 'You are the parent session of the /btw zero-write spike.'

/** Named parent fixtures the spike measures. */
export const SCENARIOS = Object.freeze(['idleConversation', 'pendingToolCall', 'partialParallelBatch'])

/** Append one event only for surface-producing types (keeps `tool/call` log-only). */
function appendSurface(session, type, data) {
  return session.append(type, data, { surfaceOp: 'append' })
}

/**
 * Build a parent session fixture.
 * @param dsh - loaded DSH modules ({@link DSH_LIBS})
 * @param options - id, system text, tools, route and the optional live store
 *   (`ctx.sessions`); without a store the Session is detached (`Session.create`)
 * @returns the fluent builder (also exposes `session`)
 */
export function sessionBuilder(dsh, options = {}) {
  const route = options.route ?? DEFAULT_ROUTE
  const tools = options.tools === undefined ? PARENT_TOOLS : options.tools
  const system = options.system === undefined ? DEFAULT_SYSTEM : options.system
  const id = options.id ?? 'parent'
  const session = options.store === undefined
    ? dsh.session.Session.create(id)
    : options.store.create(id)

  const state = { turn: 0, step: 0, turnOpen: false, stepOpen: false, headerEmitted: false }

  const ensureTurn = () => {
    if (state.turnOpen) return
    state.turn += 1
    session.append('turn/start', { turn: state.turn })
    if (state.turn === 1 && system !== undefined) {
      appendSurface(session, 'system/message', {
        turn: state.turn,
        step: 1,
        message: dsh.llm.createSystemMessage(system),
      })
    }
    state.turnOpen = true
  }

  const ensureStep = () => {
    if (state.stepOpen) return
    ensureTurn()
    state.step += 1
    session.append('step/start', { turn: state.turn, step: state.step })
    if (!state.headerEmitted) {
      session.append('request/header', {
        header: {
          config: route,
          ...tools === undefined || tools.length === 0 ? {} : { tools },
        },
        reason: 'initial',
      })
      state.headerEmitted = true
    }
    state.stepOpen = true
  }

  const assistantMessage = (content) => dsh.llm.createMessage({
    role: 'assistant',
    content,
    source: { kind: 'model', ...route },
  })

  const builder = {
    /** The live (or detached) parent session. */
    session,
    get id() { return session.id },
    get seq() { return Number(session.seq) },
    get turn() { return state.turn },
    get step() { return state.step },

    /**
     * Open the turn when needed and append one user message.
     * @param text - user text
     */
    user(text) {
      ensureTurn()
      appendSurface(session, 'user/message', dsh.llm.createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'user' },
      }))
      return builder
    },

    /**
     * Open the step/header when needed and append the step's assistant text.
     * @param text - assistant text
     */
    assistantText(text) {
      ensureStep()
      appendSurface(session, 'assistant/message', {
        stream: [],
        turn: state.turn,
        step: state.step,
        message: assistantMessage([{ type: 'text', text }]),
      })
      return builder
    },

    /**
     * Open the step/header when needed and append one assistant message with
     * tool calls plus the loop's `tool/call` dispatch records (log-only).
     * @param calls - `{ id, name, arguments }[]` in model order
     * @param text - optional assistant text before the calls
     */
    assistantCalls(calls, text) {
      ensureStep()
      const content = [
        ...text === undefined ? [] : [{ type: 'text', text }],
        ...calls.map(call => ({ type: 'tool-call', id: call.id, name: call.name, arguments: call.arguments })),
      ]
      appendSurface(session, 'assistant/message', {
        stream: [],
        turn: state.turn,
        step: state.step,
        message: assistantMessage(content),
      })
      for (const call of calls) {
        session.append('tool/call', {
          turn: state.turn,
          step: state.step,
          callId: call.id,
          name: call.name,
          arguments: call.arguments,
        })
      }
      return builder
    },

    /**
     * Append one tool result for the open step.
     * @param result - `{ callId, text?, isError? }`
     */
    toolResult(result) {
      ensureStep()
      appendSurface(session, 'tool/result', {
        turn: state.turn,
        step: state.step,
        message: dsh.llm.createToolResultMessage({
          callId: result.callId,
          content: [{ type: 'text', text: result.text ?? 'tool result' }],
          isError: result.isError === true,
        }),
      })
      return builder
    },

    /** Close the open step, if any. */
    endStep() {
      if (state.stepOpen) {
        session.append('step/end', { turn: state.turn, step: state.step })
        state.stepOpen = false
      }
      return builder
    },

    /** Close the open step/turn, if any. */
    endTurn() {
      builder.endStep()
      if (state.turnOpen) {
        session.append('turn/end', { turn: state.turn, reason: { kind: 'completed' } })
        state.turnOpen = false
        state.step = 0
      }
      return builder
    },
  }
  return builder
}

/** Two closed turns ending on a committed assistant message (idle parent). */
function idleConversation(builder) {
  builder.user('primeira pergunta do pai')
    .assistantText('primeira resposta do pai')
    .endStep().endTurn()
    .user('segunda pergunta do pai')
    .assistantText('segunda resposta do pai')
    .endStep().endTurn()
}

/** Closed turn plus an OPEN step whose assistant tool call has no result yet. */
function pendingToolCall(builder) {
  builder.user('primeira pergunta do pai')
    .assistantText('primeira resposta do pai')
    .endStep().endTurn()
    .user('leia o arquivo a.ts')
    .assistantCalls([{ id: 'btw-spike-call-a', name: 'read', arguments: '{"path":"a.ts"}' }])
  // No endStep/endTurn: the step is open and the tool call is pending.
}

/** Closed turn plus an open parallel batch with one of three results committed. */
function partialParallelBatch(builder) {
  builder.user('primeira pergunta do pai')
    .assistantText('primeira resposta do pai')
    .endStep().endTurn()
    .user('leia os três arquivos em paralelo')
    .assistantCalls([
      { id: 'btw-spike-call-a', name: 'read', arguments: '{"path":"a.ts"}' },
      { id: 'btw-spike-call-b', name: 'read', arguments: '{"path":"b.ts"}' },
      { id: 'btw-spike-call-c', name: 'read', arguments: '{"path":"c.ts"}' },
    ])
    .toolResult({ callId: 'btw-spike-call-a', text: 'conteúdo de a.ts' })
  // No endStep: B and C remain unresolved (parallel batch partially delivered).
}

/**
 * Append one named scenario to a builder.
 * @param builder - {@link sessionBuilder} result
 * @param name - one of {@link SCENARIOS}
 * @returns the same builder
 */
export function applyScenario(builder, name) {
  switch (name) {
    case 'idleConversation': idleConversation(builder); break
    case 'pendingToolCall': pendingToolCall(builder); break
    case 'partialParallelBatch': partialParallelBatch(builder); break
    default: throw new Error(`session-builder: unknown scenario "${String(name)}" (expected ${SCENARIOS.join(', ')})`)
  }
  return builder
}
