/**
 * Session fixtures for the test kit: a fluent builder that writes a VALID
 * session log for the parent session (never used by product code — the `/btw`
 * path must not append anything, G7/R2).
 *
 * The event order and payloads mirror the DSH reference fixture
 * `compaction/compaction-basic/tests/compaction-basic.spec.ts:123-211`:
 *
 *   turn/start, system/message (node 0), user/message, step/start,
 *   request/header { reason: 'initial' }, assistant/message { stream: [] },
 *   [tool/call], [tool/result], step/end, turn/end   (surface events carry
 *   `{ surfaceOp: 'append' }`)
 *
 * API (fixed by ROADMAP F1-06):
 *   DEFAULT_ROUTE, DEFAULT_SYSTEM, DEFAULT_TOOLS
 *   sessionBuilder(dsh, o?)                  SessionBuilder
 *   idleConversation / streamingFirstStep / pendingToolCall /
 *   partialParallelBatch / allAnsweredOpenStep / orphanInClosedTurn
 *   sessionFromMessages(dsh, messages, o?)   Session
 *   seedMessages(dsh, session, messages, o?) void
 *
 * The only `session.append()` calls in the kit live here (fixture construction)
 * and in `seedMessages`; `snapshotEvents()` lives only in `diff-session.ts`.
 */

import type { ContentBlock, Message, TokenUsage, ToolSchema } from '@deepseek-ai/dsh-llm'
import type { Session, SessionHeaderMeta, SessionId, SessionStore } from '@deepseek-ai/dsh-session'
import type { Dsh } from './dsh-loader.ts'

/** Route logged by the parent's `request/header` and used by the scripted adapter. */
export const DEFAULT_ROUTE = Object.freeze({ provider: 'scripted', model: 'scripted-model' })

/** Node-0 system prompt of the generated fixtures. */
export const DEFAULT_SYSTEM = 'You are a test assistant.'

/** The parent's tool declarations (`lookup` answers, `slow` waits). */
export const DEFAULT_TOOLS: readonly ToolSchema[] = Object.freeze([
  {
    name: 'lookup',
    description: 'Look up one stored value by key.',
    parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
  },
  {
    name: 'slow',
    description: 'Wait for the requested number of milliseconds.',
    parameters: { type: 'object', properties: { ms: { type: 'number' } }, required: ['ms'] },
  },
])

/** Options for {@link sessionBuilder}. */
export interface BuilderOptions {
  /** Session id (default `parent`). */
  id?: string
  /** Route of the parent header (default {@link DEFAULT_ROUTE}). */
  route?: { provider: string; model: string; reasoningEffort?: string }
  /** Node-0 system text (default {@link DEFAULT_SYSTEM}); `undefined` value uses the default, `null` omits it. */
  system?: string | null
  /** Tool declarations (default {@link DEFAULT_TOOLS}). */
  tools?: readonly ToolSchema[]
  /** Durable origin stamped into the session header. */
  origin?: 'subagent' | 'side'
  /** Live store (`ctx.sessions`); without it the session is detached (`Session.create`). */
  store?: SessionStore
}

/** Fluent parent-session fixture. */
export interface SessionBuilder {
  /** The live (store-owned) or detached session. */
  readonly session: Session
  /** Session id as a plain string. */
  readonly id: string
  /** Current event count (last seq). */
  readonly seq: number
  /** Current turn number (0 before the first turn). */
  readonly turn: number
  /** Current step number within the open turn (0 when no step is open). */
  readonly step: number
  /** Open the turn when needed and append one user message. */
  user(text: string): SessionBuilder
  /** Open the step (and header) when needed and append one assistant message with text. */
  assistantText(text: string, options?: { usage?: TokenUsage; reasoning?: string }): SessionBuilder
  /** Open the step when needed and append one assistant message with tool calls plus their `tool/call` records. */
  assistantCalls(calls: readonly { id: string; name: string; arguments?: string }[], options?: { text?: string }): SessionBuilder
  /** Append one tool result for the open step. */
  toolResult(id: string, text: string, options?: { isError?: boolean }): SessionBuilder
  /** Close the open step, if any. */
  endStep(): SessionBuilder
  /** Close the open step and turn, if any. */
  endTurn(): SessionBuilder
  /** Append a `developer/message` tool-addition for a tool the header already declares. */
  developerAddsTool(name: string): SessionBuilder
}

