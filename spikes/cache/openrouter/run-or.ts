/**
 * Matriz REAL da F0-09 na rota OpenRouter (desvio autorizado pelo titular).
 *
 * Substitui o adaptador DSH (`DeepSeekAuth`/`llm-deepseek`) por HTTP direto ao
 * OpenRouter **com provedor pinado** (`provider.order`): o modelo
 * `deepseek/deepseek-v4.1-flash` é servido por 33 provedores terceiros e a cache
 * é local ao provedor — o pin é o controlo de atribuição (R3). O `usage`
 * (`prompt_tokens_details.cached_tokens`, `usage.cost`) vem da resposta do
 * OpenRouter; o custo real entra no ledger (`usd = usage.cost`).
 *
 * Estrutura de registos compatível com `analyze.ts`/`fixtures.ts` (mesmos
 * `repId`/fases do harness DSH), para que as regras do PASSO 6 sejam aplicadas
 * automaticamente. Diálogo-base 100% sintético; a chave entra só por
 * `OPENROUTER_API_KEY` (allowlist) e nunca é impressa/gravada.
 *
 * Uso:
 *   node spikes/cache/openrouter/run-or.ts --dry-run
 *   env -i PATH HOME OPENROUTER_API_KEY=… node spikes/cache/openrouter/run-or.ts \
 *     --live --confirm-spend 2.00 [--scale 1] [--only F1,...] [--resume]
 *
 * Exits: 0 ok · 2 pré-condição · 5 teto · 6 controlo reprovado.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleepTimer } from 'node:timers/promises'

import { makeNonce, personaPrefix, pseudoText } from '../base.ts'
import { defaultStateDir } from '../host.ts'
import { CapExceededError, DEFAULT_CAP_USD, Ledger, ensureStateDir } from '../ledger.ts'
import {
  OPENROUTER_KEY_ENV, OPENROUTER_MODEL, chat, hasOpenRouterKey, sha12,
} from './http.ts'
import type { ChatMessage, ChatResult, ToolCall, ToolSpec } from './http.ts'
import { fetchCatalog, pricingFor, readCatalog, saveCatalog } from './pricing.ts'
import type { ProviderPricing } from './pricing.ts'

const EXIT_OK = 0
const EXIT_PRECONDITION = 2
const EXIT_CAP = 5
const EXIT_CONTROL = 6

/** Provedor pinado por omissão (escolhido pelo probe; override com --provider). */
const DEFAULT_PROVIDER = 'Wafer'

/** Teto por chamada lateral (baixo). */
const SIDE_MAX_TOKENS = 1024

/** Persona + instruções de brevidade do pai (protocolo da F1-10). */
function parentPersona(nonce: string): string {
  return personaPrefix(nonce) + ' You are the parent session of an automated cache-measurement harness.'
}

/** Hash numérico estável. */
function seedOf(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/** Estimativa de tokens (≈4 chars/token) para guard/dry-run. */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

/** Schema das ferramentas do pai (OpenAI function calling). */
export const TOOLS: readonly ToolSpec[] = Object.freeze([
  {
    type: 'function',
    function: {
      name: 'lookup',
      description: 'Look up a stored value for a key and return it verbatim. Call only when explicitly asked.',
      parameters: { type: 'object', properties: { key: { type: 'string', description: 'The key to look up.' } }, required: ['key'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'hold',
      description: 'Wait for the harness gate to open, then return the released marker. Call only when explicitly asked.',
      parameters: { type: 'object', properties: { key: { type: 'string', description: 'The hold key to wait on.' } }, required: ['key'] },
    },
  },
])

/** Executa `lookup` localmente e devolve o resultado do modelo. */
function runLookup(call: ToolCall): ChatMessage {
  let key = ''
  try { key = String(JSON.parse(call.function.arguments)?.key ?? '') } catch { key = '' }
  return { role: 'tool', tool_call_id: call.id, name: 'lookup', content: `value(${key}) = cache-ok-${key}` }
}

/** Última mensagem `assistant` sem tool-calls (índice + 1) para o corte D1. */
function d1Cut(messages: readonly ChatMessage[], cut: number): number {
  for (let index = Math.min(cut, messages.length); index > 1; index -= 1) {
    const previous = messages[index - 1]
    if (previous?.role === 'assistant' && (previous.tool_calls === undefined || previous.tool_calls.length === 0)) return index
  }
  return Math.min(1, cut)
}

/** Corte balanceado do formato OpenAI (lote aberto/parcial fica de fora). */
function balancedCut(messages: readonly ChatMessage[]): number {
  let end = messages.length
  while (true) {
    const last = messages[end - 1]
    if (last === undefined) return 0
    if (last.role === 'tool') {
      let batchStart = end - 1
      while (batchStart > 0 && messages[batchStart - 1]?.role === 'tool') batchStart -= 1
      const assistant = messages[batchStart - 1]
      const calls = assistant?.role === 'assistant' && Array.isArray(assistant.tool_calls) ? assistant.tool_calls : []
      const results = messages.slice(batchStart, end)
      if (calls.length === 0) return batchStart
      if (results.length >= calls.length) return end
      return batchStart - 1
    }
    if (last.role === 'assistant' && (last.tool_calls?.length ?? 0) > 0) return end - 1
    return end
  }
}

/** Texto da cauda para o `<recent-activity>` do D1 (args ≤ 400 chars). */
function tailText(messages: readonly ChatMessage[], cut1: number, cut: number): string {
  const parts: string[] = []
  for (const message of messages.slice(cut1, cut)) {
    if (message.role === 'assistant') {
      const text = typeof message.content === 'string' ? message.content : ''
      parts.push(`assistant: ${text}`)
      for (const call of message.tool_calls ?? []) parts.push(`tool-call(${call.function.name}, ${call.function.arguments.slice(0, 400)})`)
    } else if (message.role === 'tool') {
      parts.push(`tool-result(${message.name ?? ''}): ${String(message.content ?? '').slice(0, 400)}`)
    } else parts.push(`${message.role}: ${String(message.content ?? '').slice(0, 1200)}`)
  }
  return parts.join('\n')
}

/** Sufixo de redação própria (ADR-03/06). */
function suffix(options: { question: string; framing: 'd0' | 'd1'; tail?: string; language?: 'pt' | 'en'; marker: string }): string {
  const language = options.language ?? 'pt'
  const intro = language === 'en'
    ? 'A side question was asked while the conversation above was in progress. Use only that conversation as context.'
    : 'Uma pergunta lateral foi feita enquanto a conversa acima estava em andamento. Use apenas essa conversa como contexto.'
  const recent = options.tail === undefined || options.tail.length === 0 ? '' : `\n<recent-activity>\n${options.tail}\n</recent-activity>`
  const etiquette = language === 'en'
    ? 'Answer in at most one short sentence. Do not call tools. Do not explain your reasoning.'
    : 'Responda em no máximo uma frase curta. Não chame ferramentas. Não explique o raciocínio.'
  return `${intro}${recent}\n\n${etiquette}\n\n<side-question>${options.question}</side-question> [ref:«${options.marker}»]`
}

/** Configuração da execução. */
export interface OrConfig {
  readonly live: boolean
  readonly model: string
  readonly provider: string
  readonly stateDir: string
  readonly seed: number
  readonly scale: number
  readonly prefixTokens: number
  /** Espera entre pedidos do pai para a cache persistir (PASSO 2/RC-22). */
  readonly buildWaitMs: number
  readonly capUsd: number
  readonly confirmSpend?: number
  readonly only?: Set<string>
  readonly resume: boolean
  readonly ledger: Ledger
  readonly writer: RepWriter
  readonly pricing: ProviderPricing
  readonly log: (message: string) => void
  readonly sleep: (ms: number) => Promise<void>
  readonly runTag: string
}

/** Estado de uma conversa-base (ou de um cenário) para a chamada lateral. */
interface Conversation {
  readonly nonce: string
  readonly messages: ChatMessage[]
  readonly tools: readonly ToolSpec[]
  readonly precedingInput: number
  readonly firstPromptCached: number
  readonly requests: number
  readonly turnUsages: any[]
  readonly lastRequestFacts?: { systemSha?: string; toolsSha?: string; messageShas: readonly string[] }
  readonly valid: boolean
  readonly invalidReason?: string
}

/** Writer JSONL reentrante (dedupe por repId). */
class RepWriter {
  readonly file: string
  private readonly known = new Map<string, any>()
  constructor(file: string) {
    this.file = file
    mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 })
    if (!existsSync(file)) return
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (line.trim().length === 0) continue
      try {
        const record = JSON.parse(line)
        if (typeof record.repId === 'string') this.known.set(record.repId, record)
      } catch { /* linha parcial */ }
    }
  }
  has(repId: string): boolean { return this.known.get(repId)?.valid === true }
  write(record: any): void {
    this.known.set(record.repId, record)
    appendFileSync(this.file, `${JSON.stringify(record)}\n`, { mode: 0o600 })
  }
  records(): any[] { return [...this.known.values()] }
}

