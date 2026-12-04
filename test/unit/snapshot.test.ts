/**
 * Testes do corte balanceado e do saneamento de órfãos do `/btw` (ROADMAP
 * F1-02; R5, K5, K8). Tabela de casos, propriedades com PRNG seedado
 * (P1–P4), PRNG de ouro e oráculo de mundo contra o `serialize.ts` REAL do
 * checkout do DSH (só roda com `DSH_CHECKOUT` definido; nunca vira skip
 * quando o checkout está definido e o seam mudou).
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ContentBlock, Message } from '@deepseek-ai/dsh-llm'
import {
  balancedPrefix,
  balancedPrefixLength,
  sanitizeClosedOrphans,
  sanitizeClosedOrphansDetailed,
  validateAgainstSerializerRules,
  type SanitizeResult,
  type ValidationResult,
} from '../../src/host/snapshot.ts'
import {
  TAIL_KINDS,
  USER_PROBE,
  bruteForceMaxPrefix,
  corruptHistory,
  genHistory,
  mulberry32,
} from '../helpers/gen-history.ts'

/** Textos EXATOS das validações de pareamento do serializador DeepSeek. */
const REASON: Readonly<Record<136 | 140 | 142 | 146, string>> = {
  136: 'DeepSeek Messages duplicate tool call id',
  140: 'DeepSeek Messages tool result has no matching call',
  142: 'DeepSeek Messages tool calls need immediate results',
  146: 'DeepSeek Messages history ends with unresolved tools',
}

// ---------------------------------------------------------------------------
// Construtores de mensagens (formas idênticas às de deriveMessages()).
// Os casts ficam confinados ao teste e ao helper; `src/` só usa `import type`.
// ---------------------------------------------------------------------------

let sequence = 0
const nextId = (): string => `t${sequence++}`
const asMessage = (value: object): Message => value as unknown as Message

const system = (text = 's'): Message =>
  asMessage({ id: nextId(), role: 'system', content: [{ type: 'text', text }], source: { kind: 'system-prompt' } })
const user = (text = 'u'): Message =>
  asMessage({ id: nextId(), role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })
const userWith = (...blocks: ContentBlock[]): Message =>
  asMessage({ id: nextId(), role: 'user', content: blocks, source: { kind: 'user' } })
const developer = (): Message =>
  asMessage({ id: nextId(), role: 'developer', content: [{ type: 'text', text: 'd' }], source: { kind: 'tool-registry' } })
const assistant = (...blocks: ContentBlock[]): Message =>
  asMessage({ id: nextId(), role: 'assistant', content: blocks, source: { kind: 'model', provider: 'p', model: 'm' } })
const textAssistant = (text = 't'): Message => assistant({ type: 'text', text })
const call = (id: string): ContentBlock =>
  ({ type: 'tool-call', id, name: 'bash', arguments: '{}' } as unknown as ContentBlock)
const reasoning = (text = 'r'): ContentBlock => ({ type: 'reasoning', text })
const plugin = (name = 'x'): ContentBlock => ({ type: `plugin:${name}` } as unknown as ContentBlock)
const emptyText = (): ContentBlock => ({ type: 'text', text: '' })
const tool = (id: string): Message =>
  asMessage({
    id: nextId(),
    role: 'tool',
    toolCallId: id,
    content: [{ type: 'text', text: `r-${id}` }],
    source: { kind: 'tool', callId: id },
  })

/** `true` quando o histórico projetado + probe passa nas regras do serializador. */
const isValidWithProbe = (messages: readonly Message[]): boolean =>
  validateAgainstSerializerRules([...messages, USER_PROBE]).ok

/** Confere que o resultado foi `ok` (com o `seed`/caso na mensagem de falha). */
function assertOk(result: ValidationResult, label: string): void {
  assert.deepEqual(result, { ok: true }, label)
}

/** Confere a primeira falha (linha + texto exato) do validador. */
function assertFailure(result: ValidationResult, line: 136 | 140 | 142 | 146, label: string): void {
  assert.ok(!result.ok, `${label}: esperava falha ${line}, veio ok`)
  assert.equal(result.line, line, label)
  assert.equal(result.reason, REASON[line], label)
}

/** Congela recursivamente (o `deriveMessages()` do DSH devolve `deepFreeze`). */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

/** Contagens de saneamento (para asserções concisas). */
function countsOf(result: SanitizeResult): { removedCalls: number, removedResults: number, droppedAssistants: number } {
  return {
    removedCalls: result.removedCalls,
    removedResults: result.removedResults,
    droppedAssistants: result.droppedAssistants,
  }
}

// ---------------------------------------------------------------------------
// Tabela de balancedPrefixLength (28 casos) + conferência de balancedPrefix.
// ---------------------------------------------------------------------------

