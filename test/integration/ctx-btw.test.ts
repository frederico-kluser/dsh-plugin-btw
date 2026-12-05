/**
 * F4-01 — API pública `ctx.btw` e comando de fallback opt-in para TUI/CLI.
 *
 * Composição REAL do Host (sem rede e sem chave): o `LlmRuntime`/`SessionStore`
 * e o `AgentLoop` do checkout do DSH, o `Agent` REAL criado pelo harness do
 * `agent-loop-testkit`, o `CommandRuntime` REAL de
 * `<DSH>/packages/interaction/commands/lib/index.js` e o serviço do plugin
 * (`src/index.ts`, transpilado) montado como um plugin Cordis de verdade. O
 * modelo é o `ScriptedAdapter` da F1-06 — nenhum teste toca o provedor.
 *
 * Casos do ROADMAP (a–n), com a prova central do R2: com o fallback LIGADO e
 * sem superfície Web, `commands.execute('/btw …')` grava **exatamente**
 * `['command/run', 'command/done']` no log do pai, `command/run` SEM `args`
 * (`recordInput: false`) e o texto do `success` é a resposta; o caminho
 * público (`ctx.btw.ask`) NÃO grava nada.
 *
 * Sem `DSH_CHECKOUT` (ou sem o checkout buildado) a suíte é pulada com
 * mensagem clara.
 */

import { describe, test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { transpileSrc } from '../helpers/transpile-src.ts'
import { createScriptedAdapter } from '../helpers/scripted-adapter.ts'
import type { ScriptedAdapterHandle, ScriptedTurn } from '../helpers/scripted-adapter.ts'
import { eventsOf } from '../helpers/diff-session.ts'
import { loadDsh, missingLibs, pluginOf } from '../helpers/dsh-loader.ts'
import type { Dsh, DshLib } from '../helpers/dsh-loader.ts'
import type { BtwApi } from '../../src/shared/api.ts'
import { resolveConfig } from '../../src/shared/config.ts'
import type { BtwConfig, DeepPartial } from '../../src/shared/config.ts'
import type { BtwChunk, BtwExchange } from '../../src/shared/wire.ts'
import {
  FALLBACK_COMMAND_DESCRIPTION,
  FALLBACK_NO_TOOLS_SUFFIX,
  FALLBACK_MAX_TOKENS_SUFFIX,
  FALLBACK_USAGE_TEXT,
  FALLBACK_WEB_SURFACE_WARNING,
  installFallbackCommand,
} from '../../src/host/fallback-command.ts'
import type { FallbackCommandDeps } from '../../src/host/fallback-command.ts'
import type {
  CommandDefinitionLike,
  CommandInvocationLike,
  CommandResultLike,
} from '../../src/host/dsh-compat.ts'

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const CHECKOUT = process.env['DSH_CHECKOUT']

/** Módulos do checkout usados pela composição (todos com `lib/` buildado). */
const LIBS: readonly DshLib[] = [
  'cordis',
  'llm',
  'session',
  'sessionProjection',
  'agent',
  'agentLoop',
  'tools',
  'toolRegistryNative',
  'systemPrompt',
  'agentLoopTestkit',
]

/** Metade Host do `CommandRuntime` (F4-01 usa o serviço REAL do checkout). */
const COMMANDS_LIB = 'packages/interaction/commands/lib/index.js'

/** Pendências do ambiente (vazio = rodar). */
function missingFor(): string[] {
  if (CHECKOUT === undefined) return ['DSH_CHECKOUT']
  const missing = [...missingLibs(LIBS, CHECKOUT)]
  if (!existsSync(join(CHECKOUT, COMMANDS_LIB))) missing.push(COMMANDS_LIB)
  return missing
}

const MISSING = missingFor()
const SKIP: string | false = MISSING.length === 0
  ? false
  : `set DSH_CHECKOUT to a built DeepSeek Harness checkout (missing: ${MISSING.join(', ')})`

/** Árvore de `src/` transpilada uma vez por processo (decoradores baixados). */
const src = SKIP === false ? transpileSrc(ROOT) : undefined
after(() => { src?.dispose() })

/** Caso com teto de 30 s (uma composição real nunca pode travar o runner). */
const it = (name: string, fn: () => Promise<void>): void => {
  test(name, { timeout: 30_000 }, fn)
}

/** Resposta padrão do adaptador roteirizado. */
const DEFAULT_ANSWER = 'resposta lateral'

/** Interface estrutural do `CommandRuntime` do DSH (subconjunto usado). */
interface CommandExecutionLike {
  readonly commandId: string
  readonly result: { readonly kind: 'success' | 'error'; readonly text?: string }
}

/** Attachments enviados ao `execute` (sempre vazio: o fallback não usa anexos). */
type CommandSubmitAttachments = readonly unknown[]

/** Superfície do serviço `commands` usada pelos casos. */
interface CommandsRuntimeLike {
  list(agent: Agent): readonly { readonly name: string; readonly description: string }[]
  execute(
    agent: Agent,
    line: string,
    submittedAttachments: CommandSubmitAttachments,
    signal: AbortSignal,
  ): Promise<CommandExecutionLike | undefined>
  register(definition: {
    readonly name: string
    readonly description: string
    readonly handler: () => { readonly kind: 'success'; readonly text: string }
  }): () => void
}

/** Fibra do Cordis devolvida por `ctx.plugin` (PromiseLike: `await` ativa). */
interface MountedFiber {
  dispose(): Promise<void>
}

/**
 * Superfície MÍNIMA do `Context` usada na montagem. O teste opera com o
 * `Context` REAL do checkout, mas nomes de serviço opcionais (`loader`,
 * `webApp`, `clientModules`) não têm augmentação neste programa.
 */
interface MountSurface {
  plugin(plugin: unknown, config?: unknown): MountedFiber & PromiseLike<MountedFiber>
  provide(name: string, value?: unknown): () => void
}

/** Opções de {@link createWorld}. */
interface WorldOptions {
  /** Config do plugin (parcial plano; o schema aplica os defaults). */
  readonly config?: DeepPartial<BtwConfig>
  /** Serviço de superfície Web a `provide` ANTES do plugin montar. */
  readonly webSurface?: 'webApp' | 'clientModules'
  /** `loader.await()` falso (caso `pending-settle`); ausente = assenta já. */
  readonly loader?: Promise<void>
  /** Comando extra pré-registrado (caso de conflito de nome). */
  readonly extraCommand?: { readonly name: string; readonly description: string }
  /** Script inicial do adaptador (default: uma resposta `DEFAULT_ANSWER`). */
  readonly script?: readonly ScriptedTurn[]
}

/** Mundo de um caso: composição real + serviço + agente-pai real. */
interface World {
  readonly dsh: Dsh
  readonly ctx: Context
  readonly adapter: ScriptedAdapterHandle
  readonly agent: Agent
  readonly session: Session
  readonly sessionId: string
  readonly commands: CommandsRuntimeLike
  readonly btw: BtwApi
  /** Linhas do `ctx.logger` (diagnóstico do plugin), na ordem. */
  readonly logs: readonly string[]
  /** Descarrega o serviço do plugin (remove `ctx.btw` e o comando). */
  unloadService(): Promise<void>
  /** Linha de base do log de eventos do pai (para o diff do R2). */
  eventBaseline(): readonly string[]
  dispose(): Promise<void>
}

/** Enfileira uma mensagem do usuário no agente REAL e espera o turno assentar. */
async function sendTurn(dsh: Dsh, agent: Agent, text: string): Promise<void> {
  agent.followup(dsh.llm.createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }) as never)
  await agent.whenIdle()
}

