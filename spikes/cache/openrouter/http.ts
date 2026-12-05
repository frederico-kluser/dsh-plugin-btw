/**
 * Cliente HTTP mínimo para a rota OpenRouter (desvio de rota autorizado pelo
 * titular na retomada da F0-09; ver `docs/spikes/cache-viability.md`).
 *
 * Porquê HTTP direto e não o adaptador `@deepseek-ai/dsh-llm-pi-ai`:
 * - o modelo `deepseek/deepseek-v4.1-flash` é servido por **33 provedores
 *   terceiros** no OpenRouter (Baidu, Wafer, Alibaba, …; a DeepSeek oficial não
 *   está na lista). Sem *pin* de provedor o roteamento muda entre pedidos e a
 *   cache (que é local ao provedor) é ruído; o pin `provider.order` só existe no
 *   corpo HTTP e a config do pi-ai não o expõe;
 * - o custo real (`usage.cost`/`cost_details`) só vem no corpo da resposta, e o
 *   `TokenUsage` do DSH não carrega custo.
 *
 * O `usage` mapeado aqui é o **do provedor via OpenRouter** (não o do adaptador
 * DSH): `cached_tokens = cacheRead`; `input (miss) = prompt_tokens − cached`;
 * `hit-rate = cached / prompt_tokens`. Documentado no spike.
 *
 * Segurança: a chave vem só de `OPENROUTER_API_KEY` no ambiente do processo
 * (allowlist); nunca é impressa nem gravada. Nenhuma resposta é persistida.
 */

import { createHash } from 'node:crypto'

/** Endpoint base do OpenRouter. */
export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'

/** Modelo principal da rota real (ID verificado disponível pelo titular). */
export const OPENROUTER_MODEL = 'deepseek/deepseek-v4.1-flash'

/** Nome da variável da chave (só presença; o valor nunca sai do processo). */
export const OPENROUTER_KEY_ENV = 'OPENROUTER_API_KEY'

/** SHA-256 truncado a 12 hex. */
export function sha12(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return createHash('sha256').update(text ?? '').digest('hex').slice(0, 12)
}

/** Mensagem no formato OpenAI chat-completions. */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: ToolCall[]
  tool_call_id?: string
  name?: string
}

/** Tool call emitido pelo modelo (formato OpenAI). */
export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

