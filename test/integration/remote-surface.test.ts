/**
 * F2-01 — superfície REAL do Remote `btw` (transporte `(b)`) sobre o Gateway
 * in-process do DSH: `Context` + `TypertRegistry` + `RemoteAccessService` +
 * `TypertGatewayService` + `Peer` do checkout, com núcleo FALSO injetado pelo
 * seam `BtwServiceSeams`.
 *
 * Casos (ROADMAP F2-01, adaptados ao transporte `(b)` do ADR-02/F0-GATE):
 * S1 marcadores `@Remote` exatos · S2 nomes dos parâmetros (Q14) · S3
 * `start`+`watch` pelo Gateway entregam os chunks na ordem · S4 cancelamento
 * (unário aborta o núcleo; abortar o stream só encerra o `watch`) medido em
 * < 1000 ms · S5 `status`/`promote` unários · S6 peer não-owner sem política ⇒
 * `remote-access/denied` e núcleo 0× · S7 manifesto Typert strict registrado
 * (Plano A): `args` inválidos são `gateway/*-invalid` sem chamar o núcleo.
 *
 * Sem `DSH_CHECKOUT` a suíte é pulada com mensagem clara (critério: no Mac
 * `# skipped 0`).
 */

import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { transpileSrc } from '../helpers/transpile-src.ts'
import { errorChunk } from '../../src/shared/errors.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'
import type { BtwCorePort } from '../../src/host/remote.ts'

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const CHECKOUT = process.env['DSH_CHECKOUT']
const REQUIRED = [
  'vendor/cordis/lib/index.js',
  'packages/typert/protocol/lib/index.js',
  'packages/typert/registry/lib/index.js',
  'packages/api/remote-access/lib/index.js',
  'packages/api/gateway/lib/index.js',
  'packages/client/connection/lib/index.js',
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

/** Árvore do DSH carregada uma vez por processo. */
const dsh = SKIP === false
  ? await (async () => {
      const cordis = await loadCheckout('vendor/cordis/lib/index.js')
      const protocol = await loadCheckout('packages/typert/protocol/lib/index.js')
      const registryModule = await loadCheckout('packages/typert/registry/lib/index.js')
      const remoteAccessModule = await loadCheckout('packages/api/remote-access/lib/index.js')
      const gatewayModule = await loadCheckout('packages/api/gateway/lib/index.js')
      const connectionModule = await loadCheckout('packages/client/connection/lib/index.js')
      return {
        Context: cordis['Context'],
        protocol,
        registry: registryModule['default'] ?? registryModule,
        remoteAccess: remoteAccessModule['default'] ?? remoteAccessModule,
        gateway: gatewayModule['default'] ?? gatewayModule,
        Peer: connectionModule['Peer'],
      }
    })()
  : undefined

const src = SKIP === false ? transpileSrc(ROOT) : undefined
after(() => { src?.dispose() })

/** Caso com teto de 10 s (um bug nunca trava o runner). */
const it = (name: string, fn: () => Promise<void>): void => {
  test(name, { timeout: 10_000 }, fn)
}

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

/** `Promise` que nunca resolve. */
const NEVER: Promise<void> = new Promise<void>(() => {})

/** Resolve quando o sinal abortar (ou imediatamente se já abortou). */
function abortPromise(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => { resolve() }, { once: true })
  })
}

/** Núcleo falso com o MESMO script entre `start`/`watch` e suspensão opcional. */
class FakeCore implements BtwCorePort {
  readonly calls: Array<{ sessionId: string; question: string; signal: AbortSignal; abortedAt: number }> = []
  readonly busy = new Set<string>()
  enabled = true
  compat: 'ok' | 'degraded' = 'ok'
  persistence: 'memory' | 'none' | 'private-jsonl' = 'memory'
  script: BtwChunk[] = [accepted('ex-1'), { kind: 'text-delta', text: 'a' }, doneChunk('ex-1')]
  /** Suspende (até o abort) depois de entregar o script todo. */
  hangAfterScript = false

