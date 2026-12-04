/**
 * Observação redigida do tráfego HTTP do adaptador DeepSeek (PASSO 1).
 *
 * `globalThis.fetch` é envolvido ANTES de o adaptador ser montado. Para cada
 * `POST …/messages` guardamos APENAS factos não sensíveis: tamanhos, SHA-256 de
 * `system`/`tools`/cada mensagem, `max_tokens`, `thinking`/effort, presença de
 * `tool_choice`, nomes de headers `x-deepseek-harness-*`/`anthropic-*` (valores
 * de user/session-id só em hash) e o `status` da resposta. O corpo NUNCA é
 * gravado, o `x-api-key`/`authorization` NUNCA é lido e nenhum prompt sai em
 * claro (PASSO 1/7 do ROADMAP).
 *
 * Os pedidos laterais são identificados pelo marcador `«btw-…»` que o sufixo
 * carrega; os restantes são pedidos do loop do pai.
 */

import { createHash } from 'node:crypto'

/** Marcador do sufixo lateral (o mesmo que `side.ts` injeta). */
export const SIDE_MARKER = '<side-question>'

/** Referência única por pedido lateral; também serve de tag no observador. */
export const SIDE_REF_PATTERN = /«btw-[A-Za-z0-9_.:-]+»/

/** SHA-256 truncado a 12 hex (hashes estáveis e legíveis nos fixtures). */
export function sha12(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return createHash('sha256').update(text ?? '').digest('hex').slice(0, 12)
}

/** Um header exposto pelo observador (só nomes permitidos). */
export interface ObservedHeaders {
  readonly anthropicVersion?: string
  readonly anthropicBeta?: string
  readonly hasHarnessUserId: boolean
  readonly harnessUserIdSha?: string
  readonly hasHarnessSessionId: boolean
  readonly harnessSessionIdSha?: string
  readonly hasHarnessCompact: boolean
}

/** Factos de UMA mensagem do fio (sem conteúdo). */
export interface ObservedMessage {
  readonly role: string
  readonly sha: string
  readonly bytes: number
}

/** Factos de UM pedido ao provedor (sem conteúdo nem segredo). */
export interface WireRecord {
  readonly seq: number
  readonly t: string
  readonly kind: 'parent' | 'side'
  readonly path: string
  readonly status?: number
  readonly durationMs?: number
  readonly model?: string
  readonly maxTokens?: number
  readonly thinkingType?: string
  readonly effort?: string
  readonly hasSystem: boolean
  readonly systemSha?: string
  readonly systemBytes?: number
  readonly toolsSha?: string
  readonly toolsCount?: number
  readonly toolNames?: string[]
  readonly messageCount: number
  readonly messages: ObservedMessage[]
  readonly messageShas: string[]
  readonly hasToolChoice: boolean
  readonly sideRefs: string[]
  readonly hasDshSessionLog: boolean
  readonly dshSessionLogEvents?: number
  readonly headers: ObservedHeaders
  readonly requestBytes: number
}

interface ObserverState {
  readonly records: WireRecord[]
  restore(): void
}

let state: ObserverState | undefined

/** Normaliza `fetch` headers para lookup case-insensitive. */
function headerMap(headers: unknown): Map<string, string> {
  const map = new Map<string, string>()
  if (headers === undefined || headers === null) return map
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    for (const [name, value] of headers.entries()) map.set(name.toLowerCase(), value)
    return map
  }
  if (Array.isArray(headers)) {
    for (const pair of headers) {
      if (Array.isArray(pair) && pair.length >= 2) map.set(String(pair[0]).toLowerCase(), String(pair[1]))
    }
    return map
  }
  if (typeof headers === 'object') {
    for (const [name, value] of Object.entries(headers)) {
      if (value !== undefined) map.set(name.toLowerCase(), String(value))
    }
  }
  return map
}

