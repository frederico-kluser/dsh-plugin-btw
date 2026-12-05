/**
 * F2-07 — autorização por sessão no Remote `btw` (N5/ADR-14; Q14).
 *
 * Matriz A1–A8 do ROADMAP sobre o Gateway IN-PROCESS real do DSH
 * (`Context` + `TypertRegistry` + `RemoteAccessService` + `TypertGatewayService`
 * + `Peer`, na ordem de `gateway-access.host.spec.ts:201-203`) e o recurso
 * `session` derivado do 1º parâmetro de topo `sessionId` (cópia de
 * `api/session-controller/src/session-resource.ts:22-38`).
 *
 * **Transporte `(b)` do ADR-02** (o já mesclado pela F2-01): o `ask` do
 * ROADMAP é `start` (ACK unário) + `watch` (stream). Duas adaptações literais:
 * - onde o ROADMAP diz "o ask emite accepted…done", o teste faz `start` + `watch`
 *   e coleta `accepted…done` pelo stream;
 * - onde diz "recebe o chunk `btw/busy`/`{kind:'error',code}`", a recusa da
 *   chamada unária chega como `RemoteError` `btw/<código>` (D2 de `remote.ts`);
 *   a gramática de CHUNKS do núcleo é verificada em A7 chamando o gerador do
 *   Cordis (`ctx.btw.ask`) diretamente.
 *
 * A1–A5 usam um núcleo FALSO (só ACL): nada de LLM/sessão. A6/A7 usam o
 * `BtwCore` REAL via `composeLight` (F1-06) com sessões com histórico. Sem
 * `DSH_CHECKOUT` (ou sem `lib/`) a suíte é pulada com mensagem clara; no Mac a
 * execução esperada é `# skipped 0`.
 */

import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { transpileSrc } from '../helpers/transpile-src.ts'
import { composeLight } from '../helpers/composition.ts'
import type { ComposeLightOptions, LightComposition } from '../helpers/composition.ts'
import { errorChunk } from '../../src/shared/errors.ts'
import type { BtwErrorDetails } from '../../src/shared/errors.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'
import type { BtwCorePort, BtwPromotePort, BtwRemoteApi, BtwRemoteDeps, BtwThreadPort } from '../../src/host/remote.ts'
import { BTW_REMOTE_ACTIONS, btwSessionRole, ownsExchange } from '../../src/host/authz.ts'

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const CHECKOUT = process.env['DSH_CHECKOUT']
/** Módulos do checkout usados pela matriz + pela composição light (A6/A7). */
const REQUIRED = [
  'vendor/cordis/lib/index.js',
  'packages/typert/protocol/lib/index.js',
  'packages/typert/registry/lib/index.js',
  'packages/api/remote-access/lib/index.js',
  'packages/api/gateway/lib/index.js',
  'packages/client/connection/lib/index.js',
  'packages/llm/llm/lib/index.js',
  'packages/core/session/lib/index.js',
  'packages/session/session-projection/lib/index.js',
  'packages/util/launch-environment/lib/index.js',
]
const missing = CHECKOUT === undefined
  ? REQUIRED
  : REQUIRED.filter(relative => !existsSync(join(CHECKOUT, relative)))
const SKIP: string | false = missing.length === 0
  ? false
  : `set DSH_CHECKOUT to a built DeepSeek Harness checkout (missing: ${missing.join(', ')})`

/** Importa um módulo do checkout por file URL (singletons reais, ADR-11). */
async function loadCheckout(relative: string): Promise<Record<string, any>> {
  if (CHECKOUT === undefined) throw new Error('sem DSH_CHECKOUT')
  return (await import(pathToFileURL(join(CHECKOUT, relative)).href)) as Record<string, any>
}

/** Árvore do DSH carregada uma vez por processo (só quando a suíte roda). */
const dsh = SKIP === false
  ? await (async () => {
      const cordis = await loadCheckout('vendor/cordis/lib/index.js')
      const protocol = await loadCheckout('packages/typert/protocol/lib/index.js')
      const registryModule = await loadCheckout('packages/typert/registry/lib/index.js')
      const remoteAccessModule = await loadCheckout('packages/api/remote-access/lib/index.js')
      const gatewayModule = await loadCheckout('packages/api/gateway/lib/index.js')
      const connectionModule = await loadCheckout('packages/client/connection/lib/index.js')
      return {
        Context: cordis['Context'] as any,
        protocol: protocol as Record<string, any>,
        registry: registryModule['default'] ?? registryModule,
        remoteAccess: remoteAccessModule['default'] ?? remoteAccessModule,
        gateway: gatewayModule['default'] ?? gatewayModule,
        Peer: connectionModule['Peer'] as any,
      }
    })()
  : undefined

