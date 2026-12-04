/**
 * Host compositions for the test kit: a LIGHT one (real `LlmRuntime`,
 * `SessionStore` and `SessionProjectionRegistry` + a scripted adapter + a fake
 * `agents` service) and a REAL one (real `AgentLoop`, real DeepSeek adapter
 * against `llm-mock-server`, real `session-log-deepseek` /
 * `session-checkpoint-policy` / `session-persistence-jsonl`).
 *
 * API (fixed by ROADMAP F1-06):
 *   composeLight(o?)  Promise<LightComposition>
 *   composeReal(o)    Promise<RealComposition>
 *   both: { dsh, ctx, mountService(factory, { inject? }), close() }
 *
 * Hygiene rules (criterion 7): both compositions install a temporary
 * `DSH_HOME` and the FICTIONAL key `mock-key-btw-test`, provide a
 * `launchEnvironment` snapshot carrying that key (so an exported canary never
 * reaches the mock) and restore everything on `close()`. Nothing here talks to
 * the network: the mock server binds `127.0.0.1:0`.
 */

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock, LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { type BuilderOptions, sessionBuilder, type SessionBuilder } from './session-builder.ts'
import { createScriptedAdapter, type ScriptedAdapterHandle, type ScriptedAdapterOptions } from './scripted-adapter.ts'
import { installStreamRouter, type StreamRouterHandle } from './stream-router.ts'
import { type Dsh, type DshLib, loadDsh, pluginOf } from './dsh-loader.ts'
import { eventsOf } from './diff-session.ts'

/** Fictional API key: the mock server rejects anything else with HTTP 401. */
export const MOCK_API_KEY = 'mock-key-btw-test'

/** Provider route registered by `llm-deepseek-api-key`. */
const PROVIDER = 'deepseek-official'

/** Libraries the light composition needs. */
const LIGHT_LIBS: readonly DshLib[] = ['cordis', 'llm', 'session', 'sessionProjection', 'launchEnvironment']

/** Libraries the real composition needs (every plugin it mounts). */
const REAL_LIBS: readonly DshLib[] = [
  'cordis', 'llm', 'session', 'sessionProjection', 'agent', 'agentLoop', 'tools',
  'toolRegistryNative', 'systemPrompt', 'agentLoopTestkit', 'llmMockServer', 'deepseekAuth',
  'llmDeepseekApiKey', 'deepseekExtensions', 'sessionLogDeepseek', 'sessionCheckpointPolicy',
  'sessionPersistenceJsonl', 'launchEnvironment', 'toolTestkit',
]

/** Mock-server behaviors used by the kit (names of the checkout's `MOCK_LLM_BEHAVIORS`). */
export type MockLlmBehavior =
  | 'connection_reset' | 'stream_disconnect' | 'empty' | 'empty_body' | 'stream_eof' | 'partial_eof'
  | 'partial_disconnect' | 'stall' | 'malformed_json' | 'malformed_event' | 'wrong_content_type'
  | 'rate_limit' | 'server_error' | 'service_unavailable' | 'auth_error' | 'invalid_request'
  | 'context_overflow' | 'quota_exceeded' | 'success' | 'reasoning_success' | 'tool_call_success'
  | 'max_tokens' | 'slow_success' | 'random'

/** Structural view of one captured mock request. */
export interface MockRequestRecord {
  readonly attempt: number
  readonly behavior: string
  readonly headers: Readonly<Record<string, unknown>>
  readonly body: unknown
  readonly chunksSent: number
  readonly outcome?: string
}

/** Structural view of the running mock server (a `MockLlmServer` satisfies it). */
export interface MockServer {
  readonly baseURL: string
  readonly port: number
  readonly randomSeed: number
  readonly requests: readonly MockRequestRecord[]
  close(): Promise<void>
}

/** Structural view of a real DSH `Agent`. */
export interface CompositionAgent {
  readonly id: unknown
  readonly session: Session
  readonly status: string
  followup(message: unknown): void
  whenIdle(): Promise<void>
}

