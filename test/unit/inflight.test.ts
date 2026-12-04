/**
 * Testes do rastreador de atividade em curso e do resumo factual do passo
 * aberto (ROADMAP F1-04; R5, A3; ADR-08).
 *
 * Frames/eventos sintéticos no FORMATO REAL do DSH (`agent/assistant-stream`,
 * `session/event`), `clock` falso (nenhum timer), e `assert/strict`. Cobre o
 * anel de texto, a tabela do `summarize` (running/queued/unknown, passo
 * fechado, overflow, precedência de flags, stream *stale*), a redação de
 * segredos, o corte UTF-16-safe, a robustez a payloads malformados, o
 * isolamento entre sessões e o LRU/memória.
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { ContentBlock, Message } from '@deepseek-ai/dsh-llm'
import {
  DEFAULT_INFLIGHT_LIMITS,
  InflightTracker,
  previewArguments,
  redactSecrets,
  summarize,
  type InflightLimits,
  type InflightSummary,
} from '../../src/host/inflight.ts'

// ---------------------------------------------------------------------------
// Frames de `agent/assistant-stream` e eventos de `session/event` (formas reais).
// ---------------------------------------------------------------------------

/** Payload do DSH: `{ agent: { session: { id } }, frame }`. */
const framePayload = (sessionId: string, frame: unknown): unknown => ({
  agent: { session: { id: sessionId } },
  frame,
})

/** Frame `start` (`attemptId`/`revision`/`turn`/`step` como o DSH publica). */
const startFrame = (sessionId = 's1', attemptId = 'a1'): unknown =>
  framePayload(sessionId, { type: 'start', attemptId, revision: 1, turn: 1, step: 1 })

/** Frame `chunk` com um `StreamChunk` arbitrário. */
const chunkFrame = (sessionId = 's1', chunk: unknown = { type: 'text-delta', index: 0, text: 'x' }, attemptId = 'a1'): unknown =>
  framePayload(sessionId, { type: 'chunk', attemptId, revision: 2, index: 0, time: 1, chunk })

/** Frame `chunk` de `text-delta` (atalho do enunciado F1-04). */
const textChunk = (sessionId = 's1', text = 'x', attemptId = 'a1'): unknown =>
  chunkFrame(sessionId, { type: 'text-delta', index: 0, text }, attemptId)

/** Frame `end` committed (o `assistant/message` já foi gravado antes). */
const endFrame = (sessionId = 's1', attemptId = 'a1'): unknown =>
  framePayload(sessionId, {
    type: 'end',
    attemptId,
    revision: 3,
    index: 1,
    outcome: { kind: 'committed', eventType: 'assistant/message', seq: 1 },
  })

/** Referência mínima de sessão (só `id`, como o tracker lê). */
const sessionRef = (id = 's1'): { id: string } => ({ id })

/** Evento de sessão mínimo (o tracker lê `type` e `data`). */
const sessionEvent = (type: string, data?: unknown): unknown =>
  data === undefined ? { type, seq: 1, time: 1 } : { type, seq: 1, time: 1, data }

// ---------------------------------------------------------------------------
// Clock falso e fábrica de tracker.
// ---------------------------------------------------------------------------

/** Clock monotônico controlado pelo teste (nunca `Date.now`). */
interface FakeClock {
  now(): number
  advance(ms: number): void
  set(value: number): void
}

/** Cria um clock falso começando em `start`. */
function fakeClock(start = 0): FakeClock {
  let current = start
  return {
    now: () => current,
    advance: (ms: number) => { current += ms },
    set: (value: number) => { current = value },
  }
}

/** Tracker + clock falso (por padrão, o clock começa em 0). */
function makeTracker(limits?: Partial<InflightLimits>, clock: FakeClock = fakeClock()): {
  tracker: InflightTracker
  clock: FakeClock
} {
  return { tracker: new InflightTracker({ limits, clock: clock.now }), clock }
}

// ---------------------------------------------------------------------------
// Construtores de mensagens (`deriveMessages()` do DSH).
// Os casts `as unknown as Message/ContentBlock` ficam confinados ao teste.
// ---------------------------------------------------------------------------

let messageSeq = 0
const asMessage = (value: object): Message => value as unknown as Message

/** Bloco `text` do assistant (o que já foi commitado no `tail`). */
const textBlock = (text: string): ContentBlock => ({ type: 'text', text })

/** Bloco `tool-call` cru (argumentos como o modelo produziu). */
const callBlock = (id: string, name = 'bash', args = '{}'): ContentBlock =>
  ({ type: 'tool-call', id, name, arguments: args }) as unknown as ContentBlock

/** Mensagem `assistant` com os blocos dados (último assistant do `tail`). */
const assistant = (...blocks: ContentBlock[]): Message =>
  asMessage({
    id: `m${messageSeq++}`,
    role: 'assistant',
    content: blocks,
    source: { kind: 'model', provider: 'p', model: 'm' },
  })

/** Mensagem `tool` (resultado) para o id dado — a chamada fica respondida. */
const toolResult = (toolCallId: string): Message =>
  asMessage({
    id: `m${messageSeq++}`,
    role: 'tool',
    toolCallId,
    content: [textBlock(`r-${toolCallId}`)],
    source: { kind: 'tool', callId: toolCallId },
  })

/** Congela `value` profundamente (prova de que o `summarize` não muta o `tail`). */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
    Object.freeze(value)
  }
  return value
}

/** Regex de substituto UTF-16 solitário (o equivalente ao `isWellFormed()`). */
const LONE_SURROGATE = /(?:[\uD800-\uDBFF](?![\uDC00-\uDFFF]))|(?:(?<![\uD800-\uDBFF])[\uDC00-\uDFFF])/

