/**
 * Testes unitários do `src/host/dsh-compat.ts` (F1-01, T1/T2 do ROADMAP §7.2).
 *
 * Casos U1–U18 do PASSO 2 do ROADMAP F1-01. Os testes de "mundo" (U17 com
 * `DSH_CHECKOUT` e o ramo real de U18) só pulam quando `DSH_CHECKOUT` NÃO está
 * definido: com o checkout presente eles RODAM e falham nomeando o seam.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  detectWebSurface,
  getAgent,
  getCommands,
  getDeepSeekApiExtensions,
  getHomeDir,
  getLlm,
  getSessionLogDeepSeek,
  getSubagents,
  getTurnBoundary,
  headersEqual,
  initDshCompat,
  observeAgentDisposed,
  observeAssistantStream,
  observeSessionEvents,
  probeDsh,
  readDshVersion,
  readSessionSnapshot,
  registerBtwExclusion,
  whenSettled,
} from '../../src/host/dsh-compat.ts'
import type { DshProbe } from '../../src/host/dsh-compat.ts'

/** Raiz do repositório (o `test/unit/` está dois níveis abaixo). */
const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

/** Checkout do DSH (os testes de mundo só pulam quando isto é `undefined`). */
const DSH = process.env['DSH_CHECKOUT']

/** Motivo de skip dos testes de mundo (string vazia = rodar). */
const SKIP_WORLD = DSH === undefined ? 'DSH_CHECKOUT não definido: teste de mundo pulado' : false

type AnyRecord = Record<string, unknown>
type AnyFn = (...args: unknown[]) => unknown

/** Chama `probeDsh` exigindo que ele NÃO lance e devolve o probe. */
function probeNoThrow(ctx: unknown): DshProbe {
  let result: DshProbe | undefined
  assert.doesNotThrow(() => { result = probeDsh(ctx) })
  assert.ok(result !== undefined, 'probeDsh deveria devolver um DshProbe sem lançar')
  return result
}

// ────────────────────────────────────────────────────────────────────────────
// `ctx` falso (T2): get/on/effect/logger + listas de chamadas + emit
// ────────────────────────────────────────────────────────────────────────────

interface FakeCtxOptions {
  llm?: unknown
  agents?: unknown
  subagents?: unknown
  sessionLogDeepSeek?: unknown
  typertGateway?: unknown
  profileContext?: unknown
  commands?: unknown
  webApp?: unknown
  clientModules?: unknown
  deepseekLlmApiExtensions?: unknown
  throwOn?: readonly string[]
}

interface FakeCtx {
  readonly services: Map<string, unknown>
  readonly calls: {
    readonly get: string[]
    readonly on: string[]
    effects: number
    readonly warnings: string[]
    disposerCalls: number
  }
  logger: { warn(line: string): void }
  get(name: string): unknown
  on(name: string, listener: AnyFn): () => void
  effect(execute: () => () => void): () => void
  emit(name: string, ...args: unknown[]): void
  install(name: string, value: unknown): void
  uninstall(name: string): void
  triggerEffect(): void
}

/** Cria um `ctx` falso com serviços injetados, chamadas gravadas e `emit`. */
function fakeCtx(options: FakeCtxOptions = {}): FakeCtx {
  const services = new Map<string, unknown>()
  const names = [
    'llm',
    'agents',
    'subagents',
    'sessionLogDeepSeek',
    'typertGateway',
    'profileContext',
    'commands',
    'webApp',
    'clientModules',
    'deepseekLlmApiExtensions',
  ] as const
  for (const name of names) {
    const value = options[name]
    if (value !== undefined) services.set(name, value)
  }
  const throwOn = new Set(options.throwOn ?? [])
  const calls: FakeCtx['calls'] = { get: [], on: [], effects: 0, warnings: [], disposerCalls: 0 }
  const listeners = new Map<string, { fn: AnyFn, removed: boolean }[]>()
  const effectDisposers: (() => void)[] = []
  const ctx: FakeCtx = {
    services,
    calls,
    logger: { warn: (line: string) => { calls.warnings.push(line) } },
    get(name: string): unknown {
      calls.get.push(name)
      if (throwOn.has(name)) throw new Error(`boom:${name}`)
      return services.get(name)
    },
    on(name: string, listener: AnyFn): () => void {
      calls.on.push(name)
      const entry = { fn: listener, removed: false }
      const bucket = listeners.get(name) ?? []
      bucket.push(entry)
      listeners.set(name, bucket)
      return () => {
        if (entry.removed) return
        entry.removed = true
        calls.disposerCalls += 1
      }
    },
    effect(execute: () => () => void): () => void {
      calls.effects += 1
      const disposer = execute()
      effectDisposers.push(disposer)
      return disposer
    },
    emit(name: string, ...args: unknown[]): void {
      for (const entry of listeners.get(name) ?? []) {
        if (!entry.removed) entry.fn(...args)
      }
    },
    install(name: string, value: unknown): void {
      services.set(name, value)
    },
    uninstall(name: string): void {
      services.delete(name)
    },
    triggerEffect(): void {
      const disposer = effectDisposers[effectDisposers.length - 1]
      disposer?.()
    },
  }
  return ctx
}

// ────────────────────────────────────────────────────────────────────────────
// Serviços falsos
// ────────────────────────────────────────────────────────────────────────────

interface SessionFake {
  readonly session: AnyRecord
  readonly order: string[]
}

interface SessionFakeOptions {
  header?: unknown
  derived?: unknown[]
  toolHistory?: unknown
  missing?: readonly string[]
  throwOn?: 'requestHeader' | 'deriveMessages' | 'toolHistory'
}

/** Sessão falsa que grava a ORDEM das leituras síncronas. */
function fakeSession(options: SessionFakeOptions = {}): SessionFake {
  const order: string[] = []
  const session: AnyRecord = {
    requestHeader(): unknown {
      order.push('requestHeader')
      if (options.throwOn === 'requestHeader') throw new Error('requestHeader boom')
      return options.header
    },
    deriveMessages(): unknown[] {
      order.push('deriveMessages')
      if (options.throwOn === 'deriveMessages') throw new Error('deriveMessages boom')
      return options.derived ?? []
    },
    toolHistory(): unknown {
      order.push('toolHistory')
      if (options.throwOn === 'toolHistory') throw new Error('toolHistory boom')
      return options.toolHistory ?? { tools: [], updates: [] }
    },
  }
  for (const name of options.missing ?? []) delete session[name]
  return { session, order }
}