interface LengthCase {
  readonly name: string
  readonly messages: Message[]
  readonly cut: number
  /** Ids esperados em `pendingCalls`, na ordem. */
  readonly pending: string[]
}

const LENGTH_CASES: readonly LengthCase[] = [
  { name: '[]', messages: [], cut: 0, pending: [] },
  { name: '[S,U]', messages: [system(), user()], cut: 2, pending: [] },
  { name: '[S,U,T]', messages: [system(), user(), textAssistant()], cut: 3, pending: [] },
  { name: '[S,U,A(a)]', messages: [system(), user(), assistant(call('a'))], cut: 2, pending: ['a'] },
  {
    name: '[S,U,A(a),R(a)]',
    messages: [system(), user(), assistant(call('a')), tool('a')],
    cut: 4,
    pending: [],
  },
  {
    name: '[S,U,A(a,b),R(a)]',
    messages: [system(), user(), assistant(call('a'), call('b')), tool('a')],
    cut: 2,
    pending: ['b'],
  },
  {
    name: '[S,U,A(a,b),R(a),R(b)]',
    messages: [system(), user(), assistant(call('a'), call('b')), tool('a'), tool('b')],
    cut: 5,
    pending: [],
  },
  {
    name: '[S,U,A(a,b),R(b),R(a)]',
    messages: [system(), user(), assistant(call('a'), call('b')), tool('b'), tool('a')],
    cut: 5,
    pending: [],
  },
  {
    name: '[S,U,A(a),R(a),U]',
    messages: [system(), user(), assistant(call('a')), tool('a'), user()],
    cut: 5,
    pending: [],
  },
  {
    name: '[S,U,A(a),U,R(a)]',
    messages: [system(), user(), assistant(call('a')), user(), tool('a')],
    cut: 5,
    pending: [],
  },
  {
    name: '[S,U,A(a),R(a),D]',
    messages: [system(), user(), assistant(call('a')), tool('a'), developer()],
    cut: 5,
    pending: [],
  },
  {
    name: '[S,U,A(a),D]',
    messages: [system(), user(), assistant(call('a')), developer()],
    cut: 2,
    pending: ['a'],
  },
  { name: '[S,U,R(x)]', messages: [system(), user(), tool('x')], cut: 2, pending: [] },
  { name: '[R(x)]', messages: [tool('x')], cut: 0, pending: [] },
  {
    name: '[S,U,T,R(x)]',
    messages: [system(), user(), textAssistant(), tool('x')],
    cut: 3,
    pending: [],
  },
  {
    name: '[S,U,A(a),R(x)]',
    messages: [system(), user(), assistant(call('a')), tool('x')],
    cut: 2,
    pending: ['a'],
  },
  {
    name: '[S,U,A(a,b),R(a),R(x)]',
    messages: [system(), user(), assistant(call('a'), call('b')), tool('a'), tool('x')],
    cut: 2,
    pending: ['b'],
  },
  {
    name: '[S,U,A(a),R(a),R(x)]',
    messages: [system(), user(), assistant(call('a')), tool('a'), tool('x')],
    cut: 4,
    pending: [],
  },
  {
    name: '[S,U,A(a),R(a),R(a)]',
    messages: [system(), user(), assistant(call('a')), tool('a'), tool('a')],
    cut: 4,
    pending: [],
  },
  {
    name: '[S,U,A(a,a),R(a)]',
    messages: [system(), user(), assistant(call('a'), call('a')), tool('a')],
    cut: 2,
    pending: [],
  },
  {
    name: '[S,U,A(plugin:x,texto)]',
    messages: [system(), user(), assistant(plugin('x'), { type: 'text', text: 'texto' })],
    cut: 3,
    pending: [],
  },
  {
    name: '[S,U,A(plugin:x,a)]',
    messages: [system(), user(), assistant(plugin('x'), call('a'))],
    cut: 2,
    pending: ['a'],
  },
  {
    name: '[S,U,T,U,A(a)]',
    messages: [system(), user(), textAssistant(), user(), assistant(call('a'))],
    cut: 4,
    pending: ['a'],
  },
  {
    name: '[S,U,A(reasoning,texto,a)]',
    messages: [system(), user(), assistant(reasoning(), { type: 'text', text: 'texto' }, call('a'))],
    cut: 2,
    pending: ['a'],
  },
  {
    name: '[S,U,A(a),R(a),A(b)]',
    messages: [system(), user(), assistant(call('a')), tool('a'), assistant(call('b'))],
    cut: 4,
    pending: ['b'],
  },
  {
    name: '[S,U,A(a),R(a),A(b,c),R(b)]',
    messages: [system(), user(), assistant(call('a')), tool('a'), assistant(call('b'), call('c')), tool('b')],
    cut: 4,
    pending: ['c'],
  },
  {
    name: '[S,D,U,T,S,U]',
    messages: [system(), developer(), user(), textAssistant(), system(), user()],
    cut: 6,
    pending: [],
  },
  {
    name: '[U,A(a),R(a),A(b),R(b),T]',
    messages: [user(), assistant(call('a')), tool('a'), assistant(call('b')), tool('b'), textAssistant()],
    cut: 6,
    pending: [],
  },
]

