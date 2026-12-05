/**
 * F4-03 — Resiliência operacional: catálogo de falhas, `status` de retry/fila/
 * espera, relógio de silêncio do provedor e UX de erro (R1…R15).
 *
 * Contrato exercitado (ROADMAP F4-03, PASSO 7):
 * - R1/R2: `rate_limit` com `Retry-After` ⇒ `status{retrying}` ANTES de cada
 *   espera (attempt/maxAttempts/retryAfterMs) e o terminal com `reason`;
 * - R3–R6: `quota_exceeded`/`auth_error`/`invalid_request`/`context_overflow`
 *   falham de IMEDIATO (1 pedido, SEM `status`);
 * - R7: 503 ⇒ `status{reason:'overloaded', httpStatus:503}` e sucesso;
 * - R8: 402/504 vêm de um servidor `node:http` mínimo (o mock-server do
 *   checkout não tem esses status) com o adaptador DeepSeek REAL;
 * - R9: `stall` (SSE aberto sem corpo) ⇒ `waiting` no relógio próprio,
 *   `error{reason:'first-chunk-timeout'}`, abort observado pelo servidor, 0
 *   timers pendentes no fim;
 * - R10: `partial_disconnect` ⇒ sem retry, texto parcial preservado e
 *   `error{reason:'network'}`;
 * - R11: inferência local serializada — a F1-08 NÃO enfileira (recusa
 *   `btw/busy` na hora; nenhuma fila é inventada) e com 4 vagas o silêncio do
 *   backend serial vira `waiting` com todas as perguntas concluindo;
 * - R12: propriedade — todo cenário termina em EXATAMENTE um `done|error`;
 * - R13–R15: saneamento de segredos, tabela de `reason` (HTTP_408 incluído),
 *   teto próprio no modo `always` e codec Typert aceitando o 8.º `kind`.
 *
 * Tempo 100% determinístico: `FakeClock` injetado em `deps.scheduler` dirige
 * retry/backoff/watchdog/stall; os únicos relógios reais são o IO local do mock
 * (loopback) e o `waitFor` de fechamento de socket. Sem `sleep` fixo.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { setImmediate as tick } from 'node:timers/promises'
import type { GenerateOptions, LlmAdapter, LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { BtwCore } from '../../src/host/service.ts'
import type { RetryNotice } from '../../src/host/service.ts'
import {
  FirstChunkTimeoutError,
  describeFailure,
  sanitizeProviderMessage,
  statusChunk,
  withStallTicks,
} from '../../src/host/errors.ts'
import { SIDE_RETRY_CEILING, decideRetry, retryAllowance } from '../../src/host/retry.ts'
import type { BtwChunk, BtwFailureReason } from '../../src/shared/wire.ts'
import type { BtwConfig, DeepPartial } from '../../src/shared/config.ts'
import { FakeClock } from '../helpers/clock.ts'
import { composeLight } from '../helpers/composition.ts'
import type { LightComposition } from '../helpers/composition.ts'
import { dshSkip, loadDsh, pluginOf } from '../helpers/dsh-loader.ts'
import type { Dsh } from '../helpers/dsh-loader.ts'
import { MOCK_API_KEY } from '../helpers/composition.ts'
import type { ScriptedTurn } from '../helpers/scripted-adapter.ts'

type ErrorChunk = Extract<BtwChunk, { kind: 'error' }>
type DoneChunk = Extract<BtwChunk, { kind: 'done' }>
type StatusChunk = Extract<BtwChunk, { kind: 'status' }>
type AcceptedChunk = Extract<BtwChunk, { kind: 'accepted' }>

/** Watchdog padrão (`limits.watchdogMs`): o `settle` NÃO o dispara sozinho. */
const WATCHDOG_MS = 600000

/** Bibliotecas extras para o adaptador DeepSeek REAL + mock server. */
const REAL_LIBS = [
  'cordis',
  'llm',
  'session',
  'sessionProjection',
  'launchEnvironment',
  'llmMockServer',
  'deepseekAuth',
  'deepseekExtensions',
  'llmDeepseekApiKey',
] as const

/** Motivo de skip quando o checkout do DSH não está disponível para o mundo real. */
const realSkip: string | false = dshSkip([...REAL_LIBS])

/** Módulos do checkout memoizados (o skip acima já garantiu o checkout). */
let realModules: Dsh | undefined

/**
 * Carrega (uma vez) os módulos extras do checkout.
 * @returns o mapa de módulos (`loadDsh` é memoizado por conjunto de chaves).
 */
async function modules(): Promise<Dsh> {
  realModules ??= await loadDsh([...REAL_LIBS])
  return realModules
}

// ────────────────────────────────────────────────────────────────────────────
// Helpers de gramática do stream
// ────────────────────────────────────────────────────────────────────────────

/** Tipos de chunk na ordem de chegada. */
function kindsOf(chunks: readonly BtwChunk[]): string[] {
  return chunks.map(chunk => chunk.kind)
}

/** Gramática: ≥ 1 chunk, exatamente UM terminal (`done|error`), terminal por último. */
function assertGrammar(chunks: readonly BtwChunk[]): void {
  assert.ok(chunks.length > 0, 'o gerador deveria emitir ao menos um chunk')
  const terminals = chunks.filter(chunk => chunk.kind === 'done' || chunk.kind === 'error')
  assert.equal(terminals.length, 1, `exatamente um terminal (kinds: ${kindsOf(chunks).join(', ')})`)
  assert.equal(chunks.at(-1)?.kind, terminals[0]?.kind, 'o terminal é o último chunk')
}

/** Todos os chunks `status` do stream. */
function statusesOf(chunks: readonly BtwChunk[]): StatusChunk[] {
  return chunks.filter((chunk): chunk is StatusChunk => chunk.kind === 'status')
}

/** Extrai o terminal `error`. */
function asError(chunks: readonly BtwChunk[]): ErrorChunk {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'error', `esperava error, veio ${kindsOf(chunks).join(', ')}`)
  return last as ErrorChunk
}

/** Extrai o terminal `done`. */
function asDone(chunks: readonly BtwChunk[]): DoneChunk {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'done', `esperava done, veio ${kindsOf(chunks).join(', ')}`)
  return last as DoneChunk
}

/** Extrai o primeiro `accepted`. */
function asAccepted(chunks: readonly BtwChunk[]): AcceptedChunk {
  const first = chunks[0]
  assert.equal(first?.kind, 'accepted', `esperava accepted, veio ${first?.kind ?? 'nada'}`)
  return first as AcceptedChunk
}

/** Texto concatenado dos `text-delta`. */
function textOf(chunks: readonly BtwChunk[]): string {
  return chunks
    .filter((chunk): chunk is Extract<BtwChunk, { kind: 'text-delta' }> => chunk.kind === 'text-delta')
    .map(chunk => chunk.text)
    .join('')
}

/** Drena um gerador de chunks. */
async function drain(gen: AsyncGenerator<BtwChunk, void, void>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

/** Espera (sem sleep fixo) até o predicado ficar verdadeiro. */
async function waitFor(predicate: () => boolean, label: string, deadlineMs = 10_000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > deadlineMs) assert.fail(`timed out waiting for ${label}`)
    await tick()
  }
}

/** Espera o `FakeClock` registrar um timer de `ms` (o watchdog tem 600 000). */
async function waitForTimer(clock: FakeClock, ms: number, label: string): Promise<void> {
  await waitFor(() => clock.timers().some(timer => timer.ms === ms), label)
}