const src = SKIP === false ? transpileSrc(ROOT) : undefined
after(() => { src?.dispose() })

/** Caso com teto de 30 s (composição light + LLM roteirizado nunca trava o runner). */
const it = (name: string, fn: () => Promise<void>): void => {
  test(name, { timeout: 30_000 }, fn)
}

/** Métodos do Remote `btw` no transporte `(b)` (ordem estável). */
const METHODS = ['start', 'watch', 'cancel', 'list', 'clear', 'status', 'promote'] as const

/** Ações `namespace/método` desses métodos (catálogo da política). */
const ACTIONS: readonly string[] = METHODS.map((method) => `btw/${method}`)

/** Papel de teste do recurso `global` (para provar o caso negativo de A3). */
const GLOBAL_ROLE = { name: 'btw:global', resource: 'global', actions: [...BTW_REMOTE_ACTIONS] } as const

/** Chunk `accepted` de fábrica. */
function accepted(exchangeId: string): BtwChunk {
  return { kind: 'accepted', exchangeId, openTurn: true, route: { provider: 'fake', model: 'fake-model' } }
}

/** Amostra de troca completa. */
function doneChunk(exchangeId: string): BtwChunk {
  return {
    kind: 'done',
    exchange: { id: exchangeId, question: 'q', answer: 'a', at: '2026-12-04T00:00:00.000Z', openTurn: true },
  }
}

/** `Promise` que nunca resolve (gate padrão do núcleo falso). */
const NEVER: Promise<void> = new Promise<void>(() => {})

/** Resolve quando o sinal abortar (ou imediatamente se já abortou). */
function abortPromise(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => { resolve() }, { once: true })
  })
}

/** Núcleo FALSO dos casos de ACL (sem LLM/sessão): script + gate + busy síncrono. */
class FakeCore implements BtwCorePort {
  readonly calls: Array<{ sessionId: string; question: string; signal: AbortSignal }> = []
  readonly active = new Map<string, number>()
  enabled = true
  compat: 'ok' | 'degraded' = 'ok'
  persistence: 'memory' | 'none' | 'private-jsonl' = 'memory'
  script: BtwChunk[] = [accepted('ex-1'), { kind: 'text-delta', text: 'a' }, doneChunk('ex-1')]
  /** `gateAt` = índice do chunk depois do qual o gerador espera {@link gate}. */
  gateAt: number | undefined
  gate: () => Promise<void> = () => NEVER

  get config(): { readonly enabled: boolean; readonly persistence: 'memory' | 'none' | 'private-jsonl' } {
    return { enabled: this.enabled, persistence: this.persistence }
  }

  isBusy(sessionId: string): boolean {
    return (this.active.get(sessionId) ?? 0) > 0
  }

  ask(
    sessionId: string,
    question: string,
    options: { readonly signal?: AbortSignal; readonly clientRequestId?: string } = {},
  ): AsyncIterable<BtwChunk> {
    const signal = options.signal ?? new AbortController().signal
    this.calls.push({ sessionId, question, signal })
    const core = this
    return (async function* (): AsyncGenerator<BtwChunk, void, void> {
      // Espelha o `LimitsGuard` de F1-07: 2º ask na MESMA sessão ⇒ busy imediato.
      if ((core.active.get(sessionId) ?? 0) > 0) {
        yield errorChunk('btw/busy', 'A side question is already running in this session.', true)
        return
      }
      core.active.set(sessionId, 1)
      try {
        for (const [index, chunk] of core.script.entries()) {
          yield chunk
          if (index === core.gateAt) await Promise.race([core.gate(), abortPromise(signal)])
          if (signal.aborted) return
        }
      } finally {
        core.active.delete(sessionId)
      }
    })()
  }
}

