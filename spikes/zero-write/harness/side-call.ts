/**
 * The lateral call under test: mirror `core/agent-loop/src/agent.ts:716-723`
 * (`prepareCall` + `prepared.stream`) and nothing else.
 *
 * F0-08 spike deliverable (`spikes/zero-write/harness/`), promoted by F1-06 to
 * `test/helpers/side-call.ts` with the same names and signatures.
 *
 * API:
 *   SIDE_MAX_TOKENS
 *   balancedPrefixLength(messages) => number
 *   requestHeaderAndMessages(session) => { header, messages, toolHistory }  (same tick)
 *   runSide(dsh, composition, session, {
 *     sessionId: 'parent' | 'omit',
 *     purpose: 'btw' | undefined,
 *     question: string,
 *     signal?: AbortSignal,
 *   }) => Promise<SideCallResult>
 *   runLoopLike(dsh, composition, session) => Promise<LoopRequestResult>
 * SideCallResult fields: ttfbMs, finishKind, record, request, requestDelta
 * LoopRequestResult fields: record, requestDelta
 *
 * Cache-safety by construction: no `system`, no `tool_choice`, `tools` are the
 * parent header's tools, `messages` = balanced prefix of the parent's derived
 * messages + exactly one user input. G7/R2: the function never appends to the
 * session and never creates/injects sessions.
 */

import { performance } from 'node:perf_hooks'

/** Small output ceiling for the lateral answer; measured as part of the config. */
export const SIDE_MAX_TOKENS = 64

/**
 * Longest prefix of `messages` that can be followed by one extra user input
 * without the real DeepSeek serializer rejecting it
 * (`llm-deepseek/src/serialize.ts:131-146`):
 *   - an open assistant whose tool calls have no results at all, or
 *   - a partially delivered parallel batch (results cover only some calls)
 * must be cut from the prefix. Committed batches (all results present, in
 * model order) and plain assistant text are balanced and stay.
 * @param messages - `session.deriveMessages()` result
 * @returns prefix length (0..messages.length)
 */
export function balancedPrefixLength(messages) {
  let end = messages.length
  while (true) {
    const last = messages[end - 1]
    if (last === undefined) return 0
    if (last.role === 'tool') {
      // Walk back over the contiguous tool-results tail to the assistant batch.
      let batchStart = end - 1
      while (batchStart > 0 && messages[batchStart - 1].role === 'tool') batchStart -= 1
      const assistant = messages[batchStart - 1]
      const calls = assistant !== undefined && assistant.role === 'assistant'
        ? assistant.content.filter(block => block.type === 'tool-call')
        : []
      if (calls.length === 0) {
        // Tool results without a preceding assistant batch cannot exist in a
        // valid log; fail closed by cutting the whole tail.
        return batchStart
      }
      const results = messages.slice(batchStart, end)
      const resultIds = results.map(message => String(message.toolCallId))
      const callIds = calls.map(call => String(call.id))
      const complete = resultIds.length === callIds.length
        && resultIds.every((id, index) => id === callIds[index])
      if (complete) return end
      // Partial batch: cut the assistant that owns the unresolved calls as well.
      return batchStart - 1
    }
    if (last.role === 'assistant') {
      const calls = last.content.filter(block => block.type === 'tool-call')
      if (calls.length === 0) return end
      // An assistant with tool calls and no following results is open.
      return end - 1
    }
    return end
  }
}

/**
 * Read the parent request header, derived messages and tool history in the SAME
 * synchronous tick (the loop's own read pattern), so a concurrent append cannot
 * split them.
 * @param session - live parent session
 * @returns the three reads
 */
export function requestHeaderAndMessages(session) {
  const header = session.requestHeader()
  if (header === undefined) throw new Error('side-call: parent session has no request/header yet')
  return { header, messages: session.deriveMessages(), toolHistory: session.toolHistory(), session }
}

/**
 * Build the lateral request options (no dispatch).
 * @param dsh - loaded DSH modules
 * @param prepared - resolved `prepareCall` handle
 * @param reads - header/messages/toolHistory of the parent
 * @param options - variant (`sessionId`, `purpose`), question, signal
 * @returns the `GenerateOptions` passed to `prepared.stream`
 */
export function buildSideRequest(dsh, prepared, reads, options) {
  const cut = balancedPrefixLength(reads.messages)
  const input = {
    role: 'user',
    content: [{ type: 'text', text: options.question }],
  }
  return {
    ...prepared.config,
    messages: [...reads.messages.slice(0, cut), input],
    ...reads.header.tools === undefined ? {} : { tools: reads.header.tools },
    toolHistory: reads.toolHistory,
    ...options.sessionId === 'parent' ? { sessionId: reads.session.id } : {},
    ...options.purpose === undefined ? {} : { purpose: options.purpose },
    ...options.signal === undefined ? {} : { signal: options.signal },
  }
}

/**
 * Run one lateral call and consume its stream to the terminal chunk.
 * @param dsh - loaded DSH modules
 * @param composition - composed Host
 * @param session - live parent session
 * @param options - `{ sessionId, purpose, question, signal? }`
 * @returns timing, terminal kind, captured wire record and the dispatched request
 */
export async function runSide(dsh, composition, session, options) {
  const reads = requestHeaderAndMessages(session)
  const prepared = await composition.ctx.llm.prepareCall(
    { ...reads.header.config, maxTokens: SIDE_MAX_TOKENS },
    options.signal,
  )
  const request = buildSideRequest(dsh, prepared, reads, options)
  const before = composition.server.requests.length
  const started = performance.now()
  let ttfbMs = -1
  let finishKind = 'none'
  for await (const chunk of prepared.stream(request)) {
    if (ttfbMs < 0) ttfbMs = performance.now() - started
    if (chunk.type === 'finish') finishKind = chunk.reason.kind
  }
  const record = composition.server.requests[before]
  return {
    ttfbMs,
    finishKind,
    record,
    request,
    requestDelta: composition.server.requests.length - before,
  }
}

/**
 * Issue the loop-shaped request the agent loop would send for this session:
 * `{ ...header.config, messages: deriveMessages(), toolHistory, tools, sessionId }`
 * — no declared purpose, so it is the K1 control for the upload exclusion.
 * @param dsh - loaded DSH modules
 * @param composition - composed Host
 * @param session - live parent session
 * @returns captured wire record and request-count delta
 */
export async function runLoopLike(dsh, composition, session) {
  const reads = requestHeaderAndMessages(session)
  const request = {
    ...reads.header.config,
    messages: reads.messages,
    ...reads.header.tools === undefined ? {} : { tools: reads.header.tools },
    toolHistory: reads.toolHistory,
    sessionId: session.id,
  }
  const before = composition.server.requests.length
  let finishKind = 'none'
  for await (const chunk of composition.ctx.llm.stream(request)) {
    if (chunk.type === 'finish') finishKind = chunk.reason.kind
  }
  return {
    finishKind,
    record: composition.server.requests[before],
    request,
    requestDelta: composition.server.requests.length - before,
  }
}