/** Structural `append` view: the kit writes real events but keeps branded ids out of the signature. */
interface AppendableSession {
  append(type: string, data: unknown, options?: unknown): { readonly seq: unknown }
}

/**
 * Append one raw session event and return its sequence number.
 * @param session - target session.
 * @param type - event type (validated by the real `Session.append`).
 * @param data - event payload.
 * @param options - surface placement (`{ surfaceOp: 'append' }`).
 * @returns the appended event's `seq` as a number.
 */
function appendEvent(session: Session, type: string, data: unknown, options?: unknown): number {
  const sink = session as unknown as AppendableSession
  const event = sink.append(type, data, options)
  return Number(event.seq)
}

/** Durable header meta for an origin-stamped session. */
function metaOf(options: BuilderOptions): SessionHeaderMeta | undefined {
  if (options.origin === undefined) return undefined
  return options.origin === 'subagent'
    ? { origin: 'subagent', delegationDepth: 1 }
    : { origin: 'side' }
}

/** Create the session a builder or `seedMessages` target owns. */
function createSession(dsh: Dsh, options: BuilderOptions): Session {
  const id = options.id ?? 'parent'
  const meta = metaOf(options)
  const sessionId = id as unknown as SessionId
  if (options.store !== undefined) {
    return options.store.create(sessionId, meta === undefined ? undefined : { meta })
  }
  return dsh.session.Session.create(sessionId, undefined, dsh.session.buildSessionHeader(sessionId, meta))
}

/** System text of one system-role message (the fixture keeps a single text block). */
function systemText(message: Message): string {
  return message.content.filter(block => block.type === 'text').map(block => block.text).join('\n\n')
}

/**
 * Build a parent session fixture.
 * @param dsh - loaded DSH modules.
 * @param options - id, route, system text, tools, origin and the optional live store.
 * @returns the fluent builder.
 */
