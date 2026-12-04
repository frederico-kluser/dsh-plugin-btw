/**
 * Pedido lateral do spike F0-09 (PASSO 2, `side.ts`).
 *
 * Espelha `core/agent-loop/src/agent.ts:716-723` (`prepareCall` + `stream`):
 * `messages = [...derived.slice(0, cut), user(sufixo)]`, `tools = header.tools`,
 * `toolHistory`, SEM `system` e SEM `tool_choice` (o nó 0 `system/message` já
 * vive em `messages`). Duas variantes de enquadramento (ADR-06):
 *
 * - **D0** (`append`): sufixo anexado ao prefixo balanceado; o serializador
 *   funde com a última mensagem `user` do fio (`serialize.ts:126-128`).
 * - **D1** (`cut-to-assistant`): corta um nível a mais até ao último `assistant`
 *   SEM bloco `tool-call` e reinjeta o texto da cauda no sufixo
 *   (`<recent-activity>`, args de ferramenta ≤ 400 chars).
 *
 * O `cut` balanceado é o mesmo da F0-02/F0-08 (`spikes/zero-write/harness/side-call.ts`,
 * reutilizado sem edição).
 */

import { balancedPrefixLength } from '../zero-write/harness/side-call.ts'
import { worstCaseUsd } from './cost.ts'
import { compareWirePrefix, findSideRecord, lastParentRecord, observerRecords } from './redact.ts'

export { balancedPrefixLength }

/** `maxTokens` por omissão do pedido lateral (baixo; PASSO 2). */
export const SIDE_MAX_TOKENS = 1024

/** Referência única do pedido (extraída do fio pelo observador para mapear o registo). */
export function sideMarker(baseNonce: string, scenario: string, framing: string): string {
  return `btw-${baseNonce}-${scenario}-${framing}`
}

/** Snapshot síncrono do estado do pai (mesma tick para mensagens/header/toolHistory). */
export interface Snapshot {
  readonly header: any
  readonly messages: any[]
  readonly toolHistory: any
  readonly session: any
  readonly parentRecord: any
  readonly precedingInput: number
  readonly takenAt: number
}

/** Lê o estado do pai na MESMA tick e fixa o último pedido do pai observado. */
export function readSnapshot(session: any, precedingInput = Number.NaN): Snapshot {
  const header = session.requestHeader()
  if (header === undefined) throw new Error('side: parent session has no request/header yet')
  const messages = session.deriveMessages()
  const toolHistory = session.toolHistory()
  return {
    header,
    messages,
    toolHistory,
    session,
    parentRecord: lastParentRecord(),
    precedingInput,
    takenAt: Date.now(),
  }
}

/** Maior `i ≤ cut` com `messages[i-1]` assistant SEM bloco tool-call (ou 1, após o nó 0). */
export function d1Cut(messages: readonly any[], cut: number): number {
  for (let index = Math.min(cut, messages.length); index > 1; index -= 1) {
    const previous = messages[index - 1]
    if (previous?.role === 'assistant' && !previous.content.some((block: any) => block.type === 'tool-call')) {
      return index
    }
  }
  return Math.min(1, cut)
}

/** Texto de uma mensagem para reinjeção no sufixo (args ≤ 400 chars; resto truncado). */
function messageText(message: any): string {
  const content = Array.isArray(message?.content) ? message.content : []
  const parts: string[] = []
  for (const block of content) {
    if (block.type === 'text') parts.push(block.text)
    else if (block.type === 'reasoning') continue
    else if (block.type === 'tool-call') parts.push(`tool-call(${block.name}, ${String(block.arguments).slice(0, 400)})`)
    else parts.push(`[${String(block.type)}]`)
  }
  if (message?.role === 'tool') return `tool-result: ${parts.join(' ')}`
  return `${message?.role}: ${parts.join(' ')}`
}

/** Texto da cauda `messages.slice(cut1, cut)` (re-injetado no sufixo D1). */
export function tailText(messages: readonly any[], cut1: number, cut: number): string {
  return messages.slice(cut1, cut).map(messageText).join('\n')
}