/**
 * Dirige o `FakeClock` até o `promise` assentar, avançando o TEMPO até o
 * próximo timer agendado (menos o watchdog, que é o teto e não deve disparar
 * por acidente). Nunca dorme de verdade: `tick()` só cede o event loop para o
 * IO local (HTTP no loopback) progredir.
 * @param promise - promessa do `ask` (drenagem dos chunks).
 * @param clock - relógio fake injetado no núcleo.
 * @param label - rótulo do diagnóstico.
 * @returns o valor da promessa.
 */
async function settle<T>(promise: Promise<T>, clock: FakeClock, label: string): Promise<T> {
  let done = false
  void promise.then(() => { done = true }, () => { done = true })
  for (let step = 0; step < 20_000; step += 1) {
    if (done) return promise
    const next = clock.timers().find(timer => timer.ms !== WATCHDOG_MS)
    if (next === undefined) {
      await tick()
      continue
    }
    const delta = next.at - clock.now()
    if (delta > 0) await clock.advance(delta)
    else await tick()
  }
  assert.fail(`timed out settling ${label}`)
}

/**
 * Coleta os chunks dirigindo o `FakeClock` APENAS pelas esperas de retry
 * CONHECIDAS (o caso sabe o `Retry-After`/backoff esperado). Depois da última
 * espera o resto é IO real no loopback: só se cede o event loop (`tick`), sem
 * avançar timers de silêncio/watchdog por acidente.
 * @param gen - gerador do `ask`.
 * @param clock - relógio fake injetado.
 * @param delays - atrasos esperados, em ordem (ms).
 * @returns os chunks coletados.
 */
async function collectDriven(
  gen: AsyncGenerator<BtwChunk, void, void>,
  clock: FakeClock,
  delays: readonly number[],
): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  let done = false
  const pending = (async (): Promise<void> => {
    for await (const chunk of gen) chunks.push(chunk)
  })()
  void pending.then(() => { done = true }, () => { done = true })
  for (const delay of delays) {
    await waitForTimer(clock, delay, `espera de retry de ${delay} ms`)
    await clock.advance(delay)
  }
  await waitFor(() => done, 'fim do ask')
  await pending
  return chunks
}

// ────────────────────────────────────────────────────────────────────────────
// Mundo REAL: adaptador DeepSeek do checkout contra o llm-mock-server
// ────────────────────────────────────────────────────────────────────────────

/** Comportamentos do mock-server usados nos casos. */
type MockBehavior =
  | 'rate_limit'
  | 'server_error'
  | 'service_unavailable'
  | 'auth_error'
  | 'invalid_request'
  | 'context_overflow'
  | 'quota_exceeded'
  | 'partial_disconnect'
  | 'success'

/** Opções de um mundo com o adaptador REAL. */
interface RealWorldOptions {
  /** Sequência de comportamentos do mock (um por pedido HTTP). */
  readonly sequence: readonly MockBehavior[]
  /** Repete o último comportamento (esgotamento). */
  readonly repeatLast?: boolean
  /** `Retry-After` do mock em ms (429/503). */
  readonly retryAfterMs?: number
  /** Texto emitido antes de uma desconexão parcial. */
  readonly partialText?: string
  /** Snapshot de config do núcleo. */
  readonly config?: DeepPartial<BtwConfig>
  /** `retryPolicy.maxRetries` exposta pelo adaptador. */
  readonly maxRetries?: number
}

/** Handle de um mundo real (mock-server + adaptador DeepSeek). */
interface RealWorld {
  readonly comp: LightComposition
  readonly clock: FakeClock
  readonly core: BtwCore
  readonly retries: RetryNotice[]
  /** Pedidos HTTP vistos pelo mock. */
  readonly requests: number
  /**
   * Roda uma pergunta lateral e devolve os chunks.
   * @param question - pergunta lateral.
   * @param delays - esperas de retry esperadas (ms), dirigidas no FakeClock.
   */
  ask(question?: string, delays?: readonly number[]): Promise<BtwChunk[]>
  close(): Promise<void>
}

/** Monta o adaptador DeepSeek real apontando para `baseURL` no `ctx` do mundo. */
async function mountDeepseek(
  comp: LightComposition,
  dsh: Dsh,
  baseURL: string,
  maxRetries: number,
): Promise<void> {
  const ctx = comp.ctx as unknown as { plugin(plugin: unknown, config?: unknown): PromiseLike<unknown> }
  await ctx.plugin(pluginOf(dsh, 'deepseekExtensions'))
  await ctx.plugin(pluginOf(dsh, 'deepseekAuth'))
  await ctx.plugin(dsh.llmDeepseekApiKey, {
    baseURL,
    streamIdleTimeoutMs: 5000,
    retryPolicy: { mode: 'normal', maxRetries },
  })
}

/**
 * Cria um mundo com o adaptador DeepSeek REAL e o `llm-mock-server` do
 * checkout: é o caminho de fidelidade para 429/500/503 e para a taxonomia de
 * erro do `transport.ts`.
 * @param options - sequência de comportamentos e overrides.
 * @returns o mundo (fechar com `close()`).
 */
async function realWorld(options: RealWorldOptions): Promise<RealWorld> {
  const dsh = await modules()
  const comp = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }] })
  let mock: { baseURL: string; requests: readonly unknown[]; close(): Promise<void> } | undefined
  try {
    const startMock = (dsh.llmMockServer as unknown as {
      startMockLlmServer(options: unknown): Promise<{ baseURL: string; requests: readonly unknown[]; close(): Promise<void> }>
    }).startMockLlmServer
    mock = await startMock({
      apiKey: MOCK_API_KEY,
      sequence: [...options.sequence],
      repeatLast: options.repeatLast ?? false,
      successText: 'resposta real',
      ...options.retryAfterMs === undefined ? {} : { retryAfterMs: options.retryAfterMs },
      ...options.partialText === undefined ? {} : { partialText: options.partialText },
    })
    const server = mock
    await mountDeepseek(comp, dsh, server.baseURL, options.maxRetries ?? 5)
    const builder = comp.newSession({ route: { provider: 'deepseek-official', model: 'mock-model' } })
    builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
    const sessionId = String(builder.session.id)
    const clock = new FakeClock()
    const retries: RetryNotice[] = []
    const core = new BtwCore(comp.ctx, options.config ?? {}, {
      scheduler: clock,
      random: () => 0.5,
      onRetry: (info: RetryNotice) => { retries.push(info) },
    })
    return {
      comp,
      clock,
      core,
      retries,
      get requests() { return server.requests.length },
      async ask(question = 'pergunta lateral', delays: readonly number[] = []): Promise<BtwChunk[]> {
        return collectDriven(core.ask(sessionId, question), clock, delays)
      },
      async close(): Promise<void> {
        await comp.close()
        await server.close()
      },
    }
  } catch (error) {
    await comp.close()
    await mock?.close()
    throw error
  }
}

