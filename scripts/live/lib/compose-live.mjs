/**
 * Real Host composition for the F1-10 live validation (ROADMAP F1-10 PASSO 2).
 *
 * Unlike the F0-09 spike (which spoke HTTP directly), this composition mounts
 * the **production pieces** the `/btw` service uses in a real DSH session:
 *
 * - `mountAgentLoopTestDependencies` (real `LlmRuntime`, `SessionStore`,
 *   `SessionProjection`, `SystemPrompt`, `ToolRuntime`, native registry,
 *   `AgentRegistry`) + the real `AgentLoop` (`mountAgentLoopTestHarness`);
 * - the real `BtwCore` (`src/host/service.ts`, F1-07/F1-08) mounted in a plugin
 *   scope, exactly like the tests mount it;
 * - real `session-log-deepseek`, `session-persistence-jsonl` and
 *   `session-checkpoint-policy`, so the zero-write oracle of the kit
 *   (`snapshotWorld`) observes the real persistence effects;
 * - two tools only (`lookup` and a gated `slow_lookup`) — no `bash`, nothing
 *   that can read the environment;
 * - **live** mode: the checkout's real `llm-pi-ai` adapter configured for the
 *   OpenRouter route (`deepseek/deepseek-v4.1-flash`), reached through a
 *   loopback pin proxy that adds `provider: { order: ['Wafer'],
 *   allow_fallbacks: false }` to every request body — provider pinning is the
 *   F0-09 attribution control and the only way to keep the route deterministic.
 * - **mock** mode (`--dry-run`): the checkout's `llm-mock-server` + the real
 *   DeepSeek adapter, no network, no key, no spend (F1-06 kit).
 *
 * Everything here is network-free in mock mode and spends nothing until the
 * caller's spend tracker allows a request.
 */

import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadDsh } from '../../../test/helpers/dsh-loader.ts'
import { seedMessages } from '../../../test/helpers/session-builder.ts'
import { BtwCore } from '../../../src/host/service.ts'

/** Provider route the parent session records for the OpenRouter path. */
export const LIVE_PROVIDER = 'openrouter'

/** Provider route the mock path records (the real DSH adapter). */
export const MOCK_PROVIDER = 'deepseek-official'

/** OpenRouter base URL the pin proxy forwards to. */
export const OPENROUTER_BASE = 'https://openrouter.ai'

/** Attribution control measured in F0-09: pin the upstream provider. */
export const PIN_PROVIDER = 'Wafer'

/** Fictional key of the mock server (never a real secret). */
export const MOCK_API_KEY = 'mock-key-btw-f1-real'

/** Libraries the live composition loads (kit catalog keys). */
const LIVE_LIBS = [
  'cordis', 'llm', 'session', 'sessionProjection', 'agent', 'agentLoop', 'tools',
  'toolRegistryNative', 'systemPrompt', 'agentLoopTestkit', 'toolTestkit',
  'sessionLogDeepseek', 'sessionCheckpointPolicy', 'sessionPersistenceJsonl', 'launchEnvironment',
]

/** Libraries the mock composition loads on top of the live set. */
const MOCK_LIBS = [...LIVE_LIBS, 'llmMockServer', 'deepseekAuth', 'llmDeepseekApiKey', 'deepseekExtensions']

/** Prefix of the OPENROUTER route's pi-ai module (checkout-relative, built). */
const PI_AI_RELATIVE = 'packages/llm/llm-pi-ai/lib/index.js'

/** `true` for plain objects (not arrays, not null). */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One-line message of any thrown value (never includes secrets). */
export function messageOf(error) {
  if (error instanceof Error) return error.message === '' ? error.name : error.message
  try {
    return String(error)
  } catch {
    return 'unknown error'
  }
}

/**
 * Structural facts of one `GenerateOptions` observed at the `llm/stream`
 * waterfall: sizes and SHA-256 digests ONLY — never message text, tools or keys.
 * @param {object} options the frozen request the loop/service built.
 * @returns {object} redacted request facts used by the report.
 */
