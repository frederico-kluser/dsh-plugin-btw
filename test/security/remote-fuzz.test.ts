/**
 * S9 — *Fuzz* adversarial do Remote/serviço (F5-04/T6; N2/N5).
 *
 * 2.000 entradas semeadas (`SECURITY_SEED = 0xB7B7`) contra os métodos do
 * Remote chamados DIRETO no serviço: `null`, números (`NaN`/`Infinity`),
 * arrays, objetos com `__proto__`/`constructor`/`toString`, strings de 1 MiB,
 * unicode e caracteres de controle.
 *
 * Oráculos: `ask` (gerador do núcleo) SEMPRE termina num chunk `error` `btw/*`
 * e nunca lança; os métodos unários só rejeitam com `RemoteError` `btw/*`/
 * `gateway/*`; geradores terminam (sem *hang*); `Object.keys(Object.prototype)`
 * fica inalterado (sem *prototype pollution*) e 0 `unhandledRejection`.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BtwCore } from '../../src/host/service.ts'
import type { BtwCorePort, BtwPromotePort, BtwRemoteApi, BtwRemoteDeps, BtwThreadPort } from '../../src/host/remote.ts'
import { BTW_ERROR_CODES } from '../../src/shared/wire.ts'
import type { BtwChunk, BtwErrorCode, BtwExchange } from '../../src/shared/wire.ts'
import type { BtwErrorDetails } from '../../src/shared/errors.ts'
import { createPrng } from '../helpers/prng.ts'
import { SECURITY_SEED } from './_support/gen-corpus.ts'

/** Seed impressa no relatório. */
const SEED = SECURITY_SEED

/** PRNG determinístico. */
const random = createPrng(SEED)

/** Códigos de fio aceitos como recusa (nunca "sucesso"/exceção crua). */
const ERROR_CODES: ReadonlySet<string> = new Set(BTW_ERROR_CODES)

/** Objetos hostis clássicos (prototype pollution / coerção). */
function hostileObjects(): readonly unknown[] {
  const proto = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}') as unknown
  return [
    null,
    undefined,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    0,
    -1,
    1.5,
    true,
    false,
    [],
    [1, 2, 3],
    [{ a: 1 }],
    {},
    { toString: () => 'str' },
    { valueOf: () => 1 },
    proto,
    { constructor: 'x' },
    { __proto__: null },
    new Date(0),
    Symbol('s'),
    () => 'fn',
  ]
}

/** Strings hostis de todos os tamanhos/invisíveis. */
function hostileStrings(): readonly string[] {
  return [
    '',
    ' ',
    '\n\t ',
    '../../etc/passwd',
    '..%2f..%2fx',
    'sessao\u0000nula',
    '\u200b\u202e\ufeff',
    '😀🧪',
    'x'.repeat(65_536),
    'x'.repeat(1024 * 1024),
    '<script>alert(1)</script>',
    '{".__proto__": {"polluted": true}}',
    'constructor',
    '__proto__',
    'toString',
  ]
}

/** Todas as entradas semeadas (objetos + strings). */
function allInputs(): readonly unknown[] {
  return [...hostileObjects(), ...hostileStrings()]
}

/** Entrada aleatória (determinística). */
function randomInput(): unknown {
  const inputs = allInputs()
  if (random.bool(0.5)) return inputs[random.int(inputs.length)]
  // Strings sintéticas aleatórias (incluindo unicode/controle).
  const alphabet = ['a', '<', '>', '/', '\\', '\u0000', '\u200b', '\u202e', '😀', '=', '?', '&', '__proto__']
  const length = random.int(64)
  let value = ''
  for (let index = 0; index < length; index += 1) value += random.pick(alphabet)
  return value
}

/** Contexto falso do núcleo (só `agents`/`llm`); nenhuma sessão fofa conhecida. */
const fakeCtx = {
  get(name: string): unknown {
    if (name === 'agents') {
      return {
        get: () => undefined,
        list: () => [],
        turnBoundaryOf: () => ({ openTurnStartSeq: null, lastStepStartSeq: null, lastStepBoundary: null, lastTurn: 0 }),
      }
    }
    if (name === 'llm') {
      return {
        prepareCall: async (): Promise<never> => { throw new Error('não deveria preparar') },
        stream: async function* (): AsyncGenerator<never> { throw new Error('não deveria streamar') },
      }
    }
    return undefined
  },
  effect: () => () => {},
} as unknown as ConstructorParameters<typeof BtwCore>[0]

/** Chunk terminal de um gerador (com teto de iterações). */
async function terminalOf(gen: AsyncGenerator<BtwChunk, void, void>): Promise<BtwChunk> {
  let last: BtwChunk | undefined
  let iterations = 0
  for await (const chunk of gen) {
    last = chunk
    iterations += 1
    assert.ok(iterations <= 100, 'gerador do ask não pode ser infinito')
  }
  assert.ok(last !== undefined, 'o gerador do ask sempre emite um terminal')
  return last
}

/** Erro estrutural do Remote falso (cross-realm). */
class FakeRemoteError extends Error {
  readonly code: string
  readonly details: BtwErrorDetails
  constructor(code: string, message: string, details: BtwErrorDetails) {
    super(message)
    this.name = 'RemoteError'
    this.code = code
    this.details = details
  }
}

/** Núcleo falso do Remote (não é usado com entradas válidas). */
const fakeCore: BtwCorePort = {
  ask: async function* (): AsyncGenerator<BtwChunk, void, void> {
    yield { kind: 'error', code: 'btw/invalid-request', message: 'unknown session', retryable: false }
  },
  isBusy: () => false,
  compat: 'ok',
  config: { enabled: true, persistence: 'memory' },
}