/** Executa um mundo real e fecha no `finally`. */
async function withRealWorld<T>(options: RealWorldOptions, run: (world: RealWorld) => Promise<T>): Promise<T> {
  const world = await realWorld(options)
  try {
    return await run(world)
  } finally {
    await world.close()
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Mundo HTTP customizado (402/504 e stall — status que o mock não tem)
// ────────────────────────────────────────────────────────────────────────────

/** Pedido HTTP observado pelo servidor customizado. */
interface CustomRequest {
  readonly attempt: number
  readonly url: string
  /** `true` quando o cliente fechou a conexão antes do fim. */
  closed: boolean
}

/** Handle do servidor HTTP customizado. */
interface CustomServer {
  readonly baseURL: string
  readonly requests: CustomRequest[]
  close(): Promise<void>
}

/** Escreve um evento SSE no formato do protocolo Messages. */
function writeSse(res: ServerResponse, payload: Record<string, unknown>): void {
  res.write(`event: ${String(payload['type'])}\ndata: ${JSON.stringify(payload)}\n\n`)
}

/** Responde um erro HTTP JSON no formato do provedor. */
function httpError(res: ServerResponse, status: number, message: string, code: string): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ error: { message, type: 'mock_error', code } }))
}

/** Responde um sucesso SSE completo (`end_turn`) com o texto dado. */
function sseSuccess(res: ServerResponse, text = 'resposta real'): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  })
  res.flushHeaders()
  writeSse(res, {
    type: 'message_start',
    message: { id: 'custom-message', type: 'message', role: 'assistant', model: 'mock-model', content: [], usage: { input_tokens: 3, output_tokens: 0 } },
  })
  writeSse(res, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  writeSse(res, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })
  writeSse(res, { type: 'content_block_stop', index: 0 })
  writeSse(res, { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 4 } })
  writeSse(res, { type: 'message_stop' })
  res.end()
}

/**
 * Sobe um servidor `node:http` mínimo (porta 0, loopback) com o ROTEIRO dado —
 * o adaptador DeepSeek REAL fala com ele.
 * @param handler - decide a resposta por índice (0-based) e registra eventos.
 * @returns o handle (fechar com `close()`).
 */
async function customServer(
  handler: (attempt: number, req: IncomingMessage, res: ServerResponse) => void,
): Promise<CustomServer> {
  const requests: CustomRequest[] = []
  const server = createServer((req, res) => {
    const attempt = requests.length
    const record: CustomRequest = { attempt, url: req.url ?? '', closed: false }
    requests.push(record)
    req.on('error', () => {})
    res.on('close', () => { record.closed = true })
    handler(attempt, req, res)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { resolve() })
  })
  const address = server.address()
  assert.ok(address !== null && typeof address === 'object', 'servidor customizado na porta 0')
  return {
    baseURL: `http://127.0.0.1:${address.port}`,
    requests,
    async close(): Promise<void> {
      server.closeAllConnections?.()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    },
  }
}

/** Mundo com o servidor CUSTOMIZADO (adaptador DeepSeek real). */
interface CustomWorld {
  readonly server: CustomServer
  readonly clock: FakeClock
  readonly core: BtwCore
  /** Sessão-pai viva usada por `ask`. */
  readonly sessionId: string
  ask(question?: string, delays?: readonly number[]): Promise<BtwChunk[]>
  close(): Promise<void>
}

/**
 * Cria um mundo apontando o adaptador DeepSeek real para um servidor HTTP
 * customizado.
 * @param server - servidor já escutando.
 * @param config - snapshot de config do núcleo.
 * @returns o mundo (fechar com `close()`).
 */
