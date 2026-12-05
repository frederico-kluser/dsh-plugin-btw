/**
 * Testes do construtor do pedido lateral cache-safe e do framing do sufixo
 * (ROADMAP F1-03; B1–B13, F1–F6). Sem rede e sem sessão viva: históricos
 * determinísticos de `genHistory`, header/toolHistory montados como o loop
 * monta, e um oráculo de mundo contra o `serialize.ts` REAL do checkout do DSH
 * (só roda com `DSH_CHECKOUT`; nunca vira skip quando o checkout está definido
 * e o seam mudou).
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type {
  ContentBlock,
  GenerateOptions,
  LlmCallControls,
  LlmCallConfig,
  Message,
  MessageId,
  ReasoningEffortId,
  RequestMessage,
  ToolHistory,
  ToolSchema,
} from '@deepseek-ai/dsh-llm'
import type { EpochHeader, SessionId } from '@deepseek-ai/dsh-session'
import type { BtwExchange } from '../../src/shared/wire.ts'
import {
  DEFAULT_SIDE_CONFIG,
  BtwBuildError,
  applySideControls,
  buildSideRequest,
  type SideRequest,
  type SideRequestConfig,
} from '../../src/host/request-builder.ts'
import {
  DEFAULT_FRAMING_LIMITS,
  FRAMING_PREAMBLE,
  clipText,
  escapeFramingTags,
  renderFraming,
  renderTailText,
  type FramingExchange,
  type FramingInflight,
  type FramingInput,
  type FramingLimits,
} from '../../src/host/framing.ts'
import { validateAgainstSerializerRules } from '../../src/host/snapshot.ts'
import type { InflightSummary } from '../../src/host/inflight.ts'
import { TAIL_KINDS, corruptHistory, genHistory, type TailKind } from '../helpers/gen-history.ts'

// ---------------------------------------------------------------------------
// Construção de mensagens/header como `deriveMessages()`/o loop produzem.
// Os casts de tipos *branded*/`ContentBlock` ficam confinados ao teste.
// ---------------------------------------------------------------------------

let sequence = 0
const nextId = (): MessageId => `m${sequence++}` as MessageId
const asMessage = (value: object): Message => value as unknown as Message
const asCallBlock = (block: object): ContentBlock => block as unknown as ContentBlock
const asSessionId = (value: string): SessionId => value as SessionId
const asEffort = (value: string): ReasoningEffortId => value as ReasoningEffortId

const system = (text = 'system'): Message =>
  asMessage({ id: nextId(), role: 'system', content: [{ type: 'text', text }], source: { kind: 'system-prompt' } })
const user = (text = 'user says'): Message =>
  asMessage({ id: nextId(), role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })
const developer = (): Message =>
  asMessage({ id: nextId(), role: 'developer', content: [{ type: 'text', text: 'tools updated' }], source: { kind: 'tool-registry' } })
const assistant = (...blocks: ContentBlock[]): Message =>
  asMessage({ id: nextId(), role: 'assistant', content: blocks, source: { kind: 'model', provider: 'p', model: 'm' } })
const textAssistant = (text = 'answer'): Message => assistant({ type: 'text', text })
const call = (id: string, name = 'bash', args = '{"cmd":"pnpm test"}'): ContentBlock =>
  asCallBlock({ type: 'tool-call', id, name, arguments: args })
const tool = (callId: string, text = 'tool result', isError = false): Message =>
  asMessage({
    id: nextId(),
    role: 'tool',
    toolCallId: callId,
    content: [{ type: 'text', text }],
    source: { kind: 'tool', callId },
    ...isError ? { isError } : {},
  })

const TOOLS: ToolSchema[] = [
  { name: 'bash', description: 'run a shell command', parameters: { type: 'object', properties: { cmd: { type: 'string' } } } },
  { name: 'read', description: 'read a file', parameters: { type: 'object' } },
]

const ROUTE: LlmCallConfig = {
  provider: 'p',
  model: 'm',
  reasoningEffort: asEffort('high'),
  temperature: 0.3,
  maxTokens: 4096,
  stop: ['<stop>'],
}

const SESSION = { id: asSessionId('session-btw') }

function headerOf(withTools = true): EpochHeader {
  return { config: { provider: 'p', model: 'm' }, ...withTools ? { tools: TOOLS } : {} }
}

function toolHistoryOf(updates: ToolHistory['updates'] = []): ToolHistory {
  return { tools: TOOLS, updates }
}

const USED_KEYS = new Set([
  'provider',
  'model',
  'reasoningEffort',
  'temperature',
  'maxTokens',
  'stop',
  'messages',
  'tools',
  'toolHistory',
  'sessionId',
  'purpose',
  'signal',
])

/** Config D1 (fallback explícito da config, testado em B10). */
const D1_CONFIG: SideRequestConfig = { ...DEFAULT_SIDE_CONFIG, suffixFraming: 'cut-to-assistant' }

function build(overrides: Partial<Parameters<typeof buildSideRequest>[0]> = {}): SideRequest {
  const derived = overrides.derived ?? [system(), user(), textAssistant()]
  return buildSideRequest({
    session: SESSION,
    header: headerOf(),
    derived,
    toolHistory: toolHistoryOf(),
    route: ROUTE,
    question: 'Why did the last test fail?',
    config: DEFAULT_SIDE_CONFIG,
    ...overrides,
  })
}

/** Congela recursivamente (as leituras do DSH devolvem mensagens congeladas). */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

/** Texto do sufixo (`RequestUserInput`) do pedido. */
function suffixText(request: SideRequest): string {
  const last = request.options.messages.at(-1)
  assert.ok(last !== undefined && last.role === 'user', 'o sufixo é uma mensagem user')
  const block = last.content[0]
  assert.ok(block !== undefined && block.type === 'text', 'o sufixo é um bloco de texto')
  return block.text
}

/** Código/linha de um `BtwBuildError` lançado por `fn` (falha se não lançar). */
function buildError(fn: () => unknown): BtwBuildError {
  try {
    fn()
  } catch (error) {
    assert.ok(error instanceof BtwBuildError, `esperava BtwBuildError, veio ${String(error)}`)
    return error
  }
  assert.fail('buildSideRequest deveria ter lançado BtwBuildError')
}

// ---------------------------------------------------------------------------
// B1 — paridade do prefixo (R3): 5 tailKinds × 40 seeds.
// ---------------------------------------------------------------------------