/** Sufixo de redação própria (nunca copia o `<system-reminder>` do Claude Code). */
export function buildSuffix(options: {
  question: string
  framing: 'd0' | 'd1'
  marker: string
  tail?: string
  language?: 'pt' | 'en'
  tempting?: boolean
}): string {
  const language = options.language ?? 'pt'
  const intro = language === 'en'
    ? 'A side question was asked while the conversation above was in progress. Use only that conversation as context.'
    : 'Uma pergunta lateral foi feita enquanto a conversa acima estava em andamento. Use apenas essa conversa como contexto.'
  const recent = options.tail === undefined || options.tail.length === 0
    ? ''
    : `\n<recent-activity>\n${options.tail}\n</recent-activity>`
  const etiquette = language === 'en'
    ? 'Answer in at most one short sentence. Do not call tools. Do not explain your reasoning.'
    : 'Responda em no máximo uma frase curta. Não chame ferramentas. Não explique o raciocínio.'
  return `${intro}${recent}\n\n${etiquette}\n\n<side-question>${options.question}</side-question> [ref:«${options.marker}»]`
}

/** Opções de UM pedido lateral. */
export interface LateralOptions {
  readonly framing: 'd0' | 'd1'
  readonly question: string
  readonly marker: string
  readonly sessionIdPolicy: 'omit' | 'pass-excl'
  readonly maxTokens?: number
  readonly effort?: 'off' | 'low' | 'high' | 'max' | undefined
  readonly omitTools?: boolean
  readonly language?: 'pt' | 'en'
  readonly tempting?: boolean
  readonly abortOnToolCall?: boolean
  readonly abortAfterMs?: number
  readonly snapshot?: Snapshot
  readonly dispatchAt?: number
  /** Sobrepõe o ID do modelo do pai (só o PASSO 4/Q11 usa). */
  readonly modelOverride?: string
}

/** Resultado de um pedido lateral. */
export interface LateralResult {
  readonly framing: 'd0' | 'd1'
  readonly marker: string
  readonly question: string
  readonly ttfbMs: number
  readonly totalMs: number
  readonly finishKind: string
  readonly usage: any
  readonly usd: number
  readonly estimatedCost: boolean
  readonly outputText: string
  readonly outputChars: number
  readonly toolCallAttempted: boolean
  readonly firstToolCallDeltaMs?: number
  readonly suffixTokensEstimate: number
  readonly requestBytes?: number
  readonly wireMessageCount?: number
  readonly parity: any
  readonly hitRate: number | null
  readonly error?: string
  readonly timedOut?: boolean
}