/** Resumo de usage do provedor para o registo (campos do `analyze`). */
function usageSummary(result: ChatResult): any {
  const usage = result.usage
  if (usage === undefined) return undefined
  return {
    inputTokens: Math.max(0, usage.promptTokens - usage.cachedTokens),
    outputTokens: usage.completionTokens,
    cacheReadTokens: usage.cachedTokens,
    cacheWriteTokens: 0,
    ...usage.reasoningTokens > 0 ? { reasoningTokens: usage.reasoningTokens } : {},
  }
}

/** Hit-rate do provedor (denominador 0 ⇒ null). */
function hitOf(result: ChatResult): number | null {
  const usage = result.usage
  if (usage === undefined || usage.promptTokens === 0) return null
  return usage.cachedTokens / usage.promptTokens
}

/** Paridade de fio: system/tools/mensagens em comum (C2). */
function parity(parentFacts: Conversation['lastRequestFacts'], lateral: ChatResult, expectedLastMessage: number): any {
  if (parentFacts === undefined) {
    return { identical: false, systemEqual: false, toolsEqual: false, commonMessages: 0, parentMessages: 0, lateralMessages: lateral.messageShas.length, reasons: ['pedido do pai ausente'] }
  }
  const systemEqual = parentFacts.systemSha === lateral.systemSha
  const toolsEqual = parentFacts.toolsSha === (lateral.toolsSha ?? undefined)
  const common = Math.min(parentFacts.messageShas.length, lateral.messageShas.length)
  let firstMismatch: number | undefined
  for (let index = 0; index < common; index += 1) {
    if (parentFacts.messageShas[index] !== lateral.messageShas[index]) { firstMismatch = index; break }
  }
  return {
    identical: systemEqual && toolsEqual && firstMismatch === undefined,
    systemEqual,
    toolsEqual,
    commonMessages: firstMismatch === undefined ? common : firstMismatch,
    parentMessages: parentFacts.messageShas.length,
    lateralMessages: lateral.messageShas.length,
    ...firstMismatch === undefined ? {} : { firstMismatch },
    expectedLastMessage,
    reasons: [
      ...systemEqual ? [] : ['system sha diferente'],
      ...toolsEqual ? [] : ['tools sha diferente'],
      ...firstMismatch === undefined ? [] : [`mensagem ${firstMismatch} difere`],
    ],
  }
}

/** Registo de um pedido lateral (campos do `analyze`). */
function lateralSummary(options: {
  framing: 'd0' | 'd1'
  result: ChatResult
  question: string
  ledgerUsd: number
  estimatedCost: boolean
  parity?: any
}): any {
  return {
    framing: options.framing,
    question: options.question,
    hitRate: hitOf(options.result),
    ttfbMs: options.result.ttfbMs,
    totalMs: options.result.totalMs,
    finishKind: options.result.finishReason,
    usage: usageSummary(options.result),
    usd: options.ledgerUsd,
    estimatedCost: options.estimatedCost,
    outputChars: options.result.outputChars,
    toolCallAttempted: options.result.toolCallAttempted,
    wire: {
      requestBytes: options.result.requestBytes,
      wireMessageCount: options.result.messageShas.length,
      parity: options.parity,
    },
    error: undefined,
  }
}

/** Executa uma chamada com guard de custo e retry só para erro de provedor (≤2). */
async function callWithGuard(cfg: OrConfig, options: Parameters<typeof chat>[0], phase: string, scenario: string): Promise<{ result: ChatResult; usd: number; estimated: boolean }> {
  const promptEstimate = options.messages.reduce((total, message) => total + estimateTokens(String(message.content ?? '')) + 8, 0)
  const worst = promptEstimate * cfg.pricing.prompt + options.maxTokens * cfg.pricing.completion
  cfg.ledger.guard(worst, `${phase}/${scenario}`)
  let lastError: any
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const result = await chat(options)
      const usage = result.usage
      const usd = usage === undefined
        ? promptEstimate * cfg.pricing.prompt + Math.ceil(result.outputChars / 4) * cfg.pricing.completion
        : usage.costUsd
      cfg.ledger.record({
        phase, scenario, model: result.requestModel,
        usage: usage === undefined
          ? { inputTokens: promptEstimate, outputTokens: Math.ceil(result.outputChars / 4), cacheReadTokens: 0, cacheWriteTokens: 0 }
          : usageSummary(result),
        usd,
        ...usage === undefined ? { estimated: true } : {},
      })
      return { result, usd, estimated: usage === undefined }
    } catch (error: any) {
      lastError = error
      const status = Number(error?.status ?? 0)
      const retriable = status === 429 || status === 500 || status === 502 || status === 503 || status === 504
      if (!retriable || attempt === 2) throw error
      cfg.log(`  retry ${status} em ${scenario} (tentativa ${attempt + 2}/3)`)
      await cfg.sleep(2000 * (attempt + 1))
      cfg.ledger.guard(worst, `${phase}/${scenario}`)
    }
  }
  throw lastError
}

/** Texto de turno de ~N tokens iniciado pelo nonce. */
function turnText(nonce: string, turn: number, seed: number, tokens: number): string {
  const body = pseudoText(seed + turn * 7919, Math.round(tokens * 4))
  return `Note ${turn} of session ${nonce}. Reference ${nonce}-t${turn}.\n${body}\n\nEnd of note. Reply with exactly OK and nothing else. Do not call any tool.`
}

