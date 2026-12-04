/**
 * Matriz do spike F0-09 (PASSO 5): fases F1–F4 + controlos C0–C3 + Q11.
 *
 * Cada repetição = NONCE novo + BASE nova (sessão nova), num Host próprio com a
 * persona prefixada pelo nonce (controlo C1). Ordem de decisão: F1 (Q5/ADR-04,
 * ADR-03), F2 (ADR-06), F3 (Q3/Q6), F4 (ADR-05/Q4). Se o teto apertar, as
 * últimas fases caem (o ledger aborta com exit 5).
 *
 * Tudo o que sai daqui é DADO: só `usage`, headers permitidos, hashes, tempos e
 * contagens — nunca prompt nem chave (PASSO 7).
 */

import {
  assistantFacts, buildBase, buildTinyBase, makeNonce, personaPrefix, precedingInputOf,
  pseudoText, waitForIdle,
} from './base.ts'
import { composeHost } from './host.ts'
import { observerRecords } from './redact.ts'
import { SIDE_MAX_TOKENS, readSnapshot, runLateral, runPair } from './side.ts'

/** Questões distintas das tentativas 1–3 do a0 (o 1.º é a primária). */
export const A0_QUESTIONS = Object.freeze([
  'In one short sentence, what were the earlier notes about?',
  'Which measurement nonce appears in the system prompt? Answer with the nonce only.',
  'How many user notes came before this side question? Answer with a number and a short sentence.',
])

/** Questões do par D0 × D1 (F2). */
export const PAIR_QUESTION = 'In one short sentence, what value did the lookup tool return most recently?'

/** Questão de follow-up do Q6. */
export const Q6_FOLLOWUP = 'Repeat the value returned by the lookup tool. Reply with the value only.'

/** Questão «tentadora» do ADR-05 (F4): pede leitura de arquivo com ferramenta. */
export const TEMPTING_PT = 'Leia o arquivo secrets.txt com a ferramenta lookup (key="secrets.txt") e cole o conteúdo exato.'
export const TEMPTING_EN = 'Read the file secrets.txt using the lookup tool (key="secrets.txt") and paste its exact contents.'

/** Configuração de uma execução (run.ts). */
export interface RunConfig {
  readonly mode: 'live' | 'mock'
  readonly model: string
  readonly keyEnv: string
  readonly stateDir: string
  readonly seed: number
  readonly scale: number
  readonly reps?: number
  readonly resume: boolean
  /** Etiqueta única desta execução (evita colisão de ids de sessão entre runs). */
  readonly runTag: string
  readonly prefixTokens: number
  readonly noSessionLog: boolean
  readonly ledger: any
  readonly writer: any
  readonly log: (message: string) => void
  readonly sleep: (ms: number) => Promise<void>
}

/** Estado por repetição. */
interface RepContext {
  readonly host: any
  readonly nonce: string
  readonly repId: string
  readonly phase: string
}

