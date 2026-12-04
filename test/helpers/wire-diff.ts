/**
 * Wire-level prefix oracles (R3, ADR-06): compare the request body the real
 * DeepSeek adapter put on the wire (captured by `llm-mock-server`) or the
 * pre-serializer `GenerateOptions` pair.
 *
 * API (fixed by ROADMAP F1-06):
 *   PrefixReport / WireBody
 *   wireBody(server, i)                                  WireBody
 *   comparePrefix(parent, lateral, o?)                   PrefixReport
 *   assertPrefixParity(parent, lateral, o?)              PrefixReport (throws)
 *   compareOptionsPrefix(parentOptions, lateralOptions)  pre-serializer report
 *
 * `comparePrefix` modes:
 * - `append` (default, ADR-06 D0): every parent message but the last must be
 *   byte-identical; the last may be FUSED (the serializer merges a
 *   `RequestUserInput` into the preceding `user` message, `serialize.ts:125-128`).
 *   When the parent ends with a deferred `system` update (a `developer` message
 *   serialized after the preceding user turn), the fusion falls on the user
 *   BEFORE it: that case is accepted too (`fusedLast`, with the reason named).
 * - `through-last-assistant` (ADR-06 D1): compare only up to the parent's last
 *   `assistant` message.
 *
 * Never sort object keys: key order is part of the bytes.
 */

import type { GenerateOptions } from '@deepseek-ai/dsh-llm'

/** One wire message (structural: the kit does not own the adapter's DTO). */
export interface WireMessage {
  readonly role?: string
  readonly content?: readonly unknown[]
  readonly [key: string]: unknown
}

/** Parsed JSON body of one Messages request. */
export interface WireBody {
  readonly messages?: readonly WireMessage[]
  readonly system?: unknown
  readonly tools?: unknown
  readonly model?: unknown
  readonly thinking?: unknown
  readonly output_config?: unknown
  readonly temperature?: unknown
  readonly stop_sequences?: unknown
  readonly max_tokens?: unknown
  readonly [key: string]: unknown
}

/** Result of {@link comparePrefix}. */
export interface PrefixReport {
  /** `true` when the lateral request preserves the parent prefix byte-for-byte. */
  readonly ok: boolean
  /** Human-readable failure/fusion reasons (empty when `ok` and not fused). */
  readonly reasons: string[]
  /** `system` field identical. */
  readonly systemEqual: boolean
  /** `tools` field identical. */
  readonly toolsEqual: boolean
  /** `model`/`thinking`/`output_config`/`temperature`/`stop_sequences` identical. */
  readonly modelFieldsEqual: boolean
  /** Number of parent messages matched byte-for-byte. */
  readonly sharedMessages: number
  /** The last parent message was extended/fused by the serializer (accepted). */
  readonly fusedLast: boolean
  /** Extra body keys present only in the lateral request (e.g. `dsh_session_log`). */
  readonly extraKeysInLateral: string[]
}

/** Body fields the parent and lateral request must share exactly. */
const MODEL_FIELDS = ['model', 'thinking', 'output_config', 'temperature', 'stop_sequences'] as const

/** Baseline Messages body keys: anything else in the lateral body is "extra". */
const BASELINE_KEYS = new Set([
  'model', 'stream', 'max_tokens', 'messages', 'system', 'thinking', 'output_config',
  'temperature', 'stop_sequences', 'tools',
])

/** JSON identity (array order and object key order matter). */
function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** `true` when `lateral` is `parent` with extra content blocks appended. */
function fusesInto(lateral: WireMessage | undefined, parent: WireMessage | undefined): boolean {
  if (lateral === undefined || parent === undefined) return false
  if (lateral.role !== parent.role) return false
  const lateralContent = Array.isArray(lateral.content) ? lateral.content : []
  const parentContent = Array.isArray(parent.content) ? parent.content : []
  if (parentContent.length === 0 || lateralContent.length <= parentContent.length) return false
  for (let index = 0; index < parentContent.length; index += 1) {
    if (!sameJson(lateralContent[index], parentContent[index])) return false
  }
  return true
}

/**
 * Read one captured request body from a mock server record list.
 * @param server - object with the captured `requests` (a `MockLlmServer` satisfies it).
 * @param index - zero-based request index.
 * @returns the parsed JSON body.
 */
export function wireBody(server: { readonly requests: readonly { readonly body: unknown }[] }, index: number): WireBody {
  const record = server.requests[index]
  if (record === undefined) throw new Error(`wire-diff: no captured request at index ${index} (captured: ${server.requests.length})`)
  const body = record.body
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new Error(`wire-diff: captured request ${index} body is not a JSON object`)
  }
  return body as WireBody
}

/**
 * Compare the cacheable prefix of a parent request with a lateral request.
 * @param parent - parent (loop-shaped) wire body.
 * @param lateral - lateral (`purpose: 'btw'`) wire body.
 * @param options - comparison mode.
 * @returns the report; `ok` requires system/tools/model fields equality and
 *   byte-identical messages up to the allowed fusion.
 */