/** Lê um serviço do contexto sem tipar `any`. */
function serviceOf<T>(ctx: Context, name: string): T {
  return (ctx as unknown as { get(name: string): unknown }).get(name) as T
}

/** Drena um gerador de chunks. */
async function drain(iterable: AsyncIterable<BtwChunk>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

/** Espera o fallback sair de `pending-settle` (sem timers falsos). */
async function waitForFallback(world: World): Promise<{ registered: boolean; reason?: string }> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const state = world.btw.status().fallbackCommand
    if (state.reason !== 'pending-settle') return state
    await new Promise<void>((resolve) => { setImmediate(resolve) })
  }
  throw new Error('fallbackCommand nunca saiu de pending-settle')
}

/** Executa um comando pelo `CommandRuntime` REAL (assinatura real do DSH). */
async function execute(
  world: World,
  line: string,
  signal: AbortSignal = new AbortController().signal,
): Promise<CommandExecutionLike | undefined> {
  return await world.commands.execute(world.agent, line, [], signal)
}

/** Nomes dos comandos efetivos do agente. */
function commandNames(world: World): string[] {
  return world.commands.list(world.agent).map(descriptor => descriptor.name)
}

/** Tipos dos eventos do pai (o oráculo do R2). */
function eventTypes(session: Session): string[] {
  return eventsOf(session).map(event => String(event.type))
}

/** Dados de um evento (nunca tipado: o teste só inspeciona campos conhecidos). */
function eventData(event: SessionEvent): Record<string, unknown> {
  return (event as unknown as { readonly data?: Record<string, unknown> }).data ?? {}
}

/** Resolve com a rejeição (falha o teste quando não houver). */
async function rejectionOf(promise: Promise<unknown>): Promise<Error & { readonly code?: string }> {
  try {
    await promise
  } catch (error) {
    assert.ok(error instanceof Error, 'a rejeição deveria ser um Error')
    return error as Error & { readonly code?: string }
  }
  assert.fail('esperava uma rejeição')
}

/**
 * Monta o mundo real: `Context` + dependências do `AgentLoop` + adaptador
 * roteirizado + `AgentLoop` + `CommandRuntime` + agente-pai REAL com um turno
 * concluído + serviço do plugin (montado como plugin Cordis).
 * @param options - config, superfície Web, loader falso, comando extra e script.
 * @returns o mundo (descartar com `dispose()`).
 */