/** Rejeição capturada com o código/details do `RemoteError` do DSH. */
interface RemoteFailureLike {
  readonly code?: string
  readonly message?: string
  readonly details?: Record<string, unknown>
}

/** `RemoteError` estrutural (cross-realm: nunca `instanceof`). */
function failureOf(error: unknown): RemoteFailureLike {
  return ((dsh?.protocol.remoteErrorOf?.(error) ?? error) ?? {}) as RemoteFailureLike
}

/** Executa e devolve a rejeição (falha se resolver). */
async function rejection(promise: Promise<unknown> | (() => Promise<unknown>)): Promise<RemoteFailureLike> {
  let failed = false
  let captured: unknown
  try {
    await (typeof promise === 'function' ? promise() : promise)
  } catch (error) {
    failed = true
    captured = error
  }
  assert.ok(failed, 'esperava uma rejeição')
  return failureOf(captured)
}

/** Argumentos de um método Remote do mundo (inclui `request` no `start`). */
function argsOf(method: string, sessionId: string, exchangeId = 'ex-1'): Record<string, unknown> {
  if (method === 'start') {
    return { sessionId, request: { question: 'q', clientRequestId: `req-${sessionId}-${method}` } }
  }
  if (method === 'watch' || method === 'cancel' || method === 'promote') return { sessionId, exchangeId }
  return { sessionId }
}

/** Mundo dos casos A1–A5: Gateway + ACL + serviço com núcleo FALSO e espiões. */
interface BareWorld {
  readonly ctx: any
  readonly fake: FakeCore
  readonly service: any
  readonly owner: any
  readonly peer: (principal: object) => any
  readonly decideCalls: any[]
  readonly agentGets: string[]
  readonly llmCalls: string[]
  dispose(): Promise<void>
}

/** Espião de `RemoteAccessService.prototype.decide` (A2/A5). */
interface DecideSpy {
  readonly calls: any[]
  restore(): void
}

/**
 * Instala o espião de `decide` no protótipo (o Gateway resolve o método pelo
 * protótipo a cada chamada — mesma técnica de `gateway-access.host.spec.ts`).
 * @returns o espião com a restauração.
 */
function spyOnDecide(): DecideSpy {
  if (dsh === undefined) throw new Error('sem checkout')
  const klass = dsh.remoteAccess as any
  const original = klass.prototype.decide
  const calls: any[] = []
  let restored = false
  klass.prototype.decide = function (this: unknown, request: any): unknown {
    calls.push(request)
    return original.call(this, request)
  }
  return {
    calls,
    restore(): void {
      if (restored) return
      restored = true
      klass.prototype.decide = original
    },
  }
}

/**
 * Monta o mundo bare: `Context` + `TypertRegistry` + `RemoteAccessService` +
 * `TypertGatewayService`, o recurso `session` derivado do `sessionId` de topo e
 * o serviço REAL (`src/index.ts`) com `seams.core` FALSO.
 * @returns o mundo (descartar com `dispose()`).
 */
async function setupBare(): Promise<BareWorld> {
  if (SKIP !== false || dsh === undefined || src === undefined) throw new Error('sem checkout')
  const ctx = new dsh.Context()
  const decide = spyOnDecide()
  /** Contadores de "nada ativou a sessão" (A1). */
  const agentGets: string[] = []
  const llmCalls: string[] = []
  ctx.provide('agents', {
    get(id: string): undefined {
      agentGets.push(String(id))
      return undefined
    },
    list: (): never[] => [],
  })
  ctx.provide('llm', {
    prepareCall: (): never => {
      llmCalls.push('prepareCall')
      throw new Error('o LLM não pode ser tocado por uma chamada negada')
    },
    stream: (): never => {
      llmCalls.push('stream')
      throw new Error('o LLM não pode ser tocado por uma chamada negada')
    },
  })
  await ctx.plugin(dsh.registry)
  await ctx.plugin(dsh.remoteAccess)
  await ctx.plugin(dsh.gateway, {})
  // Cópia de api/session-controller/src/session-resource.ts:22-38: o recurso
  // `session` sai do parâmetro de topo `sessionId` (nome literal, Q14).
  ctx.typert.resources.register('session', {
    resolve: ({ args, parameters }: { args: Record<string, unknown>; parameters: ReadonlyArray<{ name: string; wire: string }> }) => {
      const parameter = parameters.find((entry) => entry.name === 'sessionId')
      return parameter === undefined ? undefined : args[parameter.wire]
    },
  })
  const module = await src.load<{ BtwSidecarService: new (ctx: any, config?: any, seams?: any) => any }>('src/index.ts')
  const fake = new FakeCore()
  const service = new module.BtwSidecarService(ctx, undefined, { core: fake })
  const owner = new dsh.Peer(ctx[dsh.Context.root], { principal: { kind: 'owner' } })
  return {
    ctx,
    fake,
    service,
    owner,
    peer: (principal: object): any => new dsh.Peer(ctx[dsh.Context.root], { principal }),
    decideCalls: decide.calls,
    agentGets,
    llmCalls,
    async dispose(): Promise<void> {
      decide.restore()
      await ctx.fiber.dispose()
    },
  }
}

