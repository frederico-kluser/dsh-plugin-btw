/**
 * F3-04 — helper de composição T4 da promoção `f`: monta um `Context` REAL do
 * checkout do DSH com os serviços da delegação (AgentLoop, `SubagentRuntime`,
 * provider `fork`, política de sandbox, FS confinado, `ToolFs`, aprovação e
 * persistência JSONL), carrega o Serviço REAL do plugin por `transpileSrc`
 * (F2-01) e expõe os gatilhos dos testes (`ask`, `promote`, `status`, eventos).
 *
 * Regras:
 * - **Nenhum `import` de VALOR de `@deepseek-ai/*`** (ADR-11): todo módulo do
 *   DSH entra por `import()` de `pathToFileURL(join(process.env.DSH_CHECKOUT,…))`
 *   (os do kit por `loadDsh`, os de subagente/sandbox/FS por caminho direto);
 * - `mountAgentLoopTestDependencies(ctx)` **sem** `{ workingDirectory: true }`
 *   (a opção monta `FsLocal` e o `SandboxedFileSystem` também provê `ctx.fs`
 *   ⇒ `service "fs" has been registered`); no lugar dela, o fixture
 *   `mountWorkingDirectoryFixture` copiado de
 *   `packages/subagent/subagent/tests/working-directory-fixture.ts`;
 * - tudo determinístico: modelo ROTEIRIZADO (`ScriptedAdapter` do kit),
 *   `DSH_HOME`/workspace temporários no HD externo, restaurados no `close()`.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { type Dsh, dshCheckout, dshSkip, loadDsh, pluginOf } from '../helpers/dsh-loader.ts'
import { createScriptedAdapter, type ScriptedAdapterHandle, type ScriptedTurn } from '../helpers/scripted-adapter.ts'
import { transpileSrc, type TranspiledSrc } from '../helpers/transpile-src.ts'
import { eventsOf } from '../helpers/diff-session.ts'
import type { DeepPartial, BtwConfig } from '../../src/shared/config.ts'
import type { BtwChunk, BtwExchange, BtwPromoteReceipt, BtwStatus } from '../../src/shared/wire.ts'

/** Libs do kit usadas pela composição (os demais pacotes entram por caminho). */
const PROMOTE_LIBS = [
  'cordis', 'llm', 'session', 'sessionProjection', 'agent', 'agentLoop', 'tools',
  'toolRegistryNative', 'systemPrompt', 'agentLoopTestkit', 'toolTestkit', 'sessionPersistenceJsonl',
] as const

/**
 * Pacotes do checkout que o `dsh-loader` NÃO lista (subagente/sandbox/FS) e
 * entram por caminho relativo (PASSO 6 do ROADMAP F3-04).
 */
const EXTRA_MODULES = Object.freeze({
  subagent: 'packages/subagent/subagent/lib/index.js',
  fork: 'packages/subagent/subagent-fork-in-process/lib/index.js',
  sandboxPolicy: 'packages/sandbox/sandbox-policy/lib/index.js',
  approval: 'packages/interaction/user-approval/lib/index.js',
  fsSandbox: 'packages/fs/fs-sandbox/lib/index.js',
  toolFs: 'packages/fs/tool-fs/lib/index.js',
})

/** Modo de sandbox do fixture (string do DSH; sem import type do `dsh-sandbox`). */
export type PromoteSandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access'

/**
 * Motivo de skip das suítes T4: `DSH_CHECKOUT` ausente/sem build ou sem um dos
 * módulos extras da delegação.
 * @param env - ambiente (padrão `process.env`).
 * @returns `false` quando dá para rodar; senão a mensagem do skip.
 */
export function promoteSkip(env: NodeJS.ProcessEnv = process.env): string | false {
  const base = dshSkip([...PROMOTE_LIBS], env)
  if (base !== false) return base
  const checkout = dshCheckout(env)
  if (checkout === undefined) return 'set DSH_CHECKOUT to a built DeepSeek Harness checkout'
  const missing = Object.values(EXTRA_MODULES).filter(relative => !existsSync(join(checkout, relative)))
  if (missing.length === 0) return false
  return `set DSH_CHECKOUT to a built DeepSeek Harness checkout (missing: ${missing.join(', ')})`
}