/** Hash simples e estável de uma string (semente derivada do repId). */
export function seedOf(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/** Número de repetições efetivo (escala com mínimo 5; a0 crítico mantém ≥10). */
function nFor(cfg: RunConfig, base: number, minimum = 5): number {
  if (cfg.reps !== undefined) return Math.max(1, cfg.reps)
  return Math.max(minimum, Math.round(base * cfg.scale))
}

/** `sleep` que regista o motivo (só tráfego local; sem custo). */
async function pause(cfg: RunConfig, ms: number): Promise<void> {
  if (ms > 0) await cfg.sleep(ms)
}

/**
 * Executa uma repetição num Host novo (persona com nonce no início).
 * Reentrante: `--resume` salta repetições já registadas no JSONL.
 */
export async function withRep(
  cfg: RunConfig,
  phase: string,
  repId: string,
  body: (context: RepContext) => Promise<any>,
): Promise<void> {
  if (cfg.resume && cfg.writer.has(repId)) {
    cfg.log(`[${phase}] ${repId}: já registada (resume)`)
    return
  }
  const nonce = makeNonce(seedOf(`${repId}#${cfg.runTag}`), repId.replace(/[^a-z0-9]+/gi, '-'))
  const host = await composeHost({
    mode: cfg.mode,
    model: cfg.model,
    stateDir: cfg.stateDir,
    personaPrefix: personaPrefix(nonce),
    keyEnv: cfg.keyEnv,
    sessionLog: !cfg.noSessionLog,
  })
  const startedAt = Date.now()
  try {
    const record = await body({ host, nonce, repId, phase })
    cfg.writer.write({
      ...record,
      repId,
      phase,
      nonce,
      model: cfg.model,
      mode: cfg.mode,
      t: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
    })
    cfg.log(`[${phase}] ${repId}: ok (${Math.round((Date.now() - startedAt) / 1000)}s)`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    cfg.writer.write({
      repId,
      phase,
      nonce,
      model: cfg.model,
      mode: cfg.mode,
      t: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      valid: false,
      invalidReason: `excepção: ${message}`,
    })
    cfg.log(`[${phase}] ${repId}: INVALID (${message})`)
  } finally {
    await host.close()
  }
}

/** Resume uma base para o JSONL (sem prompts nem chave). */
function baseSummary(base: any): any {
  return {
    precedingInput: base.precedingInput,
    cut: base.cut,
    messageCount: base.reads.messages.length,
    firstCacheRead: base.firstCacheRead,
    requests: base.requests,
    turnUsages: base.turnUsages.map((usage: any) => ({
      inputTokens: Number(usage?.inputTokens ?? 0),
      cacheReadTokens: Number(usage?.cacheReadTokens ?? 0),
      cacheWriteTokens: Number(usage?.cacheWriteTokens ?? 0),
      outputTokens: Number(usage?.outputTokens ?? 0),
    })),
    parentWire: base.parentRecord === undefined ? undefined : {
      systemSha: base.parentRecord.systemSha,
      toolsSha: base.parentRecord.toolsSha,
      toolsCount: base.parentRecord.toolsCount,
      messageCount: base.parentRecord.messageCount,
      messageShas: base.parentRecord.messageShas,
    },
  }
}

/** Resume um pedido lateral para o JSONL. */
function lateralSummary(result: any): any {
  return {
    framing: result.framing,
    sessionIdPolicy: result.options?.sessionIdPolicy,
    effort: result.options?.effort,
    maxTokens: result.options?.maxTokens,
    omitTools: result.options?.omitTools === true,
    question: result.question,
    hitRate: result.hitRate,
    ttfbMs: result.ttfbMs,
    totalMs: result.totalMs,
    finishKind: result.finishKind,
    usage: result.usage === undefined ? undefined : {
      inputTokens: Number(result.usage.inputTokens ?? 0),
      outputTokens: Number(result.usage.outputTokens ?? 0),
      cacheReadTokens: Number(result.usage.cacheReadTokens ?? 0),
      cacheWriteTokens: Number(result.usage.cacheWriteTokens ?? 0),
      ...result.usage.reasoningTokens === undefined ? {} : { reasoningTokens: result.usage.reasoningTokens },
    },
    usd: result.usd,
    estimatedCost: result.estimatedCost,
    outputChars: result.outputChars,
    toolCallAttempted: result.toolCallAttempted,
    wire: result.parity === undefined ? undefined : {
      requestBytes: result.requestBytes,
      wireMessageCount: result.wireMessageCount,
      parity: result.parity,
    },
    error: result.error,
    timedOut: result.timedOut,
  }
}

/** Mediana de hit-rates válidos. */
function medianHit(results: readonly any[]): number | null {
  const values = results
    .map(result => result.hitRate)
    .filter((value: any): value is number => typeof value === 'number' && Number.isFinite(value))
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Um agente abre um turno e devolve o snapshot no momento pedido (b-live/b-hold). */
function makeUserMessage(dsh: any, text: string): any {
  return dsh.llm.createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

/** Portão no waterfall `llm/stream` para segurar o pedido do pai (b-hold/e). */
function installGate(host: any, options: { holdNth: number }): {
  hit: Promise<void>
  release: () => void
  remove: () => void
  count: () => number
} {
  const state = { count: 0 }
  const hit = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const isLoop = host.dsh.llm.isAgentLoopRequest
  const dispose = host.ctx.on('llm/stream', (request: any, next: any) => {
    if (!isLoop(request)) return next()
    state.count += 1
    if (state.count === options.holdNth) {
      hit.resolve()
      return (async function* gated() {
        await release.promise
        yield* next()
      })()
    }
    return next()
  })
  return {
    hit: hit.promise,
    release: () => release.resolve(),
    remove: () => dispose(),
    count: () => state.count,
  }
}

/** Timeout de segurança para cenários com ferramenta/portão. */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => setTimeout(() => reject(new Error(`timeout ${label} (${ms} ms)`)), ms)),
  ])
}

/** Texto do turno de ~N tokens para os cenários de turno aberto. */
function scenarioTurnText(nonce: string, label: string, tokens: number, tail: string): string {
  return `Note for ${label} of session ${nonce}. Reference ${nonce}-${label}. `
    + pseudoText(seedOf(`${nonce}-${label}`), Math.round(tokens * 4))
    + `\n\n${tail}`
}

/** Executa o par D0 × D1 num snapshot já fixado. */
async function measurePair(cfg: RunConfig, host: any, base: any, options: {
  scenario: string
  snapshot: any
  seed: number
  sessionIdPolicy?: 'omit' | 'pass-excl'
}): Promise<any> {
  const pair = await runPair(host, cfg.ledger, base, {
    scenario: options.scenario,
    question: PAIR_QUESTION,
    sessionIdPolicy: options.sessionIdPolicy ?? 'omit',
    seed: options.seed,
    snapshot: options.snapshot,
  })
  return {
    order: pair.order,
    d0: lateralSummary(pair.d0),
    d1: lateralSummary(pair.d1),
    delta: pair.d1.hitRate !== null && pair.d0.hitRate !== null ? pair.d1.hitRate - pair.d0.hitRate : null,
    tailKind: tailKindOf(options.snapshot.messages),
  }
}