export function requestFacts(options) {
  const messages = Array.isArray(options.messages) ? options.messages : []
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16)
  const serialized = messages.map(message => JSON.stringify(message))
  const messageHashes = serialized.map(text => createHash('sha256').update(text).digest('hex').slice(0, 16))
  const messageChars = serialized.reduce((total, text) => total + text.length, 0)
  const prefix = messages.slice(0, -1)
  const tools = options.tools
  const toolsChars = tools === undefined ? 0 : JSON.stringify(tools).length
  const toolNames = Array.isArray(tools)
    ? tools.map(tool => (isRecord(tool) && typeof tool.name === 'string' ? tool.name : '?'))
    : []
  return {
    at: null,
    purpose: typeof options.purpose === 'string' ? options.purpose : 'parent',
    provider: typeof options.provider === 'string' ? options.provider : null,
    model: typeof options.model === 'string' ? options.model : null,
    maxTokens: typeof options.maxTokens === 'number' ? options.maxTokens : null,
    effort: options.reasoningEffort === undefined ? null : String(options.reasoningEffort),
    hasSessionId: options.sessionId !== undefined,
    messageCount: messages.length,
    messageRoles: messages.map(message => (isRecord(message) ? String(message.role) : '?')),
    messageHashes,
    messageChars,
    prefixSha: digest(prefix),
    toolsSha: tools === undefined ? null : digest(tools),
    toolsChars,
    toolsCount: toolNames.length,
    toolNames,
    toolHistorySha: options.toolHistory === undefined ? null : digest(options.toolHistory),
  }
}

/**
 * Install the passive `llm/stream` waterfall listener.
 *
 * It records redacted facts for every request (parent and side), calls
 * `hooks.beforeRequest(facts)` BEFORE the adapter is reachable (the spend guard
 * throws there, so the refused request is never sent) and `hooks.onUsage(facts,
 * usage)` after the provider reports usage. Chunks are passed through
 * unchanged — the listener never edits a request.
 * @param {object} ctx Cordis context.
 * @param {object} [hooks] `{ beforeRequest, onUsage }` callbacks.
 * @returns {{ records: object[], dispose(): void }} the ledger and disposer.
 */
export function installWire(ctx, hooks) {
  const records = []
  const off = ctx.on('llm/stream', (options, next) => {
    const facts = requestFacts(options)
    facts.at = new Date().toISOString()
    hooks?.beforeRequest?.(facts)
    const record = { ...facts, usage: null, ok: false, error: null }
    records.push(record)
    const iterator = next()
    return (async function* () {
      try {
        for await (const chunk of iterator) {
          if (chunk.type === 'usage') {
            record.usage = chunk.usage
            hooks?.onUsage?.(record, chunk.usage)
          }
          yield chunk
        }
        record.ok = true
      } catch (error) {
        record.error = messageOf(error)
        throw error
      }
    })()
  })
  return {
    records,
    dispose() {
      try {
        off()
      } catch {
        /* disposed context */
      }
    },
  }
}

/**
 * Start the loopback OpenRouter pin proxy.
 *
 * The OpenAI-compatible adapter cannot express OpenRouter's `provider` request
 * field, so the body is parsed, `provider = { order: ['Wafer'],
 * allow_fallbacks: false }` is added and the request is forwarded to
 * `https://openrouter.ai`. The response (SSE or JSON) is streamed back
 * unchanged. Prompts are never logged or persisted: each request records only
 * digests, sizes, the pinned provider field and the HTTP status.
 * @param {object} [options]
 * @param {string} [options.target] upstream origin (default {@link OPENROUTER_BASE}).
 * @param {string} [options.provider] pinned provider name (default {@link PIN_PROVIDER}).
 * @returns {Promise<{ baseURL: string, port: number, stats: object, close(): Promise<void> }>}
 */