async function customWorld(server: CustomServer, config?: DeepPartial<BtwConfig>): Promise<CustomWorld> {
  const dsh = await modules()
  const comp = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }] })
  try {
    await mountDeepseek(comp, dsh, server.baseURL, 5)
    const builder = comp.newSession({ route: { provider: 'deepseek-official', model: 'mock-model' } })
    builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
    const sessionId = String(builder.session.id)
    const clock = new FakeClock()
    const core = new BtwCore(comp.ctx, config ?? {}, { scheduler: clock, random: () => 0.5 })
    return {
      server,
      clock,
      core,
      sessionId,
      async ask(question = 'pergunta lateral', delays: readonly number[] = []): Promise<BtwChunk[]> {
        return collectDriven(core.ask(sessionId, question), clock, delays)
      },
      async close(): Promise<void> {
        await comp.close()
      },
    }
  } catch (error) {
    await comp.close()
    throw error
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Mundo LIGHT (adaptador scripted/dublê + FakeClock)
// ────────────────────────────────────────────────────────────────────────────

/** Handle de um mundo light. */
interface LightWorld {
  readonly comp: LightComposition
  readonly clock: FakeClock
  readonly core: BtwCore
  readonly retries: RetryNotice[]
  readonly sessionId: string
  ask(question?: string): Promise<BtwChunk[]>
  close(): Promise<void>
}

/**
 * Cria um mundo light (LlmRuntime/sessão reais, modelo scripted) com
 * `FakeClock` para retry/stall.
 * @param options - script, política de retry e config.
 * @returns o mundo (fechar com `close()`).
 */
async function lightWorld(options: {
  readonly script: readonly ScriptedTurn[]
  readonly repeatLast?: boolean
  readonly retryPolicy?: { maxRetries: number; retryableCodes?: string[] }
  readonly config?: DeepPartial<BtwConfig>
}): Promise<LightWorld> {
  const comp = await composeLight({
    script: options.script,
    repeatLast: options.repeatLast ?? false,
    ...options.retryPolicy === undefined ? {} : { retryPolicy: options.retryPolicy },
  })
  const builder = comp.newSession()
  builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
  const sessionId = String(builder.session.id)
  const clock = new FakeClock()
  const retries: RetryNotice[] = []
  const core = new BtwCore(comp.ctx, options.config ?? {}, {
    scheduler: clock,
    random: () => 0.5,
    onRetry: (info: RetryNotice) => { retries.push(info) },
  })
  return {
    comp,
    clock,
    core,
    retries,
    sessionId,
    async ask(question = 'pergunta lateral'): Promise<BtwChunk[]> {
      const pending = drain(core.ask(sessionId, question))
      return settle(pending, clock, `ask light (${question})`)
    },
    async close(): Promise<void> {
      await comp.close()
    },
  }
}

/** Executa um mundo light e fecha no `finally`. */
async function withLightWorld<T>(
  options: Parameters<typeof lightWorld>[0],
  run: (world: LightWorld) => Promise<T>,
): Promise<T> {
  const world = await lightWorld(options)
  try {
    return await run(world)
  } finally {
    await world.close()
  }
}

/** Turno feliz. */
function okTurn(text = 'ok'): ScriptedTurn {
  return { blocks: [{ type: 'text', text }] }
}

/** Turno que falha depois de `chunks` chunks. */
function failTurn(code: string, options: { chunks?: number; providerRetryAfterMs?: number; status?: number } = {}): ScriptedTurn {
  return {
    blocks: [{ type: 'text', text: 'x' }],
    throwAfterChunks: {
      chunks: options.chunks ?? 1,
      code,
      message: `falha ${code}`,
      ...options.providerRetryAfterMs === undefined ? {} : { providerRetryAfterMs: options.providerRetryAfterMs },
      ...options.status === undefined ? {} : { status: options.status },
    },
  }
}

// ════════════════════════════════════════════════════════════════════════════
// R1–R2 — 429 (rate-limit) com Retry-After e esgotamento
// ════════════════════════════════════════════════════════════════════════════

describe('R1–R2 — 429 rate-limit com Retry-After', { skip: realSkip }, () => {
  it('R1 rate_limit,rate_limit,success ⇒ status(retrying 1/3 e 2/3) antes de cada espera, 3 pedidos', async () => {
    await withRealWorld({
      sequence: ['rate_limit', 'rate_limit', 'success'],
      retryAfterMs: 1000,
    }, async (world) => {
      const chunks = await world.ask('pergunta lateral', [1000, 1000])
      assertGrammar(chunks)
      assert.deepEqual(kindsOf(chunks).filter(kind => kind !== 'text-delta'), [
        'accepted', 'status', 'status', 'usage', 'done',
      ])
      const statuses = statusesOf(chunks)
      assert.equal(statuses.length, 2)
      assert.deepEqual(statuses.map(status => status.attempt), [1, 2])
      assert.deepEqual(statuses.map(status => status.maxAttempts), [3, 3], 'maxAttempts = min(política 5, teto 3)')
      assert.deepEqual(statuses.map(status => status.state), ['retrying', 'retrying'])
      assert.deepEqual(statuses.map(status => status.reason), ['rate-limit', 'rate-limit'])
      assert.deepEqual(statuses.map(status => status.httpStatus), [429, 429])
      assert.deepEqual(statuses.map(status => status.retryAfterMs), [1000, 1000], 'espera REAL = Retry-After')
      assert.equal(world.requests, 3, '1 pedido + 2 retries')
      assert.deepEqual(world.retries.map(info => info.delayMs), [1000, 1000])
      assert.equal(world.clock.pending(), 0)
      assert.equal(asDone(chunks).exchange.answer, 'resposta real')
    })
  })

  it('R2 429 esgotado ⇒ 1 + teto pedidos, error{rate-limit, retryable, httpStatus 429}', async () => {
    await withRealWorld({
      sequence: ['rate_limit'],
      repeatLast: true,
      retryAfterMs: 1000,
    }, async (world) => {
      const chunks = await world.ask('pergunta lateral', [1000, 1000, 1000])
      assertGrammar(chunks)
      assert.equal(world.requests, 1 + SIDE_RETRY_CEILING, 'teto próprio da F1-08 (4 pedidos)')
      const statuses = statusesOf(chunks)
      assert.deepEqual(statuses.map(status => status.attempt), [1, 2, 3])
      assert.deepEqual(statuses.map(status => status.maxAttempts), [3, 3, 3])
      const error = asError(chunks)
      assert.equal(error.code, 'btw/provider')
      assert.equal(error.retryable, true)
      assert.equal(error.reason, 'rate-limit')
      assert.equal(error.httpStatus, 429)
      assert.equal(error.retryAfterMs, 1000)
      assert.equal(world.clock.pending(), 0)
    })
  })
})

// ════════════════════════════════════════════════════════════════════════════
// R3–R6 — falhas DEFINITIVAS: 1 pedido, nenhum status
// ════════════════════════════════════════════════════════════════════════════

describe('R3–R6 — falhas definitivas (1 pedido, sem status)', { skip: realSkip }, () => {
  /** Linha da tabela: comportamento do mock ⇒ reason/código esperados. */
  const CASES: readonly {
    readonly behavior: MockBehavior
    readonly reason: BtwFailureReason
    readonly code: string
    readonly httpStatus: number
  }[] = [
    { behavior: 'quota_exceeded', reason: 'quota', code: 'btw/provider', httpStatus: 429 },
    { behavior: 'auth_error', reason: 'auth', code: 'btw/provider', httpStatus: 401 },
    { behavior: 'invalid_request', reason: 'invalid-request', code: 'btw/invalid-request', httpStatus: 400 },
    { behavior: 'context_overflow', reason: 'context-window', code: 'btw/too-long', httpStatus: 400 },
  ]

  for (const line of CASES) {
    it(`R3/R4/R5/R6 ${line.behavior} ⇒ 1 pedido, reason=${line.reason}, sem status`, async () => {
      await withRealWorld({ sequence: [line.behavior] }, async (world) => {
        const chunks = await world.ask()
        assertGrammar(chunks)
        assert.equal(world.requests, 1, 'falha definitiva: NUNCA retenta')
        assert.equal(statusesOf(chunks).length, 0, 'nenhum status para falha não retentável')
        const error = asError(chunks)
        assert.equal(error.code, line.code)
        assert.equal(error.reason, line.reason)
        assert.equal(error.retryable, false)
        assert.equal(error.httpStatus, line.httpStatus)
        assert.equal(world.clock.pending(), 0)
      })
    })
  }
})

// ════════════════════════════════════════════════════════════════════════════
// R7 — 503 (overloaded)
// ════════════════════════════════════════════════════════════════════════════

describe('R7 — 503 overloaded', { skip: realSkip }, () => {
  it('service_unavailable,success ⇒ status(reason overloaded, httpStatus 503) e sucesso', async () => {
    await withRealWorld({ sequence: ['service_unavailable', 'success'] }, async (world) => {
      const chunks = await world.ask('pergunta lateral', [500])
      assertGrammar(chunks)
      const statuses = statusesOf(chunks)
      assert.equal(statuses.length, 1)
      assert.equal(statuses[0]?.state, 'retrying')
      assert.equal(statuses[0]?.reason, 'overloaded')
      assert.equal(statuses[0]?.httpStatus, 503)
      assert.equal(statuses[0]?.attempt, 1)
      assert.equal(world.requests, 2)
      assert.equal(asDone(chunks).exchange.answer, 'resposta real')
      assert.equal(world.clock.pending(), 0)
    })
  })
})

// ════════════════════════════════════════════════════════════════════════════
// R8 — 402 e 504 de um servidor node:http mínimo (adaptador REAL)
// ════════════════════════════════════════════════════════════════════════════

describe('R8 — 402 e 504 via servidor node:http mínimo', { skip: realSkip }, () => {
  it('R8a 402 ⇒ quota, 1 pedido, sem status', async () => {
    const server = await customServer((_attempt, _req, res) => {
      httpError(res, 402, 'mock insufficient balance', 'insufficient_balance')
    })
    const world = await customWorld(server)
    try {
      const chunks = await world.ask()
      assertGrammar(chunks)
      assert.equal(server.requests.length, 1)
      assert.equal(statusesOf(chunks).length, 0)
      const error = asError(chunks)
      assert.equal(error.code, 'btw/provider')
      assert.equal(error.reason, 'quota')
      assert.equal(error.retryable, false)
      assert.equal(error.httpStatus, 402)
      assert.equal(world.clock.pending(), 0)
    } finally {
      await world.close()
      await server.close()
    }
  })

  it('R8b 504,200 ⇒ status(reason gateway-timeout, httpStatus 504) + sucesso', async () => {
    const server = await customServer((attempt, _req, res) => {
      if (attempt === 0) {
        httpError(res, 504, 'mock gateway timeout', 'gateway_timeout')
        return
      }
      sseSuccess(res)
    })
    const world = await customWorld(server)
    try {
      const chunks = await world.ask('pergunta lateral', [500])
      assertGrammar(chunks)
      const statuses = statusesOf(chunks)
      assert.equal(statuses.length, 1)
      assert.equal(statuses[0]?.reason, 'gateway-timeout')
      assert.equal(statuses[0]?.httpStatus, 504)
      assert.equal(server.requests.length, 2)
      assert.equal(asDone(chunks).exchange.answer, 'resposta real')
      assert.equal(world.clock.pending(), 0)
    } finally {
      await world.close()
      await server.close()
    }
  })

  it('R8c 422 ⇒ invalid-request, 1 pedido HTTP, sem status (4xx não retenta)', async () => {
    const server = await customServer((_attempt, _req, res) => {
      httpError(res, 422, 'mock unprocessable entity', 'unprocessable_entity')
    })
    const world = await customWorld(server)
    try {
      const chunks = await world.ask()
      assertGrammar(chunks)
      assert.equal(server.requests.length, 1, 'exatamente UM pedido HTTP')
      assert.equal(statusesOf(chunks).length, 0, 'sem status para 422')
      const error = asError(chunks)
      assert.equal(error.code, 'btw/invalid-request')
      assert.equal(error.reason, 'invalid-request')
      assert.equal(error.retryable, false)
      assert.equal(error.httpStatus, 422)
      assert.equal(world.clock.pending(), 0)
    } finally {
      await world.close()
      await server.close()
    }
  })
})

// ════════════════════════════════════════════════════════════════════════════
// R9 — stall: silêncio do provedor (waiting) + first-chunk-timeout
// ════════════════════════════════════════════════════════════════════════════

describe('R9 — silêncio do provedor', { skip: realSkip }, () => {
  it('stall ⇒ waiting em stalledNoticeMs e a cada repeat; first-chunk-timeout; abort observado; 0 timers', async () => {
    const server = await customServer((_attempt, _req, res) => {
      // SSE aberto SEM corpo: o adaptador fica vivo (keep-alive) e calado.
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      })
      res.flushHeaders()
    })
    const world = await customWorld(server, {
      resilience: { stalledNoticeMs: 1000, stalledRepeatMs: 2000, firstChunkTimeoutMs: 5000 },
    })
    try {
      const chunks: BtwChunk[] = []
      const pending = (async (): Promise<void> => {
        for await (const chunk of world.core.ask(world.sessionId, 'pergunta lateral')) chunks.push(chunk)
      })()
      // O pedido HTTP precisa CHEGAR ao servidor (IO real no loopback) antes de
      // o relógio fake avançar; senão o 1.º chunk nunca foi pedido.
      await waitFor(() => server.requests.length === 1, 'pedido HTTP no servidor de stall')
      // 1.º aviso de silêncio em stalledNoticeMs.
      await waitForTimer(world.clock, 1000, 'aviso de silêncio (1000 ms)')
      await world.clock.advance(1000)
      await waitFor(() => statusesOf(chunks).length === 1, 'primeiro status waiting')
      // Repetição em stalledRepeatMs (2000).
      await waitForTimer(world.clock, 2000, 'repetição do aviso (2000 ms)')
      await world.clock.advance(2000)
      await waitFor(() => statusesOf(chunks).length === 2, 'segundo status waiting')
      // Teto do 1.º chunk em firstChunkTimeoutMs (5000): aborta SEM retry.
      await world.clock.advance(2000)
      await pending
      const waiting = statusesOf(chunks)
      assert.deepEqual(waiting.map(status => status.state), ['waiting', 'waiting'])
      assert.deepEqual(waiting.map(status => status.elapsedMs), [1000, 3000])
      assert.equal(server.requests.length, 1, 'first-chunk-timeout NÃO retenta sozinho')
      await waitFor(() => server.requests[0]?.closed === true, 'o abort chega ao adaptador (socket fechado)')
      const error = asError(chunks)
      assert.equal(error.code, 'btw/provider')
      assert.equal(error.reason, 'first-chunk-timeout')
      assert.equal(error.retryable, true)
      assert.equal(world.clock.pending(), 0, 'nenhum timer pendente depois do fim')
    } finally {
      await world.close()
      await server.close()
    }
  })
})