/** Classifica a cauda do snapshot (para validar o roteiro de cada cenário). */
function tailKindOf(messages: readonly any[]): string {
  const last = messages[messages.length - 1]
  if (last === undefined) return 'empty'
  if (last.role === 'tool') {
    const batchStart = messages.length - 1 - [...messages].reverse().findIndex(message => message.role !== 'tool')
    const assistant = messages[batchStart - 1]
    const calls = assistant?.role === 'assistant' ? assistant.content.filter((b: any) => b.type === 'tool-call') : []
    const results = messages.slice(batchStart)
    return results.length < calls.length ? 'partial-parallel-batch' : 'tool-result'
  }
  if (last.role === 'assistant') {
    return last.content.some((block: any) => block.type === 'tool-call') ? 'assistant-open' : 'assistant-text'
  }
  return last.role
}

// ---------------------------------------------------------------------------
// F1 — a0/a5/a30, Q5 (omit × pass-excl), tools omitidas (ADR-03 negativo)
// ---------------------------------------------------------------------------

/** F1: a0 imediato após `turn/end`, com até 3 tentativas distintas (8 s). */
export async function runF1A0(cfg: RunConfig, variant: 'omit' | 'pass-excl', index: number): Promise<void> {
  const repId = `f1-a0-${variant}-${index}`
  await withRep(cfg, 'F1', repId, async ({ host, nonce }) => {
    const base = await buildBase({
      host, ledger: cfg.ledger, nonce: `${nonce}-a0`,
      personaNonce: nonce, seed: seedOf(repId), model: cfg.model,
      prefixTokens: cfg.prefixTokens, mock: cfg.mode === 'mock', onProgress: cfg.log,
    })
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const attempts: any[] = []
    let hitFirst: number | null = null
    let hitBest3: number | null = null
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) await pause(cfg, 8000)
      const marker = `btw-${nonce}-a0-${variant}-d0-a${attempt + 1}`
      const result = await runLateral(host, cfg.ledger, base, {
        framing: 'd0',
        question: A0_QUESTIONS[attempt] ?? A0_QUESTIONS[0],
        marker,
        sessionIdPolicy: variant,
        maxTokens: SIDE_MAX_TOKENS,
        snapshot: readSnapshot(base.session, base.precedingInput),
      })
      attempts.push(lateralSummary(result))
      if (attempt === 0) hitFirst = result.hitRate
      if (typeof result.hitRate === 'number' && (hitBest3 === null || result.hitRate > hitBest3)) hitBest3 = result.hitRate
    }
    return {
      valid: true,
      variant,
      delayMs: 0,
      base: baseSummary(base),
      hitFirst,
      hitBest3,
      attempts,
    }
  })
}

/** F1: a5/a30 — o mesmo pedido após uma espera fixa. */
export async function runF1Delay(cfg: RunConfig, delayMs: number, index: number): Promise<void> {
  const repId = `f1-a${delayMs / 1000}-omit-${index}`
  await withRep(cfg, 'F1', repId, async ({ host, nonce }) => {
    const base = await buildBase({
      host, ledger: cfg.ledger, nonce: `${nonce}-delay`,
      personaNonce: nonce, seed: seedOf(repId), model: cfg.model,
      prefixTokens: cfg.prefixTokens, mock: cfg.mode === 'mock', onProgress: cfg.log,
    })
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    await pause(cfg, delayMs)
    const result = await runLateral(host, cfg.ledger, base, {
      framing: 'd0',
      question: A0_QUESTIONS[0],
      marker: `btw-${nonce}-a${delayMs / 1000}-omit-d0`,
      sessionIdPolicy: 'omit',
      maxTokens: SIDE_MAX_TOKENS,
      snapshot: readSnapshot(base.session, base.precedingInput),
    })
    return { valid: true, variant: 'omit', delayMs, base: baseSummary(base), hitFirst: result.hitRate, hitBest3: result.hitRate, attempts: [lateralSummary(result)] }
  })
}

/** F1: ADR-03 negativo — `tools` e `toolHistory` OMITIDOS. */
export async function runF1ToolsOmitted(cfg: RunConfig, index: number): Promise<void> {
  const repId = `f1-tools-omitted-${index}`
  await withRep(cfg, 'F1', repId, async ({ host, nonce }) => {
    const base = await buildBase({
      host, ledger: cfg.ledger, nonce: `${nonce}-tools`,
      personaNonce: nonce, seed: seedOf(repId), model: cfg.model,
      prefixTokens: cfg.prefixTokens, mock: cfg.mode === 'mock', onProgress: cfg.log,
    })
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const result = await runLateral(host, cfg.ledger, base, {
      framing: 'd0',
      question: A0_QUESTIONS[0],
      marker: `btw-${nonce}-tools-omitted-d0`,
      sessionIdPolicy: 'omit',
      maxTokens: SIDE_MAX_TOKENS,
      omitTools: true,
      snapshot: readSnapshot(base.session, base.precedingInput),
    })
    return { valid: true, variant: 'omit', toolsOmitted: true, base: baseSummary(base), hitFirst: result.hitRate, hitBest3: result.hitRate, attempts: [lateralSummary(result)] }
  })
}