async function createWorld(options: WorldOptions = {}): Promise<World> {
  if (SKIP !== false || src === undefined || CHECKOUT === undefined) throw new Error('sem checkout')
  const dsh = await loadDsh(LIBS)
  const ctx = new dsh.cordis.Context()
  const mount = ctx as unknown as MountSurface
  const logs: string[] = []
  ;(ctx as unknown as {
    logger: { exporter(exporter: { export(message: unknown): void }): () => void }
  }).logger.exporter({
    // O `ctx.logger` do Cordis entrega um Message com `args`; a linha legível é
    // a junção dos args string (mesmo formato do `onLog` dos testes da F3-04).
    export: (message: unknown) => {
      const args = typeof message === 'object' && message !== null
        ? (message as { readonly args?: readonly unknown[] }).args ?? []
        : []
      logs.push(args.map((arg: unknown) => (typeof arg === 'string' ? arg : String(arg))).join(' '))
    },
  })
  if (options.loader !== undefined) {
    const loader = options.loader
    mount.provide('loader', { await: () => loader })
  }
  if (options.webSurface !== undefined) {
    mount.provide(
      options.webSurface,
      options.webSurface === 'webApp' ? { getAdvertisedUrl: () => 'http://127.0.0.1:0' } : { version: 'test' },
    )
  }
  const testkit = dsh.agentLoopTestkit as {
    mountAgentLoopTestDependencies(scope: Context, config?: unknown): Promise<void>
  }
  await testkit.mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: 'You are a test assistant.' } })
  const adapter = createScriptedAdapter(dsh, {
    script: options.script ?? [{ blocks: [{ type: 'text', text: DEFAULT_ANSWER }] }],
    repeatLast: true,
  })
  const unregisterAdapter = adapter.register(ctx, ['scripted'])
  await mount.plugin(pluginOf(dsh, 'agentLoop'), { agents: [] })
  const commandsModule = await import(pathToFileURL(join(CHECKOUT, COMMANDS_LIB)).href) as { default: unknown }
  await mount.plugin(commandsModule.default)
  const commands = serviceOf<CommandsRuntimeLike>(ctx, 'commands')
  if (options.extraCommand !== undefined) {
    const extra = options.extraCommand
    commands.register({
      name: extra.name,
      description: extra.description,
      handler: () => ({ kind: 'success', text: 'comando de outro plugin' }),
    })
  }
  const agent = await (ctx as unknown as {
    agentLoop: { create(id: string, config: unknown): Promise<Agent> }
  }).agentLoop.create('parent-ctx-btw', { provider: 'scripted', model: 'scripted-model' })
  await sendTurn(dsh, agent, 'pergunta do pai')
  const module = await src.load<{
    BtwSidecarService: new (scope: Context, config?: unknown, seams?: unknown) => unknown
  }>('src/index.ts')
  const serviceFiber = mount.plugin(module.BtwSidecarService, options.config)
  await serviceFiber
  const btw = serviceOf<BtwApi>(ctx, 'btw')
  const session = agent.session
  let disposed = false
  const close = async (): Promise<void> => {
    if (disposed) return
    disposed = true
    try { unregisterAdapter() } catch { /* fibra já limpa */ }
    try {
      await (ctx as unknown as { fiber: { dispose(): Promise<void> } }).fiber.dispose()
    } catch { /* uma fibra já descartada é um descarte idempotente */ }
  }
  return {
    dsh,
    ctx,
    adapter,
    agent,
    session,
    sessionId: String(session.id),
    commands,
    btw,
    logs,
    async unloadService(): Promise<void> {
      await serviceFiber.dispose()
    },
    eventBaseline(): readonly string[] {
      return eventTypes(session)
    },
    async dispose(): Promise<void> {
      await close()
    },
  }
}