describe('balancedPrefixLength / balancedPrefix — tabela', () => {
  for (const testCase of LENGTH_CASES) {
    test(testCase.name, () => {
      const result = balancedPrefix(testCase.messages)
      assert.equal(balancedPrefixLength(testCase.messages), testCase.cut)
      assert.equal(result.cut, testCase.cut)
      assert.equal(result.prefix.length, testCase.cut)
      assert.equal(result.droppedTail, testCase.messages.length - testCase.cut)
      assert.deepEqual(result.pendingCalls.map(pending => pending.id), testCase.pending)
      for (const pending of result.pendingCalls) assert.equal(pending.name, 'bash')
      for (let index = 0; index < result.prefix.length; index++) {
        assert.equal(result.prefix[index], testCase.messages[index])
      }
      for (let index = 0; index < result.tail.length; index++) {
        assert.equal(result.tail[index], testCase.messages[result.cut + index])
      }
    })
  }
})

// ---------------------------------------------------------------------------
// Tabela de validateAgainstSerializerRules (17 casos do ROADMAP + extras).
// ---------------------------------------------------------------------------

interface ValidationCase {
  readonly name: string
  readonly messages: Message[]
  /** `false` para o caso sem probe (histórico termina com call pendente). */
  readonly probe: boolean
  /** `0` = ok; senão a linha esperada. */
  readonly line: 0 | 136 | 140 | 142 | 146
}

const VALIDATION_CASES: readonly ValidationCase[] = [
  { name: '[S,U]', messages: [system(), user()], probe: true, line: 0 },
  { name: '[S,U,A(a)]', messages: [system(), user(), assistant(call('a'))], probe: true, line: 142 },
  { name: '[S,U,A(a)] sem probe', messages: [system(), user(), assistant(call('a'))], probe: false, line: 146 },
  { name: '[S,U,R(a)]', messages: [system(), user(), tool('a')], probe: true, line: 140 },
  {
    name: '[S,U,A(a,a),R(a)]',
    messages: [system(), user(), assistant(call('a'), call('a')), tool('a')],
    probe: true,
    line: 136,
  },
  {
    name: '[S,U,A(a,b),R(a)]',
    messages: [system(), user(), assistant(call('a'), call('b')), tool('a')],
    probe: true,
    line: 142,
  },
  {
    name: '[S,U,A(a),R(a)]',
    messages: [system(), user(), assistant(call('a')), tool('a')],
    probe: true,
    line: 0,
  },
  {
    name: '[S,U,A(a),U,R(a)]',
    messages: [system(), user(), assistant(call('a')), user(), tool('a')],
    probe: true,
    line: 0,
  },
  {
    name: '[S,U,A(a),A(b),R(a),R(b)]',
    messages: [system(), user(), assistant(call('a')), assistant(call('b')), tool('a'), tool('b')],
    probe: true,
    line: 0,
  },
  {
    name: '[S,U,A(a),A(b),R(a)]',
    messages: [system(), user(), assistant(call('a')), assistant(call('b')), tool('a')],
    probe: true,
    line: 142,
  },
  {
    name: '[S,U,A(a),R(a),U("")]',
    messages: [system(), user(), assistant(call('a')), tool('a'), user('')],
    probe: true,
    line: 0,
  },
  {
    name: '[S,U,T(""),A(a),R(a)]',
    messages: [system(), user(), textAssistant(''), assistant(call('a')), tool('a')],
    probe: true,
    line: 0,
  },
  {
    name: '[S,U,A(a),D,R(a)]',
    messages: [system(), user(), assistant(call('a')), developer(), tool('a')],
    probe: true,
    line: 0,
  },
  {
    name: '[S,U,R(a),A(a)]',
    messages: [system(), user(), tool('a'), assistant(call('a'))],
    probe: true,
    line: 140,
  },
  {
    name: '[S,U,A(a),R(a),R(a)]',
    messages: [system(), user(), assistant(call('a')), tool('a'), tool('a')],
    probe: true,
    line: 140,
  },
  {
    name: '[S,U,A(a),R(a),A(a),R(a)]',
    messages: [system(), user(), assistant(call('a')), tool('a'), assistant(call('a')), tool('a')],
    probe: true,
    line: 0,
  },
  {
    name: '[S,U,A(a),U,A(b),R(b)]',
    messages: [system(), user(), assistant(call('a')), user(), assistant(call('b')), tool('b')],
    probe: true,
    line: 142,
  },
  // Extras: cobertura dos blocos que o serializador pula/estende (V4 é extensível).
  { name: '[S,U(plugin:y)]', messages: [system(), userWith(plugin('y'))], probe: true, line: 0 },
  { name: '[S,U(reasoning)]', messages: [system(), userWith(reasoning())], probe: true, line: 0 },
  { name: '[S,U(tool-call)]', messages: [system(), userWith(call('c'))], probe: true, line: 0 },
  { name: '[S,U()]', messages: [system(), userWith()], probe: true, line: 0 },
  { name: '[S,U,A(plugin:x)]', messages: [system(), user(), assistant(plugin('x'))], probe: true, line: 0 },
  { name: '[S,U,A(reasoning)]', messages: [system(), user(), assistant(reasoning())], probe: true, line: 0 },
  { name: '[S,U,A()]', messages: [system(), user(), assistant()], probe: true, line: 0 },
  {
    name: '[S,U,A(texto,a),R(a)]',
    messages: [system(), user(), assistant({ type: 'text', text: 'texto' }, call('a')), tool('a')],
    probe: true,
    line: 0,
  },
]