interface AgentsFakeOptions {
  session?: unknown
  live?: boolean
  turnBoundary?: (session: unknown) => unknown
  omitTurnBoundary?: boolean
  get?: (id: string) => unknown
}

/** Serviço `agents` falso com `get`/`list`/`turnBoundaryOf`. */
function fakeAgents(options: AgentsFakeOptions = {}): AnyRecord {
  const agent = { id: 'session-1', status: 'idle', session: options.session ?? fakeSession().session }
  const agents: AnyRecord = {
    get: options.get ?? ((id: unknown) => (id === 'session-1' ? agent : undefined)),
    list: () => (options.live === false ? [] : [agent]),
  }
  if (options.omitTurnBoundary !== true) {
    agents['turnBoundaryOf'] = options.turnBoundary
      ?? (() => ({ openTurnStartSeq: null, lastStepStartSeq: null, lastStepBoundary: null, lastTurn: 0 }))
  }
  return agents
}

/** Serviço `subagents` falso completo (os 3 membros). */
function fakeSubagents(): AnyRecord {
  return {
    getProvider: () => undefined,
    resolveMaxDepth: () => 3,
    startActivation: async () => ({}),
  }
}

/** Serviço `llm` falso completo (`prepareCall`/`stream` funções). */
function fakeLlm(): AnyRecord {
  return {
    prepareCall: async () => ({ config: {} }),
    stream: () => { throw new Error('stream não deveria ser chamado no probe') },
  }
}

type CompleteServices = Required<Pick<FakeCtxOptions, 'llm' | 'agents' | 'subagents' | 'sessionLogDeepSeek' | 'typertGateway'>>

/** Conjunto COMPLETO de serviços do DSH (sem nada opcional faltando). */
function completeServices(): CompleteServices {
  return {
    llm: fakeLlm(),
    agents: fakeAgents(),
    subagents: fakeSubagents(),
    sessionLogDeepSeek: { registerExclusion: () => async () => {} },
    typertGateway: { gateway: true },
  }
}

// ────────────────────────────────────────────────────────────────────────────
// U1–U7 — probeDsh
// ────────────────────────────────────────────────────────────────────────────

test('U1: ctx completo ⇒ ok, features true, sem problems/warnings', () => {
  const probe = probeDsh(fakeCtx(completeServices()))
  assert.equal(probe.ok, true)
  assert.deepEqual(probe.problems, [])
  assert.deepEqual(probe.warnings, [])
  assert.deepEqual(probe.features, {
    llmPrepareCall: true,
    llmStream: true,
    agentsGet: true,
    agentsList: true,
    turnBoundaryOf: true,
    requestHeader: true,
    deriveMessages: true,
    toolHistory: true,
    subagentsStartActivation: true,
    sessionLogDeepSeek: true,
    typertRemote: true,
  })
})

test('U1b: a versão de \$DSH_INSTALL_DIR é informativa e entra no probe', () => {
  const deps = {
    env: { DSH_INSTALL_DIR: '/fake/dsh/apps/cli' },
    readFile: (path: string): string => {
      assert.equal(path, join('/fake/dsh/apps/cli', 'package.json'))
      return JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.2.3-alpha.3' })
    },
  }
  const probe = probeDsh(fakeCtx(completeServices()), deps)
  assert.equal(probe.ok, true)
  assert.equal(probe.version, '0.2.3-alpha.3')
})

test('U2: cada um dos 5 recursos essenciais ausentes ⇒ ok:false com o código exato', () => {
  const cases: { name: string, ctx: FakeCtx, code: string }[] = [
    { name: 'sem llm', ctx: fakeCtx({ ...completeServices(), llm: undefined }), code: 'service:llm' },
    { name: 'sem llm.prepareCall', ctx: fakeCtx({ ...completeServices(), llm: { stream: fakeLlm()['stream'] } }), code: 'llm.prepareCall' },
    { name: 'sem llm.stream', ctx: fakeCtx({ ...completeServices(), llm: { prepareCall: fakeLlm()['prepareCall'] } }), code: 'llm.stream' },
    { name: 'sem agents', ctx: fakeCtx({ ...completeServices(), agents: undefined }), code: 'service:agents' },
    { name: 'sem agents.get', ctx: fakeCtx({ ...completeServices(), agents: { list: () => [] } }), code: 'agents.get' },
  ]
  for (const entry of cases) {
    const probe = probeDsh(entry.ctx)
    assert.equal(probe.ok, false, `${entry.name}: ok deveria ser false`)
    assert.deepEqual(probe.problems, [entry.code], `${entry.name}: problems`)
  }
})

test('U3: sessão viva sem requestHeader/deriveMessages/toolHistory ⇒ ok:false', () => {
  for (const missing of ['requestHeader', 'deriveMessages', 'toolHistory'] as const) {
    const session = fakeSession({ missing: [missing] })
    const probe = probeDsh(fakeCtx({ ...completeServices(), agents: fakeAgents({ session: session.session }) }))
    assert.equal(probe.ok, false, `${missing}: ok deveria ser false`)
    assert.deepEqual(probe.problems, [`session.${missing}`], `${missing}: problems`)
    assert.equal(probe.features[missing], false, `${missing}: feature`)
  }
})

test("U3b: sem agente vivo ⇒ leituras de sessão 'deferred' e ok:true", () => {
  const probe = probeDsh(fakeCtx({ ...completeServices(), agents: fakeAgents({ live: false }) }))
  assert.equal(probe.ok, true)
  assert.equal(probe.features.requestHeader, 'deferred')
  assert.equal(probe.features.deriveMessages, 'deferred')
  assert.equal(probe.features.toolHistory, 'deferred')
  assert.deepEqual(probe.warnings, [])
})

test('U4: cada recurso opcional ausente ⇒ ok:true + warning correspondente', () => {
  const noSubagents = probeDsh(fakeCtx({ ...completeServices(), subagents: undefined }))
  assert.equal(noSubagents.ok, true)
  assert.deepEqual(noSubagents.warnings, ['subagents.startActivation'])
  assert.equal(noSubagents.features.subagentsStartActivation, false)

  const noSessionLog = probeDsh(fakeCtx({ ...completeServices(), sessionLogDeepSeek: undefined }))
  assert.equal(noSessionLog.ok, true)
  assert.deepEqual(noSessionLog.warnings, ['sessionLogDeepSeek.registerExclusion'])
  assert.equal(noSessionLog.features.sessionLogDeepSeek, false)

  const noTurnBoundary = probeDsh(fakeCtx({
    ...completeServices(),
    agents: fakeAgents({ omitTurnBoundary: true }),
  }))
  assert.equal(noTurnBoundary.ok, true)
  assert.deepEqual(noTurnBoundary.warnings, ['agents.turnBoundaryOf'])
  assert.equal(noTurnBoundary.features.turnBoundaryOf, false)

  const noGateway = probeDsh(fakeCtx({ ...completeServices(), typertGateway: undefined }))
  assert.equal(noGateway.ok, true)
  assert.deepEqual(noGateway.warnings, ['service:typertGateway'])
  assert.equal(noGateway.features.typertRemote, false)
})