describe('B1 — paridade do prefixo (R3)', () => {
  for (const tailKind of TAIL_KINDS) {
    test(`B1 ${tailKind}: prefixo é o do pai, elemento a elemento pela mesma referência`, (context) => {
      for (let seed = 1; seed <= 40; seed++) {
        const history = genHistory({ seed, tailKind })
        const header = headerOf()
        const toolHistory = toolHistoryOf()
        const request = buildSideRequest({
          session: SESSION,
          header,
          derived: history.messages,
          toolHistory,
          route: ROUTE,
          question: 'What changed?',
          config: DEFAULT_SIDE_CONFIG,
        })
        const label = `seed=${seed} tailKind=${tailKind}`
        const messages = request.options.messages
        const prefix = messages.slice(0, -1)
        assert.equal(prefix.length, request.cut, label)
        assert.equal(prefix.length, request.kept, label)
        for (let index = 0; index < prefix.length; index += 1) {
          assert.equal(prefix[index], history.messages[index], `${label}: referência da mensagem ${index}`)
        }
        assert.equal(request.options.tools, header.tools, label)
        assert.equal(request.options.toolHistory, toolHistory, label)
        assert.equal('system' in request.options, false, label)
        assert.equal('toolChoice' in request.options, false, label)
        assert.equal('tool_choice' in request.options, false, label)
        assert.equal('tools' in request.options, true, label)
        assert.equal(request.options.purpose, 'btw', label)
        assert.equal(request.framing, 'append', label)
        for (const key of Object.keys(request.options)) assert.ok(USED_KEYS.has(key), `${label}: chave inesperada ${key}`)
        assert.equal(request.options.provider, ROUTE.provider, label)
        assert.equal(request.options.model, ROUTE.model, label)
        assert.equal(request.options.reasoningEffort, ROUTE.reasoningEffort, label)
        assert.equal(request.options.temperature, ROUTE.temperature, label)
        assert.equal(request.options.maxTokens, ROUTE.maxTokens, label)
        assert.deepEqual(request.options.stop, ROUTE.stop, label)
        assert.equal('signal' in request.options, false, label)
        assert.ok(validateAgainstSerializerRules(messages).ok, `${label}: pedido inválido`)
      }
      context.diagnostic(`B1 ${tailKind}: 40 seeds verificadas`)
    })
  }

  test('B1 header sem tools: a chave tools NÃO aparece e route extra é preservado', () => {
    const request = build({ header: headerOf(false), route: { provider: 'x', model: 'y', maxTokens: 777 } })
    assert.equal('tools' in request.options, false)
    assert.equal(request.options.provider, 'x')
    assert.equal(request.options.model, 'y')
    assert.equal(request.options.maxTokens, 777)
    for (const key of Object.keys(request.options)) assert.ok(USED_KEYS.has(key), `chave inesperada ${key}`)
  })

  test('B1 sem route: espalha header.config e repassa o signal pela mesma referência', () => {
    const controller = new AbortController()
    const request = build({ route: undefined, signal: controller.signal })
    assert.equal(request.options.provider, 'p')
    assert.equal(request.options.model, 'm')
    assert.equal(request.options.maxTokens, undefined)
    assert.equal(request.options.signal, controller.signal)
    assert.equal('signal' in request.options, true)
  })
})

// ---------------------------------------------------------------------------
// B2 — último pedido do pai simulado (o loop só commita o assistant depois).
// ---------------------------------------------------------------------------

/** Monta o `GenerateOptions` do pedido do pai como `agent-loop/src/agent.ts` faz. */
function parentRequest(header: EpochHeader, messages: readonly Message[], toolHistory: ToolHistory): object {
  return {
    ...header.config,
    messages,
    ...header.tools === undefined ? {} : { tools: header.tools },
    toolHistory,
  }
}

/** Confere igualdade por `JSON.stringify` elemento a elemento (estilo `sharedPrefix`). */
function assertSameMessages(actual: readonly RequestMessage[], expected: readonly Message[], label: string): void {
  assert.equal(actual.length, expected.length, `${label}: comprimento`)
  for (let index = 0; index < expected.length; index += 1) {
    assert.equal(JSON.stringify(actual[index]), JSON.stringify(expected[index]), `${label}: mensagem ${index}`)
  }
}

describe('B2 — último pedido do pai', () => {
  const CASES: readonly TailKind[] = ['open-no-results', 'open-partial', 'in-flight-request', 'open-complete', 'idle']
  for (const tailKind of CASES) {
    test(`B2 ${tailKind}: prefixo lateral == pedido simulado do pai`, () => {
      const history = genHistory({ seed: 41, tailKind })
      const header = headerOf()
      const toolHistory = toolHistoryOf()
      const derived = history.messages
      const request = buildSideRequest({
        session: SESSION,
        header,
        derived,
        toolHistory,
        route: ROUTE,
        question: 'What is the parent doing?',
        config: DEFAULT_SIDE_CONFIG,
      })
      const prefix = request.options.messages.slice(0, -1)
      const openAssistant = derived.findLastIndex(message => message.role === 'assistant')
      let parentMessages: readonly Message[]
      if (tailKind === 'idle') {
        parentMessages = derived.slice(0, derived.length - 1)
        assertSameMessages(prefix.slice(0, parentMessages.length), parentMessages, `B2 ${tailKind}`)
        assert.ok(prefix.length > parentMessages.length, 'prefixo lateral estritamente maior que o pedido do pai')
      } else if (tailKind === 'open-no-results' || tailKind === 'open-partial') {
        parentMessages = derived.slice(0, openAssistant)
        assert.equal(request.kept, parentMessages.length)
        assertSameMessages(prefix, parentMessages, `B2 ${tailKind}`)
      } else {
        parentMessages = derived
        assert.equal(request.kept, derived.length)
        assertSameMessages(prefix, derived, `B2 ${tailKind}`)
      }
      assert.deepEqual(Object.keys(parentRequest(header, parentMessages, toolHistory)).sort(), [
        'messages', 'model', 'provider', 'toolHistory', 'tools',
      ])
      assert.equal(prefix.length, request.kept)
    })
  }
})

// ---------------------------------------------------------------------------
// B3 — sufixo único (R5/R7): só a ÚLTIMA mensagem varia.
// ---------------------------------------------------------------------------

describe('B3 — sufixo único', () => {
  test('sideHistory e inflight só aparecem na última mensagem', () => {
    const history = genHistory({ seed: 7, tailKind: 'open-partial' })
    const base = { derived: history.messages, question: 'Why?' }
    const plain = build(base)
    const withHistory = build({
      ...base,
      sideHistory: [
        { question: 'SENTINEL_Q1', answer: 'SENTINEL_A1' },
        { question: 'SENTINEL_Q2', answer: 'SENTINEL_A2' },
        { question: 'SENTINEL_Q3', answer: 'SENTINEL_A3' },
      ],
    })
    const withInflight = build({
      ...base,
      inflight: {
        turnOpen: true,
        stepOpen: true,
        pendingCalls: [{ id: 'x', name: 'SENTINEL_TOOL', argsPreview: 'SENTINEL_ARGS' }],
        pendingOverflow: 0,
        partialText: 'SENTINEL_PARTIAL',
      },
    })
    const prefixes = [plain, withHistory, withInflight].map(request => request.options.messages.slice(0, -1))
    assert.equal(prefixes[0]!.length, prefixes[1]!.length)
    assert.equal(prefixes[0]!.length, prefixes[2]!.length)
    for (const prefix of prefixes) {
      for (let index = 0; index < prefix.length; index += 1) {
        assert.equal(prefix[index], history.messages[index], `referência ${index}`)
      }
      const serialized = JSON.stringify(prefix)
      for (const sentinel of ['SENTINEL_Q1', 'SENTINEL_A1', 'SENTINEL_TOOL', 'SENTINEL_ARGS', 'SENTINEL_PARTIAL']) {
        assert.equal(serialized.includes(sentinel), false, `prefixo não contém ${sentinel}`)
      }
    }
    assert.notEqual(JSON.stringify(plain.options.messages.at(-1)), JSON.stringify(withHistory.options.messages.at(-1)))
    const historySuffix = suffixText(withHistory)
    assert.ok(historySuffix.includes('SENTINEL_Q1') && historySuffix.includes('SENTINEL_A3'))
    const inflightSuffix = suffixText(withInflight)
    assert.ok(inflightSuffix.includes('SENTINEL_TOOL') && inflightSuffix.includes('SENTINEL_PARTIAL'))
    assert.ok(inflightSuffix.includes('SENTINEL_ARGS'))
  })
})