describe('validateAgainstSerializerRules — tabela', () => {
  for (const testCase of VALIDATION_CASES) {
    test(testCase.name, () => {
      const history = testCase.probe ? [...testCase.messages, USER_PROBE] : testCase.messages
      const result = validateAgainstSerializerRules(history)
      if (testCase.line === 0) {
        assertOk(result, testCase.name)
      } else {
        assertFailure(result, testCase.line, testCase.name)
      }
    })
  }
})

// ---------------------------------------------------------------------------
// Tabela de sanitizeClosedOrphansDetailed (11 casos do ROADMAP + extras).
// ---------------------------------------------------------------------------

describe('sanitizeClosedOrphansDetailed — tabela', () => {
  test('histórico íntegro: changed=false e o MESMO array', () => {
    const input = [system(), user(), assistant(call('a')), tool('a'), textAssistant()]
    const result = sanitizeClosedOrphansDetailed(input)
    assert.equal(result.changed, false)
    assert.equal(result.messages, input)
    assert.deepEqual(countsOf(result), { removedCalls: 0, removedResults: 0, droppedAssistants: 0 })
    assert.deepEqual(sanitizeClosedOrphans(input), result.messages)
    assertOk(validateAgainstSerializerRules([...result.messages, USER_PROBE]), 'íntegro')
  })

  test('[S,U,A(a,b),R(a),U,T]: remove a call b, clona SÓ o assistant', () => {
    const systemMessage = system()
    const userMessage = user()
    const assistantMessage = assistant(call('a'), call('b'))
    const resultA = tool('a')
    const userAfter = user()
    const text = textAssistant()
    const input = [systemMessage, userMessage, assistantMessage, resultA, userAfter, text]
    const result = sanitizeClosedOrphansDetailed(input)
    assert.equal(result.changed, true)
    assert.deepEqual(countsOf(result), { removedCalls: 1, removedResults: 0, droppedAssistants: 0 })
    assert.equal(result.messages.length, 6)
    const sanitizedAssistant = result.messages[2]!
    assert.notEqual(sanitizedAssistant, assistantMessage)
    assert.equal(sanitizedAssistant.id, assistantMessage.id)
    assert.deepEqual(sanitizedAssistant.content.map(block => block.type), ['tool-call'])
    assert.equal(result.messages[0], systemMessage)
    assert.equal(result.messages[1], userMessage)
    assert.equal(result.messages[3], resultA)
    assert.equal(result.messages[4], userAfter)
    assert.equal(result.messages[5], text)
    assertOk(validateAgainstSerializerRules([...result.messages, USER_PROBE]), 'clone do assistant')
  })

  test('[S,U,A(a),U,T]: assistant fica sem conteúdo e é descartado', () => {
    const input = [system(), user(), assistant(call('a')), user(), textAssistant()]
    const result = sanitizeClosedOrphansDetailed(input)
    assert.equal(result.changed, true)
    assert.deepEqual(countsOf(result), { removedCalls: 1, removedResults: 0, droppedAssistants: 1 })
    assert.deepEqual(result.messages.map(message => message.role), ['system', 'user', 'user', 'assistant'])
    assertOk(validateAgainstSerializerRules([...result.messages, USER_PROBE]), 'assistant descartado')
  })

  test('[S,U,A(reasoning,a),U,T]: só-reasoning permanece', () => {
    const input = [system(), user(), assistant(reasoning(), call('a')), user(), textAssistant()]
    const result = sanitizeClosedOrphansDetailed(input)
    assert.deepEqual(countsOf(result), { removedCalls: 1, removedResults: 0, droppedAssistants: 0 })
    const sanitizedAssistant = result.messages[2]!
    assert.notEqual(sanitizedAssistant, input[2])
    assert.deepEqual(sanitizedAssistant.content.map(block => block.type), ['reasoning'])
    assertOk(validateAgainstSerializerRules([...result.messages, USER_PROBE]), 'só-reasoning')
  })

  test('[S,U,R(x),T]: tool fora de corrida é removida', () => {
    const input = [system(), user(), tool('x'), textAssistant()]
    const result = sanitizeClosedOrphansDetailed(input)
    assert.equal(result.changed, true)
    assert.deepEqual(countsOf(result), { removedCalls: 0, removedResults: 1, droppedAssistants: 0 })
    assert.deepEqual(result.messages.map(message => message.role), ['system', 'user', 'assistant'])
    assertOk(validateAgainstSerializerRules([...result.messages, USER_PROBE]), 'tool órfã')
  })

  test('[S,U,A(a),R(a),R(a),T]: remove a tool duplicada', () => {
    const input = [system(), user(), assistant(call('a')), tool('a'), tool('a'), textAssistant()]
    const result = sanitizeClosedOrphansDetailed(input)
    assert.equal(result.changed, true)
    assert.deepEqual(countsOf(result), { removedCalls: 0, removedResults: 1, droppedAssistants: 0 })
    assert.equal(result.messages.length, 5)
    assertOk(validateAgainstSerializerRules([...result.messages, USER_PROBE]), 'tool duplicada')
  })

  test('[S,U,A(a,a),R(a)]: remove a call duplicada', () => {
    const input = [system(), user(), assistant(call('a'), call('a')), tool('a')]
    const result = sanitizeClosedOrphansDetailed(input)
    assert.deepEqual(countsOf(result), { removedCalls: 1, removedResults: 0, droppedAssistants: 0 })
    assert.equal(result.messages.length, 4)
    assert.deepEqual(result.messages[2]!.content.map(block => block.type), ['tool-call'])
    assertOk(validateAgainstSerializerRules([...result.messages, USER_PROBE]), 'call duplicada')
  })

  test('[S,U,A(a),R(b)]: remove a call sem resultado E o resultado sem call', () => {
    const input = [system(), user(), assistant(call('a')), tool('b')]
    const result = sanitizeClosedOrphansDetailed(input)
    assert.deepEqual(countsOf(result), { removedCalls: 1, removedResults: 1, droppedAssistants: 1 })
    assert.deepEqual(result.messages.map(message => message.role), ['system', 'user'])
    assertOk(validateAgainstSerializerRules([...result.messages, USER_PROBE]), 'par trocado')
  })

  test('caso #13790: só o órfão `a` sai; um corte à iyllyt ficaria com 2', () => {
    const input = [
      system(),
      user('u1'),
      assistant(call('a')),
      user('u2'),
      assistant(call('b')),
      tool('b'),
      textAssistant(),
    ]
    const result = sanitizeClosedOrphansDetailed(input)
    assert.equal(result.changed, true)
    assert.equal(result.messages.length, 6)
    assert.deepEqual(
      result.messages.map(message => message.role),
      ['system', 'user', 'user', 'assistant', 'tool', 'assistant'],
    )
    assert.deepEqual(countsOf(result), { removedCalls: 1, removedResults: 0, droppedAssistants: 1 })
    assert.equal(result.messages[3], input[4])
    assert.equal(result.messages[4], input[5])
    assertOk(validateAgainstSerializerRules([...result.messages, USER_PROBE]), '#13790')
  })

  test('bloco plugin:* no assistant é preservado', () => {
    const input = [system(), user(), assistant(plugin('x'), call('a')), user(), textAssistant()]
    const result = sanitizeClosedOrphansDetailed(input)
    const sanitizedAssistant = result.messages[2]!
    assert.notEqual(sanitizedAssistant, input[2])
    assert.deepEqual(sanitizedAssistant.content.map(block => block.type), ['plugin:x'])
    assert.deepEqual(countsOf(result), { removedCalls: 1, removedResults: 0, droppedAssistants: 0 })
    assertOk(validateAgainstSerializerRules([...result.messages, USER_PROBE]), 'plugin preservado')
  })

  test('idempotência: sanitize(sanitize(x)) devolve o MESMO array', () => {
    const input = [
      system(),
      user(),
      assistant(call('a'), call('b'), call('b')),
      tool('a'),
      tool('a'),
      tool('b'),
      assistant(reasoning(), call('c')),
      user(),
      textAssistant(),
    ]
    const first = sanitizeClosedOrphansDetailed(input)
    assert.equal(first.changed, true)
    const second = sanitizeClosedOrphansDetailed(first.messages)
    assert.equal(second.changed, false)
    assert.equal(second.messages, first.messages)
    assertOk(validateAgainstSerializerRules([...first.messages, USER_PROBE]), 'idempotência')
  })

  test('entrada congelada em profundidade não é mutada', () => {
    const input = deepFreeze([
      system(),
      user(),
      assistant(call('a'), call('b')),
      tool('a'),
      user(),
      textAssistant(),
    ]) as Message[]
    const snapshot = structuredClone(input)
    const result = sanitizeClosedOrphansDetailed(input)
    assert.equal(result.changed, true)
    assert.notEqual(result.messages, input)
    assert.deepEqual(structuredClone(input), snapshot)
    assertOk(validateAgainstSerializerRules([...result.messages, USER_PROBE]), 'congelada')
  })

  test('assistant já vazio é descartado', () => {
    const input = [system(), user(), assistant(), user(), textAssistant()]
    const result = sanitizeClosedOrphansDetailed(input)
    assert.deepEqual(countsOf(result), { removedCalls: 0, removedResults: 0, droppedAssistants: 1 })
    assert.deepEqual(result.messages.map(message => message.role), ['system', 'user', 'user', 'assistant'])
    assertOk(validateAgainstSerializerRules([...result.messages, USER_PROBE]), 'assistant vazio')
  })
})