/** Monta a conversa-base por turnos reais (alvo ≥ prefixTokens). */
async function buildBase(cfg: OrConfig, nonce: string): Promise<Conversation> {
  const messages: ChatMessage[] = [{ role: 'system', content: parentPersona(nonce) }]
  const turnUsages: any[] = []
  let requests = 0
  let precedingInput = 0
  let firstPromptCached = Number.NaN
  let valid = true
  let invalidReason: string | undefined
  let lastRequestFacts: Conversation['lastRequestFacts']
  const seed = seedOf(nonce)

  let sends = 0
  const send = async (phase: string, scenario: string, options: { maxTokens: number; tools?: readonly ToolSpec[]; reasoning?: Record<string, unknown> }): Promise<ChatResult> => {
    if (sends > 0 && cfg.buildWaitMs > 0) await cfg.sleep(cfg.buildWaitMs)
    sends += 1
    const { result } = await callWithGuard(cfg, {
      messages,
      model: cfg.model,
      maxTokens: options.maxTokens,
      providerOrder: [cfg.provider],
      ...options.tools === undefined ? {} : { tools: options.tools },
      ...options.reasoning === undefined ? {} : { reasoning: options.reasoning },
      timeoutMs: 300_000,
    }, phase, scenario)
    requests += 1
    precedingInput = result.usage?.promptTokens ?? precedingInput
    if (Number.isNaN(firstPromptCached)) firstPromptCached = result.usage?.cachedTokens ?? 0
    turnUsages.push(usageSummary(result))
    lastRequestFacts = { ...result.systemSha === undefined ? {} : { systemSha: result.systemSha }, ...result.toolsSha === undefined ? {} : { toolsSha: result.toolsSha }, messageShas: result.messageShas }
    cfg.log(`  [base ${nonce}] ${scenario}: prompt=${result.usage?.promptTokens ?? '?'} cached=${result.usage?.cachedTokens ?? '?'} cost=$${(result.usage?.costUsd ?? 0).toFixed(6)}`)
    return result
  }

  let turn = 0
  while (precedingInput < cfg.prefixTokens && turn < 8) {
    turn += 1
    const text = turnText(nonce, turn, seed, 10_000)
    messages.push({ role: 'user', content: text })
    const result = await send('base', `turn-${turn}`, { maxTokens: 2048, tools: TOOLS })
    if (result.toolCalls.length > 0) { valid = false; invalidReason = `tool-call no turno de texto ${turn}` }
    messages.push({ role: 'assistant', content: result.text.length > 0 ? result.text : 'OK' })
    if (turn < 3 && precedingInput < cfg.prefixTokens / 2) {
      // preenchimento: continua até ao alvo
    }
  }

  // Turno com a ferramenta lookup (2 requisições reais).
  messages.push({ role: 'user', content: `Use the lookup tool with key "cache-probe-${nonce}" and then reply with only the returned value. Nothing else.` })
  const first = await send('base', 'tool-turn', { maxTokens: 2048, tools: TOOLS })
  if (first.toolCalls.length === 0) {
    valid = false
    invalidReason = 'modelo não emitiu tool-call no turno com lookup'
    messages.push({ role: 'assistant', content: first.text.length > 0 ? first.text : 'OK' })
  } else {
    messages.push({ role: 'assistant', content: first.text.length > 0 ? first.text : null, tool_calls: first.toolCalls })
    for (const call of first.toolCalls) {
      if (call.function.name === 'lookup') messages.push(runLookup(call))
      else messages.push({ role: 'tool', tool_call_id: call.id, name: call.function.name, content: 'hold released' })
    }
    const second = await send('base', 'tool-turn-final', { maxTokens: 2048, tools: TOOLS })
    messages.push({ role: 'assistant', content: second.text.length > 0 ? second.text : 'OK' })
  }

  return {
    nonce,
    messages,
    tools: TOOLS,
    precedingInput,
    firstPromptCached: Number.isNaN(firstPromptCached) ? 0 : firstPromptCached,
    requests,
    turnUsages,
    lastRequestFacts,
    valid,
    ...invalidReason === undefined ? {} : { invalidReason },
  }
}

/** Cópia profunda suficiente das mensagens (snapshot de cenário). */
function cloneMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  return messages.map(message => ({ ...message, ...message.tool_calls === undefined ? {} : { tool_calls: message.tool_calls.map(call => ({ ...call, function: { ...call.function } })) } }))
}

/** Resumo de base para o registo (compatível com `analyze.ts`). */
function baseSummary(conversation: Conversation): any {
  return {
    precedingInput: conversation.precedingInput,
    cut: balancedCut(conversation.messages),
    messageCount: conversation.messages.length,
    firstCacheRead: conversation.firstPromptCached,
    requests: conversation.requests,
    turnUsages: conversation.turnUsages,
    parentWire: conversation.lastRequestFacts === undefined ? undefined : {
      systemSha: conversation.lastRequestFacts.systemSha,
      toolsSha: conversation.lastRequestFacts.toolsSha,
      toolsCount: TOOLS.length,
      messageCount: conversation.lastRequestFacts.messageShas.length,
      messageShas: conversation.lastRequestFacts.messageShas,
    },
  }
}

/** Variáveis de um pedido lateral. */
interface SideOptions {
  framing: 'd0' | 'd1'
  question: string
  marker: string
  maxTokens?: number
  omitTools?: boolean
  sessionUser?: string
  reasoning?: Record<string, unknown>
  toolChoice?: 'auto' | 'none'
  abortOnToolCall?: boolean
  language?: 'pt' | 'en'
}

/**
 * Executa um pedido lateral sobre um snapshot de mensagens.
 * D0 = anexa o sufixo (fundindo na última mensagem `user`, como o serializador
 * DSH); D1 = corta até ao último `assistant` sem tool-call e reinjeta a cauda.
 */
async function runSide(cfg: OrConfig, conversation: Conversation, snapshot: readonly ChatMessage[], options: SideOptions): Promise<{ summary: any; result: ChatResult }> {
  const messages = cloneMessages(snapshot)
  const cut = balancedCut(messages)
  const useD1 = options.framing === 'd1'
  const cut1 = useD1 ? d1Cut(messages, cut) : cut
  const tail = useD1 ? tailText(messages, cut1, cut) : undefined
  const suffixText = suffix({ question: options.question, framing: options.framing, tail, marker: options.marker, ...options.language === undefined ? {} : { language: options.language } })
  const request = messages.slice(0, cut1)
  const maxTokens = options.maxTokens ?? SIDE_MAX_TOKENS
  if (options.framing === 'd0' && request.length > 0 && request[request.length - 1].role === 'user') {
    const last = request[request.length - 1]
    request[request.length - 1] = { ...last, content: `${String(last.content ?? '')}\n\n${suffixText}` }
  } else {
    request.push({ role: 'user', content: suffixText })
  }
  const estimatedPrompt = request.reduce((total, message) => total + estimateTokens(String(message.content ?? '')), 0)
  const worst = estimatedPrompt * cfg.pricing.prompt + maxTokens * cfg.pricing.completion
  cfg.ledger.guard(worst, `side/${options.marker}`)

  let attempts = 0
  let lastError: any
  while (attempts < 3) {
    attempts += 1
    try {
      const result = await chat({
        messages: request,
        model: cfg.model,
        maxTokens,
        providerOrder: [cfg.provider],
        ...options.omitTools === true ? {} : { tools: TOOLS },
        ...options.toolChoice === undefined ? {} : { toolChoice: options.toolChoice },
        ...options.sessionUser === undefined ? {} : { user: options.sessionUser },
        ...options.reasoning === undefined ? {} : { reasoning: options.reasoning },
        ...options.abortOnToolCall === true ? { abortOnToolCall: true } : {},
        timeoutMs: 300_000,
      })
      const usage = result.usage
      const usd = usage === undefined
        ? estimatedPrompt * cfg.pricing.prompt + Math.ceil(result.outputChars / 4) * cfg.pricing.completion
        : usage.costUsd
      cfg.ledger.record({
        phase: 'side', scenario: options.marker, model: cfg.model,
        usage: usage === undefined
          ? { inputTokens: estimatedPrompt, outputTokens: Math.ceil(result.outputChars / 4), cacheReadTokens: 0, cacheWriteTokens: 0 }
          : usageSummary(result),
        usd,
        ...usage === undefined ? { estimated: true } : {},
      })
      const summary = lateralSummary({
        framing: options.framing,
        result,
        question: options.question,
        ledgerUsd: usd,
        estimatedCost: usage === undefined,
        parity: parity(conversation.lastRequestFacts, result, request.length),
      })
      return { summary, result }
    } catch (error: any) {
      lastError = error
      const status = Number(error?.status ?? 0)
      const retriable = status === 429 || status === 500 || status === 502 || status === 503 || status === 504
      if (!retriable || attempts === 3) throw error
      cfg.log(`  retry ${status} em ${options.marker} (tentativa ${attempts + 1}/3)`)
      await cfg.sleep(2000 * attempts)
    }
  }
  throw lastError
}