describe('ctx-btw (F4-01): API pública + fallback opt-in', { skip: SKIP }, () => {
  // ── (a) superfície pública ────────────────────────────────────────────────
  it('(a) ctx.btw expõe ask/list/clear/promote/status e apiVersion 1', async () => {
    const world = await createWorld()
    try {
      assert.equal(typeof world.btw.ask, 'function')
      assert.equal(typeof world.btw.list, 'function')
      assert.equal(typeof world.btw.clear, 'function')
      assert.equal(typeof world.btw.promote, 'function')
      assert.equal(typeof world.btw.status, 'function')
      const status = world.btw.status()
      assert.equal(status.apiVersion, 1)
      assert.equal(status.enabled, true)
      assert.equal(status.busy, false)
      assert.equal(status.promotion, 'unavailable')
      assert.equal(serviceOf<unknown>(world.ctx, 'typertGateway'), undefined, 'sem Typert/Remote montado')
    } finally {
      await world.dispose()
    }
  })

  // ── (b) ask sem Remote/Typert ─────────────────────────────────────────────
  it('(b) ask sem Remote/Typert entrega accepted, text-delta+, usage e done', async () => {
    const world = await createWorld({
      script: [{
        blocks: [{ type: 'text', text: 'resposta com uso', deltas: 2 }],
        usage: { inputTokens: 10, cacheReadTokens: 5, cacheWriteTokens: 0, outputTokens: 7 },
      }],
    })
    try {
      const chunks = await drain(world.btw.ask(world.sessionId, 'pergunta sem transporte'))
      const kinds = chunks.map(chunk => chunk.kind)
      assert.equal(chunks[0]?.kind, 'accepted', `primeiro chunk: ${kinds.join(',')}`)
      assert.ok(kinds.filter(kind => kind === 'text-delta').length >= 1, 'deveria haver text-delta')
      assert.equal(kinds.includes('usage'), true, 'deveria haver chunk usage')
      assert.ok(kinds.indexOf('usage') < kinds.indexOf('done'), 'usage antes do done')
      assert.equal(chunks.at(-1)?.kind, 'done', `último chunk: ${kinds.join(',')}`)
      assert.equal(kinds.includes('error'), false)
      const done = chunks.at(-1)
      if (done?.kind === 'done') assert.equal(done.exchange.answer, 'resposta com uso')
    } finally {
      await world.dispose()
    }
  })

  // ── (c) sideHistory: dono do fio ──────────────────────────────────────────
  it('(c) sideHistory definido ⇒ list continua vazio; indefinido ⇒ 1 troca no anel', async () => {
    const world = await createWorld()
    try {
      const withHistory = await drain(world.btw.ask(world.sessionId, 'primeira', { sideHistory: [] }))
      assert.equal(withHistory.at(-1)?.kind, 'done')
      assert.deepEqual([...world.btw.list(world.sessionId)], [], 'chamador dono do fio ⇒ nada no anel')

      const withoutHistory = await drain(world.btw.ask(world.sessionId, 'segunda'))
      assert.equal(withoutHistory.at(-1)?.kind, 'done')
      const stored = world.btw.list(world.sessionId)
      assert.equal(stored.length, 1, 'sem sideHistory o store é dono do fio')
      assert.equal(stored[0]?.question, 'segunda')
    } finally {
      await world.dispose()
    }
  })

  // ── (d) status padrão ─────────────────────────────────────────────────────
  it('(d) status() padrão: apiVersion 1 e fallbackCommand disabled', async () => {
    const world = await createWorld()
    try {
      await waitForFallback(world)
      const status = world.btw.status()
      assert.equal(status.apiVersion, 1)
      assert.deepEqual(status.fallbackCommand, { registered: false, reason: 'disabled' })
      assert.equal(status.busy, false)
      assert.equal(status.promotion, 'unavailable')
      const perSession = world.btw.status(world.sessionId)
      assert.equal(perSession.busy, false)
      assert.equal(perSession.history?.max, 20)
      assert.equal(perSession.promotionDelivery, 'parent')
      assert.equal(perSession.compat, 'ok')
    } finally {
      await world.dispose()
    }
  })

  // ── (e) desligado ⇒ nenhum comando ────────────────────────────────────────
  it('(e) desligado por padrão ⇒ commands.list NÃO contém btw', async () => {
    const world = await createWorld()
    try {
      assert.deepEqual(commandNames(world), [])
      assert.equal((await waitForFallback(world)).reason, 'disabled')
      assert.deepEqual(commandNames(world), [], 'nada é registrado depois do settle')
    } finally {
      await world.dispose()
    }
  })

  // ── (f) ligado sem Web ⇒ comando + R2 violado por design ──────────────────
  it('(f) ligado sem superfície Web: execute grava exatamente command/run + command/done', async () => {
    const world = await createWorld({ config: { fallbackCommand: { enabled: true } } })
    try {
      const state = await waitForFallback(world)
      assert.equal(state.registered, true)
      const descriptors = world.commands.list(world.agent)
      const descriptor = descriptors.find(entry => entry.name === 'btw')
      assert.ok(descriptor !== undefined, 'o comando btw deveria estar registrado')
      assert.equal(descriptor.description, FALLBACK_COMMAND_DESCRIPTION)

      world.adapter.setScript([{ blocks: [{ type: 'text', text: DEFAULT_ANSWER }] }], { repeatLast: true })
      const baseline = world.eventBaseline()
      const execution = await execute(world, '/btw pergunta lateral')
      assert.ok(execution !== undefined, 'o comando btw deveria resolver')
      assert.equal(execution.result.kind, 'success')
      assert.equal(execution.result.text, DEFAULT_ANSWER)

      const after = world.eventBaseline()
      const added = after.slice(baseline.length)
      assert.deepEqual(added, ['command/run', 'command/done'], `eventos novos no pai: ${added.join(',')}`)
      const events = eventsOf(world.session)
      const run = events[baseline.length]
      const done = events[baseline.length + 1]
      assert.ok(run !== undefined)
      assert.ok(done !== undefined)
      assert.equal(String(run.type), 'command/run')
      assert.equal(eventData(run)['name'], 'btw')
      assert.equal(Object.hasOwn(eventData(run), 'args'), false, 'recordInput:false ⇒ command/run sem args')
      assert.equal(String(done.type), 'command/done')
      assert.equal(eventData(done)['kind'], 'success')
      assert.equal(eventData(done)['text'], DEFAULT_ANSWER)
      // R2: o caminho público NUNCA grava no pai.
      const publicBaseline = world.eventBaseline()
      await drain(world.btw.ask(world.sessionId, 'pergunta pública'))
      assert.deepEqual(world.eventBaseline(), publicBaseline, 'ctx.btw.ask não grava na sessão-pai')
    } finally {
      await world.dispose()
    }
  })

  // ── (g) superfície Web ⇒ ignora + um aviso exato ──────────────────────────
  it('(g) ligado + clientModules ou webApp ⇒ não registra (web-surface) com UM aviso exato', async () => {
    for (const webSurface of ['clientModules', 'webApp'] as const) {
      const world = await createWorld({
        config: { fallbackCommand: { enabled: true } },
        webSurface,
      })
      try {
        const state = await waitForFallback(world)
        assert.deepEqual(state, { registered: false, reason: 'web-surface' }, `${webSurface}: estado`)
        assert.deepEqual(commandNames(world), [], `${webSurface}: nenhum comando registrado`)
        const warnings = world.logs.filter(line => line.includes('fallbackCommand ignorado'))
        assert.equal(warnings.length, 1, `${webSurface}: exatamente um aviso (${warnings.join(' | ')})`)
        assert.equal(warnings[0], FALLBACK_WEB_SURFACE_WARNING, `${webSurface}: texto exato do aviso`)
      } finally {
        await world.dispose()
      }
    }
  })

  // ── (h) nome já registrado ⇒ name-conflict, sem lançar ────────────────────
  it('(h) nome já registrado por outro plugin ⇒ name-conflict, não lança', async () => {
    const world = await createWorld({
      config: { fallbackCommand: { enabled: true } },
      extraCommand: { name: 'btw', description: 'comando de outro plugin' },
    })
    try {
      const state = await waitForFallback(world)
      assert.deepEqual(state, { registered: false, reason: 'name-conflict' })
      const warnings = world.logs.filter(line => line.includes('fallbackCommand ignorado'))
      assert.equal(warnings.length, 1)
      assert.ok(
        warnings[0]?.includes("nome 'btw' já registrado"),
        `aviso de conflito: ${String(warnings[0])}`,
      )
      assert.deepEqual(commandNames(world), ['btw'], 'o comando do outro plugin fica intacto')
      const execution = await execute(world, '/btw x')
      assert.ok(execution !== undefined)
      assert.equal(execution.result.text, 'comando de outro plugin')
    } finally {
      await world.dispose()
    }
  })

  // ── (i) pergunta vazia: reabre a última (R7) ou devolve o uso ────────────
  it('(i) /btw vazio reabre a última resposta; sem fio devolve o uso', async () => {
    const empty = await createWorld({ config: { fallbackCommand: { enabled: true } } })
    try {
      await waitForFallback(empty)
      const usage = await execute(empty, '/btw')
      assert.ok(usage !== undefined)
      assert.equal(usage.result.kind, 'error')
      assert.equal(usage.result.text, FALLBACK_USAGE_TEXT)
    } finally {
      await empty.dispose()
    }

    const world = await createWorld({
      config: { fallbackCommand: { enabled: true } },
      script: [{ blocks: [{ type: 'text', text: 'resposta guardada' }] }],
    })
    try {
      await waitForFallback(world)
      const asked = await drain(world.btw.ask(world.sessionId, 'pergunta com anel'))
      assert.equal(asked.at(-1)?.kind, 'done')
      const reopened = await execute(world, '/btw')
      assert.ok(reopened !== undefined)
      assert.equal(reopened.result.kind, 'success')
      assert.equal(reopened.result.text, 'resposta guardada')
    } finally {
      await world.dispose()
    }
  })

  // ── (j) erro esperado do ask ⇒ kind:'error' com btw/… ─────────────────────
  it("(j) erro do ask vira kind:'error' com btw/…", async () => {
    const world = await createWorld({
      config: { enabled: false, fallbackCommand: { enabled: true } },
    })
    try {
      const state = await waitForFallback(world)
      assert.equal(state.registered, true)
      const execution = await execute(world, '/btw pergunta qualquer')
      assert.ok(execution !== undefined)
      assert.equal(execution.result.kind, 'error')
      assert.match(String(execution.result.text), /^btw\/(disabled|compat|invalid-request|no-header|internal): /)
    } finally {
      await world.dispose()
    }
  })

  // ── (k) abort chega ao adaptador (hang) ───────────────────────────────────
  it('(k) abort por inv.signal chega ao adaptador (hang)', async () => {
    const world = await createWorld({ config: { fallbackCommand: { enabled: true } } })
    try {
      await waitForFallback(world)
      world.adapter.setScript([{ hang: true }], { repeatLast: true })
      // A 1.ª chamada do adaptador foi o turno do pai; a pergunta lateral é a 2.ª.
      const hung = world.adapter.hangReady(2)
      const controller = new AbortController()
      const pending = execute(world, '/btw pergunta pendente', controller.signal)
      await hung
      controller.abort(new Error('teste: usuário abortou'))
      const failure = await rejectionOf(pending)
      assert.match(failure.message, /abort/i)
      for (let attempt = 0; attempt < 200 && world.adapter.aborted === 0; attempt += 1) {
        await new Promise<void>((resolve) => { setImmediate(resolve) })
      }
      assert.equal(world.adapter.aborted, 1, 'o adaptador viu o abort do sinal do comando')
    } finally {
      await world.dispose()
    }
  })

  // ── (l) truncamento por maxResultChars ───────────────────────────────────
  it('(l) resposta maior que maxResultChars é truncada com [truncated]', async () => {
    const world = await createWorld({
      config: { fallbackCommand: { enabled: true, maxResultChars: 200 } },
    })
    try {
      await waitForFallback(world)
      world.adapter.setScript([{ blocks: [{ type: 'text', text: 'y'.repeat(500) }] }], { repeatLast: true })
      const execution = await execute(world, '/btw pergunta longa')
      assert.ok(execution !== undefined)
      assert.equal(execution.result.kind, 'success')
      const text = String(execution.result.text)
      assert.ok(text.endsWith('\n[truncated]'), 'marcador de corte no fim')
      assert.equal(text.slice(0, 200), 'y'.repeat(200))
    } finally {
      await world.dispose()
    }
  })

  // ── (m) descarregar o plugin remove comando e serviço ────────────────────
  it('(m) descarregar o plugin remove o comando E o serviço ctx.btw', async () => {
    const world = await createWorld({ config: { fallbackCommand: { enabled: true } } })
    try {
      await waitForFallback(world)
      assert.deepEqual(commandNames(world), ['btw'])
      assert.notEqual(serviceOf<unknown>(world.ctx, 'btw'), undefined)
      await world.unloadService()
      assert.equal(serviceOf<unknown>(world.ctx, 'btw'), undefined, 'ctx.btw removido no unload')
      assert.deepEqual(commandNames(world), [], 'comando removido no unload')
    } finally {
      await world.dispose()
    }
  })

  // ── (n) whenSettled pendente ⇒ nada até assentar ─────────────────────────
  it('(n) whenSettled pendente ⇒ pending-settle até a árvore assentar', async () => {
    let release: () => void = () => {}
    const settled = new Promise<void>((resolve) => { release = resolve })
    const world = await createWorld({
      config: { fallbackCommand: { enabled: true } },
      loader: settled,
    })
    try {
      await new Promise<void>((resolve) => { setImmediate(resolve) })
      assert.deepEqual(world.btw.status().fallbackCommand, { registered: false, reason: 'pending-settle' })
      assert.deepEqual(commandNames(world), [], 'nada registrado antes do settle')
      release()
      const state = await waitForFallback(world)
      assert.deepEqual(state, { registered: true })
      assert.deepEqual(commandNames(world), ['btw'])
    } finally {
      await world.dispose()
    }
  })
})