// ---------------------------------------------------------------------------
// PRNG de ouro.
// ---------------------------------------------------------------------------

describe('PRNG mulberry32', () => {
  test('vetor de ouro com seed=1', () => {
    const generator = mulberry32(1)
    assert.deepEqual([generator(), generator(), generator(), generator(), generator()], [
      0.6270739405881613,
      0.002735721180215478,
      0.5274470399599522,
      0.9810509674716741,
      0.9683778982143849,
    ])
  })

  test('determinismo: mesma seed ⇒ mesma sequência; seeds diferentes ⇒ sequências diferentes', () => {
    const take = (seed: number): number[] => {
      const generator = mulberry32(seed)
      return [generator(), generator(), generator()]
    }
    assert.deepEqual(take(7), take(7))
    assert.notDeepEqual(take(7), take(8))
  })
})

// ---------------------------------------------------------------------------
// P1 — 1.200 históricos bem-formados (5 estados de cauda, seeds 1..1200).
// ---------------------------------------------------------------------------

describe('P1 — históricos bem-formados', () => {
  test('seeds 1..1200 com os 5 tailKinds', (context) => {
    for (let seed = 1; seed <= 1200; seed++) {
      const tailKind = TAIL_KINDS[(seed - 1) % TAIL_KINDS.length]!
      const label = `seed=${seed} tailKind=${tailKind}`
      const history = genHistory({ seed, tailKind })
      const messages = history.messages
      const cut = balancedPrefixLength(messages)
      const balanced = balancedPrefix(messages)
      // (a) corte esperado por construção.
      assert.equal(cut, history.expectedCut, label)
      // (b) maximalidade: é o MAIOR prefixo válido (força bruta).
      assert.equal(cut, bruteForceMaxPrefix(messages), label)
      // (c) o prefixo + probe passa no validador.
      assertOk(validateAgainstSerializerRules([...balanced.prefix, USER_PROBE]), label)
      // (d) idempotência: o prefixo é inteiro e balanceado.
      assert.equal(balancedPrefixLength(balanced.prefix), balanced.prefix.length, label)
      // (e) referências: prefixo e cauda são exatamente os do histórico.
      for (let index = 0; index < balanced.prefix.length; index++) {
        assert.equal(balanced.prefix[index], messages[index], label)
      }
      for (let index = 0; index < balanced.tail.length; index++) {
        assert.equal(balanced.tail[index], messages[cut + index], label)
      }
      // (f) o prefixo é fechado: saneação é no-op (mesma referência).
      assert.equal(sanitizeClosedOrphans(balanced.prefix), balanced.prefix, label)
      // (g) o histórico inteiro + probe só falha nos tipos com cauda aberta.
      const whole = validateAgainstSerializerRules([...messages, USER_PROBE])
      if (history.tailKind === 'open-no-results' || history.tailKind === 'open-partial') {
        assertFailure(whole, 142, label)
      } else {
        assertOk(whole, label)
      }
    }
    context.diagnostic('P1: 1200 históricos × 5 tailKinds verificados (0 falhas)')
  })
})