/** Extrai os headers permitidos (nunca `x-api-key`/`authorization`). */
function permittedHeaders(map: Map<string, string>): ObservedHeaders {
  const userId = map.get('x-deepseek-harness-user-id')
  const sessionId = map.get('x-deepseek-harness-session-id')
  return {
    ...map.get('anthropic-version') === undefined ? {} : { anthropicVersion: map.get('anthropic-version') },
    ...map.get('anthropic-beta') === undefined ? {} : { anthropicBeta: map.get('anthropic-beta') },
    hasHarnessUserId: userId !== undefined,
    ...userId === undefined ? {} : { harnessUserIdSha: sha12(userId) },
    hasHarnessSessionId: sessionId !== undefined,
    ...sessionId === undefined ? {} : { harnessSessionIdSha: sha12(sessionId) },
    hasHarnessCompact: map.has('x-deepseek-harness-compact'),
  }
}

/** Converte o corpo textual num `WireRecord` sem conteúdo nem segredo. */
function factsOf(seq: number, path: string, headers: Map<string, string>, bodyText: string): WireRecord {
  const base = {
    seq,
    t: new Date().toISOString(),
    path,
    messageCount: 0,
    messages: [] as ObservedMessage[],
    messageShas: [] as string[],
    hasSystem: false,
    hasToolChoice: false,
    sideRefs: [] as string[],
    hasDshSessionLog: false,
    headers: permittedHeaders(headers),
    requestBytes: Buffer.byteLength(bodyText, 'utf8'),
    kind: (bodyText.includes(SIDE_MARKER) ? 'side' : 'parent') as 'parent' | 'side',
  }
  let body: unknown
  try { body = JSON.parse(bodyText) } catch { return base as WireRecord }
  if (typeof body !== 'object' || body === null) return base as WireRecord
  const record = body as Record<string, unknown>
  const messages = Array.isArray(record.messages) ? record.messages : []
  const observedMessages = messages.map((message: unknown): ObservedMessage => {
    const entry = typeof message === 'object' && message !== null ? message as Record<string, unknown> : {}
    return {
      role: typeof entry.role === 'string' ? entry.role : 'unknown',
      sha: sha12(message),
      bytes: Buffer.byteLength(JSON.stringify(message) ?? '', 'utf8'),
    }
  })
  const tools = record.tools
  const system = record.system
  const refs: string[] = []
  for (const match of bodyText.matchAll(/«(btw-[A-Za-z0-9_.:-]+)»/g)) refs.push(match[1] ?? '')
  const log = record.dsh_session_log
  return {
    ...base,
    model: typeof record.model === 'string' ? record.model : undefined,
    maxTokens: typeof record.max_tokens === 'number' ? record.max_tokens : undefined,
    thinkingType: typeof record.thinking === 'object' && record.thinking !== null
      ? String((record.thinking as Record<string, unknown>).type ?? '')
      : undefined,
    effort: typeof record.output_config === 'object' && record.output_config !== null
      ? String((record.output_config as Record<string, unknown>).effort ?? '')
      : undefined,
    hasSystem: typeof system === 'string' && system.length > 0,
    ...typeof system === 'string' && system.length > 0
      ? { systemSha: sha12(system), systemBytes: Buffer.byteLength(system, 'utf8') }
      : {},
    ...Array.isArray(tools)
      ? {
          toolsSha: sha12(tools),
          toolsCount: tools.length,
          toolNames: tools.map((tool: unknown) => typeof tool === 'object' && tool !== null
            ? String((tool as Record<string, unknown>).name ?? '')
            : ''),
        }
      : {},
    messageCount: observedMessages.length,
    messages: observedMessages,
    messageShas: observedMessages.map(message => message.sha),
    hasToolChoice: record.tool_choice !== undefined,
    sideRefs: refs,
    hasDshSessionLog: log !== undefined,
    ...typeof log === 'object' && log !== null && Array.isArray((log as Record<string, unknown>).events)
      ? { dshSessionLogEvents: ((log as Record<string, unknown>).events as unknown[]).length }
      : {},
  }
}