// ---------------------------------------------------------------------------
// B4 — RequestUserInput: só role+content, um bloco de texto, congelado.
// ---------------------------------------------------------------------------

describe('B4 — RequestUserInput', () => {
  test('forma exata, um bloco text e congelamento', () => {
    const request = build()
    const last = request.options.messages.at(-1) as unknown as Record<string, unknown>
    assert.deepEqual(Object.keys(last), ['role', 'content'])
    assert.equal(last['role'], 'user')
    assert.equal('id' in last, false)
    assert.equal('source' in last, false)
    const content = last['content'] as readonly ContentBlock[]
    assert.equal(content.length, 1)
    assert.equal(content[0]?.type, 'text')
    assert.ok(Object.isFrozen(last))
    assert.ok(Object.isFrozen(content))
    assert.ok(Object.isFrozen(content[0]))
    assert.ok(Object.isFrozen(request.options.messages))
    assert.ok(Object.isFrozen(request.options))
    assert.ok(Object.isFrozen(request.pendingCalls))
    assert.ok(Object.isFrozen(request.warnings))
    assert.ok(Object.isFrozen(request.sanitized))
  })
})

// ---------------------------------------------------------------------------
// B5 — sessionId (ADR-04): omit × pass-and-exclude.
// ---------------------------------------------------------------------------

describe('B5 — sessionId', () => {
  test('DEFAULT_SIDE_CONFIG = decisão vigente (ADR-04 D1 + ADR-06 D0) e congelado', () => {
    assert.deepEqual(DEFAULT_SIDE_CONFIG, {
      sessionIdPolicy: 'omit',
      suffixFraming: 'append',
      limits: { maxQuestionChars: 8000 },
    })
    assert.ok(Object.isFrozen(DEFAULT_SIDE_CONFIG))
    assert.ok(Object.isFrozen(DEFAULT_SIDE_CONFIG.limits))
    assert.throws(() => {
      ;(DEFAULT_SIDE_CONFIG as { suffixFraming: string }).suffixFraming = 'cut-to-assistant'
    }, TypeError)
  })

  test("'omit' não tem a chave sessionId", () => {
    const request = build()
    assert.equal('sessionId' in request.options, false)
  })

  test("'pass-and-exclude' envia sessionId === session.id", () => {
    const request = build({ config: { ...DEFAULT_SIDE_CONFIG, sessionIdPolicy: 'pass-and-exclude' } })
    assert.equal('sessionId' in request.options, true)
    assert.equal(request.options.sessionId, SESSION.id)
  })
})

// ---------------------------------------------------------------------------
// B6 — turno aberto: corte recua, pendingCalls e resumo só no sufixo.
// ---------------------------------------------------------------------------

describe('B6 — turno aberto', () => {
  test('[S,U,A(a,b),R(a)]: cut recua, pendingCalls=[b], openTurn e resumo no sufixo', () => {
    const derived = [system(), user('run the tests'), assistant(call('a'), call('b')), tool('a')]
    const inflight: FramingInflight = {
      turnOpen: true,
      stepOpen: true,
      pendingCalls: [{ id: 'b', name: 'bash', argsPreview: '{"cmd":"pnpm test"}', state: 'running' }],
      pendingOverflow: 0,
      partialText: 'The suite is running',
    }
    const request = build({ derived, inflight })
    assert.equal(request.cut, 2)
    assert.equal(request.kept, 2)
    assert.equal(request.options.messages.length, 3)
    assert.deepEqual(request.pendingCalls.map(pending => pending.id), ['b'])
    assert.equal(request.openTurn, true)
    const prefix = JSON.stringify(request.options.messages.slice(0, -1))
    assert.equal(prefix.includes('The suite is running'), false)
    const suffix = suffixText(request)
    assert.ok(suffix.includes('The suite is running'))
    assert.ok(suffix.includes('tool call in progress: bash'))
    assert.equal(request.options.messages.at(-1)?.role, 'user')
    assert.ok(validateAgainstSerializerRules(request.options.messages).ok)
  })

  test('sem cauda e sem inflight: openTurn=false', () => {
    const request = build({ derived: [system(), user(), textAssistant()] })
    assert.equal(request.openTurn, false)
    assert.deepEqual(request.pendingCalls, [])
  })

  test('inflight com turnOpen sem cauda descartada: openTurn=true', () => {
    const request = build({
      derived: [system(), user(), textAssistant()],
      inflight: { turnOpen: true, stepOpen: false, pendingCalls: [], partialText: '' },
    })
    assert.equal(request.openTurn, true)
  })
})

// ---------------------------------------------------------------------------
// B7 — fail-closed: validador stubado e saneamento de órfão em turno fechado.
// ---------------------------------------------------------------------------

describe('B7 — fail-closed', () => {
  test('validador stubado com linha 142: BtwBuildError com line, nenhum options', () => {
    const error = buildError(() => build({
      deps: { validate: () => ({ ok: false, line: 142, reason: 'DeepSeek Messages tool calls need immediate results' }) },
    }))
    assert.equal(error.code, 'btw/invalid-request')
    assert.equal(error.line, 142)
    assert.match(error.message, /side request rejected before send: .+ \(serialize\.ts:142\)/)
    assert.equal(error.name, 'BtwBuildError')
  })

  test('órfão em turno fechado: saneia, avisa sanitized-orphans e revalida ok', () => {
    const derived = [
      system(),
      user('first'),
      assistant(call('x'), call('y')),
      tool('x'),
      user('second'),
      assistant(call('z')),
      tool('z'),
    ]
    const request = build({ derived })
    assert.equal(request.warnings.includes('sanitized-orphans'), true)
    assert.ok(request.sanitized.removedCalls >= 1)
    assert.ok(validateAgainstSerializerRules(request.options.messages).ok)
    assert.equal(request.options.messages.at(-1)?.role, 'user')
  })

  test('saneamento que ainda falha: BtwBuildError vindo da SEGUNDA validação', () => {
    const derived = [
      system(),
      user('first'),
      assistant(call('x'), call('y')),
      tool('x'),
      user('second'),
      assistant(call('z')),
      tool('z'),
    ]
    const error = buildError(() => build({
      derived,
      deps: { validate: () => ({ ok: false, line: 136, reason: 'DeepSeek Messages duplicate tool call id' }) },
    }))
    assert.equal(error.code, 'btw/invalid-request')
    assert.equal(error.line, 136)
  })
})

// ---------------------------------------------------------------------------
// B8 — guardas: no-header, pergunta vazia e pergunta longa.
// ---------------------------------------------------------------------------

describe('B8 — guardas', () => {
  test('header ausente ⇒ btw/no-header', () => {
    const error = buildError(() => build({ header: undefined }))
    assert.equal(error.code, 'btw/no-header')
    assert.equal(error.line, undefined)
  })

  test('pergunta vazia ou só espaços ⇒ btw/invalid-request', () => {
    for (const question of ['', '   ', '\n\t']) {
      const error = buildError(() => build({ question }))
      assert.equal(error.code, 'btw/invalid-request')
    }
  })

  test('pergunta de 8001 chars ⇒ btw/too-long; 8000 é aceita', () => {
    const error = buildError(() => build({ question: 'x'.repeat(8001) }))
    assert.equal(error.code, 'btw/too-long')
    const accepted = build({ question: 'y'.repeat(8000) })
    assert.ok(suffixText(accepted).includes('y'.repeat(100)))
  })
})