export async function startPinProxy(options = {}) {
  const target = options.target ?? OPENROUTER_BASE
  const pin = options.provider ?? PIN_PROVIDER
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16)
  const stats = { requests: 0, pinned: 0, failed: 0, records: [] }
  const server = createServer(async (request, response) => {
    const chunks = []
    try {
      for await (const chunk of request) chunks.push(chunk)
    } catch {
      response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'unreadable request' } }))
      return
    }
    const raw = Buffer.concat(chunks).toString('utf8')
    stats.requests += 1
    const record = {
      at: new Date().toISOString(),
      path: typeof request.url === 'string' ? request.url : '/',
      bytes: Buffer.byteLength(raw, 'utf8'),
      model: null,
      pinnedProvider: null,
      messageCount: 0,
      messageHashes: [],
      messageRoles: [],
      toolsSha: null,
      maxTokens: null,
      status: 0,
    }
    let outgoing = raw
    try {
      const parsed = JSON.parse(raw)
      if (isRecord(parsed)) {
        parsed.provider = { ...(isRecord(parsed.provider) ? parsed.provider : {}), order: [pin], allow_fallbacks: false }
        stats.pinned += 1
        if (typeof parsed.model === 'string') record.model = parsed.model
        if (Array.isArray(parsed.messages)) {
          record.messageCount = parsed.messages.length
          record.messageHashes = parsed.messages.map(message => digest(message))
          record.messageRoles = parsed.messages.map(message => (isRecord(message) ? String(message.role) : '?'))
        }
        if (parsed.tools !== undefined) record.toolsSha = digest(parsed.tools)
        if (typeof parsed.max_tokens === 'number') record.maxTokens = parsed.max_tokens
        if (typeof parsed.max_completion_tokens === 'number') record.maxTokens = parsed.max_completion_tokens
        record.pinnedProvider = pin
        outgoing = JSON.stringify(parsed)
      }
    } catch {
      /* a non-JSON body is forwarded untouched (OpenRouter answers the 400) */
    }
    stats.records.push(record)
    const headers = {}
    for (const [name, value] of Object.entries(request.headers)) {
      if (value === undefined) continue
      const lower = name.toLowerCase()
      if (lower === 'host' || lower === 'content-length' || lower === 'connection' || lower === 'accept-encoding') continue
      headers[lower] = Array.isArray(value) ? value.join(', ') : value
    }
    headers['content-type'] = 'application/json'
    try {
      const upstream = await fetch(`${target}${record.path}`, { method: request.method ?? 'POST', headers, body: outgoing })
      record.status = upstream.status
      const responseHeaders = {}
      for (const name of ['content-type', 'cache-control']) {
        const value = upstream.headers.get(name)
        if (value !== null) responseHeaders[name] = value
      }
      response.writeHead(upstream.status, responseHeaders)
      if (upstream.body !== null) {
        for await (const chunk of upstream.body) response.write(chunk)
      }
      response.end()
    } catch (error) {
      stats.failed += 1
      record.status = 502
      record.error = messageOf(error)
      if (!response.headersSent) response.writeHead(502, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'pin proxy: upstream fetch failed', code: 'PIN_PROXY' } }))
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    baseURL: `http://127.0.0.1:${port}/api/v1`,
    port,
    stats,
    async close() {
      await new Promise(resolve => server.close(() => resolve()))
    },
  }
}

/**
 * Build the seeded, model-independent conversation of the parent (F1-10
 * PASSO 3): pairs of `user`/`assistant` messages of deterministic pseudo-random
 * text, every message starting with the session nonce, sized ~30 % ABOVE
 * `prefixTokens` (≈ 4 chars/token). The FIRST message is the single `system`
 * node 0 carrying the persona text; every seeded turn is closed (no
 * `request/header`: the real loop writes its own on the first request).
 * @param {object} dsh loaded DSH modules.
 * @param {object} input `{ seed, nonce, prefixTokens, persona, provider, model }`.
 * @returns {{ messages: object[], stats: object }} messages plus sizing facts.
 */
