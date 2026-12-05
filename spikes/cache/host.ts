/**
 * Composição REAL do Host para o spike F0-09 (PASSO 1/2).
 *
 * Monta a pilha do `request-cache.e2e.ts` (LlmRuntime, SessionStore,
 * SessionProjection, SystemPrompt com `personaPrefix`, ToolRuntime, registo
 * nativo, AgentRegistry, AgentLoop) MAIS a composição do perfil web medida na
 * F0-08, nesta ordem: `deepseek-llm-api-extensions`, `session-log-deepseek`,
 * `session-persistence-jsonl`, `session-checkpoint-policy`, `deepseek-auth`,
 * `llm-deepseek-api-key` (adaptador DeepSeek real + serializador real) e, por
 * fim, o AgentLoop de teste (`mountAgentLoopTestHarness`).
 *
 * Modos:
 * - `live`: `baseURL` oficial (`https://api.deepseek.com/anthropic`) e a chave
 *   do ambiente (nome via `--key-env`, nunca impresso);
 * - `mock`: `llm-mock-server` em 127.0.0.1 com chave fictícia (sem rede externa
 *   e sem gasto; `--mock` do PASSO 2).
 *
 * Regras: nenhum import de runtime do DSH fora de `pathToFileURL`
 * (`dsh-loader.ts`); o checkout é somente leitura (G5); `DSH_HOME` fica FIXO
 * em `<state>/home` para o `x-deepseek-harness-user-id` ser estável (RC-22).
 */

import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { loadDsh, pluginOf } from '../zero-write/harness/dsh-loader.ts'

/** Provider oficial do adaptador DeepSeek. */
export const PROVIDER = 'deepseek-official'

/** Endpoint oficial (Mensagens compatível com Anthropic) do adaptador. */
export const OFFICIAL_BASE_URL = 'https://api.deepseek.com/anthropic'

/** Chave fictícia do mock (o servidor rejeita qualquer outra com 401). */
export const MOCK_API_KEY = 'mock-key-btw-cache-spike'

/** `maxTokens` do pedido do pai (PASSO 2: ~2048). */
export const PARENT_MAX_TOKENS = 2048

/** Estado do spike no Mac (G2: HD externo). */
export const MAC_STATE_DIR = '/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/cache'

/** Resolve o diretório de estado (env vence; Mac usa o HD externo). */
export function defaultStateDir(): string {
  const explicit = process.env.BTW_CACHE_STATE
  if (explicit !== undefined && explicit.length > 0) return explicit
  if (process.platform === 'darwin' && existsSync('/Volumes/Ext2TB')) return MAC_STATE_DIR
  return join(process.cwd(), '.btw-cache-spike')
}

/** Controlo do instrumento `hold` (cenários c/d/e). */
export interface HoldControl {
  readonly started: Promise<void>
  release(): void
}

/** Handle de uma composição viva; `close()` desmonta tudo. */
export interface Host {
  readonly dsh: Awaited<ReturnType<typeof loadDsh>>
  readonly ctx: any
  readonly mode: 'live' | 'mock'
  readonly model: string
  readonly keyEnv?: string
  readonly stateDir: string
  readonly home: string
  readonly server?: any
  flushCount(): number
  /** Cria um agente novo (sessão nova) na composição. */
  createAgent(id: string, options?: { model?: string; maxTokens?: number }): Promise<any>
  /** Arma um `hold` novo; o instrumento fica a aguardar `release()`. */
  armHold(): HoldControl
  /** Liga/desliga a extensão de corpo `tool_choice: none` para pedidos `purpose: 'btw'` (Q4). */
  setToolChoiceNone(value: boolean): void
  close(): Promise<void>
}

/** Instala o instrumento `hold` e devolve o controlo. */
function installHold(dsh: any, ctx: any): { armHold(): HoldControl } {
  let started = Promise.withResolvers<void>()
  let released = Promise.withResolvers<void>()
  const tool = dsh.toolTestkit.defineContentToolFixture({
    name: 'hold',
    description: 'Wait for the harness gate to open, then return the released marker. Call only when explicitly asked.',
    parameters: { key: { type: 'string', description: 'The hold key to wait on.' } },
    async execute(args: any, exec: any) {
      started.resolve()
      const timeout = new Promise<void>(resolve => setTimeout(resolve, 180_000))
      const abort = exec?.signal === undefined
        ? new Promise<void>(resolve => { void resolve() })
        : new Promise<void>(resolve => exec.signal.addEventListener('abort', () => resolve(), { once: true }))
      await Promise.race([released.promise, timeout, abort])
      return [{ type: 'text', text: `hold(${String(args?.key ?? '')}) released` }]
    },
  })
  ctx.tools.register(tool)
  return {
    armHold() {
      started = Promise.withResolvers<void>()
      released = Promise.withResolvers<void>()
      return {
        started: started.promise,
        release() { released.resolve() },
      }
    },
  }
}

/**
 * Monta uma composição.
 * @param options.mode `live` (API real) ou `mock` (servidor local)
 * @param options.personaPrefix persona do sistema (o nonce fica no INÍCIO)
 * @param options.keyEnv nome da variável de ambiente da chave (só live)
 * @param options.sessionLog `false` ⇒ sem `session-log-deepseek` (Q5 não medido)
 * @param options.toolChoiceNone regista a extensão de corpo `tool_choice: none` para `purpose: 'btw'` (Q4)
 */