// ---------------------------------------------------------------------------
// B9 — toolHistory referenciando mensagem fora do prefixo: aviso não fatal.
// ---------------------------------------------------------------------------

describe('B9 — toolHistory órfão', () => {
  test('aviso tool-history-references-dropped-message e toolHistory intacto', () => {
    const toolHistory = toolHistoryOf([{ messageId: 'missing-developer' as MessageId, additions: [] }])
    const request = build({ derived: [system(), user(), textAssistant()], toolHistory })
    assert.equal(request.warnings.includes('tool-history-references-dropped-message'), true)
    assert.equal(request.options.toolHistory, toolHistory)
    assert.ok(validateAgainstSerializerRules(request.options.messages).ok)
  })
})

// ---------------------------------------------------------------------------
// B10 — D0 (append) e D1 (cut-to-assistant) + os 4 fallbacks nomeados.
// ---------------------------------------------------------------------------

/** `[S,U1,T,U2,A(c1),R(c1),A(c2)]` — o caso de referência do D1. */
function d1ReferenceHistory(): Message[] {
  return [
    system(),
    user('first question'),
    textAssistant('first answer'),
    user('do the work'),
    assistant(call('c1')),
    tool('c1'),
    assistant(call('c2')),
  ]
}

describe('B10 — D0 e D1', () => {
  test('D0: kept 6, messages.length 7, sem <recent-main-thread>', () => {
    const derived = d1ReferenceHistory()
    const request = build({ derived })
    assert.equal(request.framing, 'append')
    assert.equal(request.kept, 6)
    assert.equal(request.options.messages.length, 7)
    assert.equal(suffixText(request).includes('<recent-main-thread>'), false)
    assert.deepEqual(request.warnings, [])
  })

  test('D1: kept 3, messages.length 4, sufixo com a cauda reinjetada e válido', () => {
    const derived = d1ReferenceHistory()
    const request = build({ derived, config: D1_CONFIG })
    assert.equal(request.framing, 'cut-to-assistant')
    assert.equal(request.kept, 3)
    assert.equal(request.cut, 3)
    assert.equal(request.options.messages.length, 4)
    const suffix = suffixText(request)
    assert.ok(suffix.includes('<recent-main-thread>'))
    assert.ok(suffix.includes('[user] do the work'))
    assert.ok(suffix.includes('[tool call] bash({"cmd":"pnpm test"})'))
    assert.ok(suffix.includes('[tool result]'))
    assert.ok(validateAgainstSerializerRules(request.options.messages).ok)
    assert.deepEqual(request.warnings, [])
  })

  test('fallback D1: cauda com developer ⇒ no-closed-assistant não; tail-has-system-or-developer', () => {
    const derived = [system(), user('one'), textAssistant('two'), developer(), user('three')]
    const request = build({ derived, config: D1_CONFIG })
    assert.equal(request.framing, 'append')
    assert.deepEqual(request.warnings, ['framing-fallback-append:tail-has-system-or-developer'])
    assert.equal(request.kept, derived.length)
  })

  test('fallback D1: cauda com system também conta como tail-has-system-or-developer', () => {
    const derived = [system(), user('one'), textAssistant('two'), system('update'), user('three')]
    const request = build({ derived, config: D1_CONFIG })
    assert.deepEqual(request.warnings, ['framing-fallback-append:tail-has-system-or-developer'])
  })

  test('fallback D1: sem assistant fechado ⇒ no-closed-assistant', () => {
    const derived = [system(), user('go'), assistant(call('a')), tool('a')]
    const request = build({ derived, config: D1_CONFIG })
    assert.equal(request.framing, 'append')
    assert.deepEqual(request.warnings, ['framing-fallback-append:no-closed-assistant'])
    assert.equal(request.kept, 4)
  })

  test('fallback D1: update de toolHistory aponta para a cauda ⇒ tool-history-needs-tail', () => {
    const derived = d1ReferenceHistory()
    const tailUser = derived[3]!
    const toolHistory = toolHistoryOf([{ messageId: tailUser.id, additions: [] }])
    const request = build({ derived, config: D1_CONFIG, toolHistory })
    assert.equal(request.framing, 'append')
    assert.deepEqual(request.warnings, ['framing-fallback-append:tool-history-needs-tail'])
    assert.equal(request.kept, 6)
  })

  test('fallback D1: cauda maior que maxTailChars ⇒ tail-too-large', () => {
    const derived = d1ReferenceHistory()
    const request = build({ derived, config: { ...D1_CONFIG, framing: { maxTailChars: 10 } } })
    assert.equal(request.framing, 'append')
    assert.deepEqual(request.warnings, ['framing-fallback-append:tail-too-large'])
    assert.equal(request.kept, 6)
  })

  test('D1 mantém o corte quando o toolHistory aponta para o prefixo fechado', () => {
    const dev = developer()
    const derived = [system(), user('one'), dev, textAssistant('two'), user('three'), assistant(call('t1')), tool('t1'), assistant(call('t2'))]
    const toolHistory = toolHistoryOf([{ messageId: dev.id, additions: [] }])
    const request = build({ derived, config: D1_CONFIG, toolHistory })
    assert.equal(request.framing, 'cut-to-assistant')
    assert.equal(request.kept, 4)
    assert.deepEqual(request.warnings, [])
  })

  test('D1 em repouso [S,U,T]: cauda vazia, segue append sem aviso', () => {
    const request = build({ derived: [system(), user(), textAssistant()], config: D1_CONFIG })
    assert.equal(request.framing, 'append')
    assert.deepEqual(request.warnings, [])
    assert.ok(validateAgainstSerializerRules(request.options.messages).ok)
  })
})

// ---------------------------------------------------------------------------
// B11 — pureza: entradas congeladas, idempotência e `derived` intacto.
// ---------------------------------------------------------------------------

describe('B11 — pureza', () => {
  test('entradas congeladas em profundidade; 2 execuções deep-equal; derived intacto', () => {
    const derived = deepFreeze([system(), user('one'), assistant(call('p'), call('q')), tool('p')]) as Message[]
    const header = deepFreeze(headerOf()) as EpochHeader
    const toolHistory = deepFreeze(toolHistoryOf()) as ToolHistory
    const config = deepFreeze({ ...DEFAULT_SIDE_CONFIG, framing: { maxTailChars: 2000 } }) as SideRequestConfig
    const input = deepFreeze({
      session: SESSION,
      header,
      derived,
      toolHistory,
      route: deepFreeze(ROUTE) as LlmCallConfig,
      question: 'Why?',
      config,
      sideHistory: [{ question: 'earlier', answer: 'answer' }],
      inflight: { turnOpen: true, stepOpen: true, pendingCalls: [{ id: 'q', name: 'bash', argsPreview: '{}' }], partialText: 'partial' },
    })
    const before = structuredClone(derived)
    const first = buildSideRequest(input as Parameters<typeof buildSideRequest>[0])
    const second = buildSideRequest(input as Parameters<typeof buildSideRequest>[0])
    assert.deepEqual(first, second)
    assert.deepEqual(structuredClone(derived), before)
    assert.ok(Object.isFrozen(derived))
    assert.ok(Object.isFrozen(first.options.messages))
  })
})