/**
 * Monta um segredo SINTÉTICO por concatenação: o literal completo nunca fica
 * no fonte (evita que a varredura de segredos do push protection o confunda
 * com uma credencial real). Os testes usam só strings de teste.
 */
const synthetic = (...parts: string[]): string => parts.join('')

// ---------------------------------------------------------------------------
// Limites padrão.
// ---------------------------------------------------------------------------

describe('DEFAULT_INFLIGHT_LIMITS', () => {
  test('valores do ROADMAP F1-04 (64 · 1200 · 400 · 8 · 64 · 300_000)', () => {
    assert.deepEqual({ ...DEFAULT_INFLIGHT_LIMITS }, {
      maxSessions: 64,
      maxPartialChars: 1200,
      maxArgsPreviewChars: 400,
      maxPendingCalls: 8,
      maxStartedCalls: 64,
      staleAfterMs: 300_000,
    })
    assert.equal(Object.isFrozen(DEFAULT_INFLIGHT_LIMITS), true)
  })
})

// ---------------------------------------------------------------------------
// Frames e anel de texto parcial.
// ---------------------------------------------------------------------------

describe('frames de agent/assistant-stream', () => {
  test('start + chunk×3 concatenam text-delta; snapshot é cópia com bufferChars e at', () => {
    const { tracker, clock } = makeTracker()
    clock.set(100)
    tracker.handleAssistantStream(startFrame())
    clock.set(110)
    tracker.handleAssistantStream(textChunk('s1', 'olá'))
    clock.set(120)
    tracker.handleAssistantStream(textChunk('s1', ' '))
    clock.set(130)
    tracker.handleAssistantStream(textChunk('s1', 'mundo'))

    const snapshot = tracker.snapshot('s1')
    assert.ok(snapshot !== undefined)
    assert.equal(snapshot.stream?.text, 'olá mundo')
    assert.equal(snapshot.stream?.bufferChars, 9)
    assert.equal(snapshot.stream?.truncatedHead, false)
    assert.equal(snapshot.stream?.incomplete, false)
    assert.equal(snapshot.stream?.at, 130, 'at é o instante do ÚLTIMO chunk')
    assert.equal(snapshot.turnOpen, true)
    assert.equal(snapshot.stepOpen, true)
    assert.equal(snapshot.stepObserved, true)
  })

  test('end descarta o stream (a sessão continua conhecida)', () => {
    const { tracker } = makeTracker()
    tracker.handleAssistantStream(startFrame())
    tracker.handleAssistantStream(textChunk('s1', 'abc'))
    tracker.handleAssistantStream(endFrame())
    const snapshot = tracker.snapshot('s1')
    assert.ok(snapshot !== undefined, 'o estado da sessão existe até turn/end/disposed')
    assert.equal(snapshot.stream, undefined)
    assert.equal(tracker.size, 1)
  })

  test('reasoning/tool-call/block-*/usage/finish NÃO alteram o texto, mas atualizam at', () => {
    const { tracker, clock } = makeTracker()
    clock.set(10)
    tracker.handleAssistantStream(startFrame())
    tracker.handleAssistantStream(textChunk('s1', 'visível'))
    const ignored: unknown[] = [
      { type: 'reasoning-delta', index: 0, text: 'PENSAMENTO-INTERNO' },
      { type: 'tool-call-delta', index: 1, id: 'c1', name: 'bash', argumentsDelta: '{"cmd":' },
      { type: 'block-start', index: 1, blockType: 'tool-call' },
      { type: 'block-end', index: 1, block: { type: 'reasoning', text: 'x' } },
      { type: 'usage', usage: { inputTokens: 1, outputTokens: 2 } },
      { type: 'finish', reason: { kind: 'stop' } },
    ]
    for (const chunk of ignored) {
      clock.advance(5)
      tracker.handleAssistantStream(chunkFrame('s1', chunk))
    }
    const snapshot = tracker.snapshot('s1')
    assert.equal(snapshot?.stream?.text, 'visível', 'só text-delta entra no texto')
    assert.equal(snapshot?.stream?.at, 10 + 5 * ignored.length, 'at avança em TODO chunk')
  })

  test('chunk sem start (plugin carregado no meio) ⇒ stream incomplete com o texto guardado', () => {
    const { tracker } = makeTracker()
    tracker.handleAssistantStream(textChunk('s1', 'meio-do-passo'))
    const snapshot = tracker.snapshot('s1')
    assert.equal(snapshot?.stream?.incomplete, true)
    assert.equal(snapshot?.stream?.text, 'meio-do-passo')
  })

  test('attemptId novo substitui o stream e marca incomplete', () => {
    const { tracker } = makeTracker()
    tracker.handleAssistantStream(startFrame('s1', 'a1'))
    tracker.handleAssistantStream(textChunk('s1', 'velho', 'a1'))
    tracker.handleAssistantStream(textChunk('s1', 'novo', 'a2'))
    const snapshot = tracker.snapshot('s1')
    assert.equal(snapshot?.stream?.attemptId, 'a2')
    assert.equal(snapshot?.stream?.text, 'novo')
    assert.equal(snapshot?.stream?.incomplete, true)
  })

  test('1.000.000 de chars em chunks de 100 ⇒ buffer ≤ 2×maxPartialChars e truncatedHead', () => {
    const { tracker } = makeTracker()
    tracker.handleAssistantStream(startFrame())
    for (let index = 0; index < 10_000; index += 1) {
      tracker.handleAssistantStream(textChunk('s1', 'x'.repeat(100)))
    }
    const snapshot = tracker.snapshot('s1')
    assert.ok(snapshot?.stream !== undefined)
    assert.ok(
      snapshot.stream.bufferChars <= 2 * DEFAULT_INFLIGHT_LIMITS.maxPartialChars,
      `bufferChars ${snapshot.stream.bufferChars} > 2400`,
    )
    assert.equal(snapshot.stream.truncatedHead, true)
    assert.equal(snapshot.stream.text.length, snapshot.stream.bufferChars)
  })
})