test('U5: campos extras nos serviços e parâmetro extra em prepareCall não invalidam', () => {
  const llm = {
    extra: { nested: [1, 'dois'] },
    prepareCall: async (config: unknown, signal: unknown, configure: unknown, fourth: unknown) =>
      ({ config, signal, configure, fourth }),
    stream: (options: unknown, extraToo: unknown) => ({ options, extraToo }),
  }
  const ctx = fakeCtx({
    llm,
    agents: { ...fakeAgents(), extra: 1 },
    subagents: { ...fakeSubagents(), extra: { ok: true } },
    sessionLogDeepSeek: { registerExclusion: () => async () => {}, extra: 'x' },
    typertGateway: { extra: { nested: true } },
  })
  const probe = probeDsh(ctx)
  assert.equal(probe.ok, true)
  assert.deepEqual(probe.problems, [])
  assert.deepEqual(probe.warnings, [])
})

test('U6: ctx.get lançando para llm ⇒ probe-error:llm, sem exceção', () => {
  const probe = probeNoThrow(fakeCtx({ ...completeServices(), throwOn: ['llm'] }))
  assert.equal(probe.ok, false)
  assert.deepEqual(probe.problems, ['probe-error:llm'])
  assert.equal(probe.features.llmPrepareCall, false)
  assert.equal(probe.features.llmStream, false)
})

test('U7: ctx undefined/null/{}/42 ⇒ ok:false, sem exceção', () => {
  for (const ctx of [undefined, null, {}, 42]) {
    const probe = probeNoThrow(ctx)
    assert.equal(probe.ok, false, `${String(ctx)}: ok deveria ser false`)
    assert.deepEqual(probe.problems, ['service:llm', 'service:agents'], `${String(ctx)}: problems`)
    assert.equal(probe.features.requestHeader, 'deferred')
    assert.equal(probe.features.deriveMessages, 'deferred')
    assert.equal(probe.features.toolHistory, 'deferred')
  }
})

// ────────────────────────────────────────────────────────────────────────────
// U8–U11 — getters
// ────────────────────────────────────────────────────────────────────────────

test('U8: getAgent devolve o agente conhecido e undefined nos casos ruins', () => {
  const agent = { id: 'a', status: 'idle', session: {} }
  const ctx = fakeCtx({
    agents: {
      get: (id: string) => (id === 'a' ? agent : undefined),
      list: () => [agent],
    },
  })
  assert.equal(getAgent(ctx, 'a'), agent)
  assert.equal(getAgent(ctx, 'desconhecido'), undefined)
  assert.equal(getAgent(fakeCtx(), 'a'), undefined)
  assert.equal(getAgent(fakeCtx({ agents: {} }), 'a'), undefined)
  assert.equal(getAgent(fakeCtx({ agents: { get: () => { throw new Error('get boom') } } }), 'a'), undefined)
})

test('U9: getSubagents exige os 3 membros, devolve o próprio objeto e preserva this', () => {
  const subagents = {
    marker: 'serviço-real',
    getProvider(this: { marker: string }) { return this.marker },
    resolveMaxDepth(this: { marker: string }) { return 1 },
    startActivation(this: { marker: string }) { return Promise.resolve(this.marker) },
  }
  const got = getSubagents(fakeCtx({ subagents }))
  assert.equal(got, subagents)
  assert.equal((got as unknown as { getProvider(name: string): string }).getProvider('fork'), 'serviço-real')
  assert.equal(getSubagents(fakeCtx({ subagents: { getProvider: () => undefined, resolveMaxDepth: () => 1 } })), undefined)
  assert.equal(getSubagents(fakeCtx()), undefined)
})

test('U10: getHomeDir tem os 3 níveis e trata vazio/só espaços como ausente', () => {
  const homedir = (): string => '/home/teste'
  // 1) profileContext.home vence tudo
  assert.equal(
    getHomeDir(fakeCtx({ profileContext: { home: '/perfil/home' } }), { env: { DSH_HOME: '/env/home' }, homedir }),
    '/perfil/home',
  )
  // 2) profileContext.home vazio/só espaços cai para DSH_HOME
  assert.equal(
    getHomeDir(fakeCtx({ profileContext: { home: '   ' } }), { env: { DSH_HOME: '/env/home' }, homedir }),
    '/env/home',
  )
  // 3) sem profileContext ⇒ DSH_HOME
  assert.equal(getHomeDir(fakeCtx(), { env: { DSH_HOME: '/env/home' }, homedir }), '/env/home')
  // DSH_HOME vazio/só espaços ⇒ homedir/.dsh
  assert.equal(getHomeDir(fakeCtx(), { env: { DSH_HOME: '  ' }, homedir }), join('/home/teste', '.dsh'))
  // getter de profileContext lançando ⇒ cai para DSH_HOME sem lançar
  assert.equal(
    getHomeDir(fakeCtx({ throwOn: ['profileContext'] }), { env: { DSH_HOME: '/env/home' }, homedir }),
    '/env/home',
  )
})

test('U11: readDshVersion lê DSH_INSTALL_DIR e é tolerante a manifesto inválido', () => {
  const valid = (manifest: unknown, env: Record<string, string> = { DSH_INSTALL_DIR: '/dsh/apps/cli' }) =>
    readDshVersion({ env, readFile: () => JSON.stringify(manifest) })
  assert.equal(valid({ name: '@deepseek-ai/dsh', version: '0.2.3-alpha.3' }), '0.2.3-alpha.3')
  assert.equal(valid({ name: 'outro-pacote', version: '9.9.9' }), undefined)
  assert.equal(valid({ name: '@deepseek-ai/dsh', version: '' }), undefined)
  assert.equal(readDshVersion({ env: {}, readFile: () => '{}' }), undefined)
  assert.equal(readDshVersion({ env: { DSH_INSTALL_DIR: '  ' }, readFile: () => '{}' }), undefined)
  assert.equal(
    readDshVersion({ env: { DSH_INSTALL_DIR: '/dsh' }, readFile: () => { throw new Error('ENOENT') } }),
    undefined,
  )
  assert.equal(
    readDshVersion({ env: { DSH_INSTALL_DIR: '/dsh' }, readFile: () => '{ não é json' }),
    undefined,
  )
})