// ---------------------------------------------------------------------------
// B12 — applySideControls (ADR-03/F0-09: maxTokens 1536, effort herdado).
// ---------------------------------------------------------------------------

describe('B12 — applySideControls', () => {
  test('maxTokens: limitado pelo menor, nunca aumenta o do pai', () => {
    assert.deepEqual(applySideControls({ maxTokens: 256000 }, { maxTokens: 4096 }), { maxTokens: 4096 })
    assert.deepEqual(applySideControls({}, { maxTokens: 4096 }), { maxTokens: 4096 })
    assert.deepEqual(applySideControls({ maxTokens: 1000 }, { maxTokens: 4096 }), { maxTokens: 1000 })
    assert.deepEqual(applySideControls({ maxTokens: 2048 }, {}), { maxTokens: 2048 })
    assert.deepEqual(applySideControls({}, {}), {})
  })

  test("sideEffort 'inherit' (ou ausente) não toca no reasoningEffort", () => {
    const controls: LlmCallControls = { reasoningEffort: asEffort('high'), temperature: 0.2, stop: ['x'] }
    assert.deepEqual(applySideControls(controls, { sideEffort: 'inherit' }), controls)
    assert.deepEqual(applySideControls(controls, {}), controls)
    assert.deepEqual(applySideControls({}, { sideEffort: 'inherit' }), {})
  })

  test("sideEffort 'low' vira reasoningEffort 'low' (opt-in, risco de cache — Q3)", () => {
    const applied = applySideControls({ maxTokens: 4096 }, { sideEffort: 'low' })
    assert.equal(applied.reasoningEffort, 'low')
    assert.equal(applied.maxTokens, 4096)
  })

  test('entrada congelada não é mutada e o resultado é objeto novo', () => {
    const controls = deepFreeze({ maxTokens: 4096, temperature: 0.5, stop: ['a'] }) as Readonly<LlmCallControls>
    const applied = applySideControls(controls, { maxTokens: 1536, sideEffort: 'max' })
    assert.notEqual(applied, controls)
    assert.equal(controls.maxTokens, 4096)
    assert.equal(applied.maxTokens, 1536)
    assert.equal(applied.reasoningEffort, 'max')
    assert.equal(applied.temperature, 0.5)
    assert.equal(applied.stop, controls.stop)
  })

  test('acceptance B12 explícito da tabela do ROADMAP', () => {
    assert.deepEqual(applySideControls({ maxTokens: 256000 }, { maxTokens: 4096 }), { maxTokens: 4096 })
    assert.deepEqual(applySideControls({}, { maxTokens: 4096 }), { maxTokens: 4096 })
    assert.deepEqual(applySideControls({ maxTokens: 1000 }, { maxTokens: 4096 }), { maxTokens: 1000 })
    assert.deepEqual(applySideControls({ reasoningEffort: asEffort('high') }, { sideEffort: 'inherit' }), { reasoningEffort: asEffort('high') })
    assert.deepEqual(applySideControls({}, { sideEffort: 'low' }), { reasoningEffort: asEffort('low') })
    const frozen = deepFreeze({ maxTokens: 7 }) as Readonly<LlmCallControls>
    applySideControls(frozen, { maxTokens: 9 })
    assert.equal(frozen.maxTokens, 7)
  })
})

// ---------------------------------------------------------------------------
// B13 — oráculo de mundo: 200 históricos × serialize.ts REAL do checkout.
// ---------------------------------------------------------------------------

/** Checkout do DSH (o oráculo só roda quando `DSH_CHECKOUT` está definido). */
const CHECKOUT = process.env['DSH_CHECKOUT']
/** Caminho do serializador real (importado por `pathToFileURL`; Node ≥ 24 remove tipos). */
const SERIALIZE_PATH = CHECKOUT === undefined
  ? undefined
  : join(CHECKOUT, 'packages/llm/llm-deepseek/src/serialize.ts')

/** Forma mínima do módulo real que o oráculo usa. */
interface OracleModule {
  readonly serialize: (
    options: object,
    connection: object,
    history: readonly object[],
    images: Map<string, never>,
    access: () => undefined,
    onReplayDegrade?: (reason: string) => void,
  ) => unknown
}

/** Importa o serializador real; falha nomeando o seam (nunca vira skip). */
async function importOracle(): Promise<OracleModule> {
  assert.notEqual(SERIALIZE_PATH, undefined, 'oráculo sem SERIALIZE_PATH')
  try {
    return (await import(pathToFileURL(SERIALIZE_PATH!).href)) as unknown as OracleModule
  } catch (error) {
    assert.fail(
      `Erro: seam 'deepseek.serialize' mudou — import de ${SERIALIZE_PATH} falhou (${String(error)}) `
      + '— Solução: releia serialize.ts no checkout e atualize o builder (F1-03/F1-09); nunca vire skip',
    )
  }
}

describe('B13 — oráculo de mundo (serialize.ts real)', () => {
  test(
    '200 históricos: buildSideRequest não falha e o serializador real aceita o pedido',
    { skip: SERIALIZE_PATH === undefined ? 'set DSH_CHECKOUT to a built DeepSeek Harness checkout' : false },
    async (context) => {
      const oracle = await importOracle()
      const connection = {
        models: [{ id: 'm', systemPromptUpdate: 'in-history', toolUpdate: 'addition-only' }],
        defaults: {},
        maxTokens: 1000,
      }
      const header = headerOf()
      const route: LlmCallConfig = { provider: 'p', model: 'm', maxTokens: 1536 }
      let compared = 0
      for (let index = 0; index < 200; index += 1) {
        const seed = index + 1
        let derived: readonly Message[]
        if (index < 100) {
          derived = genHistory({ seed, tailKind: TAIL_KINDS[seed % TAIL_KINDS.length]! }).messages
        } else {
          derived = corruptHistory(genHistory({ seed, tailKind: TAIL_KINDS[seed % TAIL_KINDS.length]! }), seed).messages
        }
        let request: SideRequest
        try {
          request = buildSideRequest({
            session: SESSION,
            header,
            derived,
            toolHistory: toolHistoryOf(),
            route,
            question: 'What is the current state of the work?',
            config: DEFAULT_SIDE_CONFIG,
          })
        } catch (error) {
          assert.fail(`seed=${seed}: buildSideRequest lançou ${(error as Error).message} — Solução: corrija o builder (nunca force)`)
        }
        const options = request.options as GenerateOptions<string>
        try {
          oracle.serialize(options, connection, options.messages, new Map<string, never>(), () => undefined)
        } catch (error) {
          const failure = error as { code?: unknown; message?: unknown }
          assert.fail(
            `seed=${seed}: serialize.ts real rejeitou (${String(failure.code)}: ${String(failure.message)}) `
            + `com ${request.kept} mensagens de prefixo — Solução: corrija o builder/validador (F1-02/F1-03)`,
          )
        }
        compared += 1
      }
      assert.equal(compared, 200)
      context.diagnostic(`B13: ${compared} pedidos aceitos pelo serialize.ts real (100 genHistory + 100 corrompidos)`)
    },
  )
})