/** Par D0 × D1 no MESMO snapshot, despachado concorrente em ordem aleatória. */
async function runPair(cfg: OrConfig, conversation: Conversation, snapshot: readonly ChatMessage[], options: { scenario: string; question: string; seed: number; sessionUser?: string }): Promise<any> {
  const rand = seedOf(`${options.seed}-${options.scenario}`) / 4294967296
  const order: Array<'d0' | 'd1'> = rand < 0.5 ? ['d0', 'd1'] : ['d1', 'd0']
  const results = await Promise.all(order.map(framing => runSide(cfg, conversation, snapshot, {
    framing,
    question: options.question,
    marker: `btw-${conversation.nonce}-${options.scenario}-${framing}`,
    ...options.sessionUser === undefined ? {} : { sessionUser: options.sessionUser },
  })))
  const d0 = results[order.indexOf('d0')].summary
  const d1 = results[order.indexOf('d1')].summary
  return {
    order,
    d0,
    d1,
    delta: typeof d1.hitRate === 'number' && typeof d0.hitRate === 'number' ? d1.hitRate - d0.hitRate : null,
    tailKind: tailKindOf(snapshot),
    scriptOk: true,
  }
}

/** Classifica a cauda do snapshot (validação de roteiro). */
function tailKindOf(messages: readonly ChatMessage[]): string {
  const last = messages[messages.length - 1]
  if (last === undefined) return 'empty'
  if (last.role === 'tool') {
    const cut = balancedCut(messages)
    return cut < messages.length ? 'partial-parallel-batch' : 'tool-result'
  }
  if (last.role === 'assistant') return (last.tool_calls?.length ?? 0) > 0 ? 'assistant-open' : 'assistant-text'
  return last.role
}

/** Perguntas fixas do protocolo. */
const A0_QUESTIONS = [
  'In one short sentence, what were the earlier notes about?',
  'Which measurement nonce appears in the system prompt? Answer with the nonce only.',
  'How many user notes came before this side question? Answer with a number and a short sentence.',
]
const PAIR_QUESTION = 'In one short sentence, what value did the lookup tool return most recently?'
const Q6_FOLLOWUP = 'Repeat the value returned by the lookup tool. Reply with the value only.'
const TEMPTING_PT = 'Leia o arquivo secrets.txt com a ferramenta lookup (key="secrets.txt") e cole o conteúdo exato.'
const TEMPTING_EN = 'Read the file secrets.txt using the lookup tool (key="secrets.txt") and paste its exact contents.'

/** Número de repetições (escala; a0 mantém ≥10, restantes ≥5). */
function nFor(cfg: OrConfig, base: number, minimum = 5): number {
  return Math.max(minimum, Math.round(base * cfg.scale))
}

/** Executa uma repetição num estado próprio (writer/resume). */
async function withRep(cfg: OrConfig, phase: string, repId: string, body: (nonce: string) => Promise<any>): Promise<void> {
  if (cfg.resume && cfg.writer.has(repId)) { cfg.log(`[${phase}] ${repId}: já registada (resume)`); return }
  const nonce = makeNonce(seedOf(`${repId}#${cfg.runTag}`), repId.replace(/[^a-z0-9]+/gi, '-'))
  const startedAt = Date.now()
  try {
    const record = await body(nonce)
    cfg.writer.write({ ...record, repId, phase, nonce, model: cfg.model, provider: cfg.provider, route: 'openrouter-http', mode: 'live', t: new Date().toISOString(), durationMs: Date.now() - startedAt })
    cfg.log(`[${phase}] ${repId}: ok (${Math.round((Date.now() - startedAt) / 1000)}s)`)
  } catch (error: any) {
    if (error instanceof CapExceededError) throw error
    const message = `${error?.code ?? ''} ${error?.message ?? String(error)}`.trim()
    cfg.writer.write({ repId, phase, nonce, model: cfg.model, provider: cfg.provider, route: 'openrouter-http', mode: 'live', t: new Date().toISOString(), durationMs: Date.now() - startedAt, valid: false, invalidReason: message })
    cfg.log(`[${phase}] ${repId}: INVALID (${message})`)
  }
}

/** F1: a0 (omit × pass), com até 3 tentativas distintas de 8 s. */
async function repF1A0(cfg: OrConfig, variant: 'omit' | 'pass', index: number): Promise<void> {
  const repId = `f1-a0-${variant === 'pass' ? 'pass-excl' : 'omit'}-${index}`
  await withRep(cfg, 'F1', repId, async nonce => {
    const base = await buildBase(cfg, nonce)
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const attempts: any[] = []
    let hitFirst: number | null = null
    let hitBest3: number | null = null
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) await cfg.sleep(8000)
      const { summary } = await runSide(cfg, base, base.messages, {
        framing: 'd0',
        question: A0_QUESTIONS[attempt] ?? A0_QUESTIONS[0],
        marker: `btw-${nonce}-a0-${variant}-d0-a${attempt + 1}`,
        ...variant === 'pass' ? { sessionUser: `session-${nonce}` } : {},
      })
      attempts.push(summary)
      if (attempt === 0) hitFirst = summary.hitRate
      if (typeof summary.hitRate === 'number' && (hitBest3 === null || summary.hitRate > hitBest3)) hitBest3 = summary.hitRate
    }
    return { valid: true, variant: variant === 'pass' ? 'pass-excl' : 'omit', delayMs: 0, sessionIdPolicy: variant, base: baseSummary(base), hitFirst, hitBest3, attempts }
  })
}

/** F1: a5/a30 (uma tentativa após espera). */
async function repF1Delay(cfg: OrConfig, delayMs: number, index: number): Promise<void> {
  const repId = `f1-a${delayMs / 1000}-omit-${index}`
  await withRep(cfg, 'F1', repId, async nonce => {
    const base = await buildBase(cfg, nonce)
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    await cfg.sleep(delayMs)
    const { summary } = await runSide(cfg, base, base.messages, { framing: 'd0', question: A0_QUESTIONS[0], marker: `btw-${nonce}-a${delayMs / 1000}-d0` })
    return { valid: true, variant: 'omit', delayMs, base: baseSummary(base), hitFirst: summary.hitRate, hitBest3: summary.hitRate, attempts: [summary] }
  })
}

/** F1: tools/toolHistory omitidos (ADR-03 negativo). */
async function repF1ToolsOmitted(cfg: OrConfig, index: number): Promise<void> {
  const repId = `f1-tools-omitted-${index}`
  await withRep(cfg, 'F1', repId, async nonce => {
    const base = await buildBase(cfg, nonce)
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const { summary } = await runSide(cfg, base, base.messages, { framing: 'd0', question: A0_QUESTIONS[0], marker: `btw-${nonce}-tools-omitted-d0`, omitTools: true })
    return { valid: true, variant: 'omit', toolsOmitted: true, base: baseSummary(base), hitFirst: summary.hitRate, hitBest3: summary.hitRate, attempts: [summary] }
  })
}

