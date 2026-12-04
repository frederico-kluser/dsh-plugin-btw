/**
 * Wire facts and prefix comparison for the captured Messages requests.
 *
 * F0-08 spike deliverable (`spikes/zero-write/harness/`), promoted by F1-06 to
 * `test/helpers/wire-diff.ts` with the same names and signatures.
 *
 * API:
 *   wireFacts(record) => WireFacts
 *   comparePrefix(parentRecord, lateralRecord) => PrefixComparison
 * WireFacts: { hasDshSessionLog, logEvents, logHasAccepted, logAfterSeq,
 *              logThroughSeq, headers, bodyBytes, hasSystem, toolsCount,
 *              messageCount, behavior }
 * The mock server stores the parsed JSON body and the incoming headers, so
 * every fact comes from the real adapter's wire request captured on 127.0.0.1.
 */

/** Only the attribution headers the adapter reserves are reported (ADR-04/RC-07). */
const HARNESS_HEADER_PREFIX = 'x-deepseek-harness-'

/**
 * Facts of one captured mock-server request.
 * @param record - one `MockLlmRequestRecord` from `server.requests`
 * @returns the wire facts used by the matrix
 */
export function wireFacts(record) {
  if (record === undefined) throw new Error('wire-diff: no captured request record')
  const body = record.body
  if (typeof body !== 'object' || body === null) throw new Error('wire-diff: captured request body is not a JSON object')
  const log = body.dsh_session_log
  const events = log !== undefined && Array.isArray(log.events) ? log.events : []
  const headers = {}
  for (const [name, value] of Object.entries(record.headers)) {
    if (!name.toLowerCase().startsWith(HARNESS_HEADER_PREFIX)) continue
    headers[name] = Array.isArray(value) ? value.join(',') : String(value ?? '')
  }
  return {
    behavior: record.behavior,
    hasDshSessionLog: log !== undefined,
    logEvents: events.length,
    logHasAccepted: events.some(event => event.type === 'session-log-deepseek/delivery-accepted'),
    logAfterSeq: log?.afterSeq,
    logThroughSeq: log?.throughSeq,
    headers,
    bodyBytes: Buffer.byteLength(JSON.stringify(body), 'utf8'),
    hasSystem: body.system !== undefined,
    toolsCount: Array.isArray(body.tools) ? body.tools.length : 0,
    messageCount: Array.isArray(body.messages) ? body.messages.length : 0,
  }
}

/** JSON identity that keeps array order and object key order irrelevant. */
function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Compare the cacheable prefix of a parent (loop-shaped) request with a lateral
 * request: `system` and `tools` byte-equal by JSON, and every message the two
 * requests share byte-equal (the lateral call may add one trailing user input).
 * @param parentRecord - captured loop-shaped request
 * @param lateralRecord - captured lateral request
 * @returns the comparison with a human-readable reason when it fails
 */
export function comparePrefix(parentRecord, lateralRecord) {
  const parent = parentRecord.body
  const lateral = lateralRecord.body
  const systemEqual = sameJson(parent.system, lateral.system)
  const toolsEqual = sameJson(parent.tools, lateral.tools)
  const commonLength = Math.min(parent.messages?.length ?? 0, lateral.messages?.length ?? 0)
  let firstMessageMismatch
  for (let index = 0; index < commonLength; index += 1) {
    if (!sameJson(parent.messages[index], lateral.messages[index])) {
      firstMessageMismatch = index
      break
    }
  }
  return {
    identical: systemEqual && toolsEqual && firstMessageMismatch === undefined,
    systemEqual,
    toolsEqual,
    commonLength,
    parentMessages: parent.messages?.length ?? 0,
    lateralMessages: lateral.messages?.length ?? 0,
    firstMessageMismatch,
    reasons: [
      ...systemEqual ? [] : ['system diferente'],
      ...toolsEqual ? [] : ['tools diferentes'],
      ...firstMessageMismatch === undefined ? [] : [`mensagem ${firstMessageMismatch} do prefixo diferente`],
    ],
  }
}