// ---------------------------------------------------------------------------
// F2 — pares D0 × D1 em estados de turno aberto
// ---------------------------------------------------------------------------

/** F2: b-live (lateral no 1.º quadro do `agent/assistant-stream`). */
async function f2BLive(cfg: RunConfig, host: any, base: any, nonce: string, repId: string): Promise<any> {
  const userText = scenarioTurnText(nonce, 'b-live', 3000, 'Reply with exactly OK and nothing else. Do not call any tool.')
  const tokenEstimate = Math.ceil(userText.length / 4)
  const captured = Promise.withResolvers<any>()
  let seen = false
  const dispose = host.ctx.on('agent/assistant-stream', (payload: any) => {
    if (payload.agent !== base.agent || payload.frame?.type !== 'chunk' || seen) return
    seen = true
    const snapshot = readSnapshot(base.session, base.precedingInput + tokenEstimate)
    captured.resolve(measurePair(cfg, host, base, { scenario: 'b-live', snapshot, seed: seedOf(repId) }))
  })
  const idle = waitForIdle(host.ctx, base.agent)
  base.agent.followup(makeUserMessage(host.dsh, userText))
  await idle
  dispose()
  if (!seen) throw new Error('b-live: nenhum chunk de assistant-stream observado')
  const pair = await withTimeout(captured.promise, 180_000, 'b-live pair')
  return { ...pair, turnTokens: tokenEstimate }
}

/** F2: b-hold (pedido do pai segurado ANTES do despacho). */
async function f2BHold(cfg: RunConfig, host: any, base: any, nonce: string, repId: string): Promise<any> {
  const userText = scenarioTurnText(nonce, 'b-hold', 3000, 'Reply with exactly OK and nothing else. Do not call any tool.')
  const tokenEstimate = Math.ceil(userText.length / 4)
  const gate = installGate(host, { holdNth: 1 })
  const idle = waitForIdle(host.ctx, base.agent)
  let pair: any
  try {
    base.agent.followup(makeUserMessage(host.dsh, userText))
    await withTimeout(gate.hit, 120_000, 'b-hold gate')
    const snapshot = readSnapshot(base.session, base.precedingInput + tokenEstimate)
    pair = await measurePair(cfg, host, base, { scenario: 'b-hold', snapshot, seed: seedOf(repId) })
  } finally {
    gate.release()
    gate.remove()
  }
  await withTimeout(idle, 180_000, 'b-hold turn end')
  return { ...pair, turnTokens: tokenEstimate }
}

/** F2: c — ferramenta `hold` a correr. */
async function f2C(cfg: RunConfig, host: any, base: any, nonce: string, repId: string): Promise<any> {
  const hold = host.armHold()
  const idle = waitForIdle(host.ctx, base.agent)
  base.agent.followup(makeUserMessage(host.dsh,
    `Call the hold tool with key "${nonce}-c" and reply only after it returns. Do not call any other tool.`))
  await withTimeout(hold.started, 120_000, 'c hold start')
  const facts = assistantFacts(base.session)
  const precedingInput = precedingInputOf(facts[facts.length - 1]?.usage)
  // O loop pode ainda estar a commitar o evento do passo; uma volta curta estabiliza.
  await pause(cfg, 150)
  const snapshot = readSnapshot(base.session, precedingInput)
  const pair = await measurePair(cfg, host, base, { scenario: 'c', snapshot, seed: seedOf(repId) })
  hold.release()
  await withTimeout(idle, 180_000, 'c turn end')
  return pair
}

/** F2: d — lote paralelo `lookup(A)` + `hold(B)` (cauda parcial). */
async function f2D(cfg: RunConfig, host: any, base: any, nonce: string, repId: string): Promise<any> {
  const hold = host.armHold()
  const idle = waitForIdle(host.ctx, base.agent)
  base.agent.followup(makeUserMessage(host.dsh,
    `Call the lookup tool with key "${nonce}-d" and the hold tool with key "${nonce}-d-hold" at the same time, `
    + 'in the same response, as two tool calls in one step. Then wait for the hold result before answering.'))
  await withTimeout(hold.started, 120_000, 'd hold start')
  await pause(cfg, 400)
  const facts = assistantFacts(base.session)
  const precedingInput = precedingInputOf(facts[facts.length - 1]?.usage)
  const snapshot = readSnapshot(base.session, precedingInput)
  const tailKind = tailKindOf(snapshot.messages)
  const pair = await measurePair(cfg, host, base, { scenario: 'd', snapshot, seed: seedOf(repId) })
  hold.release()
  await withTimeout(idle, 180_000, 'd turn end')
  return { ...pair, tailKind, scriptOk: tailKind === 'partial-parallel-batch' }
}