/**
 * Instala o observador de `fetch` (idempotente). Devolve os registos vivos.
 * Restaurar SEMPRE no fim (`restoreObserver`).
 */
export function installObserver(): WireRecord[] {
  if (state !== undefined) return state.records
  const original = globalThis.fetch
  const records: WireRecord[] = []
  const observed = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const started = performance.now()
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase()
    let seq = -1
    if (method === 'POST' && url.includes('/messages') && typeof init?.body === 'string') {
      seq = records.length
      try {
        records.push(factsOf(seq, new URL(url).pathname, headerMap(init.headers), init.body))
      } catch (error) {
        // Observação nunca derruba a chamada real; apenas perde o registo.
        if (process.env.BTW_CACHE_DEBUG === '1') console.error('[observer]', error)
      }
    }
    const response = await original(input, init)
    if (seq >= 0 && records[seq] !== undefined) {
      records[seq] = { ...records[seq], status: response.status, durationMs: performance.now() - started }
    }
    return response
  }
  globalThis.fetch = observed as typeof fetch
  state = {
    records,
    restore() {
      globalThis.fetch = original
      state = undefined
    },
  }
  return records
}

/** Registos observados desde a instalação (array vivo, ordem de chegada). */
export function observerRecords(): readonly WireRecord[] {
  return state?.records ?? []
}

/** Remove o wrapper de `fetch`. */
export function restoreObserver(): void {
  state?.restore()
}

/** Paridade do prefixo cache-safe entre o último pedido do pai e um lateral (C2). */
export interface ParityResult {
  readonly identical: boolean
  readonly systemEqual: boolean
  readonly toolsEqual: boolean
  readonly commonMessages: number
  readonly parentMessages: number
  readonly lateralMessages: number
  readonly firstMismatch?: number
  readonly reasons: string[]
}

/** Compara system/tools/mensagens[0..k) por SHA-256 (C2). */
export function compareWirePrefix(parent: WireRecord | undefined, lateral: WireRecord | undefined): ParityResult {
  if (parent === undefined || lateral === undefined) {
    return {
      identical: false, systemEqual: false, toolsEqual: false, commonMessages: 0,
      parentMessages: parent?.messageCount ?? 0, lateralMessages: lateral?.messageCount ?? 0,
      reasons: ['pedido ausente no observador'],
    }
  }
  const common = Math.min(parent.messageCount, lateral.messageCount)
  let firstMismatch: number | undefined
  for (let index = 0; index < common; index += 1) {
    if (parent.messageShas[index] !== lateral.messageShas[index]) { firstMismatch = index; break }
  }
  const systemEqual = parent.systemSha === lateral.systemSha
  const toolsEqual = parent.toolsSha === lateral.toolsSha
  return {
    identical: systemEqual && toolsEqual && firstMismatch === undefined,
    systemEqual,
    toolsEqual,
    commonMessages: firstMismatch === undefined ? common : firstMismatch,
    parentMessages: parent.messageCount,
    lateralMessages: lateral.messageCount,
    ...firstMismatch === undefined ? {} : { firstMismatch },
    reasons: [
      ...systemEqual ? [] : ['system sha diferente'],
      ...toolsEqual ? [] : ['tools sha diferente'],
      ...firstMismatch === undefined ? [] : [`mensagem ${firstMismatch} difere`],
    ],
  }
}

/** Encontra o registo lateral pela referência única do sufixo. */
export function findSideRecord(ref: string): WireRecord | undefined {
  return observerRecords().find(record => record.kind === 'side' && record.sideRefs.includes(ref))
}

/** Último registo do pai anterior ao instante dado (índice máximo). */
export function lastParentRecord(maxSeq = Number.POSITIVE_INFINITY): WireRecord | undefined {
  return [...observerRecords()].reverse().find(record => record.kind === 'parent' && record.seq < maxSeq)
}