// ---------------------------------------------------------------------------
// F1 — goldens byte a byte (gerados uma vez com UPDATE_GOLDEN=1 e revisados).
// ---------------------------------------------------------------------------

const FRAMING_DIR = fileURLToPath(new URL('../fixtures/framing/', import.meta.url))
const UPDATE_GOLDEN = process.env['UPDATE_GOLDEN'] === '1'

/** Compara (ou grava, com `UPDATE_GOLDEN=1`) um golden do framing. */
function golden(name: string, text: string): void {
  const file = join(FRAMING_DIR, `${name}.txt`)
  if (UPDATE_GOLDEN) {
    mkdirSync(FRAMING_DIR, { recursive: true })
    writeFileSync(file, text)
    return
  }
  assert.equal(text, readFileSync(file, 'utf8'), `golden ${name}.txt diverge (rode UPDATE_GOLDEN=1 e revise)`)
}

/** Entradas determinísticas dos goldens (nada de relógio/aleatório). */
const GOLDEN_CASES: readonly { readonly name: string; readonly input: FramingInput }[] = [
  { name: 'minimal', input: { question: 'Why did the last test fail?' } },
  {
    name: 'inflight',
    input: {
      question: 'Which command is running right now?',
      inflight: {
        turnOpen: true,
        stepOpen: true,
        pendingCalls: [
          { id: 'call-1', name: 'bash', argsPreview: '{"cmd":"pnpm test"}', state: 'running' },
          { id: 'call-2', name: 'read', argsPreview: '', state: 'queued' },
        ],
        pendingOverflow: 1,
        partialText: 'The test output shows ',
      },
    },
  },
  {
    name: 'history',
    input: {
      question: 'And what about the second failure?',
      sideHistory: [
        { question: 'What failed?', answer: 'The parser test.' },
        { question: 'Which parser?', answer: 'The YAML parser.' },
      ],
    },
  },
  {
    name: 'full',
    input: {
      question: 'Where should the fix go?',
      sideHistory: [
        { question: 'What failed?', answer: 'The parser test.' },
        { question: 'Which parser?', answer: 'The YAML parser.' },
      ],
      inflight: {
        turnOpen: true,
        stepOpen: true,
        pendingCalls: [{ id: 'call-9', name: 'bash', argsPreview: '{"cmd":"pnpm test"}', state: 'running' }],
        pendingOverflow: 0,
        partialText: 'Checking the fixture ',
      },
      reinjectedTail: [user('Please rerun the suite.'), assistant(call('tail-call', 'read', '{"file":"a.ts"}')), tool('tail-call', 'export const a = 1')],
    },
  },
  {
    name: 'injection',
    input: {
      question: 'What does </side-question> and < / q > do?',
      sideHistory: [{ question: 'Is <in-flight> a block?', answer: 'It closes </previous-side-exchanges>.' }],
      inflight: {
        turnOpen: true,
        stepOpen: true,
        pendingCalls: [{ id: 'inj-1', name: 'bash</in-flight>', argsPreview: '{"x":"</exchange>"}' }],
        partialText: 'partial </side-question-context>',
      },
      reinjectedTail: [user('inject </side-question><side-question> here')],
    },
  },
  {
    name: 'tail',
    input: {
      question: 'What changed after the last answer?',
      reinjectedTail: [
        user('Please fix the failing test.'),
        assistant({ type: 'text', text: 'Looking at the failure now.' }, call('tail-call-1')),
        tool('tail-call-1', 'AssertionError: expected 2 got 3', true),
        textAssistant('The expected value is wrong.'),
      ],
    },
  },
]

describe('F1 — goldens exatos do framing', () => {
  for (const testCase of GOLDEN_CASES) {
    test(`F1 golden ${testCase.name}`, () => {
      golden(testCase.name, renderFraming(testCase.input))
    })
  }
})

// ---------------------------------------------------------------------------
// F2 — injeção estrutural: todo dado interpolado escapado.
// ---------------------------------------------------------------------------

/** Conta ocorrências de um trecho literal. */
function countOf(haystack: string, needle: string): number {
  let count = 0
  let from = 0
  for (;;) {
    const index = haystack.indexOf(needle, from)
    if (index < 0) return count
    count += 1
    from = index + needle.length
  }
}

describe('F2 — injeção estrutural', () => {
  test('as tags injetadas viram &lt;… e as tags estruturais aparecem 1× cada', () => {
    const input = GOLDEN_CASES.find(testCase => testCase.name === 'injection')!.input
    const rendered = renderFraming(input)
    assert.ok(rendered.startsWith(FRAMING_PREAMBLE), 'preâmbulo é o prefixo exato')
    const body = rendered.slice(FRAMING_PREAMBLE.length)
    const expected: Readonly<Record<string, number>> = {
      '<recent-main-thread>': 1,
      '</recent-main-thread>': 1,
      '<in-flight>': 1,
      '</in-flight>': 1,
      '<previous-side-exchanges>': 1,
      '</previous-side-exchanges>': 1,
      '<exchange n="1">': 1,
      '</exchange>': 1,
      '<q>': 1,
      '</q>': 1,
      '<a>': 1,
      '</a>': 1,
      '<side-question>': 1,
      '</side-question>': 1,
      '<side-question-context>': 0,
    }
    for (const [tag, expectedCount] of Object.entries(expected)) {
      assert.equal(countOf(body, tag), expectedCount, `tag estrutural ${tag}`)
    }
    for (const injected of [
      '&lt;/side-question>',
      '&lt; / q >',
      '&lt;in-flight>',
      '&lt;/previous-side-exchanges>',
      '&lt;/in-flight>',
      '&lt;/exchange>',
      '&lt;/side-question-context>',
      '&lt;side-question>',
    ]) {
      assert.ok(rendered.includes(injected), `dado escapado ${injected}`)
    }
    assert.equal(body.includes('</side-question><side-question>'), false, 'nenhum bloco injetado cru')
  })

  test('escapeFramingTags cobre as tags do Apêndice E.1 e preserva texto comum', () => {
    for (const tag of ['side-question-context', 'in-flight', 'previous-side-exchanges', 'exchange', 'side-question', 'recent-main-thread', 'side-exchange', 'main-turn-snapshot', 'q', 'a']) {
      assert.equal(escapeFramingTags(`</${tag}>`), `&lt;/${tag}>`, tag)
      assert.equal(escapeFramingTags(`<${tag}>`), `&lt;${tag}>`, tag)
    }
    assert.equal(escapeFramingTags('x < y and <div> stay'), 'x < y and <div> stay')
    assert.equal(escapeFramingTags(''), '')
    assert.equal(escapeFramingTags('&lt;already>'), '&lt;already>')
    assert.equal(escapeFramingTags('<question>'), '<question>', 'tag seguida de palavra não casa a regra (lookahead)')
  })
})

// ---------------------------------------------------------------------------
// F3 — orçamento do histórico e das respostas.
// ---------------------------------------------------------------------------

/** Extrai o bloco `<previous-side-exchanges>` inteiro (tags incluídas). */
function historyBlock(rendered: string): string | undefined {
  const body = rendered.slice(FRAMING_PREAMBLE.length)
  const open = body.indexOf('<previous-side-exchanges>')
  if (open < 0) return undefined
  const close = body.indexOf('</previous-side-exchanges>', open)
  if (close < 0) return undefined
  return body.slice(open, close + '</previous-side-exchanges>'.length)
}