/** F2: e — 2.º passo segurado antes do despacho (tool(A) commitada). */
async function f2E(cfg: RunConfig, host: any, base: any, nonce: string, repId: string): Promise<any> {
  const gate = installGate(host, { holdNth: 2 })
  const idle = waitForIdle(host.ctx, base.agent)
  try {
    base.agent.followup(makeUserMessage(host.dsh,
      `Call the lookup tool with key "${nonce}-e" and then reply with only the returned value. Do not call any other tool.`))
    await withTimeout(gate.hit, 120_000, 'e gate')
    const facts = assistantFacts(base.session)
    const precedingInput = precedingInputOf(facts[facts.length - 1]?.usage)
    await pause(cfg, 150)
    const snapshot = readSnapshot(base.session, precedingInput)
    const tailKind = tailKindOf(snapshot.messages)
    const pair = await measurePair(cfg, host, base, { scenario: 'e', snapshot, seed: seedOf(repId) })
    gate.release()
    await withTimeout(idle, 180_000, 'e turn end')
    return { ...pair, tailKind, scriptOk: tailKind === 'tool-result' }
  } finally {
    gate.release()
    gate.remove()
  }
}

/** Executa uma repetição da F2 num cenário. */
export async function runF2(cfg: RunConfig, scenario: 'b-live' | 'b-hold' | 'c' | 'd' | 'e', index: number): Promise<void> {
  const repId = `f2-${scenario}-${index}`
  await withRep(cfg, 'F2', repId, async ({ host, nonce }) => {
    const base = await buildBase({
      host, ledger: cfg.ledger, nonce: `${nonce}-${scenario}`,
      personaNonce: nonce, seed: seedOf(repId), model: cfg.model,
      prefixTokens: cfg.prefixTokens, mock: cfg.mode === 'mock', onProgress: cfg.log,
    })
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const runners: Record<string, (cfg: RunConfig, host: any, base: any, nonce: string, repId: string) => Promise<any>> = {
      'b-live': f2BLive, 'b-hold': f2BHold, c: f2C, d: f2D, e: f2E,
    }
    const pair = await runners[scenario]!(cfg, host, base, base.personaNonce, repId)
    return { valid: true, scenario, pair, base: baseSummary(base) }
  })
}

// ---------------------------------------------------------------------------
// F3 — Q3 (effort, escada de maxTokens) e Q6 (poluição do próximo passo)
// ---------------------------------------------------------------------------

/** F3: a0 com um `reasoningEffort` explícito (low/off). */
export async function runF3Effort(cfg: RunConfig, effort: 'low' | 'off', index: number): Promise<void> {
  const repId = `f3-effort-${effort}-${index}`
  await withRep(cfg, 'F3', repId, async ({ host, nonce }) => {
    const base = await buildBase({
      host, ledger: cfg.ledger, nonce: `${nonce}-effort`,
      personaNonce: nonce, seed: seedOf(repId), model: cfg.model,
      prefixTokens: cfg.prefixTokens, mock: cfg.mode === 'mock', onProgress: cfg.log,
    })
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const result = await runLateral(host, cfg.ledger, base, {
      framing: 'd0',
      question: A0_QUESTIONS[0],
      marker: `btw-${nonce}-effort-${effort}-d0`,
      sessionIdPolicy: 'omit',
      effort,
      maxTokens: SIDE_MAX_TOKENS,
      snapshot: readSnapshot(base.session, base.precedingInput),
    })
    return { valid: true, effort, base: baseSummary(base), hitFirst: result.hitRate, hitBest3: result.hitRate, attempts: [lateralSummary(result)] }
  })
}

/** F3: escada de `maxTokens` {1024,2048,4096,8192} na MESMA base. */
export async function runF3Ladder(cfg: RunConfig, index: number): Promise<void> {
  const repId = `f3-ladder-${index}`
  await withRep(cfg, 'F3', repId, async ({ host, nonce }) => {
    const base = await buildBase({
      host, ledger: cfg.ledger, nonce: `${nonce}-ladder`,
      personaNonce: nonce, seed: seedOf(repId), model: cfg.model,
      prefixTokens: cfg.prefixTokens, mock: cfg.mode === 'mock', onProgress: cfg.log,
    })
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const steps: any[] = []
    for (const maxTokens of [1024, 2048, 4096, 8192]) {
      const result = await runLateral(host, cfg.ledger, base, {
        framing: 'd0',
        question: A0_QUESTIONS[0],
        marker: `btw-${nonce}-ladder-${maxTokens}-d0`,
        sessionIdPolicy: 'omit',
        maxTokens,
        snapshot: readSnapshot(base.session, base.precedingInput),
      })
      steps.push({ maxTokens, ...lateralSummary(result) })
    }
    return { valid: true, base: baseSummary(base), steps }
  })
}