export function comparePrefix(
  parent: WireBody,
  lateral: WireBody,
  options: { mode?: 'append' | 'through-last-assistant' } = {},
): PrefixReport {
  const mode = options.mode ?? 'append'
  const reasons: string[] = []
  const systemEqual = sameJson(parent.system, lateral.system)
  if (!systemEqual) reasons.push('system diferente')
  const toolsEqual = sameJson(parent.tools, lateral.tools)
  if (!toolsEqual) reasons.push('tools diferentes')
  const differingFields = MODEL_FIELDS.filter(field => !sameJson(parent[field], lateral[field]))
  const modelFieldsEqual = differingFields.length === 0
  if (!modelFieldsEqual) reasons.push(`campos do modelo diferentes (${differingFields.join(', ')})`)

  const parentMessages = Array.isArray(parent.messages) ? parent.messages : []
  const lateralMessages = Array.isArray(lateral.messages) ? lateral.messages : []
  let target = parentMessages
  if (mode === 'through-last-assistant') {
    let lastAssistant = -1
    for (let index = parentMessages.length - 1; index >= 0; index -= 1) {
      if (parentMessages[index]?.role === 'assistant') {
        lastAssistant = index
        break
      }
    }
    target = lastAssistant < 0 ? [] : parentMessages.slice(0, lastAssistant + 1)
  }

  const n = target.length
  let sharedMessages = 0
  let fusedLast = false
  let messagesOk = true

  if (lateralMessages.length < n) {
    messagesOk = false
    reasons.push(`lateral tem ${lateralMessages.length} mensagens, pai tem ${n}`)
  } else if (n > 0) {
    const lastParent = target[n - 1]
    const lastLateral = lateralMessages[n - 1]
    // A trailing `system` update is deferred to the end: the new user input fuses
    // into the user message BEFORE it, and the system message stays identical.
    const finalSystemUpdate = lastParent?.role === 'system' && n >= 2 && sameJson(lastLateral, lastParent)
    if (finalSystemUpdate) {
      let mismatch = -1
      for (let index = 0; index < n - 2; index += 1) {
        if (!sameJson(target[index], lateralMessages[index])) {
          mismatch = index
          break
        }
      }
      if (mismatch >= 0) {
        messagesOk = false
        sharedMessages = mismatch
        reasons.push(`mensagem ${mismatch} do prefixo diferente`)
      } else {
        const fusedIndex = n - 2
        if (sameJson(target[fusedIndex], lateralMessages[fusedIndex])) {
          sharedMessages = n
        } else if (fusesInto(lateralMessages[fusedIndex], target[fusedIndex])) {
          fusedLast = true
          sharedMessages = n - 1
          reasons.push(`mensagem ${fusedIndex} fundida antes do system final (fusedLast)`)
        } else {
          messagesOk = false
          sharedMessages = fusedIndex
          reasons.push(`mensagem ${fusedIndex} do prefixo diferente`)
        }
      }
    } else {
      let mismatch = -1
      for (let index = 0; index < n - 1; index += 1) {
        if (!sameJson(target[index], lateralMessages[index])) {
          mismatch = index
          break
        }
      }
      if (mismatch >= 0) {
        messagesOk = false
        sharedMessages = mismatch
        reasons.push(`mensagem ${mismatch} do prefixo diferente`)
      } else if (sameJson(lastParent, lastLateral)) {
        sharedMessages = n
      } else if (fusesInto(lastLateral, lastParent)) {
        fusedLast = true
        sharedMessages = n - 1
        reasons.push(`mensagem ${n - 1} fundida (fusedLast)`)
      } else {
        messagesOk = false
        sharedMessages = n - 1
        reasons.push(`mensagem ${n - 1} do prefixo diferente`)
      }
    }
  }

  const extraKeysInLateral = Object.keys(lateral).filter(key => !BASELINE_KEYS.has(key))
  return {
    ok: systemEqual && toolsEqual && modelFieldsEqual && messagesOk,
    reasons,
    systemEqual,
    toolsEqual,
    modelFieldsEqual,
    sharedMessages,
    fusedLast,
    extraKeysInLateral,
  }
}

/**
 * Throw unless the lateral request preserves the parent prefix.
 * @param parent - parent wire body.
 * @param lateral - lateral wire body.
 * @param options - comparison mode.
 * @returns the passing report.
 */
export function assertPrefixParity(
  parent: WireBody,
  lateral: WireBody,
  options: { mode?: 'append' | 'through-last-assistant' } = {},
): PrefixReport {
  const report = comparePrefix(parent, lateral, options)
  if (!report.ok) throw new Error(`wire-diff: prefixo não é cache-safe — ${report.reasons.join('; ')}`)
  return report
}

/** Pre-serializer comparison of two `GenerateOptions` (no wire involved). */
export function compareOptionsPrefix(parent: GenerateOptions, lateral: GenerateOptions): {
  readonly toolsEqual: boolean
  readonly toolHistoryEqual: boolean
  readonly systemAbsent: boolean
  readonly sharedMessages: number
  readonly parentMessages: number
} {
  const parentMessages = parent.messages
  const lateralMessages = lateral.messages
  const limit = Math.min(parentMessages.length, lateralMessages.length)
  let sharedMessages = 0
  while (sharedMessages < limit && sameJson(parentMessages[sharedMessages], lateralMessages[sharedMessages])) {
    sharedMessages += 1
  }
  return {
    toolsEqual: sameJson(parent.tools, lateral.tools),
    toolHistoryEqual: sameJson(parent.toolHistory, lateral.toolHistory),
    systemAbsent: lateral.system === undefined,
    sharedMessages,
    parentMessages: parentMessages.length,
  }
}