// ---------------------------------------------------------------------------
// P2 — 2 × 1.200 históricos corrompidos + 5 × 1.200 prefixos corrompidos.
// ---------------------------------------------------------------------------

describe('P2 — históricos corrompidos', () => {
  test('P2(a) caudas fechadas: saneação do histórico inteiro', (context) => {
    let executions = 0
    for (const tailKind of ['idle', 'in-flight-request'] as const) {
      for (let seed = 1; seed <= 1200; seed++) {
        const label = `seed=${seed} tailKind=${tailKind}`
        const corrupted = corruptHistory(genHistory({ seed, tailKind }), seed * 2 + 1)
        const sanitized = sanitizeClosedOrphansDetailed(corrupted.messages)
        assertOk(validateAgainstSerializerRules([...sanitized.messages, USER_PROBE]), label)
        assert.equal(sanitized.removedCalls + sanitized.removedResults, corrupted.injected, label)
        const again = sanitizeClosedOrphansDetailed(sanitized.messages)
        assert.equal(again.changed, false, label)
        assert.equal(again.messages, sanitized.messages, label)
        const inputIds = new Set(corrupted.messages.map(message => message.id))
        for (const message of sanitized.messages) assert.ok(inputIds.has(message.id), label)
        executions += 1
      }
    }
    context.diagnostic(`P2(a): ${executions} históricos corrompidos saneados (0 falhas)`)
  })

  test('P2(b) 5 tailKinds: corte + saneação do prefixo', (context) => {
    let executions = 0
    for (const tailKind of TAIL_KINDS) {
      for (let seed = 1; seed <= 1200; seed++) {
        const label = `seed=${seed} tailKind=${tailKind}`
        const corrupted = corruptHistory(genHistory({ seed, tailKind }), seed)
        const cut = balancedPrefixLength(corrupted.messages)
        const prefix = corrupted.messages.slice(0, cut)
        assertOk(validateAgainstSerializerRules([...sanitizeClosedOrphans(prefix), USER_PROBE]), label)
        executions += 1
      }
    }
    context.diagnostic(`P2(b): ${executions} prefixos corrompidos saneados (0 falhas)`)
  })
})