/** Tool counters — the fake `agents` service proves the `/btw` path never calls them. */
export interface AgentAttempts {
  followup: number
  steer: number
  inject: number
  send: number
  cancel: number
}

/** Structural view of the fake `agents` service (satisfies the F1-01 `probeDsh`). */
export interface FakeAgent {
  readonly id: string
  readonly session: Session
  readonly status: 'idle' | 'running'
  readonly attempts: AgentAttempts
  setStatus(status: 'idle' | 'running'): void
  followup(message?: unknown): never
  steer(message?: unknown): never
  inject(message?: unknown): never
  send(message?: unknown): never
  cancel(): never
}

/** Structural view of the fake `agents` SERVICE (what `ctx.get('agents')` returns). */
export interface FakeAgentService {
  readonly attempts: AgentAttempts
  get(id: unknown): FakeAgent | undefined
  list(): FakeAgent[]
  turnBoundaryOf(session: Session): {
    readonly openTurnStartSeq: number | null
    readonly lastStepStartSeq: number | null
    readonly lastStepBoundary: { readonly kind: 'start' | 'end'; readonly seq: number } | null
    readonly lastTurn: number
  }
  registerSession(session: Session): FakeAgent
}

/** Minimal structural view of the Cordis context operations the kit performs. */
interface MountSurface {
  plugin(plugin: unknown, config?: unknown): PromiseLike<unknown>
  provide(name: string, value?: unknown): () => void
  on(name: string, listener: (...args: never[]) => unknown, options?: { prepend?: boolean }): () => unknown
  fiber: { dispose(): Promise<void> }
}

/** One live timer-free clock: compositions receive an isolated environment. */
function mountSurface(ctx: Context): MountSurface {
  return ctx as unknown as MountSurface
}

/** Mount one plugin and wait for its activate phase. */
async function mount(ctx: Context, plugin: unknown, config?: unknown): Promise<void> {
  await mountSurface(ctx).plugin(plugin, config)
}

/** Provide one service value. */
function provide(ctx: Context, name: string, value: unknown): void {
  mountSurface(ctx).provide(name, value)
}

/** Read one service value. */
function serviceOf<T>(ctx: Context, name: string): T | undefined {
  const get = (ctx as unknown as { get(name: string): unknown }).get.bind(ctx)
  return get(name) as T | undefined
}

/** Emit one void event, ignoring a disposed context. */
function emit(ctx: Context, event: string, payload: unknown): void {
  const emitFn = (ctx as unknown as { emit(name: string, payload: unknown): void }).emit.bind(ctx)
  try {
    emitFn(event, payload)
  } catch {
    /* observers of a disposed context are a no-op */
  }
}

/** Temporary-directory root: the Mac external disk when present, else `os.tmpdir()`. */
function tempBase(): string {
  if (process.platform === 'darwin' && safeMkdir('/Volumes/Ext2TB/tmp')) return '/Volumes/Ext2TB/tmp'
  return tmpdir()
}

/** `mkdir -p` that reports usability instead of throwing. */
function safeMkdir(path: string): boolean {
  try {
    mkdirSync(path, { recursive: true })
    return true
  } catch {
    return false
  }
}

/** Install the fictional key + temporary `DSH_HOME`; returns the env restore thunk. */
function installEnvironment(root: string): () => void {
  const previousHome = process.env.DSH_HOME
  const previousKey = process.env.DEEPSEEK_API_KEY
  const home = join(root, 'home')
  mkdirSync(home, { recursive: true })
  process.env.DSH_HOME = home
  process.env.DEEPSEEK_API_KEY = MOCK_API_KEY
  return () => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = previousKey
  }
}

/**
 * Build the launch-environment snapshot the plugins resolve credentials from,
 * with the FICTIONAL key in the `process` layer (a canary in the real
 * `process.env` never wins: `launchEnvironmentOf(ctx)` reads this service first).
 */