export async function composeHost(options: {
  mode: 'live' | 'mock'
  model?: string
  stateDir?: string
  personaPrefix?: string
  keyEnv?: string
  sessionLog?: boolean
  checkpoint?: boolean
  persistence?: boolean
  toolChoiceNone?: boolean
}): Promise<Host> {
  const dsh = await loadDsh()
  const mode = options.mode
  const stateDir = options.stateDir ?? defaultStateDir()
  const home = join(stateDir, 'home')
  const sessionsRoot = join(stateDir, 'sessions')
  mkdirSync(home, { recursive: true, mode: 0o700 })
  mkdirSync(sessionsRoot, { recursive: true, mode: 0o700 })

  const previousHome = process.env.DSH_HOME
  const previousKey = process.env.DEEPSEEK_API_KEY
  process.env.DSH_HOME = home

  let server: any
  if (mode === 'mock') {
    server = await dsh.llmMockServer.startMockLlmServer({
      sequence: ['success'],
      repeatLast: true,
      apiKey: MOCK_API_KEY,
      successText: 'OK',
      chunkSize: 64,
      chunkDelayMs: 0,
      toolName: 'lookup',
      toolArguments: '{"key":"mock-probe"}',
    })
    process.env.DEEPSEEK_API_KEY = MOCK_API_KEY
  }

  let ctx: any
  let flushCount = 0
  try {
    ctx = new dsh.cordis.Context()
    ctx.on('session/flush', () => { flushCount += 1 })
    await dsh.agentLoopTestkit.mountAgentLoopTestDependencies(ctx, {
      systemPrompt: {
        personaPrefix: options.personaPrefix ?? '',
        // Sem snapshots de runtime: o prefixo medido fica estável entre passos.
        includeRuntimeContext: false,
      },
    })
    await ctx.plugin(pluginOf(dsh, 'deepseekExtensions'))
    if (options.sessionLog !== false) await ctx.plugin(dsh.sessionLogDeepseek, {})
    if (options.persistence !== false) {
      await ctx.plugin(dsh.sessionPersistenceJsonl, { root: sessionsRoot, compression: 'none' })
    }
    if (options.checkpoint !== false) await ctx.plugin(dsh.sessionCheckpointPolicy)
    await ctx.plugin(pluginOf(dsh, 'deepseekAuth'))
    await ctx.plugin(dsh.llmDeepseekApiKey, {
      baseURL: mode === 'mock' ? server.baseURL : OFFICIAL_BASE_URL,
      maxTokens: PARENT_MAX_TOKENS,
      apiKeyEnv: mode === 'mock' ? 'DEEPSEEK_API_KEY' : options.keyEnv ?? 'DEEPSEEK_API_KEY',
    })
    await dsh.agentLoopTestkit.mountAgentLoopTestHarness(ctx)

    const lookup = dsh.toolTestkit.defineContentToolFixture({
      name: 'lookup',
      description: 'Look up a stored value for a key and return it verbatim. Call it only when the user asks.',
      parameters: { key: { type: 'string', description: 'The key to look up.' } },
      async execute(args: any) {
        return [{ type: 'text', text: `value(${String(args?.key ?? '')}) = cache-ok-${String(args?.key ?? '')}` }]
      },
    })
    ctx.tools.register(lookup)
    const hold = installHold(dsh, ctx)

    if (options.sessionLog !== false) {
      // Espelho do que o /btw faz no apply: exclui o purpose 'btw' do upload.
      ctx.sessionLogDeepSeek.registerExclusion((request: any) => request.purpose === 'btw')
    }
    const flags = { toolChoiceNone: options.toolChoiceNone === true }
    ctx.deepseekLlmApiExtensions.register('tool_choice', {
      prepare: (request: any) => request.purpose === 'btw' && flags.toolChoiceNone
        ? { value: { type: 'none' } }
        : undefined,
    })

    let closed = false
    return {
      dsh,
      ctx,
      mode,
      model: options.model ?? 'deepseek-flash',
      keyEnv: options.keyEnv,
      stateDir,
      home,
      server,
      flushCount() { return flushCount },
      async createAgent(id, agentOptions = {}) {
        return ctx.agentLoop.create(id, {
          provider: PROVIDER,
          model: agentOptions.model ?? options.model ?? 'deepseek-flash',
          maxTokens: agentOptions.maxTokens ?? PARENT_MAX_TOKENS,
        })
      },
      armHold: hold.armHold,
      setToolChoiceNone(value) { flags.toolChoiceNone = value },
      async close() {
        if (closed) return
        closed = true
        const failures: unknown[] = []
        try { await ctx.fiber.dispose() } catch (error) { failures.push(error) }
        if (server !== undefined) { try { await server.close() } catch (error) { failures.push(error) } }
        if (previousHome === undefined) delete process.env.DSH_HOME
        else process.env.DSH_HOME = previousHome
        if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY
        else process.env.DEEPSEEK_API_KEY = previousKey
        if (failures.length === 1) throw failures[0]
        if (failures.length > 1) throw new AggregateError(failures, 'host close failed')
      },
    }
  } catch (error) {
    try { await ctx?.fiber.dispose() } catch { /* ignora */ }
    if (server !== undefined) { try { await server.close() } catch { /* ignora */ } }
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = previousKey
    throw error
  }
}

/**
 * Verifica PRESENÇA da chave sem a imprimir (G3/§6.5).
 * @returns `true` se a variável existe e não está vazia
 */
export function hasKey(keyEnv: string): boolean {
  const value = process.env[keyEnv]
  return value !== undefined && value.length > 0
}