// ────────────────────────────────────────────────────────────────────────────
// Unit: `installFallbackCommand` com seams FALSOS (sem DSH, sem Cordis)
//
// Cobre a máquina de estados e o handler do fallback direto no fonte — é
// também a base da cobertura de linhas de `src/host/fallback-command.ts`
// (o teste de integração acima roda o MESMO código pela árvore transpilada).
// ────────────────────────────────────────────────────────────────────────────

/** Opções do harness falso do fallback. */
interface FallbackFakeOptions {
  readonly commands?: 'present' | 'absent' | 'conflict'
  readonly web?: boolean
  /** `whenSettled` pendente até {@link FallbackFake.settle}. */
  readonly pending?: boolean
  readonly script?: readonly BtwChunk[]
  readonly history?: readonly BtwExchange[]
  readonly askThrows?: boolean
  /** `ctx.effect` que lança (fibra já descartada). */
  readonly effectThrows?: boolean
}

/** Harness falso: seams injetados + o que o handler produziu. */
interface FallbackFake {
  readonly deps: FallbackCommandDeps
  readonly warnings: string[]
  readonly registered: CommandDefinitionLike[]
  readonly unregistrations: number
  readonly calls: { getCommands: number; detectWebSurface: number; whenSettled: number; effect: number }
  run(invocation: CommandInvocationLike): Promise<CommandResultLike>
  dispose(): void
  settle(): void
}

