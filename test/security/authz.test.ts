/**
 * S3 — Autorização por sessão, adversarial (F5-04/T6; ADR-14/N5/R2).
 *
 * Duas camadas, como a F2-07:
 * - **Gateway in-process REAL do DSH** + `RemoteAccessService` (ACL) + o serviço
 *   `BtwSidecarService` com núcleo FALSO (só ACL): não-owner sem política é
 *   negado nos 7 métodos; política que libera UM método/sessão não libera os
 *   demais nem a sessão B; sessão desconhecida e não autorizada dão o MESMO
 *   erro (sem oráculo de existência); o owner nunca consulta `decide`;
 * - **API do Remote** (`createBtwRemoteApi`) com portas falsas: `exchangeId` de
 *   outra sessão é recusado antes da porta e sem eco; `list(B)` nunca devolve a
 *   troca de A; `clear(A)` não toca B; `clientRequestId` repetido entre sessões
 *   não faz *cross-talk*; `status()` só devolve booleanos/strings curtas;
 * - **domínio real** (`composeLight` + `BtwCore`): sessão de subagente recusa
 *   com `btw/subagent-unsupported` SEM tocar o adaptador (`prepareCall` = 0).
 *
 * Sem `DSH_CHECKOUT` a suíte de Gateway pula com motivo (como a F2-07); a API
 * pública do Remote e os predicados puros rodam sempre.
 */