  get config(): { readonly enabled: boolean; readonly persistence: 'memory' | 'none' | 'private-jsonl' } {
    return { enabled: this.enabled, persistence: this.persistence }
  }

  isBusy(sessionId: string): boolean {
    return this.busy.has(sessionId)
  }

  ask(
    sessionId: string,
    question: string,
    options: { readonly signal?: AbortSignal; readonly clientRequestId?: string } = {},
  ): AsyncIterable<BtwChunk> {
    const signal = options.signal ?? new AbortController().signal
    const call = { sessionId, question, signal, abortedAt: 0 }
    if (signal.aborted) call.abortedAt = performance.now()
    else signal.addEventListener('abort', () => { call.abortedAt = performance.now() }, { once: true })
    this.calls.push(call)
    const core = this
    return (async function* (): AsyncGenerator<BtwChunk, void, void> {
      for (const chunk of core.script) yield chunk
      if (core.hangAfterScript) {
        await Promise.race([NEVER, abortPromise(signal)])
        if (signal.aborted) yield errorChunk('btw/aborted', 'A troca lateral foi cancelada.', false)
      }
    })()
  }
}

/** Montagem do mundo S: Context + Registry + ACL + Gateway + serviço + Peers. */
interface World {
  readonly ctx: any
  readonly fake: FakeCore
  readonly service: any
  readonly owner: any
  readonly peer: (principal: object) => any
  readonly dispose: () => Promise<void>
}

async function setup(options: { readonly core?: FakeCore; readonly strict?: boolean } = {}): Promise<World> {
  if (SKIP !== false || dsh === undefined || src === undefined) throw new Error('sem checkout')
  const ctx = new dsh.Context()
  await ctx.plugin(dsh.registry)
  await ctx.plugin(dsh.remoteAccess)
  await ctx.plugin(dsh.gateway, {})
  const module = await src.load<{ BtwSidecarService: new (ctx: any, config?: any, seams?: any) => any }>('src/index.ts')
  const fake = options.core ?? new FakeCore()
  const service = new module.BtwSidecarService(ctx, undefined, { core: fake })
  if (options.strict === true) {
    const hostArtifact = (await import(pathToFileURL(join(ROOT, 'lib', 'typert.host.js')).href)) as { TYPERT: any }
    ctx.typert.register(hostArtifact.TYPERT)
  }
  const owner = new dsh.Peer(ctx[dsh.Context.root], { principal: { kind: 'owner' } })
  return {
    ctx,
    fake,
    service,
    owner,
    peer: (principal: object) => new dsh.Peer(ctx[dsh.Context.root], { principal }),
    dispose: async () => { await ctx.fiber.dispose() },
  }
}

/** Invoca um método unário pelo Gateway in-process. */
async function invoke(world: World, method: string, args: Record<string, unknown>, peer = world.owner): Promise<unknown> {
  return await world.ctx.typertGateway.invoke({ namespace: 'btw', method, args, peer })
}

/** Abre o `watch` pelo Gateway in-process. */
async function openWatch(
  world: World,
  exchangeId: string,
  peer = world.owner,
  signal?: AbortSignal,
): Promise<AsyncIterable<unknown>> {
  return await world.ctx.typertGateway.stream({
    namespace: 'btw',
    method: 'watch',
    args: { sessionId: 'S1', exchangeId },
    peer,
    ...(signal === undefined ? {} : { signal }),
  })
}

/** Coleta um iterable do Gateway. */
async function collect(iterable: AsyncIterable<unknown>): Promise<unknown[]> {
  const values: unknown[] = []
  for await (const value of iterable) values.push(value)
  return values
}

/** Nomes dos parâmetros vivos (fonte transpilada, decoradores já baixados). */
function parameterNames(fn: (...args: never[]) => unknown): string[] {
  const source = String(fn)
  const match = /^\s*(?:async\s*)?(?:\*\s*)?[A-Za-z_$][\w$]*\s*\(([^)]*)\)/u.exec(source)
  assert.ok(match, `não consegui ler os parâmetros de: ${source.slice(0, 80)}`)
  return match[1] === undefined || match[1].trim() === ''
    ? []
    : match[1].split(',').map(part => part.trim().replace(/=.*$/su, '').trim()).filter(Boolean)
}