/** Tipo de módulo namespace (`{ name, apply, inject }`) do checkout. */
type NamespacePlugin = { readonly name: string; readonly apply: (ctx: Context, config?: unknown) => void }

/** Handle de uma composição T4; deve ser `close()`ado. */
export interface PromoteComposition {
  /** Módulos do checkout carregados pelo kit. */
  readonly dsh: Dsh
  /** Contexto Cordis dono de todos os serviços. */
  readonly ctx: Context
  /** Raiz do workspace de brinquedo (cwd do pai). */
  readonly workspace: string
  /** `DSH_HOME` temporário. */
  readonly home: string
  /** Adaptador roteirizado (fila única, ordem de chegada). */
  readonly adapter: ScriptedAdapterHandle
  /** Serviço REAL do plugin (`ctx.btw`) — mesma fiação de `src/index.ts`. */
  readonly service: PromoteServiceLike
  /** Linhas de log emitidas (`ctx.logger`), na ordem (filtre por `[dsh-btw]`). */
  readonly logs: readonly string[]
  /** Cria um agente-pai REAL do `AgentLoop` com `cwd` no workspace. */
  createParent(id?: string): Promise<Agent>
  /** Agente VIVO por id de sessão (`ctx.agents.get`), se ainda existir. */
  agentOf(sessionId: string): Agent | undefined
  /**
   * Sessão capturada do filho promovido. Um filho local é DESCARTADO quando a
   * ativação assenta naturalmente (`ctx.agents.get` passa a `undefined`), então
   * a referência da `Session` é capturada no `subagent/start`/`session/event`;
   * ela continua legível (log/cabeçalho) depois do dispose.
   */
  sessionOf(sessionId: string): unknown | undefined
  /** Capacidade ocupada/limite da árvore do agente (`ctx.subagents.capacityOf`). */
  capacityOf(agent: Agent): { readonly running: number, readonly limit: number }
  /** Enfileira uma mensagem do usuário e espera o turno assentar. */
  send(agent: Agent, text: string): Promise<void>
  /** Registra uma ferramenta de fixture (o modelo a chama pelo nome). */
  registerTool(spec: PromoteToolSpec): () => void
  /** Executa UMA pergunta lateral e devolve a troca concluída (gravada no fio). */
  ask(sessionId: string, question: string): Promise<BtwExchange>
  /** Promove a troca (handler Remote → porta → `startActivation`). */
  promote(sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt>
  /** `status(sessionId)` do serviço. */
  status(sessionId: string): Promise<BtwStatus>
  /** Trocas do fio lateral da sessão. */
  list(sessionId: string): Promise<BtwExchange[]>
  /** Log de eventos de UMA sessão (helper `eventsOf` do kit). */
  eventsOf(session: unknown): readonly PromoteSessionEvent[]
  /** Escreve um `sandbox/mode` na sessão (override explícito do pai). */
  setSandboxMode(session: unknown, mode: PromoteSandboxMode): void
  /** Override de sandbox efetivo da sessão (`ctx.sandboxPolicy.overrideOf`). */
  sandboxOverrideOf(session: unknown): unknown
  /** Política de aprovação efetiva da sessão (`ctx.approval.overrideOf`). */
  approvalOverrideOf(session: unknown): unknown
  /** Espera o `subagent/end` do filho e devolve o payload. */
  waitForSubagentEnd(childId: string, timeoutMs?: number): Promise<Record<string, unknown>>
  /** Espera UMA linha de log que satisfaça o predicado. */
  waitForLog(predicate: (line: string) => boolean, timeoutMs?: number): Promise<string>
  /** Espera UM evento de sessão que satisfaça o predicado. */
  waitForSessionEvent(
    predicate: (sessionId: string, event: PromoteSessionEvent) => boolean,
    timeoutMs?: number,
  ): Promise<{ readonly sessionId: string, readonly event: PromoteSessionEvent }>
  /** Desmonta tudo (idempotente). */
  close(): Promise<void>
}

/** Subconjunto do `ctx.btw` usado pelos testes (o serviço Cordis real). */
export interface PromoteServiceLike {
  ask(sessionId: string, question: string, options?: { readonly signal?: AbortSignal }): AsyncIterable<BtwChunk>
  /** F4-01: o nome TS do Remote `promote` virou `remotePromote` (a API pública é `promote`). */
  remotePromote(sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt>
  /** F4-01: o nome TS do Remote `status` virou `remoteStatus` (a API pública é `status`). */
  remoteStatus(sessionId: string): Promise<BtwStatus>
  /** F4-01: o nome TS do Remote `list` virou `remoteList` (a API pública é `list`). */
  remoteList(sessionId: string): Promise<BtwExchange[]>
}

/** Uma ferramenta de fixture do teste (a `write` real vem do `ToolFs`). */
export interface PromoteToolSpec {
  /** Nome chamado pelo modelo. */
  readonly name: string
  /** Descrição model-facing. */
  readonly description: string
  /** Parâmetros string (o kit só precisa disso). */
  readonly parameters: Readonly<Record<string, { readonly type: 'string', readonly description: string }>>
  /** Executa e devolve blocos de conteúdo. */
  execute(args: Record<string, unknown>): Promise<readonly { readonly type: 'text', readonly text: string }[]>
}

/** Evento de sessão estrutural (o checkout tipa; aqui só o que o teste lê). */
export interface PromoteSessionEvent {
  readonly type: string
  readonly seq?: unknown
  readonly data?: unknown
}

/** Opções da composição T4. */
export interface PromoteComposeOptions {
  /** Fila roteirizada por ORDEM DE CHEGADA (obrigatória). */
  readonly script: readonly ScriptedTurn[]
  /** Reusa o último turno depois de esgotar a fila. */
  readonly repeatLast?: boolean
  /** Monta a persistência JSONL (default `true`; exigida por `delivery: 'parent'`). */
  readonly persistence?: boolean
  /** Registra o provider `fork` (default `true`). */
  readonly fork?: boolean
  /** Aprovação composta (default `true`; sem ela o filho NÃO recebe o pino `never`). */
  readonly approval?: boolean
  /** `SubagentRuntime.maxDepth` (default: não passa ⇒ padrão 1 do DSH). */
  readonly maxDepth?: number
  /** `SubagentRuntime.maxActiveSubagents` (default: não passa ⇒ padrão 8). */
  readonly maxActiveSubagents?: number
  /** Sandbox inicial do deployment (default `workspace-write`). */
  readonly sandboxMode?: PromoteSandboxMode
  /** Config do plugin (parcial; o serviço resolve os defaults). */
  readonly config?: DeepPartial<BtwConfig>
  /** Ferramentas de fixture registradas antes do 1.º turno. */
  readonly tools?: readonly PromoteToolSpec[]
}

/** Diretório-base dos temporários: HD externo no Mac, `os.tmpdir()` no resto. */
function tempBase(): string {
  if (process.platform === 'darwin') {
    try {
      mkdirSync('/Volumes/Ext2TB/tmp', { recursive: true })
      return '/Volumes/Ext2TB/tmp'
    } catch {
      /* cai no tmpdir */
    }
  }
  return tmpdir()
}

/** `mkdir -p` que nunca lança (usado só no workspace de brinquedo). */
function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true })
}