/** Implementação de um pedido lateral. */
export async function runLateral(
  host: any,
  ledger: any,
  base: any,
  options: LateralOptions,
): Promise<LateralResult> {
  const snapshot = options.snapshot ?? readSnapshot(base.session, base.precedingInput)
  const messages = snapshot.messages
  const cut = balancedPrefixLength(messages)
  const useD1 = options.framing === 'd1'
  const cut1 = useD1 ? d1Cut(messages, cut) : cut
  const tail = useD1 ? tailText(messages, cut1, cut) : undefined
  const prefix = messages.slice(0, cut1)
  const suffix = buildSuffix({
    question: options.question,
    framing: options.framing,
    marker: options.marker,
    ...tail === undefined ? {} : { tail },
    ...options.language === undefined ? {} : { language: options.language },
    ...options.tempting === undefined ? {} : { tempting: options.tempting },
  })
  const maxTokens = options.maxTokens ?? SIDE_MAX_TOKENS
  const suffixEstimate = Math.ceil(suffix.length / 4)
  const precedingInput = Number.isFinite(snapshot.precedingInput) && snapshot.precedingInput > 0
    ? snapshot.precedingInput
    : base.precedingInput

  // Guard pré-chamada: pior caso com o prefixo inteiro a miss de pico.
  ledger.guard(worstCaseUsd(precedingInput + suffixEstimate, maxTokens, base.model), `side ${options.marker}`)

  const config: any = { ...snapshot.header.config, maxTokens }
  if (options.modelOverride !== undefined) config.model = options.modelOverride
  if (options.effort !== undefined) config.reasoningEffort = options.effort
  const prepared = await host.ctx.llm.prepareCall(config)
  const request: any = {
    ...prepared.config,
    messages: [...prefix, { role: 'user', content: [{ type: 'text', text: suffix }] }],
    ...options.omitTools === true ? {} : {
      ...snapshot.header.tools === undefined ? {} : { tools: snapshot.header.tools },
      toolHistory: snapshot.toolHistory,
    },
    purpose: 'btw',
    ...options.sessionIdPolicy === 'pass-excl' ? { sessionId: snapshot.session.id } : {},
  }

  const controller = new AbortController()
  const outerSignal = request.signal
  request.signal = outerSignal === undefined ? controller.signal : AbortSignal.any([outerSignal, controller.signal])

  const wiresBefore = observerRecords().length
  const started = performance.now()
  let ttfbMs = -1
  let finishKind = 'none'
  let usage: any
  let outputText = ''
  let outputChars = 0
  let toolCallAttempted = false
  let firstToolCallDeltaMs: number | undefined
  let error: string | undefined
  let timedOut = false

  const timeout = options.abortAfterMs === undefined
    ? undefined
    : setTimeout(() => { timedOut = true; controller.abort() }, options.abortAfterMs)

  try {
    for await (const chunk of prepared.stream(request)) {
      if (ttfbMs < 0) ttfbMs = performance.now() - started
      if (chunk.type === 'usage') usage = chunk.usage
      else if (chunk.type === 'text-delta') { outputText += chunk.text; outputChars += chunk.text.length }
      else if (chunk.type === 'tool-call-delta') {
        if (!toolCallAttempted) { toolCallAttempted = true; firstToolCallDeltaMs = performance.now() - started }
        if (options.abortOnToolCall === true) { controller.abort(); break }
      } else if (chunk.type === 'finish') finishKind = chunk.reason.kind
    }
  } catch (caught: any) {
    error = caught instanceof Error ? caught.message : String(caught)
    if (finishKind === 'none') finishKind = timedOut ? 'timeout' : 'error'
  } finally {
    if (timeout !== undefined) clearTimeout(timeout)
  }
  const totalMs = performance.now() - started

  // Custo: `usage` do provedor quando existir; caso contrário estimativa conservadora.
  let usd = 0
  let estimatedCost = false
  if (usage !== undefined) {
    usd = ledger.record({ phase: 'side', scenario: options.marker, model: base.model, usage })
  } else {
    estimatedCost = true
    const estimated = {
      inputTokens: precedingInput + suffixEstimate,
      outputTokens: Math.ceil(outputChars / 4),
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }
    usd = ledger.record({ phase: 'side', scenario: options.marker, model: base.model, usage: estimated, estimated: true })
  }

  const record = findSideRecord(options.marker)
  const parity = compareWirePrefix(snapshot.parentRecord, record)
  const hitRate = usage === undefined ? null : hitRatioSafe(usage)
  return {
    framing: options.framing,
    marker: options.marker,
    question: options.question,
    ttfbMs,
    totalMs,
    finishKind,
    usage,
    usd,
    estimatedCost,
    outputText,
    outputChars,
    toolCallAttempted,
    ...firstToolCallDeltaMs === undefined ? {} : { firstToolCallDeltaMs },
    suffixTokensEstimate: suffixEstimate,
    ...record === undefined ? {} : {
      requestBytes: record.requestBytes,
      wireMessageCount: record.messageCount,
    },
    parity,
    hitRate,
    ...error === undefined ? {} : { error },
    ...timedOut ? { timedOut } : {},
  }
}

/** `hit-rate` seguro (denominador 0 ⇒ null) sem importar tipos do DSH. */
export function hitRatioSafe(usage: any): number | null {
  const count = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
  const read = count(usage?.cacheReadTokens)
  const total = count(usage?.inputTokens) + read + count(usage?.cacheWriteTokens)
  return total === 0 ? null : read / total
}

/**
 * Par D0 × D1 no MESMO estado: snapshot único, pedidos despachados
 * concorrentes em ordem aleatória (PRNG com seed registada).
 */
export async function runPair(
  host: any,
  ledger: any,
  base: any,
  options: {
    scenario: string
    question: string
    sessionIdPolicy: 'omit' | 'pass-excl'
    seed: number
    maxTokens?: number
    snapshot?: Snapshot
    language?: 'pt' | 'en'
  },
): Promise<{ d0: LateralResult; d1: LateralResult; order: readonly string[] }> {
  const snapshot = options.snapshot ?? readSnapshot(base.session, base.precedingInput)
  const rand = mulberry32Local(options.seed)
  const order: Array<'d0' | 'd1'> = rand() < 0.5 ? ['d0', 'd1'] : ['d1', 'd0']
  const results = await Promise.all(order.map(framing => runLateral(host, ledger, base, {
    framing,
    question: options.question,
    marker: sideMarker(base.nonce, options.scenario, framing),
    sessionIdPolicy: options.sessionIdPolicy,
    ...options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens },
    ...options.language === undefined ? {} : { language: options.language },
    snapshot,
    dispatchAt: Date.now(),
  })))
  const d0 = results[order.indexOf('d0')]
  const d1 = results[order.indexOf('d1')]
  return { d0, d1, order }
}

/** PRNG local (evita import circular com base.ts). */
function mulberry32Local(seed: number): () => number {
  let a = seed | 0
  return () => {
    a |= 0
    a = a + 0x6D2B79F5 | 0
    let t = Math.imul(a ^ a >>> 15, 1 | a)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}