export function buildSeedMessages(dsh, input) {
  const charsPerToken = 4
  const targetChars = Math.round(input.prefixTokens * charsPerToken * 1.3)
  let state = (input.seed >>> 0) || 1
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const words = [
    'alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet',
    'kilo', 'lima', 'mike', 'november', 'oscar', 'papa', 'quebec', 'romeo', 'sierra', 'tango',
    'uniform', 'victor', 'whiskey', 'xray', 'yankee', 'zulu', 'archive', 'buffer', 'cache', 'engine',
    'fabric', 'gateway', 'harbor', 'island', 'journal', 'kernel', 'ledger', 'module', 'network',
    'object', 'packet', 'quota', 'router', 'socket', 'thread', 'vector', 'window', 'anchor',
    'bridge', 'canvas', 'domain', 'ember', 'forest', 'glacier', 'hollow', 'impact', 'jungle',
    'kettle', 'ladder', 'magnet', 'nectar', 'orbit', 'plasma', 'quartz', 'radar', 'signal',
    'timber', 'ultra', 'vapor', 'wagon', 'xenon', 'yield', 'zenith', 'atlas', 'beacon', 'cobalt',
    'dynamo', 'eagle', 'fossil', 'granite', 'hazel', 'ivory', 'jasper', 'krypton', 'lunar',
    'marble', 'nickel', 'onyx', 'pearl', 'raven', 'slate', 'topaz', 'umber', 'violet', 'walnut',
  ]
  const text = (chars, label) => {
    const lines = [`Reference ${input.nonce}-${label}.`]
    let length = lines[0].length
    while (length < chars) {
      const count = 8 + Math.floor(next() * 6)
      const picked = []
      for (let index = 0; index < count; index += 1) picked.push(words[Math.floor(next() * words.length)])
      const line = `${picked.join(' ')}.`
      lines.push(line)
      length += line.length + 1
    }
    return lines.join('\n')
  }
  const messages = [dsh.llm.createSystemMessage(input.persona)]
  let chars = input.persona.length
  let turn = 0
  while (chars < targetChars) {
    turn += 1
    const userChars = Math.round(8_000 * charsPerToken)
    const assistantChars = Math.round(2_000 * charsPerToken)
    const userText = `${text(userChars, `u${turn}`)}\n\nEnd of note ${turn}. Reply with exactly OK and do not call any tool.`
    messages.push(dsh.llm.createUserMessage({ content: [{ type: 'text', text: userText }], source: { kind: 'user' } }))
    const assistantText = text(assistantChars, `a${turn}`)
    messages.push(dsh.llm.createMessage({
      role: 'assistant',
      content: [{ type: 'text', text: assistantText }],
      source: { kind: 'model', provider: input.provider, model: input.model },
    }))
    chars += userText.length + assistantText.length
  }
  const estimatedTokens = Math.round(chars / charsPerToken)
  return {
    messages,
    stats: {
      turns: turn,
      chars,
      estimatedTokens,
      targetTokens: input.prefixTokens,
      slack: input.prefixTokens === 0 ? 0 : estimatedTokens / input.prefixTokens,
    },
  }
}

/**
 * Append the seeded conversation to a fresh agent session (kit `seedMessages`).
 * @param {object} dsh loaded DSH modules.
 * @param {object} session the parent agent's live session (must be fresh: 0 events).
 * @param {object[]} messages seed messages.
 * @returns {{ seq: number }} sequence after seeding.
 */
export function seedParent(dsh, session, messages) {
  seedMessages(dsh, session, messages)
  return { seq: Number(session.seq) }
}

/**
 * Compose the live Host (see the module header for the exact stack).
 * @param {object} options composition options.
 * @param {'live' | 'mock'} options.mode run mode.
 * @param {string} options.model model id (e.g. `deepseek/deepseek-v4.1-flash`).
 * @param {string} [options.provider] provider route override.
 * @param {string} [options.keyEnv] environment variable resolved by the adapter (live).
 * @param {number} [options.maxTokensParent] parent output cap (default 2048).
 * @param {number} [options.sideMaxTokens] side output cap (default 1536).
 * @param {'omit' | 'pass-and-exclude'} [options.policy] ADR-04 sessionId policy.
 * @param {string} [options.persona] system prompt text of the seeded node 0.
 * @param {string} options.stateDir per-run state directory (home + sessions).
 * @param {object} [options.pricingOverride] BtwCore cost override (route prices).
 * @param {object} [options.wireHooks] `{ beforeRequest, onUsage }` for the llm/stream listener.
 * @returns {Promise<object>} the composition (must be `close()`d).
 */