// ---------------------------------------------------------------------------
// P3 — complexidade O(k) medida por Proxy (sem varrer o histórico fechado).
// ---------------------------------------------------------------------------

describe('P3 — complexidade', () => {
  test('~100.000 mensagens + cauda de 3: leituras por índice ≤ 4·(k+2)', () => {
    const messages: Message[] = []
    for (let pair = 0; pair < 50_000; pair++) {
      messages.push(user(), textAssistant())
    }
    messages.push(assistant(call('p'), call('q')))
    messages.push(tool('p'), tool('q'), user())
    let reads = 0
    const counted = new Proxy(messages, {
      get(target, property, receiver) {
        if (typeof property === 'string' && /^\d+$/.test(property)) reads += 1
        return Reflect.get(target, property, receiver)
      },
    })
    const cut = balancedPrefixLength(counted)
    assert.equal(cut, messages.length)
    assert.ok(reads <= 4 * (3 + 2), `leituras por índice: ${reads} (limite ${4 * (3 + 2)})`)
  })
})

// ---------------------------------------------------------------------------
// P4 — sopas aleatórias (20.000 seeds): maximalidade condicional e saneação.
// ---------------------------------------------------------------------------

const SOUP_CALL_IDS = ['A', 'B', 'C'] as const

/**
 * Gera uma "sopa" de 0–9 mensagens S/U/D/T/A/R com ids de call em {A,B,C}.
 * `system` só no índice 0 e `developer` só logo após `user` com texto de fio:
 * mantém o serializador real longe de `UNSUPPORTED_CONTENT` (o oráculo de
 * mundo compara TODAS as sopas, sem ignorar nenhuma).
 */
function randomSoup(seed: number): Message[] {
  const rand = mulberry32(seed)
  const length = Math.floor(rand() * 10)
  const soup: Message[] = []
  let lastUserHasText = false
  for (let index = 0; index < length; index++) {
    let kind = 'SUDTAR'[Math.floor(rand() * 6)]!
    if (kind === 'S' && index > 0) kind = 'U'
    if (kind === 'D' && !lastUserHasText) kind = 'T'
    if (kind === 'S') {
      soup.push(system())
      lastUserHasText = false
      continue
    }
    if (kind === 'U') {
      const empty = rand() < 0.3
      soup.push(user(empty ? '' : 'u'))
      lastUserHasText = !empty
      continue
    }
    if (kind === 'D') {
      soup.push(developer())
      lastUserHasText = false
      continue
    }
    if (kind === 'T') {
      soup.push(textAssistant(rand() < 0.5 ? '' : 't'))
      lastUserHasText = false
      continue
    }
    if (kind === 'A') {
      const mode = rand()
      if (mode < 0.15) {
        soup.push(assistant())
      } else if (mode < 0.3) {
        soup.push(assistant(emptyText()))
      } else {
        const blocks: ContentBlock[] = []
        if (rand() < 0.3) blocks.push(reasoning())
        if (rand() < 0.2) blocks.push({ type: 'text', text: 'say' })
        const callCount = 1 + Math.floor(rand() * 3)
        for (let calls = 0; calls < callCount; calls++) {
          blocks.push(call(SOUP_CALL_IDS[Math.floor(rand() * 3)]!))
        }
        soup.push(assistant(...blocks))
      }
      lastUserHasText = false
      continue
    }
    soup.push(tool(SOUP_CALL_IDS[Math.floor(rand() * 3)]!))
    lastUserHasText = false
  }
  return soup
}

