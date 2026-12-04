/**
 * Testes de integração da fiação do rastreador de atividade em curso
 * (ROADMAP F1-04; T2 do §7.2): `Context` falso com `on`/`emit`/`effect`
 * (I1–I3) + contrato de FONTE (I4) e de MUNDO (I5) contra o checkout do DSH.
 *
 * I4 e I5 só pulam quando `DSH_CHECKOUT` NÃO está definido; com o checkout
 * presente eles RODAM (PASSO 4 do ROADMAP). I4 falha nomeando o seam quando o
 * DSH muda; I5 prova o formato REAL dos 3 eventos (assinaturas, ordem dos
 * argumentos e injeção de `agent` no payload) no `Context`/`SessionStore`/
 * `agentEvents` reais — se a composição falhar por causa do DSH (não do
 * tracker), o teste falha com a saída, nunca troca por mock.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ContentBlock, Message } from '@deepseek-ai/dsh-llm'
import { InflightTracker, attachInflightTracker } from '../../src/host/inflight.ts'

/** Checkout do DSH (os testes de mundo só pulam quando isto é `undefined`). */
const DSH = process.env['DSH_CHECKOUT']

/** Motivo de skip dos testes de mundo (string vazia = rodar). */
const SKIP_WORLD = DSH === undefined ? 'DSH_CHECKOUT não definido: teste de mundo pulado' : false

type AnyRecord = Record<string, unknown>

// ---------------------------------------------------------------------------
// Context falso mínimo (o Cordis real é coberto pelo I5): `on(fn)` + `emit` +
// `effect`, com os listeners chamados EXATAMENTE como o Cordis real chama —
// `fn(payload)` (sem `this` especial).
// ---------------------------------------------------------------------------

interface FakeCtx {
  readonly listeners: Map<string, ((...args: unknown[]) => void)[]>
  on(name: string, listener: (...args: unknown[]) => void): () => void
  emit(name: string, ...args: unknown[]): void
  effect(execute: () => () => void): () => void
  triggerEffects(): void
  listenerNames(): string[]
  listenerCount(): number
}

/** Cria um `ctx` falso observável (registros, emissões e efeitos da fibra). */
function fakeCtx(): FakeCtx {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>()
  const disposers: (() => void)[] = []
  return {
    listeners,
    on(name, listener) {
      const bucket = listeners.get(name) ?? []
      bucket.push(listener)
      listeners.set(name, bucket)
      return () => {
        const current = listeners.get(name) ?? []
        const index = current.indexOf(listener)
        if (index >= 0) current.splice(index, 1)
      }
    },
    emit(name, ...args) {
      for (const listener of [...(listeners.get(name) ?? [])]) listener(...args)
    },
    effect(execute) {
      const dispose = execute()
      disposers.push(dispose)
      return dispose
    },
    triggerEffects() {
      for (const dispose of disposers.splice(0)) dispose()
    },
    listenerNames() {
      return [...listeners.keys()].filter(name => (listeners.get(name) ?? []).length > 0)
    },
    listenerCount() {
      return [...listeners.values()].reduce((total, bucket) => total + bucket.length, 0)
    },
  }
}

// ---------------------------------------------------------------------------
// Frames/eventos no formato real do DSH e mensagens de `deriveMessages()`.
// ---------------------------------------------------------------------------

/** Payload de `agent/assistant-stream`: `{ agent: { session: { id } }, frame }`. */
const framePayload = (sessionId: string, frame: unknown): unknown => ({
  agent: { session: { id: sessionId } },
  frame,
})

/** Frame `start` sintético. */
const startFrame = (sessionId = 's1', attemptId = 'a1'): unknown =>
  framePayload(sessionId, { type: 'start', attemptId, revision: 1, turn: 1, step: 1 })

/** Frame `chunk` de `text-delta` sintético. */
const textChunkFrame = (sessionId = 's1', text = 'x', attemptId = 'a1'): unknown =>
  framePayload(sessionId, {
    type: 'chunk',
    attemptId,
    revision: 2,
    index: 0,
    time: 1,
    chunk: { type: 'text-delta', index: 0, text },
  })

/** Evento de sessão mínimo (`type` + `data`). */
const sessionEvent = (type: string, data?: unknown): unknown =>
  data === undefined ? { type, seq: 1, time: 1 } : { type, seq: 1, time: 1, data }

let messageSeq = 0
const asMessage = (value: object): Message => value as unknown as Message