// ---------------------------------------------------------------------------
// summarize — tabela de comportamento.
// ---------------------------------------------------------------------------

describe('summarize', () => {
  test('running: A(a,b)+R(a) com stepOpen e started={b} ⇒ b running e answeredCalls 1', () => {
    const { tracker } = makeTracker()
    tracker.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('tool/call', {
      turn: 1,
      step: 1,
      callId: 'b',
      name: 'bash',
      arguments: '{"cmd":"sleep 1"}',
    }))
    const tail = [assistant(callBlock('a'), callBlock('b', 'bash', '{"cmd":"sleep 1"}')), toolResult('a')]
    const summary = tracker.summarize(sessionRef(), tail)
    assert.equal(summary.turnOpen, true)
    assert.equal(summary.stepOpen, true)
    assert.deepEqual(summary.pendingCalls, [
      { id: 'b', name: 'bash', argsPreview: '{"cmd":"sleep 1"}', state: 'running' },
    ])
    assert.equal(summary.answeredCalls, 1)
    assert.equal(summary.pendingOverflow, 0)
    assert.equal(summary.empty, false)
  })

  test('sem dados do tracker ⇒ state unknown', () => {
    const tail = [assistant(callBlock('a'), callBlock('b')), toolResult('a')]
    const summary = summarize(sessionRef(), tail)
    assert.equal(summary.stepOpen, true, 'derivado: existe chamada sem resultado')
    assert.equal(summary.turnOpen, true, 'derivado: turnOpen = stepOpen')
    assert.deepEqual(summary.pendingCalls.map(call => [call.id, call.state]), [['b', 'unknown']])
  })

  test('stepObserved e chamada ainda não iniciada ⇒ queued', () => {
    const { tracker } = makeTracker()
    tracker.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
    const tail = [assistant(callBlock('a'))]
    const summary = tracker.summarize(sessionRef(), tail)
    assert.deepEqual(summary.pendingCalls.map(call => [call.id, call.state]), [['a', 'queued']])
  })

  test('passo fechado ⇒ pendingCalls=[] e partialText="" (órfã não está executando)', () => {
    const { tracker } = makeTracker()
    tracker.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('tool/call', {
      turn: 1,
      step: 1,
      callId: 'a',
      name: 'bash',
      arguments: '{}',
    }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('step/end', { turn: 1, step: 1 }))
    const tail = [assistant(textBlock('texto que não deve ir'), callBlock('a'))]
    const summary = tracker.summarize(sessionRef(), tail)
    assert.equal(summary.stepOpen, false)
    assert.deepEqual(summary.pendingCalls, [])
    assert.equal(summary.partialText, '')
    assert.equal(summary.empty, true)
  })

  test('tail vazio e sem tracker ⇒ resumo vazio com flags false', () => {
    const summary = summarize(sessionRef(), [])
    assert.deepEqual({ ...summary }, {
      turnOpen: false,
      stepOpen: false,
      pendingCalls: [],
      pendingOverflow: 0,
      answeredCalls: 0,
      partialText: '',
      partialTruncated: false,
      empty: true,
    })
  })

  test('12 pendentes ⇒ 8 listadas na ordem do modelo + pendingOverflow 4', () => {
    const callIds = Array.from({ length: 12 }, (_, index) => `c${index}`)
    const tail = [assistant(...callIds.map(id => callBlock(id)))]
    const summary = summarize(sessionRef(), tail)
    assert.equal(summary.pendingCalls.length, DEFAULT_INFLIGHT_LIMITS.maxPendingCalls)
    assert.deepEqual(summary.pendingCalls.map(call => call.id), callIds.slice(0, 8))
    assert.equal(summary.pendingOverflow, 4)
  })

  test('12 pendentes com maxPendingCalls custom ⇒ teto respeitado', () => {
    const tail = [assistant(...Array.from({ length: 5 }, (_, index) => callBlock(`c${index}`)))]
    const summary = summarize(sessionRef(), tail, { limits: { maxPendingCalls: 2 } })
    assert.equal(summary.pendingCalls.length, 2)
    assert.equal(summary.pendingOverflow, 3)
  })

  test('chamadas duplicadas no assistant contam UMA vez (1ª ocorrência do id)', () => {
    const tail = [assistant(callBlock('a'), callBlock('a'), callBlock('b'))]
    const summary = summarize(sessionRef(), tail)
    assert.deepEqual(summary.pendingCalls.map(call => call.id), ['a', 'b'])
    assert.equal(summary.answeredCalls, 0)
  })

  test('argsPreview: 5.000 chars ⇒ ≤ 400 terminando em …[truncated]; JSON multilinha ⇒ 1 linha', () => {
    const huge = summarize(sessionRef(), [assistant(callBlock('huge', 'bash', 'x'.repeat(5_000)))])
    const preview = huge.pendingCalls[0]?.argsPreview ?? ''
    assert.ok(preview.length <= DEFAULT_INFLIGHT_LIMITS.maxArgsPreviewChars, `len=${preview.length}`)
    assert.ok(preview.endsWith('…[truncated]'), preview.slice(-20))
    assert.equal(preview.includes('\n'), false)

    const multiline = summarize(sessionRef(), [
      assistant(callBlock('multi', 'bash', '{\n  "cmd": "ls",\n  "timeout": 1000\n}')),
    ])
    const oneLine = multiline.pendingCalls[0]?.argsPreview ?? ''
    assert.equal(oneLine.includes('\n'), false)
    assert.equal(oneLine, '{ "cmd": "ls", "timeout": 1000 }')
  })

  test('args com "Authorization":"Bearer sk-…" ⇒ redigido (segredo nunca no preview)', () => {
    const secret = synthetic('sk-', '1234567890abcdef1234567890')
    const summary = summarize(sessionRef(), [
      assistant(callBlock('c', 'bash', JSON.stringify({ Authorization: `Bearer ${secret}` }))),
    ])
    const preview = summary.pendingCalls[0]?.argsPreview ?? ''
    assert.equal(preview.includes(secret), false)
    assert.ok(preview.includes('[redacted]'), preview)
  })

  test('texto parcial: stream vivo vence; sem stream, do assistant do tail; sem nenhum ⇒ ""', () => {
    const { tracker } = makeTracker()
    tracker.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
    tracker.handleAssistantStream(startFrame())
    tracker.handleAssistantStream(textChunk('s1', 'parcial-vivo'))
    const withStream = tracker.summarize(sessionRef(), [assistant(textBlock('ignorado'))])
    assert.equal(withStream.partialText, 'parcial-vivo')
    assert.equal(withStream.partialTruncated, false)

    const { tracker: tracker2 } = makeTracker()
    tracker2.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
    tracker2.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
    const fromTail = tracker2.summarize(sessionRef(), [assistant(textBlock('commitado '), callBlock('a'))])
    assert.equal(fromTail.partialText, 'commitado ')

    const none = summarize(sessionRef(), [assistant(callBlock('a'))])
    assert.equal(none.partialText, '')
    assert.equal(none.partialTruncated, false)
    assert.equal(none.empty, false, 'ainda há chamada pendente')
  })

  test('texto parcial de 5.000 chars ⇒ ≤ 1200, começa em [truncated]… e partialTruncated', () => {
    const tail = [assistant(textBlock('y'.repeat(5_000)))]
    const summary = summarize(sessionRef(), tail, { boundary: { turnOpen: true, stepOpen: true } })
    assert.ok(summary.partialText.length <= DEFAULT_INFLIGHT_LIMITS.maxPartialChars)
    assert.ok(summary.partialText.startsWith('[truncated]…'))
    assert.equal(summary.partialTruncated, true)
    assert.ok(summary.partialText.endsWith('y'.repeat(50)))
  })

  test('corte no par substituto exatamente na fronteira ⇒ sem substituto solitário', () => {
    const prefix = 'a'.repeat(500)
    const suffixLength = 1187
    const text = `${prefix}😀${'b'.repeat(suffixLength)}`
    const summary = summarize(sessionRef(), [assistant(textBlock(text))], {
      boundary: { turnOpen: true, stepOpen: true },
    })
    assert.equal(summary.partialTruncated, true)
    assert.ok(summary.partialText.length <= DEFAULT_INFLIGHT_LIMITS.maxPartialChars)
    assert.equal(LONE_SURROGATE.test(summary.partialText), false, 'UTF-16 bem formado')
    assert.ok(summary.partialText.startsWith('[truncated]…'))
  })

  test('texto commitado terminando em substituto alto solitário é aparado', () => {
    const summary = summarize(sessionRef(), [assistant(textBlock('abc\uD83D'))], {
      boundary: { turnOpen: true, stepOpen: true },
    })
    assert.equal(summary.partialText, 'abc')
    assert.equal(LONE_SURROGATE.test(summary.partialText), false)
  })

  test('precedência: boundary > tracker > derivado', () => {
    const { tracker } = makeTracker()
    tracker.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('tool/call', {
      turn: 1,
      step: 1,
      callId: 'a',
      name: 'bash',
      arguments: '{}',
    }))
    tracker.handleAssistantStream(startFrame())
    tracker.handleAssistantStream(textChunk('s1', 'vivo'))
    const tail = [assistant(callBlock('a'))]

    // boundary fechado VENCE o tracker (running/stream vivo) e o derivado.
    const closed = tracker.summarize(sessionRef(), tail, { turnOpen: false, stepOpen: false })
    assert.equal(closed.turnOpen, false)
    assert.equal(closed.stepOpen, false)
    assert.deepEqual(closed.pendingCalls, [])
    assert.equal(closed.partialText, '')
    assert.equal(closed.empty, true)

    // boundary ABERTO vence o tracker fechado: a chamada aparece (unknown).
    const { tracker: idle } = makeTracker()
    const opened = idle.summarize(sessionRef(), tail, { turnOpen: true, stepOpen: true })
    assert.equal(opened.stepOpen, true)
    assert.deepEqual(opened.pendingCalls.map(call => [call.id, call.state]), [['a', 'unknown']])

    // sem boundary: o tracker (passo aberto, stepObserved) decide = queued.
    const queued = tracker.summarize(sessionRef(), [assistant(callBlock('b'))])
    assert.deepEqual(queued.pendingCalls.map(call => [call.id, call.state]), [['b', 'queued']])
  })

  test('stream stale (clock além de staleAfterMs) é ignorado e cai para o texto do tail', () => {
    const { tracker, clock } = makeTracker({ staleAfterMs: 1_000 })
    tracker.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
    tracker.handleAssistantStream(startFrame())
    tracker.handleAssistantStream(textChunk('s1', 'parcial-abandonado'))
    const fresh = tracker.snapshot('s1')
    assert.equal(fresh?.stream?.text, 'parcial-abandonado')

    clock.advance(1_001)
    assert.equal(tracker.snapshot('s1')?.stream, undefined, 'snapshot omite o stream stale')
    const summary = tracker.summarize(sessionRef(), [assistant(textBlock('commitado'))])
    assert.equal(summary.partialText, 'commitado', 'usa o texto commitado do tail')
  })

  test('stream stale sem texto no tail ⇒ partialText vazio', () => {
    const { tracker, clock } = makeTracker()
    tracker.handleAssistantStream(startFrame())
    tracker.handleAssistantStream(textChunk('s1', 'abandonado'))
    clock.set(DEFAULT_INFLIGHT_LIMITS.staleAfterMs + 1)
    const summary = tracker.summarize(sessionRef(), [])
    assert.equal(summary.partialText, '')
    assert.equal(summary.empty, true)
  })

  test('`now` revalida o stale no instante do chamador', () => {
    const { tracker } = makeTracker()
    tracker.handleAssistantStream(startFrame())
    tracker.handleAssistantStream(textChunk('s1', 'vivo'))
    const fresh = summarize(sessionRef(), [assistant()], {
      tracker,
      boundary: { turnOpen: true, stepOpen: true },
      now: 1,
      limits: { staleAfterMs: 10 },
    })
    assert.equal(fresh.partialText, 'vivo')
    const stale = summarize(sessionRef(), [assistant()], {
      tracker,
      boundary: { turnOpen: true, stepOpen: true },
      now: 11,
      limits: { staleAfterMs: 10 },
    })
    assert.equal(stale.partialText, '')
  })

  test('tail profundamente congelado não é mutado (função pura)', () => {
    const tail = deepFreeze([assistant(textBlock('congelado'), callBlock('a'))])
    assert.equal(Object.isFrozen(tail), true)
    const summary = summarize(sessionRef(), tail)
    assert.equal(summary.partialText, 'congelado')
    assert.deepEqual(summary.pendingCalls.map(call => call.id), ['a'])
  })

  test('sessão hostil/tail ausente não lançam (resumo vazio ou do tail)', () => {
    assert.doesNotThrow(() => summarize(null as unknown as { readonly id: string }, []))
    assert.doesNotThrow(() => summarize(undefined as unknown as { readonly id: string }, []))
    assert.doesNotThrow(() => summarize(sessionRef(), null as unknown as readonly Message[]))
    const hostileTail = [42, null, { role: 'assistant' }, { role: 'tool' }] as unknown as Message[]
    const summary = summarize(sessionRef(), hostileTail)
    assert.equal(summary.empty, true)
  })
})