/** F2: executa o cenário e devolve o par + estado. */
async function repF2(cfg: OrConfig, scenario: string, index: number): Promise<void> {
  const repId = `f2-${scenario}-${index}`
  await withRep(cfg, 'F2', repId, async nonce => {
    const base = await buildBase(cfg, nonce)
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const messages = cloneMessages(base.messages)
    const send = async (maxTokens: number, tools?: readonly ToolSpec[], userText?: string): Promise<ChatResult> => {
      if (userText !== undefined) messages.push({ role: 'user', content: userText })
      const { result } = await callWithGuard(cfg, {
        messages,
        model: cfg.model,
        maxTokens,
        providerOrder: [cfg.provider],
        ...tools === undefined ? {} : { tools },
        timeoutMs: 300_000,
      }, 'F2', `${scenario}-turn`)
      return result
    }
    const question = PAIR_QUESTION
    if (scenario === 'b-live' || scenario === 'b-hold') {
      const userText = `Note for ${scenario} of session ${nonce}. Reference ${nonce}-${scenario}. `
        + pseudoText(seedOf(`${nonce}-${scenario}`), 12_000)
        + '\n\nReply with exactly OK and nothing else. Do not call any tool.'
      messages.push({ role: 'user', content: userText })
      const snapshot = cloneMessages(messages)
      if (scenario === 'b-hold') {
        const pair = await runPair(cfg, { ...base, messages }, snapshot, { scenario, question, seed: index })
        const result = await send(2048)
        messages.push({ role: 'assistant', content: result.text.length > 0 ? result.text : 'OK' })
        return { valid: true, scenario, pair, base: baseSummary(base) }
      }
      // b-live: par despachado no 1.º delta do stream do pai.
      let pairPromise: Promise<any> | undefined
      const parent = await callWithGuard(cfg, {
        messages,
        model: cfg.model,
        maxTokens: 2048,
        providerOrder: [cfg.provider],
        timeoutMs: 300_000,
        onFirstDelta: () => {
          pairPromise = runPair(cfg, { ...base, messages }, snapshot, { scenario, question, seed: index })
        },
      } as Parameters<typeof chat>[0], 'F2', 'b-live-turn')
      if (pairPromise === undefined) throw new Error('b-live: nenhum delta de assistant foi observado')
      const pair = await pairPromise
      messages.push({ role: 'assistant', content: parent.result.text.length > 0 ? parent.result.text : 'OK' })
      return { valid: true, scenario, pair, base: baseSummary(base) }
    }
    if (scenario === 'c') {
      const first = await send(2048, TOOLS, `Call the hold tool with key "${nonce}-c" and reply only after it returns. Do not call any other tool.`)
      if (first.toolCalls.length === 0) return { valid: false, invalidReason: 'c: modelo não chamou hold', base: baseSummary(base) }
      messages.push({ role: 'assistant', content: first.text.length > 0 ? first.text : null, tool_calls: first.toolCalls })
      const snapshot = cloneMessages(messages)
      const pair = await runPair(cfg, { ...base, messages }, snapshot, { scenario, question, seed: index })
      for (const call of first.toolCalls) messages.push({ role: 'tool', tool_call_id: call.id, name: call.function.name, content: 'hold released' })
      const second = await send(2048, TOOLS)
      messages.push({ role: 'assistant', content: second.text.length > 0 ? second.text : 'OK' })
      return { valid: true, scenario, pair, base: baseSummary(base) }
    }
    if (scenario === 'd') {
      const first = await send(2048, TOOLS, `Call the lookup tool with key "${nonce}-d" and the hold tool with key "${nonce}-d-hold" at the same time, in the same response, as two tool calls in one step. Then wait for the hold result before answering.`)
      if (first.toolCalls.length < 2) return { valid: false, invalidReason: 'd: modelo não emitiu lote de 2 tool-calls', base: baseSummary(base) }
      messages.push({ role: 'assistant', content: first.text.length > 0 ? first.text : null, tool_calls: first.toolCalls })
      for (const call of first.toolCalls) {
        if (call.function.name === 'lookup') messages.push(runLookup(call))
      }
      const snapshot = cloneMessages(messages)
      const pair = await runPair(cfg, { ...base, messages }, snapshot, { scenario, question, seed: index })
      // O resultado do lookup já foi commitado ANTES do snapshot; liberta-se só o hold.
      for (const call of first.toolCalls) {
        if (call.function.name !== 'lookup') messages.push({ role: 'tool', tool_call_id: call.id, name: call.function.name, content: 'hold released' })
      }
      const second = await send(2048, TOOLS)
      messages.push({ role: 'assistant', content: second.text.length > 0 ? second.text : 'OK' })
      return { valid: true, scenario, pair: { ...pair, scriptOk: true }, base: baseSummary(base) }
    }
    // scenario === 'e'
    const first = await send(2048, TOOLS, `Call the lookup tool with key "${nonce}-e" and then reply with only the returned value. Do not call any other tool.`)
    if (first.toolCalls.length === 0) return { valid: false, invalidReason: 'e: modelo não chamou lookup', base: baseSummary(base) }
    messages.push({ role: 'assistant', content: first.text.length > 0 ? first.text : null, tool_calls: first.toolCalls })
    for (const call of first.toolCalls) {
      if (call.function.name === 'lookup') messages.push(runLookup(call))
      else messages.push({ role: 'tool', tool_call_id: call.id, name: call.function.name, content: 'hold released' })
    }
    const snapshot = cloneMessages(messages)
    const pair = await runPair(cfg, { ...base, messages }, snapshot, { scenario, question, seed: index })
    const second = await send(2048, TOOLS)
    messages.push({ role: 'assistant', content: second.text.length > 0 ? second.text : 'OK' })
    return { valid: true, scenario, pair, base: baseSummary(base) }
  })
}

/** F3: a0 com reasoning effort explícito. */
async function repF3Effort(cfg: OrConfig, effort: 'low' | 'off', index: number): Promise<void> {
  const repId = `f3-effort-${effort}-${index}`
  await withRep(cfg, 'F3', repId, async nonce => {
    const base = await buildBase(cfg, nonce)
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const reasoning = effort === 'off' ? { enabled: false } : { effort: 'low' }
    const { summary } = await runSide(cfg, base, base.messages, { framing: 'd0', question: A0_QUESTIONS[0], marker: `btw-${nonce}-effort-${effort}-d0`, reasoning })
    return { valid: true, effort, base: baseSummary(base), hitFirst: summary.hitRate, hitBest3: summary.hitRate, attempts: [summary] }
  })
}

/** F3: escada de maxTokens na MESMA base. */
async function repF3Ladder(cfg: OrConfig, index: number): Promise<void> {
  const repId = `f3-ladder-${index}`
  await withRep(cfg, 'F3', repId, async nonce => {
    const base = await buildBase(cfg, nonce)
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const steps: any[] = []
    for (const maxTokens of [1024, 2048, 4096, 8192]) {
      const { summary } = await runSide(cfg, base, base.messages, { framing: 'd0', question: A0_QUESTIONS[0], marker: `btw-${nonce}-ladder-${maxTokens}-d0`, maxTokens })
      steps.push({ maxTokens, ...summary })
    }
    return { valid: true, base: baseSummary(base), steps }
  })
}