/** Executa e devolve a rejeição. */
async function rejection(promise: Promise<unknown> | (() => Promise<unknown>)): Promise<any> {
  let failed = false
  let captured: unknown
  try {
    await (typeof promise === 'function' ? promise() : promise)
  } catch (error) {
    failed = true
    captured = error
  }
  assert.ok(failed, 'esperava uma rejeição')
  return captured
}

describe('remote-surface (F2-01, transporte b)', { skip: SKIP }, () => {
  it('S1 — remoteMethods marca exatamente start(stream? não), watch(stream), cancel, list, clear, status e promote', async () => {
    const world = await setup()
    try {
      // F4-01: o NOME DE FIO é `exportName` quando o nome TS difere (um membro
      // não pode ter dois `list`/`clear`/`status`/`promote` — a API pública
      // síncrona usa os nomes nus). O `method` do marcador continua sendo o nome
      // TS real (implementação) e é o que o Gateway invoca.
      const markers = dsh!.protocol.remoteMethods(world.service) as Array<{
        readonly method: string
        readonly exportName?: string
        readonly mode?: string
      }>
      const wireName = (marker: { readonly method: string; readonly exportName?: string }): string =>
        marker.exportName ?? marker.method
      const byName = new Map(markers.map(marker => [wireName(marker), marker]))
      assert.deepEqual([...byName.keys()].sort(), ['cancel', 'clear', 'list', 'promote', 'start', 'status', 'watch'])
      assert.equal(byName.get('start')?.mode, undefined, 'start é unário')
      assert.equal(byName.get('watch')?.mode, 'stream', 'watch é stream')
      for (const method of ['cancel', 'list', 'clear', 'status', 'promote']) {
        assert.equal(byName.get(method)?.mode, undefined, `${method} é unário`)
      }
      // Paridade nome-de-fio × implementação TS (os 4 renomeados aparecem aqui).
      const implementation = Object.fromEntries(markers.map(marker => [wireName(marker), marker.method]))
      assert.deepEqual(implementation, {
        cancel: 'cancel',
        clear: 'remoteClear',
        list: 'remoteList',
        promote: 'remotePromote',
        start: 'start',
        status: 'remoteStatus',
        watch: 'watch',
      })
    } finally {
      await world.dispose()
    }
  })

  it('S2 — Q14: sessionId é o 1º parâmetro de todos; signal é o ÚLTIMO do watch; nenhum agent/session', async () => {
    const world = await setup()
    try {
      // F4-01: os nomes TS dos Remote `list`/`clear`/`status`/`promote` viraram
      // `remoteList`/`remoteClear`/`remoteStatus`/`remotePromote` (a API pública
      // síncrona usa os nomes nus); o nome de FIO segue fixado no decorador.
      const expected: Record<string, string[]> = {
        start: ['sessionId', 'request'],
        watch: ['sessionId', 'exchangeId', 'signal'],
        cancel: ['sessionId', 'exchangeId'],
        remoteList: ['sessionId'],
        remoteClear: ['sessionId'],
        remoteStatus: ['sessionId'],
        remotePromote: ['sessionId', 'exchangeId'],
      }
      for (const [method, names] of Object.entries(expected)) {
        const actual = parameterNames(world.service[method] as (...args: never[]) => unknown)
        assert.deepEqual(actual, names, `${method}: parâmetros mudaram`)
        assert.equal(actual[0], 'sessionId', `${method}: 1º parâmetro deve ser sessionId (ACL do Gateway)`)
        for (const forbidden of ['agent', 'session']) {
          assert.ok(!actual.includes(forbidden), `${method}: parâmetro proibido ${forbidden}`)
        }
      }
      const watch = parameterNames(world.service['watch'] as (...args: never[]) => unknown)
      assert.equal(watch.at(-1), 'signal', 'signal deve ser o ÚLTIMO parâmetro do watch')
    } finally {
      await world.dispose()
    }
  })

  it('S3 — start + watch pelo Gateway entregam ACK e chunks na ordem, 1º chunk accepted', async () => {
    const world = await setup()
    try {
      const ack = await invoke(world, 'start', { sessionId: 'S1', request: { question: 'q', clientRequestId: 'req-1' } }) as any
      assert.equal(typeof ack.exchangeId, 'string')
      assert.equal(ack.openTurn, true)
      assert.deepEqual(ack.route, { provider: 'fake', model: 'fake-model' })
      const chunks = await collect(await openWatch(world, ack.exchangeId))
      assert.deepEqual(chunks, world.fake.script)
      assert.equal((chunks[0] as BtwChunk).kind, 'accepted')
      assert.equal((chunks.at(-1) as BtwChunk).kind, 'done')
    } finally {
      await world.dispose()
    }
  })

  it('S4a — cancel unário aborta o núcleo em < 1000 ms e encerra o stream', async () => {
    const world = await setup()
    try {
      world.fake.script = [accepted('ex-cancel')]
      world.fake.hangAfterScript = true
      const ack = await invoke(world, 'start', { sessionId: 'S1', request: { question: 'q', clientRequestId: 'req-2' } }) as any
      const stream = await openWatch(world, ack.exchangeId)
      const iterator = (stream as AsyncIterable<unknown>)[Symbol.asyncIterator]()
      const first = await iterator.next()
      assert.equal((first.value as BtwChunk).kind, 'accepted')
      const startedAt = performance.now()
      const cancelled = await invoke(world, 'cancel', { sessionId: 'S1', exchangeId: ack.exchangeId })
      assert.equal(cancelled, true)
      const chunks: unknown[] = []
      for (;;) {
        const step = await iterator.next()
        if (step.done === true) break
        chunks.push(step.value)
      }
      const elapsed = (world.fake.calls[0]?.abortedAt ?? 0) - startedAt
      console.log(`S4a cancel → abort do núcleo: ${elapsed.toFixed(1)} ms`)
      assert.equal(world.fake.calls[0]?.signal.aborted, true, 'o núcleo viu o abort')
      assert.ok(elapsed >= 0 && elapsed < 1000, `cancel levou ${elapsed} ms`)
      assert.equal((chunks.at(-1) as BtwChunk).kind, 'error')
      assert.equal((chunks.at(-1) as { code?: string }).code, 'btw/aborted')
    } finally {
      await world.dispose()
    }
  })

  it('S4b — abortar o signal do stream encerra o watch em < 1000 ms SEM abortar a troca', async () => {
    const world = await setup()
    try {
      world.fake.script = [accepted('ex-stream-abort')]
      world.fake.hangAfterScript = true
      const ack = await invoke(world, 'start', { sessionId: 'S1', request: { question: 'q', clientRequestId: 'req-3' } }) as any
      const controller = new AbortController()
      const startedAt = performance.now()
      const stream = await openWatch(world, ack.exchangeId, world.owner, controller.signal)
      const consumed = (async () => {
        for await (const _chunk of stream) { /* consome até o abort */ }
      })()
      await new Promise<void>((resolve) => { setTimeout(resolve, 5) })
      controller.abort(new Error('teste: carrier perdido'))
      const error = await rejection(consumed)
      const elapsed = performance.now() - startedAt
      console.log(`S4b abort do stream → fim: ${elapsed.toFixed(1)} ms`)
      assert.ok(elapsed < 1000, `abort do stream levou ${elapsed} ms`)
      assert.equal(dsh!.protocol.remoteErrorOf(error)?.code, 'gateway/cancelled')
      assert.equal(world.fake.calls[0]?.signal.aborted, false, 'o stream NÃO é a troca (cancel é explícito)')
      await invoke(world, 'cancel', { sessionId: 'S1', exchangeId: ack.exchangeId })
    } finally {
      await world.dispose()
    }
  })

  it('S5 — status resolve os campos + histórico/delivery e promote recusa sem pai vivo (F3-04)', async () => {
    const world = await setup()
    try {
      const status = await invoke(world, 'status', { sessionId: 'S1' }) as any
      assert.deepEqual(status, {
        enabled: true,
        compat: 'ok',
        busy: false,
        persistence: 'memory',
        promotion: 'unavailable',
        history: { max: 20 },
        promotionDelivery: 'parent',
      })
      const error = await rejection(invoke(world, 'promote', { sessionId: 'S1', exchangeId: 'ex-1' }))
      // F3-04: a porta de promoção É composta; sem agente vivo o BtwPromoter
      // recusa com `btw/invalid-request`/`parent-not-live` (o stub da F2-01,
      // que devolvia `btw/disabled`, saiu). Sem delegação o `status` segue
      // `unavailable` (acima).
      const failure = dsh!.protocol.remoteErrorOf(error) as
        | { readonly code?: string, readonly details?: { readonly reason?: string } }
        | undefined
      assert.equal(failure?.code, 'btw/invalid-request')
      assert.equal(failure?.details?.reason, 'parent-not-live')
    } finally {
      await world.dispose()
    }
  })

  it('S6 — peer não-owner sem política ⇒ remote-access/denied e núcleo chamado 0×', async () => {
    const world = await setup()
    try {
      const guest = world.peer({ kind: 'btw-test-guest', guest: 'x' })
      for (const method of ['start', 'status', 'list']) {
        const error = await rejection(invoke(world, method, {
          sessionId: 'S1',
          ...(method === 'start' ? { request: { question: 'q', clientRequestId: 'req-6' } } : {}),
        }, guest))
        assert.equal(dsh!.protocol.remoteErrorOf(error)?.code, 'remote-access/denied', `${method} deveria ser negado`)
      }
      const streamError = await rejection(openWatch(world, 'ex-1', guest))
      assert.equal(dsh!.protocol.remoteErrorOf(streamError)?.code, 'remote-access/denied')
      assert.equal(world.fake.calls.length, 0, 'ACL negada não pode ativar o núcleo')
    } finally {
      await world.dispose()
    }
  })

  it('S7a — Plano A: manifesto TYPERT registrado ⇒ strictRegistered e args ausente é gateway/arguments-invalid', async () => {
    const world = await setup({ strict: true })
    try {
      assert.notEqual(world.ctx.typert.local.get('btw/start'), undefined, 'descritor strict não registrou btw/start')
      assert.notEqual(world.ctx.typert.local.get('btw/watch'), undefined, 'descritor strict não registrou btw/watch')
      const error = await rejection(invoke(world, 'start', { sessionId: 'S1' }))
      assert.match(String(error.code), /^gateway\/(arguments|input)-invalid$/)
      assert.equal(world.fake.calls.length, 0)
    } finally {
      await world.dispose()
    }
  })

  it('S7b — Plano A: question não-string ⇒ gateway/input-invalid sem chamar o núcleo', async () => {
    const world = await setup({ strict: true })
    try {
      const error = await rejection(invoke(world, 'start', {
        sessionId: 'S1',
        request: { question: 42, clientRequestId: 'req-7' },
      }))
      assert.match(String(error.code), /^gateway\/(arguments|input)-invalid$/)
      assert.equal(world.fake.calls.length, 0)
    } finally {
      await world.dispose()
    }
  })

  it('S7c — Plano A: campo extra em request é aceito e DESCARTADO pelo codec (medido no F0-07/M8)', async () => {
    const world = await setup({ strict: true })
    try {
      await invoke(world, 'start', {
        sessionId: 'S1',
        request: { question: 'q', clientRequestId: 'req-8', extra: true },
      })
      assert.equal(world.fake.calls.length, 1)
      assert.equal(world.fake.calls[0]?.question, 'q')
      assert.equal('extra' in (world.fake.calls[0] as object), false, 'o codec normal descarta campo desconhecido')
    } finally {
      await world.dispose()
    }
  })
})