function fakeLaunchEnvironment(dsh: Dsh): unknown {
  const module = dsh.launchEnvironment as {
    createLaunchEnvironmentSnapshot(layers: readonly { source: string; values: Record<string, string> }[]): unknown
  }
  const values: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) values[name] = value
  }
  values['DEEPSEEK_API_KEY'] = MOCK_API_KEY
  return module.createLaunchEnvironmentSnapshot([{ source: 'process', values }])
}

/** Reject a mock server that is not loopback (never reach the network in tests). */
function assertLoopback(baseURL: string): void {
  let hostname: string
  try {
    hostname = new URL(baseURL).hostname
  } catch {
    throw new Error(`composition: mock server baseURL is not a URL: ${baseURL}`)
  }
  if (hostname !== '127.0.0.1' && hostname !== 'localhost' && hostname !== '[::1]' && hostname !== '::1') {
    throw new Error(`composition: refusing a non-loopback mock server (127.0.0.1 only, got ${hostname})`)
  }
}

/** Shared composition shape. */
export interface BaseComposition {
  /** The loaded checkout modules. */
  readonly dsh: Dsh
  /** The Cordis context owning every mounted service. */
  readonly ctx: Context
  /**
   * Mount one test service as a context-owned plugin.
   * @param factory - receives the plugin's scope and returns the service value.
   * @param options - `inject` services the plugin waits for.
   * @returns the service value the factory produced.
   */
  mountService<T>(factory: (scope: Context) => T | Promise<T>, options?: { inject?: readonly string[] }): Promise<T>
  /** Dispose the context, restore the environment and remove the temporary state. */
  close(): Promise<void>
}

/**
 * The fake `agents` service of the light composition: it satisfies `probeDsh`
 * and proves the `/btw` path never mutates the parent (every mutator counts AND
 * throws "BTW must not call agent.<m>").
 */
function createFakeAgents(ctx: Context): FakeAgentService {
  const attempts: AgentAttempts = { followup: 0, steer: 0, inject: 0, send: 0, cancel: 0 }
  const agents = new Map<string, FakeAgent>()

  const turnBoundaryOf = (session: Session): ReturnType<FakeAgentService['turnBoundaryOf']> => {
    let openTurnStartSeq: number | null = null
    let lastStepStartSeq: number | null = null
    let lastStepBoundary: { kind: 'start' | 'end'; seq: number } | null = null
    let lastTurn = 0
    const eventSource = eventsOf(session) as unknown as readonly { type: string; seq: unknown; data: { turn?: unknown } }[]
    for (const event of eventSource) {
      const seq = Number(event.seq)
      switch (event.type) {
        case 'turn/start':
          openTurnStartSeq = seq
          lastTurn = Number(event.data.turn ?? 0)
          break
        case 'turn/end':
          openTurnStartSeq = null
          break
        case 'step/start':
          lastStepStartSeq = seq
          lastStepBoundary = { kind: 'start', seq }
          break
        case 'step/end':
          lastStepBoundary = { kind: 'end', seq }
          break
        default:
          break
      }
    }
    return { openTurnStartSeq, lastStepStartSeq, lastStepBoundary, lastTurn }
  }

  const registerSession = (session: Session): FakeAgent => {
    const id = String(session.id)
    const fail = <T>(method: keyof AgentAttempts): T => {
      attempts[method] += 1
      throw new Error(`BTW must not call agent.${method}`)
    }
    const agent: FakeAgent = {
      id,
      session,
      status: 'idle',
      attempts,
      setStatus(status: 'idle' | 'running'): void {
        ;(agent as { status: 'idle' | 'running' }).status = status
        emit(ctx, 'agent/status', { agent, status })
      },
      followup(message?: unknown): never {
        void message
        return fail('followup')
      },
      steer(message?: unknown): never {
        void message
        return fail('steer')
      },
      inject(message?: unknown): never {
        void message
        return fail('inject')
      },
      send(message?: unknown): never {
        void message
        return fail('send')
      },
      cancel(): never {
        return fail('cancel')
      },
    }
    agents.set(id, agent)
    return agent
  }

  return {
    attempts,
    get: id => agents.get(String(id)),
    list: () => [...agents.values()],
    turnBoundaryOf,
    registerSession,
  }
}