// ════════════════════════════════════════════════════════════════════════════
// R10 — partial_disconnect (falha DEPOIS do conteúdo)
// ════════════════════════════════════════════════════════════════════════════

describe('R10 — falha depois do conteúdo', { skip: realSkip }, () => {
  it('partial_disconnect ⇒ 1 pedido, texto parcial preservado, error{network, retryable}', async () => {
    await withRealWorld({ sequence: ['partial_disconnect'], partialText: 'par' }, async (world) => {
      const chunks = await world.ask()
      assertGrammar(chunks)
      assert.equal(world.requests, 1, 'nunca retenta depois do 1.º delta')
      assert.equal(textOf(chunks), 'par', 'texto parcial já enviado permanece')
      assert.equal(statusesOf(chunks).length, 0)
      const error = asError(chunks)
      assert.equal(error.reason, 'network')
      assert.equal(error.retryable, true)
      assert.equal(world.clock.pending(), 0)
    })
  })
})

// ════════════════════════════════════════════════════════════════════════════
// R11 — inferência local serializada (sem fila inventada; waiting real)
// ════════════════════════════════════════════════════════════════════════════

/** Adaptador-dublê serializado: mutex + latência por chamada no FakeClock. */
interface SerialAdapterHandle {
  readonly adapter: LlmAdapter
  /** Chamadas iniciadas, na ordem. */
  readonly calls: readonly GenerateOptions[]
  /** Máximo de chamadas CONCORRENTES dentro do backend (prova a serialização). */
  maxActive: number
  /** Libera uma barreira opcional na entrada da 1.ª chamada. */
  gate: Promise<void> | undefined
  openGate(): void
}

/**
 * Cria o adaptador serializado:
 * - `stream()` espera a chamada anterior terminar (mutex do backend local);
 * - a latência de cada chamada é um `clock.sleep`, então o teste dirige o
 *   tempo com `advance()`;
 * - `gate` bloqueia a entrada até `openGate()` (admissão concorrente).
 */
function createSerialAdapter(dsh: Dsh, clock: FakeClock, latencyMs = 500): SerialAdapterHandle {
  const AdapterBase = dsh.llm.LlmAdapter as unknown as new () => LlmAdapter
  const calls: GenerateOptions[] = []
  let queue: Promise<void> = Promise.resolve()
  let active = 0
  let releaseGate: (() => void) | undefined
  const handle: SerialAdapterHandle = {
    adapter: undefined as unknown as LlmAdapter,
    calls,
    maxActive: 0,
    gate: undefined,
    openGate(): void {
      releaseGate?.()
      releaseGate = undefined
    },
  }
  class SerialAdapter extends AdapterBase {
    override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
      return { provider, id: model, name: model } as LlmResolvedModelInfo
    }

    override providerRetryPolicy(): ReturnType<typeof dsh.llm.resolveRetryPolicy> {
      return dsh.llm.resolveRetryPolicy({ mode: 'normal', maxRetries: 5 }, 'serial')
    }

    override async *stream(request: GenerateOptions): AsyncIterable<never> {
      calls.push(request)
      let releaseCurrent: () => void = () => {}
      const current = new Promise<void>((resolve) => { releaseCurrent = resolve })
      const previous = queue
      queue = current
      await previous
      try {
        if (handle.gate !== undefined) await handle.gate
        active += 1
        handle.maxActive = Math.max(handle.maxActive, active)
        await clock.sleep(latencyMs)
        yield { type: 'block-start', index: 0, blockType: 'text' } as never
        yield { type: 'text-delta', index: 0, text: 'serial' } as never
        yield { type: 'finish', reason: { kind: 'stop' } } as never
      } finally {
        active -= 1
        releaseCurrent()
      }
    }
  }
  ;(handle as { adapter: LlmAdapter }).adapter = new SerialAdapter()
  return handle
}