/** Thread falso. */
const fakeThread: BtwThreadPort = {
  list: (): readonly BtwExchange[] => [],
  clear: (): void => {},
}

/** Promoção falsa. */
const fakePromote: BtwPromotePort = {
  promote: async (sessionId: string, exchangeId: string) => ({ childId: `c-${sessionId}-${exchangeId}`, name: 'btw' }),
}

/** Cria a API do Remote. */
async function makeApi(): Promise<BtwRemoteApi> {
  const module = await import('../../src/host/remote.ts')
  const deps: BtwRemoteDeps = {
    core: fakeCore,
    thread: fakeThread,
    promote: fakePromote,
    fail: (code: BtwErrorCode, message: string, details: BtwErrorDetails): never => {
      throw new FakeRemoteError(code, message, details)
    },
    log: () => {},
  }
  return module.createBtwRemoteApi(deps)
}

/** Executa e devolve a rejeição (ou `undefined` se resolveu). */
async function captureRejection(run: () => unknown): Promise<FakeRemoteError | undefined> {
  try {
    await run()
    return undefined
  } catch (error) {
    assert.equal((error as { name?: string }).name, 'RemoteError', `falha crua (não RemoteError): ${String(error)}`)
    return error as FakeRemoteError
  }
}

test(`S9-fuzz: 2.000 entradas semeadas contra ask/list/clear/promote/status (seed 0x${SEED.toString(16)})`, async (t) => {
  assert.equal(SEED, 0xb7b7)
  const prototypeBefore = Object.keys(Object.prototype).sort()
  const core = new BtwCore(fakeCtx, {}, {})
  const api = await makeApi()
  const unhandled: unknown[] = []
  const onUnhandled = (reason: unknown): void => { unhandled.push(reason) }
  process.on('unhandledRejection', onUnhandled)
  let askCases = 0
  let unaryCases = 0
  try {
    for (let index = 0; index < 2_000; index += 1) {
      const kind = index % 5
      if (kind === 0) {
        // ask (gerador do núcleo): termina em error btw/* e NUNCA lança.
        const sessionId = randomInput()
        const question = randomInput()
        let terminal: BtwChunk
        try {
          terminal = await terminalOf(core.ask(sessionId as never, question as never))
        } catch (error) {
          assert.fail(`ask lançou (entrada #${index}): ${String(error)}`)
        }
        assert.equal(terminal.kind, 'error', `ask #${index} deve terminar em error`)
        assert.ok(ERROR_CODES.has((terminal as { code?: string }).code ?? ''), `ask #${index}: código de fio btw/*`)
        askCases += 1
        continue
      }
      const sessionId = randomInput()
      const exchangeId = randomInput()
      let failure: FakeRemoteError | undefined
      if (kind === 1) failure = await captureRejection(() => api.list(sessionId as never))
      else if (kind === 2) failure = await captureRejection(() => api.clear(sessionId as never))
      else if (kind === 3) failure = await captureRejection(() => api.status(sessionId as never))
      else failure = await captureRejection(() => api.promote(sessionId as never, exchangeId as never))
      if (failure !== undefined) {
        assert.match(failure.code, /^(?:btw|gateway)\//u, `método unário: código de fio (${failure.code})`)
      }
      unaryCases += 1
    }
    // 0 unhandledRejection: drena a fila de microtarefas e confere.
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.deepEqual(unhandled, [], '0 unhandledRejection durante o fuzz')
    // Sem prototype pollution: o protótipo global não ganhou chaves.
    assert.deepEqual(Object.keys(Object.prototype).sort(), prototypeBefore, 'Object.prototype inalterado')
    assert.equal(({} as Record<string, unknown>)['polluted'], undefined, 'sem poluição global')
    assert.equal(({ constructor: 'x' } as Record<string, unknown>)['polluted'], undefined)
  } finally {
    process.removeListener('unhandledRejection', onUnhandled)
  }
  assert.equal(askCases, 400, '400 casos de ask')
  assert.equal(unaryCases, 1_600, '1.600 casos unários')
  t.diagnostic(`S9 fuzz: ask=${askCases} unary=${unaryCases} seed=0x${SEED.toString(16)}`)
})

test('S9-watch: watch com entradas hostis sempre termina (nunca hang) e sem exceção crua', async () => {
  const api = await makeApi()
  for (const input of allInputs()) {
    const signal = new AbortController().signal
    const chunks: BtwChunk[] = []
    let iterations = 0
    for await (const chunk of api.watch(input as never, input as never, signal)) {
      chunks.push(chunk)
      iterations += 1
      assert.ok(iterations <= 10, 'watch hostil termina rápido')
    }
    assert.ok(chunks.length >= 1, 'watch hostil sempre emite um terminal')
    const terminal = chunks.at(-1)
    assert.equal(terminal?.kind, 'error')
    assert.ok(ERROR_CODES.has((terminal as { code?: string }).code ?? ''))
  }
})

test('S9-grammar: start com request hostil rejeita como RemoteError btw/* sem preparar o núcleo', async () => {
  const api = await makeApi()
  for (const input of allInputs()) {
    let started = false
    const failure = await captureRejection(async () => {
      started = true
      await api.start(input as never, input as never)
    })
    assert.equal(started, true)
    assert.ok(failure !== undefined, 'start hostil precisa rejeitar')
    assert.match(failure.code, /^btw\//u)
    assert.equal((failure as { message?: string }).message?.includes('core-threw'), false)
  }
})