// ---------------------------------------------------------------------------
// Sessões, eventos e ciclo de vida.
// ---------------------------------------------------------------------------

describe('sessões, eventos e ciclo de vida', () => {
  test('eventos de uma sessão nunca afetam outra', () => {
    const { tracker } = makeTracker()
    tracker.handleAssistantStream(startFrame('s1'))
    tracker.handleAssistantStream(textChunk('s1', 'AAA'))
    tracker.handleAssistantStream(startFrame('s2'))
    tracker.handleAssistantStream(textChunk('s2', 'BBB'))
    assert.equal(tracker.snapshot('s1')?.stream?.text, 'AAA')
    assert.equal(tracker.snapshot('s2')?.stream?.text, 'BBB')
    tracker.handleSessionEvent(sessionRef('s2'), sessionEvent('turn/end', { turn: 1, reason: 'stop' }))
    assert.equal(tracker.snapshot('s2')?.turnOpen, false)
    assert.equal(tracker.snapshot('s2')?.stream, undefined)
    assert.equal(tracker.snapshot('s1')?.turnOpen, true, 's1 intacta')
    assert.equal(tracker.snapshot('s1')?.stream?.text, 'AAA')
    assert.equal(tracker.size, 2)
  })

  test('step/start + tool/call deixa a chamada running; tool/result a remove', () => {
    const { tracker } = makeTracker()
    tracker.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('tool/call', {
      turn: 1,
      step: 1,
      callId: 'a',
      name: 'edit',
      arguments: '{}',
    }))
    const started = tracker.snapshot('s1')?.started
    assert.equal(started?.size, 1)
    assert.equal(started?.get('a')?.name, 'edit')
    const tail = [assistant(callBlock('a'))]
    assert.equal(tracker.summarize(sessionRef(), tail).pendingCalls[0]?.state, 'running')

    tracker.handleSessionEvent(sessionRef(), sessionEvent('tool/result', {
      turn: 1,
      step: 1,
      message: { toolCallId: 'a' },
    }))
    assert.equal(tracker.snapshot('s1')?.started.size, 0)
    assert.equal(tracker.summarize(sessionRef(), tail).pendingCalls[0]?.state, 'queued')
  })

  test('step/end e turn/end limpam flags, started e stream', () => {
    const { tracker } = makeTracker()
    tracker.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('tool/call', {
      turn: 1,
      step: 1,
      callId: 'a',
      name: 'bash',
      arguments: '{}',
    }))
    tracker.handleAssistantStream(startFrame())
    tracker.handleAssistantStream(textChunk('s1', 'x'))

    tracker.handleSessionEvent(sessionRef(), sessionEvent('step/end', { turn: 1, step: 1 }))
    const afterStep = tracker.snapshot('s1')
    assert.equal(afterStep?.stepOpen, false)
    assert.equal(afterStep?.started.size, 0)
    assert.equal(afterStep?.stream, undefined)

    tracker.handleSessionEvent(sessionRef(), sessionEvent('turn/end', { turn: 1, reason: 'stop' }))
    const afterTurn = tracker.snapshot('s1')
    assert.equal(afterTurn?.turnOpen, false)
    assert.equal(afterTurn?.stepOpen, false)
    assert.equal(afterTurn?.stepObserved, false)
    assert.equal(afterTurn?.started.size, 0)
  })

  test('assistant/message e assistant/attempt descartam o stream vivo', () => {
    for (const type of ['assistant/message', 'assistant/attempt']) {
      const { tracker } = makeTracker()
      tracker.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
      tracker.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
      tracker.handleAssistantStream(startFrame())
      tracker.handleAssistantStream(textChunk('s1', 'parcial'))
      assert.ok(tracker.snapshot('s1')?.stream !== undefined)
      tracker.handleSessionEvent(sessionRef(), sessionEvent(type))
      assert.equal(tracker.snapshot('s1')?.stream, undefined, `${type} descarta o stream`)
    }
  })

  test('eventos de sessão desconhecidos são ignorados (sem switch exaustivo)', () => {
    const { tracker } = makeTracker()
    tracker.handleSessionEvent(sessionRef(), sessionEvent('plugin:custom/event', { anything: true }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('user/message', { content: [] }))
    assert.equal(tracker.size, 0, 'tipo ignorado não cria estado')
  })

  test('agent/disposed apaga o estado da sessão', () => {
    const { tracker } = makeTracker()
    tracker.handleAssistantStream(startFrame('s1'))
    assert.equal(tracker.size, 1)
    tracker.handleAgentDisposed({ agent: { session: { id: 's1' } } })
    assert.equal(tracker.snapshot('s1'), undefined)
    assert.equal(tracker.size, 0)
  })

  test('maxStartedCalls descarta a chamada mais ANTIGA', () => {
    const { tracker } = makeTracker({ maxStartedCalls: 2 })
    tracker.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
    for (const callId of ['a', 'b', 'c']) {
      tracker.handleSessionEvent(sessionRef(), sessionEvent('tool/call', {
        turn: 1,
        step: 1,
        callId,
        name: 'bash',
        arguments: '{}',
      }))
    }
    const started = tracker.snapshot('s1')?.started
    const startedKeys = started === undefined ? [] : [...started.keys()]
    assert.deepEqual(startedKeys, ['b', 'c'])
  })

  test('70 sessões com maxSessions 64 ⇒ size 64; as menos recentes saem', () => {
    const { tracker } = makeTracker()
    for (let index = 0; index < 70; index += 1) {
      tracker.handleSessionEvent(sessionRef(`s${index}`), sessionEvent('turn/start', { turn: 1 }))
    }
    assert.equal(tracker.size, DEFAULT_INFLIGHT_LIMITS.maxSessions)
    assert.equal(tracker.snapshot('s0'), undefined, 's0 despejada')
    assert.equal(tracker.snapshot('s5'), undefined, 's5 despejada')
    assert.ok(tracker.snapshot('s6') !== undefined, 's6 ainda está no LRU')
    assert.ok(tracker.snapshot('s69') !== undefined)
  })

  test('LRU por ACESSO: tocar s0 a salva do despejo seguinte', () => {
    const { tracker } = makeTracker()
    for (let index = 0; index < DEFAULT_INFLIGHT_LIMITS.maxSessions; index += 1) {
      tracker.handleSessionEvent(sessionRef(`s${index}`), sessionEvent('turn/start', { turn: 1 }))
    }
    assert.equal(tracker.size, DEFAULT_INFLIGHT_LIMITS.maxSessions)
    assert.ok(tracker.snapshot('s0') !== undefined, 'toque de acesso')
    tracker.handleSessionEvent(sessionRef('s64'), sessionEvent('turn/start', { turn: 1 }))
    assert.equal(tracker.size, DEFAULT_INFLIGHT_LIMITS.maxSessions)
    assert.ok(tracker.snapshot('s0') !== undefined, 's0 preservada pelo acesso')
    assert.equal(tracker.snapshot('s1'), undefined, 's1 (menos recente) despejada')
  })

  test('clear(sessionId), clear() e size', () => {
    const { tracker } = makeTracker()
    tracker.handleSessionEvent(sessionRef('s1'), sessionEvent('turn/start', { turn: 1 }))
    tracker.handleSessionEvent(sessionRef('s2'), sessionEvent('turn/start', { turn: 1 }))
    assert.equal(tracker.size, 2)
    tracker.clear('s1')
    assert.equal(tracker.size, 1)
    assert.equal(tracker.snapshot('s1'), undefined)
    tracker.clear()
    assert.equal(tracker.size, 0)
    assert.doesNotThrow(() => { tracker.clear('inexistente') })
  })

  test('snapshot é cópia sem referências vivas (mapa e texto)', () => {
    const { tracker } = makeTracker()
    tracker.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
    tracker.handleSessionEvent(sessionRef(), sessionEvent('tool/call', {
      turn: 1,
      step: 1,
      callId: 'a',
      name: 'bash',
      arguments: '{}',
    }))
    tracker.handleAssistantStream(startFrame())
    tracker.handleAssistantStream(textChunk('s1', 'texto'))
    const first = tracker.snapshot('s1')
    assert.ok(first !== undefined)
    const mutableStarted = first.started as Map<string, { readonly name: string; readonly at: number }>
    mutableStarted.set('invasor', { name: 'invasor', at: 0 })
    const stream = first.stream
    assert.ok(stream !== undefined)
    const second = tracker.snapshot('s1')
    assert.equal(second?.started.has('invasor'), false)
    assert.equal(second?.stream?.text, 'texto')
    assert.equal(stream.text, 'texto', 'string é imutável; a cópia segue igual')
  })

  test('limites inválidos caem nos padrões e mínimos (nada lança)', () => {
    assert.doesNotThrow(() => new InflightTracker({
      limits: {
        maxSessions: Number.NaN,
        maxPartialChars: -5,
        maxArgsPreviewChars: Number.POSITIVE_INFINITY,
        maxPendingCalls: 0,
        maxStartedCalls: 0,
        staleAfterMs: -1,
      },
    }))
    assert.doesNotThrow(() => new InflightTracker({ limits: null as unknown as Partial<InflightLimits> }))
    assert.doesNotThrow(() => new InflightTracker({ clock: 42 as unknown as () => number }))

    // maxPartialChars normalizado para 0 ⇒ anel descarta tudo e marca truncatedHead.
    const { tracker } = makeTracker({ maxPartialChars: 0 })
    tracker.handleAssistantStream(startFrame())
    tracker.handleAssistantStream(textChunk('s1', 'abc'))
    const snapshot = tracker.snapshot('s1')
    assert.equal(snapshot?.stream?.text, '')
    assert.equal(snapshot?.stream?.truncatedHead, true)
    assert.equal(tracker.summarize(sessionRef(), []).partialText, '')

    // maxStartedCalls normalizado para 1 ⇒ só a última chamada fica.
    const { tracker: startedTracker } = makeTracker({ maxStartedCalls: 0 })
    startedTracker.handleSessionEvent(sessionRef(), sessionEvent('turn/start', { turn: 1 }))
    startedTracker.handleSessionEvent(sessionRef(), sessionEvent('step/start', { turn: 1, step: 1 }))
    for (const callId of ['a', 'b']) {
      startedTracker.handleSessionEvent(sessionRef(), sessionEvent('tool/call', {
        turn: 1,
        step: 1,
        callId,
        name: 'bash',
        arguments: '{}',
      }))
    }
    const forcedStarted = startedTracker.snapshot('s1')?.started
    assert.deepEqual(forcedStarted === undefined ? [] : [...forcedStarted.keys()], ['b'])
  })
})