/** Instala `DSH_HOME` temporário; devolve o restaurador. */
function installHome(root: string): { home: string, restore: () => void } {
  const previous = process.env['DSH_HOME']
  const home = join(root, 'home')
  ensureDir(home)
  process.env['DSH_HOME'] = home
  return {
    home,
    restore: () => {
      if (previous === undefined) delete process.env['DSH_HOME']
      else process.env['DSH_HOME'] = previous
    },
  }
}

/** Chama `ctx.plugin` esperando a fase de ativação. */
async function mount(ctx: Context, plugin: unknown, config?: unknown): Promise<void> {
  await (ctx as unknown as { plugin: (value: unknown, cfg?: unknown) => PromiseLike<unknown> }).plugin(plugin, config)
}

/** Registra um serviço simples no contexto. */
function provide(ctx: Context, name: string, value: unknown): void {
  ;(ctx as unknown as { provide: (key: string, val: unknown) => void }).provide(name, value)
}

/** Serviço por nome (narrowing estrutural). */
function serviceOf<T>(ctx: Context, name: string): T {
  const value = (ctx as unknown as { get: (key: string) => unknown }).get(name)
  if (value === undefined) throw new Error(`promote-compose: serviço "${name}" ausente`)
  return value as T
}

/** Canal de espera com promessa + resolução (sem polling e com timeout de guarda). */
interface Channel<T> {
  readonly promise: Promise<T>
  settle(value: T): void
  readonly settled: boolean
}