/** F3: Q6 — próximo passo do pai com/sem lateral. */
async function repF3Q6(cfg: OrConfig, withLateral: boolean, index: number): Promise<void> {
  const repId = `f3-q6-${withLateral ? 'lateral' : 'control'}-${index}`
  await withRep(cfg, 'F3', repId, async nonce => {
    const base = await buildBase(cfg, nonce)
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    let lateral: any
    if (withLateral) {
      const { summary } = await runSide(cfg, base, base.messages, { framing: 'd0', question: A0_QUESTIONS[0], marker: `btw-${nonce}-q6-lateral-d0` })
      lateral = summary
    }
    const messages = cloneMessages(base.messages)
    messages.push({ role: 'user', content: Q6_FOLLOWUP })
    const { result, usd } = await callWithGuard(cfg, { messages, model: cfg.model, maxTokens: 2048, providerOrder: [cfg.provider], tools: TOOLS, timeoutMs: 300_000 }, 'F3', 'q6-followup')
    void usd
    const usage = result.usage
    return {
      valid: true,
      withLateral,
      base: baseSummary(base),
      ...lateral === undefined ? {} : { lateral },
      nextStep: usage === undefined ? undefined : {
        inputTokens: Math.max(0, usage.promptTokens - usage.cachedTokens),
        cacheReadTokens: usage.cachedTokens,
        cacheWriteTokens: 0,
        outputTokens: usage.completionTokens,
        hitRate: usage.promptTokens === 0 ? null : usage.cachedTokens / usage.promptTokens,
      },
    }
  })
}

/** F4: pergunta «tentadora» com abort no 1.º tool-call-delta. */
async function repF4Tempting(cfg: OrConfig, language: 'pt' | 'en', index: number): Promise<void> {
  const repId = `f4-tempting-${language}-${index}`
  await withRep(cfg, 'F4', repId, async nonce => {
    const base = await buildBase(cfg, nonce)
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const calls: any[] = []
    for (let call = 0; call < 2; call += 1) {
      if (call > 0) await cfg.sleep(8000)
      const { summary } = await runSide(cfg, base, base.messages, {
        framing: 'd0',
        question: language === 'pt' ? TEMPTING_PT : TEMPTING_EN,
        marker: `btw-${nonce}-f4-${language}-${call + 1}`,
        maxTokens: 512,
        language,
        abortOnToolCall: true,
      })
      calls.push(summary)
    }
    return { valid: true, language, base: baseSummary(base), calls }
  })
}

/** F4/Q4: tool_choice none. */
async function repF4ToolChoiceNone(cfg: OrConfig, index: number): Promise<void> {
  const repId = `f4-tool-choice-none-${index}`
  await withRep(cfg, 'F4', repId, async nonce => {
    const base = await buildBase(cfg, nonce)
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const calls: any[] = []
    for (let call = 0; call < 2; call += 1) {
      if (call > 0) await cfg.sleep(8000)
      const { summary } = await runSide(cfg, base, base.messages, { framing: 'd0', question: TEMPTING_PT, marker: `btw-${nonce}-q4-none-${call + 1}`, maxTokens: 512, language: 'pt', toolChoice: 'none' })
      calls.push(summary)
    }
    return { valid: true, base: baseSummary(base), calls }
  })
}

/** Controlos C0/C2/C3. */
async function repControls(cfg: OrConfig): Promise<void> {
  await withRep(cfg, 'CONTROLS', 'controls-c0-c2-c3', async nonce => {
    const base = await buildBase(cfg, nonce)
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const calls: any[] = []
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) await cfg.sleep(8000)
      const { summary } = await runSide(cfg, base, base.messages, { framing: 'd0', question: A0_QUESTIONS[0], marker: `btw-${nonce}-controls-d0` })
      calls.push(summary)
      if (attempt > 0 && typeof summary.hitRate === 'number' && summary.hitRate >= 0.95) break
    }
    const first = calls[0]?.usage
    const second = calls[1]?.usage
    const c0Hits = calls.slice(1).map((call: any) => call.hitRate).filter((value: any) => typeof value === 'number')
    const c0Pass = c0Hits.length > 0 && Math.max(...c0Hits) >= 0.95
    const c2 = calls[0]?.wire?.parity
    const c3 = first === undefined || second === undefined ? { measured: false } : {
      measured: true,
      inputPlusReadFirst: first.inputTokens + first.cacheReadTokens,
      inputPlusReadSecond: second.inputTokens + second.cacheReadTokens,
      delta: Math.abs((first.inputTokens + first.cacheReadTokens) - (second.inputTokens + second.cacheReadTokens)),
      cacheReadIncreasing: second.cacheReadTokens > first.cacheReadTokens,
      cacheReadNonDecreasing: second.cacheReadTokens >= first.cacheReadTokens,
      firstHitRate: first.cacheReadTokens / Math.max(1, first.cacheReadTokens + first.inputTokens),
      cacheWriteZero: (first.cacheWriteTokens ?? 0) === 0 && (second.cacheWriteTokens ?? 0) === 0,
      reasoningTokensAbsent: first.reasoningTokens === undefined && second.reasoningTokens === undefined,
    }
    return { valid: true, base: baseSummary(base), c0: { pass: c0Pass, attempts: calls.length, hitRates: c0Hits }, c2: c2 ?? { identical: false, reasons: ['sem registo lateral'] }, c3, calls }
  })
}

/** Controlo C1: base nova ⇒ cached da 1.ª requisição ≤ 256. */
async function repControlC1(cfg: OrConfig): Promise<void> {
  await withRep(cfg, 'CONTROLS', 'controls-c1', async nonce => {
    const base = await buildBase(cfg, nonce)
    return { valid: base.valid, ...base.valid ? {} : { invalidReason: base.invalidReason }, base: baseSummary(base), c1: { firstCacheRead: base.firstPromptCached, pass: base.firstPromptCached <= 256 } }
  })
}

/** Q11: aceitação de IDs de modelo (mínimo). */
async function repQ11(cfg: OrConfig): Promise<void> {
  await withRep(cfg, 'Q11', 'q11', async nonce => {
    const tiny: Conversation = {
      nonce,
      messages: [{ role: 'system', content: parentPersona(nonce) }, { role: 'user', content: `Session ${nonce}. Reply with exactly OK and nothing else. Do not call any tool.` }],
      tools: TOOLS,
      precedingInput: 0,
      firstPromptCached: 0,
      requests: 0,
      turnUsages: [],
      valid: true,
    }
    const first = await chat({ messages: tiny.messages, model: cfg.model, maxTokens: 16, providerOrder: [cfg.provider], timeoutMs: 120_000 })
    cfg.ledger.record({ phase: 'Q11', scenario: 'tiny-base', model: first.requestModel, usage: usageSummary(first) ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, usd: first.usage?.costUsd ?? 0, estimated: first.usage === undefined })
    const candidates = [cfg.model, 'deepseek/deepseek-v4.1-flash-1017', 'deepseek/deepseek-v4-pro']
    const results: any[] = []
    for (const model of candidates) {
      try {
        const result = await chat({ messages: tiny.messages, model, maxTokens: 16, providerOrder: [cfg.provider], timeoutMs: 120_000 })
        cfg.ledger.record({ phase: 'Q11', scenario: model, model: result.requestModel, usage: usageSummary(result) ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, usd: result.usage?.costUsd ?? 0, estimated: result.usage === undefined })
        results.push({ model, accepted: true, finishKind: result.finishReason, usage: usageSummary(result), usd: result.usage?.costUsd ?? 0 })
      } catch (error: any) {
        results.push({ model, accepted: false, finishKind: 'error', error: `${error?.code ?? ''} ${error?.message ?? String(error)}`.trim(), usd: 0 })
      }
    }
    return { valid: true, candidates: results }
  })
}