export async function composeLive(options) {
  const mode = options.mode === 'mock' ? 'mock' : 'live'
  const model = options.model ?? 'deepseek/deepseek-v4.1-flash'
  const provider = options.provider ?? (mode === 'mock' ? MOCK_PROVIDER : LIVE_PROVIDER)
  const keyEnv = options.keyEnv ?? 'DEEPSEEK_API_KEY'
  const maxTokensParent = options.maxTokensParent ?? 2048
  const sideMaxTokens = options.sideMaxTokens ?? 1536
  const policy = options.policy ?? 'omit'
  const stateDir = options.stateDir
  if (typeof stateDir !== 'string' || stateDir.length === 0) throw new Error('compose-live: stateDir is required')
  const home = join(stateDir, 'home')
  const sessionsRoot = join(stateDir, 'sessions')
  mkdirSync(home, { recursive: true, mode: 0o700 })
  mkdirSync(sessionsRoot, { recursive: true, mode: 0o700 })
  const libs = mode === 'mock' ? MOCK_LIBS : LIVE_LIBS
  const dsh = await loadDsh(libs)
  const previousHome = process.env.DSH_HOME
  const previousKey = process.env.DEEPSEEK_API_KEY
  process.env.DSH_HOME = home
  if (mode === 'mock') process.env.DEEPSEEK_API_KEY = MOCK_API_KEY

  let ctx
  let server
  let proxy
  let wire
  const flushes = { count: 0 }
  let errorListeners = []
  // `lookupExecutions` is the R4 counter the F5-03 `no-tools` scenario reads:
  // the side question may ATTEMPT a tool-call, but no tool may ever execute.
  const observed = { toolExecutions: [], lookupExecutions: 0, statuses: [], errors: [] }
  const gate = { started: null, release: null }

  const closeInternal = async () => {
    const failures = []
    for (const off of errorListeners.splice(0)) {
      try { off() } catch { /* disposed */ }
    }
    wire?.dispose()
    if (ctx !== undefined) {
      try { await ctx.fiber.dispose() } catch (error) { failures.push(error) }
    }
    if (proxy !== undefined) { try { await proxy.close() } catch (error) { failures.push(error) } }
    if (server !== undefined) { try { await server.close() } catch (error) { failures.push(error) } }
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = previousKey
    try { rmSync(stateDir, { recursive: true, force: true }) } catch { /* disposable */ }
    if (failures.length === 1) throw failures[0]
    if (failures.length > 1) throw new AggregateError(failures, 'compose-live: close failed')
  }

  try {
    ctx = new dsh.cordis.Context()
    ctx.on('session/flush', () => { flushes.count += 1 })
    ctx.on('tools/execute', (exec, next) => {
      const name = String(exec?.name ?? 'unknown')
      observed.toolExecutions.push(name)
      if (name === 'lookup') observed.lookupExecutions += 1
      return next === undefined ? undefined : next()
    })
    ctx.on('agent/status', payload => {
      observed.statuses.push(`${String(payload?.agent?.id ?? '?')}:${String(payload?.status ?? '?')}`)
    })
    errorListeners.push(ctx.on('agent/error', payload => {
      const error = payload?.error
      observed.errors.push(messageOf(error))
    }))

    await dsh.agentLoopTestkit.mountAgentLoopTestDependencies(ctx, {
      systemPrompt: { personaPrefix: options.persona ?? '', includeRuntimeContext: false },
    })

    if (mode === 'mock') {
      server = await dsh.llmMockServer.startMockLlmServer({
        apiKey: MOCK_API_KEY,
        sequence: options.mockSequence ?? ['tool_call_success', 'success'],
        repeatLast: true,
        toolName: 'lookup',
        toolArguments: '{"key":"mock"}',
        successText: 'mock answer',
      })
      await ctx.plugin(pluginOf(dsh, 'deepseekExtensions'))
      await ctx.plugin(pluginOf(dsh, 'deepseekAuth'))
      await ctx.plugin(dsh.llmDeepseekApiKey, {
        baseURL: server.baseURL,
        maxTokens: maxTokensParent,
        apiKeyEnv: 'DEEPSEEK_API_KEY',
      })
    } else {
      proxy = await startPinProxy()
      const piAi = await import(pathToFileURL(join(dsh.checkout, PI_AI_RELATIVE)).href)
      await ctx.plugin(piAi, {
        providers: {
          [provider]: {
            apiKeyEnv: keyEnv,
            baseURL: proxy.baseURL,
            models: [{ id: model }],
            retryPolicy: { mode: 'normal', maxRetries: 2 },
          },
        },
      })
    }

    await ctx.plugin(dsh.sessionLogDeepseek, { enabled: true })
    await ctx.plugin(dsh.sessionPersistenceJsonl, { root: sessionsRoot, compression: 'none' })
    await ctx.plugin(dsh.sessionCheckpointPolicy)

    const tools = registerTools(dsh, ctx, gate)
    await dsh.agentLoopTestkit.mountAgentLoopTestHarness(ctx)

    let core
    await ctx.plugin({
      name: 'btw-live-core',
      apply: async scope => {
        core = new BtwCore(scope, {
          sessionIdPolicy: policy,
          suffixFraming: 'append',
          model: { sideEffort: 'inherit', maxTokens: sideMaxTokens },
          ...options.pricingOverride === undefined
            ? {}
            : { cost: { show: true, pricingOverride: options.pricingOverride } },
        }, options.onRetry === undefined ? {} : { onRetry: options.onRetry })
      },
    })

    wire = installWire(ctx, options.wireHooks)

    const composition = {
      mode,
      dsh,
      ctx,
      model,
      provider,
      keyEnv,
      maxTokensParent,
      sideMaxTokens,
      policy,
      home,
      sessionsRoot,
      stateDir,
      core,
      wire,
      proxy,
      server,
      flushes,
      observed,
      tools,
      async createParent(id) {
        return ctx.agentLoop.create(id, {
          provider,
          model,
          maxTokens: maxTokensParent,
          ...options.effort === undefined ? {} : { reasoningEffort: options.effort },
        })
      },
      async send(agent, text) {
        const before = observed.errors.length
        agent.followup(dsh.llm.createUserMessage({
          content: [{ type: 'text', text }],
          source: { kind: 'user' },
        }))
        await agent.whenIdle()
        if (observed.errors.length > before) {
          throw new Error(`parent turn failed: ${observed.errors[before]}`)
        }
      },
      armSlowGate() {
        const started = Promise.withResolvers()
        const release = Promise.withResolvers()
        gate.started = started
        gate.release = release
        return {
          started: started.promise,
          release: () => release.resolve(),
        }
      },
      async close() { await closeInternal() },
    }
    return composition
  } catch (error) {
    await closeInternal().catch(() => {})
    throw error
  }
}