// ────────────────────────────────────────────────────────────────────────────
// U12 — readSessionSnapshot
// ────────────────────────────────────────────────────────────────────────────

test('U12: readSessionSnapshot lê na ordem, de forma síncrona, sem chamar se faltar método', () => {
  const header = { config: { provider: 'p', model: 'm' } }
  const derived = [{ role: 'user' }]
  const toolHistory = { tools: [], updates: [] }
  const fake = fakeSession({ header, derived, toolHistory })
  const result = readSessionSnapshot(fake.session)
  assert.deepEqual(fake.order, ['requestHeader', 'deriveMessages', 'toolHistory'])
  assert.equal(result.ok, true)
  assert.notEqual(result instanceof Promise, true)
  if (result.ok) {
    assert.equal(result.snapshot.header, header)
    assert.deepEqual(result.snapshot.derived, derived)
    assert.equal(result.snapshot.toolHistory, toolHistory)
  }

  // header undefined é válido (o serviço decide btw/no-header)
  const headerless = fakeSession({ header: undefined })
  const noHeader = readSessionSnapshot(headerless.session)
  assert.equal(noHeader.ok, true)
  if (noHeader.ok) assert.equal(noHeader.snapshot.header, undefined)

  // método ausente ⇒ missing, SEM nenhuma chamada
  for (const name of ['requestHeader', 'deriveMessages', 'toolHistory'] as const) {
    const missing = fakeSession({ missing: [name] })
    const outcome = readSessionSnapshot(missing.session)
    assert.equal(outcome.ok, false)
    if (!outcome.ok) assert.deepEqual(outcome.missing, [name])
    assert.deepEqual(missing.order, [], `${name}: nada pode ser chamado`)
  }

  // sessão não-objeto ⇒ os 3 faltando
  const invalid = readSessionSnapshot(undefined)
  assert.equal(invalid.ok, false)
  if (!invalid.ok) assert.deepEqual(invalid.missing, ['requestHeader', 'deriveMessages', 'toolHistory'])

  // método lançando ⇒ { ok:false, missing:[], error }
  const boom = readSessionSnapshot(fakeSession({ throwOn: 'deriveMessages' }).session)
  assert.equal(boom.ok, false)
  if (!boom.ok) {
    assert.deepEqual(boom.missing, [])
    assert.match(String(boom.error), /deriveMessages boom/)
  }
})

// ────────────────────────────────────────────────────────────────────────────
// U13 — observadores
// ────────────────────────────────────────────────────────────────────────────

test('U13: observadores blindam o handler, entregam o payload intacto e têm disposer idempotente', () => {
  const ctx = fakeCtx()
  const seen: unknown[][] = []
  const errors: string[] = []
  const dispose = observeAssistantStream(
    ctx,
    (payload) => {
      seen.push([payload])
      if (payload === 'explode') throw new Error('handler boom')
    },
    (message) => { errors.push(message) },
  )
  assert.deepEqual(ctx.calls.on, ['agent/assistant-stream'])
  const payload = { agent: { id: 'a' }, frame: { type: 'chunk' } }
  assert.doesNotThrow(() => ctx.emit('agent/assistant-stream', payload))
  assert.equal(seen[0]?.[0], payload)
  // handler que lança não propaga no emit e vira diagnóstico
  assert.doesNotThrow(() => ctx.emit('agent/assistant-stream', 'explode'))
  assert.deepEqual(errors, ['handler boom'])
  // disposer idempotente: o do ctx.on é chamado 1×
  dispose()
  dispose()
  assert.equal(ctx.calls.disposerCalls, 1)
  // depois de descartado, o handler não roda mais
  const seenBefore = seen.length
  ctx.emit('agent/assistant-stream', 'depois')
  assert.equal(seen.length, seenBefore)

  // 'session/event' entrega (session, event) intactos
  const sessionCtx = fakeCtx()
  const pairs: unknown[][] = []
  observeSessionEvents(sessionCtx, (session, event) => { pairs.push([session, event]) })
  assert.deepEqual(sessionCtx.calls.on, ['session/event'])
  sessionCtx.emit('session/event', 'sessão', 'evento')
  assert.deepEqual(pairs, [['sessão', 'evento']])

  // 'agent/disposed' entrega o payload
  const disposedCtx = fakeCtx()
  const disposedPayloads: unknown[] = []
  observeAgentDisposed(disposedCtx, (item) => { disposedPayloads.push(item) })
  assert.deepEqual(disposedCtx.calls.on, ['agent/disposed'])
  disposedCtx.emit('agent/disposed', { agent: 'morto' })
  assert.deepEqual(disposedPayloads, [{ agent: 'morto' }])
})

test('U13b: ctx.on ausente/lançando ⇒ disposer vazio + onError; disposer-objeto também é suportado', () => {
  const errors: string[] = []
  const noOn = observeAssistantStream({}, () => {}, (message) => { errors.push(message) })
  assert.equal(typeof noOn, 'function')
  assert.doesNotThrow(() => noOn())
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]), /ctx\.on ausente/)

  const throwing = observeAssistantStream(
    { on: () => { throw new Error('INACTIVE_EFFECT') } },
    () => {},
    (message) => { errors.push(message) },
  )
  assert.doesNotThrow(throwing)
  assert.equal(errors.length, 2)
  assert.match(String(errors[1]), /INACTIVE_EFFECT/)

  // sem onError não pode lançar
  assert.doesNotThrow(() => observeAssistantStream(undefined, () => {}))

  // ctx.on devolvendo um objeto Disposable (não função)
  let disposals = 0
  const disposable = { dispose: () => { disposals += 1 } }
  const dispose = observeAgentDisposed({ on: () => disposable }, () => {})
  dispose()
  dispose()
  assert.equal(disposals, 1)

  // disposer do ctx.on que lança: engolido
  const explode = observeAgentDisposed({ on: () => () => { throw new Error('dispose boom') } }, () => {})
  assert.doesNotThrow(explode)
})

// ────────────────────────────────────────────────────────────────────────────
// U14 — registerBtwExclusion
// ────────────────────────────────────────────────────────────────────────────