/** Chunk `accepted` de fábrica. */
function acceptedChunk(exchangeId = 'ex-1'): BtwChunk {
  return { kind: 'accepted', exchangeId, openTurn: false, route: { provider: 'p', model: 'm' } }
}

/** Troca de fábrica (JSON puro do fio). */
function exchangeOf(answer: string, extra: Partial<BtwExchange> = {}): BtwExchange {
  return { id: 'ex-1', question: 'q', answer, at: '2026-12-04T00:00:00.000Z', openTurn: false, ...extra }
}

/** Espera as microtasks/tarefas do `settleAndRegister` (sem timers longos). */
async function flush(): Promise<void> {
  await new Promise<void>((resolve) => { setImmediate(resolve) })
}

/** Invocação falsa do comando (agente mínimo com sessão). */
function fakeInvocation(rawInput: string, signal: AbortSignal = new AbortController().signal): CommandInvocationLike {
  return { agent: { session: { id: 'session-1' } }, rawInput, signal }
}

/** Configuração do fallback resolvida (com override). */
function fallbackConfig(partial: DeepPartial<BtwConfig> = {}): BtwConfig['fallbackCommand'] {
  return resolveConfig({ fallbackCommand: { enabled: true }, ...partial }).fallbackCommand
}

/**
 * Monta as dependências falsas do fallback, sem Cordis/DSH.
 * @param options - serviços presentes, script e modos de falha.
 * @returns o harness com contrato de registro/estado observável.
 */