/** Options for {@link composeLight}. */
export interface ComposeLightOptions {
  /** Provider routes the scripted adapter owns (default `['scripted']`). */
  routes?: readonly string[]
  /** Ordered scripted turns (default one text turn `ok`). */
  script?: readonly import('./scripted-adapter.ts').ScriptedTurn[]
  /** Reuse the last scripted turn after exhaustion. */
  repeatLast?: boolean
  /** Merged into the scripted adapter's `resolveModel` result. */
  modelInfo?: Partial<LlmResolvedModelInfo>
  /** Retry policy exposed through `prepared.retryPolicy`. */
  retryPolicy?: ScriptedAdapterOptions['retryPolicy']
  /** Called with the running `resolveModel` count (1-based). */
  onResolve?: (n: number) => void | Promise<void>
}

/** Light composition: real LLM/session services, scripted model, fake agents. */
export interface LightComposition extends BaseComposition {
  /** The scripted adapter handle. */
  readonly adapter: ScriptedAdapterHandle
  /** The fake `agents` service mounted as `ctx.agents`. */
  readonly agents: FakeAgentService
  /** Provider routes owned by the scripted adapter. */
  readonly routes: readonly string[]
  /** Temporary `DSH_HOME` root. */
  readonly home: string
  /** Sessions root the composition points at (no persistence mounted here). */
  readonly sessionsRoot: string
  /** Create one store-owned session fixture, already registered in the fake agents service. */
  newSession(options?: BuilderOptions): SessionBuilder
}

/**
 * Compose the light Host: `LlmRuntime`, `SessionStore` and
 * `SessionProjectionRegistry` are REAL (in that order, like
 * `request-cache.e2e.ts:44-48`); the model is the scripted adapter; `agents` is
 * a fake that satisfies `probeDsh`.
 * @param options - routes, script, model metadata and retry policy.
 * @returns the composition (must be `close()`d).
 */
export async function composeLight(options: ComposeLightOptions = {}): Promise<LightComposition> {
  const dsh = await loadDsh(LIGHT_LIBS)
  const routes = options.routes === undefined || options.routes.length === 0 ? ['scripted'] : [...options.routes]
  const root = mkdtempSync(join(tempBase(), 'btw-light-'))
  const restoreEnvironment = installEnvironment(root)
  const home = join(root, 'home')
  const sessionsRoot = join(root, 'sessions')
  const ctx = new dsh.cordis.Context()
  let unregisterAdapter: (() => void) | undefined
  let closed = false

  const closeInternal = async (): Promise<void> => {
    if (closed) return
    closed = true
    const failures: unknown[] = []
    try {
      unregisterAdapter?.()
    } catch (error) {
      failures.push(error)
    }
    try {
      await mountSurface(ctx).fiber.dispose()
    } catch (error) {
      failures.push(error)
    }
    restoreEnvironment()
    rmSync(root, { recursive: true, force: true })
    if (failures.length === 1) throw failures[0]
    if (failures.length > 1) throw new AggregateError(failures, 'composition: close failed')
  }

  try {
    provide(ctx, 'launchEnvironment', fakeLaunchEnvironment(dsh))
    await mount(ctx, (dsh.llm as { default: unknown }).default)
    await mount(ctx, (dsh.session as { default: unknown }).default)
    await mount(ctx, (dsh.sessionProjection as { default: unknown }).default)
    const agents = createFakeAgents(ctx)
    provide(ctx, 'agents', agents)
    const adapter = createScriptedAdapter(dsh, {
      ...options.script === undefined ? {} : { script: options.script },
      ...options.repeatLast === undefined ? {} : { repeatLast: options.repeatLast },
      ...options.modelInfo === undefined ? {} : { modelInfo: options.modelInfo },
      ...options.retryPolicy === undefined ? {} : { retryPolicy: options.retryPolicy },
      ...options.onResolve === undefined ? {} : { onResolve: options.onResolve },
    })
    unregisterAdapter = adapter.register(ctx, routes)
    let serviceCounter = 0
    let sessionCounter = 0

    const composition: LightComposition = {
      dsh,
      ctx,
      adapter,
      agents,
      routes,
      home,
      sessionsRoot,
      async mountService<T>(factory: (scope: Context) => T | Promise<T>, mountOptions: { inject?: readonly string[] } = {}): Promise<T> {
        serviceCounter += 1
        const key = `btwTestService${serviceCounter}`
        let created: T | undefined
        await mount(ctx, {
          name: `btw-test-service-${serviceCounter}`,
          ...mountOptions.inject === undefined ? {} : { inject: [...mountOptions.inject] },
          apply: async (scope: Context): Promise<void> => {
            created = await factory(scope)
            provide(scope, key, created)
          },
        })
        if (created === undefined) throw new Error('composition: mountService factory returned undefined')
        return created
      },
      newSession(sessionOptions: BuilderOptions = {}): SessionBuilder {
        sessionCounter += 1
        const builder = sessionBuilder(dsh, {
          id: `light-session-${sessionCounter}`,
          route: { provider: routes[0] as string, model: 'scripted-model' },
          ...sessionOptions,
          store: ctx.sessions,
        })
        agents.registerSession(builder.session)
        return builder
      },
      close: closeInternal,
    }
    return composition
  } catch (error) {
    await closeInternal().catch(() => {})
    throw error
  }
}