/** Definição de ferramenta no formato OpenAI. */
export interface ToolSpec {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

/** Uso devolvido pelo OpenRouter (campos relevantes). */
export interface ProviderUsage {
  readonly promptTokens: number
  readonly completionTokens: number
  readonly cachedTokens: number
  readonly reasoningTokens: number
  readonly costUsd: number
  readonly costDetails?: Record<string, unknown>
}

/** Resultado de uma chamada de chat. */
export interface ChatResult {
  readonly text: string
  readonly toolCalls: ToolCall[]
  readonly finishReason: string
  readonly usage?: ProviderUsage
  readonly ttfbMs: number
  readonly totalMs: number
  readonly aborted: boolean
  readonly timedOut: boolean
  readonly toolCallAttempted: boolean
  readonly firstToolCallMs?: number
  readonly outputChars: number
  readonly requestBytes: number
  readonly systemSha?: string
  readonly toolsSha?: string
  readonly messageShas: readonly string[]
  readonly requestModel: string
  readonly providerOrder: readonly string[]
  readonly status: number
}

/** Erro HTTP do OpenRouter (mensagem sem corpo/segredos). */
export class OpenRouterError extends Error {
  readonly status: number
  readonly code: string
  constructor(message: string, status: number, code = 'HTTP') {
    super(message)
    this.name = 'OpenRouterError'
    this.status = status
    this.code = code
  }
}

/** Cabeçalhos da rota (a chave vem do ambiente; nunca é registada). */
function headers(): Record<string, string> {
  const key = process.env[OPENROUTER_KEY_ENV]
  if (key === undefined || key.length === 0) {
    throw new OpenRouterError(`missing credential ${OPENROUTER_KEY_ENV}`, 0, 'MISSING_CREDENTIAL')
  }
  return {
    authorization: `Bearer ${key}`,
    'content-type': 'application/json',
    // Identificação recomendada pelo OpenRouter (atribuição, não segredo).
    'http-referer': 'https://github.com/frederico-kluser/dsh-plugin-btw',
    'x-title': 'dsh-plugin-btw F0-09 cache spike',
  }
}

/** Factos redigidos de um corpo de pedido (sem conteúdo). */
function requestFacts(body: any): Pick<ChatResult, 'requestBytes' | 'systemSha' | 'toolsSha' | 'messageShas'> {
  const messages = Array.isArray(body.messages) ? body.messages : []
  const system = messages.find((message: any) => message?.role === 'system')
  return {
    requestBytes: Buffer.byteLength(JSON.stringify(body), 'utf8'),
    ...system === undefined ? {} : { systemSha: sha12(system.content ?? '') },
    ...Array.isArray(body.tools) && body.tools.length > 0 ? { toolsSha: sha12(body.tools) } : {},
    messageShas: messages.map((message: any) => sha12(message)),
  }
}

/** Opções de UMA chamada. */
export interface ChatOptions {
  readonly messages: readonly ChatMessage[]
  readonly model?: string
  readonly maxTokens: number
  readonly tools?: readonly ToolSpec[]
  readonly toolChoice?: 'auto' | 'none'
  /** Pin de provedor do OpenRouter (a cache é local ao provedor). */
  readonly providerOrder?: readonly string[]
  /** Análogo da afinidade de sessão (campo `user` do OpenRouter); Q5. */
  readonly user?: string
  readonly reasoning?: Record<string, unknown>
  readonly temperature?: number
  readonly signal?: AbortSignal
  /** Aborta ao 1.º delta de tool-call (ADR-05). */
  readonly abortOnToolCall?: boolean
  /** Callback no 1.º delta (b-live: dispara o par D0×D1 no 1.º chunk). */
  readonly onFirstDelta?: () => void
  readonly timeoutMs?: number
}

/**
 * Despacha um chat completion em streaming e consome o SSE até ao fim.
 * Nunca grava corpo; só agrega texto/usage/contadores.
 */
export async function chat(options: ChatOptions): Promise<ChatResult> {
  const model = options.model ?? OPENROUTER_MODEL
  const providerOrder = options.providerOrder ?? []
  const body: Record<string, unknown> = {
    model,
    messages: options.messages,
    stream: true,
    stream_options: { include_usage: true },
    // OpenRouter: devolve o custo real em usage.cost/cost_details.
    usage: { include: true },
    max_tokens: options.maxTokens,
    ...options.tools === undefined || options.tools.length === 0 ? {} : { tools: options.tools },
    ...options.toolChoice === undefined ? {} : { tool_choice: options.toolChoice },
    ...options.providerOrder === undefined || options.providerOrder.length === 0
      ? {}
      : { provider: { order: [...options.providerOrder], allow_fallbacks: false } },
    ...options.user === undefined ? {} : { user: options.user },
    ...options.reasoning === undefined ? {} : { reasoning: options.reasoning },
    ...options.temperature === undefined ? {} : { temperature: options.temperature },
  }
  const payload = JSON.stringify(body)
  const facts = requestFacts(body)

  const controller = new AbortController()
  const outer = options.signal
  const signal = outer === undefined ? controller.signal : AbortSignal.any([outer, controller.signal])
  const timeout = options.timeoutMs === undefined
    ? undefined
    : setTimeout(() => controller.abort(), options.timeoutMs)

  const started = performance.now()
  let ttfbMs = -1
  let status = 0
  let timedOut = false
  let aborted = false
  let text = ''
  let outputChars = 0
  const toolCalls = new Map<number, { id: string; name: string; arguments: string }>()
  let finishReason = 'none'
  let toolCallAttempted = false
  let firstToolCallMs: number | undefined
  let usage: ProviderUsage | undefined
  let firstDeltaSeen = false

  try {
    const response = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
      method: 'POST', headers: headers(), body: payload, signal,
    })
    status = response.status
    if (!response.ok) {
      // Corpo do erro é descartado sem o imprimir (pode ecoar detalhes).
      throw new OpenRouterError(`OpenRouter answered HTTP ${response.status}`, response.status)
    }
    if (response.body === null) throw new OpenRouterError('OpenRouter returned no body', 200, 'EMPTY_BODY')

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let done = false
    while (!done) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += decoder.decode(chunk.value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') { done = true; break }
        let event: any
        try { event = JSON.parse(data) } catch { continue }
        if (ttfbMs < 0) ttfbMs = performance.now() - started
        if (!firstDeltaSeen && Array.isArray(event.choices) && event.choices.length > 0) {
          firstDeltaSeen = true
          options.onFirstDelta?.()
        }
        if (event.usage !== undefined && event.usage !== null) usage = mapUsage(event.usage)
        const choice = Array.isArray(event.choices) ? event.choices[0] : undefined
        if (choice === undefined) continue
        const delta = choice.delta ?? {}
        if (typeof delta.content === 'string' && delta.content.length > 0) {
          text += delta.content
          outputChars += delta.content.length
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const call of delta.tool_calls) {
            const index = Number.isInteger(call.index) ? call.index : 0
            const current = toolCalls.get(index) ?? { id: '', name: '', arguments: '' }
            if (typeof call.id === 'string' && call.id.length > 0) current.id = call.id
            if (typeof call.function?.name === 'string' && call.function.name.length > 0) current.name = call.function.name
            if (typeof call.function?.arguments === 'string') current.arguments += call.function.arguments
            toolCalls.set(index, current)
            if (!toolCallAttempted) {
              toolCallAttempted = true
              firstToolCallMs = performance.now() - started
            }
          }
          if (options.abortOnToolCall === true) { aborted = true; controller.abort(); done = true; break }
        }
        if (typeof choice.finish_reason === 'string' && choice.finish_reason.length > 0) finishReason = choice.finish_reason
      }
    }
    try { await reader.cancel() } catch { /* já fechado */ }
  } catch (error: any) {
    const abortedBySignal = options.signal?.aborted === true || controller.signal.aborted
    if (options.abortOnToolCall === true && toolCallAttempted) {
      aborted = true
    } else if (timeout !== undefined && abortedBySignal && options.timeoutMs !== undefined) {
      timedOut = true
    } else if (abortedBySignal) {
      aborted = true
    } else {
      throw error
    }
  } finally {
    if (timeout !== undefined) clearTimeout(timeout)
  }

  return {
    text,
    toolCalls: [...toolCalls.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => ({
      id: call.id,
      type: 'function',
      function: { name: call.name, arguments: call.arguments },
    })),
    finishReason: aborted ? (finishReason === 'none' ? 'aborted' : finishReason) : timedOut ? 'timeout' : finishReason,
    ...usage === undefined ? {} : { usage },
    ttfbMs,
    totalMs: performance.now() - started,
    aborted,
    timedOut,
    toolCallAttempted,
    ...firstToolCallMs === undefined ? {} : { firstToolCallMs },
    outputChars,
    requestModel: model,
    providerOrder,
    status,
    ...facts,
  }
}