function fakeFallback(options: FallbackFakeOptions = {}): FallbackFake {
  const warnings: string[] = []
  const registered: CommandDefinitionLike[] = []
  const calls = { getCommands: 0, detectWebSurface: 0, whenSettled: 0, effect: 0 }
  let unregistrations = 0
  let resolveSettle: (() => void) | undefined
  const pending = options.pending === true
    ? new Promise<void>((resolve) => { resolveSettle = resolve })
    : undefined
  let disposeEffect: (() => void) | undefined
  const btw: FallbackCommandDeps['btw'] = {
    async *ask(): AsyncGenerator<BtwChunk> {
      if (options.askThrows === true) throw new Error('ask explodiu')
      for (const chunk of options.script ?? []) yield chunk
    },
    list: () => options.history ?? [],
  }
  const deps: FallbackCommandDeps = {
    getCommands: () => {
      calls.getCommands += 1
      if (options.commands === 'absent') return undefined
      return {
        register(definition: CommandDefinitionLike): () => unknown {
          if (options.commands === 'conflict') throw new Error('comando já registrado')
          registered.push(definition)
          return () => { unregistrations += 1 }
        },
      }
    },
    detectWebSurface: () => {
      calls.detectWebSurface += 1
      return options.web === true
        ? { present: true, via: ['webApp'] as const }
        : { present: false, via: [] as const }
    },
    whenSettled: async () => {
      calls.whenSettled += 1
      if (pending !== undefined) await pending
    },
    btw,
    logger: { warn: (line: string) => { warnings.push(line) } },
    effect: (body: () => () => void) => {
      calls.effect += 1
      if (options.effectThrows === true) throw new Error('INACTIVE_EFFECT')
      disposeEffect = body()
      return disposeEffect
    },
  }
  return {
    deps,
    warnings,
    registered,
    get unregistrations(): number { return unregistrations },
    calls,
    async run(invocation: CommandInvocationLike): Promise<CommandResultLike> {
      const definition = registered[0]
      if (definition === undefined) throw new Error('nenhum comando foi registrado')
      return await definition.handler(invocation)
    },
    dispose(): void { disposeEffect?.() },
    settle(): void { resolveSettle?.() },
  }
}