// ---------------------------------------------------------------------------
// Robustez: os três handlers nunca lançam e payload malformado não cria estado.
// ---------------------------------------------------------------------------

describe('robustez — nunca lança', () => {
  test('handleAssistantStream engole ≥ 12 payloads malformados sem criar estado', () => {
    const malformed: unknown[] = [
      undefined,
      null,
      42,
      'x',
      {},
      { agent: null },
      { agent: {} },
      { agent: { session: {} } },
      { agent: { session: { id: 7 } } },
      { agent: { session: { id: 's1' } } },
      { agent: { session: { id: 's1' } }, frame: {} },
      { agent: { session: { id: 's1' } }, frame: { type: 'start' } },
      { agent: { session: { id: 's1' } }, frame: { type: 'chunk', attemptId: 'a1' } },
      { agent: { session: { id: 's1' } }, frame: { type: 'chunk', attemptId: 'a1', chunk: null } },
      { agent: { session: { id: 's1' } }, frame: { type: 'chunk', attemptId: 42, chunk: {} } },
      { agent: { session: { id: 's1' } }, frame: { type: 'end' } },
      { agent: { session: { id: 's1' } }, frame: { type: 42 } },
    ]
    for (const payload of malformed) {
      const { tracker } = makeTracker()
      assert.doesNotThrow(() => tracker.handleAssistantStream(payload), JSON.stringify(payload))
      assert.equal(tracker.size, 0, `payload não deveria criar estado: ${JSON.stringify(payload)}`)
    }
    // acessor hostil que lança
    const { tracker } = makeTracker()
    const hostile = {
      get agent(): unknown {
        throw new Error('getter hostil')
      },
    }
    assert.doesNotThrow(() => tracker.handleAssistantStream(hostile))
    assert.equal(tracker.size, 0)
  })

  test('handleSessionEvent engole ≥ 12 pares malformados sem criar estado', () => {
    const malformed: [unknown, unknown][] = [
      [undefined, undefined],
      [null, null],
      [42, 'x'],
      ['x', {}],
      [{}, { type: 'turn/start' }],
      [{ id: 7 }, { type: 'turn/start' }],
      [{ id: '' }, { type: 'turn/start' }],
      [{ id: 's1' }, null],
      [{ id: 's1' }, {}],
      [{ id: 's1' }, { type: 42 }],
      [{ id: 's1' }, { type: 'tool/call' }],
      [{ id: 's1' }, { type: 'tool/call', data: null }],
      [{ id: 's1' }, { type: 'tool/call', data: {} }],
      [{ id: 's1' }, { type: 'tool/call', data: { callId: 42 } }],
      [{ id: 's1' }, { type: 'tool/result', data: null }],
      [{ id: 's1' }, { type: 'tool/result', data: {} }],
      [{ id: 's1' }, { type: 'tool/result', data: { message: {} } }],
    ]
    for (const [session, event] of malformed) {
      const { tracker } = makeTracker()
      assert.doesNotThrow(() => tracker.handleSessionEvent(session, event), JSON.stringify(event))
      assert.equal(tracker.size, 0, `par não deveria criar estado: ${JSON.stringify(event)}`)
    }
  })

  test('handleAgentDisposed engole payloads malformados', () => {
    const malformed: unknown[] = [
      undefined,
      null,
      42,
      'x',
      {},
      { agent: null },
      { agent: {} },
      { agent: { session: {} } },
      { agent: { session: { id: 7 } } },
      { agent: { session: { id: '' } } },
    ]
    for (const payload of malformed) {
      const { tracker } = makeTracker()
      assert.doesNotThrow(() => tracker.handleAgentDisposed(payload), JSON.stringify(payload))
      assert.equal(tracker.size, 0)
    }
  })

  test('payload de evento de sessão com data hostil (getter que lança) não lança', () => {
    const { tracker } = makeTracker()
    const event = {
      type: 'tool/call',
      get data(): unknown {
        throw new Error('data hostil')
      },
    }
    assert.doesNotThrow(() => tracker.handleSessionEvent(sessionRef(), event))
    assert.equal(tracker.size, 0)
  })
})