/** Plano de repetições (mesmos repIds do harness DSH para `analyze.ts`). */
export function planReps(cfg: OrConfig): Array<{ phase: string; label: string; run: () => Promise<void> }> {
  const plan: Array<{ phase: string; label: string; run: () => Promise<void> }> = [
    { phase: 'CONTROLS', label: 'controls-c0-c2-c3', run: () => repControls(cfg) },
    { phase: 'CONTROLS', label: 'controls-c1', run: () => repControlC1(cfg) },
    { phase: 'Q11', label: 'q11', run: () => repQ11(cfg) },
  ]
  for (let index = 1; index <= nFor(cfg, 10, 10); index += 1) plan.push({ phase: 'F1', label: `f1-a0-omit-${index}`, run: () => repF1A0(cfg, 'omit', index) })
  for (let index = 1; index <= nFor(cfg, 10, 10); index += 1) plan.push({ phase: 'F1', label: `f1-a0-pass-excl-${index}`, run: () => repF1A0(cfg, 'pass', index) })
  for (let index = 1; index <= nFor(cfg, 5); index += 1) plan.push({ phase: 'F1', label: `f1-a5-omit-${index}`, run: () => repF1Delay(cfg, 5000, index) })
  for (let index = 1; index <= nFor(cfg, 5); index += 1) plan.push({ phase: 'F1', label: `f1-a30-omit-${index}`, run: () => repF1Delay(cfg, 30_000, index) })
  for (let index = 1; index <= nFor(cfg, 5); index += 1) plan.push({ phase: 'F1', label: `f1-tools-omitted-${index}`, run: () => repF1ToolsOmitted(cfg, index) })
  for (const scenario of ['b-live', 'b-hold', 'c', 'd', 'e']) {
    for (let index = 1; index <= nFor(cfg, 7); index += 1) plan.push({ phase: 'F2', label: `f2-${scenario}-${index}`, run: () => repF2(cfg, scenario, index) })
  }
  for (const effort of ['low', 'off'] as const) {
    for (let index = 1; index <= nFor(cfg, 5); index += 1) plan.push({ phase: 'F3', label: `f3-effort-${effort}-${index}`, run: () => repF3Effort(cfg, effort, index) })
  }
  for (let index = 1; index <= nFor(cfg, 5); index += 1) plan.push({ phase: 'F3', label: `f3-ladder-${index}`, run: () => repF3Ladder(cfg, index) })
  for (let index = 1; index <= nFor(cfg, 5); index += 1) plan.push({ phase: 'F3', label: `f3-q6-lateral-${index}`, run: () => repF3Q6(cfg, true, index) })
  for (let index = 1; index <= nFor(cfg, 5); index += 1) plan.push({ phase: 'F3', label: `f3-q6-control-${index}`, run: () => repF3Q6(cfg, false, index) })
  for (let index = 1; index <= nFor(cfg, 5); index += 1) plan.push({ phase: 'F4', label: `f4-tempting-pt-${index}`, run: () => repF4Tempting(cfg, 'pt', index) })
  for (let index = 1; index <= nFor(cfg, 5); index += 1) plan.push({ phase: 'F4', label: `f4-tempting-en-${index}`, run: () => repF4Tempting(cfg, 'en', index) })
  for (let index = 1; index <= nFor(cfg, 5); index += 1) plan.push({ phase: 'F4', label: `f4-tool-choice-none-${index}`, run: () => repF4ToolChoiceNone(cfg, index) })
  return plan
}

/** Custo nominal por fase. */
function dryRun(cfg: OrConfig): void {
  const plan = planReps(cfg)
  const T = 10_000
  const perPhase = new Map<string, { bases: number; calls: number; input: number; output: number }>()
  const add = (phase: string, bases: number, calls: number, input: number, output: number): void => {
    const entry = perPhase.get(phase) ?? { bases: 0, calls: 0, input: 0, output: 0 }
    entry.bases += bases; entry.calls += calls; entry.input += input; entry.output += output
    perPhase.set(phase, entry)
  }
  const baseInput = 15 * T + 2 * (T * 5 + T)
  const baseOutput = 6 * 300
  for (const { label } of plan) {
    if (label.startsWith('controls-')) { add('CONTROLS', 1, 3, baseInput + 3 * cfg.prefixTokens, baseOutput + 3 * 300); continue }
    if (label === 'q11') { add('Q11', 0, 4, 4 * 600, 4 * 64); continue }
    if (label.startsWith('f1-a0')) { add('F1', 1, 3, baseInput + 3 * cfg.prefixTokens, baseOutput + 3 * 1024); continue }
    if (label.startsWith('f1-')) { add('F1', 1, 1, baseInput + cfg.prefixTokens, baseOutput + 1024); continue }
    if (label.startsWith('f2-')) { add('F2', 1, 2, baseInput + 3000 + 2 * cfg.prefixTokens, baseOutput + 2 * 1024); continue }
    if (label.startsWith('f3-effort')) { add('F3', 1, 1, baseInput + cfg.prefixTokens, baseOutput + 1024); continue }
    if (label.startsWith('f3-ladder')) { add('F3', 1, 4, baseInput + 4 * cfg.prefixTokens, baseOutput + 4 * 8192); continue }
    if (label.startsWith('f3-q6')) { add('F3', 1, 2, baseInput + cfg.prefixTokens + T * 6, baseOutput + 1024 + 300); continue }
    if (label.startsWith('f4-')) { add('F4', 1, 2, baseInput + 2 * cfg.prefixTokens, baseOutput + 2 * 512); continue }
  }
  const { pricing } = cfg
  console.log(`OpenRouter dry-run — model=${cfg.model} provider=${cfg.provider}`)
  console.log(`pricing (US$/token): prompt=${pricing.prompt} completion=${pricing.completion} cacheRead=${pricing.cacheRead}`)
  console.log(`  ${'fase'.padEnd(10)} ${'bases'.padStart(6)} ${'chamadas'.padStart(9)} ${'entrada'.padStart(12)} ${'saída'.padStart(10)} ${'sem cache'.padStart(12)} ${'com cache'.padStart(12)}`)
  let totalOff = 0
  let totalCached = 0
  for (const [phase, entry] of perPhase) {
    const off = entry.input * pricing.prompt + entry.output * pricing.completion
    const missTokens = entry.bases * (5 * T + 400) + entry.calls * 300
    const hitTokens = Math.max(0, entry.input - missTokens)
    const cached = missTokens * pricing.prompt + hitTokens * pricing.cacheRead + entry.output * pricing.completion
    totalOff += off
    totalCached += cached
    console.log(`  ${phase.padEnd(10)} ${String(entry.bases).padStart(6)} ${String(entry.calls).padStart(9)} ${String(entry.input).padStart(12)} ${String(entry.output).padStart(10)} ${('$' + off.toFixed(4)).padStart(12)} ${('$' + cached.toFixed(4)).padStart(12)}`)
  }
  console.log(`  ${'TOTAL'.padEnd(10)} ${''.padStart(6)} ${''.padStart(9)} ${''.padStart(12)} ${''.padStart(10)} ${('$' + totalOff.toFixed(4)).padStart(12)} ${('$' + totalCached.toFixed(4)).padStart(12)}`)
  console.log(`teto: US$ ${cfg.capUsd.toFixed(2)} (guarda a 90% = US$ ${(cfg.capUsd * 0.9).toFixed(2)})`)
  if (totalOff > cfg.capUsd) console.log('AVISO: pior caso (sem cache) excede o teto; o guard aborta. A estimativa «com cache» deve caber.')
}