/** Bloco `text` do assistant. */
const textBlock = (text: string): ContentBlock => ({ type: 'text', text })

/** Bloco `tool-call` cru. */
const callBlock = (id: string, name = 'bash', args = '{}'): ContentBlock =>
  ({ type: 'tool-call', id, name, arguments: args }) as unknown as ContentBlock

/** Mensagem `assistant` com os blocos dados. */
const assistantMessage = (...blocks: ContentBlock[]): Message =>
  asMessage({
    id: `m${messageSeq++}`,
    role: 'assistant',
    content: blocks,
    source: { kind: 'model', provider: 'p', model: 'm' },
  })

/** Mensagem `tool` (resultado) para o id dado. */
const toolResultMessage = (toolCallId: string): Message =>
  asMessage({
    id: `m${messageSeq++}`,
    role: 'tool',
    toolCallId,
    content: [],
    source: { kind: 'tool', callId: toolCallId },
  })

// ---------------------------------------------------------------------------
// I1 — fiação: exatamente 3 listeners; sequência real produz o summarize.
// ---------------------------------------------------------------------------

test('I1: attach registra exatamente 3 listeners e a sequência produz o summarize esperado', () => {
  const ctx = fakeCtx()
  const tracker = new InflightTracker()
  const detach = attachInflightTracker(ctx as unknown, tracker)
  try {
    assert.deepEqual(
      ctx.listenerNames().sort(),
      ['agent/assistant-stream', 'agent/disposed', 'session/event'],
      'attachInflightTracker registra exatamente os 3 eventos da F1-01',
    )
    assert.equal(ctx.listenerCount(), 3)

    const session = { id: 's1' }
    ctx.emit('session/event', session, sessionEvent('turn/start', { turn: 1 }))
    ctx.emit('session/event', session, sessionEvent('step/start', { turn: 1, step: 1 }))
    ctx.emit('agent/assistant-stream', startFrame('s1'))
    ctx.emit('agent/assistant-stream', textChunkFrame('s1', 'olá '))
    ctx.emit('agent/assistant-stream', textChunkFrame('s1', 'em curso'))
    // O `assistant/message` é gravado ANTES do `end` committed: o stream vivo
    // deixa de ser a fonte do parcial.
    ctx.emit('session/event', session, sessionEvent('assistant/message'))
    ctx.emit('session/event', session, sessionEvent('tool/call', {
      turn: 1,
      step: 1,
      callId: 'a',
      name: 'bash',
      arguments: '{"cmd":"ls"}',
    }))
    ctx.emit('session/event', session, sessionEvent('tool/call', {
      turn: 1,
      step: 1,
      callId: 'b',
      name: 'edit',
      arguments: '{"path":"x"}',
    }))
    ctx.emit('session/event', session, sessionEvent('tool/result', {
      turn: 1,
      step: 1,
      message: { toolCallId: 'a' },
    }))

    const tail = [
      assistantMessage(
        textBlock('texto já commitado'),
        callBlock('a'),
        callBlock('b', 'edit', '{"path":"x"}'),
      ),
      toolResultMessage('a'),
    ]
    const summary = tracker.summarize(session, tail)
    assert.equal(summary.turnOpen, true)
    assert.equal(summary.stepOpen, true)
    assert.deepEqual(summary.pendingCalls, [
      { id: 'b', name: 'edit', argsPreview: '{"path":"x"}', state: 'running' },
    ])
    assert.equal(summary.answeredCalls, 1)
    assert.equal(summary.partialText, 'texto já commitado')
    assert.equal(summary.empty, false)
  } finally {
    detach()
  }
})