/** Mapeia o `usage` do OpenRouter para o subconjunto usado pelo spike. */
function mapUsage(raw: any): ProviderUsage {
  const count = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
  const details = raw?.prompt_tokens_details ?? {}
  const completionDetails = raw?.completion_tokens_details ?? {}
  const cost = typeof raw?.cost === 'number' && Number.isFinite(raw.cost) ? raw.cost : 0
  const costDetails = raw?.cost_details
  return {
    promptTokens: count(raw?.prompt_tokens),
    completionTokens: count(raw?.completion_tokens),
    cachedTokens: count(details?.cached_tokens),
    reasoningTokens: count(completionDetails?.reasoning_tokens),
    costUsd: cost,
    ...typeof costDetails === 'object' && costDetails !== null ? { costDetails: costDetails as Record<string, unknown> } : {},
  }
}

/** Fetch JSON simples (catálogo de modelos e pricing, público). */
export async function fetchJson(url: string): Promise<any> {
  const response = await fetch(url, { headers: { accept: 'application/json' } })
  if (!response.ok) throw new OpenRouterError(`${url} answered HTTP ${response.status}`, response.status)
  return response.json()
}

/** Verifica PRESENÇA da chave (nunca imprime o valor). */
export function hasOpenRouterKey(): boolean {
  const key = process.env[OPENROUTER_KEY_ENV]
  return key !== undefined && key.length > 0
}