export function sessionBuilder(dsh: Dsh, options: BuilderOptions = {}): SessionBuilder {
  const route = options.route ?? DEFAULT_ROUTE
  const tools = options.tools ?? DEFAULT_TOOLS
  const system = options.system === null ? undefined : options.system ?? DEFAULT_SYSTEM
  const session = createSession(dsh, options)
  const state = { turn: 0, step: 0, turnOpen: false, stepOpen: false, headerSeq: undefined as number | undefined }

  const ensureTurn = (): void => {
    if (state.turnOpen) return
    state.turn += 1
    appendEvent(session, 'turn/start', { turn: state.turn })
    if (state.turn === 1 && system !== undefined) {
      appendEvent(session, 'system/message', {
        turn: state.turn,
        step: 1,
        message: dsh.llm.createSystemMessage(system),
      }, { surfaceOp: 'append' })
    }
    state.turnOpen = true
  }

  const ensureHeader = (): void => {
    if (state.headerSeq !== undefined) return
    state.headerSeq = appendEvent(session, 'request/header', {
      header: {
        config: route as never,
        ...tools.length === 0 ? {} : { tools: [...tools] },
      },
      reason: 'initial',
    })
  }

  const ensureStep = (): void => {
    if (state.stepOpen) return
    ensureTurn()
    state.step += 1
    appendEvent(session, 'step/start', { turn: state.turn, step: state.step })
    ensureHeader()
    state.stepOpen = true
  }

  const assistant = (content: readonly ContentBlock[], usage?: TokenUsage): void => {
    const message = dsh.llm.createMessage({
      role: 'assistant',
      content,
      source: { kind: 'model', provider: route.provider, model: route.model },
    } as never)
    appendEvent(session, 'assistant/message', {
      stream: [],
      turn: state.turn,
      step: state.step,
      message,
      ...usage === undefined ? {} : { usage },
    }, { surfaceOp: 'append' })
  }

  const builder: SessionBuilder = {
    session,
    get id() { return String(session.id) },
    get seq() { return Number((session as unknown as { seq: unknown }).seq) },
    get turn() { return state.turn },
    get step() { return state.step },

    user(text: string): SessionBuilder {
      ensureTurn()
      appendEvent(session, 'user/message', dsh.llm.createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'user' },
      }), { surfaceOp: 'append' })
      return builder
    },

    assistantText(text: string, assistantOptions: { usage?: TokenUsage; reasoning?: string } = {}): SessionBuilder {
      ensureStep()
      const content: ContentBlock[] = []
      if (assistantOptions.reasoning !== undefined) content.push({ type: 'reasoning', text: assistantOptions.reasoning })
      content.push({ type: 'text', text })
      assistant(content, assistantOptions.usage)
      return builder
    },

    assistantCalls(calls: readonly { id: string; name: string; arguments?: string }[], callOptions: { text?: string } = {}): SessionBuilder {
      ensureStep()
      const content: ContentBlock[] = []
      if (callOptions.text !== undefined) content.push({ type: 'text', text: callOptions.text })
      for (const call of calls) {
        content.push({ type: 'tool-call', id: call.id as never, name: call.name, arguments: call.arguments ?? '{}' })
      }
      assistant(content)
      for (const call of calls) {
        appendEvent(session, 'tool/call', {
          turn: state.turn,
          step: state.step,
          callId: call.id,
          name: call.name,
          arguments: call.arguments ?? '{}',
        })
      }
      return builder
    },

    toolResult(id: string, text: string, resultOptions: { isError?: boolean } = {}): SessionBuilder {
      ensureStep()
      const message = dsh.llm.createToolResultMessage({
        callId: id as never,
        content: [{ type: 'text', text }],
        isError: resultOptions.isError === true,
      })
      appendEvent(session, 'tool/result', { turn: state.turn, step: state.step, message }, { surfaceOp: 'append' })
      return builder
    },

    endStep(): SessionBuilder {
      if (state.stepOpen) {
        appendEvent(session, 'step/end', { turn: state.turn, step: state.step })
        state.stepOpen = false
      }
      return builder
    },

    endTurn(): SessionBuilder {
      builder.endStep()
      if (state.turnOpen) {
        appendEvent(session, 'turn/end', { turn: state.turn, reason: { kind: 'completed' } })
        state.turnOpen = false
        state.step = 0
      }
      return builder
    },

    developerAddsTool(name: string): SessionBuilder {
      ensureStep()
      ensureHeader()
      appendEvent(session, 'developer/message', {
        turn: state.turn,
        step: state.step,
        message: dsh.llm.createDeveloperMessage({
          content: [{ type: 'tool-addition', toolName: name }],
          source: { kind: 'tool-registry' },
        }),
        headerSeq: state.headerSeq,
      }, { surfaceOp: 'append' })
      return builder
    },
  }
  return builder
}

/** Two closed turns ending on a committed assistant message (idle parent). */
export function idleConversation(dsh: Dsh, options: BuilderOptions = {}): Session {
  const builder = sessionBuilder(dsh, { id: 'idle-conversation', ...options })
  builder.user('primeira pergunta do pai')
    .assistantText('primeira resposta do pai')
    .endStep().endTurn()
    .user('segunda pergunta do pai')
    .assistantText('segunda resposta do pai')
    .endStep().endTurn()
  return builder.session
}

/** Open turn before the first assistant message: the tail is the user message. */
export function streamingFirstStep(dsh: Dsh, options: BuilderOptions = {}): Session {
  const builder = sessionBuilder(dsh, { id: 'streaming-first-step', ...options })
  builder.user('pergunta em voo do pai')
  return builder.session
}

/** Closed turn plus an open step whose assistant tool call has no result yet. */
export function pendingToolCall(dsh: Dsh, options: BuilderOptions = {}): Session {
  const builder = sessionBuilder(dsh, { id: 'pending-tool-call', ...options })
  builder.user('primeira pergunta do pai')
    .assistantText('primeira resposta do pai')
    .endStep().endTurn()
    .user('leia o arquivo a.ts')
    .assistantCalls([{ id: 'call-a', name: 'lookup', arguments: '{"key":"a"}' }])
  return builder.session
}