test('I1b: dois agentes ficam isolados (listener NÃO escopado recebe todos)', () => {
  const ctx = fakeCtx()
  const tracker = new InflightTracker()
  const detach = attachInflightTracker(ctx as unknown, tracker)
  try {
    ctx.emit('agent/assistant-stream', startFrame('sA', 'a1'))
    ctx.emit('agent/assistant-stream', textChunkFrame('sA', 'AGENTE-A', 'a1'))
    ctx.emit('agent/assistant-stream', startFrame('sB', 'b1'))
    ctx.emit('agent/assistant-stream', textChunkFrame('sB', 'AGENTE-B', 'b1'))

    assert.equal(tracker.snapshot('sA')?.stream?.text, 'AGENTE-A')
    assert.equal(tracker.snapshot('sB')?.stream?.text, 'AGENTE-B')
    assert.equal(tracker.size, 2)

    // O turno de sB termina: sA continua aberta.
    ctx.emit('session/event', { id: 'sB' }, sessionEvent('turn/end', { turn: 1, reason: 'stop' }))
    assert.equal(tracker.snapshot('sB')?.turnOpen, false)
    assert.equal(tracker.snapshot('sB')?.stream, undefined)
    assert.equal(tracker.snapshot('sA')?.turnOpen, true)
    assert.equal(tracker.snapshot('sA')?.stream?.text, 'AGENTE-A')

    // O resumo de cada sessão só vê o seu `tail`/estado.
    const tailA = [assistantMessage(callBlock('a'))]
    const tailB = [assistantMessage(callBlock('b'))]
    assert.equal(tracker.summarize({ id: 'sA' }, tailA).pendingCalls[0]?.state, 'queued')
    assert.deepEqual(tracker.summarize({ id: 'sB' }, tailB).pendingCalls, [])
  } finally {
    detach()
  }
})

// ---------------------------------------------------------------------------
// I2 — disposer.
// ---------------------------------------------------------------------------

test('I2: o disposer remove os 3 listeners, é idempotente e o ctx.effect faz o mesmo', () => {
  const ctx = fakeCtx()
  const tracker = new InflightTracker()
  const detach = attachInflightTracker(ctx as unknown, tracker)
  ctx.emit('agent/assistant-stream', startFrame('s1'))
  ctx.emit('agent/assistant-stream', textChunkFrame('s1', 'antes'))
  assert.equal(tracker.snapshot('s1')?.stream?.text, 'antes')

  detach()
  assert.equal(ctx.listenerCount(), 0, 'os 3 listeners saíram')
  assert.deepEqual(ctx.listenerNames(), [])
  assert.doesNotThrow(() => detach(), 'disposer idempotente')

  ctx.emit('agent/assistant-stream', textChunkFrame('s1', 'depois'))
  assert.equal(tracker.snapshot('s1')?.stream?.text, 'antes', 'emissão pós-dispose não altera o estado')

  // O padrão de produção: ctx.effect(() => attachInflightTracker(ctx, tracker)).
  const ctx2 = fakeCtx()
  const tracker2 = new InflightTracker()
  ctx2.effect(() => attachInflightTracker(ctx2 as unknown, tracker2))
  assert.equal(ctx2.listenerCount(), 3)
  ctx2.emit('agent/assistant-stream', startFrame('s2'))
  ctx2.emit('agent/assistant-stream', textChunkFrame('s2', 'vivo'))
  assert.equal(tracker2.snapshot('s2')?.stream?.text, 'vivo')
  ctx2.triggerEffects()
  assert.equal(ctx2.listenerCount(), 0, 'ctx.effect limpa os listeners na fibra')
  ctx2.emit('agent/assistant-stream', textChunkFrame('s2', 'depois'))
  assert.equal(tracker2.snapshot('s2')?.stream?.text, 'vivo')
})

// ---------------------------------------------------------------------------
// I3 — handler que lança é contido pelo listener blindado do compat.
// ---------------------------------------------------------------------------

test('I3: tracker cujo método lança não propaga pelo emit (o listener do compat engole)', () => {
  const ctx = fakeCtx()
  const errors: string[] = []
  const hostile = {
    handleAssistantStream(): void {
      throw new Error('boom-stream')
    },
    handleSessionEvent(): void {
      throw 'boom-session'
    },
    handleAgentDisposed(): void {
      throw new Error('boom-disposed')
    },
  } as unknown as InflightTracker
  const detach = attachInflightTracker(ctx as unknown, hostile, message => errors.push(message))
  try {
    assert.doesNotThrow(() => {
      ctx.emit('agent/assistant-stream', startFrame('s1'))
      ctx.emit('session/event', { id: 's1' }, sessionEvent('turn/start', { turn: 1 }))
      ctx.emit('agent/disposed', { agent: { session: { id: 's1' } } })
    }, 'o emit nunca vê a exceção do tracker')
    assert.equal(errors.length, 3, 'cada falha vira um diagnóstico via onError')
    assert.ok(errors.some(message => message.includes('boom-stream')))
    assert.ok(errors.some(message => message.includes('boom-session')))
    assert.ok(errors.some(message => message.includes('boom-disposed')))
  } finally {
    detach()
  }
})