describe('fallback-command (unit, seams falsos)', () => {
  test('unit 1: desligado (padrão) ⇒ disabled, sem registro, timer ou efeito', async () => {
    const fake = fakeFallback()
    const handle = installFallbackCommand(fake.deps, resolveConfig().fallbackCommand)
    await flush()
    assert.deepEqual(handle.state(), { registered: false, reason: 'disabled' })
    assert.equal(fake.calls.getCommands, 0)
    assert.equal(fake.calls.whenSettled, 0)
    assert.equal(fake.calls.effect, 0)
    assert.deepEqual(fake.warnings, [])
  })

  test('unit 2: ligado sem Web ⇒ pending-settle, registra após o settle e remove no dispose', async () => {
    const fake = fakeFallback({ pending: true })
    const handle = installFallbackCommand(fake.deps, fallbackConfig())
    assert.deepEqual(handle.state(), { registered: false, reason: 'pending-settle' })
    await flush()
    assert.deepEqual(handle.state(), { registered: false, reason: 'pending-settle' })
    assert.equal(fake.registered.length, 0)
    fake.settle()
    await flush()
    assert.deepEqual(handle.state(), { registered: true })
    const definition = fake.registered[0]
    assert.ok(definition !== undefined)
    assert.equal(definition.name, 'btw')
    assert.equal(definition.description, FALLBACK_COMMAND_DESCRIPTION)
    assert.equal(definition.input?.hint, '<question>')
    assert.equal(definition.recordInput, false)
    fake.dispose()
    fake.dispose()
    assert.equal(fake.unregistrations, 1, 'disposer do register chamado UMA vez')
  })

  test('unit 3: ligado sem ctx.commands ⇒ commands-unavailable', async () => {
    const fake = fakeFallback({ commands: 'absent' })
    const handle = installFallbackCommand(fake.deps, fallbackConfig())
    await flush()
    assert.deepEqual(handle.state(), { registered: false, reason: 'commands-unavailable' })
    assert.deepEqual(fake.warnings, [])
  })

  test('unit 4: ligado + superfície Web ⇒ web-surface + UM aviso com o texto exato', async () => {
    const fake = fakeFallback({ web: true })
    const handle = installFallbackCommand(fake.deps, fallbackConfig())
    await flush()
    assert.deepEqual(handle.state(), { registered: false, reason: 'web-surface' })
    assert.deepEqual(fake.warnings, [FALLBACK_WEB_SURFACE_WARNING])
  })

  test('unit 5: nome em conflito ⇒ name-conflict + aviso, sem lançar', async () => {
    const fake = fakeFallback({ commands: 'conflict' })
    let handle: ReturnType<typeof installFallbackCommand> | undefined
    assert.doesNotThrow(() => { handle = installFallbackCommand(fake.deps, fallbackConfig()) })
    await flush()
    assert.deepEqual(handle?.state(), { registered: false, reason: 'name-conflict' })
    assert.ok(fake.warnings[0]?.includes("nome 'btw' já registrado"), String(fake.warnings[0]))
  })

  test('unit 6: handler prefere done.exchange.answer e soma text-delta/usage', async () => {
    const fake = fakeFallback({
      script: [
        acceptedChunk(),
        { kind: 'text-delta', text: 'parcial ' },
        { kind: 'usage', usage: { inputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 1, cacheHitRatio: null, costUsd: null } },
        { kind: 'done', exchange: exchangeOf('resposta final') },
      ],
    })
    installFallbackCommand(fake.deps, fallbackConfig())
    await flush()
    const result = await fake.run(fakeInvocation('  pergunta  '))
    assert.deepEqual(result, { kind: 'success', text: 'resposta final' })
  })

  test("unit 7: chunk terminal error do ask ⇒ kind:'error' com '<code>: <message>'", async () => {
    const fake = fakeFallback({
      script: [
        acceptedChunk(),
        { kind: 'error', code: 'btw/busy', message: 'ocupado', retryable: true },
      ],
    })
    installFallbackCommand(fake.deps, fallbackConfig())
    await flush()
    const result = await fake.run(fakeInvocation('pergunta'))
    assert.deepEqual(result, { kind: 'error', text: 'btw/busy: ocupado' })
  })

  test('unit 8: exceção do ask ⇒ kind:error btw/internal', async () => {
    const fake = fakeFallback({ askThrows: true })
    installFallbackCommand(fake.deps, fallbackConfig())
    await flush()
    const result = await fake.run(fakeInvocation('pergunta'))
    assert.equal(result.kind, 'error')
    assert.match(result.text ?? '', /^btw\/internal: /)
  })

  test('unit 9: degradação tool-call-attempt e max-tokens acrescentam os marcadores', async () => {
    const cases = [
      { degraded: 'tool-call-attempt' as const, suffix: FALLBACK_NO_TOOLS_SUFFIX },
      { degraded: 'max-tokens' as const, suffix: FALLBACK_MAX_TOKENS_SUFFIX },
    ]
    for (const entry of cases) {
      const fake = fakeFallback({
        script: [{ kind: 'done', exchange: exchangeOf('resposta', { degraded: entry.degraded }) }],
      })
      installFallbackCommand(fake.deps, fallbackConfig())
      await flush()
      const result = await fake.run(fakeInvocation('pergunta'))
      assert.equal(result.kind, 'success')
      assert.ok((result.text ?? '').endsWith(`\n${entry.suffix}`), `${entry.degraded}: ${String(result.text)}`)
    }
  })

  test('unit 10: maxResultChars corta com [truncated] e showUsage fecha com a linha de uso', async () => {
    const long = fakeFallback({
      script: [{
        kind: 'done',
        exchange: exchangeOf('z'.repeat(300), {
          usage: { inputTokens: 10, cacheReadTokens: 5, cacheWriteTokens: 0, outputTokens: 7, cacheHitRatio: 0.5, costUsd: 0.012345 },
        }),
      }],
    })
    installFallbackCommand(long.deps, fallbackConfig({ fallbackCommand: { enabled: true, showUsage: true, maxResultChars: 200 } }))
    await flush()
    const truncated = await long.run(fakeInvocation('pergunta'))
    assert.equal(truncated.kind, 'success')
    const text = truncated.text ?? ''
    assert.ok(text.startsWith('z'.repeat(200)), 'corte exato em maxResultChars')
    assert.ok(text.includes('\n[truncated]'), 'marcador do corte')
    assert.ok(
      text.endsWith('— tokens in/cache/out: 10/5/7 · cache 50% · custo ≈ US$ 0.012345'),
      `linha de uso: ${text.slice(-120)}`,
    )

    const missing = fakeFallback({
      script: [{
        kind: 'done',
        exchange: exchangeOf('curta', {
          usage: { inputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 2, cacheHitRatio: null, costUsd: null },
        }),
      }],
    })
    installFallbackCommand(missing.deps, fallbackConfig({ fallbackCommand: { enabled: true, showUsage: true } }))
    await flush()
    const usage = await missing.run(fakeInvocation('pergunta'))
    assert.ok((usage.text ?? '').endsWith('cache n/d · custo ≈ n/d'), String(usage.text))
  })

  test('unit 11: /btw vazio reabre a última troca; sem troca devolve o uso', async () => {
    const withHistory = fakeFallback({ history: [exchangeOf('resposta antiga')] })
    installFallbackCommand(withHistory.deps, fallbackConfig())
    await flush()
    assert.deepEqual(await withHistory.run(fakeInvocation('   ')), { kind: 'success', text: 'resposta antiga' })

    const withoutHistory = fakeFallback({ history: [] })
    installFallbackCommand(withoutHistory.deps, fallbackConfig())
    await flush()
    assert.deepEqual(await withoutHistory.run(fakeInvocation('')), { kind: 'error', text: FALLBACK_USAGE_TEXT })
  })

  test('unit 12: dispose ANTES do settle impede o registro tardio', async () => {
    const fake = fakeFallback({ pending: true })
    const handle = installFallbackCommand(fake.deps, fallbackConfig())
    fake.dispose()
    fake.settle()
    await flush()
    assert.equal(fake.registered.length, 0)
    assert.deepEqual(handle.state(), { registered: false, reason: 'disabled' })
    assert.equal(fake.calls.getCommands, 0)
  })

  test('unit 13: ctx.effect morto (INACTIVE_EFFECT) não derruba o boot', async () => {
    const fake = fakeFallback({ effectThrows: true })
    assert.doesNotThrow(() => installFallbackCommand(fake.deps, fallbackConfig()))
    await flush()
    assert.equal(fake.calls.getCommands, 0)
  })
})