/** Closed turn plus an open parallel batch with one of three results committed. */
export function partialParallelBatch(dsh: Dsh, options: BuilderOptions = {}): Session {
  const builder = sessionBuilder(dsh, { id: 'partial-parallel-batch', ...options })
  builder.user('primeira pergunta do pai')
    .assistantText('primeira resposta do pai')
    .endStep().endTurn()
    .user('leia os três arquivos em paralelo')
    .assistantCalls([
      { id: 'call-a', name: 'lookup', arguments: '{"key":"a"}' },
      { id: 'call-b', name: 'lookup', arguments: '{"key":"b"}' },
      { id: 'call-c', name: 'lookup', arguments: '{"key":"c"}' },
    ])
    .toolResult('call-a', 'conteúdo de a.ts')
  return builder.session
}

/** Open step whose complete parallel batch was answered (step still open). */
export function allAnsweredOpenStep(dsh: Dsh, options: BuilderOptions = {}): Session {
  const builder = sessionBuilder(dsh, { id: 'all-answered-open-step', ...options })
  builder.user('primeira pergunta do pai')
    .assistantText('primeira resposta do pai')
    .endStep().endTurn()
    .user('leia dois arquivos em paralelo')
    .assistantCalls([
      { id: 'call-a', name: 'lookup', arguments: '{"key":"a"}' },
      { id: 'call-b', name: 'lookup', arguments: '{"key":"b"}' },
    ])
    .toolResult('call-a', 'conteúdo de a.ts')
    .toolResult('call-b', 'conteúdo de b.ts')
  return builder.session
}

/** Tool call left in a CLOSED turn (case #13790): the turn ends without its result. */
export function orphanInClosedTurn(dsh: Dsh, options: BuilderOptions = {}): Session {
  const builder = sessionBuilder(dsh, { id: 'orphan-in-closed-turn', ...options })
  builder.user('chame a ferramenta e esqueça o resultado')
    .assistantCalls([{ id: 'call-orphan', name: 'lookup', arguments: '{"key":"orphan"}' }])
    .endStep().endTurn()
  return builder.session
}

/** Options for {@link seedMessages} / {@link sessionFromMessages}. */
export interface SeedOptions extends BuilderOptions {
  /** Leave the last turn/step open instead of closing it (default `false`). */
  openTail?: boolean
  /** Emit a `request/header` before the first step (default `false`: the real loop writes its own). */
  withRequestHeader?: boolean
}

/**
 * Recreate one message through the checkout factories (fresh identity, same
 * content/source), so seeded events carry canonical messages.
 */
function recreateMessage(dsh: Dsh, message: Message): Message {
  const { id: _id, ...body } = message
  return dsh.llm.createMessage(body as never) as unknown as Message
}

/**
 * Append the events equivalent to `messages` to an EXISTING (empty) session,
 * without going through the model.
 *
 * Turn boundaries are inferred from the message roles: a second `user` message
 * starts a new turn; each `assistant` is one step; tool results close their
 * batch's step. `openTail` keeps the last turn/step open (in-flight fixtures).
 * @param dsh - loaded DSH modules.
 * @param session - fresh session (no events yet); store-owned or an Agent's.
 * @param messages - model-visible messages in conversation order.
 * @param options - `openTail` / `withRequestHeader`.
 * @throws when the session already has events (seeding expects a fresh log).
 */