test('U14: registerBtwExclusion marca só purpose === btw e engole rejeição do disposer', async () => {
  type ExclusionPredicate = (request: { readonly sessionId?: unknown, readonly purpose?: unknown }) => boolean
  const captured: { predicate?: ExclusionPredicate } = {}
  let disposals = 0
  const service = {
    registerExclusion(pred: ExclusionPredicate): () => Promise<void> {
      captured.predicate = pred
      return async () => { disposals += 1 }
    },
  }
  const registration = registerBtwExclusion(fakeCtx({ sessionLogDeepSeek: service }))
  assert.equal(registration.registered, true)
  assert.equal(captured.predicate?.({ purpose: 'btw' }), true)
  assert.equal(captured.predicate?.({ purpose: 'compaction' }), false)
  assert.equal(captured.predicate?.({}), false)
  assert.equal(captured.predicate?.({ sessionId: 's1', purpose: 'btw' }), true)
  registration.dispose()
  registration.dispose()
  await Promise.resolve()
  assert.equal(disposals, 1)

  // purpose customizado
  const custom: { predicate?: ExclusionPredicate } = {}
  const customService = {
    registerExclusion(pred: ExclusionPredicate): () => Promise<void> {
      custom.predicate = pred
      return async () => {}
    },
  }
  const customRegistration = registerBtwExclusion(fakeCtx({ sessionLogDeepSeek: customService }), 'btw-livre')
  assert.equal(customRegistration.registered, true)
  assert.equal(custom.predicate?.({ purpose: 'btw-livre' }), true)
  assert.equal(custom.predicate?.({ purpose: 'btw' }), false)

  // rejeição do disposer assíncrono é engolida (sem unhandledRejection)
  const rejecting = {
    registerExclusion: () => () => Promise.reject(new Error('rejeitado')),
  }
  const rejectedRegistration = registerBtwExclusion(fakeCtx({ sessionLogDeepSeek: rejecting }))
  assert.equal(rejectedRegistration.registered, true)
  assert.doesNotThrow(() => rejectedRegistration.dispose())
  await Promise.resolve()

  // sem serviço ⇒ registered:false + disposer noop
  const absent = registerBtwExclusion(fakeCtx())
  assert.equal(absent.registered, false)
  assert.doesNotThrow(() => absent.dispose())

  // registerExclusion lançando ⇒ registered:false
  const throwing = registerBtwExclusion(fakeCtx({
    sessionLogDeepSeek: { registerExclusion: () => { throw new Error('registro boom') } },
  }))
  assert.equal(throwing.registered, false)

  // disposer bruto que não é função ⇒ noop
  const weird = registerBtwExclusion(fakeCtx({ sessionLogDeepSeek: { registerExclusion: () => 42 } }))
  assert.doesNotThrow(() => weird.dispose())
})

// ────────────────────────────────────────────────────────────────────────────
// U15 — getTurnBoundary
// ────────────────────────────────────────────────────────────────────────────

test('U15: getTurnBoundary mapeia openTurnStartSeq/lastStepBoundary e tolera ausência', () => {
  const projection = (value: unknown) => () => value
  const session = {} as Parameters<typeof getTurnBoundary>[1]

  assert.deepEqual(
    getTurnBoundary(fakeCtx({ agents: { turnBoundaryOf: projection({ openTurnStartSeq: 7, lastStepBoundary: { kind: 'start', seq: 3 } }) } }), session),
    { turnOpen: true, stepOpen: true },
  )
  assert.deepEqual(
    getTurnBoundary(fakeCtx({ agents: { turnBoundaryOf: projection({ openTurnStartSeq: null, lastStepBoundary: { kind: 'end', seq: 3 } }) } }), session),
    { turnOpen: false, stepOpen: false },
  )
  assert.deepEqual(
    getTurnBoundary(fakeCtx({ agents: { turnBoundaryOf: projection({ openTurnStartSeq: null, lastStepBoundary: null }) } }), session),
    { turnOpen: false, stepOpen: false },
  )
  assert.deepEqual(
    getTurnBoundary(fakeCtx({ agents: { turnBoundaryOf: projection({}) } }), session),
    { turnOpen: false, stepOpen: false },
  )
  // sem turnBoundaryOf / lançando / projeção não-objeto ⇒ undefined
  assert.equal(getTurnBoundary(fakeCtx({ agents: {} }), session), undefined)
  assert.equal(getTurnBoundary(fakeCtx(), session), undefined)
  assert.equal(getTurnBoundary(fakeCtx({ agents: { turnBoundaryOf: () => { throw new Error('projeção boom') } } }), session), undefined)
  assert.equal(getTurnBoundary(fakeCtx({ agents: { turnBoundaryOf: () => 42 } }), session), undefined)
})

// ────────────────────────────────────────────────────────────────────────────
// U16 — invariante de arquitetura (varredura de src/**)
// ────────────────────────────────────────────────────────────────────────────

/** Caminhos permitidos a tocar serviços do DSH (vazio: sem exceções na F1-01). */
const ALLOWED: readonly string[] = []

/** Remove comentários `//` e `/* … *\/` preservando strings e templates. */
function stripComments(source: string): string {
  const chars = Array.from(source)
  let index = 0
  while (index < source.length) {
    const char = source[index]
    if (char === '"' || char === "'" || char === '`') {
      index = skipQuoted(source, index)
      continue
    }
    if (char === '/' && source[index + 1] === '/') {
      while (index < source.length && source[index] !== '\n') {
        chars[index] = ' '
        index += 1
      }
      continue
    }
    if (char === '/' && source[index + 1] === '*') {
      chars[index] = ' '
      chars[index + 1] = ' '
      index += 2
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        if (source[index] !== '\n') chars[index] = ' '
        index += 1
      }
      if (index < source.length) {
        chars[index] = ' '
        if (index + 1 < source.length) chars[index + 1] = ' '
        index += 2
      }
      continue
    }
    index += 1
  }
  return chars.join('')
}

/** Avança de uma string/template até depois do fechamento. */
function skipQuoted(source: string, start: number): number {
  const quote = source[start]
  let index = start + 1
  while (index < source.length) {
    if (source[index] === '\\') {
      index += 2
      continue
    }
    if (source[index] === quote) return index + 1
    index += 1
  }
  return index
}