describe('R11 — backend serial (inferência local)', { skip: realSkip }, () => {
  it('R11a maxActiveGlobal=1 ⇒ 2.ª pergunta recusa btw/busy NA HORA (sem fila/status)', async () => {
    const comp = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }] })
    try {
      const clock = new FakeClock()
      const serial = createSerialAdapter(comp.dsh, clock)
      const unregister = comp.ctx.llm.registerAdapter(['serial'], serial.adapter)
      try {
        const first = comp.newSession({ route: { provider: 'serial', model: 'serial-model' } })
        first.user('q1').assistantText('a1').endStep().endTurn()
        const second = comp.newSession({ route: { provider: 'serial', model: 'serial-model' } })
        second.user('q2').assistantText('a2').endStep().endTurn()
        let openGate: () => void = () => {}
        serial.gate = new Promise<void>((resolve) => { openGate = resolve })
        const core = new BtwCore(comp.ctx, { limits: { maxActiveGlobal: 1 } }, {
          scheduler: clock,
          random: () => 0.5,
        })
        const firstPending = drain(core.ask(String(first.session.id), 'primeira'))
        await waitFor(() => serial.calls.length === 1, 'primeiro pedido no adaptador')
        const secondChunks = await drain(core.ask(String(second.session.id), 'segunda'))
        assertGrammar(secondChunks)
        assert.equal(statusesOf(secondChunks).length, 0, 'recusa imediata não emite status')
        const refusal = asError(secondChunks)
        assert.equal(refusal.code, 'btw/busy')
        assert.equal(refusal.retryable, true)
        assert.equal(serial.calls.length, 1, 'a 2.ª pergunta NUNCA chega ao backend (sem fila)')
        openGate()
        const firstChunks = await settle(firstPending, clock, 'primeira pergunta')
        assertGrammar(firstChunks)
        assert.equal(asDone(firstChunks).exchange.answer, 'serial')
        assert.equal(serial.maxActive, 1, 'backend serializado')
        assert.equal(clock.pending(), 0)
      } finally {
        unregister()
      }
    } finally {
      await comp.close()
    }
  })

  it('R11b maxActiveGlobal=4 + backend serial ⇒ waiting em todas e todas concluem em ordem', async () => {
    const comp = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }] })
    try {
      const clock = new FakeClock()
      const serial = createSerialAdapter(comp.dsh, clock, 5000)
      const unregister = comp.ctx.llm.registerAdapter(['serial'], serial.adapter)
      try {
        const sessions: Session[] = []
        for (let index = 0; index < 3; index += 1) {
          const builder = comp.newSession({ route: { provider: 'serial', model: 'serial-model' } })
          builder.user(`q${index}`).assistantText(`a${index}`).endStep().endTurn()
          sessions.push(builder.session)
        }
        const core = new BtwCore(comp.ctx, {
          limits: { maxActiveGlobal: 4 },
          resilience: { stalledNoticeMs: 1000, stalledRepeatMs: 1000, firstChunkTimeoutMs: 120000 },
        }, { scheduler: clock, random: () => 0.5 })
        const results: BtwChunk[][] = [[], [], []]
        const settled = [false, false, false]
        sessions.forEach((session, index) => {
          const pending = drain(core.ask(String(session.id), `lateral ${index}`))
          void pending.then((chunks) => {
            results[index] = chunks
            settled[index] = true
          }, () => { settled[index] = true })
        })
        for (let step = 0; step < 20_000 && !settled.every(Boolean); step += 1) {
          const next = clock.timers().find(timer => timer.ms !== WATCHDOG_MS)
          if (next === undefined) {
            await tick()
            continue
          }
          const delta = next.at - clock.now()
          if (delta > 0) await clock.advance(delta)
          else await tick()
        }
        assert.deepEqual(settled, [true, true, true], 'as 3 perguntas concluem')
        for (const chunks of results) {
          assertGrammar(chunks)
          const waiting = statusesOf(chunks).filter(status => status.state === 'waiting')
          assert.ok(waiting.length >= 1, `silêncio do backend serial vira waiting (kinds: ${kindsOf(chunks).join(', ')})`)
          assert.equal(statusesOf(chunks).filter(status => status.state === 'queued').length, 0, 'nenhuma fila inventada')
          assert.equal(asDone(chunks).exchange.answer, 'serial')
        }
        assert.equal(serial.calls.length, 3)
        assert.equal(serial.maxActive, 1, 'o backend local serializa de verdade')
        assert.equal(clock.pending(), 0)
      } finally {
        unregister()
      }
    } finally {
      await comp.close()
    }
  })
})

// ════════════════════════════════════════════════════════════════════════════
// R12 — propriedade: exatamente um terminal em TODO cenário
// ════════════════════════════════════════════════════════════════════════════

describe('R12 — todo cenário termina em exatamente um done|error', () => {
  /** Cenários do adaptador scripted (sem DSH real além do light). */
  const SCENARIOS: readonly {
    readonly label: string
    readonly script: readonly ScriptedTurn[]
    readonly repeatLast?: boolean
  }[] = [
    { label: 'sucesso', script: [okTurn()] },
    { label: 'retry e sucesso', script: [failTurn('RATE_LIMIT', { providerRetryAfterMs: 1000 }), okTurn()] },
    { label: 'retry esgotado', script: [failTurn('SERVER')], repeatLast: true },
    { label: 'falha definitiva', script: [failTurn('AUTH')], repeatLast: true },
    { label: 'falha depois do conteúdo', script: [failTurn('TRANSPORT', { chunks: 3 })], repeatLast: true },
    { label: 'resposta vazia', script: [{ blocks: [], finish: { kind: 'error', failure: { code: 'EMPTY_RESPONSE', message: 'vazio' } } }], repeatLast: true },
  ]

  for (const scenario of SCENARIOS) {
    it(`R12 ${scenario.label}`, { skip: dshSkip() }, async () => {
      await withLightWorld({ script: scenario.script, repeatLast: scenario.repeatLast, retryPolicy: { maxRetries: 5 } }, async (world) => {
        const chunks = await world.ask()
        assertGrammar(chunks)
        // `accepted` primeiro e o terminal por último; estado nunca "accepting"
        // (a view/estado de espera é outro nível — o chunk terminal encerra).
        assert.equal(chunks[0]?.kind, 'accepted')
        assert.equal(chunks.filter(chunk => chunk.kind === 'error' || chunk.kind === 'done').length, 1)
        assert.equal(chunks.at(-1)?.kind === 'error' || chunks.at(-1)?.kind === 'done', true)
      })
    })
  }
})

// ════════════════════════════════════════════════════════════════════════════
// R13–R15 — saneamento, tabela de reason e teto do modo always
// ════════════════════════════════════════════════════════════════════════════