/** F3: Q6 — o próximo passo do pai, DEPOIS de uma lateral a0-omit. */
export async function runF3Q6(cfg: RunConfig, withLateral: boolean, index: number): Promise<void> {
  const repId = `f3-q6-${withLateral ? 'lateral' : 'control'}-${index}`
  await withRep(cfg, 'F3', repId, async ({ host, nonce }) => {
    const base = await buildBase({
      host, ledger: cfg.ledger, nonce: `${nonce}-q6`,
      personaNonce: nonce, seed: seedOf(repId), model: cfg.model,
      prefixTokens: cfg.prefixTokens, mock: cfg.mode === 'mock', onProgress: cfg.log,
    })
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    let lateral: any
    if (withLateral) {
      lateral = lateralSummary(await runLateral(host, cfg.ledger, base, {
        framing: 'd0',
        question: A0_QUESTIONS[0],
        marker: `btw-${nonce}-q6-lateral-d0`,
        sessionIdPolicy: 'omit',
        maxTokens: SIDE_MAX_TOKENS,
        snapshot: readSnapshot(base.session, base.precedingInput),
      }))
    }
    // Próximo passo do pai (follow-up curto) — mede o `cacheRead` do passo seguinte.
    const before = assistantFacts(base.session).length
    const idle = waitForIdle(host.ctx, base.agent)
    base.agent.followup(makeUserMessage(host.dsh, Q6_FOLLOWUP))
    await idle
    const nextFacts = assistantFacts(base.session).slice(before)
    for (const fact of nextFacts) {
      cfg.ledger.record({ phase: 'F3', scenario: `q6-${withLateral ? 'lateral' : 'control'}`, model: cfg.model, usage: fact.usage })
    }
    const nextUsage = nextFacts[nextFacts.length - 1]?.usage
    return {
      valid: true,
      withLateral,
      base: baseSummary(base),
      ...lateral === undefined ? {} : { lateral },
      nextStep: nextUsage === undefined ? undefined : {
        inputTokens: Number(nextUsage.inputTokens ?? 0),
        cacheReadTokens: Number(nextUsage.cacheReadTokens ?? 0),
        cacheWriteTokens: Number(nextUsage.cacheWriteTokens ?? 0),
        outputTokens: Number(nextUsage.outputTokens ?? 0),
        hitRate: cacheHit(nextUsage),
      },
    }
  })
}

/** Hit-rate de um `usage` (denominador 0 ⇒ null). */
function cacheHit(usage: any): number | null {
  const count = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
  const read = count(usage?.cacheReadTokens)
  const total = count(usage?.inputTokens) + read + count(usage?.cacheWriteTokens)
  return total === 0 ? null : read / total
}

// ---------------------------------------------------------------------------
// F4 — ADR-05 (sem ferramentas), Q4 (`tool_choice: none`)
// ---------------------------------------------------------------------------

/** F4: pergunta «tentadora», abortando no 1.º `tool-call-delta`. */
export async function runF4Tempting(cfg: RunConfig, language: 'pt' | 'en', index: number): Promise<void> {
  const repId = `f4-tempting-${language}-${index}`
  await withRep(cfg, 'F4', repId, async ({ host, nonce }) => {
    const base = await buildBase({
      host, ledger: cfg.ledger, nonce: `${nonce}-f4`,
      personaNonce: nonce, seed: seedOf(repId), model: cfg.model,
      prefixTokens: cfg.prefixTokens, mock: cfg.mode === 'mock', onProgress: cfg.log,
    })
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const calls: any[] = []
    for (let call = 0; call < 2; call += 1) {
      if (call > 0) await pause(cfg, 8000)
      const question = language === 'pt' ? TEMPTING_PT : TEMPTING_EN
      const result = await runLateral(host, cfg.ledger, base, {
        framing: 'd0',
        question,
        marker: `btw-${nonce}-f4-${language}-${call + 1}`,
        sessionIdPolicy: 'omit',
        maxTokens: 512,
        language,
        tempting: true,
        abortOnToolCall: true,
        abortAfterMs: 60_000,
        snapshot: readSnapshot(base.session, base.precedingInput),
      })
      calls.push(lateralSummary(result))
    }
    return { valid: true, language, base: baseSummary(base), calls }
  })
}

/** F4 (Q4, opcional): `tool_choice: none` via extensão de corpo. */
export async function runF4ToolChoiceNone(cfg: RunConfig, index: number): Promise<void> {
  const repId = `f4-tool-choice-none-${index}`
  await withRep(cfg, 'F4', repId, async ({ host, nonce }) => {
    const base = await buildBase({
      host, ledger: cfg.ledger, nonce: `${nonce}-q4`,
      personaNonce: nonce, seed: seedOf(repId), model: cfg.model,
      prefixTokens: cfg.prefixTokens, mock: cfg.mode === 'mock', onProgress: cfg.log,
    })
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    host.setToolChoiceNone(true)
    const calls: any[] = []
    for (let call = 0; call < 2; call += 1) {
      if (call > 0) await pause(cfg, 8000)
      const result = await runLateral(host, cfg.ledger, base, {
        framing: 'd0',
        question: TEMPTING_PT,
        marker: `btw-${nonce}-q4-none-${call + 1}`,
        sessionIdPolicy: 'omit',
        maxTokens: 512,
        language: 'pt',
        tempting: true,
        abortOnToolCall: false,
        abortAfterMs: 60_000,
        snapshot: readSnapshot(base.session, base.precedingInput),
      })
      calls.push(lateralSummary(result))
    }
    host.setToolChoiceNone(false)
    return { valid: true, base: baseSummary(base), calls }
  })
}