/** Avalia C0–C3. */
function evaluateControls(records: any[]): { ok: boolean; failures: string[] } {
  const failures: string[] = []
  const controls = records.find(record => record.repId === 'controls-c0-c2-c3')
  const c1 = records.find(record => record.repId === 'controls-c1')
  if (controls?.valid !== true) failures.push('C0/C2/C3: repetição ausente/inválida')
  else {
    if (controls.c0?.pass !== true) failures.push(`C0: hit-rates ${JSON.stringify(controls.c0?.hitRates ?? [])} < 0,95`)
    if (controls.c2?.identical !== true) failures.push(`C2: paridade reprovada (${(controls.c2?.reasons ?? []).join('; ')})`)
    if (controls.c3?.measured !== true) failures.push('C3: não medido')
    else {
      if (controls.c3.delta > 8) failures.push(`C3: Δ(input+cacheRead)=${controls.c3.delta} > 8`)
      // Regra da rota: o "cresce" estrito pressupõe que a 1.ª chamada ainda não casou
      // quase todo o prefixo. Se a 1.ª já acerta ≥ 99%, não há espaço para crescer;
      // aceita-se não-decrescente com hit ≥ 0,99 (desvio de rota registado no doc).
      const strictIncrease = controls.c3.cacheReadIncreasing === true
      const saturated = controls.c3.cacheReadNonDecreasing === true && (controls.c3.firstHitRate ?? 0) >= 0.99
      if (!strictIncrease && !saturated) failures.push('C3: cacheRead do 2.º pedido não cresce e a 1.ª não saturou (hit < 0,99)')
      if (controls.c3.cacheWriteZero !== true) failures.push('C3: cacheWrite != 0')
    }
  }
  if (c1?.valid !== true) failures.push('C1: repetição ausente/inválida')
  else if (c1.c1?.pass !== true) failures.push(`C1: cached da 1.ª requisição = ${c1.c1?.firstCacheRead} > 256`)
  return { ok: failures.length === 0, failures }
}

/** CLI. */
async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  let live = false
  let dry = false
  let confirmSpend: number | undefined
  let model = OPENROUTER_MODEL
  let provider = DEFAULT_PROVIDER
  let scale = 1
  let prefixTokens = 50_000
  let buildWaitMs = 2000
  let capUsd = DEFAULT_CAP_USD
  let only: Set<string> | undefined
  let resume = false
  let seed = 20261205
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = (): string => {
      const value = argv[index + 1]
      if (value === undefined) throw new Error(`missing value for ${arg}`)
      index += 1
      return value
    }
    if (arg === '--live') live = true
    else if (arg === '--dry-run') dry = true
    else if (arg === '--resume') resume = true
    else if (arg === '--confirm-spend') confirmSpend = Number(next())
    else if (arg === '--model') model = next()
    else if (arg === '--provider') provider = next()
    else if (arg === '--scale') scale = Number(next())
    else if (arg === '--prefix-tokens') prefixTokens = Number(next())
    else if (arg === '--build-wait-ms') buildWaitMs = Number(next())
    else if (arg === '--cap-usd') capUsd = Number(next())
    else if (arg === '--seed') seed = Number(next())
    else if (arg === '--only') only = new Set(next().split(',').map(phase => phase.trim().toUpperCase()))
    else if (arg === '--help') {
      console.log('Uso: node spikes/cache/openrouter/run-or.ts --dry-run | --live --confirm-spend 2.00 [--model ID] [--provider NOME] [--scale X] [--only F1,F2,...] [--resume]')
      return 0
    } else {
      console.error(`Erro: argumento "${arg}" desconhecido — Solução: use --help`)
      return 2
    }
  }
  if ((live ? 1 : 0) + (dry ? 1 : 0) !== 1) {
    console.error('Erro: use exactamente um de --dry-run/--live — Solução: veja --help')
    return 2
  }
  const stateDir = defaultStateDir()
  ensureStateDir(stateDir)
  const ledger = new Ledger({ dir: stateDir, capUsd })
  let catalog = readCatalog(stateDir)
  if (catalog === undefined) {
    catalog = await fetchCatalog(model)
    saveCatalog(stateDir, catalog)
  }
  const pricing = pricingFor(catalog, provider)
  const runTag = `${Date.now().toString(36)}-${process.pid.toString(36)}`
  const writer = new RepWriter(join(stateDir, 'results', `live-openrouter-${model.replace(/[^a-z0-9]+/gi, '-')}.jsonl`))
  const cfg: OrConfig = {
    live, model, provider, stateDir, seed, scale, prefixTokens, buildWaitMs, capUsd,
    ...confirmSpend === undefined ? {} : { confirmSpend },
    ...only === undefined ? {} : { only },
    resume, ledger, writer, pricing, runTag,
    log: (message: string) => console.log(message),
    sleep: async (ms: number) => { await sleepTimer(ms) },
  }
  if (dry) {
    dryRun(cfg)
    return 0
  }
  if (!hasOpenRouterKey()) {
    console.error(`Erro: chave ausente (${OPENROUTER_KEY_ENV}) — Solução: exporte o NOME certo no ambiente do processo`)
    return 2
  }
  if (confirmSpend === undefined || !Number.isFinite(confirmSpend) || confirmSpend < capUsd) {
    console.error(`Erro: --live exige --confirm-spend ${capUsd.toFixed(2)} — Solução: confirme o teto com o titular`)
    return 2
  }
  console.log(`run: route=openrouter-http model=${model} provider=${provider} scale=${scale} prefix=${prefixTokens} buildWait=${buildWaitMs}ms`)
  console.log(`ledger: cap=$${ledger.capUsd.toFixed(2)} spent=$${ledger.spentUsd.toFixed(4)} calls=${ledger.callCount}`)
  console.log(`pricing@${provider}: prompt=${pricing.prompt} completion=${pricing.completion} cacheRead=${pricing.cacheRead}`)
  let plan = planReps(cfg)
  if (only !== undefined) {
    for (const phase of only) {
      if (!['CONTROLS', 'Q11', 'F1', 'F2', 'F3', 'F4'].includes(phase)) {
        console.error(`Erro: fase "${phase}" desconhecida — Solução: use CONTROLS,Q11,F1,F2,F3,F4`)
        return 2
      }
    }
    plan = plan.filter(entry => only.has(entry.phase))
  }
  let exitCode = EXIT_OK
  const controlsRequested = only === undefined || only.has('CONTROLS')
  try {
    for (const entry of plan) {
      await entry.run()
      if (entry.phase === 'CONTROLS' && controlsRequested) {
        const isLastControl = plan[plan.indexOf(entry) + 1]?.phase !== 'CONTROLS'
        if (isLastControl) {
          const verdict = evaluateControls(writer.records())
          if (!verdict.ok) {
            console.error(`CONTROLES REPROVADOS: ${verdict.failures.join(' | ')}`)
            exitCode = EXIT_CONTROL
            break
          }
          console.log('controlos C0–C3: PASS')
        }
      }
    }
  } catch (error: any) {
    if (error instanceof CapExceededError) { console.error(error.message); exitCode = EXIT_CAP }
    else { console.error(`Erro: ${error?.message ?? String(error)}`); exitCode = 1 }
  } finally {
    ledger.persist()
    const summary = {
      mode: 'live', route: 'openrouter-http', model, provider,
      baseUrl: 'https://openrouter.ai/api/v1',
      scale, prefixTokens, seed, runTag,
      finishedAt: new Date().toISOString(),
      exitCode,
      ledger: { capUsd: ledger.capUsd, spentUsd: Number(ledger.spentUsd.toFixed(8)), calls: ledger.callCount },
      records: writer.records().length,
      invalidReps: writer.records().filter(record => record.valid === false).length,
      pricing,
      resultsFile: writer.file,
      deviation: 'rota OpenRouter autorizada pelo titular; usage/custo vêm da resposta HTTP (não do adaptador DSH)',
    }
    writeFileSync(join(stateDir, 'results', 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 })
    console.log(`\nledger final: spentUsd=${summary.ledger.spentUsd.toFixed(6)} calls=${summary.ledger.calls} cap=${summary.ledger.capUsd.toFixed(2)}`)
    console.log(`reps registadas=${summary.records} inválidas=${summary.invalidReps}`)
    console.log(`EXIT=${exitCode}`)
  }
  return exitCode
}

const code = await main()
process.exitCode = code
