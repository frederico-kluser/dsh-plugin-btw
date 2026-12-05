/**
 * Testes de integração do núcleo `BtwCore.ask()` (ROADMAP F1-07, PASSO 4; T2
 * do §7.2): gramática do stream, caminho feliz, R4 (sem ferramentas),
 * degradação, abort/dispose, limites, concorrência, header fresco, políticas de
 * `sessionId` e zero-escrita na sessão-pai.
 *
 * Estrutura:
 * - `src/shared/errors.ts` — helpers puros (rodam sem o DSH);
 * - `BtwCore` com `ctx` falso — ramos de compat/leitura/seam sem o checkout;
 * - `composeLight` (`test/helpers/`, F1-06) + `ScriptedAdapter` — casos C1–C32
 *   do ROADMAP, pulados quando `DSH_CHECKOUT` não está definido
 *   (`describe(…, { skip: dshSkip() })`).
 *
 * Regras do arquivo: offline, determinístico (nada de `sleep` fixo; os gates do
 * kit seguram o stream) e cada caso valida a GRAMÁTICA (terminal único, último
 * chunk, `accepted` primeiro salvo recusa) além do mundo.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Session, SessionStore } from '@deepseek-ai/dsh-session'
import { BtwCore } from '../../src/host/service.ts'
import type { BtwCoreDeps } from '../../src/host/service.ts'
import { BtwBuildError } from '../../src/host/request-builder.ts'
import { BtwError, BTW_ERROR_CODES, errorChunk, oneLine } from '../../src/shared/errors.ts'
import { DEFAULT_BTW_CONFIG } from '../../src/shared/config.ts'
import type { BtwChunk, BtwExchange } from '../../src/shared/wire.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import type { Dsh } from '../helpers/dsh-loader.ts'
import { composeLight } from '../helpers/composition.ts'
import type { LightComposition } from '../helpers/composition.ts'
import {
  allAnsweredOpenStep,
  DEFAULT_TOOLS,
  idleConversation,
  orphanInClosedTurn,
  partialParallelBatch,
  pendingToolCall,
  streamingFirstStep,
} from '../helpers/session-builder.ts'
import type { BuilderOptions } from '../helpers/session-builder.ts'
import { assertWorldUnchanged, eventsOf, snapshotWorld } from '../helpers/diff-session.ts'

/** Motivo de skip dos casos que precisam do checkout do DSH (string vazia = rodar). */
const skipWorld = dshSkip()

type ErrorChunk = Extract<BtwChunk, { kind: 'error' }>
type AcceptedChunk = Extract<BtwChunk, { kind: 'accepted' }>
type DoneChunk = Extract<BtwChunk, { kind: 'done' }>
type UsageChunk = Extract<BtwChunk, { kind: 'usage' }>
type DegradedChunk = Extract<BtwChunk, { kind: 'degraded' }>
type AnyRecord = Record<string, unknown>

// ────────────────────────────────────────────────────────────────────────────
// Helpers de gramática/oráculos
// ────────────────────────────────────────────────────────────────────────────

/** Tipos de chunk na ordem de chegada. */
function kindsOf(chunks: readonly BtwChunk[]): string[] {
  return chunks.map(chunk => chunk.kind)
}

/** Valida a gramática do stream: ≥ 1 chunk, terminal único e por último, `accepted` primeiro. */
function assertGrammar(chunks: readonly BtwChunk[]): void {
  assert.ok(chunks.length > 0, 'o gerador deveria emitir ao menos um chunk')
  const terminals = chunks.filter(chunk => chunk.kind === 'done' || chunk.kind === 'error')
  assert.equal(terminals.length, 1, `exatamente um terminal (kinds: ${kindsOf(chunks).join(', ')})`)
  assert.equal(chunks.at(-1)?.kind, terminals[0]?.kind, 'o terminal é o último chunk')
  if (chunks.length > 1) {
    assert.equal(chunks[0]?.kind, 'accepted', `accepted primeiro (kinds: ${kindsOf(chunks).join(', ')})`)
  }
}

/** Extrai o chunk `done` (validando que é o último). */
function asDone(chunks: readonly BtwChunk[]): DoneChunk {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'done', `esperava done, veio ${kindsOf(chunks).join(', ')}`)
  return last as DoneChunk
}

/** Extrai o chunk `error` (validando que é o último). */
function asError(chunks: readonly BtwChunk[]): ErrorChunk {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'error', `esperava error, veio ${kindsOf(chunks).join(', ')}`)
  return last as ErrorChunk
}

/** Extrai o chunk `accepted`. */
function asAccepted(chunks: readonly BtwChunk[]): AcceptedChunk {
  const first = chunks[0]
  assert.equal(first?.kind, 'accepted', `esperava accepted, veio ${first?.kind ?? 'nada'}`)
  return first as AcceptedChunk
}

/** Exige exatamente UM chunk `error` com o código/retryable dados (recusa). */
function singleError(chunks: readonly BtwChunk[], code: string, retryable?: boolean): ErrorChunk {
  assert.equal(chunks.length, 1, `recusa deveria ter 1 chunk (kinds: ${kindsOf(chunks).join(', ')})`)
  const chunk = asError(chunks)
  assert.equal(chunk.code, code)
  if (retryable !== undefined) assert.equal(chunk.retryable, retryable)
  return chunk
}

/** Texto da última mensagem do pedido (o sufixo lateral). */
function lastMessageText(messages: readonly unknown[]): string {
  const last = messages.at(-1) as { content?: readonly { type: string; text?: string }[] } | undefined
  return (last?.content ?? [])
    .filter(block => block.type === 'text')
    .map(block => block.text ?? '')
    .join('')
}

/** `true` quando algum bloco `tool-call` da mensagem usa o id dado. */
function hasCall(messages: readonly unknown[], id: string): boolean {
  return JSON.stringify(messages).includes(id)
}

/** Falha se alguma mensagem `assistant` com `tool-call` ficar sem resultado no fim. */
function assertNoPendingCalls(messages: readonly unknown[]): void {
  const pending = new Set<string>()
  for (const raw of messages) {
    const message = raw as { role?: string; content?: readonly unknown[]; toolCallId?: unknown }
    if (message.role === 'tool') {
      if (message.toolCallId !== undefined) pending.delete(String(message.toolCallId))
      continue
    }
    if (message.role === 'assistant') {
      for (const blockRaw of message.content ?? []) {
        const block = blockRaw as { type?: string; id?: unknown }
        if (block.type === 'tool-call' && block.id !== undefined) pending.add(String(block.id))
      }
      continue
    }
    assert.equal(pending.size, 0, `assistant com chamada sem resposta antes de ${message.role}`)
  }
  assert.equal(pending.size, 0, 'histórico termina com chamada sem resposta')
}

/** Espera (sem sleep fixo) até o predicado ficar verdadeiro; falha nomeando-o. */
async function waitFor(predicate: () => boolean, label: string, deadlineMs = 10_000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > deadlineMs) assert.fail(`timed out waiting for ${label}`)
    await tick()
  }
}

/** Gate manual (substitui `sleep` nos casos de concorrência). */
interface Gate {
  readonly until: Promise<void>
  release(): void
}

/** Abre um gate já resolvível. */
function openGate(): Gate {
  let release: () => void = () => {}
  const until = new Promise<void>((resolve) => { release = resolve })
  return { until, release: () => { release() } }
}