/** Mundo A6/A7: composição light REAL + Gateway/ACL + serviço com `BtwCore` real. */
interface LightWorld {
  readonly composition: LightComposition
  readonly ctx: any
  readonly owner: any
  readonly service: any
  peer(principal: object): any
  dispose(): Promise<void>
}

/**
 * Monta a composição light (LLM/sessões reais + `agents` falso, F1-06) e
 * acrescenta Gateway/ACL e o serviço REAL do plugin **sem** `seams.core` (núcleo
 * de produção). O recurso `session` é derivado do `sessionId` de topo.
 * @param options - script do adaptador roteirizado.
 * @returns o mundo (descartar com `dispose()`).
 */
async function setupLight(options: ComposeLightOptions = {}): Promise<LightWorld> {
  if (SKIP !== false || dsh === undefined || src === undefined) throw new Error('sem checkout')
  const composition = await composeLight(options)
  try {
    const ctx = composition.ctx as any
    await ctx.plugin(dsh.registry)
    await ctx.plugin(dsh.remoteAccess)
    await ctx.plugin(dsh.gateway, {})
    ctx.typert.resources.register('session', {
      resolve: ({ args, parameters }: { args: Record<string, unknown>; parameters: ReadonlyArray<{ name: string; wire: string }> }) => {
        const parameter = parameters.find((entry) => entry.name === 'sessionId')
        return parameter === undefined ? undefined : args[parameter.wire]
      },
    })
    const module = await src.load<{ BtwSidecarService: new (ctx: any) => any }>('src/index.ts')
    const service = new module.BtwSidecarService(ctx)
    const owner = new dsh.Peer(ctx[dsh.Context.root], { principal: { kind: 'owner' } })
    return {
      composition,
      ctx,
      owner,
      service,
      peer: (principal: object): any => new dsh.Peer(ctx[dsh.Context.root], { principal }),
      dispose: async (): Promise<void> => { await composition.close() },
    }
  } catch (error) {
    await composition.close().catch(() => {})
    throw error
  }
}

/** Binding do papel do `/btw` para as sessões indicadas. */
function grant(sessionIds: readonly string[]): any[] {
  return sessionIds.map((id) => ({ role: btwSessionRole(), resource: { kind: 'session', id } }))
}

/** Invoca um método unário pelo Gateway in-process. */
async function invoke(world: { readonly ctx: any; readonly owner: any }, method: string, args: Record<string, unknown>, peer?: any): Promise<any> {
  return await world.ctx.typertGateway.invoke({ namespace: 'btw', method, args, peer: peer ?? world.owner })
}

/** Abre o `watch` (stream) pelo Gateway in-process. */
async function openWatch(
  world: { readonly ctx: any; readonly owner: any },
  sessionId: string,
  exchangeId: string,
  peer?: any,
  signal?: AbortSignal,
): Promise<AsyncIterable<any>> {
  return await world.ctx.typertGateway.stream({
    namespace: 'btw',
    method: 'watch',
    args: { sessionId, exchangeId },
    peer: peer ?? world.owner,
    ...(signal === undefined ? {} : { signal }),
  })
}

