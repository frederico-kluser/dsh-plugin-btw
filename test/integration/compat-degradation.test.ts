/**
 * Testes de integração Host do `dsh-compat` (F1-01, T2 do ROADMAP §7.2):
 * degradação segura com `ctx` falso (I1–I5) e composição REAL do Cordis +
 * `LlmRuntime` do checkout (I6, mundo).
 *
 * I6 só pula quando `DSH_CHECKOUT` NÃO está definido; com o checkout presente
 * ele RODA (PASSO 4 do ROADMAP: `DSH_CHECKOUT=… node --test …`).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { initDshCompat, probeDsh } from '../../src/host/dsh-compat.ts'
import type { CompatHandle } from '../../src/host/dsh-compat.ts'

/** Checkout do DSH (os testes de mundo só pulam quando isto é `undefined`). */
const DSH = process.env['DSH_CHECKOUT']

/** Motivo de skip do I6 (string vazia = rodar). */
const SKIP_WORLD = DSH === undefined ? 'DSH_CHECKOUT não definido: teste de mundo pulado' : false

type AnyRecord = Record<string, unknown>

/** Chama `initDshCompat` exigindo que ele NÃO lance e devolve o handle. */
function initNoThrow(ctx: unknown, options?: Parameters<typeof initDshCompat>[1]): CompatHandle {
  let handle: CompatHandle | undefined
  assert.doesNotThrow(() => { handle = initDshCompat(ctx, options) })
  assert.ok(handle !== undefined, 'initDshCompat deveria devolver um handle sem lançar')
  return handle
}

// ────────────────────────────────────────────────────────────────────────────
// ctx falso mínimo (o das unidades cobre o resto)
// ────────────────────────────────────────────────────────────────────────────

interface FakeCtxOptions {
  llm?: unknown
  agents?: unknown
  subagents?: unknown
  sessionLogDeepSeek?: unknown
  typertGateway?: unknown
}

interface FakeCtx {
  readonly services: Map<string, unknown>
  readonly calls: { effects: number, readonly warnings: string[] }
  readonly logger: { warn(line: string): void }
  get(name: string): unknown
  effect(execute: () => () => void): () => void
  install(name: string, value: unknown): void
  uninstall(name: string): void
  triggerEffect(): void
}