/** Drena um gerador de chunks. */
async function drain(gen: AsyncGenerator<BtwChunk, void, void>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

/** Drena o restante de um gerador já em curso (a partir do próximo `next`). */
async function drainRest(gen: AsyncGenerator<BtwChunk, void, void>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  while (true) {
    const step = await gen.next()
    if (step.done === true) return chunks
    chunks.push(step.value)
  }
}

/** O serviço `sessions` do contexto (store real da composição). */
function sessionsOf(comp: LightComposition): SessionStore {
  return (comp.ctx as unknown as { readonly sessions: SessionStore }).sessions
}

/** Sessão-pai ociosa: um turno fechado com pergunta + resposta. */
function idleSession(comp: LightComposition): Session {
  const builder = comp.newSession()
  builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
  return builder.session
}

/** Pedido gravado pelo adaptador (índice opcional). */
function requestAt(comp: LightComposition, index = 0): GenerateOptions {
  const request = comp.adapter.calls[index]
  assert.ok(request !== undefined, `pedido #${index} ausente (calls=${comp.adapter.calls.length})`)
  return request
}

/** Anexa um `request/header` novo ao log do pai (mudança de header no fio). */
function appendRequestHeader(session: Session, tools: readonly unknown[]): void {
  const sink = session as unknown as { append(type: string, data: unknown, options?: unknown): unknown }
  sink.append('request/header', {
    header: {
      config: { provider: 'scripted', model: 'scripted-model' },
      ...tools.length === 0 ? {} : { tools: [...tools] },
    },
    reason: 'change',
  })
}

/** Executa um mundo `composeLight` e fecha no `finally`. */
async function withWorld<T>(
  options: Parameters<typeof composeLight>[0],
  run: (composition: LightComposition) => Promise<T>,
): Promise<T> {
  const composition = await composeLight(options)
  try {
    return await run(composition)
  } finally {
    await composition.close()
  }
}

/** Conta eventos de um tipo no log da sessão. */
function countEvents(session: Session, type: string): number {
  return eventsOf(session).filter(event => event.type === type).length
}

/** Mundo feliz roteirizado: raciocínio + duas deltas de texto + usage (`C1`). */
const HAPPY_SCRIPT = Object.freeze([
  {
    blocks: [
      { type: 'reasoning' as const, text: 'think' },
      { type: 'text' as const, text: 'Hel' },
      { type: 'text' as const, text: 'lo' },
    ],
    usage: { inputTokens: 300, cacheReadTokens: 9700, cacheWriteTokens: 0, outputTokens: 40 },
  },
])

// ────────────────────────────────────────────────────────────────────────────
// `src/shared/errors.ts` — helpers puros (sem DSH)
// ────────────────────────────────────────────────────────────────────────────

describe('errors: BtwError, errorChunk e oneLine', () => {
  it('BtwError carrega code/retryable/name, é Error e não inclui stack na mensagem', () => {
    const error = new BtwError('btw/provider', 'o provedor falhou', true)
    assert.ok(error instanceof Error)
    assert.equal(error.name, 'BtwError')
    assert.equal(error.code, 'btw/provider')
    assert.equal(error.retryable, true)
    assert.equal(error.message, 'o provedor falhou')
    assert.equal(new BtwError('btw/internal', 'x').retryable, false)
  })

  it('errorChunk devolve o chunk error congelado e completo', () => {
    const chunk = errorChunk('btw/too-long', 'grande demais', false)
    assert.ok(Object.isFrozen(chunk))
    assert.deepEqual(chunk, { kind: 'error', code: 'btw/too-long', message: 'grande demais', retryable: false })
    assert.equal(errorChunk('btw/busy', 'ocupado', true).retryable, true)
  })

  it('oneLine colapsa quebras de linha/controle em uma linha e nunca deixa stack', () => {
    const stack = 'falha\n    at foo (/x.ts:1:2)\n\tat bar'
    const line = oneLine(stack)
    assert.equal(line.includes('\n'), false)
    assert.equal(line.includes('\t'), false)
    assert.match(line, /^falha at foo/)
    assert.equal(oneLine('  a   b  '), 'a b')
    assert.equal(oneLine('a\u0000b'), 'a b')
  })

  it('oneLine trunca com … no teto e se protege de max <= 0', () => {
    const line = oneLine('x'.repeat(50), 10)
    assert.equal(line.length, 10)
    assert.ok(line.endsWith('…'))
    assert.equal(oneLine('abcdef', 0), '')
    assert.equal(oneLine('abcdef', 6), 'abcdef')
  })

  it('BTW_ERROR_CODES é a lista fechada do §5.3 (10 códigos, distintos)', () => {
    assert.equal(BTW_ERROR_CODES.length, 10)
    assert.equal(new Set(BTW_ERROR_CODES).size, 10)
    assert.ok(BTW_ERROR_CODES.includes('btw/no-header'))
    assert.ok(BTW_ERROR_CODES.includes('btw/subagent-unsupported'))
    assert.ok(BTW_ERROR_CODES.includes('btw/internal'))
  })
})

// ────────────────────────────────────────────────────────────────────────────
// `ctx` falso: ramos que não precisam do checkout do DSH
// ────────────────────────────────────────────────────────────────────────────

let fakeMessages = 0

/** Mensagem `user` mínima (contrato de Message suficiente para o builder). */
function fakeUserMessage(text: string): unknown {
  fakeMessages += 1
  return { id: `fake-m-${fakeMessages}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
}

/** Stream roteirizado mínimo. */
async function* chunksOf(script: readonly StreamChunk[]): AsyncGenerator<StreamChunk> {
  for (const chunk of script) yield chunk
}

/** Compat "ok" injetável (não depende do probe do DSH). */
function okCompat(): NonNullable<BtwCoreDeps['compat']> {
  return {
    degraded: false,
    problemSummary: '',
    compatError: () => undefined,
    reprobe: () => ({ ok: true, problems: [], warnings: [], features: {} as never }),
    dispose: () => {},
  }
}

/** Opções do mundo falso. */
interface FakeWorldOptions {
  /** Script de chunks emitido pelo `streamSide`. */
  readonly script?: readonly StreamChunk[]
  /** Cabeçalho devolvido por `requestHeader` (padrão: rota `fake/fake-model`). */
  readonly header?: unknown
  /** Histórico derivado (padrão: uma mensagem `user`). */
  readonly derived?: readonly unknown[]
  /** `toolHistory()` (padrão vazio). */
  readonly toolHistory?: unknown
  /** As 3 leituras lançam (erro de leitura). */
  readonly throwOnRead?: boolean
  /** A sessão não tem as 3 leituras (`readSessionSnapshot` devolve `missing`). */
  readonly missingReads?: boolean
  /** Não monta `service:llm`. */
  readonly noLlm?: boolean
  /** Não monta `agents.turnBoundaryOf`. */
  readonly noTurnBoundary?: boolean
  /** Serviço `sessionLogDeepSeek` falso (recebe o predicado de exclusão). */
  readonly sessionLog?: {
    registerExclusion(predicate: (request: { sessionId?: unknown, purpose?: unknown }) => boolean): () => Promise<void>
  }
}

/** Mundo falso observável. */
interface FakeWorld {
  readonly ctx: Context
  readonly warns: string[]
  readonly dispatched: GenerateOptions[]
}

/** Cria o `ctx` falso mínimo (llm/agents/logger e serviços extras). */
function fakeWorld(options: FakeWorldOptions = {}): FakeWorld {
  const header = options.header === undefined
    ? { config: { provider: 'fake', model: 'fake-model' } }
    : options.header
  const derived = options.derived ?? [fakeUserMessage('pergunta do pai')]
  const toolHistory = options.toolHistory ?? { tools: [], updates: [] }
  const session = options.missingReads === true
    ? { id: 'fake-session', header: {} }
    : {
      id: 'fake-session',
      header: {},
      requestHeader() {
        if (options.throwOnRead === true) throw new Error('read boom')
        return header
      },
      deriveMessages() {
        if (options.throwOnRead === true) throw new Error('read boom')
        return [...derived]
      },
      toolHistory() {
        if (options.throwOnRead === true) throw new Error('read boom')
        return toolHistory
      },
    }
  const agent = { id: 'fake-session', session, status: 'idle' }
  const agents: AnyRecord = {
    get: (id: unknown) => (String(id) === 'fake-session' ? agent : undefined),
    list: () => [agent],
  }
  if (options.noTurnBoundary !== true) {
    agents['turnBoundaryOf'] = () => ({
      openTurnStartSeq: null,
      lastStepStartSeq: null,
      lastStepBoundary: null,
      lastTurn: 0,
    })
  }
  const dispatched: GenerateOptions[] = []
  const script = options.script ?? []
  const llm = {
    async prepareCall(
      config: { provider: string, model: string } & AnyRecord,
      _signal?: AbortSignal,
      configure?: (controls: AnyRecord, model: AnyRecord) => AnyRecord,
    ): Promise<unknown> {
      const controls: AnyRecord = {
        reasoningEffort: config['reasoningEffort'],
        temperature: config['temperature'],
        maxTokens: config['maxTokens'],
        stop: config['stop'],
      }
      const resolved = configure === undefined
        ? controls
        : configure(controls, { provider: config.provider, id: config.model, name: config.model })
      return {
        config: { provider: config.provider, model: config.model, ...resolved },
        retryPolicy: {},
        adapterDefaults: {},
        stream(options2: GenerateOptions) {
          dispatched.push(options2)
          return chunksOf(script)
        },
      }
    },
    stream() {
      throw new Error('fake llm stream should not be called directly')
    },
  }
  const services = new Map<string, unknown>()
  if (options.noLlm !== true) services.set('llm', llm)
  services.set('agents', agents)
  if (options.sessionLog !== undefined) services.set('sessionLogDeepSeek', options.sessionLog)
  const warns: string[] = []
  const ctx = {
    get(name: string) {
      return services.get(name)
    },
    on() {
      return () => {}
    },
    effect(body: () => () => void) {
      return body()
    },
    logger: {
      warn(line: string) {
        warns.push(line)
      },
    },
  }
  return { ctx: ctx as unknown as Context, warns, dispatched }
}

/** Chunk `text-delta` sintético. */
function textDelta(text: string): StreamChunk {
  return { type: 'text-delta', index: 0, text }
}

/** Chunk `finish` sintético. */
function finishStop(): StreamChunk {
  return { type: 'finish', reason: { kind: 'stop' } }
}

describe('BtwCore com ctx falso (sem DSH)', () => {
  it('leitura da sessão sem os 3 métodos ⇒ btw/compat nomeando os ausentes', async () => {
    const world = fakeWorld({ missingReads: true })
    const core = new BtwCore(world.ctx, {}, { compat: okCompat() })
    const chunks = await drain(core.ask('fake-session', 'q'))
    assertGrammar(chunks)
    const error = asError(chunks)
    assert.equal(error.code, 'btw/compat')
    assert.match(error.message, /requestHeader/)
    assert.equal(core.activeCount(), 0)
  })

  it('leitura da sessão que lança ⇒ btw/compat com a mensagem do erro', async () => {
    const world = fakeWorld({ throwOnRead: true })
    const core = new BtwCore(world.ctx)
    assert.equal(core.compat, 'ok')
    const chunks = await drain(core.ask('fake-session', 'q'))
    assertGrammar(chunks)
    assert.equal(asError(chunks).code, 'btw/compat')
    assert.match(asError(chunks).message, /read boom/)
  })

  it('serviço llm ausente no momento da tentativa ⇒ btw/compat terminal', async () => {
    const world = fakeWorld({ noLlm: true })
    const core = new BtwCore(world.ctx, {}, { compat: okCompat() })
    const chunks = await drain(core.ask('fake-session', 'q'))
    assertGrammar(chunks)
    assert.equal(chunks[0]?.kind, 'accepted')
    assert.equal(asError(chunks).code, 'btw/compat')
  })

  it('builder genérico que lança ⇒ btw/internal e nenhum pedido enviado', async () => {
    const world = fakeWorld()
    const core = new BtwCore(world.ctx, {}, {
      buildRequest: (() => { throw new Error('builder boom') }) as unknown as NonNullable<BtwCoreDeps['buildRequest']>,
    })
    const chunks = await drain(core.ask('fake-session', 'q'))
    assertGrammar(chunks)
    assert.equal(asError(chunks).code, 'btw/internal')
    assert.match(asError(chunks).message, /builder boom/)
    assert.equal(world.dispatched.length, 0)
  })

  it('tipos de chunk desconhecidos e block-end são ignorados (merge-extensível)', async () => {
    const script: StreamChunk[] = [
      { type: 'block-start', index: 0, blockType: 'text' },
      textDelta('ok'),
      { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } },
      { type: 'mystery' } as unknown as StreamChunk,
      { type: 'usage', usage: { inputTokens: 1, outputTokens: 2 } },
      finishStop(),
    ]
    const world = fakeWorld({ script })
    const core = new BtwCore(world.ctx)
    const chunks = await drain(core.ask('fake-session', 'q'))
    assertGrammar(chunks)
    const done = asDone(chunks)
    assert.equal(done.exchange.answer, 'ok')
    assert.equal(done.exchange.usage?.inputTokens, 1)
    assert.equal(done.exchange.usage?.cacheHitRatio, 0)
    assert.equal(done.exchange.usage?.costUsd, null)
  })

  it('streamSide que lança no meio entrega o texto parcial e termina em btw/internal', async () => {
    const world = fakeWorld()
    const core = new BtwCore(world.ctx, {}, {
      streamSide: () => (async function* broken(): AsyncGenerator<StreamChunk> {
        yield textDelta('par')
        throw new Error('iter boom')
      })(),
    })
    const chunks = await drain(core.ask('fake-session', 'q'))
    assertGrammar(chunks)
    assert.deepEqual(kindsOf(chunks), ['accepted', 'text-delta', 'error'])
    assert.equal(asError(chunks).code, 'btw/internal')
    assert.match(asError(chunks).message, /iter boom/)
  })

  it('maxAnswerBytes: delta que cruza o limite ⇒ texto truncado + degraded{max-tokens} (F1-08)', async () => {
    const script: StreamChunk[] = [
      textDelta('a'.repeat(600)),
      textDelta('b'.repeat(600)),
      finishStop(),
    ]
    const world = fakeWorld({ script })
    const core = new BtwCore(world.ctx, { limits: { maxAnswerBytes: 1024 } })
    const chunks = await drain(core.ask('fake-session', 'q'))
    assertGrammar(chunks)
    assert.deepEqual(kindsOf(chunks), ['accepted', 'text-delta', 'text-delta', 'degraded', 'done'])
    const degraded = chunks.find(chunk => chunk.kind === 'degraded') as DegradedChunk
    assert.equal(degraded.reason, 'max-tokens')
    const done = asDone(chunks)
    assert.equal(done.exchange.answer, 'a'.repeat(600) + 'b'.repeat(424))
    assert.equal(done.exchange.degraded, 'max-tokens')
    assert.equal(core.activeCount(), 0)
  })

  it('usage com pricingOverride e relógio injetado calcula o custo', async () => {
    const script: StreamChunk[] = [
      textDelta('ok'),
      { type: 'usage', usage: { inputTokens: 300, cacheReadTokens: 9700, cacheWriteTokens: 0, outputTokens: 40 } },
      finishStop(),
    ]
    const world = fakeWorld({ script })
    const core = new BtwCore(world.ctx, {
      cost: { pricingOverride: { 'fake/fake-model': { offPeak: { hit: 1, miss: 2, out: 3 } } } },
    }, { now: () => 0 })
    const done = asDone(await drain(core.ask('fake-session', 'q')))
    // (300·2 + 9700·1 + 40·3) / 1e6
    assert.ok(Math.abs((done.exchange.usage?.costUsd ?? 0) - 0.01042) < 1e-12)
    assert.equal(done.exchange.usage?.cacheHitRatio, 0.97)
  })

  it('resposta vazia do provedor ⇒ btw/provider retryable', async () => {
    const world = fakeWorld({ script: [finishStop()] })
    const core = new BtwCore(world.ctx)
    const chunks = await drain(core.ask('fake-session', 'q'))
    assertGrammar(chunks)
    const error = asError(chunks)
    assert.equal(error.code, 'btw/provider')
    assert.equal(error.retryable, true)
  })

  it('finish error RATE_LIMIT ⇒ btw/provider retryable (mapa provisório)', async () => {
    const world = fakeWorld({
      script: [{ type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: '429 do provedor' } } }],
    })
    const core = new BtwCore(world.ctx)
    const error = asError(await drain(core.ask('fake-session', 'q')))
    assert.equal(error.code, 'btw/provider')
    assert.equal(error.retryable, true)
    assert.equal(error.message.includes('\n'), false)
  })

  it('sem turnBoundaryOf no serviço de agentes o resumo usa o tracker (done)', async () => {
    const world = fakeWorld({ noTurnBoundary: true, script: [textDelta('ok'), finishStop()] })
    const core = new BtwCore(world.ctx)
    const chunks = await drain(core.ask('fake-session', 'q'))
    assertGrammar(chunks)
    assert.equal(asDone(chunks).exchange.answer, 'ok')
  })

  it("política 'pass-and-exclude' sem exclusão disponível degrada para omitir e avisa 1×", async () => {
    const world = fakeWorld({ script: [textDelta('ok'), finishStop()] })
    const core = new BtwCore(world.ctx, { sessionIdPolicy: 'pass-and-exclude' })
    assert.ok(world.warns.some(line => /exclusion/i.test(line)), `avisos: ${world.warns.join(' | ')}`)
    await drain(core.ask('fake-session', 'q'))
    assert.equal('sessionId' in world.dispatched[0]!, false)
  })

  it("política 'pass-and-exclude' com exclusão registrada envia o sessionId e filtra purpose", async () => {
    let captured: ((request: { sessionId?: unknown, purpose?: unknown }) => boolean) | undefined
    let registrations = 0
    const sessionLog = {
      registerExclusion(predicate: (request: { sessionId?: unknown, purpose?: unknown }) => boolean) {
        registrations += 1
        captured = predicate
        return async () => {}
      },
    }
    // F4-02: a rota é a família `deepseek` (adaptador dsh-llm-deepseek), a única
    // em que a política de `sessionId` do ADR-04 se aplica; rotas desconhecidas
    // são pedido-espelho puro (sem sessionId).
    const world = fakeWorld({
      script: [textDelta('ok'), finishStop()],
      sessionLog,
      header: { config: { provider: 'deepseek-official', model: 'fake-model' } },
    })
    const core = new BtwCore(world.ctx, { sessionIdPolicy: 'pass-and-exclude' })
    assert.equal(registrations, 1)
    await drain(core.ask('fake-session', 'q'))
    assert.equal(String(world.dispatched[0]!.sessionId), 'fake-session')
    assert.equal(captured?.({ sessionId: 'fake-session', purpose: 'btw' }), true)
    assert.equal(captured?.({ sessionId: 'fake-session', purpose: 'compaction' }), false)
    assert.equal(captured?.({ sessionId: 'fake-session' }), false)
  })

  it('dispose é idempotente e libera os slots', async () => {
    const world = fakeWorld()
    const core = new BtwCore(world.ctx)
    await core.dispose()
    await core.dispose()
    assert.equal(core.activeCount(), 0)
  })
})

// ────────────────────────────────────────────────────────────────────────────
// C1–C32 — composição real da F1-06 (`composeLight`) + `ScriptedAdapter`
// ────────────────────────────────────────────────────────────────────────────

describe('BtwCore com composeLight (C1–C32)', { skip: skipWorld }, () => {
  // ── C1: caminho feliz ocioso ────────────────────────────────────────────
  it('C1 caminho feliz ocioso: accepted → deltas → usage → done, paridade de prefixo e zero escrita', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      const header = session.requestHeader()
      assert.ok(header !== undefined)
      const before = await snapshotWorld(comp, session)
      const chunks = await drain(new BtwCore(comp.ctx).ask(String(session.id), 'qual o plano?', {
        clientRequestId: 'c1',
      }))
      const after = await snapshotWorld(comp, session)

      assertGrammar(chunks)
      assert.deepEqual(kindsOf(chunks), ['accepted', 'reasoning-delta', 'text-delta', 'text-delta', 'usage', 'done'])
      const accepted = asAccepted(chunks)
      assert.equal(accepted.openTurn, false)
      assert.deepEqual(accepted.route, { provider: 'scripted', model: 'scripted-model' })
      const done = asDone(chunks)
      assert.equal(done.exchange.id, accepted.exchangeId)
      assert.equal(done.exchange.answer, 'Hello')
      assert.equal(done.exchange.reasoning, 'think')
      assert.equal(done.exchange.degraded, undefined)
      assert.equal(done.exchange.openTurn, false)
      const usage = chunks.find(chunk => chunk.kind === 'usage') as UsageChunk
      assert.deepEqual(usage.usage, done.exchange.usage)
      assert.deepEqual(
        { ...usage.usage },
        {
          inputTokens: 300,
          cacheReadTokens: 9700,
          cacheWriteTokens: 0,
          outputTokens: 40,
          cacheHitRatio: 9700 / 10_000,
          costUsd: null,
        },
      )
      assert.ok(Math.abs((usage.usage.cacheHitRatio ?? 0) - 0.97) <= 1e-9)

      // O pedido enviado é o da F1-03: espelho do loop + sufixo único.
      assert.equal(comp.adapter.calls.length, 1)
      const request = requestAt(comp)
      assert.equal('system' in request, false)
      assert.equal(Object.hasOwn(request, 'toolChoice'), false)
      assert.deepEqual(request.tools, header.tools)
      assert.deepEqual(request.toolHistory, session.toolHistory())
      assert.equal(request.purpose, 'btw')
      assert.equal(request.sessionId, undefined)
      const messages = request.messages
      assert.equal(messages.length, session.deriveMessages().length + 1)
      assert.equal(JSON.stringify(messages.slice(0, -1)), JSON.stringify(session.deriveMessages()))
      const last = messages.at(-1) as unknown as AnyRecord
      assert.equal(last['role'], 'user')
      assert.equal(Object.hasOwn(last, 'id'), false)
      assert.equal(Object.hasOwn(last, 'source'), false)
      assert.match(lastMessageText(messages), /qual o plano\?/)

      // Zero escrita na sessão-pai e mutadores do agente intocados.
      assertWorldUnchanged(before, after)
      assert.deepEqual(comp.agents.attempts, { followup: 0, steer: 0, inject: 0, send: 0, cancel: 0 })
    })
  })

  // ── C2: custo ───────────────────────────────────────────────────────────
  it('C2a cost.show=false ⇒ costUsd null (hit-rate continua real)', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, { cost: { show: false } }, { now: () => 0 })
      const done = asDone(await drain(core.ask(String(session.id), 'q')))
      assert.equal(done.exchange.usage?.costUsd, null)
      assert.ok(Math.abs((done.exchange.usage?.cacheHitRatio ?? 0) - 0.97) <= 1e-9)
    })
  })

  it('C2b modelo sem preço na tabela ⇒ costUsd null', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      const done = asDone(await drain(new BtwCore(comp.ctx, {}, { now: () => 0 }).ask(String(session.id), 'q')))
      assert.equal(done.exchange.usage?.costUsd, null)
    })
  })

  it('C2c pricingOverride para a rota do script ⇒ custo esperado', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, {
        cost: { pricingOverride: { 'scripted/scripted-model': { offPeak: { hit: 1, miss: 2, out: 3 } } } },
      }, { now: () => 0 })
      const done = asDone(await drain(core.ask(String(session.id), 'q')))
      // (300·2 + 9700·1 + 40·3) / 1e6 — off-peak no instante 0 (UTC quinta 00:00).
      assert.ok(Math.abs((done.exchange.usage?.costUsd ?? 0) - 0.01042) < 1e-12)
    })
  })

  // ── C3/C4/C5: bloqueio de ferramentas ───────────────────────────────────
  it('C3 tool-call no meio do texto ⇒ degraded{tool-call-attempt} + done, sem executar ferramenta', async () => {
    await withWorld({
      script: [{
        hang: true,
        blocks: [
          { type: 'text', text: 'Hel' },
          { type: 'text', text: 'lo' },
          { type: 'tool-call', id: 'call-1', name: 'lookup', arguments: '{"key":"a"}' },
        ],
      }],
    }, async (comp) => {
      const session = idleSession(comp)
      const before = await snapshotWorld(comp, session)
      const beforeCalls = countEvents(session, 'tool/call')
      const chunks = await drain(new BtwCore(comp.ctx).ask(String(session.id), 'leia o arquivo?'))
      const after = await snapshotWorld(comp, session)

      assertGrammar(chunks)
      assert.deepEqual(kindsOf(chunks), ['accepted', 'text-delta', 'text-delta', 'degraded', 'done'])
      const degraded = chunks.find(chunk => chunk.kind === 'degraded') as DegradedChunk
      assert.equal(degraded.reason, 'tool-call-attempt')
      const done = asDone(chunks)
      assert.equal(done.exchange.degraded, 'tool-call-attempt')
      assert.equal(done.exchange.answer, 'Hello')
      assertWorldUnchanged(before, after)
      assert.equal(countEvents(session, 'tool/call'), beforeCalls, 'nenhum tool/call novo no log')
      // R4: o sinal do pedido lateral foi abortado no 1.º sinal de ferramenta.
      assert.equal(requestAt(comp).signal?.aborted, true)
      assert.equal(comp.adapter.inFlight, 0)
      // NOTA (G11): `adapter.aborted` do kit F1-06 conta só streams `hang`
      // ABORTADOS DURANTE A ESPERA; aqui o core quebra no bloco de ferramenta
      // antes de a espera do hang começar, então o contador fica 0.
      assert.equal(comp.adapter.aborted, 0)
    })
  })

  it('C4 finish tool-calls sem delta ⇒ degraded{tool-call-attempt} + done e sinal abortado', async () => {
    await withWorld({
      script: [{ blocks: [{ type: 'text', text: 'oi' }], finish: { kind: 'tool-calls' } }],
    }, async (comp) => {
      const session = idleSession(comp)
      const before = await snapshotWorld(comp, session)
      const beforeCalls = countEvents(session, 'tool/call')
      const chunks = await drain(new BtwCore(comp.ctx).ask(String(session.id), 'q'))
      const after = await snapshotWorld(comp, session)

      assertGrammar(chunks)
      assert.deepEqual(kindsOf(chunks), ['accepted', 'text-delta', 'degraded', 'done'])
      assert.equal(asDone(chunks).exchange.degraded, 'tool-call-attempt')
      assertWorldUnchanged(before, after)
      assert.equal(countEvents(session, 'tool/call'), beforeCalls)
      const request = requestAt(comp)
      assert.equal(request.signal?.aborted, true)
      assert.equal('system' in request, false)
      // O kit F1-06 não conta aborts de turnos sem `hang` (ver nota do C3).
      assert.equal(comp.adapter.aborted, 0)
    })
  })

  it('C5 finish max-tokens ⇒ degraded{max-tokens} + done', async () => {
    await withWorld({
      script: [{ blocks: [{ type: 'text', text: 'parcial' }], finish: { kind: 'max-tokens' } }],
    }, async (comp) => {
      const session = idleSession(comp)
      const chunks = await drain(new BtwCore(comp.ctx).ask(String(session.id), 'q'))
      assertGrammar(chunks)
      const degraded = chunks.find(chunk => chunk.kind === 'degraded') as DegradedChunk
      assert.equal(degraded.reason, 'max-tokens')
      assert.equal(asDone(chunks).exchange.degraded, 'max-tokens')
      assert.equal(asDone(chunks).exchange.answer, 'parcial')
    })
  })

  // ── C6/C7/C8: abort, prepareCall bloqueante e abandono ─────────────────
  it('C6 abort do chamador no meio ⇒ error{btw/aborted}, sem done, e a sessão volta a aceitar', async () => {
    await withWorld({
      script: [
        { hang: true, blocks: [{ type: 'text', text: 'pendura' }] },
        { blocks: [{ type: 'text', text: 'depois' }] },
      ],
    }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx)
      const controller = new AbortController()
      const pending = drain(core.ask(String(session.id), 'q', { signal: controller.signal }))
      await comp.adapter.hangReady(1)
      controller.abort()
      const chunks = await pending
      assertGrammar(chunks)
      assert.deepEqual(kindsOf(chunks), ['accepted', 'text-delta', 'error'])
      assert.equal(asError(chunks).code, 'btw/aborted')
      assert.equal(core.activeCount(), 0)
      assert.equal(comp.adapter.aborted, 1)
      assert.equal(comp.adapter.inFlight, 0)
      const second = await drain(core.ask(String(session.id), 'de novo'))
      assertGrammar(second)
      assert.equal(asDone(second).exchange.answer, 'depois')
    })
  })

  it('C7 abort durante o prepareCall ⇒ btw/aborted sem chamar o adaptador', async () => {
    const gate = openGate()
    let entered: () => void = () => {}
    const enteredPromise = new Promise<void>((resolve) => { entered = resolve })
    await withWorld({
      repeatLast: true,
      onResolve: async () => {
        entered()
        await gate.until
      },
    }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx)
      const controller = new AbortController()
      const gen = core.ask(String(session.id), 'q', { signal: controller.signal })
      const consumed = drainRest(gen)
      await enteredPromise
      controller.abort()
      gate.release()
      const chunks = await consumed
      assert.deepEqual(kindsOf(chunks), ['accepted', 'error'])
      assert.equal((chunks.at(-1) as ErrorChunk).code, 'btw/aborted')
      assert.equal(comp.adapter.calls.length, 0, 'nenhum stream despachado')
      assert.equal(core.activeCount(), 0)
    })
  })

  it('C8 consumidor abandona o gerador e aborta ⇒ activeCount 0 (release no abort)', async () => {
    await withWorld({ repeatLast: true }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx)
      const controller = new AbortController()
      const gen = core.ask(String(session.id), 'q', { signal: controller.signal })
      const first = await gen.next()
      assert.equal(first.done, false)
      assert.equal(core.activeCount(), 1)
      controller.abort()
      assert.equal(core.activeCount(), 0, 'o slot é liberado no evento abort, sem novo next()')
      assert.equal(core.isBusy(String(session.id)), false)
      await gen.return(undefined)
      assert.equal(core.activeCount(), 0)
    })
  })

  // ── C9/C10/C11/C12: admissão ───────────────────────────────────────────
  it('C9a sessão origin=subagent ⇒ único error{btw/subagent-unsupported}', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = comp.newSession({ origin: 'subagent' }).session
      const chunks = await drain(new BtwCore(comp.ctx).ask(String(session.id), 'q'))
      singleError(chunks, 'btw/subagent-unsupported', false)
      assert.equal(comp.adapter.calls.length, 0)
    })
  })

  it('C9b allowSubagentSessions=true ⇒ prossegue e conclui', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const builder = comp.newSession({ origin: 'subagent' })
      builder.user('q do subagente').assistantText('a do subagente').endStep().endTurn()
      const core = new BtwCore(comp.ctx, { allowSubagentSessions: true })
      const done = asDone(await drain(core.ask(String(builder.session.id), 'q')))
      assert.equal(done.exchange.answer, 'Hello')
    })
  })

  it('C10 sessão sem request/header ⇒ btw/no-header', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = comp.newSession().session
      const chunks = await drain(new BtwCore(comp.ctx).ask(String(session.id), 'q'))
      singleError(chunks, 'btw/no-header', false)
      assert.equal(comp.adapter.calls.length, 0)
    })
  })

  it('C11 sessão desconhecida ⇒ btw/invalid-request', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const chunks = await drain(new BtwCore(comp.ctx).ask('sessao-fantasma', 'q'))
      singleError(chunks, 'btw/invalid-request', false)
    })
  })

  it('C12 enabled=false ⇒ único error{btw/disabled}', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const core = new BtwCore(comp.ctx, { enabled: false })
      singleError(await drain(core.ask('qualquer', 'q')), 'btw/disabled', false)
    })
  })

  // ── C13: compat degradado ──────────────────────────────────────────────
  it('C13a compat degradado que continua degradado ⇒ btw/compat com a mensagem de compatError()', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      let reprobes = 0
      const compat = {
        degraded: true,
        problemSummary: 'service:llm',
        compatError: () => ({
          code: 'btw/compat' as const,
          message: 'DSH seam missing: service:llm. /btw is unavailable on this build.',
          retryable: false as const,
        }),
        reprobe: () => {
          reprobes += 1
          return { ok: false, problems: ['service:llm'], warnings: [], features: {} as never }
        },
        dispose: () => {},
      }
      const core = new BtwCore(comp.ctx, {}, { compat })
      const chunks = await drain(core.ask(String(session.id), 'q'))
      const error = singleError(chunks, 'btw/compat', false)
      assert.equal(error.message, compat.compatError().message)
      assert.equal(reprobes, 1, 'reprobe chamado UMA vez')
      assert.equal(comp.adapter.calls.length, 0)
    })
  })

  it('C13b compat degradado que cura no reprobe ⇒ prossegue', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      let degraded = true
      const compat = {
        get degraded() { return degraded },
        problemSummary: 'service:llm',
        compatError: () => degraded
          ? { code: 'btw/compat' as const, message: 'degradado', retryable: false as const }
          : undefined,
        reprobe: () => {
          degraded = false
          return { ok: true, problems: [], warnings: [], features: {} as never }
        },
        dispose: () => {},
      }
      const core = new BtwCore(comp.ctx, {}, { compat })
      const done = asDone(await drain(core.ask(String(session.id), 'q')))
      assert.equal(done.exchange.answer, 'Hello')
    })
  })

  // ── C14: falhas do adaptador ────────────────────────────────────────────
  const FAILURE_LINES = Object.freeze([
    { code: 'AUTH', btw: 'btw/provider', retryable: false },
    { code: 'QUOTA', btw: 'btw/provider', retryable: false },
    { code: 'INVALID_REQUEST', btw: 'btw/invalid-request', retryable: false },
    { code: 'CONTEXT_WINDOW_EXCEEDED', btw: 'btw/too-long', retryable: false },
    { code: 'RATE_LIMIT', btw: 'btw/provider', retryable: true },
    { code: 'SERVER', btw: 'btw/provider', retryable: true },
    { code: 'TIMEOUT', btw: 'btw/provider', retryable: true },
    { code: 'TRANSPORT', btw: 'btw/provider', retryable: true },
  ] as const)

  for (const line of FAILURE_LINES) {
    it(`C14 ${line.code} antes de conteúdo ⇒ ${line.btw} retryable=${line.retryable}, 1 chamada`, async () => {
      await withWorld({
        script: [{
          blocks: [{ type: 'text', text: 'x' }],
          throwAfterChunks: { chunks: 1, code: line.code, message: `${line.code} do provedor` },
        }],
        // F1-08: a classificação é testada AQUI com retry desligado; o retry
        // transitório é coberto por `resilience-retry.test.ts` (R1–R11).
        retryPolicy: { maxRetries: 0 },
      }, async (comp) => {
        const session = idleSession(comp)
        const chunks = await drain(new BtwCore(comp.ctx).ask(String(session.id), 'q'))
        assertGrammar(chunks)
        const error = asError(chunks)
        assert.equal(error.code, line.btw)
        assert.equal(error.retryable, line.retryable)
        assert.equal(error.message.includes('\n'), false, 'mensagem de 1 linha')
        assert.doesNotMatch(error.message, /\n\s+at /, 'sem stack')
        assert.equal(comp.adapter.calls.length, 1, 'sem retry na F1-07')
        assert.equal(comp.adapter.inFlight, 0)
      })
    })
  }

  it('C14 prepareCall que lança (NO_ADAPTER) ⇒ btw/provider sem chamar o adaptador', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const builder = comp.newSession({ route: { provider: 'rota-fantasma', model: 'm' } })
      builder.user('q').assistantText('a').endStep().endTurn()
      const chunks = await drain(new BtwCore(comp.ctx).ask(String(builder.session.id), 'q'))
      assertGrammar(chunks)
      const error = asError(chunks)
      // F1-08 (classifyFailure): NO_ADAPTER é rota sem adaptador ⇒ btw/provider.
      assert.equal(error.code, 'btw/provider')
      assert.equal(error.message.includes('\n'), false)
      assert.doesNotMatch(error.message, /\n\s+at /)
      assert.equal(comp.adapter.calls.length, 0)
    })
  })

  // ── C15: resposta vazia ────────────────────────────────────────────────
  it('C15 resposta vazia ⇒ btw/provider retryable, sem done', async () => {
    await withWorld({ script: [{ blocks: [] }] }, async (comp) => {
      const session = idleSession(comp)
      const chunks = await drain(new BtwCore(comp.ctx).ask(String(session.id), 'q'))
      assertGrammar(chunks)
      const error = asError(chunks)
      assert.equal(error.code, 'btw/provider')
      assert.equal(error.retryable, true)
    })
  })

  // ── C16: header muda durante o prepareCall ─────────────────────────────
  it('C16a header muda durante o prepareCall ⇒ uma refeita (resolveCalls=2) com as tools novas', async () => {
    const NEW_TOOLS = [{
      name: 'extra',
      description: 'Ferramenta adicionada no meio do prepareCall.',
      parameters: { type: 'object', properties: {} },
    }]
    let session: Session | undefined
    await withWorld({
      script: [...HAPPY_SCRIPT],
      onResolve: (n) => {
        if (n === 1 && session !== undefined) appendRequestHeader(session, NEW_TOOLS)
      },
    }, async (comp) => {
      const builder = comp.newSession()
      builder.user('q do pai').assistantText('a do pai').endStep().endTurn()
      session = builder.session
      const parentSession = builder.session
      const chunks = await drain(new BtwCore(comp.ctx).ask(String(parentSession.id), 'q'))
      assertGrammar(chunks)
      assert.equal(comp.adapter.resolveCalls, 2, 'exatamente uma refeita')
      assert.deepEqual(requestAt(comp).tools, NEW_TOOLS)
      assert.equal(asDone(chunks).exchange.answer, 'Hello')
    })
  })

  it('C16b segunda mudança de header no prepareCall ⇒ btw/internal retryable', async () => {
    const TOOLS_A = [{ name: 'a', description: 'A', parameters: { type: 'object', properties: {} } }]
    const TOOLS_B = [
      ...TOOLS_A,
      { name: 'b', description: 'B', parameters: { type: 'object', properties: {} } },
    ]
    let session: Session | undefined
    await withWorld({
      script: [...HAPPY_SCRIPT],
      onResolve: (n) => {
        if (session === undefined) return
        appendRequestHeader(session, n === 1 ? TOOLS_A : TOOLS_B)
      },
    }, async (comp) => {
      const builder = comp.newSession()
      builder.user('q do pai').assistantText('a do pai').endStep().endTurn()
      session = builder.session
      const parentSession = builder.session
      const chunks = await drain(new BtwCore(comp.ctx).ask(String(parentSession.id), 'q'))
      assertGrammar(chunks)
      const error = asError(chunks)
      assert.equal(error.code, 'btw/internal')
      assert.equal(error.retryable, true)
      assert.equal(comp.adapter.resolveCalls, 2)
    })
  })

  // ── C17/C18: política de sessionId e zero escrita ──────────────────────
  it("C17 'omit' ⇒ sem sessionId no fio, nenhuma exclusão registrada, zero escrita", async () => {
    let registrations = 0
    const sessionLog = {
      registerExclusion() {
        registrations += 1
        return async () => {}
      },
    }
    // F4-02: rota conhecida (família `deepseek`) — a política de `sessionId` do
    // ADR-04 só se aplica a famílias conhecidas (unknown = espelho puro).
    await withWorld({ script: [...HAPPY_SCRIPT], routes: ['deepseek-official'] }, async (comp) => {
      const provide = (comp.ctx as unknown as { provide(name: string, value: unknown): () => void }).provide.bind(comp.ctx)
      provide('sessionLogDeepSeek', sessionLog)
      const session = idleSession(comp)
      const before = await snapshotWorld(comp, session)
      const seqBefore = session.seq
      const chunks = await drain(new BtwCore(comp.ctx).ask(String(session.id), 'q'))
      const after = await snapshotWorld(comp, session)
      assertGrammar(chunks)
      assert.equal(registrations, 0, 'omit não registra exclusão')
      assert.equal('sessionId' in requestAt(comp), false)
      assertWorldUnchanged(before, after)
      assert.equal(session.seq, seqBefore)
      assert.deepEqual(comp.agents.attempts, { followup: 0, steer: 0, inject: 0, send: 0, cancel: 0 })
    })
  })

  it("C18 'pass-and-exclude' ⇒ sessionId no fio + predicado purpose='btw', zero escrita", async () => {
    let captured: ((request: { sessionId?: unknown, purpose?: unknown }) => boolean) | undefined
    let registrations = 0
    const sessionLog = {
      registerExclusion(predicate: (request: { sessionId?: unknown, purpose?: unknown }) => boolean) {
        registrations += 1
        captured = predicate
        return async () => {}
      },
    }
    // F4-02: rota conhecida (família `deepseek`) para a política de `sessionId`
    // do ADR-04 valer (rotas unknown são espelho puro).
    await withWorld({ script: [...HAPPY_SCRIPT], routes: ['deepseek-official'] }, async (comp) => {
      const provide = (comp.ctx as unknown as { provide(name: string, value: unknown): () => void }).provide.bind(comp.ctx)
      provide('sessionLogDeepSeek', sessionLog)
      const session = idleSession(comp)
      const before = await snapshotWorld(comp, session)
      const seqBefore = session.seq
      const core = new BtwCore(comp.ctx, { sessionIdPolicy: 'pass-and-exclude' })
      const chunks = await drain(core.ask(String(session.id), 'q'))
      const after = await snapshotWorld(comp, session)
      assertGrammar(chunks)
      assert.equal(registrations, 1)
      assert.equal(String(requestAt(comp).sessionId), String(session.id))
      assert.equal(captured?.({ sessionId: session.id, purpose: 'btw' }), true)
      assert.equal(captured?.({ sessionId: session.id, purpose: 'compaction' }), false)
      assert.equal(captured?.({ sessionId: session.id }), false)
      assertWorldUnchanged(before, after)
      assert.equal(session.seq, seqBefore)
      assert.deepEqual(comp.agents.attempts, { followup: 0, steer: 0, inject: 0, send: 0, cancel: 0 })
    })
  })

  // ── C19: limites de pergunta ───────────────────────────────────────────
  it('C19a pergunta vazia/branca ⇒ btw/invalid-request', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx)
      for (const question of ['', '   ', '\n\t']) {
        singleError(await drain(core.ask(String(session.id), question)), 'btw/invalid-request', false)
      }
      assert.equal(comp.adapter.calls.length, 0)
    })
  })

  it('C19b maxQuestionChars=10: 11 chars ⇒ btw/too-long; 10 ⇒ ok', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, { limits: { maxQuestionChars: 10 } })
      singleError(await drain(core.ask(String(session.id), 'x'.repeat(11))), 'btw/too-long', false)
      const valid = await drain(core.ask(String(session.id), 'x'.repeat(10)))
      assertGrammar(valid)
      assert.equal(asDone(valid).exchange.question, 'x'.repeat(10))
    })
  })

  // ── C20: concorrência ──────────────────────────────────────────────────
  it('C20a maxActivePerSession=1: 2ª pergunta em voo ⇒ btw/busy imediato; após done libera', async () => {
    const gate = openGate()
    await withWorld({
      script: [
        { blocks: [{ type: 'text', text: 'segura' }], gate: { afterChunks: 1, until: gate.until } },
        { blocks: [{ type: 'text', text: 'livre' }] },
      ],
    }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, { limits: { maxActivePerSession: 1 } })
      const first = drain(core.ask(String(session.id), 'primeira'))
      await waitFor(() => comp.adapter.inFlight === 1, 'o 1.º stream chegar ao gate')
      assert.equal(core.isBusy(String(session.id)), true)
      assert.equal(core.activeCount(String(session.id)), 1)
      const busy = singleError(await drain(core.ask(String(session.id), 'segunda')), 'btw/busy', true)
      assert.match(busy.message, /in flight/)
      gate.release()
      const firstChunks = await first
      assertGrammar(firstChunks)
      assert.equal(asDone(firstChunks).exchange.answer, 'segura')
      await waitFor(() => core.activeCount() === 0, 'slots liberados após done')
      assert.equal(core.isBusy(String(session.id)), false)
      const third = await drain(core.ask(String(session.id), 'terceira'))
      assertGrammar(third)
      assert.equal(asDone(third).exchange.answer, 'livre')
    })
  })

  it('C20b outra sessão não bloqueia enquanto a 1ª está em voo', async () => {
    const gate = openGate()
    await withWorld({
      script: [
        { blocks: [{ type: 'text', text: 'segura' }], gate: { afterChunks: 1, until: gate.until } },
        { blocks: [{ type: 'text', text: 'outra' }] },
      ],
    }, async (comp) => {
      const sessionA = idleSession(comp)
      const sessionB = idleSession(comp)
      const core = new BtwCore(comp.ctx, { limits: { maxActivePerSession: 1 } })
      const first = drain(core.ask(String(sessionA.id), 'primeira'))
      await waitFor(() => comp.adapter.inFlight === 1, 'o 1.º stream chegar ao gate')
      const second = await drain(core.ask(String(sessionB.id), 'outra sessão'))
      assertGrammar(second)
      assert.equal(asDone(second).exchange.answer, 'outra')
      assert.equal(core.isBusy(String(sessionA.id)), true)
      assert.equal(core.isBusy(String(sessionB.id)), false)
      gate.release()
      assert.equal(asDone(await first).exchange.answer, 'segura')
    })
  })

  it('C20c maxActivePerSession=2: as duas rodam ao mesmo tempo', async () => {
    const gateA = openGate()
    const gateB = openGate()
    await withWorld({
      script: [
        { blocks: [{ type: 'text', text: 'A' }], gate: { afterChunks: 1, until: gateA.until } },
        { blocks: [{ type: 'text', text: 'B' }], gate: { afterChunks: 1, until: gateB.until } },
      ],
    }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, { limits: { maxActivePerSession: 2 } })
      const first = drain(core.ask(String(session.id), 'um'))
      const second = drain(core.ask(String(session.id), 'dois'))
      await waitFor(() => comp.adapter.inFlight === 2, 'os dois streams em voo')
      assert.equal(core.activeCount(String(session.id)), 2)
      assert.equal(core.isBusy(String(session.id)), true)
      gateA.release()
      gateB.release()
      const [chunksA, chunksB] = await Promise.all([first, second])
      assertGrammar(chunksA)
      assertGrammar(chunksB)
      assert.equal(core.activeCount(), 0)
    })
  })

  // ── C21–C23: turno aberto ──────────────────────────────────────────────
  interface FixtureCase {
    readonly name: string
    readonly make: (dsh: Dsh, options?: BuilderOptions) => Session
    readonly openTurn: boolean
    readonly suffixMentions?: string
  }
  const FIXTURES: readonly FixtureCase[] = [
    { name: 'ocioso', make: idleConversation, openTurn: false },
    { name: 'streamingFirstStep', make: streamingFirstStep, openTurn: true },
    { name: 'pendingToolCall', make: pendingToolCall, openTurn: true, suffixMentions: 'tool call in progress: lookup' },
    { name: 'partialParallelBatch', make: partialParallelBatch, openTurn: true, suffixMentions: 'tool call in progress' },
    { name: 'allAnsweredOpenStep', make: allAnsweredOpenStep, openTurn: true },
    // F1-03 corta o `assistant` órfão final (droppedTail > 0) ⇒ a fórmula do
    // PASSO 3 (`droppedTail > 0 ∨ turnOpen ∨ stepOpen`) dá true. O ROADMAP lista
    // `false` para este fixture, mas o builder da F1-03 e a própria fórmula dão
    // true; prevalece o comportamento mesclado (divergência reportada no G11).
    { name: 'orphanInClosedTurn', make: orphanInClosedTurn, openTurn: true },
  ]
  for (const fixture of FIXTURES) {
    it(`C21–C23 ${fixture.name}: openTurn (${fixture.openTurn}), gramática e zero escrita`, async () => {
      await withWorld({ script: [{ blocks: [{ type: 'text', text: 'resposta lateral' }] }], repeatLast: true }, async (comp) => {
        const session = fixture.make(comp.dsh, { store: sessionsOf(comp) })
        comp.agents.registerSession(session)
        // Um 1.º passo EM VOO real já tem `request/header` logado pelo loop antes
        // do dispatch (`agent.ts`); o fixture do kit só o grava quando há
        // `assistant`, então completamos o estado do pai aqui.
        if (session.requestHeader() === undefined) appendRequestHeader(session, [...DEFAULT_TOOLS])
        const fakeAgent = comp.agents.get(String(session.id))
        assert.ok(fakeAgent !== undefined)
        fakeAgent.setStatus('running')
        const before = await snapshotWorld(comp, session)
        const chunks = await drain(new BtwCore(comp.ctx).ask(String(session.id), 'e agora?'))
        const after = await snapshotWorld(comp, session)

        assertGrammar(chunks)
        const accepted = asAccepted(chunks)
        assert.equal(accepted.openTurn, fixture.openTurn, `${fixture.name}: accepted.openTurn`)
        const done = asDone(chunks)
        assert.equal(done.exchange.openTurn, accepted.openTurn, `${fixture.name}: accepted × done`)
        assertWorldUnchanged(before, after)
        assert.equal(fakeAgent.status, 'running', 'R1: o agente em running não é tocado')
        assert.deepEqual(comp.agents.attempts, { followup: 0, steer: 0, inject: 0, send: 0, cancel: 0 })

        const request = requestAt(comp)
        assert.equal(request.messages.at(-1)?.role, 'user')
        assertNoPendingCalls(request.messages)
        if (fixture.suffixMentions !== undefined) {
          assert.ok(
            lastMessageText(request.messages).includes(fixture.suffixMentions),
            `sufixo deveria citar "${fixture.suffixMentions}": ${lastMessageText(request.messages)}`,
          )
        }
      })
    })
  }

  // ── C24: sideHistory ───────────────────────────────────────────────────
  it('C24 sideHistory: prefixo idêntico ao caso sem histórico; trocas só no sufixo', async () => {
    await withWorld({ script: [{ blocks: [{ type: 'text', text: 'resp' }] }], repeatLast: true }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx)
      const first = asDone(await drain(core.ask(String(session.id), 'primeira')))
      const history: BtwExchange[] = [
        first.exchange,
        { id: 'ex-2', question: 'anterior-2', answer: 'resposta-anterior-2', at: new Date(0).toISOString(), openTurn: false },
      ]
      const second = await drain(core.ask(String(session.id), 'segunda', { sideHistory: history }))
      assertGrammar(second)
      const firstRequest = requestAt(comp, 0)
      const secondRequest = requestAt(comp, 1)
      assert.equal(
        JSON.stringify(secondRequest.messages.slice(0, -1)),
        JSON.stringify(firstRequest.messages.slice(0, -1)),
        'prefixo idêntico',
      )
      const suffix = lastMessageText(secondRequest.messages)
      assert.ok(suffix.includes('anterior-2'), 'histórico só no sufixo')
      assert.ok(suffix.includes('segunda'))
      assert.ok(!JSON.stringify(firstRequest.messages.slice(0, -1)).includes('anterior-2'))
    })
  })

  // ── C25: rota herdada e controles ──────────────────────────────────────
  /** `modelInfo` com esforços `high`/`low` (necessário para `reasoningEffort`). */
  const REASONING = {
    reasoning: {
      efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }],
      defaultEffort: 'high',
    },
  } as unknown as Partial<LlmResolvedModelInfo>

  it('C25a rota herdada: reasoningEffort/temperature do pai e maxTokens=min(pai, config)', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT], modelInfo: REASONING }, async (comp) => {
      const builder = comp.newSession({
        route: { provider: 'scripted', model: 'scripted-model', reasoningEffort: 'high', temperature: 0.2, maxTokens: 4096 } as never,
      })
      builder.user('q').assistantText('a').endStep().endTurn()
      const core = new BtwCore(comp.ctx, { model: { maxTokens: 123 } })
      const chunks = await drain(core.ask(String(builder.session.id), 'q'))
      assertGrammar(chunks)
      assert.deepEqual(asAccepted(chunks).route, { provider: 'scripted', model: 'scripted-model', effort: 'high' })
      const request = requestAt(comp)
      assert.equal(request.reasoningEffort, 'high')
      assert.equal(request.temperature, 0.2)
      assert.equal(request.maxTokens, 123)
    })
  })

  it('C25b maxTokens do pai menor que o teto do lateral é preservado (min)', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const builder = comp.newSession({
        route: { provider: 'scripted', model: 'scripted-model', maxTokens: 100 } as never,
      })
      builder.user('q').assistantText('a').endStep().endTurn()
      const core = new BtwCore(comp.ctx, { model: { maxTokens: 123 } })
      assertGrammar(await drain(core.ask(String(builder.session.id), 'q')))
      assert.equal(requestAt(comp).maxTokens, 100)
    })
  })

  it("C25c sideEffort='low' ⇒ reasoningEffort do pedido é 'low'", async () => {
    // F4-02: o override de esforço só é aplicado em família CONHECIDA
    // (unknown = espelho puro, override ignorado com aviso).
    await withWorld({ script: [...HAPPY_SCRIPT], modelInfo: REASONING, routes: ['deepseek-official'] }, async (comp) => {
      const builder = comp.newSession({
        route: { provider: 'deepseek-official', model: 'scripted-model', reasoningEffort: 'high' } as never,
      })
      builder.user('q').assistantText('a').endStep().endTurn()
      const core = new BtwCore(comp.ctx, { model: { sideEffort: 'low' } })
      assertGrammar(await drain(core.ask(String(builder.session.id), 'q')))
      assert.equal(requestAt(comp).reasoningEffort, 'low')
    })
  })

  it("C25d sideEffort='inherit' ⇒ esforço do pai preservado", async () => {
    await withWorld({ script: [...HAPPY_SCRIPT], modelInfo: REASONING }, async (comp) => {
      const builder = comp.newSession({
        route: { provider: 'scripted', model: 'scripted-model', reasoningEffort: 'high' } as never,
      })
      builder.user('q').assistantText('a').endStep().endTurn()
      const core = new BtwCore(comp.ctx, { model: { sideEffort: 'inherit' } })
      assertGrammar(await drain(core.ask(String(builder.session.id), 'q')))
      assert.equal(requestAt(comp).reasoningEffort, 'high')
    })
  })

  // ── C26: onExchangeDone ────────────────────────────────────────────────
  it('C26a onExchangeDone 1× antes do done, com o mesmo id do accepted', async () => {
    const exchanges: { sessionId: string, exchange: BtwExchange }[] = []
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, {}, {
        onExchangeDone: (sessionId, exchange) => { exchanges.push({ sessionId, exchange }) },
      })
      const chunks = await drain(core.ask(String(session.id), 'q'))
      assert.equal(exchanges.length, 1)
      assert.equal(exchanges[0]?.sessionId, String(session.id))
      assert.equal(exchanges[0]?.exchange.id, asAccepted(chunks).exchangeId)
      assert.equal(exchanges[0]?.exchange.answer, 'Hello')
    })
  })

  it('C26b onExchangeDone 1× também na troca degradada', async () => {
    const exchanges: BtwExchange[] = []
    await withWorld({
      script: [{ blocks: [{ type: 'text', text: 'oi' }], finish: { kind: 'tool-calls' } }],
    }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, {}, { onExchangeDone: (_id, exchange) => { exchanges.push(exchange) } })
      asDone(await drain(core.ask(String(session.id), 'q')))
      assert.equal(exchanges.length, 1)
      assert.equal(exchanges[0]?.degraded, 'tool-call-attempt')
    })
  })

  it('C26c onExchangeDone 0× em erro (resposta vazia)', async () => {
    let calls = 0
    await withWorld({ script: [{ blocks: [] }] }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, {}, { onExchangeDone: () => { calls += 1 } })
      assert.equal(asError(await drain(core.ask(String(session.id), 'q'))).code, 'btw/provider')
      assert.equal(calls, 0)
    })
  })

  it('C26d onExchangeDone 0× em abort do chamador', async () => {
    let calls = 0
    await withWorld({ script: [{ hang: true, blocks: [{ type: 'text', text: 'x' }] }] }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, {}, { onExchangeDone: () => { calls += 1 } })
      const controller = new AbortController()
      const pending = drain(core.ask(String(session.id), 'q', { signal: controller.signal }))
      await comp.adapter.hangReady(1)
      controller.abort()
      assert.equal(asError(await pending).code, 'btw/aborted')
      assert.equal(calls, 0)
    })
  })

  // ── C27: seam que lança ────────────────────────────────────────────────
  it('C27a streamSide que lança ao chamar ⇒ btw/internal, sem lançar', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, {}, {
        streamSide: () => { throw new Error('seam quebrado') },
      })
      const chunks = await drain(core.ask(String(session.id), 'q'))
      assertGrammar(chunks)
      assert.equal(asError(chunks).code, 'btw/internal')
      assert.match(asError(chunks).message, /seam quebrado/)
    })
  })

  it('C27b streamSide que lança durante a iteração ⇒ btw/internal, sem lançar', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, {}, {
        streamSide: () => (async function* broken(): AsyncGenerator<StreamChunk> {
          yield { type: 'text-delta', index: 0, text: 'par' }
          throw new Error('iteracao quebrada')
        })(),
      })
      const chunks = await drain(core.ask(String(session.id), 'q'))
      assertGrammar(chunks)
      assert.equal(asError(chunks).code, 'btw/internal')
      assert.match(asError(chunks).message, /iteracao quebrada/)
    })
  })

  // ── C28: dispose ───────────────────────────────────────────────────────
  it('C28 dispose com 2 asks em hang ⇒ ambos btw/aborted, activeCount 0, idempotente', async () => {
    await withWorld({
      script: [
        { hang: true, blocks: [{ type: 'text', text: 'um' }] },
        { hang: true, blocks: [{ type: 'text', text: 'dois' }] },
      ],
    }, async (comp) => {
      const sessionA = idleSession(comp)
      const sessionB = idleSession(comp)
      const core = new BtwCore(comp.ctx)
      const first = drain(core.ask(String(sessionA.id), 'um'))
      const second = drain(core.ask(String(sessionB.id), 'dois'))
      await Promise.all([comp.adapter.hangReady(1), comp.adapter.hangReady(2)])
      assert.equal(core.activeCount(), 2)
      await core.dispose()
      const [chunksA, chunksB] = await Promise.all([first, second])
      assert.equal(asError(chunksA).code, 'btw/aborted')
      assert.equal(asError(chunksB).code, 'btw/aborted')
      assert.equal(core.activeCount(), 0)
      await core.dispose()
      assert.equal(core.activeCount(), 0)
      assert.equal(comp.adapter.aborted, 2)
    })
  })

  // ── C29: clientRequestId ───────────────────────────────────────────────
  it('C29 clientRequestId não altera o pedido enviado', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT], repeatLast: true }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx)
      await drain(core.ask(String(session.id), 'q', { clientRequestId: 'req-1' }))
      await drain(core.ask(String(session.id), 'q', { clientRequestId: 'req-2' }))
      assert.equal(comp.adapter.calls.length, 2)
      assert.equal(JSON.stringify(requestAt(comp, 0)), JSON.stringify(requestAt(comp, 1)))
    })
  })

  // ── C30: config parcial preserva os demais limites ─────────────────────
  it('C30 resolveConfig parcial mantém os demais limites padrão', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const core = new BtwCore(comp.ctx, { limits: { maxQuestionChars: 10 } })
      assert.equal(core.config.limits.maxQuestionChars, 10)
      assert.equal(core.config.limits.maxAnswerBytes, DEFAULT_BTW_CONFIG.limits.maxAnswerBytes)
      assert.equal(core.config.limits.maxActivePerSession, DEFAULT_BTW_CONFIG.limits.maxActivePerSession)
      assert.equal(core.config.limits.maxActiveGlobal, DEFAULT_BTW_CONFIG.limits.maxActiveGlobal)
      assert.equal(core.config.limits.watchdogMs, DEFAULT_BTW_CONFIG.limits.watchdogMs)
    })
  })

  // ── C31: builder injetado que lança ────────────────────────────────────
  it('C31a buildRequest lança BtwBuildError ⇒ accepted + error do código, sem adaptador', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, {}, {
        buildRequest: () => { throw new BtwBuildError('btw/invalid-request', 'builder do teste rejeitou') },
      })
      const chunks = await drain(core.ask(String(session.id), 'q'))
      assertGrammar(chunks)
      const error = asError(chunks)
      assert.equal(error.code, 'btw/invalid-request')
      assert.match(error.message, /builder do teste/)
      assert.equal(comp.adapter.calls.length, 0)
    })
  })

  it('C31b buildRequest lança Error genérico ⇒ btw/internal', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT] }, async (comp) => {
      const session = idleSession(comp)
      const core = new BtwCore(comp.ctx, {}, {
        buildRequest: () => { throw new Error('builder generico') },
      })
      const chunks = await drain(core.ask(String(session.id), 'q'))
      assertGrammar(chunks)
      assert.equal(asError(chunks).code, 'btw/internal')
      assert.match(asError(chunks).message, /builder generico/)
    })
  })

  // ── C32: órfão em turno fechado ────────────────────────────────────────
  it('C32 orphanInClosedTurn ⇒ done, chamada órfã fora do pedido e prefixo anterior idêntico', async () => {
    await withWorld({ script: [...HAPPY_SCRIPT], repeatLast: true }, async (comp) => {
      const session = orphanInClosedTurn(comp.dsh, { store: sessionsOf(comp) })
      comp.agents.registerSession(session)
      const derived = session.deriveMessages()
      const chunks = await drain(new BtwCore(comp.ctx).ask(String(session.id), 'q'))
      assertGrammar(chunks)
      asDone(chunks)
      const messages = requestAt(comp).messages
      assert.equal(hasCall(messages, 'call-orphan'), false, 'o órfão não entra no pedido')
      // O prefixo ANTERIOR ao órfão é byte-idêntico ao do pai.
      assert.equal(
        JSON.stringify(messages.slice(0, -1)),
        JSON.stringify(derived.slice(0, -1)),
      )
    })
  })
})