/** Coleta um iterable do Gateway (com teto de tempo). */
async function collect(iterable: AsyncIterable<unknown>, timeoutMs = 10_000): Promise<any[]> {
  const values: any[] = []
  const deadline = performance.now() + timeoutMs
  for await (const value of iterable) {
    values.push(value)
    if (performance.now() > deadline) throw new Error('stream não terminou no prazo')
  }
  return values
}

/** Sessão light com histórico e header (o pai já enviou um pedido). */
function newHistorySession(
  composition: LightComposition,
  id: string,
  origin?: 'side' | 'subagent',
): { readonly id: string; readonly seq: number; readonly session: any } {
  const builder = composition.newSession({ id, ...(origin === undefined ? {} : { origin }) })
  builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
  return { id: builder.id, seq: builder.seq, session: builder.session }
}

describe('authz (F2-07, N5/ADR-14)', { skip: SKIP }, () => {
  it('A1 — sem política: os 7 métodos são negados (no-allow) e nada ativa a sessão', async () => {
    const world = await setupBare()
    try {
      const guest = world.peer({ kind: 'btw-test-guest', guest: 'a1' })
      for (const method of METHODS) {
        const error = method === 'watch'
          ? await rejection(openWatch(world, 'S1', 'ex-1', guest))
          : await rejection(invoke(world, method, argsOf(method, 'S1'), guest))
        assert.equal(error.code, 'remote-access/denied', `${method} deveria ser negado`)
        assert.equal(error.details?.['reason'], 'no-allow', `${method}: motivo no-allow`)
      }
      assert.equal(world.fake.calls.length, 0, 'ACL negada não pode ativar o núcleo')
      assert.equal(world.agentGets.length, 0, 'ctx.agents.get 0×: nada foi retomado/ativado')
      assert.equal(world.llmCalls.length, 0, 'adaptador LLM 0×')
    } finally {
      await world.dispose()
    }
  })

  it('A2 — role btwSessionRole() só na sessão S1: S1 permite, S2 nega; decide recebe o pedido certo', async () => {
    const world = await setupBare()
    try {
      world.ctx.remoteAccess.registerPolicy('btw-test-guest', { bindings: () => grant(['S1']) })
      const guest = world.peer({ kind: 'btw-test-guest', guest: 'a2' })
      // S1: leituras + a pergunta lateral completa (accepted…done pelo watch).
      assert.equal((await invoke(world, 'status', { sessionId: 'S1' }, guest)).enabled, true)
      assert.deepEqual(await invoke(world, 'list', { sessionId: 'S1' }, guest), [])
      const ack = await invoke(world, 'start', {
        sessionId: 'S1',
        request: { question: 'q', clientRequestId: 'req-a2' },
      }, guest)
      assert.equal(ack.exchangeId, 'ex-1')
      const chunks = await collect(await openWatch(world, 'S1', ack.exchangeId, guest))
      assert.equal(chunks[0]?.kind, 'accepted')
      assert.equal(chunks.at(-1)?.kind, 'done')
      // S2: mesma role, recurso diferente ⇒ negado.
      for (const method of ['status', 'list', 'start'] as const) {
        const error = await rejection(invoke(world, method, argsOf(method, 'S2'), guest))
        assert.equal(error.code, 'remote-access/denied')
        assert.equal(error.details?.['reason'], 'no-allow')
      }
      // O pedido que o Gateway DECIDIU (principal, action, resource e args validados).
      const decision = world.decideCalls.find((call: any) => call.action === 'btw/start')
      assert.ok(decision !== undefined, 'decide não viu o btw/start')
      assert.equal(decision.principal.kind, 'btw-test-guest')
      assert.equal(decision.principal.guest, 'a2')
      assert.deepEqual(decision.resources, [{ kind: 'session', id: 'S1' }])
      assert.equal(decision.args?.['sessionId'], 'S1')
      assert.deepEqual(decision.args?.['request'], { question: 'q', clientRequestId: 'req-a2' })
    } finally {
      await world.dispose()
    }
  })

  it('A3 — binding só em `global` não autoriza sessão nomeada; role granular por ação', async () => {
    const globalWorld = await setupBare()
    try {
      globalWorld.ctx.remoteAccess.registerPolicy('btw-test-guest', {
        bindings: () => [{ role: GLOBAL_ROLE, resource: { kind: 'global' } }],
      })
      const guest = globalWorld.peer({ kind: 'btw-test-guest', guest: 'a3-global' })
      for (const method of ['status', 'list'] as const) {
        const error = await rejection(invoke(globalWorld, method, { sessionId: 'S1' }, guest))
        assert.equal(error.code, 'remote-access/denied', 'chamada com sessão nomeada não passa por `global`')
        assert.equal(error.details?.['reason'], 'no-allow')
      }
    } finally {
      await globalWorld.dispose()
    }
    const statusWorld = await setupBare()
    try {
      const statusOnly = { name: 'btw:status-only', resource: 'session', actions: ['btw/status'] }
      statusWorld.ctx.remoteAccess.registerPolicy('btw-test-guest', {
        bindings: () => [{ role: statusOnly, resource: { kind: 'session', id: 'S1' } }],
      })
      const guest = statusWorld.peer({ kind: 'btw-test-guest', guest: 'a3-status' })
      assert.equal((await invoke(statusWorld, 'status', { sessionId: 'S1' }, guest)).enabled, true)
      const error = await rejection(invoke(statusWorld, 'start', {
        sessionId: 'S1',
        request: { question: 'q', clientRequestId: 'req-a3' },
      }, guest))
      assert.equal(error.code, 'remote-access/denied', 'a ação é granular: status não implica start')
      assert.equal(error.details?.['reason'], 'no-allow')
    } finally {
      await statusWorld.dispose()
    }
  })

  it('A4 — bindings() lançando ⇒ policy-failed; principal de outro kind sem política ⇒ no-allow', async () => {
    const world = await setupBare()
    try {
      world.ctx.remoteAccess.registerPolicy('btw-test-guest', {
        bindings: () => { throw new Error('bindings quebrou de propósito') },
      })
      const guest = world.peer({ kind: 'btw-test-guest', guest: 'a4' })
      const failed = await rejection(invoke(world, 'status', { sessionId: 'S1' }, guest))
      assert.equal(failed.code, 'remote-access/denied')
      assert.equal(failed.details?.['reason'], 'policy-failed')
      const other = world.peer({ kind: 'btw-test-other', guest: 'a4-outro' })
      const denied = await rejection(invoke(world, 'status', { sessionId: 'S1' }, other))
      assert.equal(denied.code, 'remote-access/denied')
      assert.equal(denied.details?.['reason'], 'no-allow', 'kind sem política = falha fechada')
    } finally {
      await world.dispose()
    }
  })

  it('A5 — owner: os métodos são permitidos e decide NÃO é chamado', async () => {
    const world = await setupBare()
    try {
      const ack = await invoke(world, 'start', {
        sessionId: 'S1',
        request: { question: 'q', clientRequestId: 'req-a5' },
      })
      const chunks = await collect(await openWatch(world, 'S1', ack.exchangeId))
      assert.equal(chunks[0]?.kind, 'accepted')
      assert.equal(chunks.at(-1)?.kind, 'done')
      assert.equal((await invoke(world, 'status', { sessionId: 'S1' })).enabled, true)
      assert.deepEqual(await invoke(world, 'list', { sessionId: 'S1' }), [])
      assert.equal(await invoke(world, 'cancel', { sessionId: 'S1', exchangeId: ack.exchangeId }), true)
      await invoke(world, 'clear', { sessionId: 'S1' })
      // `promote`: a F3-04 compõe a porta de promoção sempre que o serviço é
      // real; neste mundo sintético não há agente vivo, então o BtwPromoter
      // recusa com `btw/invalid-request`/`parent-not-live` — uma recusa de
      // NEGÓCIO (a ACL do owner deixou a chamada passar), nunca `remote-access/denied`.
      const promote = await rejection(invoke(world, 'promote', { sessionId: 'S1', exchangeId: ack.exchangeId }))
      assert.equal(promote.code, 'btw/invalid-request')
      assert.equal(promote.details?.['reason'], 'parent-not-live')
      assert.equal(world.decideCalls.length, 0, 'o owner nunca consulta a política')
    } finally {
      await world.dispose()
    }
  })

  it('A6 — revogação dinâmica não corta stream aberto; próximo start nega; 2º start concorrente do peer ⇒ btw/busy', async () => {
    let releaseGate: () => void = () => {}
    const gate = new Promise<void>((resolve) => { releaseGate = (): void => { resolve() } })
    const world = await setupLight({
      script: [
        // 1ª pergunta: fica ATIVA (hang até o abort) — prova o limite por sessão.
        { hang: true },
        // 2ª pergunta: para depois do 1º chunk até o gate — prova a revogação.
        { blocks: [{ type: 'text', text: 'ok' }], gate: { afterChunks: 1, until: gate } },
      ],
    })
    try {
      const busySession = newHistorySession(world.composition, 'btw-a6-busy')
      const revokeSession = newHistorySession(world.composition, 'btw-a6-revoke')
      let held = grant([busySession.id, revokeSession.id])
      world.ctx.remoteAccess.registerPolicy('btw-test-guest', { bindings: () => held })
      const guest = world.peer({ kind: 'btw-test-guest', guest: 'a6' })
      // (1) limite por SESSÃO para o peer: 2º start simultâneo ⇒ btw/busy.
      const first = await invoke(world, 'start', {
        sessionId: busySession.id,
        request: { question: 'q1', clientRequestId: 'req-a6-1' },
      }, guest)
      const busy = await rejection(invoke(world, 'start', {
        sessionId: busySession.id,
        request: { question: 'q2', clientRequestId: 'req-a6-2' },
      }, guest))
      assert.equal(busy.code, 'btw/busy', 'o limite do núcleo vale para peers (não é a ACL)')
      assert.equal(busy.details?.['retryable'], true)
      await invoke(world, 'cancel', { sessionId: busySession.id, exchangeId: first.exchangeId }, guest)
      // (2) revogação DINÂMICA: o watch é checado na ABERTURA do stream (limite
      // documentado do Gateway); o stream já aberto segue até `done`.
      const second = await invoke(world, 'start', {
        sessionId: revokeSession.id,
        request: { question: 'q3', clientRequestId: 'req-a6-3' },
      }, guest)
      const stream = await openWatch(world, revokeSession.id, second.exchangeId, guest)
      const iterator = (stream as AsyncIterable<BtwChunk>)[Symbol.asyncIterator]()
      const firstChunk = await iterator.next()
      assert.equal(firstChunk.value?.kind, 'accepted')
      held = [] // revogação: bindings passam a vazio
      releaseGate()
      const rest: BtwChunk[] = []
      for (;;) {
        const step = await iterator.next()
        if (step.done === true) break
        rest.push(step.value)
      }
      assert.equal(rest.at(-1)?.kind, 'done', 'o stream em andamento NÃO é interrompido pela revogação')
      const denied = await rejection(invoke(world, 'start', {
        sessionId: revokeSession.id,
        request: { question: 'q4', clientRequestId: 'req-a6-4' },
      }, guest))
      assert.equal(denied.code, 'remote-access/denied')
      assert.equal(denied.details?.['reason'], 'no-allow')
    } finally {
      releaseGate()
      await world.dispose()
    }
  })

  it('A7 — negócio (owner, BtwCore real): sessão fria/subagente recusam sem accepted; origin side é aceita', async () => {
    const world = await setupLight()
    try {
      const active = newHistorySession(world.composition, 'btw-a7-active')
      const subagent = newHistorySession(world.composition, 'btw-a7-sub', 'subagent')
      const side = newHistorySession(world.composition, 'btw-a7-side', 'side')
      const agentsBefore = world.composition.agents.list().length
      // (a) sessão desconhecida/inativa ⇒ RemoteError btw/invalid-request (sem ACK).
      const unknown = await rejection(invoke(world, 'start', {
        sessionId: 'btw-nao-existe',
        request: { question: 'q', clientRequestId: 'req-a7-1' },
      }))
      assert.equal(unknown.code, 'btw/invalid-request')
      // (b) subagente ⇒ btw/subagent-unsupported (recusa de conversa embedded).
      const sub = await rejection(invoke(world, 'start', {
        sessionId: subagent.id,
        request: { question: 'q', clientRequestId: 'req-a7-2' },
      }))
      assert.equal(sub.code, 'btw/subagent-unsupported')
      // Gramática do NÚCLEO (Cordis `ctx.btw.ask`, não-Remote): erro é o 1º
      // chunk e NÃO existe accepted antes dele (D2 do transporte).
      for (const [sessionId, code] of [
        ['btw-nao-existe', 'btw/invalid-request'],
        [subagent.id, 'btw/subagent-unsupported'],
      ] as const) {
        const chunks: BtwChunk[] = []
        for await (const chunk of world.service.ask(sessionId, 'q')) chunks.push(chunk)
        assert.equal(chunks.length, 1, `${code}: só o chunk de erro`)
        assert.equal(chunks[0]?.kind, 'error')
        assert.equal((chunks[0] as { code?: string }).code, code)
      }
      // (c) origin 'side' NÃO é subagente: aceita e conclui normalmente.
      const ack = await invoke(world, 'start', {
        sessionId: side.id,
        request: { question: 'q', clientRequestId: 'req-a7-3' },
      })
      const chunks = await collect(await openWatch(world, side.id, ack.exchangeId))
      assert.equal(chunks[0]?.kind, 'accepted')
      assert.equal(chunks.at(-1)?.kind, 'done')
      // Nada foi retomado nem escrito: nem agentes nem o log das sessões mudaram.
      assert.equal(world.composition.agents.list().length, agentsBefore)
      assert.equal(Number(active.session.seq), active.seq, 'sessão fria/subagente não é tocada')
      assert.equal(Number(subagent.session.seq), subagent.seq)
      assert.equal(Number(side.session.seq), side.seq, 'pergunta lateral não escreve na sessão-pai')
    } finally {
      await world.dispose()
    }
  })

  it('A8 — authz.ts: ações/papel/predicado puros + promote com exchangeId de outra sessão', async () => {
    // Catálogo e papel prontos para a política do operador.
    assert.deepEqual([...BTW_REMOTE_ACTIONS].sort(), [...ACTIONS].sort())
    assert.equal(btwSessionRole().name, 'btw:session')
    assert.equal(btwSessionRole().resource, 'session')
    assert.deepEqual(btwSessionRole().actions, BTW_REMOTE_ACTIONS)
    // Predicado puro de posse de troca.
    assert.equal(ownsExchange([], 'ex-1'), false)
    assert.equal(ownsExchange([{ id: 'ex-s1' }], 'ex-s2'), false, 'id alheio')
    assert.equal(ownsExchange([{ id: 'ex-s1' }], 'ex-s1'), true, 'id próprio')
    // `promote` pela API do Remote com portas falsas.
    const module = await src!.load<{ createBtwRemoteApi(deps: BtwRemoteDeps): BtwRemoteApi }>('src/host/remote.ts')
    const promotions: string[] = []
    const thread: BtwThreadPort = {
      list: (sessionId: string) => (sessionId === 'S1' ? [{ id: 'ex-s1' }] : [{ id: 'ex-s2' }]) as any,
      clear: () => {},
    }
    const promote: BtwPromotePort = {
      promote: async (sessionId: string, exchangeId: string) => {
        promotions.push(`${sessionId}:${exchangeId}`)
        return { childId: 'child-1', name: 'btw' }
      },
    }
    const core: BtwCorePort = {
      ask: async function* (): AsyncGenerator<BtwChunk, void, void> {},
      isBusy: () => false,
      compat: 'ok',
      config: { enabled: true, persistence: 'memory' },
    }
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
    const fail = (code: any, message: string, details: BtwErrorDetails): never => {
      throw new FakeRemoteError(code, message, details)
    }
    const api = module.createBtwRemoteApi({ core, thread, promote, fail, log: () => {} })
    const cross = await rejection(api.promote('S1', 'ex-s2'))
    assert.equal(cross.code, 'btw/invalid-request', 'id de OUTRA sessão é recusado antes da porta')
    assert.deepEqual(promotions, [], 'a porta de promoção nunca vê a troca alheia')
    assert.deepEqual(await api.promote('S1', 'ex-s1'), { childId: 'child-1', name: 'btw' })
    assert.deepEqual(promotions, ['S1:ex-s1'])
    // Sem porta de promoção continua o stub de negócio.
    const noPort = module.createBtwRemoteApi({ core, thread, fail, log: () => {} })
    const disabled = await rejection(noPort.promote('S1', 'ex-s1'))
    assert.equal(disabled.code, 'btw/disabled')
  })
})