/** Cria um canal de espera única. */
function channel<T>(): Channel<T> {
  let settled = false
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => { resolve = done })
  return {
    promise,
    get settled() { return settled },
    settle(value: T): void {
      if (settled) return
      settled = true
      resolve(value)
    },
  }
}

/** Espera `promise` com um teto de tempo e mensagem acionável. */
function withTimeout<T>(promise: Promise<T>, label: string, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error(`promote-compose: timeout esperando ${label} (${timeoutMs} ms)`)) }, timeoutMs)
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error: unknown) => { clearTimeout(timer); reject(error as Error) },
    )
  })
}

/** Fila de espera de log/evento: resolve a 1.ª ocorrência que casar. */
interface Waiter<T> {
  readonly predicate: (value: T) => boolean
  readonly resolve: (value: T) => void
}

/** Serviço `workingDirectory` do fixture (cópia de `working-directory-fixture.ts`). */
interface WorkingDirectoryFixture {
  readonly defaultDirectory: string
  get(session: unknown): string
  ensure(agent: unknown, signal?: AbortSignal): Promise<string>
  set(agent: unknown, path: string, signal?: AbortSignal): Promise<string>
}

/**
 * Monta a composição T4 da promoção.
 * @param options - fila roteirizada e interruptores de serviços (ver {@link PromoteComposeOptions}).
 * @returns a composição pronta para o teste (chamar `close()` no `finally`).
 */