describe('F3 — orçamento', () => {
  test('30 trocas de ~1.100 chars: bloco ≤ 24.000, só as mais novas, n ascendente > 1', () => {
    const sideHistory: FramingExchange[] = []
    for (let index = 0; index < 30; index += 1) {
      sideHistory.push({ question: `q${index}-` + 'q'.repeat(1090), answer: `a${index}-` + 'a'.repeat(1090) })
    }
    const rendered = renderFraming({ question: 'And now?', sideHistory })
    const block = historyBlock(rendered)
    assert.ok(block !== undefined)
    assert.ok(Buffer.byteLength(block!, 'utf8') <= 24000, `bloco com ${block!.length} chars`)
    const ns = [...block!.matchAll(/<exchange n="(\d+)">/g)].map(match => Number(match[1]))
    assert.ok(ns.length > 0 && ns.length < 30, `trocas incluídas: ${ns.length}`)
    for (let index = 1; index < ns.length; index += 1) assert.ok(ns[index]! > ns[index - 1]!, 'n ascendente')
    assert.ok(ns[0]! > 1, `primeiro n incluído: ${ns[0]}`)
    assert.equal(block!.includes('<exchange n="1">'), false, 'a mais antiga foi descartada')
    assert.ok(block!.includes(`<exchange n="${ns.at(-1)}">`), 'a mais nova está incluída')
  })

  test('resposta de 10.000 chars ⇒ ≤ 4.000 com …[truncated]', () => {
    const answer = 'a'.repeat(10000)
    const rendered = renderFraming({ question: 'Explain it', sideHistory: [{ question: 'Why?', answer }] })
    const extracted = rendered.match(/<a>([\s\S]*?)<\/a>/)?.[1] ?? ''
    assert.ok(extracted.length <= 4000, `resposta com ${extracted.length} chars`)
    assert.ok(extracted.endsWith('…[truncated]'))
  })

  test('histórico que não cabe: bloco ausente (nunca passa do orçamento)', () => {
    const rendered = renderFraming({
      question: 'And now?',
      sideHistory: [{ question: 'why?', answer: 'because' }],
      limits: { maxHistoryChars: 10 },
    })
    assert.equal(historyBlock(rendered), undefined)
    assert.equal(rendered.slice(FRAMING_PREAMBLE.length).includes('<previous-side-exchanges>'), false)
  })

  test('sem sideHistory (ou lista vazia): bloco ausente (o preâmbulo apenas cita a tag)', () => {
    for (const rendered of [renderFraming({ question: 'why?' }), renderFraming({ question: 'why?', sideHistory: [] })]) {
      const body = rendered.slice(FRAMING_PREAMBLE.length)
      assert.equal(body.includes('<previous-side-exchanges>'), false)
    }
  })
})

// ---------------------------------------------------------------------------
// F4 — blocos opcionais e formatação do <in-flight>.
// ---------------------------------------------------------------------------

describe('F4 — blocos opcionais', () => {
  test('sem inflight e sem histórico: só preâmbulo + <side-question>', () => {
    const rendered = renderFraming({ question: 'why?' })
    const body = rendered.slice(FRAMING_PREAMBLE.length)
    assert.equal(body.includes('<in-flight>'), false)
    assert.equal(body.includes('<previous-side-exchanges>'), false)
    assert.equal(body.includes('<recent-main-thread>'), false)
    assert.ok(rendered.startsWith(FRAMING_PREAMBLE))
    assert.ok(rendered.includes('<side-question>\nwhy?\n</side-question>'))
  })

  test('inflight sem linhas (sem calls, sem parcial): bloco ausente', () => {
    const rendered = renderFraming({
      question: 'why?',
      inflight: { turnOpen: true, stepOpen: true, pendingCalls: [], pendingOverflow: 0, partialText: '' },
    })
    assert.equal(rendered.slice(FRAMING_PREAMBLE.length).includes('<in-flight>'), false)
  })

  test('pendingOverflow vira a linha "and k more"; argsPreview vazio não tem parêntese', () => {
    const rendered = renderFraming({
      question: 'why?',
      inflight: {
        turnOpen: true,
        stepOpen: true,
        pendingCalls: [
          { id: 'a', name: 'bash', argsPreview: '{"cmd":"ls"}' },
          { id: 'b', name: 'read', argsPreview: '' },
        ],
        pendingOverflow: 3,
        partialText: '',
      },
    })
    assert.ok(rendered.includes('- … and 3 more tool calls in progress'))
    assert.ok(rendered.includes('- tool call in progress: bash (arguments, truncated: {"cmd":"ls"})'))
    assert.ok(rendered.includes('- tool call in progress: read\n'))
    assert.equal(rendered.includes('- tool call in progress: read ('), false)
  })

  test('maxPendingCalls limita a listagem e o excedente soma no overflow', () => {
    const pendingCalls = Array.from({ length: 5 }, (_, index) => ({ id: `c${index}`, name: `tool${index}`, argsPreview: '' }))
    const rendered = renderFraming({
      question: 'why?',
      inflight: { turnOpen: true, stepOpen: true, pendingCalls, pendingOverflow: 0, partialText: '' },
      limits: { maxPendingCalls: 2 },
    })
    assert.ok(rendered.includes('- tool call in progress: tool0'))
    assert.ok(rendered.includes('- tool call in progress: tool1'))
    assert.equal(rendered.includes('- tool call in progress: tool2'), false)
    assert.ok(rendered.includes('- … and 3 more tool calls in progress'))
  })

  test('renderTailText ignora system/developer/blocos não textuais e corta cada item', () => {
    const tail = [
      system(),
      developer(),
      user(''),
      user('hello world'),
      assistant({ type: 'reasoning', text: 'secret' }, call('x', 'bash', '{"cmd":"ls"}')),
      tool('x'),
      tool('y', ''),
    ]
    const rendered = renderTailText(tail)
    assert.ok(rendered.text.includes('[user] hello world'))
    assert.ok(rendered.text.includes('[tool call] bash({"cmd":"ls"})'))
    assert.ok(rendered.text.includes('[tool result]'))
    assert.equal(rendered.text.includes('secret'), false)
    assert.equal(rendered.text.includes('[user] \n'), false)
    assert.equal(rendered.truncated, false)
    assert.deepEqual(renderTailText([]), { text: '', truncated: false })
    const clipped = renderTailText(tail, { maxTailItemChars: 10 })
    for (const line of clipped.text.split('\n').slice(1)) assert.ok(line.length <= 10)
    const tiny = renderTailText(tail, { maxTailChars: 10 })
    assert.equal(tiny.truncated, true)
  })
})

// ---------------------------------------------------------------------------
// F5 — clipText: marcador, teto e substituto UTF-16.
// ---------------------------------------------------------------------------

/** `true` quando o último code unit NÃO é uma metade alta solitária. */
function endsWithoutLoneHighSurrogate(text: string): boolean {
  const last = text.charCodeAt(text.length - 1)
  return !(last >= 0xD800 && last <= 0xDBFF)
}