import { after, describe, it, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { transpileSrc } from '../helpers/transpile-src.ts'
import { composeLight } from '../helpers/composition.ts'
import { FakeClock } from '../helpers/clock.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import type { BtwCorePort, BtwPromotePort, BtwRemoteApi, BtwRemoteDeps, BtwThreadPort } from '../../src/host/remote.ts'
import { BTW_REMOTE_ACTIONS, btwSessionRole, ownsExchange } from '../../src/host/authz.ts'
import { BtwCore } from '../../src/host/service.ts'
import { errorChunk } from '../../src/shared/errors.ts'
import type { BtwChunk, BtwErrorCode, BtwExchange } from '../../src/shared/wire.ts'
import type { BtwErrorDetails } from '../../src/shared/errors.ts'

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const CHECKOUT = process.env['DSH_CHECKOUT']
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
const missing = CHECKOUT === undefined ? REQUIRED : REQUIRED.filter(relative => !existsSync(join(CHECKOUT, relative)))
const SKIP_GATEWAY: string | false = missing.length === 0
  ? false
  : `set DSH_CHECKOUT to a built DeepSeek Harness checkout (missing: ${missing.join(', ')})`

/** Carrega um módulo do checkout por file URL (singletons reais). */
async function loadCheckout(relative: string): Promise<Record<string, any>> {
  if (CHECKOUT === undefined) throw new Error('sem DSH_CHECKOUT')
  return (await import(pathToFileURL(join(CHECKOUT, relative)).href)) as Record<string, any>
}

/** Árvore do DSH (carregada só quando a suíte de Gateway roda). */
const dsh = SKIP_GATEWAY === false
  ? await (async () => {
      const cordis = await loadCheckout('vendor/cordis/lib/index.js')
      const protocol = await loadCheckout('packages/typert/protocol/lib/index.js')
      const registry = await loadCheckout('packages/typert/registry/lib/index.js')
      const remoteAccess = await loadCheckout('packages/api/remote-access/lib/index.js')
      const gateway = await loadCheckout('packages/api/gateway/lib/index.js')
      const connection = await loadCheckout('packages/client/connection/lib/index.js')
      return {
        Context: cordis['Context'] as any,
        protocol,
        registry: (registry['default'] ?? registry) as any,
        remoteAccess: (remoteAccess['default'] ?? remoteAccess) as any,
        gateway: (gateway['default'] ?? gateway) as any,
        Peer: connection['Peer'] as any,
      }
    })()
  : undefined

/** `src/` transpilado (uma vez por arquivo) para o serviço real do plugin. */
const src = SKIP_GATEWAY === false ? transpileSrc(ROOT) : undefined
after(() => { src?.dispose() })

/** Métodos do Remote no transporte (b). */
const METHODS = ['start', 'watch', 'cancel', 'list', 'clear', 'status', 'promote'] as const
/** Ações `btw/<método>` do catálogo da ACL. */
const ACTIONS: readonly string[] = METHODS.map(method => `btw/${method}`)

/** Falha estrutural de `RemoteError` (cross-realm: nunca `instanceof`). */
interface RemoteFailureLike {
  readonly code?: string
  readonly message?: string
  readonly details?: Record<string, unknown>
}

/** Extrai a falha estrutural. */
function failureOf(error: unknown): RemoteFailureLike {
  return ((dsh?.protocol.remoteErrorOf?.(error) ?? error) ?? {}) as RemoteFailureLike
}

/** Espera uma rejeição e devolve a falha. */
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

/** Chunk `accepted` de fábrica. */
function accepted(exchangeId: string): BtwChunk {
  return { kind: 'accepted', exchangeId, openTurn: false, route: { provider: 'fake', model: 'fake-model' } }
}

/** Chunk `done` de fábrica. */
function done(exchangeId: string, sessionId: string): BtwChunk {
  return {
    kind: 'done',
    exchange: { id: exchangeId, question: 'q', answer: 'a', at: '2026-12-04T00:00:00.000Z', openTurn: false },
  }
}

/** Núcleo FALSO (só ACL): cada sessão admite uma pergunta e devolve `done`. */
class FakeCore implements BtwCorePort {
  readonly calls: { sessionId: string; question: string; clientRequestId?: string }[] = []
  readonly exchangePrefix = 'ex'
  enabled = true
  compat: 'ok' | 'degraded' = 'ok'
  persistence: 'memory' | 'none' | 'private-jsonl' = 'memory'
  /** Sessão que o fake trata como "desconhecida" (só para provas de domínio). */
  readonly knownSessions = new Set<string>(['S1', 'S2', 'A', 'B'])

  get config(): { readonly enabled: boolean; readonly persistence: 'memory' | 'none' | 'private-jsonl' } {
    return { enabled: this.enabled, persistence: this.persistence }
  }

  isBusy(): boolean {
    return false
  }

  ask(
    sessionId: string,
    question: string,
    options: { readonly signal?: AbortSignal; readonly clientRequestId?: string } = {},
  ): AsyncIterable<BtwChunk> {
    this.calls.push({
      sessionId,
      question,
      ...options.clientRequestId === undefined ? {} : { clientRequestId: options.clientRequestId },
    })
    const exchangeId = `${this.exchangePrefix}-${sessionId}-${this.calls.length}`
    const knownSessions = this.knownSessions
    return (async function* (): AsyncGenerator<BtwChunk, void, void> {
      if (!knownSessions.has(sessionId)) {
        yield errorChunk('btw/invalid-request', 'session not found or not active', false)
        return
      }
      yield accepted(exchangeId)
      yield done(exchangeId, sessionId)
    })()
  }
}

/** Thread falso: trocas por sessão (isolamento provado por lista). */
class FakeThread implements BtwThreadPort {
  readonly threads = new Map<string, BtwExchange[]>([['A', []], ['B', []]])
  readonly cleared: string[] = []
  list(sessionId: string): readonly BtwExchange[] {
    return this.threads.get(sessionId) ?? []
  }
  clear(sessionId: string): void {
    this.cleared.push(sessionId)
    this.threads.set(sessionId, [])
  }
}

/** Porta de promoção falsa (registra chamadas). */
class FakePromote implements BtwPromotePort {
  readonly calls: string[] = []
  async promote(sessionId: string, exchangeId: string): Promise<{ childId: string; name: string }> {
    this.calls.push(`${sessionId}:${exchangeId}`)
    return { childId: `child-${exchangeId}`, name: 'btw' }
  }
}

/** Erro de domínio falso com code/details (estrutura de `RemoteError`). */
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

/** `fail` de fábrica: lança o erro estrutural. */
const fail = (code: BtwErrorCode, message: string, details: BtwErrorDetails): never => {
  throw new FakeRemoteError(code, message, details)
}

/** Cria a API do Remote com as portas falsas. */
async function makeApi(context: { readonly core?: FakeCore; readonly thread?: FakeThread; readonly promote?: FakePromote } = {}): Promise<{ api: BtwRemoteApi; core: FakeCore; thread: FakeThread; promote: FakePromote }> {
  const module = await import('../../src/host/remote.ts')
  const core = context.core ?? new FakeCore()
  const thread = context.thread ?? new FakeThread()
  const promote = context.promote ?? new FakePromote()
  const deps: BtwRemoteDeps = {
    core,
    thread,
    promote,
    fail,
    log: () => {},
  }
  return { api: module.createBtwRemoteApi(deps), core, thread, promote }
}

/** Coleta um stream do Remote com teto de tempo. */
async function collect(iterable: AsyncIterable<unknown>, timeoutMs = 10_000): Promise<any[]> {
  const values: any[] = []
  const deadline = performance.now() + timeoutMs
  for await (const value of iterable) {
    values.push(value)
    if (performance.now() > deadline) throw new Error('stream não terminou no prazo')
  }
  return values
}

// ────────────────────────────────────────────────────────────────────────────
// Camada 1: API do Remote com portas falsas (sem DSH)
// ────────────────────────────────────────────────────────────────────────────

describe('S3-remote: isolamento entre sessões e trocas', () => {
  test('catálogo/papel/predicado de posse (authz.ts)', () => {
    assert.deepEqual([...BTW_REMOTE_ACTIONS].sort(), [...ACTIONS].sort(), 'a política cobre os 7 métodos')
    const role = btwSessionRole()
    assert.equal(role.name, 'btw:session')
    assert.equal(role.resource, 'session')
    assert.deepEqual(role.actions, BTW_REMOTE_ACTIONS)
    assert.equal(ownsExchange([], 'x'), false)
    assert.equal(ownsExchange([{ id: 'ex-A' }], 'ex-B'), false)
    assert.equal(ownsExchange([{ id: 'ex-A' }], 'ex-A'), true)
  })

  test('promote com exchangeId de OUTRA sessão ⇒ btw/invalid-request, sem eco e sem tocar a porta', async () => {
    const { api, thread, promote } = await makeApi()
    thread.threads.set('A', [{ id: 'ex-A', question: 'segredo-A', answer: 'a', at: '2026-12-04T00:00:00.000Z', openTurn: false }])
    thread.threads.set('B', [{ id: 'ex-B', question: 'segredo-B', answer: 'b', at: '2026-12-04T00:00:00.000Z', openTurn: false }])
    const cross = await rejection(api.promote('B', 'ex-A'))
    assert.equal(cross.code, 'btw/invalid-request')
    assert.equal(cross.details?.['reason'], 'exchange-not-found')
    assert.equal(cross.message?.includes('ex-A'), false, 'a mensagem não ecoa o id alheio')
    assert.equal(cross.message?.includes('segredo-A'), false, 'a mensagem não ecoa conteúdo alheio')
    assert.deepEqual(promote.calls, [], 'a porta de promoção nunca vê a troca alheia')
    // O id da PRÓPRIA sessão continua valendo.
    const own = await api.promote('B', 'ex-B')
    assert.deepEqual(own, { childId: 'child-ex-B', name: 'btw' })
  })

  test('list(B) nunca devolve a troca de A; clear(A) não toca B', async () => {
    const { api, thread } = await makeApi()
    thread.threads.set('A', [{ id: 'ex-A', question: 'qA', answer: 'aA', at: '2026-12-04T00:00:00.000Z', openTurn: false }])
    thread.threads.set('B', [{ id: 'ex-B', question: 'qB', answer: 'aB', at: '2026-12-04T00:00:00.000Z', openTurn: false }])
    assert.deepEqual((await api.list('B')).map(exchange => exchange.id), ['ex-B'])
    assert.deepEqual((await api.list('A')).map(exchange => exchange.id), ['ex-A'])
    await api.clear('A')
    assert.deepEqual(thread.cleared, ['A'])
    assert.deepEqual((await api.list('B')).map(exchange => exchange.id), ['ex-B'], 'B preservada')
  })

  test('duas sessões concorrentes: start/watch independentes, sem cross-talk', async () => {
    const { api, thread } = await makeApi()
    const [ackA, ackB] = await Promise.all([
      api.start('A', { question: 'pergunta A', clientRequestId: 'req-comum' }),
      api.start('B', { question: 'pergunta B', clientRequestId: 'req-comum' }),
    ])
    assert.notEqual(ackA.exchangeId, ackB.exchangeId, 'ids de troca distintos por sessão')
    const [chunksA, chunksB] = await Promise.all([
      collect(api.watch('A', ackA.exchangeId, new AbortController().signal)),
      collect(api.watch('B', ackB.exchangeId, new AbortController().signal)),
    ])
    assert.equal(chunksA[0]?.kind, 'accepted')
    assert.equal(chunksA.at(-1)?.exchange.id, ackA.exchangeId)
    assert.equal(chunksB.at(-1)?.exchange.id, ackB.exchangeId)
    // `clientRequestId` repetido não vaza a lista de uma sessão para a outra.
    thread.threads.set('A', [{ id: ackA.exchangeId, question: 'q', answer: 'a', at: '2026-12-04T00:00:00.000Z', openTurn: false }])
    assert.deepEqual((await api.list('A')).map(exchange => exchange.id), [ackA.exchangeId])
    assert.deepEqual(await api.list('B'), [])
  })

  test('watch com exchangeId alheio e com id inexistente ⇒ MESMO código e mensagem (sem oráculo)', async () => {
    const { api } = await makeApi()
    const ack = await api.start('A', { question: 'q', clientRequestId: 'r1' })
    await collect(api.watch('A', ack.exchangeId, new AbortController().signal))
    const foreign = await collect(api.watch('B', ack.exchangeId, new AbortController().signal))
    const unknown = await collect(api.watch('A', 'ex-nao-existe', new AbortController().signal))
    assert.deepEqual(foreign, unknown, 'troca de outra sessão e id inexistente são indistinguíveis')
    const first = foreign[0]
    assert.equal(first?.kind, 'error')
    assert.equal(first?.code, 'btw/invalid-request')
    assert.equal(first?.message?.includes(ack.exchangeId), false, 'sem eco do id')
  })

  test('status() só devolve booleanos/strings curtas (sem caminho nem chave)', async () => {
    const { api } = await makeApi()
    const status = await api.status('A')
    const walk = (value: unknown, path: string): void => {
      if (typeof value === 'boolean' || typeof value === 'number') return
      if (typeof value === 'string') {
        assert.ok(value.length <= 64, `${path}: string curta (${value.length})`)
        assert.doesNotMatch(value, /\//u, `${path}: sem caminho`)
        assert.doesNotMatch(value, /\bsk-[A-Za-z0-9_-]{8,}/u, `${path}: sem chave`)
        return
      }
      if (Array.isArray(value)) {
        for (const [index, item] of value.entries()) walk(item, `${path}[${index}]`)
        return
      }
      if (typeof value === 'object' && value !== null) {
        for (const [key, inner] of Object.entries(value)) walk(inner, `${path}.${key}`)
        return
      }
      assert.fail(`${path}: valor não serializável no status`)
    }
    walk(status, 'status')
    assert.equal(JSON.stringify(status).length <= 1024, true, 'status compacto')
  })
})

// ────────────────────────────────────────────────────────────────────────────
// Camada 2: Gateway/ACL real do DSH + serviço real do plugin (núcleo falso)
// ────────────────────────────────────────────────────────────────────────────

/** Mundo bare: Context + TypertRegistry + RemoteAccess + Gateway. */
interface BareWorld {
  readonly ctx: any
  readonly fake: FakeCore
  readonly service: any
  readonly owner: any
  peer(principal: object): any
  readonly decideCalls: any[]
  readonly agentGets: string[]
  readonly llmCalls: string[]
  dispose(): Promise<void>
}

/** Espião de `decide` (protótipo). */
function spyOnDecide(): { calls: any[]; restore(): void } {
  if (dsh === undefined) throw new Error('sem checkout')
  const klass = dsh.remoteAccess as any
  const original = klass.prototype.decide
  const calls: any[] = []
  klass.prototype.decide = function (this: unknown, request: any): unknown {
    calls.push(request)
    return original.call(this, request)
  }
  return { calls, restore: () => { klass.prototype.decide = original } }
}

/** Recursos `session` derivados do parâmetro de topo `sessionId`. */
async function mountWorld(): Promise<BareWorld> {
  if (SKIP_GATEWAY !== false || dsh === undefined || src === undefined) throw new Error('sem checkout')
  const ctx = new dsh.Context()
  const decide = spyOnDecide()
  const agentGets: string[] = []
  const llmCalls: string[] = []
  ctx.provide('agents', {
    get(id: string): undefined { agentGets.push(String(id)); return undefined },
    list: (): never[] => [],
  })
  ctx.provide('llm', {
    prepareCall(): never { llmCalls.push('prepareCall'); throw new Error('LLM não pode ser tocado por chamada negada') },
    stream(): never { llmCalls.push('stream'); throw new Error('LLM não pode ser tocado por chamada negada') },
  })
  await ctx.plugin(dsh.registry)
  await ctx.plugin(dsh.remoteAccess)
  await ctx.plugin(dsh.gateway, {})
  ctx.typert.resources.register('session', {
    resolve: ({ args, parameters }: { args: Record<string, unknown>; parameters: ReadonlyArray<{ name: string; wire: string }> }) => {
      const parameter = parameters.find((entry) => entry.name === 'sessionId')
      return parameter === undefined ? undefined : args[parameter.wire]
    },
  })
  const module = await src.load<{ BtwSidecarService: new (ctx: any, config?: any, seams?: any) => any }>('src/index.ts')
  const fake = new FakeCore()
  const thread = new FakeThread()
  const promote = new FakePromote()
  const service = new module.BtwSidecarService(ctx, undefined, { core: fake, thread, promote })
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

/** Invoca método unário pelo Gateway in-process. */
async function invoke(world: BareWorld, method: string, args: Record<string, unknown>, peer?: any): Promise<any> {
  return await world.ctx.typertGateway.invoke({ namespace: 'btw', method, args, peer: peer ?? world.owner })
}

/** Abre um `watch` pelo Gateway in-process. */
async function openWatch(world: BareWorld, sessionId: string, exchangeId: string, peer?: any): Promise<AsyncIterable<any>> {
  return await world.ctx.typertGateway.stream({
    namespace: 'btw',
    method: 'watch',
    args: { sessionId, exchangeId },
    peer: peer ?? world.owner,
  })
}

/** Argumentos do método para a sessão. */
function argsOf(method: string, sessionId: string, exchangeId = 'ex-1'): Record<string, unknown> {
  if (method === 'start') return { sessionId, request: { question: 'q', clientRequestId: `req-${sessionId}-${method}` } }
  if (method === 'watch' || method === 'cancel' || method === 'promote') return { sessionId, exchangeId }
  return { sessionId }
}

describe('S3-gateway: ACL por sessão no Gateway real', { skip: SKIP_GATEWAY }, () => {
  it('sem política: os 7 métodos negam o não-owner e nada toca sessão/LLM', async (t) => {
    const world = await mountWorld()
    try {
      const guest = world.peer({ kind: 'btw-sec-guest', guest: 's3' })
      for (const method of METHODS) {
        await t.test(`${method} ⇒ remote-access/denied (no-allow)`, async () => {
          const error = method === 'watch'
            ? await rejection(openWatch(world, 'S1', 'ex-1', guest))
            : await rejection(invoke(world, method, argsOf(method, 'S1'), guest))
          assert.equal(error.code, 'remote-access/denied', `${method} negado`)
          assert.equal(error.details?.['reason'], 'no-allow', `${method}: no-allow`)
        })
      }
      assert.equal(world.fake.calls.length, 0, 'núcleo nunca ativado')
      assert.equal(world.agentGets.length, 0, 'ctx.agents.get 0×')
      assert.equal(world.llmCalls.length, 0, 'adaptador LLM 0×')
    } finally {
      await world.dispose()
    }
  })

  it('política com UM método na sessão A: só ele passa; os 6 restantes e a sessão B negam', async (t) => {
    const world = await mountWorld()
    try {
      const startOnly = { name: 'btw:start-only', resource: 'session', actions: ['btw/start'] }
      world.ctx.remoteAccess.registerPolicy('btw-sec-guest', {
        bindings: () => [{ role: startOnly, resource: { kind: 'session', id: 'A' } }],
      })
      const guest = world.peer({ kind: 'btw-sec-guest', guest: 's3-grant' })
      const ack = await (async (): Promise<{ exchangeId: string }> => {
        const result = await invoke(world, 'start', argsOf('start', 'A'), guest)
        assert.match(result.exchangeId, /^ex-A-/u)
        return result
      })()
      await t.test('start (ação liberada) passa', () => {
        assert.match(ack.exchangeId, /^ex-A-/u)
      })
      for (const method of ['watch', 'cancel', 'list', 'clear', 'status', 'promote'] as const) {
        await t.test(`${method} segue negado na sessão A`, async () => {
          const error = method === 'watch'
            ? await rejection(openWatch(world, 'A', ack.exchangeId, guest))
            : await rejection(invoke(world, method, argsOf(method, 'A', ack.exchangeId), guest))
          assert.equal(error.code, 'remote-access/denied', `${method} fora da ação liberada`)
          assert.equal(error.details?.['reason'], 'no-allow')
        })
      }
      for (const method of METHODS) {
        await t.test(`${method} negado na sessão B`, async () => {
          const error = method === 'watch'
            ? await rejection(openWatch(world, 'B', 'ex-B', guest))
            : await rejection(invoke(world, method, argsOf(method, 'B'), guest))
          assert.equal(error.code, 'remote-access/denied', `${method} na sessão B negado`)
        })
      }
    } finally {
      await world.dispose()
    }
  })

  it('sessão desconhecida e sessão não autorizada ⇒ MESMO erro (sem oráculo de existência)', async () => {
    const world = await mountWorld()
    try {
      const guest = world.peer({ kind: 'btw-sec-guest', guest: 's3-oracle' })
      const existing = world.peer({ kind: 'btw-sec-guest', guest: 's3-oracle' })
      const known = await rejection(invoke(world, 'list', { sessionId: 'S1' }, guest))
      const unknown = await rejection(invoke(world, 'list', { sessionId: 'sessao-que-nao-existe' }, existing))
      assert.deepEqual(known, unknown, 'indistinguível: mesma classe/código/mensagem/details')
      assert.equal(known.code, 'remote-access/denied')
    } finally {
      await world.dispose()
    }
  })

  it('owner: ACK + watch + leituras passam e decide NÃO é chamado', async () => {
    const world = await mountWorld()
    try {
      const ack = await invoke(world, 'start', argsOf('start', 'S1'))
      const chunks = await collect(await openWatch(world, 'S1', ack.exchangeId))
      assert.equal(chunks[0]?.kind, 'accepted')
      assert.equal(chunks.at(-1)?.kind, 'done')
      assert.equal((await invoke(world, 'status', { sessionId: 'S1' })).enabled, true)
      assert.deepEqual(await invoke(world, 'list', { sessionId: 'S1' }), [])
      assert.equal(await invoke(world, 'cancel', { sessionId: 'S1', exchangeId: ack.exchangeId }), true)
      await invoke(world, 'clear', { sessionId: 'S1' })
      assert.equal(world.decideCalls.length, 0, 'owner nunca consulta a política')
    } finally {
      await world.dispose()
    }
  })
})

// ────────────────────────────────────────────────────────────────────────────
// Camada 3: domínio real (BtwCore) — subagente recusa sem preparar chamada
// ────────────────────────────────────────────────────────────────────────────

const skipWorld = dshSkip()

describe('S3-domain: recusas de domínio com o BtwCore real', { skip: skipWorld }, () => {
  it('sessão de subagente ⇒ btw/subagent-unsupported e prepareCall = 0', async () => {
    const composition = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'não deveria rodar' }] }] })
    try {
      const builder = composition.newSession({ id: 'sub-sessao', origin: 'subagent' })
      builder.user('pergunta do pai').assistantText('resposta').endStep().endTurn()
      const clock = new FakeClock()
      const core = new BtwCore(composition.ctx, {}, { scheduler: clock, random: () => 0.5 })
      const chunks: BtwChunk[] = []
      for await (const chunk of core.ask(String(builder.session.id), 'q')) chunks.push(chunk)
      assert.equal(chunks.length, 1, 'só o chunk de erro')
      assert.equal(chunks[0]?.kind, 'error')
      assert.equal((chunks[0] as { code?: string }).code, 'btw/subagent-unsupported')
      assert.equal(composition.adapter.calls.length, 0, 'prepareCall/stream nunca chamados')
      assert.equal(clock.pending(), 0, 'nenhum timer vazado')
    } finally {
      await composition.close()
    }
  })

  it('sessão desconhecida ⇒ btw/invalid-request com mensagem fixa (sem eco)', async () => {
    const composition = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'x' }] }] })
    try {
      const clock = new FakeClock()
      const core = new BtwCore(composition.ctx, {}, { scheduler: clock, random: () => 0.5 })
      const sessions = ['nao-existe-1', 'nao-existe-2']
      const messages: string[] = []
      for (const sessionId of sessions) {
        const chunks: BtwChunk[] = []
        for await (const chunk of core.ask(sessionId, 'q')) chunks.push(chunk)
        assert.equal(chunks.length, 1)
        const error = chunks[0] as { code?: string; message?: string }
        assert.equal(error.code, 'btw/invalid-request')
        messages.push(error.message ?? '')
      }
      assert.deepEqual(messages, [messages[0], messages[0]], 'mesma mensagem para qualquer id desconhecido')
      assert.equal(composition.adapter.calls.length, 0)
    } finally {
      await composition.close()
    }
  })
})