/** Resolve a kit plugin value by catalog key (`default ?? namespace`). */
function pluginOf(dsh, key) {
  const module = dsh[key]
  if (module === undefined) throw new Error(`compose-live: module "${key}" was not loaded`)
  return module.default ?? module
}

/**
 * Register the only two tools of the composition.
 * @param {object} dsh loaded DSH modules.
 * @param {object} ctx context owning the real `tools` registry.
 * @param {object} gate slow-gate slots.
 * @returns {{ lookup: string, slow_lookup: string, releases: number }} names.
 */
function registerTools(dsh, ctx, gate) {
  const registry = ctx.tools
  if (registry === undefined) throw new Error('compose-live: ctx.tools is not mounted')
  const disposers = []
  const lookup = dsh.toolTestkit.defineContentToolFixture({
    name: 'lookup',
    description: 'Look up one stored value by key and return it verbatim. Call it only when the user asks.',
    parameters: { key: { type: 'string', description: 'The key to look up.' } },
    async execute(args) {
      const key = String(args?.key ?? '')
      return [{ type: 'text', text: `value(${key}) = cache-ok-${key}` }]
    },
  })
  disposers.push(registry.register(lookup))
  const slow = dsh.toolTestkit.defineContentToolFixture({
    name: 'slow_lookup',
    description: 'Look up one stored value by key after the harness releases the gate. Call it only when the user asks.',
    parameters: { key: { type: 'string', description: 'The key to look up.' } },
    async execute(args, exec) {
      const key = String(args?.key ?? '')
      gate.started?.resolve()
      const timeout = new Promise(resolve => setTimeout(resolve, 120_000))
      const abort = exec?.signal === undefined
        ? new Promise(() => {})
        : new Promise(resolve => exec.signal.addEventListener('abort', () => resolve(), { once: true }))
      await Promise.race([gate.release?.promise ?? Promise.resolve(), timeout, abort])
      return [{ type: 'text', text: `value(${key}) = slow-ok-${key}` }]
    },
  })
  disposers.push(registry.register(slow))
  return { lookup: 'lookup', slow_lookup: 'slow_lookup', disposers }
}