export async function createPromoteComposition(options: PromoteComposeOptions): Promise<PromoteComposition> {
  const dsh = await loadDsh([...PROMOTE_LIBS])
  const checkout = dsh.checkout
  const root = mkdtempSync(join(tempBase(), 'btw-promote-'))
  const { home, restore } = installHome(root)
  const workspace = join(root, 'ws')
  ensureDir(workspace)
  ensureDir(join(root, 'sessions'))
  const ctx = new dsh.cordis.Context()
  const extra = {} as Record<keyof typeof EXTRA_MODULES, Record<string, unknown>>
  for (const key of Object.keys(EXTRA_MODULES) as (keyof typeof EXTRA_MODULES)[]) {
    extra[key] = await import(pathToFileURL(join(checkout, EXTRA_MODULES[key])).href) as Record<string, unknown>
  }
  const src: TranspiledSrc = transpileSrc()
  const scripted = createScriptedAdapter(dsh, {
    script: options.script,
    ...options.repeatLast === undefined ? {} : { repeatLast: options.repeatLast },
  })
  let adapterRegistered: (() => void) | undefined
  const logs: string[] = []
  /** Referências de `Session` capturadas antes do dispose natural do filho. */
  const sessions = new Map<string, unknown>()
  const logWaiters: Waiter<string>[] = []
  const settledChildren = new Map<string, Record<string, unknown>>()
  const endWaiters: Waiter<Record<string, unknown>>[] = []
  const sessionEvents: { readonly sessionId: string, readonly event: PromoteSessionEvent }[] = []
  const eventWaiters: Waiter<{ readonly sessionId: string, readonly event: PromoteSessionEvent }>[] = []
  const toolDisposers: (() => void)[] = []
  let closed = false

  const onLog = (message: unknown): void => {
    const args = typeof message === 'object' && message !== null
      ? (message as { readonly args?: readonly unknown[] }).args ?? []
      : []
    const line = args.map((arg: unknown) => typeof arg === 'string' ? arg : String(arg)).join(' ')
    logs.push(line)
    for (const waiter of [...logWaiters]) {
      if (!waiter.predicate(line)) continue
      logWaiters.splice(logWaiters.indexOf(waiter), 1)
      waiter.resolve(line)
    }
  }

  const onSessionEvent = (session: unknown, event: unknown): void => {
    const sessionId = String((session as { readonly id?: unknown } | undefined)?.id ?? '')
    if (sessionId !== '' && session !== undefined) sessions.set(sessionId, session)
    const captured: PromoteSessionEvent = {
      type: String((event as { readonly type?: unknown } | undefined)?.type ?? ''),
      seq: (event as { readonly seq?: unknown } | undefined)?.seq,
      data: (event as { readonly data?: unknown } | undefined)?.data,
    }
    const entry = { sessionId, event: captured }
    sessionEvents.push(entry)
    for (const waiter of [...eventWaiters]) {
      if (!waiter.predicate(entry)) continue
      eventWaiters.splice(eventWaiters.indexOf(waiter), 1)
      waiter.resolve(entry)
    }
  }

  const onSubagentEnd = (payload: unknown): void => {
    const record = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<string, unknown>
    const id = String(record['id'] ?? '')
    if (id === '') return
    settledChildren.set(id, record)
    for (const waiter of [...endWaiters]) {
      if (!waiter.predicate(record)) continue
      endWaiters.splice(endWaiters.indexOf(waiter), 1)
      waiter.resolve(record)
    }
  }

  const onSubagentStart = (payload: unknown): void => {
    const record = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<string, unknown>
    const id = String(record['id'] ?? '')
    if (id === '') return
    const agent = surface.agents.get(id) as { readonly session?: unknown } | undefined
    if (agent?.session !== undefined) sessions.set(id, agent.session)
  }

  const surface = ctx as unknown as {
    logger: { exporter(exporter: { export(message: unknown): void }): () => void },
    on(event: string, listener: (...args: never[]) => void): () => void,
    sessions: unknown,
    agentLoop: { create(id: string, opts: unknown, meta?: unknown): Promise<Agent> },
    agents: { get(id: unknown): unknown, list(): unknown[] },
    subagents: { capacityOf(caller: unknown): { running: number, limit: number } },
    tools: { register(tool: unknown): () => void },
    sandboxPolicy: { overrideOf(session: unknown): unknown, set?(agent: unknown, path: string): Promise<string> },
    approval: { overrideOf(session: unknown): unknown },
  }

  const close = async (): Promise<void> => {
    if (closed) return
    closed = true
    const failures: unknown[] = []
    for (const dispose of toolDisposers.splice(0)) {
      try { dispose() } catch (error) { failures.push(error) }
    }
    try { adapterRegistered?.() } catch (error) { failures.push(error) }
    try { await (ctx as unknown as { fiber: { dispose(): Promise<void> } }).fiber.dispose() } catch (error) { failures.push(error) }
    try { src.dispose() } catch (error) { failures.push(error) }
    restore()
    try { rmSync(root, { recursive: true, force: true }) } catch (error) { failures.push(error) }
    if (failures.length === 1) throw failures[0]
    if (failures.length > 1) throw new AggregateError(failures, 'promote-compose: close falhou')
  }

  try {
    // ── serviços do DSH (ordem do `activation-policy.spec.ts`) ─────────────
    const testkit = dsh.agentLoopTestkit as {
      mountAgentLoopTestDependencies(ctx: Context): Promise<void>
    }
    await testkit.mountAgentLoopTestDependencies(ctx)
    // Fixture de `workingDirectory` copiado do teste do DSH (a opção
    // `{ workingDirectory: true }` do testkit colidiria com o `ctx.fs` do
    // `SandboxedFileSystem`).
    const directories = new WeakMap<object, string>()
    const workingDirectory: WorkingDirectoryFixture = {
      defaultDirectory: workspace,
      get(session: unknown): string {
        const record = (typeof session === 'object' && session !== null ? session : {}) as { readonly header?: { readonly cwd?: string } }
        return directories.get(record as object) ?? record.header?.cwd ?? workspace
      },
      async ensure(agent: unknown): Promise<string> {
        return workingDirectory.get((agent as { readonly session?: unknown } | undefined)?.session)
      },
      async set(agent: unknown, path: string): Promise<string> {
        const target = join(workspace, path)
        directories.set((agent as { readonly session?: object } | undefined)?.session ?? {}, target)
        return target
      },
    }
    provide(ctx, 'workingDirectory', workingDirectory)
    if (options.persistence ?? true) {
      await mount(ctx, dsh.sessionPersistenceJsonl, { root: join(root, 'sessions'), compression: 'none' })
    }
    await mount(ctx, (extra.subagent as { default: unknown }).default, {
      ...options.maxDepth === undefined ? {} : { maxDepth: options.maxDepth },
      ...options.maxActiveSubagents === undefined ? {} : { maxActiveSubagents: options.maxActiveSubagents },
    })
    await mount(ctx, (extra.sandboxPolicy as { default: unknown }).default, {
      mode: options.sandboxMode ?? 'workspace-write',
      workspaceRoot: workspace,
    })
    await mount(ctx, (extra.fsSandbox as { default: unknown }).default, { cwd: workspace })
    await mount(ctx, extra.toolFs as unknown as NamespacePlugin)
    if (options.approval ?? true) await mount(ctx, (extra.approval as { default: unknown }).default)
    if (options.fork ?? true) await mount(ctx, extra.fork as unknown as NamespacePlugin, { providerName: 'fork' })
    await mount(ctx, pluginOf(dsh, 'agentLoop'), { agents: [] })

    // Observadores de diagnóstico/eventos (antes de qualquer turno).
    ctx.logger.exporter({ export: onLog })
    surface.on('session/event', onSessionEvent)
    surface.on('subagent/start', onSubagentStart)
    surface.on('subagent/end', onSubagentEnd)
    adapterRegistered = scripted.register(ctx, ['mock'])

    // ── ferramentas de fixture + ferramenta LENTA (pai `running`) ──────────
    const toolTestkit = dsh.toolTestkit as {
      defineContentToolFixture(options: unknown): unknown
    }
    const registerTool = (spec: PromoteToolSpec): (() => void) => {
      const fixture = toolTestkit.defineContentToolFixture({
        name: spec.name,
        description: spec.description,
        parameters: spec.parameters,
        async execute(args: Record<string, unknown>): Promise<readonly { type: 'text', text: string }[]> {
          return [...await spec.execute(args)]
        },
      })
      const dispose = surface.tools.register(fixture)
      const wrapped = (): void => { dispose() }
      toolDisposers.push(wrapped)
      return wrapped
    }
    for (const spec of options.tools ?? []) registerTool(spec)

    // ── Serviço REAL do plugin (transpilado, mesma fiação de `src/index.ts`) ─
    const indexModule = await src.load<{ default: unknown }>('src/index.ts')
    await mount(ctx, indexModule.default, options.config)
    const service = (ctx as unknown as { btw: PromoteServiceLike }).btw

    // ── helpers de teste ───────────────────────────────────────────────────
    let parentCounter = 0
    const composition: PromoteComposition = {
      dsh,
      ctx,
      workspace,
      home,
      adapter: scripted,
      service,
      logs,
      async createParent(id?: string): Promise<Agent> {
        parentCounter += 1
        return surface.agentLoop.create(id ?? `parent-${parentCounter}`, { provider: 'mock', model: 'mock' }, { cwd: workspace })
      },
      agentOf(sessionId: string): Agent | undefined {
        return surface.agents.get(sessionId) as Agent | undefined
      },
      sessionOf(sessionId: string): unknown | undefined {
        const captured = sessions.get(sessionId)
        if (captured !== undefined) return captured
        return (surface.agents.get(sessionId) as { readonly session?: unknown } | undefined)?.session
      },
      capacityOf(agent: Agent): { readonly running: number, readonly limit: number } {
        return (ctx as unknown as {
          subagents: { capacityOf(caller: unknown): { readonly running: number, readonly limit: number } }
        }).subagents.capacityOf(agent)
      },
      async send(agent: Agent, text: string): Promise<void> {
        const createUserMessage = (dsh.llm as unknown as {
          createUserMessage(input: unknown): unknown
        }).createUserMessage
        ;(agent as unknown as { followup(message: unknown): void }).followup(
          createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }),
        )
        await (agent as unknown as { whenIdle(): Promise<void> }).whenIdle()
      },
      registerTool,
      async ask(sessionId: string, question: string): Promise<BtwExchange> {
        const iterator = service.ask(sessionId, question)[Symbol.asyncIterator]()
        let exchange: BtwExchange | undefined
        for (;;) {
          const step = await iterator.next()
          if (step.done === true) break
          const chunk = step.value
          if (chunk.kind === 'done') exchange = chunk.exchange
          else if (chunk.kind === 'error') {
            throw new Error(`promote-compose: ask recusou (${chunk.code}) ${chunk.message}`)
          }
        }
        if (exchange === undefined) throw new Error('promote-compose: ask terminou sem chunk done')
        return exchange
      },
      promote(sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt> {
        return service.remotePromote(sessionId, exchangeId)
      },
      status(sessionId: string): Promise<BtwStatus> {
        return service.remoteStatus(sessionId)
      },
      list(sessionId: string): Promise<BtwExchange[]> {
        return service.remoteList(sessionId)
      },
      eventsOf(session: unknown): readonly PromoteSessionEvent[] {
        return eventsOf(session as Parameters<typeof eventsOf>[0]) as readonly PromoteSessionEvent[]
      },
      setSandboxMode(session: unknown, mode: PromoteSandboxMode): void {
        const setSandboxMode = extra.sandboxPolicy?.['setSandboxMode'] as ((target: unknown, value: string) => void)
        setSandboxMode(session, mode)
      },
      sandboxOverrideOf(session: unknown): unknown {
        return surface.sandboxPolicy.overrideOf(session)
      },
      approvalOverrideOf(session: unknown): unknown {
        return surface.approval.overrideOf(session)
      },
      waitForSubagentEnd(childId: string, timeoutMs = 60_000): Promise<Record<string, unknown>> {
        const captured = settledChildren.get(childId)
        if (captured !== undefined) return Promise.resolve(captured)
        const waiter: Channel<Record<string, unknown>> = channel()
        endWaiters.push({ predicate: record => record['id'] === childId, resolve: value => { waiter.settle(value) } })
        return withTimeout(waiter.promise, `subagent/end de ${childId}`, timeoutMs)
      },
      waitForLog(predicate: (line: string) => boolean, timeoutMs = 30_000): Promise<string> {
        const found = logs.find(predicate)
        if (found !== undefined) return Promise.resolve(found)
        const waiter: Channel<string> = channel()
        logWaiters.push({ predicate, resolve: value => { waiter.settle(value) } })
        return withTimeout(waiter.promise, 'linha de log', timeoutMs)
      },
      waitForSessionEvent(
        predicate: (sessionId: string, event: PromoteSessionEvent) => boolean,
        timeoutMs = 30_000,
      ): Promise<{ readonly sessionId: string, readonly event: PromoteSessionEvent }> {
        const found = sessionEvents.find(entry => predicate(entry.sessionId, entry.event))
        if (found !== undefined) return Promise.resolve(found)
        const waiter: Channel<{ readonly sessionId: string, readonly event: PromoteSessionEvent }> = channel()
        eventWaiters.push({
          predicate: entry => predicate(entry.sessionId, entry.event),
          resolve: value => { waiter.settle(value) },
        })
        return withTimeout(waiter.promise, 'evento de sessão', timeoutMs)
      },
      close,
    }
    return composition
  } catch (error) {
    await close().catch(() => {})
    throw error
  }
}

/** Serviço de referência para os testes (`ctx.subagents`). */
export function subagentsOf(ctx: Context): { capacityOf(caller: unknown): { readonly running: number, readonly limit: number } } {
  return serviceOf(ctx, 'subagents')
}