describe('R13 — sanitizeProviderMessage não deixa passar segredo', () => {
  it('R13 redige sk-…, Bearer … e token= em URL; nunca imprime segredo', () => {
    const samples = [
      'Incorrect API key provided: sk-live-abcdef1234567890',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.signature',
      'request failed: https://api.example.com/v1?token=s3cr3t-value&x=1',
      'bad key in url https://host/v1?api_key=ABCDEF123456&model=x',
      'chave: api_key=super-secret-value',
    ]
    const secrets = ['sk-live-abcdef1234567890', 'eyJhbGciOiJIUzI1NiJ9.payload.signature', 's3cr3t-value', 'ABCDEF123456', 'super-secret-value']
    for (const sample of samples) {
      const sanitized = sanitizeProviderMessage(sample)
      for (const secret of secrets) {
        assert.equal(sanitized.includes(secret), false, `segredo vazou: ${secret} em ${sanitized}`)
      }
      assert.doesNotMatch(sanitized, /sk-[A-Za-z0-9_-]{6,}/, `sk- vazou: ${sanitized}`)
      assert.doesNotMatch(sanitized, /Bearer\s+[A-Za-z0-9._~+/=-]{4,}/i, `Bearer vazou: ${sanitized}`)
      assert.match(sanitized, /\[redacted\]/, `sem marca de redação: ${sanitized}`)
      assert.equal(sanitized.includes('\n'), false, 'mensagem de 1 linha')
    }
    // Uma mensagem normal continua legível e é cortada com `…`.
    assert.match(sanitizeProviderMessage('rate limit exceeded (429)'), /rate limit exceeded \(429\)/)
    const long = sanitizeProviderMessage(`x${'a'.repeat(400)}`, 40)
    assert.ok(long.length <= 40, `teto de chars (${long.length})`)
    assert.match(long, /…$/)
    assert.equal(sanitizeProviderMessage('a\nb\tc'), 'a b c')
  })
})

describe('R14 — tabela de reason (HTTP_408 incluído) e assinatura do describeFailure', () => {
  /** Linha: código cru (+status) ⇒ code/reason/retryable/httpStatus. */
  const TABLE: readonly {
    readonly code: string
    readonly status?: number
    readonly btw: string
    readonly reason?: BtwFailureReason
    readonly retryable: boolean
    readonly httpStatus?: number
  }[] = [
    { code: 'RATE_LIMIT', status: 429, btw: 'btw/provider', reason: 'rate-limit', retryable: true, httpStatus: 429 },
    { code: 'QUOTA', status: 402, btw: 'btw/provider', reason: 'quota', retryable: false, httpStatus: 402 },
    { code: 'ACCOUNT_QUOTA', btw: 'btw/provider', reason: 'quota', retryable: false },
    { code: 'SERVER', status: 503, btw: 'btw/provider', reason: 'overloaded', retryable: true, httpStatus: 503 },
    { code: 'SERVER', status: 504, btw: 'btw/provider', reason: 'gateway-timeout', retryable: true, httpStatus: 504 },
    { code: 'SERVER', status: 500, btw: 'btw/provider', reason: 'server-error', retryable: true, httpStatus: 500 },
    { code: 'SERVER', status: 503, btw: 'btw/provider', reason: 'overloaded', retryable: true, httpStatus: 503 },
    { code: 'TIMEOUT', btw: 'btw/provider', reason: 'timeout', retryable: true },
    { code: 'TRANSPORT', btw: 'btw/provider', reason: 'network', retryable: true },
    { code: 'STREAM_CLOSED', btw: 'btw/provider', reason: 'stream-closed', retryable: true },
    { code: 'EMPTY_RESPONSE', btw: 'btw/provider', reason: 'empty-response', retryable: true },
    { code: 'AUTH', status: 401, btw: 'btw/provider', reason: 'auth', retryable: false, httpStatus: 401 },
    { code: 'MISSING_CREDENTIAL', btw: 'btw/provider', reason: 'auth', retryable: false },
    { code: 'INVALID_REQUEST', status: 400, btw: 'btw/invalid-request', reason: 'invalid-request', retryable: false, httpStatus: 400 },
    { code: 'CONTEXT_WINDOW_EXCEEDED', btw: 'btw/too-long', reason: 'context-window', retryable: false },
    // ⚑ F4-03: 408 é o ÚNICO 4xx transitório (retry manual).
    { code: 'HTTP_408', btw: 'btw/provider', reason: 'timeout', retryable: true, httpStatus: 408 },
    { code: 'HTTP_422', btw: 'btw/invalid-request', reason: 'invalid-request', retryable: false, httpStatus: 422 },
    { code: 'HTTP_404', btw: 'btw/invalid-request', reason: 'http-error', retryable: false, httpStatus: 404 },
    { code: 'HTTP_500', btw: 'btw/provider', reason: 'server-error', retryable: true, httpStatus: 500 },
    { code: 'MALFORMED_RESPONSE', btw: 'btw/provider', reason: 'server-error', retryable: true },
    { code: 'INVALID_TOOL_ARGUMENTS', btw: 'btw/provider', reason: 'server-error', retryable: true },
    { code: 'INVALID_RESPONSE', btw: 'btw/provider', reason: 'server-error', retryable: true },
    { code: 'PI_AI_ERROR', btw: 'btw/provider', reason: 'server-error', retryable: false },
    { code: 'NO_ADAPTER', btw: 'btw/provider', reason: 'unknown', retryable: false },
    { code: 'ABORTED', btw: 'btw/aborted', retryable: false },
    { code: 'CODIGO_NOVO_DO_DSH', btw: 'btw/internal', reason: 'unknown', retryable: false },
    { code: 'FIRST_CHUNK_TIMEOUT', btw: 'btw/provider', reason: 'first-chunk-timeout', retryable: true },
  ]

  it('R14 describeFailure estende a F1-08 com reason/httpStatus', () => {
    for (const line of TABLE) {
      const described = describeFailure({
        code: line.code,
        message: `falha ${line.code}`,
        ...line.status === undefined ? {} : { status: line.status },
      })
      const label = `${line.code}${line.status === undefined ? '' : `/${line.status}`}`
      assert.equal(described.code, line.btw, `${label}: código`)
      assert.equal(described.reason, line.reason, `${label}: reason`)
      assert.equal(described.retryable, line.retryable, `${label}: retryable`)
      assert.equal(described.httpStatus, line.httpStatus, `${label}: httpStatus`)
      assert.equal(described.message.includes('\n'), false, `${label}: 1 linha`)
    }
  })

  it('R14 HTTP_408 é retentável manual e NÃO auto-retentado pelo decideRetry', () => {
    assert.equal(describeFailure({ code: 'HTTP_408', message: 'timeout' }).retryable, true)
    assert.deepEqual(
      decideRetry({
        failure: { code: 'HTTP_408', message: 'timeout', status: 408 },
        retriesDone: 0,
        policy: { mode: 'normal', maxRetries: 5, retryableCodes: ['HTTP_408'], initialDelayMs: 500, maxDelayMs: 10000, jitterRatio: 0 },
        contentEmitted: false,
        aborted: false,
        random: () => 0.5,
      }),
      { retry: false, reason: 'non-retryable' },
      'a ALLOWLIST automática continua só com os 6 transitórios da F1-08',
    )
  })

  it('R14 reclassificação por texto (rotas pi-ai sem status) e first-chunk-timeout', () => {
    assert.equal(describeFailure({ code: 'SERVER', message: '503 upstream overloaded' }).reason, 'overloaded')
    assert.equal(describeFailure({ code: 'SERVER', message: '504 gateway' }).reason, 'gateway-timeout')
    assert.equal(describeFailure({ code: 'SERVER', message: 'boom' }).reason, 'server-error')
    const described = describeFailure(new FirstChunkTimeoutError(5000))
    assert.equal(described.code, 'btw/provider')
    assert.equal(described.reason, 'first-chunk-timeout')
    assert.equal(described.retryable, true)
    assert.match(described.message, /primeiro trecho de conteúdo/i)
  })

  it('R14 statusChunk é JSON-only e omite campos ausentes', () => {
    const status = statusChunk({ state: 'retrying', attempt: 2, maxAttempts: 3, retryAfterMs: 1000 })
    assert.deepEqual(JSON.parse(JSON.stringify(status)), status)
    assert.deepEqual(Object.keys(status).sort(), ['attempt', 'kind', 'maxAttempts', 'retryAfterMs', 'state'])
    assert.equal(Object.isFrozen(status), true)
  })
})