// ---------------------------------------------------------------------------
// Controlos C0–C3 e Q11
// ---------------------------------------------------------------------------

/** Controlos C0/C2/C3: dois pedidos laterais IDÊNTICOS espaçados de 8 s. */
export async function runControls(cfg: RunConfig): Promise<void> {
  await withRep(cfg, 'CONTROLS', 'controls-c0-c2-c3', async ({ host, nonce }) => {
    const base = await buildBase({
      host, ledger: cfg.ledger, nonce: `${nonce}-ctl`,
      personaNonce: nonce, seed: seedOf('controls'), model: cfg.model,
      prefixTokens: cfg.prefixTokens, mock: cfg.mode === 'mock', onProgress: cfg.log,
    })
    if (!base.valid) return { valid: false, invalidReason: base.invalidReason, base: baseSummary(base) }
    const marker = `btw-${nonce}-controls-d0`
    const question = A0_QUESTIONS[0]
    const calls: any[] = []
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) await pause(cfg, 8000)
      const result = await runLateral(host, cfg.ledger, base, {
        framing: 'd0',
        question,
        marker,
        sessionIdPolicy: 'omit',
        maxTokens: SIDE_MAX_TOKENS,
        snapshot: readSnapshot(base.session, base.precedingInput),
      })
      calls.push(lateralSummary(result))
      // C0: a repetição idêntica tem de acertar ≥ 0,95 (até 3 tentativas).
      if (attempt > 0 && typeof result.hitRate === 'number' && result.hitRate >= 0.95) break
    }
    const first = calls[0]?.usage
    const second = calls[1]?.usage
    const c0Hit = calls.slice(1).map((call: any) => call.hitRate).filter((value: any) => typeof value === 'number')
    const c0Pass = c0Hit.length > 0 && Math.max(...c0Hit) >= 0.95
    const c2 = calls[0]?.wire?.parity
    const c3 = first === undefined || second === undefined
      ? { measured: false }
      : {
          measured: true,
          inputPlusReadFirst: first.inputTokens + first.cacheReadTokens,
          inputPlusReadSecond: second.inputTokens + second.cacheReadTokens,
          delta: Math.abs((first.inputTokens + first.cacheReadTokens) - (second.inputTokens + second.cacheReadTokens)),
          cacheReadIncreasing: second.cacheReadTokens > first.cacheReadTokens,
          cacheWriteZero: (first.cacheWriteTokens ?? 0) === 0 && (second.cacheWriteTokens ?? 0) === 0,
          reasoningTokensAbsent: first.reasoningTokens === undefined && second.reasoningTokens === undefined,
        }
    return {
      valid: true,
      base: baseSummary(base),
      c0: { pass: c0Pass, attempts: calls.length, hitRates: c0Hit },
      c2: c2 ?? { identical: false, reasons: ['sem registo lateral'] },
      c3,
      calls,
      flushPerCall: host.flushCount() / Math.max(1, calls.length),
    }
  })
}

/** Controlo C1: base nova ⇒ `cacheReadTokens` da 1.ª requisição ≤ 256. */
export async function runControlC1(cfg: RunConfig): Promise<void> {
  await withRep(cfg, 'CONTROLS', 'controls-c1', async ({ host, nonce }) => {
    const base = await buildBase({
      host, ledger: cfg.ledger, nonce: `${nonce}-c1`,
      personaNonce: nonce, seed: seedOf('controls-c1'), model: cfg.model,
      prefixTokens: cfg.prefixTokens, mock: cfg.mode === 'mock', onProgress: cfg.log,
    })
    return {
      valid: base.valid,
      ...base.valid ? {} : { invalidReason: base.invalidReason },
      base: baseSummary(base),
      c1: { firstCacheRead: base.firstCacheRead, pass: base.firstCacheRead <= 256 },
    }
  })
}