/** One tool fixture registered on the real composition. */
export interface ToolFixtureOptions {
  /** Tool name the model calls. */
  name: string
  /** Model-facing description. */
  description: string
  /** String parameters (the kit only needs string arguments). */
  parameters: Record<string, { type: 'string'; description: string }>
  /** Produce the tool result blocks and record the execution. */
  execute(args: Record<string, unknown>): Promise<readonly ContentBlock[]>
}

/** Mock-server options (subset of the checkout's `MockLlmServerOptions`). */
export interface MockOptions {
  /** Ordered behaviors, one per accepted request (required). */
  sequence: readonly MockLlmBehavior[]
  /** Reuse the final behavior after the sequence is consumed. */
  repeatLast?: boolean
  successText?: string
  reasoningText?: string
  toolName?: string
  toolArguments?: string
  chunkDelayMs?: number
  chunkSize?: number
  retryAfterMs?: number
  partialText?: string
}

/** Options for {@link composeReal}. */
export interface RealOptions {
  /** Script the mock server consumes (required). */
  mock: MockOptions
  /** Mount the real `AgentLoop`/`AgentRegistry` (default `real`) or a fake `agents` service. */
  agents?: 'real' | 'fake'
  /** Model id (default `mock-model`; `deepseek-flash` enables tool-update addition-only). */
  model?: string
  /** Persona prefix of the real system prompt. */
  systemPrompt?: string
  /** Tools registered before the loop starts. */
  tools?: readonly ToolFixtureOptions[]
  /** Mount `session-log-deepseek` (default `true`). */
  sessionLog?: boolean
  /** Mount `session-persistence-jsonl` (default `true`). */
  persistence?: boolean
  /** DeepSeek adapter stream idle timeout (default `1000`). */
  streamIdleTimeoutMs?: number
  /** Provider retry policy `maxRetries` (default `5`, the DSH default). */
  retry?: { maxRetries: number }
  /** Route the NON-btw (parent) requests through a script instead of the wire. */
  parentRouter?: readonly import('./scripted-adapter.ts').ScriptedTurn[]
}