describe('R15 — modo always limitado pelo teto próprio', () => {
  it('R15 always falhando ⇒ status 1/3, 2/3, 3/3 (maxAttempts = teto) e 4 chamadas', { skip: dshSkip() }, async () => {
    const comp = await composeLight({ script: [okTurn()] })
    try {
      const dsh = comp.dsh
      const AdapterBase = dsh.llm.LlmAdapter as unknown as new () => LlmAdapter
      const calls: GenerateOptions[] = []
      class AlwaysAdapter extends AdapterBase {
        override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
          return { provider, id: model, name: model } as LlmResolvedModelInfo
        }

        override providerRetryPolicy(): ReturnType<typeof dsh.llm.resolveRetryPolicy> {
          return dsh.llm.resolveRetryPolicy({ mode: 'always' }, 'always-f4-03')
        }

        override async *stream(request: GenerateOptions): AsyncIterable<never> {
          calls.push(request)
          yield { type: 'block-start', index: 0, blockType: 'text' } as never
          throw new dsh.llm.LlmError('always failure', 'SERVER' as never, { status: 500 })
        }
      }
      const adapter = new AlwaysAdapter()
      const unregister = comp.ctx.llm.registerAdapter(['always'], adapter)
      try {
        const builder = comp.newSession({ route: { provider: 'always', model: 'always-model' } })
        builder.user('q').assistantText('a').endStep().endTurn()
        const clock = new FakeClock()
        const core = new BtwCore(comp.ctx, {}, { scheduler: clock, random: () => 0.5 })
        const pending = drain(core.ask(String(builder.session.id), 'pergunta'))
        const chunks = await settle(pending, clock, 'always')
        assertGrammar(chunks)
        assert.equal(calls.length, 1 + SIDE_RETRY_CEILING, 'teto próprio mesmo em always')
        const statuses = statusesOf(chunks)
        assert.deepEqual(statuses.map(status => status.attempt), [1, 2, 3])
        assert.deepEqual(statuses.map(status => status.maxAttempts), [3, 3, 3])
        const error = asError(chunks)
        assert.equal(error.reason, 'server-error')
        assert.equal(error.httpStatus, 500)
        assert.equal(clock.pending(), 0)
        assert.equal(retryAllowance({
          mode: 'always',
          initialDelayMs: 500,
          maxDelayMs: 10000,
          jitterRatio: 0.1,
          maxRetries: 99,
        }), SIDE_RETRY_CEILING)
      } finally {
        unregister()
      }
    } finally {
      await comp.close()
    }
  })
})

describe('withStallTicks — relógio próprio (unidade)', () => {
  it('tick no stalledNoticeMs e a cada repeat; timeout em firstChunkTimeoutMs; 0 timers', async () => {
    const clock = new FakeClock()
    let returned = 0
    async function* silent(): AsyncGenerator<never> {
      try {
        // Silêncio real: sem timer do FakeClock na fonte (o único timer é o do
        // relógio de espera, que precisa ser limpo pelo `finally`).
        await new Promise<never>(() => {})
        yield { type: 'text-delta', index: 0, text: 'nunca' } as never
      } finally {
        returned += 1
      }
    }
    const events: string[] = []
    const pending = (async () => {
      for await (const event of withStallTicks(silent(), clock, {
        stalledNoticeMs: 1000,
        stalledRepeatMs: 2000,
        firstChunkTimeoutMs: 5000,
      })) {
        events.push(event.kind === 'tick' ? `tick:${event.elapsedMs}` : event.kind === 'timeout' ? 'timeout' : 'chunk')
      }
    })()
    await clock.advance(1000)
    await clock.advance(2000)
    await clock.advance(2000)
    await pending
    assert.deepEqual(events, ['tick:1000', 'tick:3000', 'timeout'])
    assert.equal(clock.pending(), 0, 'timers do relógio limpos no finally')
    assert.equal(returned, 0, 'o `return()` fica atrás do next() pendente; o consumidor aborta a fonte')
  })

  it('firstChunkTimeoutMs 0 desliga o teto e só avisa o silêncio', async () => {
    const clock = new FakeClock()
    async function* slow(): AsyncGenerator<never> {
      await clock.sleep(1500)
      yield { type: 'text-delta', index: 0, text: 'ok' } as never
      yield { type: 'finish', reason: { kind: 'stop' } } as never
    }
    const events: string[] = []
    const pending = (async () => {
      for await (const event of withStallTicks(slow(), clock, {
        stalledNoticeMs: 1000,
        stalledRepeatMs: 1000,
        firstChunkTimeoutMs: 0,
      })) {
        events.push(event.kind === 'tick' ? `tick:${event.elapsedMs}` : event.kind === 'timeout' ? 'timeout' : `chunk:${event.chunk.type}`)
      }
    })()
    await clock.advance(1000)
    await clock.advance(500)
    await pending
    assert.deepEqual(events, ['tick:1000', 'chunk:text-delta', 'chunk:finish'])
    assert.equal(clock.pending(), 0)
  })
})

/** Carrega o descritor Typert gerado, ou o motivo do skip offline. */
async function loadCodec(): Promise<{ schema?: { safeParse(value: unknown): { success: boolean } }; reason?: string }> {
  try {
    const descriptorPath = new URL('../../lib/typert.remote-client.js', import.meta.url)
    const module = await import(descriptorPath.href) as { default?: any; TYPERT_REMOTE?: any }
    const remote = module.default ?? module.TYPERT_REMOTE
    const codec = remote?.methods?.['btw/watch']?.result
    if (codec === undefined) return { reason: 'descritor sem btw/watch' }
    return { schema: codec.create() }
  } catch (error) {
    return { reason: `artefatos Typert não carregam (${error instanceof Error ? error.message : String(error)})` }
  }
}

/** Descritor carregado UMA vez (top-level await é permitido no módulo de teste). */
const codecLoaded = await loadCodec()

describe('codec Typert — 8.º kind `status` (artefatos regenerados)', () => {
  it('aceita status{retrying|queued|waiting} e error com reason/httpStatus', { skip: codecLoaded.reason ?? false }, () => {
    assert.ok(codecLoaded.schema !== undefined)
    const valid = [
      { kind: 'status', state: 'retrying', attempt: 2, maxAttempts: 3, retryAfterMs: 1000, reason: 'rate-limit', httpStatus: 429 },
      { kind: 'status', state: 'queued', position: 1 },
      { kind: 'status', state: 'waiting', elapsedMs: 8000 },
      { kind: 'error', code: 'btw/provider', message: 'falhou', retryable: true, reason: 'overloaded', httpStatus: 503, retryAfterMs: 250 },
    ]
    for (const sample of valid) {
      assert.equal(codecLoaded.schema.safeParse(sample).success, true, `codec rejeitou ${JSON.stringify(sample)}`)
    }
    assert.equal(codecLoaded.schema.safeParse({ kind: 'status', state: 'nope' }).success, false, 'estado desconhecido é rejeitado')
  })
})