// ---------------------------------------------------------------------------
// I4 — contrato de FONTE (skip só sem DSH_CHECKOUT).
// ---------------------------------------------------------------------------

/** Lê um arquivo do checkout, falhando com instrução acionável se não existir. */
function readSeamFile(checkout: string, relative: string): string {
  try {
    return readFileSync(join(checkout, relative), 'utf8')
  } catch (error) {
    throw new Error(
      `Erro: arquivo de contrato ausente em ${relative}: ${String(error)} — `
      + 'Solução: aponte DSH_CHECKOUT para um checkout do DSH 0.2.3-alpha.3',
    )
  }
}

test('I4 (contrato de fonte): quando o DSH muda o seam, este teste falha primeiro e o nomeia', { skip: SKIP_WORLD }, () => {
  const checkout = DSH as string
  const runtimeTypes = readSeamFile(checkout, 'packages/core/agent/src/runtime-types.ts')
  const sessionIndex = readSeamFile(checkout, 'packages/core/session/src/index.ts')
  const sessionTypes = readSeamFile(checkout, 'packages/core/session/src/types.ts')

  /** Mensagem de falha que NOMEIA o seam (regra do I4). */
  const seamMessage = (seam: string): string =>
    `when DSH changes ${seam}, this test fails first and names it (F1-04/I4)`

  // agent/assistant-stream: payload { agent, frame } e os 3 tipos de frame.
  assert.match(
    runtimeTypes,
    /'agent\/assistant-stream'\(this: Scoped<Agent>, payload: \{ agent: Agent; frame: AssistantStreamFrame \}\): void/,
    seamMessage('agent/assistant-stream signature'),
  )
  assert.match(runtimeTypes, /readonly attemptId: LlmAttemptId/, seamMessage('AssistantStreamFrame.attemptId'))
  assert.match(runtimeTypes, /readonly chunk: StreamChunk/, seamMessage('AssistantStreamFrame.chunk: StreamChunk'))
  assert.match(runtimeTypes, /readonly outcome:/, seamMessage('AssistantStreamFrame.end.outcome'))
  assert.match(runtimeTypes, /readonly type: 'start'/, seamMessage("AssistantStreamFrame type 'start'"))
  assert.match(runtimeTypes, /readonly type: 'chunk'/, seamMessage("AssistantStreamFrame type 'chunk'"))
  assert.match(runtimeTypes, /readonly type: 'end'/, seamMessage("AssistantStreamFrame type 'end'"))
  // agent/disposed: payload { agent }.
  assert.match(
    runtimeTypes,
    /'agent\/disposed'\(this: Scoped<Agent>, payload: \{ agent: Agent \}\): void/,
    seamMessage('agent/disposed signature'),
  )

  // session/event: observador pós-commit `(session, event)`.
  assert.match(
    sessionIndex,
    /'session\/event'\(this: Scoped<Session>, session: Session, event: SessionEvent\): void/,
    seamMessage('session/event signature'),
  )

  // Eventos de sessão usados pelo tracker, com o formato do payload.
  assert.match(
    sessionTypes,
    /'tool\/call': \{ turn: number; step: number; callId: ToolCallId; name: string; arguments: string \}/,
    seamMessage("session event 'tool/call'"),
  )
  assert.match(sessionTypes, /'turn\/start': \{ turn: number \}/, seamMessage("session event 'turn/start'"))
  assert.match(
    sessionTypes,
    /'turn\/end': \{ turn: number; reason: TurnEndReason \}/,
    seamMessage("session event 'turn/end'"),
  )
  assert.match(
    sessionTypes,
    /'step\/start': \{ turn: number; step: number \}/,
    seamMessage("session event 'step/start'"),
  )
  assert.match(sessionTypes, /'step\/end': \{ turn: number; step: number \}/, seamMessage("session event 'step/end'"))
  assert.match(sessionTypes, /'tool\/result': \{/, seamMessage("session event 'tool/result'"))
})

// ---------------------------------------------------------------------------
// I5 — mundo: Context/SessionStore/agentEvents REAIS do checkout.
// ---------------------------------------------------------------------------

/** Carrega o `Context` REAL do Cordis a partir do checkout (require ESM; fallback vendor). */
async function loadCordis(checkout: string): Promise<{ Context: new () => AnyRecord }> {
  try {
    const requireFromSession = createRequire(join(checkout, 'packages/core/session/package.json'))
    return requireFromSession('@deepseek-ai/cordis') as { Context: new () => AnyRecord }
  } catch (error) {
    try {
      return await import(pathToFileURL(join(checkout, 'vendor/cordis/lib/index.js')).href) as {
        Context: new () => AnyRecord
      }
    } catch {
      throw new Error(
        `Erro: Context real do Cordis indisponível em ${checkout}: ${String(error)} — `
        + 'Solução: rode "pnpm run build" no checkout do DSH',
      )
    }
  }
}

interface RealComposition {
  readonly ctx: AnyRecord & { fiber: { dispose(): Promise<void> } }
  readonly createSession: () => AnyRecord
  readonly emitAgentEvent: (agent: AnyRecord) => { emit(name: string, payload: AnyRecord): void }
}

/** Compõe Cordis + SessionStore + agentEvents REAIS do checkout. */
async function loadRealComposition(checkout: string): Promise<RealComposition> {
  const cordis = await loadCordis(checkout)
  const sessionModule = await import(pathToFileURL(join(checkout, 'packages/core/session/lib/index.js')).href) as AnyRecord
  const agentModule = await import(pathToFileURL(join(checkout, 'packages/core/agent/lib/index.js')).href) as AnyRecord
  const SessionStore = sessionModule['default']
  const agentEvents = agentModule['agentEvents']
  assert.equal(typeof SessionStore, 'function', 'SessionStore.default REAL do checkout ausente')
  assert.equal(typeof agentEvents, 'function', 'agentEvents REAL do checkout ausente')

  const ctx = new cordis.Context() as AnyRecord & { fiber: { dispose(): Promise<void> } }
  const plugin = ctx['plugin'] as (plugin: unknown) => { await(): Promise<unknown> }
  await plugin(SessionStore).await()
  const sessions = ctx['sessions'] as AnyRecord
  return {
    ctx,
    createSession: () => (sessions['create'] as () => AnyRecord)(),
    emitAgentEvent: (agent: AnyRecord) =>
      (agentEvents as (context: unknown, subject: unknown) => { emit(name: string, payload: AnyRecord): void })(
        ctx,
        agent,
      ),
  }
}

test('I5 (mundo): SessionStore e agentEvents REAIS entregam os 3 eventos ao tracker', { skip: SKIP_WORLD }, async () => {
  const checkout = DSH as string
  const { ctx, createSession, emitAgentEvent } = await loadRealComposition(checkout)
  const tracker = new InflightTracker()
  const detach = attachInflightTracker(ctx as unknown, tracker)
  try {
    // `session/event` REAL: a sessão append-a depois do commit e o tracker vê.
    const session = createSession()
    const append = (type: string, data: unknown): void => {
      (session['append'] as (eventType: string, eventData: unknown) => unknown)(type, data)
    }
    append('turn/start', { turn: 1 })
    append('step/start', { turn: 1, step: 1 })
    append('tool/call', { turn: 1, step: 1, callId: 'c1', name: 'bash', arguments: '{"cmd":"sleep 1"}' })
    const sessionId = session['id'] as string
    const afterEvents = tracker.snapshot(sessionId)
    assert.ok(afterEvents !== undefined, 'session/event REAL não chegou ao tracker')
    assert.equal(afterEvents.turnOpen, true)
    assert.equal(afterEvents.stepOpen, true)
    assert.equal(afterEvents.started.has('c1'), true)
    assert.equal(afterEvents.started.get('c1')?.name, 'bash')

    // `agent/assistant-stream` REAL: `agentEvents` injeta o `agent` no payload.
    const agent = { id: sessionId, session }
    const events = emitAgentEvent(agent)
    events.emit('agent/assistant-stream', {
      frame: { type: 'start', attemptId: 'a1', revision: 1, turn: 1, step: 1 },
    })
    events.emit('agent/assistant-stream', {
      frame: {
        type: 'chunk',
        attemptId: 'a1',
        revision: 2,
        index: 0,
        time: 1,
        chunk: { type: 'text-delta', index: 0, text: 'olá' },
      },
    })
    const afterStream = tracker.snapshot(sessionId)
    assert.equal(afterStream?.stream?.text, 'olá', 'agent/assistant-stream REAL não chegou ao tracker')

    // `agent/disposed` REAL: `agentEvents` injeta o `agent` no payload.
    events.emit('agent/disposed', {})
    assert.equal(tracker.snapshot(sessionId), undefined, 'agent/disposed REAL não limpou o estado')
  } finally {
    detach()
    await ctx.fiber.dispose()
  }
})