/** Real composition: real adapter against the mock, real log/checkpoint/persistence. */
export interface RealComposition extends BaseComposition {
  /** Running mock server (captured requests included). */
  readonly server: MockServer
  /** Temporary `DSH_HOME` root. */
  readonly home: string
  /** Sessions root the persistence plugin writes under. */
  readonly sessionsRoot: string
  /** Model id the agents use. */
  readonly model: string
  /** Whether the real `agents`/`AgentLoop` services are mounted. */
  readonly agentsMode: 'real' | 'fake'
  /** Side effects the composition observed (test oracles). */
  readonly observed: {
    /** Tool names executed, in order. */
    readonly toolExecutions: string[]
    /** Inbox message ids inserted/claimed/discarded, in order. */
    readonly inbox: string[]
    /** `agent/status` transitions (`<id>:<status>`). */
    readonly statuses: string[]
    /** Number of `session/flush` dispatches. */
    flushes: number
  }
  /** The fake `agents` service (only in `agents: 'fake'` mode). */
  readonly fakeAgents?: FakeAgentService
  /** Create one parent agent (real loop, or a fake-agent session in `fake` mode). */
  createParent(id: string, options?: { model?: string }): Promise<CompositionAgent>
  /** Enqueue one user message and wait for the turn to settle. */
  send(agent: CompositionAgent, text: string): Promise<void>
  /** Register one tool mid-composition; returns its disposer. */
  registerTool(spec: ToolFixtureOptions): () => void
  /** Create one store-owned session fixture (fake agents in `fake` mode). */
  newSession(options?: BuilderOptions): SessionBuilder
}

/** Start the checkout mock server. */
async function startMockServer(dsh: Dsh, options: MockOptions): Promise<MockServer> {
  if (options.sequence.length === 0) throw new Error('composition: mock.sequence must have at least one behavior')
  const module = dsh.llmMockServer as {
    startMockLlmServer(options: unknown): Promise<MockServer>
  }
  const server = await module.startMockLlmServer({
    apiKey: MOCK_API_KEY,
    sequence: [...options.sequence],
    ...options.repeatLast === undefined ? {} : { repeatLast: options.repeatLast },
    ...options.successText === undefined ? {} : { successText: options.successText },
    ...options.reasoningText === undefined ? {} : { reasoningText: options.reasoningText },
    ...options.toolName === undefined ? {} : { toolName: options.toolName },
    ...options.toolArguments === undefined ? {} : { toolArguments: options.toolArguments },
    ...options.chunkDelayMs === undefined ? {} : { chunkDelayMs: options.chunkDelayMs },
    ...options.chunkSize === undefined ? {} : { chunkSize: options.chunkSize },
    ...options.retryAfterMs === undefined ? {} : { retryAfterMs: options.retryAfterMs },
    ...options.partialText === undefined ? {} : { partialText: options.partialText },
  })
  assertLoopback(server.baseURL)
  return server
}

/** Register one tool fixture on `ctx.tools`; returns the disposer. */
function registerContentTool(dsh: Dsh, ctx: Context, spec: ToolFixtureOptions): () => void {
  const toolTestkit = dsh.toolTestkit as { defineContentToolFixture(options: unknown): unknown }
  type ToolRegistry = { register(tool: unknown): () => void }
  const tools = serviceOf<ToolRegistry>(ctx, 'tools')
  if (tools === undefined) throw new Error('composition: ctx.tools is not mounted; pass tools only after ToolRuntime is mounted')
  const fixture = toolTestkit.defineContentToolFixture({
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    async execute(args: Record<string, unknown>): Promise<readonly ContentBlock[]> {
      return spec.execute(args)
    },
  })
  const dispose = tools.register(fixture)
  return () => { dispose() }
}

/**
 * Compose the REAL Host: `AgentLoop` + the real DeepSeek adapter against
 * `llm-mock-server` + real `session-log-deepseek`, `session-checkpoint-policy`
 * and `session-persistence-jsonl`, on a throwaway `DSH_HOME` and the fictional
 * key. Nothing reaches the network.
 * @param options - mock script, agent mode, model, tools and plugin switches.
 * @returns the composition (must be `close()`d).
 */