// ---------------------------------------------------------------------------
// redactSecrets.
// ---------------------------------------------------------------------------

describe('redactSecrets', () => {
  const positive: readonly [string, string][] = [
    [synthetic('sk-', '1234567890abcdef1234'), '1234567890abcdef1234'],
    ['Authorization: Bearer abcdefgh12345678', 'abcdefgh12345678'],
    ['{"password":"hunter2"}', 'hunter2'],
    ['--token=abc123', 'abc123'],
    ['Authorization: Basic dXNlcjpwYXNz', 'dXNlcjpwYXNz'],
    ['https://x.test/cb?access_token=abc123', 'abc123'],
    ['https://x.test/cb?key=segredo123&x=1', 'segredo123'],
    [['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0In0', 'c2lnbmF0dXJl'].join('.'), 'eyJhbGciOiJIUzI1NiJ9'],
    [
      synthetic('token: ', 'ghp_', 'abcdefghijklmnopqrstuvwxyz0123456789'),
      'abcdefghijklmnopqrstuvwxyz0123456789',
    ],
    [synthetic('AKIA', 'IOSFODNN7EXAMPLE'), 'IOSFODNN7EXAMPLE'],
    ['x-api-key: 0123456789abcdef', '0123456789abcdef'],
    ['"client_secret":"s3cr3t-value"', 's3cr3t-value'],
    ['password: "hunter2"', 'hunter2'],
    [
      synthetic('-----BEGIN ', 'RSA PRIVATE KEY-----\n', 'MIIEowIBAAKCAQEA\n', '-----END ', 'RSA PRIVATE KEY-----'),
      'MIIEowIBAAKCAQEA',
    ],
  ]

  test('positivos: o valor some e o rótulo/formato redigido fica', () => {
    for (const [input, secret] of positive) {
      const output = redactSecrets(input)
      assert.equal(output.includes(secret), false, `segredo vazou em ${JSON.stringify(input)} -> ${output}`)
      assert.ok(output.includes('[redacted'), `sem marcador em ${JSON.stringify(input)} -> ${output}`)
    }
    // chaves preservadas nos pares rotulados
    assert.ok(redactSecrets('{"password":"hunter2"}').includes('"password"'))
    assert.ok(redactSecrets('Authorization: Basic dXNlcjpwYXNz').includes('Authorization'))
    assert.ok(redactSecrets('Bearer abcdefgh12345678').includes('Bearer'))
  })

  test('negativos: texto sem segredo sai IDÊNTICO', () => {
    const unchanged = [
      'skiing',
      'reset password flow',
      'ask-me-anything',
      'const key = obj.key',
      'git commit -m "fix token parser"',
      '{"cmd":"ls -la","timeout":1000}',
      '',
    ]
    for (const input of unchanged) {
      assert.equal(redactSecrets(input), input)
    }
  })

  test('idempotente (aplicar duas vezes devolve o mesmo texto)', () => {
    for (const [input] of positive) {
      const once = redactSecrets(input)
      assert.equal(redactSecrets(once), once, `não idempotente em ${JSON.stringify(input)}`)
    }
  })

  test('entrada não-string não lança (defensivo)', () => {
    assert.equal(redactSecrets(42 as unknown as string), '')
    assert.equal(redactSecrets(null as unknown as string), '')
  })
})