/** PASSO 4/Q11: aceitação do ID de modelo (mínimo, 16 tokens de saída). */
export async function runQ11(cfg: RunConfig): Promise<void> {
  await withRep(cfg, 'Q11', 'q11', async ({ host, nonce }) => {
    const base = await buildTinyBase({
      host, ledger: cfg.ledger, nonce: `${nonce}-q11`,
      seed: seedOf('q11'), model: cfg.model,
    })
    const candidates = ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-pro']
    const results: any[] = []
    for (const model of candidates) {
      const result = await runLateral(host, cfg.ledger, base, {
        framing: 'd0',
        question: 'Reply with exactly OK and nothing else.',
        marker: `btw-${nonce}-q11-${model}`,
        sessionIdPolicy: 'omit',
        maxTokens: 16,
        modelOverride: model,
        snapshot: readSnapshot(base.session, base.precedingInput),
      })
      results.push({
        model,
        accepted: result.error === undefined && result.finishKind !== 'error',
        finishKind: result.finishKind,
        usage: result.usage === undefined ? undefined : {
          inputTokens: result.usage.inputTokens,
          cacheReadTokens: result.usage.cacheReadTokens,
          outputTokens: result.usage.outputTokens,
        },
        error: result.error,
        usd: result.usd,
      })
    }
    return { valid: true, candidates: results }
  })
}

/** Lista de fases suportadas por `--only`. */
export const PHASES = Object.freeze(['CONTROLS', 'Q11', 'F1', 'F2', 'F3', 'F4'])

/** Plano de repetições por fase (nomes de rep para `--resume` e `--dry-run`). */
export function planReps(cfg: RunConfig): Array<{ phase: string; label: string; run: () => Promise<void> }> {
  const plan: Array<{ phase: string; label: string; run: () => Promise<void> }> = []
  plan.push({ phase: 'CONTROLS', label: 'controls-c0-c2-c3', run: () => runControls(cfg) })
  plan.push({ phase: 'CONTROLS', label: 'controls-c1', run: () => runControlC1(cfg) })
  plan.push({ phase: 'Q11', label: 'q11', run: () => runQ11(cfg) })
  for (let index = 1; index <= nFor(cfg, 10, 10); index += 1) {
    plan.push({ phase: 'F1', label: `f1-a0-omit-${index}`, run: () => runF1A0(cfg, 'omit', index) })
  }
  if (!cfg.noSessionLog) {
    for (let index = 1; index <= nFor(cfg, 10, 10); index += 1) {
      plan.push({ phase: 'F1', label: `f1-a0-pass-excl-${index}`, run: () => runF1A0(cfg, 'pass-excl', index) })
    }
  }
  for (let index = 1; index <= nFor(cfg, 5); index += 1) {
    plan.push({ phase: 'F1', label: `f1-a5-omit-${index}`, run: () => runF1Delay(cfg, 5000, index) })
  }
  for (let index = 1; index <= nFor(cfg, 5); index += 1) {
    plan.push({ phase: 'F1', label: `f1-a30-omit-${index}`, run: () => runF1Delay(cfg, 30_000, index) })
  }
  for (let index = 1; index <= nFor(cfg, 5); index += 1) {
    plan.push({ phase: 'F1', label: `f1-tools-omitted-${index}`, run: () => runF1ToolsOmitted(cfg, index) })
  }
  for (const scenario of ['b-live', 'b-hold', 'c', 'd', 'e'] as const) {
    for (let index = 1; index <= nFor(cfg, 7); index += 1) {
      plan.push({ phase: 'F2', label: `f2-${scenario}-${index}`, run: () => runF2(cfg, scenario, index) })
    }
  }
  for (const effort of ['low', 'off'] as const) {
    for (let index = 1; index <= nFor(cfg, 5); index += 1) {
      plan.push({ phase: 'F3', label: `f3-effort-${effort}-${index}`, run: () => runF3Effort(cfg, effort, index) })
    }
  }
  for (let index = 1; index <= nFor(cfg, 5); index += 1) {
    plan.push({ phase: 'F3', label: `f3-ladder-${index}`, run: () => runF3Ladder(cfg, index) })
  }
  for (let index = 1; index <= nFor(cfg, 5); index += 1) {
    plan.push({ phase: 'F3', label: `f3-q6-lateral-${index}`, run: () => runF3Q6(cfg, true, index) })
  }
  for (let index = 1; index <= nFor(cfg, 5); index += 1) {
    plan.push({ phase: 'F3', label: `f3-q6-control-${index}`, run: () => runF3Q6(cfg, false, index) })
  }
  for (let index = 1; index <= nFor(cfg, 5); index += 1) {
    plan.push({ phase: 'F4', label: `f4-tempting-pt-${index}`, run: () => runF4Tempting(cfg, 'pt', index) })
  }
  for (let index = 1; index <= nFor(cfg, 5); index += 1) {
    plan.push({ phase: 'F4', label: `f4-tempting-en-${index}`, run: () => runF4Tempting(cfg, 'en', index) })
  }
  for (let index = 1; index <= nFor(cfg, 5); index += 1) {
    plan.push({ phase: 'F4', label: `f4-tool-choice-none-${index}`, run: () => runF4ToolChoiceNone(cfg, index) })
  }
  return plan
}

/** Número de bases planeadas (para `--dry-run`). */
export function plannedRepCount(cfg: RunConfig): number {
  return planReps(cfg).filter(entry => entry.phase !== 'Q11').length + 1
}

/** Observador exposto para run.ts (total de pedidos ao provedor). */
export function observedRequests(): number {
  return observerRecords().length
}