export function seedMessages(dsh: Dsh, session: Session, messages: readonly Message[], options: SeedOptions = {}): void {
  const openTail = options.openTail === true
  const withRequestHeader = options.withRequestHeader === true
  if (Number((session as unknown as { seq: unknown }).seq) !== 0) {
    throw new Error('session-builder: seedMessages() needs a fresh session (0 events); build a new store-owned session first')
  }
  const route = DEFAULT_ROUTE
  const tools = DEFAULT_TOOLS
  const state = { turn: 0, step: 0, turnOpen: false, stepOpen: false, sawUser: false }
  let headerSeq: number | undefined
  let pendingCalls = new Set<string>()

  const emitHeader = (): void => {
    if (headerSeq !== undefined) return
    headerSeq = appendEvent(session, 'request/header', {
      header: { config: route as never, tools: [...tools] },
      reason: 'initial',
    })
  }
  const openTurn = (): void => {
    if (state.turnOpen) return
    state.turn += 1
    appendEvent(session, 'turn/start', { turn: state.turn })
    state.turnOpen = true
    state.step = 0
  }
  const openStep = (): void => {
    if (state.stepOpen) return
    openTurn()
    state.step += 1
    appendEvent(session, 'step/start', { turn: state.turn, step: state.step })
    if (withRequestHeader) emitHeader()
    state.stepOpen = true
  }
  const closeStep = (): void => {
    if (!state.stepOpen) return
    appendEvent(session, 'step/end', { turn: state.turn, step: state.step })
    state.stepOpen = false
    pendingCalls = new Set()
  }
  const closeTurn = (): void => {
    closeStep()
    if (!state.turnOpen) return
    appendEvent(session, 'turn/end', { turn: state.turn, reason: { kind: 'completed' } })
    state.turnOpen = false
    state.step = 0
  }

  for (const message of messages) {
    const recreated = recreateMessage(dsh, message)
    if (message.role === 'system') {
      openTurn()
      appendEvent(session, 'system/message', {
        turn: state.turn,
        step: Math.max(state.step, 1),
        message: recreated,
      }, { surfaceOp: 'append' })
      continue
    }
    if (message.role === 'user') {
      if (state.turnOpen && state.sawUser) closeTurn()
      openTurn()
      appendEvent(session, 'user/message', recreated, { surfaceOp: 'append' })
      state.sawUser = true
      continue
    }
    if (message.role === 'developer') {
      openStep()
      const needsHeader = message.content.some(block => block.type === 'tool-addition')
      if (needsHeader) emitHeader()
      appendEvent(session, 'developer/message', {
        turn: state.turn,
        step: state.step,
        message: recreated,
        ...headerSeq === undefined ? {} : { headerSeq },
      }, { surfaceOp: 'append' })
      continue
    }
    if (message.role === 'assistant') {
      if (state.stepOpen) closeStep()
      openStep()
      appendEvent(session, 'assistant/message', {
        stream: [],
        turn: state.turn,
        step: state.step,
        message: recreated,
      }, { surfaceOp: 'append' })
      const calls = message.content.filter(block => block.type === 'tool-call')
      for (const call of calls) {
        appendEvent(session, 'tool/call', {
          turn: state.turn,
          step: state.step,
          callId: call.id,
          name: call.name,
          arguments: call.arguments,
        })
      }
      pendingCalls = new Set(calls.map(call => String(call.id)))
      if (calls.length === 0) closeStep()
      continue
    }
    if (message.role === 'tool') {
      if (!state.stepOpen) openStep()
      appendEvent(session, 'tool/result', { turn: state.turn, step: state.step, message: recreated }, { surfaceOp: 'append' })
      pendingCalls.delete(String(message.toolCallId))
      if (pendingCalls.size === 0) closeStep()
      continue
    }
    throw new Error(`session-builder: seedMessages() cannot represent message role "${String((message as { role?: unknown }).role)}"`)
  }

  if (!openTail) closeTurn()
}

/**
 * Build a session from any `Message[]` (e.g. the F1-02 `genHistory` generator):
 * `Session.create` (or a store-owned session) plus {@link seedMessages}.
 * @param dsh - loaded DSH modules.
 * @param messages - model-visible messages in conversation order.
 * @param options - builder options plus `openTail`.
 * @returns the seeded session.
 */
export function sessionFromMessages(dsh: Dsh, messages: readonly Message[], options: SeedOptions = {}): Session {
  const session = createSession(dsh, options)
  seedMessages(dsh, session, messages, options)
  return session
}