// ---------------------------------------------------------------------------
// previewArguments.
// ---------------------------------------------------------------------------

describe('previewArguments', () => {
  test('texto curto passa intacto; JSON vira UMA linha', () => {
    assert.equal(previewArguments('{"cmd":"ls -la"}'), '{"cmd":"ls -la"}')
    assert.equal(previewArguments('{\n  "cmd": "ls",\n  "timeout": 1000\n}'), '{ "cmd": "ls", "timeout": 1000 }')
  })

  test('5.000 chars ⇒ ≤ 400 terminando em …[truncated]', () => {
    const preview = previewArguments('x'.repeat(5_000))
    assert.equal(preview.length, 400)
    assert.ok(preview.endsWith('…[truncated]'), preview.slice(-20))
    assert.equal(preview, 'x'.repeat(388) + '…[truncated]')
  })

  test('teto custom é respeitado e o marcador entra no teto', () => {
    const preview = previewArguments('x'.repeat(100), 40)
    assert.equal(preview.length, 40)
    assert.ok(preview.endsWith('…[truncated]'))
  })

  test('redige segredo antes de cortar', () => {
    const skSecret = synthetic('sk-', '1234567890abcdef1234')
    const preview = previewArguments(JSON.stringify({ Authorization: `Bearer ${skSecret}` }))
    assert.equal(preview.includes(skSecret), false)
    assert.ok(preview.includes('[redacted]'), preview)
  })

  test('corte no meio de um par substituto não deixa substituto solitário', () => {
    const preview = previewArguments(`${'a'.repeat(387)}😀${'b'.repeat(100)}`)
    assert.ok(preview.length <= DEFAULT_INFLIGHT_LIMITS.maxArgsPreviewChars)
    assert.equal(LONE_SURROGATE.test(preview), false)
    assert.ok(preview.endsWith('…[truncated]'))
  })
})

// ---------------------------------------------------------------------------
// Tipos exportados (o typecheck prova a atribuibilidade ao FramingInflight).
// ---------------------------------------------------------------------------

describe('contrato de tipos', () => {
  test('InflightSummary tem os campos do Apêndice E.1 e o resumo é serializável', () => {
    const summary: InflightSummary = summarize(sessionRef(), [assistant(textBlock('olá'), callBlock('a'))])
    const framing: {
      readonly turnOpen: boolean
      readonly stepOpen: boolean
      readonly pendingCalls: readonly {
        readonly id: string
        readonly name: string
        readonly argsPreview: string
        readonly state?: string
      }[]
      readonly pendingOverflow?: number
      readonly partialText: string
    } = summary
    assert.equal(framing.pendingCalls[0]?.state, 'unknown')
    assert.deepEqual(JSON.parse(JSON.stringify(summary)), summary)
  })
})