describe('P4 — sopas aleatórias', () => {
  test('20.000 seeds: maximalidade condicional + saneação sempre válida', (context) => {
    let maximalityChecked = 0
    for (let seed = 1; seed <= 20_000; seed++) {
      const soup = randomSoup(seed)
      const lastAssistant = soup.findLastIndex(message => message.role === 'assistant')
      const base = lastAssistant < 0 ? [] : soup.slice(0, lastAssistant)
      if (validateAgainstSerializerRules([...base, USER_PROBE]).ok) {
        maximalityChecked += 1
        assert.equal(balancedPrefixLength(soup), bruteForceMaxPrefix(soup), `seed=${seed}`)
      }
      const cut = balancedPrefixLength(soup)
      const sanitized = sanitizeClosedOrphans(soup.slice(0, cut))
      assertOk(validateAgainstSerializerRules([...sanitized, USER_PROBE]), `seed=${seed}`)
    }
    context.diagnostic(`P4: 20.000 sopas; maximalidade verificada em ${maximalityChecked}; 0 falhas`)
  })
})

// ---------------------------------------------------------------------------
// Oráculo de mundo: validador × serialize.ts REAL do checkout do DSH.
// ---------------------------------------------------------------------------

/** Checkout do DSH (o oráculo só roda quando `DSH_CHECKOUT` está definido). */
const CHECKOUT = process.env.DSH_CHECKOUT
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

/** Resultado observado no serializador real. */
type OracleOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly line: 136 | 140 | 142 | 146 }

/** Importa o serializador real; falha nomeando o seam (nunca vira skip). */
async function importOracle(): Promise<OracleModule> {
  assert.notEqual(SERIALIZE_PATH, undefined, 'oráculo sem SERIALIZE_PATH')
  try {
    return (await import(pathToFileURL(SERIALIZE_PATH!).href)) as unknown as OracleModule
  } catch (error) {
    assert.fail(
      `Erro: seam 'deepseek.serialize' mudou — import de ${SERIALIZE_PATH} falhou (${String(error)}) ` +
      '— Solução: releia serialize.ts no checkout e atualize a réplica do F1-02 (F1-09); nunca vire skip',
    )
  }
}

/** Mapeia a mensagem do `LlmError` real (136/140/142/146) para a linha. */
function lineOfSerializedMessage(message: string): 136 | 140 | 142 | 146 | undefined {
  for (const line of [136, 140, 142, 146] as const) {
    if (message === REASON[line]) return line
  }
  return undefined
}

describe('oráculo de mundo (serialize.ts real)', () => {
  test(
    '2.000 sopas: mesmo ok e mesma linha do serializador real',
    { skip: SERIALIZE_PATH === undefined },
    async (context) => {
      const oracle = await importOracle()
      const connection = {
        models: [{ id: 'm', systemPromptUpdate: 'in-history', toolUpdate: 'addition-only' }],
        defaults: {},
        maxTokens: 1000,
      }
      let compared = 0
      let ignored = 0
      for (let seed = 1; seed <= 2000; seed++) {
        const soup = randomSoup(seed)
        const history = [...soup, USER_PROBE]
        const ours = validateAgainstSerializerRules(history)
        let real: OracleOutcome
        try {
          oracle.serialize(
            { provider: 'p', model: 'm', messages: history },
            connection,
            history,
            new Map<string, never>(),
            () => undefined,
          )
          real = { ok: true }
        } catch (error) {
          const failure = error as { code?: unknown, message?: unknown }
          if (failure.code === 'UNSUPPORTED_CONTENT') {
            ignored += 1
            continue
          }
          const message = typeof failure.message === 'string' ? failure.message : ''
          const line = lineOfSerializedMessage(message)
          assert.notEqual(
            line,
            undefined,
            `seed=${seed}: serialize.ts lançou ${String(failure.code)}: ${message} ` +
            '— Solução: seam mudou (F1-09), nunca vire skip',
          )
          real = { ok: false, line: line! }
        }
        compared += 1
        assert.equal(ours.ok, real.ok, `seed=${seed}: ok divergiu do serializador real`)
        if (!ours.ok && !real.ok) assert.equal(ours.line, real.line, `seed=${seed}: linha divergiu`)
      }
      assert.equal(ignored, 0, `sopas ignoradas por UNSUPPORTED_CONTENT: ${ignored} (esperado 0)`)
      assert.ok(compared >= 2000, `sopas comparadas: ${compared} (mínimo 2000)`)
      context.diagnostic(`oráculo de mundo: ${compared} sopas comparadas, 0 divergências, 0 ignoradas`)
    },
  )
})