export async function composeReal(options: RealOptions): Promise<RealComposition> {
  if (options.mock === undefined) throw new Error('composition: composeReal needs a mock script')
  const dsh = await loadDsh(REAL_LIBS)
  const agentsMode = options.agents ?? 'real'
  const model = options.model ?? 'mock-model'
  const sessionLog = options.sessionLog ?? true
  const persistence = options.persistence ?? true
  const streamIdleTimeoutMs = options.streamIdleTimeoutMs ?? 1000
  const maxRetries = options.retry?.maxRetries ?? 5
  const systemPrompt = options.systemPrompt ?? 'You are a test assistant.'
  const root = mkdtempSync(join(tempBase(), 'btw-real-'))
  const restoreEnvironment = installEnvironment(root)
  const home = join(root, 'home')
  const sessionsRoot = join(root, 'sessions')
  const observed = { toolExecutions: [] as string[], inbox: [] as string[], statuses: [] as string[], flushes: 0 }
  let server: MockServer | undefined
  let ctx: Context | undefined
  let parentRouter: StreamRouterHandle | undefined
  let closed = false

  const closeInternal = async (): Promise<void> => {
    if (closed) return
    closed = true
    const failures: unknown[] = []
    try {
      parentRouter?.dispose()
    } catch (error) {
      failures.push(error)
    }
    if (ctx !== undefined) {
      try {
        await mountSurface(ctx).fiber.dispose()
      } catch (error) {
        failures.push(error)
      }
    }
    try {
      await server?.close()
    } catch (error) {
      failures.push(error)
    }
    restoreEnvironment()
    rmSync(root, { recursive: true, force: true })
    if (failures.length === 1) throw failures[0]
    if (failures.length > 1) throw new AggregateError(failures, 'composition: close failed')
  }

  try {
    server = await startMockServer(dsh, options.mock)
    const activeServer = server
    ctx = new dsh.cordis.Context()
    const activeCtx = ctx
    provide(activeCtx, 'launchEnvironment', fakeLaunchEnvironment(dsh))

    const on = mountSurface(activeCtx).on.bind(mountSurface(activeCtx))
    on('tools/execute', (...args: never[]) => {
      const exec = args[0] as { readonly name?: unknown } | undefined
      observed.toolExecutions.push(String(exec?.name ?? 'unknown'))
      const next = args[1] as (() => unknown) | undefined
      return next === undefined ? undefined : next()
    })
    for (const event of ['agent/inbox/inserted', 'agent/inbox/claimed', 'agent/inbox/discarded']) {
      on(event as never, (...args: never[]) => {
        const payload = args[0] as { readonly message?: { readonly id?: unknown } } | undefined
        observed.inbox.push(String(payload?.message?.id ?? 'unknown'))
      })
    }
    on('agent/status', (...args: never[]) => {
      const payload = args[0] as { readonly agent?: { readonly id?: unknown }; readonly status?: unknown } | undefined
      observed.statuses.push(`${String(payload?.agent?.id ?? '?')}:${String(payload?.status ?? '?')}`)
    })
    on('session/flush', () => { observed.flushes += 1 })

    let fakeAgents: FakeAgentService | undefined
    if (agentsMode === 'real') {
      const testkit = dsh.agentLoopTestkit as {
        mountAgentLoopTestDependencies(ctx: Context, options?: unknown): Promise<void>
      }
      await testkit.mountAgentLoopTestDependencies(activeCtx, { systemPrompt: { personaPrefix: systemPrompt } })
    } else {
      await mount(activeCtx, (dsh.llm as { default: unknown }).default)
      await mount(activeCtx, (dsh.session as { default: unknown }).default)
      await mount(activeCtx, (dsh.sessionProjection as { default: unknown }).default)
      await mount(activeCtx, (dsh.tools as { default: unknown }).default)
      fakeAgents = createFakeAgents(activeCtx)
      provide(activeCtx, 'agents', fakeAgents)
    }

    await mount(activeCtx, pluginOf(dsh, 'deepseekExtensions'))
    if (sessionLog) await mount(activeCtx, dsh.sessionLogDeepseek, { enabled: true })
    if (persistence) await mount(activeCtx, dsh.sessionPersistenceJsonl, { root: sessionsRoot, compression: 'none' })
    await mount(activeCtx, dsh.sessionCheckpointPolicy)
    await mount(activeCtx, pluginOf(dsh, 'deepseekAuth'))
    await mount(activeCtx, dsh.llmDeepseekApiKey, {
      baseURL: activeServer.baseURL,
      streamIdleTimeoutMs,
      retryPolicy: { mode: 'normal', maxRetries },
    })
    if (agentsMode === 'fake' && options.tools !== undefined) await mount(activeCtx, dsh.toolRegistryNative)
    const toolDisposers: (() => void)[] = []
    for (const spec of options.tools ?? []) toolDisposers.push(registerContentTool(dsh, activeCtx, spec))
    if (agentsMode === 'real') await mount(activeCtx, pluginOf(dsh, 'agentLoop'), { agents: [] })
    if (options.parentRouter !== undefined) {
      parentRouter = installStreamRouter(dsh, activeCtx, { serve: 'non-btw', script: options.parentRouter, repeatLast: true })
    }

    let sessionCounter = 0
    const realAgents = () => (activeCtx as unknown as {
      agentLoop: { create(id: unknown, options: unknown): Promise<CompositionAgent> }
    }).agentLoop

    const composition: RealComposition = {
      dsh,
      ctx: activeCtx,
      server: activeServer,
      home,
      sessionsRoot,
      model,
      agentsMode,
      observed,
      ...fakeAgents === undefined ? {} : { fakeAgents },
      async mountService<T>(factory: (scope: Context) => T | Promise<T>, mountOptions: { inject?: readonly string[] } = {}): Promise<T> {
        const key = `btwRealTestService${(mountServiceCounter += 1)}`
        let created: T | undefined
        await mount(activeCtx, {
          name: key,
          ...mountOptions.inject === undefined ? {} : { inject: [...mountOptions.inject] },
          apply: async (scope: Context): Promise<void> => {
            created = await factory(scope)
            provide(scope, key, created)
          },
        })
        if (created === undefined) throw new Error('composition: mountService factory returned undefined')
        return created
      },
      async createParent(id: string, parentOptions: { model?: string } = {}): Promise<CompositionAgent> {
        const parentModel = parentOptions.model ?? model
        if (agentsMode === 'fake') {
          if (fakeAgents === undefined) throw new Error('composition: fake agents service missing')
          const builder = sessionBuilder(dsh, { id, store: activeCtx.sessions, route: { provider: PROVIDER, model: parentModel } })
          return fakeAgents.registerSession(builder.session) as unknown as CompositionAgent
        }
        return realAgents().create(id, { provider: PROVIDER, model: parentModel })
      },
      async send(agent: CompositionAgent, text: string): Promise<void> {
        agent.followup(dsh.llm.createUserMessage({
          content: [{ type: 'text', text }],
          source: { kind: 'user' },
        }) as never)
        await agent.whenIdle()
      },
      registerTool(spec: ToolFixtureOptions): () => void {
        return registerContentTool(dsh, activeCtx, spec)
      },
      newSession(sessionOptions: BuilderOptions = {}): SessionBuilder {
        sessionCounter += 1
        const builder = sessionBuilder(dsh, {
          id: `real-session-${sessionCounter}`,
          route: { provider: PROVIDER, model },
          ...sessionOptions,
          store: activeCtx.sessions,
        })
        if (fakeAgents !== undefined) fakeAgents.registerSession(builder.session)
        return builder
      },
      close: async (): Promise<void> => {
        for (const dispose of toolDisposers.splice(0)) {
          try {
            dispose()
          } catch {
            /* a disposed registry is already clean */
          }
        }
        await closeInternal()
      },
    }
    return composition
  } catch (error) {
    await closeInternal().catch(() => {})
    throw error
  }
}

/** Monotonic suffix for `mountService` plugin names in the real composition. */
let mountServiceCounter = 0
