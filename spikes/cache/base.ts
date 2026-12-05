/**
 * Base experimental do F0-09: conversa do pai com ≥ 50.000 tokens montada por
 * TURNOS REAIS (PASSO 2/«Entradas» do ROADMAP).
 *
 * Protocolo (idêntico ao que a F1-10 consome):
 * - persona do sistema com o nonce NO INÍCIO (`personaPrefix`);
 * - T turnos de utilizador de ~10K tokens de texto pseudoaleatório (PRNG com
 *   seed), cada um iniciado pelo nonce do turno, respostas curtas («OK») com
 *   `maxTokens` do pai ≈ 2048;
 * - mais 1 turno com a ferramenta `lookup` (2 requisições);
 * - se `precedingInput` < alvo, acrescenta um turno de preenchimento (PASSO 2).
 *
 * Cada base é uma SESSÃO nova no Host; o nonce único por repetição garante que
 * nenhuma base herda prefixo de outra (controlo C1).
 */

import { worstCaseUsd } from './cost.ts'
import { observerRecords } from './redact.ts'

/** PRNG mulberry32 determinístico (mesma cópia canónica de `test/helpers/gen-history.ts`). */
export function mulberry32(seed: number): () => number {
  let a = seed | 0
  return () => {
    a |= 0
    a = a + 0x6D2B79F5 | 0
    let t = Math.imul(a ^ a >>> 15, 1 | a)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}

/** Tokens aproximados por caractere do texto sintético (calibrado no Mac). */
const CHARS_PER_TOKEN = 4.0

/** Vocabulário curto e estável (tokenização realista, sem símbolos exóticos). */
const WORDS = [
  'alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet',
  'kilo', 'lima', 'mike', 'november', 'oscar', 'papa', 'quebec', 'romeo', 'sierra', 'tango',
  'uniform', 'victor', 'whiskey', 'xray', 'yankee', 'zulu', 'archive', 'buffer', 'cache', 'delta',
  'engine', 'fabric', 'gateway', 'harbor', 'island', 'journal', 'kernel', 'ledger', 'module',
  'network', 'object', 'packet', 'quota', 'router', 'socket', 'thread', 'unit', 'vector', 'window',
  'yellow', 'zebra', 'anchor', 'bridge', 'canvas', 'domain', 'ember', 'forest', 'glacier', 'hollow',
  'impact', 'jungle', 'kettle', 'ladder', 'magnet', 'nectar', 'orbit', 'plasma', 'quartz', 'radar',
  'signal', 'timber', 'ultra', 'vapor', 'wagon', 'xenon', 'yield', 'zenith', 'atlas', 'beacon',
  'cobalt', 'dynamo', 'eagle', 'fossil', 'granite', 'hazel', 'ivory', 'jasper', 'krypton', 'lunar',
  'marble', 'nickel', 'onyx', 'pearl', 'raven', 'slate', 'topaz', 'umber', 'violet', 'walnut',
]

/** Mediana de uma lista numérica (0 itens ⇒ NaN). */
export function median(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Percentil (nearest-rank) de uma lista numérica. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[rank]
}

/** Texto pseudoaleatório determinístico com ~`tokens * CHARS_PER_TOKEN` caracteres. */
export function pseudoText(seed: number, chars: number): string {
  const rand = mulberry32(seed)
  const lines: string[] = []
  let length = 0
  while (length < chars) {
    const wordsInLine = 8 + Math.floor(rand() * 6)
    const words: string[] = []
    for (let index = 0; index < wordsInLine; index += 1) words.push(WORDS[Math.floor(rand() * WORDS.length)])
    const line = `${words.join(' ')}.`
    lines.push(line)
    length += line.length + 1
  }
  return lines.join('\n')
}

/** Nonce curto e único por base/repetição (hex do gerador semeado). */
export function makeNonce(seed: number, label: string): string {
  const rand = mulberry32(seed)
  const hex = (): string => Math.floor(rand() * 0xffff_ffff).toString(16).padStart(8, '0')
  return `${label}-${hex()}${hex().slice(0, 4)}`
}

/** Persona do sistema com o nonce NO INÍCIO (PASSO 2). */
export function personaPrefix(nonce: string): string {
  return `You are a terse assistant inside an automated prompt-cache measurement harness. `
    + `Measurement nonce: ${nonce}. `
    + 'Follow every instruction literally and exactly. '
    + 'When asked to reply with a word, reply with exactly that word and nothing else. '
    + 'When asked to call a tool, call exactly the tool named and nothing else. '
    + 'Never call a tool unless the message explicitly asks for one.'
}

/** Texto de um turno de preenchimento (~10K tokens) iniciado pelo nonce. */
export function turnText(options: { nonce: string; turn: number; seed: number; tokens: number }): string {
  const header = `Note ${options.turn} of session ${options.nonce}. Reference ${options.nonce}-t${options.turn}. `
  const body = pseudoText(options.seed + options.turn * 7919, Math.round(options.tokens * CHARS_PER_TOKEN))
  return `${header}\n${body}\n\nEnd of note. Reply with exactly OK and nothing else. Do not call any tool.`
}

/** Espera até o agente voltar a `idle`, propagando erros do turno. */
export function waitForIdle(ctx: any, agent: any): Promise<void> {
  return new Promise(resolve => {
    const off = ctx.on('agent/status', (payload: any) => {
      if (payload.agent === agent && payload.status === 'idle') {
        off()
        resolve()
      }
    })
  })
}

/** Facto de um pedido do pai lido dos eventos `assistant/message`. */
export interface AssistantFact {
  readonly usage: any
  readonly text: string
  readonly toolCalls: readonly any[]
}

/** Lê os `assistant/message` da sessão (eventos duráveis). */
export function assistantFacts(session: any): AssistantFact[] {
  const events = typeof session.snapshotEvents === 'function'
    ? session.snapshotEvents()
    : (session as any).log ?? []
  return events
    .filter((event: any) => event.type === 'assistant/message')
    .map((event: any) => {
      const message = event.data?.message
      const content = Array.isArray(message?.content) ? message.content : []
      return {
        usage: event.data?.usage ?? {},
        text: content.filter((block: any) => block.type === 'text').map((block: any) => block.text).join(''),
        toolCalls: content.filter((block: any) => block.type === 'tool-call'),
      }
    })
}

/** `precedingInput` de um `usage` (contagens disjuntas, RC-04). */
export function precedingInputOf(usage: any): number {
  const count = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
  return count(usage?.inputTokens) + count(usage?.cacheReadTokens) + count(usage?.cacheWriteTokens)
}

/** Handle resumido de uma base construída. */
export interface Base {
  readonly nonce: string
  readonly personaNonce: string
  readonly model: string
  readonly session: any
  readonly agent: any
  readonly reads: { header: any; messages: any[]; toolHistory: any }
  readonly cut: number
  readonly precedingInput: number
  readonly lastUsage: any
  readonly turnUsages: readonly any[]
  readonly parentRecord: any
  readonly requests: number
  readonly firstCacheRead: number
  readonly valid: boolean
  readonly invalidReason?: string
}

/** Parâmetros do construtor de base. */
export interface BuildBaseOptions {
  readonly host: any
  readonly ledger: any
  readonly nonce: string
  readonly personaNonce: string
  readonly seed: number
  readonly model: string
  readonly prefixTokens?: number
  readonly turnTokens?: number
  readonly mock?: boolean
  readonly onProgress?: (message: string) => void
}

/**
 * Constrói uma base de ≥ `prefixTokens` tokens por turnos reais.
 * O Host já deve ter sido montado com `personaPrefix === personaPrefix(personaNonce)`.
 */
export async function buildBase(options: BuildBaseOptions): Promise<Base> {
  const { host, ledger, nonce, personaNonce, seed, model, mock = false } = options
  // No mock o `usage` é fictício (não há cache nem tokenização reais): a base
  // faz 2 turnos fixos e não tenta atingir 50K (o smoke valida o PIPELINE).
  const prefixTokens = mock ? 0 : options.prefixTokens ?? 50_000
  const turnTokens = options.turnTokens ?? 10_000
  const onProgress = options.onProgress ?? (() => {})
  const ctx = host.ctx
  const agent = await host.createAgent(`cache-base-${nonce}`)
  const session = agent.session
  const turnUsages: any[] = []
  const requestsBefore = observerRecords().length
  const errors: unknown[] = []
  const offError = ctx.on('agent/error', (payload: any) => { errors.push(payload.error) })

  const runTurn = async (text: string, label: string): Promise<AssistantFact[]> => {
    const before = assistantFacts(session).length
    ledger.guard(worstCaseUsd(prefixTokens + turnTokens, 2048, model), `base ${label}`)
    const idle = waitForIdle(ctx, agent)
    agent.followup(host.dsh.llm.createUserMessage({
      content: [{ type: 'text', text }],
      source: { kind: 'user' },
    }))
    await idle
    if (errors.length > 0) {
      const error = errors[0]
      throw error instanceof Error ? error : new Error(`agent error during ${label}: ${String(error)}`)
    }
    const facts = assistantFacts(session).slice(before)
    for (const fact of facts) {
      ledger.record({ phase: 'base', scenario: label, model, usage: fact.usage })
      turnUsages.push(fact.usage)
    }
    return facts
  }

  let valid = true
  let invalidReason: string | undefined
  try {
    // T turnos de ~10K tokens. O número de turnos é recalculado até o prefixo
    // medido chegar ao alvo (PASSO 2: «se precedingInput < alvo, acrescente 1 turno»).
    const turns: number[] = []
    let turnCounter = 0
    let projected = 200 // persona aproximada
    while ((projected < prefixTokens || turnCounter < 2) && turnCounter < 8) {
      turnCounter += 1
      turns.push(turnCounter)
      await runTurn(turnText({ nonce: personaNonce, turn: turnCounter, seed, tokens: turnTokens }), `turn-${turnCounter}`)
      const facts = assistantFacts(session)
      const last = facts[facts.length - 1]
      projected = precedingInputOf(last?.usage)
      if (facts.some(fact => fact.toolCalls.length > 0)) {
        valid = false
        invalidReason = `modelo chamou ferramenta no turno de texto ${turnCounter}`
      }
      onProgress(`[base ${nonce}] turno ${turnCounter}: precedingInput=${projected}`)
    }

    if (!mock) {
      // Turno com a ferramenta lookup (2 requisições; PASSO 2).
      const lookupPrompt = `Use the lookup tool with key "cache-probe-${personaNonce}" and then reply with only the returned value. Nothing else.`
      const facts = await runTurn(lookupPrompt, 'tool-turn')
      const hasToolCall = facts.some(fact => fact.toolCalls.length > 0)
      if (!hasToolCall) {
        valid = false
        invalidReason = 'modelo não emitiu tool-call no turno com lookup'
      }
    } else {
      onProgress(`[base ${nonce}] mock: turno com ferramenta ignorado (skipped)`)
    }
  } finally {
    offError()
  }

  const facts = assistantFacts(session)
  const lastFact = facts[facts.length - 1]
  const lastUsage = lastFact?.usage
  const precedingInput = precedingInputOf(lastUsage)
  const firstCacheRead = Number(facts[0]?.usage?.cacheReadTokens ?? 0)
  const header = session.requestHeader()
  const messages = session.deriveMessages()
  const toolHistory = session.toolHistory()
  const parentRecords = observerRecords().filter((record: any) => record.kind === 'parent')
  const parentRecord = parentRecords[parentRecords.length - 1]
  const { balancedPrefixLength } = await import('./side.ts')
  const cut = balancedPrefixLength(messages)
  return {
    nonce,
    personaNonce,
    model,
    session,
    agent,
    reads: { header, messages, toolHistory },
    cut,
    precedingInput,
    lastUsage,
    turnUsages,
    parentRecord,
    requests: observerRecords().length - requestsBefore,
    firstCacheRead,
    valid,
    ...invalidReason === undefined ? {} : { invalidReason },
  }
}

/**
 * Base mínima (1 turno curto) para o PASSO 4/Q11 (aceitação do ID de modelo).
 * Não entra nas tabelas de cache: só valida `deepseek-flash` × variantes.
 */
export async function buildTinyBase(options: {
  host: any
  ledger: any
  nonce: string
  seed: number
  model: string
}): Promise<Base> {
  const { host, ledger, nonce, seed, model } = options
  const agent = await host.createAgent(`cache-tiny-${nonce}`)
  const session = agent.session
  ledger.guard(worstCaseUsd(400, 64, model), 'tiny-base')
  const idle = waitForIdle(host.ctx, agent)
  agent.followup(host.dsh.llm.createUserMessage({
    content: [{ type: 'text', text: `Session ${nonce}. Reply with exactly OK and nothing else. Do not call any tool.` }],
    source: { kind: 'user' },
  }))
  await idle
  const facts = assistantFacts(session)
  for (const fact of facts) ledger.record({ phase: 'q11', scenario: 'tiny-base', model, usage: fact.usage })
  const messages = session.deriveMessages()
  const { balancedPrefixLength } = await import('./side.ts')
  const parentRecords = observerRecords().filter((record: any) => record.kind === 'parent')
  return {
    nonce,
    personaNonce: nonce,
    model,
    session,
    agent,
    reads: { header: session.requestHeader(), messages, toolHistory: session.toolHistory() },
    cut: balancedPrefixLength(messages),
    precedingInput: precedingInputOf(facts[facts.length - 1]?.usage),
    lastUsage: facts[facts.length - 1]?.usage,
    turnUsages: facts.map(fact => fact.usage),
    parentRecord: parentRecords[parentRecords.length - 1],
    requests: facts.length,
    firstCacheRead: Number(facts[0]?.usage?.cacheReadTokens ?? 0),
    valid: true,
  }
}