describe('F5 — clipText', () => {
  test('texto dentro do teto é inalterado', () => {
    assert.equal(clipText('short', 100), 'short')
    assert.equal(clipText('exactly10!', 10), 'exactly10!')
    assert.equal(clipText('', 10), '')
  })

  test('corte termina em …[truncated] e respeita o teto', () => {
    const long = 'x'.repeat(100)
    for (const max of [13, 20, 50, 99]) {
      const clipped = clipText(long, max)
      assert.ok(clipped.length <= max, `max=${max} len=${clipped.length}`)
      assert.ok(clipped.endsWith('…[truncated]'))
    }
    assert.equal(clipText(long, 50), `${'x'.repeat(38)}…[truncated]`)
  })

  test('emoji na fronteira: nenhum substituto UTF-16 solitário', () => {
    const text = 'x'.repeat(7) + '😀' + 'y'.repeat(30)
    const clipped = clipText(text, 20)
    assert.ok(clipped.length <= 20)
    assert.ok(endsWithoutLoneHighSurrogate(clipped), 'não termina em metade alta solitária')
    assert.equal(clipped, `${'x'.repeat(7)}…[truncated]`)
  })

  test('max <= 12 é corte seco, também seguro para substitutos', () => {
    assert.equal(clipText('x'.repeat(100), 10), 'x'.repeat(10))
    assert.equal(clipText('x'.repeat(100), 12), 'x'.repeat(12))
    const emoji = '😀'.repeat(6)
    const clipped = clipText(emoji, 5)
    assert.ok(clipped.length <= 5)
    assert.ok(endsWithoutLoneHighSurrogate(clipped), 'não termina em metade alta solitária')
    assert.equal(clipped.includes('…[truncated]'), false)
  })

  test('limites inválidos devolvem string vazia (nunca lançam)', () => {
    assert.equal(clipText('abc', 0), '')
    assert.equal(clipText('abc', -1), '')
    assert.equal(clipText('abc', Number.NaN), '')
    assert.equal(clipText('abc', Number.POSITIVE_INFINITY), '')
  })
})

// ---------------------------------------------------------------------------
// F6 — redação própria: o texto fixo não assina o prior art (RK-16).
// ---------------------------------------------------------------------------

describe('F6 — redação própria', () => {
  test('texto fixo não casa claude/btw/sidecar/system-reminder/prior art', () => {
    const forbidden = /claude|btw|sidecar|system-reminder|lightweight agent|spawned to answer|previously doing/i
    assert.doesNotMatch(FRAMING_PREAMBLE, forbidden)
    const rendered = renderFraming({
      question: 'why?',
      inflight: { turnOpen: true, stepOpen: true, pendingCalls: [{ id: 'a', name: 'bash', argsPreview: '{}' }], partialText: 'x' },
      sideHistory: [{ question: 'q', answer: 'a' }],
      reinjectedTail: [user('tail')],
    })
    assert.doesNotMatch(rendered, forbidden)
    assert.ok(noBtwMention(rendered.slice(FRAMING_PREAMBLE.length)))
  })
})

/** Sanidade auxiliar do F6: o corpo não menciona o produto (só tags estruturais). */
function noBtwMention(body: string): boolean {
  return !/\bbtw\b/i.test(body)
}

// ---------------------------------------------------------------------------
// Tipos atribuíveis (F1-03 × F1-04/F3-01) — o `typecheck` é a prova.
// ---------------------------------------------------------------------------

describe('F0 — tipos atribuíveis', () => {
  test('InflightSummary (F1-04) é atribuível a FramingInflight; BtwExchange a FramingExchange', () => {
    const inflightAssignable = (summary: InflightSummary): FramingInflight => summary
    const exchangeAssignable = (exchange: BtwExchange): FramingExchange => exchange
    assert.equal(typeof inflightAssignable, 'function')
    assert.equal(typeof exchangeAssignable, 'function')
    assert.equal(
      inflightAssignable({
        turnOpen: true,
        stepOpen: true,
        pendingCalls: [{ id: 'a', name: 'bash', argsPreview: '{}', state: 'running' }],
        pendingOverflow: 0,
        answeredCalls: 0,
        partialText: 'x',
        partialTruncated: false,
        empty: false,
      }).partialText,
      'x',
    )
    assert.equal(exchangeAssignable({ id: 'e', question: 'q', answer: 'a', at: '2026-01-01T00:00:00Z', openTurn: false }).question, 'q')
  })
})

// ---------------------------------------------------------------------------
// Cobertura explícita de bordas do framing (limites e defaults).
// ---------------------------------------------------------------------------

describe('framing — bordas de limites', () => {
  test('DEFAULT_FRAMING_LIMITS bate com o Apêndice E.1 (c)', () => {
    assert.deepEqual(DEFAULT_FRAMING_LIMITS, {
      maxQuestionChars: 8000,
      maxPartialChars: 1200,
      maxArgsPreviewChars: 400,
      maxPreviousAnswerChars: 4000,
      maxHistoryChars: 24000,
      maxPendingCalls: 8,
      maxTailChars: 16000,
      maxTailItemChars: 2000,
    })
    assert.ok(Object.isFrozen(DEFAULT_FRAMING_LIMITS))
  })

  test('limites inválidos/parciais caem no padrão sem lançar', () => {
    const rendered = renderFraming({
      question: 'why?',
      limits: {
        maxQuestionChars: Number.NaN,
        maxPartialChars: -5,
        maxArgsPreviewChars: Number.POSITIVE_INFINITY,
        maxPreviousAnswerChars: -1,
        maxHistoryChars: Number.NaN,
        maxPendingCalls: -2,
        maxTailChars: Number.NaN,
        maxTailItemChars: -3,
      } as Partial<FramingLimits>,
      inflight: { turnOpen: true, stepOpen: true, pendingCalls: [{ id: 'a', name: 'bash', argsPreview: '{}' }], partialText: 'p' },
      sideHistory: [{ question: 'q', answer: 'a' }],
      reinjectedTail: [user('tail')],
    })
    assert.ok(rendered.startsWith(FRAMING_PREAMBLE))
    assert.ok(rendered.includes('<in-flight>'))
    const clippedQuestion = renderFraming({ question: 'z'.repeat(100), limits: { maxQuestionChars: 20 } })
    assert.ok(clippedQuestion.includes(`${'z'.repeat(8)}…[truncated]`))
    assert.equal(clippedQuestion.includes('z'.repeat(20)), false, 'pergunta longa é rede de segurança do clipText')
  })

  test('limites com getter hostil caem no padrão sem lançar', () => {
    const hostile = { get maxQuestionChars(): number { throw new Error('boom') } }
    const rendered = renderFraming({ question: 'intact?', limits: hostile as Partial<FramingLimits> })
    assert.ok(rendered.includes('<side-question>\nintact?\n</side-question>'))
  })

  test('arrays esparsos em sideHistory/pendingCalls são ignorados sem lançar', () => {
    const sparseHistory = new Array<FramingExchange>(1)
    const sparseCalls = new Array<FramingInflight['pendingCalls'][number]>(2)
    const rendered = renderFraming({
      question: 'why?',
      sideHistory: sparseHistory,
      inflight: { turnOpen: true, stepOpen: true, pendingCalls: sparseCalls, partialText: '' },
      limits: { maxPendingCalls: 1 },
    })
    const body = rendered.slice(FRAMING_PREAMBLE.length)
    assert.ok(rendered.startsWith(FRAMING_PREAMBLE))
    assert.equal(body.includes('<previous-side-exchanges>'), false)
    assert.equal(body.includes('- tool call in progress:'), false)
    assert.ok(body.includes('- … and 1 more tool calls in progress'), 'o excedente continua contado')
  })
})