/** Padrões de acesso proibido a serviços do DSH fora do compat. */
const COMPAT_PATTERNS: readonly RegExp[] = [
  /\bctx\s*\.\s*(llm|agents|subagents|sessions|sessionLogDeepSeek|typertGateway|commands|tools|approval|permissionPresets)\b/g,
  /\.get\(\s*['"](llm|agents|subagents|sessions|sessionLogDeepSeek|typertGateway|commands|tools|approval)['"]/g,
]

interface Violation {
  readonly path: string
  readonly line: number
  readonly match: string
}

/** Encontra acessos proibidos a serviços do DSH em um arquivo (comentários removidos). */
function findCompatViolations(source: string, file: string): Violation[] {
  const clean = stripComments(source)
  const violations: Violation[] = []
  for (const pattern of COMPAT_PATTERNS) {
    for (const match of clean.matchAll(pattern)) {
      const index = match.index ?? 0
      violations.push({ path: file, line: clean.slice(0, index).split('\n').length, match: match[0] })
    }
  }
  return violations
}

/** Lista recursivamente os `.ts` de `src/` (sem symlinks). */
function workspaceSourceFiles(): string[] {
  const files: string[] = []
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = join(directory, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.ts')) files.push(full)
    }
  }
  walk(join(ROOT, 'src'))
  return files
}

test('U16: 0 acessos a serviços do DSH fora de src/host/dsh-compat.ts e src/client/**', () => {
  // auto-teste do scanner: positivos, negativos e comentário ignorado
  assert.equal(findCompatViolations('const x = ctx.llm.prepareCall', 'f.ts').length, 1)
  assert.equal(findCompatViolations('const x = ctx.agents.get(id)', 'f.ts').length, 1)
  assert.equal(findCompatViolations("const x = ctx.get('agents')", 'f.ts').length, 1)
  assert.equal(findCompatViolations('const x = ctx.get("sessionLogDeepSeek")', 'f.ts').length, 1)
  assert.equal(findCompatViolations('const x = ctx.sessions.create()', 'f.ts')[0]?.path, 'f.ts')
  assert.equal(findCompatViolations('const ok = ctx.get(name)', 'f.ts').length, 0)
  assert.equal(findCompatViolations('const ok = ctx.other.client', 'f.ts').length, 0)
  assert.equal(findCompatViolations('// ctx.llm\nconst fine = 1', 'f.ts').length, 0)
  assert.equal(findCompatViolations('/* ctx.agents.get(1) */', 'f.ts').length, 0)
  assert.equal(findCompatViolations('const texto = "sem serviços"', 'f.ts').length, 0)

  const sources = workspaceSourceFiles()
    .map((file) => relative(ROOT, file).split(sep).join('/'))
    .filter((file) => !ALLOWED.includes(file))
    .filter((file) => file !== 'src/host/dsh-compat.ts' && !file.startsWith('src/client/'))
  assert.ok(sources.length >= 4, `varredura deveria cobrir o src/ inteiro (achei ${sources.length})`)
  const violations = sources.flatMap((file) => findCompatViolations(readFileSync(join(ROOT, file), 'utf8'), file))
  assert.deepEqual(
    violations.map((violation) => `${violation.path}:${violation.line}`),
    [],
    'acesso a serviço do DSH fora de src/host/dsh-compat.ts',
  )
  assert.deepEqual(ALLOWED, [], 'sem exceções nesta tarefa: uma tarefa futura as justifica no PR')
})

// ────────────────────────────────────────────────────────────────────────────
// U17 — engines.dsh
// ────────────────────────────────────────────────────────────────────────────

test('U17a: package.json declara engines.dsh como string', () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as AnyRecord
  const engines = manifest['engines'] as AnyRecord
  assert.equal(typeof engines['dsh'], 'string')
})

test('U17b: engines.dsh satisfaz o checkout (includePrerelease) e recusa 0.1.0/99.0.0', { skip: SKIP_WORLD }, () => {
  const checkout = DSH as string
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as AnyRecord
  const range = (manifest['engines'] as AnyRecord)['dsh'] as string
  assert.equal(typeof range, 'string')

  const requireFromAppBoot = createRequire(join(checkout, 'packages/boot/app-boot/package.json'))
  const semver = requireFromAppBoot('semver') as {
    satisfies(version: string, range: string, options?: { includePrerelease?: boolean }): boolean
  }
  const cliManifest = JSON.parse(readFileSync(join(checkout, 'apps/cli/package.json'), 'utf8')) as AnyRecord
  const version = cliManifest['version']
  assert.equal(typeof version, 'string', 'apps/cli/package.json sem version')

  assert.equal(semver.satisfies(version as string, range, { includePrerelease: true }), true, `a versão ${String(version)} deveria satisfazer ${range}`)
  // NÃO fixe versões vizinhas: a F4-04 pode alargar o range (rc.5 + alpha.3).
  assert.equal(semver.satisfies('0.1.0', range, { includePrerelease: true }), false)
  assert.equal(semver.satisfies('99.0.0', range, { includePrerelease: true }), false)
})

// ────────────────────────────────────────────────────────────────────────────
// U18 — headersEqual (réplica estrutural de headerEquals) + mundo
// ────────────────────────────────────────────────────────────────────────────

type HeaderArg = NonNullable<Parameters<typeof headersEqual>[0]>

/** Cria um cabeçalho de época mínimo (config provider/model). */
function makeHeader(overrides: (header: AnyRecord) => void = () => {}): HeaderArg {
  const header: AnyRecord = { config: { provider: 'deepseek-official', model: 'deepseek-flash' } }
  overrides(header)
  return header as unknown as HeaderArg
}