/** Cria um `ctx` falso com serviços injetáveis e um `ctx.effect` observável. */
function fakeCtx(options: FakeCtxOptions = {}): FakeCtx {
  const services = new Map<string, unknown>()
  for (const name of ['llm', 'agents', 'subagents', 'sessionLogDeepSeek', 'typertGateway'] as const) {
    const value = options[name]
    if (value !== undefined) services.set(name, value)
  }
  const calls: FakeCtx['calls'] = { effects: 0, warnings: [] }
  const effectDisposers: (() => void)[] = []
  return {
    services,
    calls,
    logger: { warn: (line: string) => { calls.warnings.push(line) } },
    get(name: string): unknown {
      return services.get(name)
    },
    effect(execute: () => () => void): () => void {
      calls.effects += 1
      const disposer = execute()
      effectDisposers.push(disposer)
      return disposer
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
}

/** Serviço `llm` falso completo. */
function fakeLlm(): AnyRecord {
  return {
    prepareCall: async () => ({ config: {} }),
    stream: () => { throw new Error('stream não deveria ser chamado no probe') },
  }
}

/** Serviço `agents` falso com um agente vivo de sessão completa. */
function fakeAgents(): AnyRecord {
  const session = {
    requestHeader: () => undefined,
    deriveMessages: () => [],
    toolHistory: () => ({ tools: [], updates: [] }),
  }
  const agent = { id: 'session-1', status: 'idle', session }
  return {
    get: (id: unknown) => (id === 'session-1' ? agent : undefined),
    list: () => [agent],
    turnBoundaryOf: () => ({
      openTurnStartSeq: null,
      lastStepStartSeq: null,
      lastStepBoundary: null,
      lastTurn: 0,
    }),
  }
}

/** Serviço `subagents` falso completo. */
function fakeSubagents(): AnyRecord {
  return { getProvider: () => undefined, resolveMaxDepth: () => 3, startActivation: async () => ({}) }
}

/** Logger capturador. */
function captor(lines: string[]): { warn(line: string): void } {
  return { warn: (line: string) => { lines.push(line) } }
}

// ────────────────────────────────────────────────────────────────────────────
// I1 — nunca lança em ctx hostil
// ────────────────────────────────────────────────────────────────────────────

test('I1: initDshCompat nunca lança nos ctx hostis e devolve degraded:true', () => {
  const hostile: { name: string, ctx: unknown, options: { logger?: { warn(line: string): void } } }[] = [
    { name: 'só effect', ctx: { effect: (execute: () => () => void) => execute() }, options: {} },
    { name: 'só get', ctx: { get: () => undefined }, options: {} },
    { name: 'get lança', ctx: { get: () => { throw new Error('boom') } }, options: {} },
    {
      name: 'effect lança INACTIVE_EFFECT',
      ctx: { get: () => undefined, effect: () => { throw new Error('INACTIVE_EFFECT') } },
      options: {},
    },
    {
      name: 'logger.warn lança',
      ctx: { get: () => undefined },
      options: { logger: { warn: () => { throw new Error('warn boom') } } },
    },
    { name: '{}', ctx: {}, options: {} },
    { name: 'undefined', ctx: undefined, options: {} },
    { name: 'null', ctx: null, options: {} },
    { name: '42', ctx: 42, options: {} },
  ]
  for (const entry of hostile) {
    const handle = initNoThrow(entry.ctx, { logger: captor([]), ...entry.options })
    assert.equal(handle.degraded, true, `${entry.name}: deveria degradar`)
    assert.match(handle.diagnostic, /^\[dsh-btw\]/, `${entry.name}: diagnóstico`)
    assert.ok(handle.compatError() !== undefined, `${entry.name}: compatError deveria existir`)
  }
})

// ────────────────────────────────────────────────────────────────────────────
// I2 — exatamente 1 linha quando degradado; 0 quando completo
// ────────────────────────────────────────────────────────────────────────────

test('I2: degradado ⇒ exatamente 1 linha [dsh-btw] (sem \\n); completo ⇒ 0 linhas', () => {
  const lines: string[] = []
  const degraded = initDshCompat(fakeCtx(), { logger: captor(lines) })
  assert.equal(degraded.degraded, true)
  assert.equal(lines.length, 1)
  const line = lines[0] ?? ''
  assert.ok(line.startsWith('[dsh-btw]'))
  assert.equal(line.includes('\n'), false)
  assert.equal(line, degraded.diagnostic)
  assert.ok(line.includes(degraded.problemSummary), 'a linha cita o problemSummary')
  assert.ok(line.length <= 300, `linha com ${line.length} chars (máx. 300)`)

  const okLines: string[] = []
  const ok = initDshCompat(fakeCtx({
    llm: fakeLlm(),
    agents: fakeAgents(),
    subagents: fakeSubagents(),
    sessionLogDeepSeek: { registerExclusion: () => async () => {} },
    typertGateway: {},
  }), { logger: captor(okLines) })
  assert.equal(ok.degraded, false)
  assert.equal(okLines.length, 0)
  assert.ok(ok.diagnostic.startsWith('[dsh-btw] compat ok'))
  assert.equal(ok.problemSummary, '')

  // fallback 1: ctx.logger quando não há options.logger
  const viaCtx = fakeCtx()
  initDshCompat(viaCtx)
  assert.equal(viaCtx.calls.warnings.length, 1)
  assert.ok((viaCtx.calls.warnings[0] ?? '').startsWith('[dsh-btw]'))

  // fallback 2: options.logger sem warn válido ⇒ ctx.logger
  const invalidLogger = fakeCtx()
  initDshCompat(invalidLogger, { logger: {} as { warn(line: string): void } })
  assert.equal(invalidLogger.calls.warnings.length, 1)

  // fallback 3: console.warn (sem ctx.logger)
  const originalWarn = console.warn
  const consoleLines: string[] = []
  console.warn = (message?: unknown) => { consoleLines.push(String(message)) }
  try {
    initDshCompat({ get: () => undefined })
  } finally {
    console.warn = originalWarn
  }
  assert.equal(consoleLines.length, 1)
  assert.ok((consoleLines[0] ?? '').startsWith('[dsh-btw]'))

  // versão gigante é truncada para ≤ 300 chars e continua em 1 linha
  const hugeLines: string[] = []
  initDshCompat(fakeCtx(), {
    logger: captor(hugeLines),
    deps: {
      env: { DSH_INSTALL_DIR: '/dsh' },
      readFile: () => JSON.stringify({ name: '@deepseek-ai/dsh', version: '9'.repeat(500) }),
    },
  })
  assert.equal(hugeLines.length, 1)
  assert.ok((hugeLines[0] ?? '').length <= 300)
  assert.equal((hugeLines[0] ?? '').includes('\n'), false)
})

// ────────────────────────────────────────────────────────────────────────────
// I3 — ctx.effect 1× e disposer marca disposed; dispose() idempotente
// ────────────────────────────────────────────────────────────────────────────

test('I3: ctx.effect é chamado 1× e o disposer da fibra marca handle.disposed', () => {
  const ctx = fakeCtx()
  const handle = initDshCompat(ctx, { logger: captor([]) })
  assert.equal(ctx.calls.effects, 1)
  assert.equal(handle.disposed, false)
  ctx.triggerEffect()
  assert.equal(handle.disposed, true)
  assert.doesNotThrow(() => {
    handle.dispose()
    handle.dispose()
  })
  assert.equal(handle.disposed, true)

  // ctx sem effect: não registra nada e continua sem lançar
  const noEffect = initDshCompat({ get: () => undefined }, { logger: captor([]) })
  assert.equal(noEffect.disposed, false)
  assert.doesNotThrow(() => noEffect.dispose())
  assert.equal(noEffect.disposed, true)
})

// ────────────────────────────────────────────────────────────────────────────
// I4 — compatError() acionável só no modo degradado
// ────────────────────────────────────────────────────────────────────────────

test('I4: compatError() tem code btw/compat e retryable:false só quando degradado', () => {
  const degraded = initDshCompat(fakeCtx(), { logger: captor([]) })
  const error = degraded.compatError()
  assert.ok(error !== undefined)
  assert.equal(error?.code, 'btw/compat')
  assert.equal(error?.retryable, false)
  assert.ok((error?.message ?? '').includes(degraded.problemSummary))
  assert.match(error?.message ?? '', /docs\/CONTRACTS\.md/)
  assert.match(error?.message ?? '', /update the plugin/)

  const ok = initDshCompat(fakeCtx({
    llm: fakeLlm(),
    agents: fakeAgents(),
    subagents: fakeSubagents(),
    sessionLogDeepSeek: { registerExclusion: () => async () => {} },
    typertGateway: {},
  }), { logger: captor([]) })
  assert.equal(ok.compatError(), undefined)
})

// ────────────────────────────────────────────────────────────────────────────
// I5 — reprobe() recupera sem logar de novo
// ────────────────────────────────────────────────────────────────────────────

test('I5: reprobe() depois de instalar o serviço que faltava ⇒ degraded:false, sem linha nova', () => {
  const ctx = fakeCtx()
  const lines: string[] = []
  const handle = initDshCompat(ctx, { logger: captor(lines) })
  assert.equal(handle.degraded, true)
  assert.equal(lines.length, 1)

  ctx.install('llm', fakeLlm())
  ctx.install('agents', fakeAgents())
  ctx.install('subagents', fakeSubagents())
  ctx.install('sessionLogDeepSeek', { registerExclusion: () => async () => {} })
  ctx.install('typertGateway', {})

  const probe = handle.reprobe()
  assert.equal(probe.ok, true)
  assert.equal(handle.probe.ok, true)
  assert.equal(handle.degraded, false)
  assert.equal(handle.compatError(), undefined)
  assert.equal(lines.length, 1, 'reprobe NÃO loga de novo')

  // remover o serviço essencial degrada de novo, ainda sem logar
  ctx.uninstall('llm')
  assert.equal(handle.reprobe().ok, false)
  assert.equal(handle.degraded, true)
  assert.ok(handle.compatError() !== undefined)
  assert.equal(lines.length, 1, 'reprobe NÃO loga de novo (degradando)')
})

// ────────────────────────────────────────────────────────────────────────────
// I6 — mundo: Context real do Cordis + LlmRuntime real do checkout
// ────────────────────────────────────────────────────────────────────────────

/** Carrega o `@deepseek-ai/cordis` do checkout (require ESM; fallback import). */
async function loadCordis(checkout: string): Promise<{ Context: new () => AnyRecord }> {
  try {
    const requireFromLlm = createRequire(join(checkout, 'packages/llm/llm/package.json'))
    return requireFromLlm('@deepseek-ai/cordis') as { Context: new () => AnyRecord }
  } catch {
    return await import(pathToFileURL(join(checkout, 'vendor/cordis/lib/index.js')).href) as { Context: new () => AnyRecord }
  }
}

/** Carrega a composição REAL mínima do I6 (Cordis + LlmRuntime do `lib/`). */
async function loadRealComposition(checkout: string): Promise<{ cordis: { Context: new () => AnyRecord }, llmModule: AnyRecord }> {
  try {
    const cordis = await loadCordis(checkout)
    const llmModule = await import(pathToFileURL(join(checkout, 'packages/llm/llm/lib/index.js')).href) as AnyRecord
    return { cordis, llmModule }
  } catch (error) {
    assert.fail(
      `Erro: composição real do DSH indisponível em ${checkout}: ${String(error)} — `
      + 'Solução: rode "pnpm run build" no checkout do DSH',
    )
  }
}

test('I6 (mundo): probeDsh e initDshCompat contra o LlmRuntime REAL do checkout', { skip: SKIP_WORLD }, async () => {
  const checkout = DSH as string
  const { cordis, llmModule } = await loadRealComposition(checkout)
  const ctx = new cordis.Context() as AnyRecord & {
    fiber: { dispose(): Promise<void> }
  }
  await (ctx['plugin'] as (plugin: unknown) => PromiseLike<unknown>)((llmModule as AnyRecord)['default'])

  const deps = { env: { DSH_INSTALL_DIR: join(checkout, 'apps/cli') } }
  const probe = probeDsh(ctx, deps)
  assert.equal(probe.features.llmPrepareCall, true, 'LlmRuntime real sem prepareCall (seam llm.prepareCall)')
  assert.equal(probe.features.llmStream, true, 'LlmRuntime real sem stream (seam llm.stream)')
  assert.ok(probe.problems.includes('service:agents'), `problems: ${probe.problems.join(', ')}`)
  assert.equal(probe.ok, false)
  assert.equal(probe.features.requestHeader, 'deferred')

  const lines: string[] = []
  const handle = initDshCompat(ctx, {
    logger: captor(lines),
    deps,
  })
  assert.equal(handle.degraded, true)
  assert.equal(lines.length, 1, 'uma linha [dsh-btw] pois agents falta')
  assert.ok((lines[0] ?? '').startsWith('[dsh-btw]'))
  assert.equal((lines[0] ?? '').includes('\n'), false)
  assert.equal(probe.version, '0.2.3-alpha.3', 'versão informativa lida de apps/cli/package.json')

  assert.equal(handle.disposed, false)
  await ctx.fiber.dispose()
  assert.equal(handle.disposed, true, 'o efeito na fibra real precisa marcar disposed')
})