test('U18a: headersEqual replica as regras de igualdade estrutural', () => {
  // undefined × undefined ⇒ verdadeiro; undefined × header ⇒ falso
  assert.equal(headersEqual(undefined, undefined), true)
  assert.equal(headersEqual(undefined, makeHeader()), false)
  assert.equal(headersEqual(makeHeader(), undefined), false)

  // headers iguais (referências distintas) ⇒ verdadeiro
  assert.equal(headersEqual(makeHeader(), makeHeader()), true)

  // cada campo de config derruba a igualdade
  for (const field of ['provider', 'model', 'reasoningEffort', 'temperature', 'maxTokens'] as const) {
    assert.equal(headersEqual(makeHeader(), makeHeader((header) => {
      const config = header['config'] as AnyRecord
      config[field] = field === 'temperature' ? 0.7 : field === 'maxTokens' ? 4096 : 'outro'
    })), false, `campo ${field} deveria derrubar a igualdade`)
  }

  // stop: iguais / diferentes / um ausente
  assert.equal(headersEqual(
    makeHeader((header) => { (header['config'] as AnyRecord)['stop'] = ['STOP'] }),
    makeHeader((header) => { (header['config'] as AnyRecord)['stop'] = ['STOP'] }),
  ), true)
  assert.equal(headersEqual(
    makeHeader((header) => { (header['config'] as AnyRecord)['stop'] = ['STOP'] }),
    makeHeader((header) => { (header['config'] as AnyRecord)['stop'] = ['STOP', 'OUTRO'] }),
  ), false)
  assert.equal(headersEqual(
    makeHeader(),
    makeHeader((header) => { (header['config'] as AnyRecord)['stop'] = ['STOP'] }),
  ), false)

  // adapterDefaults diferentes
  assert.equal(headersEqual(
    makeHeader((header) => { header['adapterDefaults'] = { reasoningEffort: true } }),
    makeHeader((header) => { header['adapterDefaults'] = { reasoningEffort: true } }),
  ), true)
  assert.equal(headersEqual(
    makeHeader((header) => { header['adapterDefaults'] = { reasoningEffort: true } }),
    makeHeader((header) => { header['adapterDefaults'] = { maxTokens: true } }),
  ), false)

  // tools: ausente × [] ⇒ iguais; ordem trocada ⇒ diferentes; schema alterado ⇒ diferente
  const tool = { name: 'a', description: 'd', parameters: { type: 'object' } }
  const otherTool = { name: 'b', description: 'd', parameters: { type: 'object' } }
  assert.equal(headersEqual(makeHeader(), makeHeader((header) => { header['tools'] = [] })), true)
  assert.equal(headersEqual(
    makeHeader((header) => { header['tools'] = [tool, otherTool] }),
    makeHeader((header) => { header['tools'] = [otherTool, tool] }),
  ), false)
  assert.equal(headersEqual(
    makeHeader((header) => { header['tools'] = [structuredClone(tool)] }),
    makeHeader((header) => { header['tools'] = [tool] }),
  ), true)
  assert.equal(headersEqual(
    makeHeader((header) => { header['tools'] = [structuredClone(tool)] }),
    makeHeader((header) => { header['tools'] = [{ ...structuredClone(tool), description: 'mudou' }] }),
  ), false)
  assert.equal(headersEqual(
    makeHeader((header) => { header['tools'] = [tool] }),
    makeHeader((header) => { header['tools'] = [tool, otherTool] }),
  ), false)
})

/** PRNG determinístico (mulberry32) — sem `Math.random` (ROADMAP §7.1). */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

/** Sorteia um elemento (determinístico). */
function pick<T>(rand: () => number, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)] as T
}

/** Inteiro em [min, max] (determinístico). */
function randInt(rand: () => number, min: number, max: number): number {
  return min + Math.floor(rand() * (max - min + 1))
}

/** Tool schema aleatório (estrutura JSON pequena). */
function randomTool(rand: () => number, index: number): AnyRecord {
  return {
    name: `tool_${index}`,
    description: `descrição ${randInt(rand, 0, 3)}`,
    parameters: {
      type: 'object',
      properties: { [pick(rand, ['a', 'b', 'c'])]: { type: pick(rand, ['string', 'number']) } },
    },
  }
}

/** Cabeçalho de época aleatório (config + adapterDefaults + tools). */
function randomHeader(rand: () => number): AnyRecord {
  const config: AnyRecord = {
    provider: pick(rand, ['deepseek-official', 'scripted', 'outro']),
    model: pick(rand, ['deepseek-flash', 'deepseek-v4-pro']),
  }
  if (rand() < 0.5) config['reasoningEffort'] = pick(rand, ['low', 'medium', 'high'])
  if (rand() < 0.5) config['temperature'] = pick(rand, [0, 0.5, 1])
  if (rand() < 0.5) config['maxTokens'] = pick(rand, [1000, 4096, 256000])
  if (rand() < 0.5) config['stop'] = pick(rand, [['STOP'], ['a', 'b'], []])
  const header: AnyRecord = { config }
  if (rand() < 0.5) {
    const adapterDefaults: AnyRecord = {}
    if (rand() < 0.5) adapterDefaults['reasoningEffort'] = true
    if (rand() < 0.5) adapterDefaults['maxTokens'] = true
    header['adapterDefaults'] = adapterDefaults
  }
  if (rand() < 0.7) {
    header['tools'] = Array.from({ length: randInt(rand, 0, 3) }, (_, index) => randomTool(rand, index))
  }
  return header
}

/** Clona um cabeçalho via JSON (mesmo domínio de dados do DSH). */
function cloneHeader(header: AnyRecord): AnyRecord {
  return JSON.parse(JSON.stringify(header)) as AnyRecord
}

/** Muta UM aspecto do cabeçalho (para exercitar as regras de desigualdade). */
function mutateHeader(base: AnyRecord, rand: () => number): AnyRecord {
  const copy = cloneHeader(base)
  const config = copy['config'] as AnyRecord
  switch (randInt(rand, 0, 8)) {
    case 0:
      config['provider'] = `${String(config['provider'])}-x`
      break
    case 1:
      config['model'] = `${String(config['model'])}-x`
      break
    case 2:
      if (config['reasoningEffort'] === undefined) config['reasoningEffort'] = 'low'
      else delete config['reasoningEffort']
      break
    case 3:
      if (config['temperature'] === undefined) config['temperature'] = 0.3
      else delete config['temperature']
      break
    case 4:
      if (config['maxTokens'] === undefined) config['maxTokens'] = 2048
      else delete config['maxTokens']
      break
    case 5:
      if (config['stop'] === undefined) config['stop'] = ['STOP']
      else delete config['stop']
      break
    case 6:
      if (copy['adapterDefaults'] === undefined) copy['adapterDefaults'] = { reasoningEffort: true }
      else delete copy['adapterDefaults']
      break
    case 7: {
      const tools = copy['tools']
      if (!Array.isArray(tools) || tools.length < 2) {
        if (Array.isArray(tools)) tools.push(randomTool(rand, 9))
        else copy['tools'] = [randomTool(rand, 9)]
      } else {
        tools.reverse()
      }
      break
    }
    default: {
      const tools = copy['tools']
      if (Array.isArray(tools) && tools.length > 0) {
        const first = tools[0] as AnyRecord
        first['description'] = `${String(first['description'])}-mudou`
      } else {
        copy['tools'] = [randomTool(rand, 0)]
      }
      break
    }
  }
  return copy
}

/**
 * Carrega o `headerEquals` REAL do checkout (require do pacote `session`;
 * fallback `import()` do `lib/`), falhando pelo NOME do seam se indisponível.
 */
async function loadRealHeaderEquals(checkout: string): Promise<{ headerEquals(a: unknown, b: unknown): boolean }> {
  const sessionLib = join(checkout, 'packages/core/session/lib/index.js')
  try {
    const requireFromSession = createRequire(join(checkout, 'packages/core/session/package.json'))
    const required = requireFromSession('./lib/index.js') as { headerEquals?: unknown }
    if (typeof required.headerEquals === 'function') {
      return required as { headerEquals(a: unknown, b: unknown): boolean }
    }
  } catch {
    /* cai para o import() do lib/ abaixo */
  }
  try {
    const imported = await import(pathToFileURL(sessionLib).href) as { headerEquals?: unknown }
    if (typeof imported.headerEquals === 'function') {
      return imported as { headerEquals(a: unknown, b: unknown): boolean }
    }
  } catch (error) {
    assert.fail(
      `Erro: seam session.headerEquals não importável do checkout (${checkout}): ${String(error)} — `
      + 'Solução: rode "pnpm run build" no checkout do DSH',
    )
  }
  assert.fail(
    `Erro: seam session.headerEquals ausente no lib/ do checkout (${checkout}) — `
    + 'Solução: rode "pnpm run build" no checkout do DSH',
  )
}

test('U18b (mundo): headersEqual bate com o headerEquals REAL em 500 pares', { skip: SKIP_WORLD }, async () => {
  const checkout = DSH as string
  const real = await loadRealHeaderEquals(checkout)
  assert.equal(typeof real.headerEquals, 'function', 'seam session.headerEquals ausente no lib/ do checkout')

  const rand = mulberry32(0xC0FFEE)
  let equalPairs = 0
  let differentPairs = 0
  for (let index = 0; index < 500; index += 1) {
    const base = randomHeader(rand)
    const candidate = rand() < 0.3 ? cloneHeader(base) : mutateHeader(base, rand)
    const ours = headersEqual(base as unknown as HeaderArg, candidate as unknown as HeaderArg)
    const theirs = real.headerEquals(base, candidate)
    assert.equal(ours, theirs, `par #${index}: réplica ${String(ours)} × real ${String(theirs)}\n${JSON.stringify({ base, candidate })}`)
    if (theirs) equalPairs += 1
    else differentPairs += 1
  }
  assert.ok(equalPairs > 0, 'a amostra precisa ter pares iguais')
  assert.ok(differentPairs > 0, 'a amostra precisa ter pares diferentes')
})

// ────────────────────────────────────────────────────────────────────────────
// U19–U21 — seams da superfície não-web (F4-01): commands, webApp e loader
// ────────────────────────────────────────────────────────────────────────────

test('U19: getCommands devolve o serviço só com register função e tolera ausência/getter hostil', () => {
  const commands = {
    register: () => () => {},
    list: () => [],
  }
  assert.equal(getCommands(fakeCtx({ commands })), commands)
  assert.equal(getCommands(fakeCtx()), undefined)
  assert.equal(getCommands(fakeCtx({ commands: {} })), undefined)
  assert.equal(getCommands(fakeCtx({ commands: { list: () => [] } })), undefined)
  // getter que lança: ausente, nunca propaga
  assert.doesNotThrow(() => getCommands(fakeCtx({ throwOn: ['commands'] })))
  assert.equal(getCommands(fakeCtx({ throwOn: ['commands'] })), undefined)
  assert.equal(getCommands(undefined), undefined)
})

test('U20: detectWebSurface lista webApp/clientModules na ordem e trata getter hostil como ausente', () => {
  assert.deepEqual(detectWebSurface(fakeCtx()), { present: false, via: [] })
  assert.deepEqual(detectWebSurface(fakeCtx({ webApp: { getAdvertisedUrl: () => 'http://x' } })), {
    present: true,
    via: ['webApp'],
  })
  assert.deepEqual(detectWebSurface(fakeCtx({ clientModules: {} })), { present: true, via: ['clientModules'] })
  assert.deepEqual(
    detectWebSurface(fakeCtx({ webApp: {}, clientModules: {} })),
    { present: true, via: ['webApp', 'clientModules'] },
  )
  // getter que lança conta como ausente (nunca lança)
  assert.deepEqual(detectWebSurface(fakeCtx({ throwOn: ['webApp', 'clientModules'] })), { present: false, via: [] })
  assert.doesNotThrow(() => detectWebSurface(undefined))
})

test('U21: whenSettled espera loader.await(), resolve sem loader e engole rejeição', async () => {
  // sem loader: resolve já
  await assert.doesNotReject(whenSettled(fakeCtx()))
  await assert.doesNotReject(whenSettled(undefined))

  // com loader: espera a promessa pendente e chama await() uma vez
  let calls = 0
  let release: () => void = () => {}
  const settled = new Promise<void>((resolve) => { release = resolve })
  const ctx = fakeCtx()
  ctx.install('loader', {
    await: () => {
      calls += 1
      return settled
    },
  })
  let done = false
  const waiting = whenSettled(ctx).then(() => { done = true })
  await Promise.resolve()
  assert.equal(calls, 1)
  assert.equal(done, false, 'while pending the tree is not settled')
  release()
  await waiting
  assert.equal(done, true)

  // loader.await() que rejeita é engolido
  const rejecting = fakeCtx()
  rejecting.install('loader', { await: () => Promise.reject(new Error('loader boom')) })
  await assert.doesNotReject(whenSettled(rejecting))

  // loader.await lançando de forma SÍNCRONA também é engolido
  const throwing = fakeCtx()
  throwing.install('loader', { await: () => { throw new Error('await boom') } })
  await assert.doesNotReject(whenSettled(throwing))

  // loader sem await: resolve (não é um loader utilizável)
  const noAwait = fakeCtx()
  noAwait.install('loader', {})
  await assert.doesNotReject(whenSettled(noAwait))

  // ctx.get('loader') lançando: resolve sem lançar
  await assert.doesNotReject(whenSettled(fakeCtx({ throwOn: ['loader'] })))
})

test('U22 (F4-02): getDeepSeekApiExtensions devolve o serviço só com register e tolera hostilidade', () => {
  const extensions = { register: () => () => {} }
  assert.equal(getDeepSeekApiExtensions(fakeCtx({ deepseekLlmApiExtensions: extensions })), extensions)
  // Ausente / sem register / getter que lança ⇒ undefined (sem exceção).
  assert.equal(getDeepSeekApiExtensions(fakeCtx()), undefined)
  assert.equal(getDeepSeekApiExtensions(fakeCtx({ deepseekLlmApiExtensions: {} })), undefined)
  assert.equal(getDeepSeekApiExtensions(fakeCtx({ deepseekLlmApiExtensions: { prepare: () => undefined } })), undefined)
  assert.equal(getDeepSeekApiExtensions(fakeCtx({ throwOn: ['deepseekLlmApiExtensions'] })), undefined)
  assert.doesNotThrow(() => getDeepSeekApiExtensions(undefined))
  assert.equal(getDeepSeekApiExtensions(null), undefined)
})
