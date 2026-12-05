/**
 * F2-06 — Não bloqueante (R1) e cancelamento (N2) pela SUPERFÍCIE REAL.
 *
 * Montagem: `composeReal({ agents: 'real', tools: [slow], … })` (pai REAL =
 * `AgentLoop` + adaptador DeepSeek real contra o `llm-mock-server`) + o gateway
 * in-process do DSH (`TypertRegistry` → `RemoteAccessService` →
 * `TypertGatewayService` → `Peer`) + o `BtwSidecarService` e o `BtwCore` REAIS
 * construídos pelo próprio teste e ligados pelo *seam* `BtwServiceSeams`.
 * Os pedidos vão pelo Gateway como um cliente de verdade (`start` unário +
 * `watch` em stream), nunca pelo núcleo direto.
 *
 * ## Adaptação obrigatória ao transporte `(b)` (F0-GATE, ADR-02)
 *
 * O ROADMAP F2-06 foi escrito quando a F2-01 prometia um único `ask` em stream;
 * a F2-01 entregou o transporte **(b)** (`start` unário + `watch` em stream +
 * `cancel` unário) e o F0-GATE mandou ajustar o texto das tarefas seguintes
 * ("F2-01 implementa `start` + `watch` + `cancel` (não um único `ask` em
 * stream)"). Logo:
 * - o ACK é o `start` unário; o 1.º chunk do `watch` é o `accepted` do buffer;
 * - **abortar o `signal` do `watch` NÃO cancela a troca**: encerra o iterador e
 *   preserva o buffer (a retomada após reload depende disso — `remote.ts` e o
 *   S4b de `remote-surface.test.ts` fixam essa semântica);
 * - a parada explícita (Stop/Esc do cliente) é `abortLive()` + `cancel` unário;
 *   é o `cancel` que aborta o gerador do núcleo, libera o *slot* e faz o
 *   adaptador lateral ver `signal.aborted === true` em < 1 s.
 * Os casos N4/N7/N8 medem as duas pontas (iterador do Gateway e adaptador
 * lateral) e imprimem `abort→fim: <n> ms`.
 *
 * ## Roteadores locais (por que não o `installStreamRouter` do kit)
 *
 * O kit F1-06 expõe `gate`/`hang` no tipo `ScriptedTurn`, mas `chunksOf()` (a
 * função que o `installStreamRouter` usa) ignora os dois; só o
 * `createScriptedAdapter` os implementa. Esta tarefa tem escopo de escrita
 * fechado (`test/integration/non-blocking.test.ts` e `test/client/cancel.test.ts`)
 * e NÃO pode editar `test/helpers/`; por isso o arquivo traz roteadores locais
 * mínimos (`installLocalRouter`) com a MESMA forma do kit (`serve`, script em
 * ordem de chegada, `repeatLast`, `calls[i].signal`) e com `gate`/`hang`
 * implementados. O pai continua podendo falar pelo `parentRouter` do kit
 * (`composeReal`) quando o roteiro não usa `gate` — N1 exercita esse caminho.
 *
 * Sem `DSH_CHECKOUT` (ou sem o checkout buildado) a suíte é pulada com
 * mensagem clara; no Mac a saída tem `# skipped 0`.
 */

import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { transpileSrc } from '../helpers/transpile-src.ts'
import type { TranspiledSrc } from '../helpers/transpile-src.ts'
import { composeReal } from '../helpers/composition.ts'
import type { CompositionAgent, RealComposition, ToolFixtureOptions } from '../helpers/composition.ts'
import { assertWorldUnchanged, eventsOf, normalizedTypes, snapshotWorld } from '../helpers/diff-session.ts'
import type { ScriptedTurn } from '../helpers/scripted-adapter.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const CHECKOUT = process.env['DSH_CHECKOUT']

/** Módulos do checkout usados pela montagem do gateway in-process (F2-01). */
const REQUIRED = [
  'vendor/cordis/lib/index.js',
  'packages/typert/protocol/lib/index.js',
  'packages/typert/registry/lib/index.js',
  'packages/api/remote-access/lib/index.js',
  'packages/api/gateway/lib/index.js',
  'packages/client/connection/lib/index.js',
] as const

const missing: string[] = CHECKOUT === undefined
  ? [...REQUIRED]
  : REQUIRED.filter(relative => !existsSync(join(CHECKOUT, relative)))

const SKIP: string | false = missing.length === 0
  ? false
  : `set DSH_CHECKOUT to a built DeepSeek Harness checkout (missing: ${missing.join(', ')})`

/** Importa um módulo do checkout por file URL (singletons reais, ADR-11). */
async function loadCheckout(relative: string): Promise<Record<string, any>> {
  if (CHECKOUT === undefined) throw new Error('sem DSH_CHECKOUT')
  return (await import(pathToFileURL(join(CHECKOUT, relative)).href)) as Record<string, any>
}

/** Infra do gateway in-process (carregada uma vez por processo). */
interface Infra {
  readonly protocol: Record<string, any>
  readonly registry: unknown
  readonly remoteAccess: unknown
  readonly gateway: unknown
  readonly Peer: new (root: unknown, options: unknown) => { dispose(): Promise<void> }
}

let infra: Infra | undefined
if (SKIP === false) {
  const [protocol, registryModule, remoteAccessModule, gatewayModule, connectionModule] = await Promise.all([
    loadCheckout('packages/typert/protocol/lib/index.js'),
    loadCheckout('packages/typert/registry/lib/index.js'),
    loadCheckout('packages/api/remote-access/lib/index.js'),
    loadCheckout('packages/api/gateway/lib/index.js'),
    loadCheckout('packages/client/connection/lib/index.js'),
  ])
  infra = {
    protocol,
    registry: registryModule['default'] ?? registryModule,
    remoteAccess: remoteAccessModule['default'] ?? remoteAccessModule,
    gateway: gatewayModule['default'] ?? gatewayModule,
    // `Peer` é o transporte cliente do Gateway (`client/connection`).
    Peer: connectionModule['Peer'] as Infra['Peer'],
  }
}

const src: TranspiledSrc | undefined = SKIP === false ? transpileSrc(ROOT) : undefined
after(() => { src?.dispose() })

/** Caso com teto de 60 s (um hang vira falha nomeada, nunca runner travado). */
const it = (name: string, fn: () => Promise<void>): void => {
  test(name, { timeout: 60_000 }, fn)
}

// ────────────────────────────────────────────────────────────────────────────
// Barreiras sem `sleep` (mesmo contrato do kit F1-06/F1-09)
// ────────────────────────────────────────────────────────────────────────────

/** Portão manual (o teste abre quando quiser; idempotente). */
interface Gate {
  readonly until: Promise<void>
  open(): void
}

/**
 * Cria um portão fechado.
 * @returns o portão.
 */
function gate(): Gate {
  let open: () => void = () => {}
  const until = new Promise<void>((resolve) => { open = resolve })
  let opened = false
  return {
    until,
    open(): void {
      if (opened) return
      opened = true
      open()
    },
  }
}

/** Avança um *macrotask* (drena microtasks e `setImmediate`s sem `setTimeout`). */
function tick(): Promise<void> {
  return new Promise<void>((resolve) => { setImmediate(resolve) })
}

// ────────────────────────────────────────────────────────────────────────────
// Roteador local scripted (`serve` + gate/hang) — ver o cabeçalho
// ────────────────────────────────────────────────────────────────────────────

/** Requisição observada (subconjunto estrutural de `GenerateOptions`). */
interface RoutedRequest {
  readonly purpose?: unknown
  readonly signal?: AbortSignal
}

/** Handle de um roteador local. */
interface LocalRouterHandle {
  readonly calls: RoutedRequest[]
  /** Resolve no PRIMEIRO pedido servido (barreira event-driven). */
  readonly firstCall: Promise<void>
  remaining(): number
  dispose(): void
}

/** Opções do roteador local. */
interface LocalRouterOptions {
  /** Lado servido pelo script; o outro segue o waterfall (`next()`). */
  readonly serve: 'btw' | 'non-btw'
  /** Turnos consumidos na ORDEM DE CHEGADA. */
  readonly script: readonly ScriptedTurn[]
  /** Reusa o último turno depois de esgotar o script. */
  readonly repeatLast?: boolean
  /** Chamado quando um `gate` é alcançado (barreira do fixture). */
  readonly onGate?: () => void
}

/** Divide um texto em `count` deltas (cópia do contrato do kit). */
function splitDeltas(text: string, count: number | undefined): string[] {
  const safeCount = count !== undefined && Number.isSafeInteger(count) && count > 0 ? count : 1
  const points = Array.from(text)
  if (safeCount === 1 || points.length === 0) return [text]
  const size = Math.ceil(points.length / safeCount)
  const deltas: string[] = []
  for (let index = 0; index < points.length; index += size) deltas.push(points.slice(index, index + size).join(''))
  return deltas
}

/**
 * Sequência de chunks de um turno scripted: `block-start` + deltas +
 * `block-end` por bloco, `usage` e `finish`.
 * @param turn - turno do roteiro.
 * @returns os chunks na ordem do contrato do kit.
 */
function chunksOfTurn(turn: ScriptedTurn): Record<string, unknown>[] {
  const blocks = turn.blocks ?? [{ type: 'text' as const, text: 'ok' }]
  const chunks: Record<string, unknown>[] = []
  let index = 0
  for (const block of blocks) {
    if (block.type === 'tool-call') {
      const argumentsText = block.arguments ?? '{}'
      chunks.push({ type: 'block-start', index, blockType: 'tool-call' })
      chunks.push({ type: 'tool-call-delta', index, id: block.id, name: block.name, argumentsDelta: argumentsText })
      chunks.push({ type: 'block-end', index, block: { type: 'tool-call', id: block.id, name: block.name, arguments: argumentsText } })
    } else {
      chunks.push({ type: 'block-start', index, blockType: block.type })
      for (const delta of splitDeltas(block.text, block.deltas)) {
        chunks.push(block.type === 'text'
          ? { type: 'text-delta', index, text: delta }
          : { type: 'reasoning-delta', index, text: delta })
      }
      chunks.push({
        type: 'block-end',
        index,
        block: block.type === 'text' ? { type: 'text', text: block.text } : { type: 'reasoning', text: block.text },
      })
    }
    index += 1
  }
  if (turn.usage !== undefined) chunks.push({ type: 'usage', usage: turn.usage })
  const toolCall = blocks.some(block => block.type === 'tool-call')
  chunks.push({ type: 'finish', reason: turn.finish ?? { kind: toolCall ? 'tool-calls' : 'stop' } })
  return chunks
}

/**
 * Espera o portão OU o abort do sinal (nunca deixa um teste pendurado quando o
 * chamador cancela).
 * @param until - promessa do portão.
 * @param signal - sinal do pedido.
 * @returns quando o portão abre ou o sinal aborta.
 */
function raceGate(until: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) return until
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', finish)
      resolve()
    }
    signal.addEventListener('abort', finish, { once: true })
    void until.then(finish, finish)
  })
}

/**
 * `true` quando o sinal existe e abortou (função-folha: evita o *narrowing* do
 * `TS` sobre `signal.aborted` que persistiria depois de um `await`).
 * @param signal - sinal do pedido.
 * @returns se está abortado.
 */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal !== undefined && signal.aborted
}

/**
 * Serve UM turno scripted, honrando `gate` (barreira após N chunks) e `hang`
 * (espera o abort depois dos blocos).
 * @param turn - turno a servir.
 * @param signal - sinal do pedido (aborto encerra o gerador).
 * @param onGate - observador do fixture (o teste sabe que o portão foi alcançado).
 * @returns o gerador de chunks.
 */
async function* serveTurn(
  turn: ScriptedTurn,
  signal: AbortSignal | undefined,
  onGate: (() => void) | undefined,
): AsyncGenerator<Record<string, unknown>> {
  const chunks = chunksOfTurn(turn)
  let emitted = 0
  for (const chunk of chunks) {
    if (isAborted(signal)) return
    yield chunk
    emitted += 1
    if (turn.gate !== undefined && emitted === turn.gate.afterChunks) {
      onGate?.()
      await raceGate(turn.gate.until, signal)
      if (isAborted(signal)) return
    }
  }
  if (turn.hang === true && signal !== undefined) {
    onGate?.()
    await raceGate(new Promise<void>(() => {}), signal)
  }
}

/**
 * Instala um roteador local no waterfall `llm/stream` (mesma forma do kit).
 * @param ctx - contexto da composição.
 * @param options - lado servido, script e observador de portão.
 * @returns o handle (descarte no fim do teste).
 */
function installLocalRouter(ctx: unknown, options: LocalRouterOptions): LocalRouterHandle {
  const calls: RoutedRequest[] = []
  const script = [...options.script]
  let firstOpen: () => void = () => {}
  const firstCall = new Promise<void>((resolve) => { firstOpen = resolve })
  let cursor = 0
  let disposed = false
  const take = (): ScriptedTurn => {
    if (cursor < script.length) {
      const turn = script[cursor] as ScriptedTurn
      cursor += 1
      return turn
    }
    if (options.repeatLast === true) return script[script.length - 1] as ScriptedTurn
    throw new Error('local-router: script exhausted (pass repeatLast or more turns)')
  }
  type Listener = (request: RoutedRequest, next: () => AsyncIterable<unknown>) => AsyncIterable<unknown>
  type EventSource = {
    on(name: string, listener: Listener, options?: { prepend?: boolean }): () => unknown
  }
  const handler: Listener = (request, next) => {
    const isBtw = request.purpose === 'btw'
    const servesRequest = options.serve === 'btw' ? isBtw : !isBtw
    if (!servesRequest) return next()
    const turn = take()
    calls.push(request)
    if (calls.length === 1) firstOpen()
    return serveTurn(turn, request.signal, options.onGate)
  }
  const off = (ctx as EventSource).on('llm/stream', handler, { prepend: true })
  return {
    calls,
    firstCall,
    remaining: () => (options.repeatLast === true ? Number.POSITIVE_INFINITY : Math.max(0, script.length - cursor)),
    dispose(): void {
      if (disposed) return
      disposed = true
      off()
    },
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Ferramentas do pai
// ────────────────────────────────────────────────────────────────────────────

/** Ferramenta `slow` que sinaliza o arranque e espera o teste liberar. */
interface SlowTool {
  readonly spec: ToolFixtureOptions
  /** Resolve quando `execute()` começou. */
  readonly started: Promise<void>
  release(): void
}

/** Cria a ferramenta longa do pai. */
function createSlowTool(): SlowTool {
  const started = gate()
  const releasing = gate()
  return {
    spec: {
      name: 'slow',
      description: 'Tool slow that runs until the test releases its gate.',
      parameters: {},
      async execute() {
        started.open()
        await releasing.until
        return [{ type: 'text', text: 'slow done' }]
      },
    },
    started: started.until,
    release(): void { releasing.open() },
  }
}

/** Ferramenta que resolve imediatamente (controle). */
function instantTool(name: string): ToolFixtureOptions {
  return {
    name,
    description: `Tool ${name} that resolves immediately.`,
    parameters: {},
    async execute() {
      return [{ type: 'text', text: `${name} done` }]
    },
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Mundo: composição real + gateway + Remote/Core REAIS
// ────────────────────────────────────────────────────────────────────────────

/** Especificação do mundo de um caso. */
interface WorldSpec {
  /** `W`: lateral no FIO (mock); `S`: lateral servido por script local. */
  readonly kind: 'W' | 'S'
  /** Roteiro do pai (sempre por script). */
  readonly parentScript: readonly ScriptedTurn[]
  /** `kit` = `parentRouter` do composeReal (sem gate); `local` = roteador local. */
  readonly parentVia: 'kit' | 'local'
  /** Roteiro do lateral (obrigatório em `S`). */
  readonly lateralScript?: readonly ScriptedTurn[]
  /** Repete o último turno do lateral (default: esgotar é erro). */
  readonly lateralRepeatLast?: boolean
  /** Liga a ferramenta `slow` no pai. */
  readonly slowTool?: boolean
  /** Chamado quando o portão do roteiro do pai é alcançado. */
  readonly onParentGate?: () => void
  /** Chamado quando o portão do roteiro do lateral é alcançado. */
  readonly onLateralGate?: () => void
}

/** Handle do mundo (descarte SEMPRE no `finally`). */
interface World {
  readonly comp: RealComposition
  /** Núcleo REAL (injetado no serviço pelo seam). */
  readonly core: any
  readonly service: any
  /** `CompositionAgent` do pai (loop real). */
  readonly parent: CompositionAgent
  readonly slow: SlowTool | undefined
  readonly lateral: LocalRouterHandle | undefined
  /** Inicia o turno do pai (NÃO aguarda; use `parentDone()`). */
  startParent(): Promise<void>
  /** O turno do pai em voo (quando `startParent()` foi chamado). */
  parentDone(): Promise<void>
  invoke(method: string, args: Record<string, unknown>): Promise<any>
  gatewayStream(sessionId: string, exchangeId: string, signal?: AbortSignal): Promise<AsyncIterable<BtwChunk>>
  streamAs(peer: unknown, sessionId: string, exchangeId: string, signal?: AbortSignal): Promise<AsyncIterable<BtwChunk>>
  startAsk(sessionId: string, question: string, signal?: AbortSignal): Promise<{ readonly ack: any; readonly watch: AsyncIterable<BtwChunk> }>
  cancelExchange(sessionId: string, exchangeId: string): Promise<boolean>
  /** `peer` do principal `owner` (cliente do Gateway). */
  readonly owner: unknown
  readonly rootContext: unknown
  dispose(): Promise<void>
}

/** Contador de sessões/pedidos do arquivo (ids determinísticos). */
let worldSeq = 0

/**
 * Monta o mundo REAL de um caso: composição real (pai real + mock do DSH),
 * gateway in-process, `BtwSidecarService` REAL e `BtwCore` REAL pelo seam.
 * @param spec - lado do lateral, roteiros e ferramentas.
 * @returns o mundo (fechar no `finally`).
 */
async function createWorld(spec: WorldSpec): Promise<World> {
  if (SKIP !== false || src === undefined || infra === undefined) throw new Error('sem checkout')
  worldSeq += 1
  const slow = spec.slowTool === true ? createSlowTool() : undefined
  const comp = await composeReal({
    agents: 'real',
    mock: { sequence: ['success'], repeatLast: true, chunkDelayMs: 0 },
    ...(slow === undefined ? {} : { tools: [slow.spec] }),
    ...(spec.parentVia === 'kit' ? { parentRouter: spec.parentScript } : {}),
  })
  const cleanups: (() => void)[] = []
  let parentLocal: LocalRouterHandle | undefined
  let lateral: LocalRouterHandle | undefined
  let parentSettled: Promise<void> | undefined
  try {
    // 1. Gateway in-process: Registry → RemoteAccess → Gateway (ordem da F2-01).
    const mountPlugin = (plugin: unknown, config?: unknown): PromiseLike<unknown> =>
      (comp.ctx as unknown as { plugin(plugin: unknown, config?: unknown): PromiseLike<unknown> })
        .plugin(plugin, config)
    await mountPlugin(infra.registry)
    await mountPlugin(infra.remoteAccess)
    await mountPlugin(infra.gateway, {})

    // 2. Roteiros por script (pai e/ou lateral) — instalados sobre o ctx real.
    if (spec.parentVia === 'local') {
      parentLocal = installLocalRouter(comp.ctx, {
        serve: 'non-btw',
        script: spec.parentScript,
        repeatLast: true,
        ...(spec.onParentGate === undefined ? {} : { onGate: spec.onParentGate }),
      })
      cleanups.push(() => { parentLocal?.dispose() })
    }
    if (spec.kind === 'S') {
      if (spec.lateralScript === undefined) throw new Error('world S precisa de lateralScript')
      lateral = installLocalRouter(comp.ctx, {
        serve: 'btw',
        script: spec.lateralScript,
        repeatLast: spec.lateralRepeatLast === true,
        ...(spec.onLateralGate === undefined ? {} : { onGate: spec.onLateralGate }),
      })
      cleanups.push(() => { lateral?.dispose() })
    }

    // 3. Serviço/Core REAIS pelo seam (a mesma instância do ctx da composição).
    const serviceModule = await src.load<{ BtwSidecarService: new (ctx: unknown, config?: unknown, seams?: unknown) => any }>('src/index.ts')
    const coreModule = await src.load<{ BtwCore: new (ctx: unknown) => any }>('src/host/service.ts')
    const core = new coreModule.BtwCore(comp.ctx)
    const service = new serviceModule.BtwSidecarService(comp.ctx, undefined, { core })

    // 4. Pai real + peer owner do Gateway.
    const parent = await comp.createParent(`f2-06-${spec.kind}-${worldSeq}`)
    const contextClass = (comp.dsh.cordis as { Context: { root: symbol } }).Context
    const rootContext = (comp.ctx as unknown as Record<symbol, unknown>)[contextClass.root]
    const owner = new infra.Peer(rootContext, { principal: { kind: 'owner' } })

    const world: World = {
      comp,
      core,
      service,
      parent,
      slow,
      lateral,
      owner,
      rootContext,
      startParent(): Promise<void> {
        const settled = comp.send(parent, 'go')
        parentSettled = settled
        return settled
      },
      parentDone(): Promise<void> {
        if (parentSettled === undefined) throw new Error('startParent() ainda não foi chamado')
        return parentSettled
      },
      async invoke(method: string, args: Record<string, unknown>): Promise<any> {
        const gateway = (comp.ctx as unknown as { typertGateway: { invoke(input: unknown): Promise<unknown> } }).typertGateway
        return await gateway.invoke({ namespace: 'btw', method, args, peer: owner })
      },
      async gatewayStream(streamSessionId: string, exchangeId: string, signal?: AbortSignal): Promise<AsyncIterable<BtwChunk>> {
        return await world.streamAs(owner, streamSessionId, exchangeId, signal)
      },
      async streamAs(peer: unknown, streamSessionId: string, exchangeId: string, signal?: AbortSignal): Promise<AsyncIterable<BtwChunk>> {
        const gateway = (comp.ctx as unknown as { typertGateway: { stream(input: unknown): Promise<AsyncIterable<BtwChunk>> } }).typertGateway
        return await gateway.stream({
          namespace: 'btw',
          method: 'watch',
          args: { sessionId: streamSessionId, exchangeId },
          peer,
          ...(signal === undefined ? {} : { signal }),
        })
      },
      async startAsk(sessionIdForAsk: string, question: string, signal?: AbortSignal): Promise<{ readonly ack: any; readonly watch: AsyncIterable<BtwChunk> }> {
        worldSeq += 1
        const ack = await world.invoke('start', {
          sessionId: sessionIdForAsk,
          request: { question, clientRequestId: `f2-06-${worldSeq}` },
        })
        const watch = await world.gatewayStream(sessionIdForAsk, ack.exchangeId, signal)
        return { ack, watch }
      },
      async cancelExchange(cancelSessionId: string, exchangeId: string): Promise<boolean> {
        return await world.invoke('cancel', { sessionId: cancelSessionId, exchangeId }) as boolean
      },
      async dispose(): Promise<void> {
        for (const cleanup of cleanups.splice(0)) {
          try {
            cleanup()
          } catch {
            /* roteador já descartado */
          }
        }
        slow?.release()
        if (parentSettled !== undefined) await parentSettled.catch(() => {})
        await comp.close()
      },
    }
    return world
  } catch (error) {
    for (const cleanup of cleanups.splice(0)) {
      try {
        cleanup()
      } catch {
        /* roteador já descartado */
      }
    }
    slow?.release()
    await comp.close().catch(() => {})
    throw error
  }
}

/** Id da sessão-pai de um mundo. */
function sessionOf(world: World): string {
  return String(world.parent.session.id)
}

// ────────────────────────────────────────────────────────────────────────────
// Oráculos e helpers dos casos
// ────────────────────────────────────────────────────────────────────────────

/** Coleta um iterable do Gateway (propaga a rejeição do transporte). */
async function collect(iterable: AsyncIterable<BtwChunk>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

/** Código de um `RemoteError` do Gateway (`protocol.remoteErrorOf`). */
function remoteCode(error: unknown): string | undefined {
  if (infra === undefined) return undefined
  const failure = (infra.protocol['remoteErrorOf'] as ((value: unknown) => { readonly code?: string } | undefined) | undefined)?.(error)
  return failure?.code
}

/** Executa e devolve a rejeição (exige que rejeite). */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  let failed = false
  let captured: unknown
  try {
    await promise
  } catch (error) {
    failed = true
    captured = error
  }
  assert.equal(failed, true, 'esperava uma rejeição')
  return captured
}

/** Drena um iterador parcialmente consumido, devolvendo o que faltou. */
async function drain(
  iterator: AsyncIterator<BtwChunk>,
): Promise<{ readonly chunks: BtwChunk[]; readonly error: unknown }> {
  const chunks: BtwChunk[] = []
  try {
    for (;;) {
      const step = await iterator.next()
      if (step.done === true) return { chunks, error: undefined }
      chunks.push(step.value)
    }
  } catch (error) {
    return { chunks, error }
  }
}

/** `turn/end` mais recente do pai. */
function lastTurnEnd(session: unknown): { readonly type: string; readonly data: Record<string, unknown> } | undefined {
  const events = eventsOf(session as never) as readonly { readonly type: string; readonly data: Record<string, unknown> }[]
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'turn/end') return event
  }
  return undefined
}

/** Razão (`kind`) do último `turn/end` do pai. */
function lastTurnEndKind(session: unknown): string | undefined {
  const end = lastTurnEnd(session)
  if (end === undefined) return undefined
  const reason = end.data['reason']
  if (typeof reason !== 'object' || reason === null) return undefined
  const kind = (reason as { readonly kind?: unknown }).kind
  return typeof kind === 'string' ? kind : undefined
}

/**
 * Controle sem `/btw`: roda o MESMO roteiro de pai numa composição nova e
 * devolve os tipos de evento normalizados do turno.
 * @param options - roteiro, via (`kit`/`local`) e ferramenta do pai.
 * @returns `normalizedTypes(parent.session)` do controle.
 */
async function controlParentTypes(options: {
  readonly parentScript: readonly ScriptedTurn[]
  readonly via: 'kit' | 'local'
  readonly tool?: string
}): Promise<string[]> {
  const comp = await composeReal({
    agents: 'real',
    mock: { sequence: ['success'], repeatLast: true, chunkDelayMs: 0 },
    ...(options.tool === undefined ? {} : { tools: [instantTool(options.tool)] }),
    ...(options.via === 'kit' ? { parentRouter: options.parentScript } : {}),
  })
  let local: LocalRouterHandle | undefined
  try {
    if (options.via === 'local') {
      // Controle sem `/btw`: o portão já nasce aberto (mesmos chunks/eventos).
      const script = options.parentScript.map((turn): ScriptedTurn => turn.gate === undefined
        ? turn
        : { ...turn, gate: { afterChunks: turn.gate.afterChunks, until: Promise.resolve() } })
      local = installLocalRouter(comp.ctx, { serve: 'non-btw', script, repeatLast: true })
    }
    const parent = await comp.createParent('f2-06-control')
    await comp.send(parent, 'go')
    return normalizedTypes(parent.session)
  } finally {
    local?.dispose()
    await comp.close()
  }
}

/** Roteiro padrão do pai em ferramenta longa: passo 1 (texto + tool-call) e passo 2. */
function toolParentScript(toolName: string): readonly ScriptedTurn[] {
  return [
    {
      blocks: [
        { type: 'text', text: 'PARENT-STEP' },
        { type: 'tool-call', id: 'call-slow', name: toolName, arguments: '{}' },
      ],
    },
    { blocks: [{ type: 'text', text: 'PARENT-DONE' }] },
  ]
}

/** Roteiro padrão do pai ocioso (1 passo de texto). */
const IDLE_PARENT_SCRIPT: readonly ScriptedTurn[] = [{ blocks: [{ type: 'text', text: 'PARENT-OK' }] }]

// ────────────────────────────────────────────────────────────────────────────
// N1 — pai em ferramenta longa (lateral no fio) — R1 pela superfície real
// ────────────────────────────────────────────────────────────────────────────

describe('non-blocking (F2-06)', { skip: SKIP }, () => {
  it('N1 — pai em ferramenta longa (W): /btw responde em paralelo e o turno termina como o controle', async () => {
    const world = await createWorld({
      kind: 'W',
      parentVia: 'kit',
      slowTool: true,
      parentScript: toolParentScript('slow'),
    })
    try {
      const settled = world.startParent()
      await world.slow?.started
      assert.equal(world.parent.status, 'running', 'o pai está no turno com a ferramenta presa')
      const sessionId = sessionOf(world)

      const before = await snapshotWorld(world.comp, world.parent.session)
      const inboxBefore = [...world.comp.observed.inbox]
      const statusesBefore = [...world.comp.observed.statuses]

      const chunks: BtwChunk[] = []
      let firstTextDelta = false
      const { watch } = await world.startAsk(sessionId, 'o que está acontecendo?')
      for await (const chunk of watch) {
        chunks.push(chunk)
        if (chunk.kind === 'text-delta' && !firstTextDelta) {
          firstTextDelta = true
          // R1: o 1.º token lateral chega com o pai AINDA no turno (ferramenta presa).
          assert.equal(world.parent.status, 'running', 'R1: 1.º text-delta antes do fim do turno do pai')
        }
      }

      assert.equal(chunks[0]?.kind, 'accepted', 'ACK é o 1.º chunk do watch')
      assert.equal((chunks[0] as { readonly openTurn?: boolean }).openTurn, true, 'o pai tem turno aberto')
      assert.equal(chunks.at(-1)?.kind, 'done', 'o lateral terminou ANTES de liberar a ferramenta')
      assert.equal(firstTextDelta, true, 'R1: houve text-delta lateral')

      const after = await snapshotWorld(world.comp, world.parent.session)
      assertWorldUnchanged(before, after)
      assert.deepEqual([...world.comp.observed.inbox], inboxBefore, 'inbox do pai intocado')
      assert.deepEqual([...world.comp.observed.statuses], statusesBefore, 'sem transição de status do pai')

      assert.equal(world.comp.server.requests.length, 1, 'só o lateral foi ao fio')
      const body = JSON.stringify(world.comp.server.requests[0]?.body)
      assert.equal(body.includes('tool_use'), false, 'o pedido lateral não tem tool_use')
      assert.equal(body.includes('tool_result'), false, 'o pedido lateral não tem tool_result')

      // O pai continua no MESMO turno depois do /btw terminar.
      assert.equal(world.parent.status, 'running', 'o /btw não interrompeu o pai')

      const controlTypes = await controlParentTypes({
        parentScript: toolParentScript('slow'),
        via: 'kit',
        tool: 'slow',
      })
      world.slow?.release()
      await settled
      assert.equal(world.parent.status, 'idle', 'o pai termina')
      assert.equal(lastTurnEndKind(world.parent.session), 'completed', 'o turno do pai não foi abortado')
      assert.deepEqual(
        normalizedTypes(world.parent.session),
        controlTypes,
        'o turno principal termina no MESMO estado do controle sem /btw',
      )
      assert.deepEqual(world.comp.observed.toolExecutions, ['slow'], 'a ferramenta do pai executou 1×')
    } finally {
      await world.dispose()
    }
  })

  // ──────────────────────────────────────────────────────────────────────────
  // N2 — pai no meio de um passo de streaming (lateral no fio)
  // ──────────────────────────────────────────────────────────────────────────

  it('N2 — pai em passo streaming (W): /btw termina antes do gate abrir', async () => {
    const parentGate = gate()
    const gateReached = gate()
    const streamingParentScript = (): readonly ScriptedTurn[] => [
      {
        blocks: [{ type: 'text', text: 'PARENT-STREAM-TEXT', deltas: 4 }],
        gate: { afterChunks: 2, until: parentGate.until },
      },
      { blocks: [{ type: 'text', text: 'PARENT-DONE' }] },
    ]
    const world = await createWorld({
      kind: 'W',
      parentVia: 'local',
      parentScript: streamingParentScript(),
      onParentGate: () => gateReached.open(),
    })
    try {
      const settled = world.startParent()
      await gateReached.until
      assert.equal(world.parent.status, 'running', 'o pai está com o passo aberto no meio do texto')
      const sessionId = sessionOf(world)

      const before = await snapshotWorld(world.comp, world.parent.session)
      const chunks = await collect((await world.startAsk(sessionId, 'e agora?')).watch)
      const after = await snapshotWorld(world.comp, world.parent.session)

      assert.equal(chunks[0]?.kind, 'accepted')
      assert.equal((chunks[0] as { readonly openTurn?: boolean }).openTurn, true, 'passo aberto ⇒ openTurn')
      assert.equal(chunks.at(-1)?.kind, 'done', 'R5: o lateral conclui (sem INVALID_REQUEST) antes do gate')
      assertWorldUnchanged(before, after)
      assert.equal(world.parent.status, 'running', 'o gate ainda está fechado: o pai não terminou por causa do /btw')
      assert.equal(world.comp.server.requests.length, 1, 'só o lateral foi ao fio')

      parentGate.open()
      await settled
      assert.equal(world.parent.status, 'idle')
      assert.equal(lastTurnEndKind(world.parent.session), 'completed')
      const controlTypes = await controlParentTypes({
        parentScript: streamingParentScript(),
        via: 'local',
      })
      assert.deepEqual(
        normalizedTypes(world.parent.session),
        controlTypes,
        'liberado o gate, os eventos novos do pai são os naturais (iguais ao controle)',
      )
    } finally {
      parentGate.open()
      await world.dispose()
    }
  })

  // ──────────────────────────────────────────────────────────────────────────
  // N3 — parar o pai NÃO cancela um /btw já aceito
  // ──────────────────────────────────────────────────────────────────────────

  it('N3 — parar o pai NÃO cancela o /btw (S)', async () => {
    const lateralGate = gate()
    const world = await createWorld({
      kind: 'S',
      parentVia: 'kit',
      slowTool: true,
      parentScript: toolParentScript('slow'),
      lateralScript: [
        {
          blocks: [{ type: 'text', text: 'LATERAL-PARTIAL', deltas: 2 }],
          gate: { afterChunks: 2, until: lateralGate.until },
        },
      ],
    })
    try {
      const settled = world.startParent()
      await world.slow?.started
      const sessionId = sessionOf(world)
      const { watch } = await world.startAsk(sessionId, 'pergunta lateral')
      const iterator = watch[Symbol.asyncIterator]()
      const accepted = await iterator.next()
      assert.equal((accepted.value as BtwChunk).kind, 'accepted')
      const firstDelta = await iterator.next()
      assert.equal((firstDelta.value as BtwChunk).kind, 'text-delta', 'o lateral já streamou 1 delta')

      const adapterSignal = world.lateral?.calls[0]?.signal
      assert.ok(adapterSignal !== undefined, 'o adaptador lateral viu o pedido')

      // Stop do PAI (usuário para o turno principal).
      ;(world.parent as unknown as { cancel(cause: { kind: 'user' }): void }).cancel({ kind: 'user' })
      world.slow?.release()
      await settled

      assert.equal(lastTurnEndKind(world.parent.session), 'aborted', 'o turno do pai foi abortado')
      assert.equal(adapterSignal.aborted, false, 'parar o pai NÃO aborta o /btw aceito')

      // O stream lateral continua aberto (nada o encerrou).
      let lateralEnded = false
      const pending = iterator.next()
      void pending.then(() => { lateralEnded = true }, () => { lateralEnded = true })
      await tick()
      assert.equal(lateralEnded, false, 'o /btw aceito continua em voo')

      lateralGate.open()
      const tail = await drain(iterator)
      assert.equal(tail.error, undefined)
      assert.equal(pending !== undefined, true)
      assert.equal(tail.chunks.at(-1)?.kind, 'done', 'liberado o portão, o /btw conclui normalmente')
    } finally {
      lateralGate.open()
      await world.dispose()
    }
  })

  // ──────────────────────────────────────────────────────────────────────────
  // N4 — cancelar o /btw NÃO cancela o pai; abort→fim < 1 s
  // ──────────────────────────────────────────────────────────────────────────

  it('N4 — cancelar o /btw NÃO cancela o pai; abort→fim < 1000 ms (S)', async () => {
    const lateralGate = gate()
    const world = await createWorld({
      kind: 'S',
      parentVia: 'kit',
      slowTool: true,
      parentScript: toolParentScript('slow'),
      lateralScript: [
        {
          blocks: [{ type: 'text', text: 'PARTIAL-ANSWER', deltas: 2 }],
          gate: { afterChunks: 2, until: lateralGate.until },
        },
      ],
    })
    try {
      const settled = world.startParent()
      await world.slow?.started
      const sessionId = sessionOf(world)
      const controller = new AbortController()
      const { ack, watch } = await world.startAsk(sessionId, 'pergunta lateral', controller.signal)
      const iterator = watch[Symbol.asyncIterator]()
      const accepted = await iterator.next()
      assert.equal((accepted.value as BtwChunk).kind, 'accepted')
      const firstDelta = await iterator.next()
      assert.equal((firstDelta.value as BtwChunk).kind, 'text-delta')
      const adapterSignal = world.lateral?.calls[0]?.signal
      assert.ok(adapterSignal !== undefined)
      assert.equal(adapterSignal.aborted, false)
      let adapterAbortedAt = 0
      const adapterAborted = new Promise<void>((resolve) => {
        adapterSignal.addEventListener('abort', () => {
          adapterAbortedAt = performance.now()
          resolve()
        }, { once: true })
      })

      const t0 = performance.now()
      // Cadeia real do Stop/Esc do cliente: aborta o stream do watch e pede o
      // `cancel` unário (o store da F2-02 faz exatamente estas duas chamadas).
      controller.abort()
      const cancelled = await world.cancelExchange(sessionId, ack.exchangeId)
      const drained = await drain(iterator)
      const tEnd = performance.now()
      await adapterAborted
      const elapsed = adapterAbortedAt - t0
      const elapsedEnd = tEnd - t0
      console.log(`N4 abort→fim: ${elapsed.toFixed(1)} ms (iterador: ${elapsedEnd.toFixed(1)} ms)`)

      assert.equal(cancelled, true, 'o cancel unário encontrou a troca')
      assert.equal(adapterSignal.aborted, true, 'o adaptador lateral viu o abort')
      assert.ok(elapsed >= 0 && elapsed < 1000, `abort→abort do adaptador levou ${elapsed} ms`)
      assert.ok(elapsedEnd >= 0 && elapsedEnd < 1000, `abort→fim do iterador levou ${elapsedEnd} ms`)
      // O iterador SEMPRE termina: ou rejeita com gateway/cancelled (o signal do
      // watch venceu) ou termina com o terminal `error{btw/aborted}` do núcleo.
      if (drained.error !== undefined) {
        assert.equal(remoteCode(drained.error), 'gateway/cancelled', 'iterador cancelado pelo Gateway')
      } else {
        const terminal = drained.chunks.at(-1)
        if (terminal !== undefined) {
          assert.equal(terminal.kind, 'error', 'terminal do núcleo')
          assert.equal((terminal as { readonly code?: string }).code, 'btw/aborted')
        }
      }

      // O pai NÃO foi cancelado: segue running e termina normalmente.
      assert.equal(world.parent.status, 'running', 'cancelar o /btw não para o pai')
      world.slow?.release()
      await settled
      assert.equal(lastTurnEndKind(world.parent.session), 'completed', 'o pai fecha o turno normalmente')
    } finally {
      lateralGate.open()
      await world.dispose()
    }
  })

  // ──────────────────────────────────────────────────────────────────────────
  // N5 — slot liberado no abort e btw/busy só para o 2.º ask simultâneo
  // ──────────────────────────────────────────────────────────────────────────

  it('N5 — slot liberado após cancelar; 2.º ask simultâneo recebe btw/busy; sessões diferentes concorrem (S)', async () => {
    const never = gate()
    const held = gate()
    const otherHeld = gate()
    const world = await createWorld({
      kind: 'S',
      parentVia: 'kit',
      parentScript: IDLE_PARENT_SCRIPT,
      lateralScript: [
        // ask 1 — cancelado (gate que nunca abre; o abort encerra o gerador).
        { blocks: [{ type: 'text', text: 'CANCELLED', deltas: 2 }], gate: { afterChunks: 2, until: never.until } },
        // ask 2 — conclusão normal logo depois do cancelamento.
        { blocks: [{ type: 'text', text: 'SECOND-ANSWER' }] },
        // ask 3 — segue intacto enquanto o ask 4 recebe btw/busy.
        { blocks: [{ type: 'text', text: 'HELD-ANSWER', deltas: 2 }], gate: { afterChunks: 2, until: held.until } },
        // ask 5 — outra SESSÃO, em paralelo (concorrência entre sessões, F1-08).
        { blocks: [{ type: 'text', text: 'OTHER-SESSION', deltas: 2 }], gate: { afterChunks: 2, until: otherHeld.until } },
      ],
    })
    try {
      // Pai: um turno normal para existir request/header (fica ocioso depois).
      await world.startParent()
      assert.equal(world.parent.status, 'idle')
      const sessionId = sessionOf(world)

      // (a) ask 1 aceito, depois cancelado ⇒ o slot volta a 0 IMEDIATAMENTE.
      const controller = new AbortController()
      const first = await world.startAsk(sessionId, 'primeira', controller.signal)
      const firstIterator = first.watch[Symbol.asyncIterator]()
      const firstAccepted = await firstIterator.next()
      assert.equal((firstAccepted.value as BtwChunk).kind, 'accepted')
      const secondChunk = await firstIterator.next()
      assert.equal((secondChunk.value as BtwChunk).kind, 'text-delta')
      controller.abort()
      assert.equal(await world.cancelExchange(sessionId, first.ack.exchangeId), true)
      await drain(firstIterator)
      assert.equal(world.core.activeCount(), 0, 'o slot foi liberado no abort (antes do fim do gerador)')

      // (b) "logo após, sem esperar": o novo ask NÃO recebe btw/busy.
      const second = await world.startAsk(sessionId, 'segunda')
      const secondChunks = await collect(second.watch)
      assert.equal(secondChunks[0]?.kind, 'accepted', 'novo ask aceito (sem btw/busy)')
      assert.equal(secondChunks.at(-1)?.kind, 'done')
      assert.equal(world.core.activeCount(), 0)

      // (c) dois asks simultâneos na MESMA sessão: btw/busy só para o 2.º.
      const third = await world.startAsk(sessionId, 'terceira')
      const thirdIterator = third.watch[Symbol.asyncIterator]()
      const thirdAccepted = await thirdIterator.next()
      assert.equal((thirdAccepted.value as BtwChunk).kind, 'accepted')
      const thirdDelta = await thirdIterator.next()
      assert.equal((thirdDelta.value as BtwChunk).kind, 'text-delta')
      const busy = await rejectionOf(world.invoke('start', {
        sessionId,
        request: { question: 'quarta', clientRequestId: 'f2-06-busy' },
      }))
      assert.equal(remoteCode(busy), 'btw/busy', 'o 2.º ask simultâneo recebe btw/busy')
      assert.equal(world.core.activeCount(), 1, 'o 1.º ask segue ativo e intacto')

      // (d) concorrência ENTRE SESSÕES: outra sessão-pai roda 1 ask em paralelo.
      const otherParent = await world.comp.createParent('f2-06-n5-other')
      await world.comp.send(otherParent, 'go')
      const otherSessionId = String(otherParent.session.id)
      const other = await world.startAsk(otherSessionId, 'outra sessão')
      const otherIterator = other.watch[Symbol.asyncIterator]()
      const otherAccepted = await otherIterator.next()
      assert.equal((otherAccepted.value as BtwChunk).kind, 'accepted', 'a 2.ª sessão é aceita em paralelo')
      await otherIterator.next()
      assert.equal(world.core.activeCount(), 2, 'ask de sessões diferentes concorrem (maxActiveGlobal=4)')
      assert.equal(world.core.activeCount(sessionId), 1, 'a 1.ª sessão mantém 1 slot ativo')
      assert.equal(world.core.activeCount(otherSessionId), 1, 'a 2.ª sessão tem o slot dela')
      assert.equal(await world.cancelExchange(otherSessionId, other.ack.exchangeId), true)
      await drain(otherIterator)
      assert.equal(world.core.activeCount(), 1, 'cancelar a 2.ª sessão libera SÓ o slot dela')
      assert.equal(world.core.activeCount(otherSessionId), 0)
      assert.equal(world.core.activeCount(sessionId), 1, 'o ask da 1.ª sessão segue intacto')

      held.open()
      const thirdTail = await drain(thirdIterator)
      assert.equal(thirdTail.error, undefined)
      assert.equal(thirdTail.chunks.at(-1)?.kind, 'done', 'o 1.º ask segue intacto até o done')
      assert.equal(world.core.activeCount(), 0)
    } finally {
      never.open()
      held.open()
      otherHeld.open()
      await world.dispose()
    }
  })

  // ──────────────────────────────────────────────────────────────────────────
  // N6 — 20 asks sequenciais sem vazamentos (listeners, ctx.on, timers, dispose)
  // ──────────────────────────────────────────────────────────────────────────

  it('N6 — 20 asks sem vazamentos: listeners de signal/ctx.on, timers e dispose ≤ 1 s (S)', async () => {
    const sideTurns: ScriptedTurn[] = []
    for (let index = 0; index < 20; index += 1) {
      if (index % 2 === 0) {
        // Conclusão normal.
        sideTurns.push({ blocks: [{ type: 'text', text: `ANSWER-${index}` }] })
      } else {
        // "hang" abortado: portão que nunca abre; o cancel encerra o gerador.
        sideTurns.push({
          blocks: [{ type: 'text', text: `HANG-${index}`, deltas: 2 }],
          gate: { afterChunks: 2, until: new Promise<void>(() => {}) },
        })
      }
    }
    const world = await createWorld({
      kind: 'S',
      parentVia: 'kit',
      parentScript: IDLE_PARENT_SCRIPT,
      lateralScript: sideTurns,
    })
    try {
      await world.startParent()
      const sessionId = sessionOf(world)

      // Oráculo de `ctx.on`: registra cada listener e conta os AINDA vivos.
      const tracker = trackListeners(world.comp.ctx)
      // Prova que o oráculo NÃO é vacuoso.
      const probeDispose = (world.comp.ctx as unknown as { on(name: string, listener: () => void): () => void })
        .on('f2-06-probe', () => {})
      assert.equal(tracker.live(), 1, 'o oráculo de ctx.on conta registros')
      probeDispose()
      assert.equal(tracker.live(), 0)
      const ctxBaseline = tracker.live()

      const timeoutsBefore = process.getActiveResourcesInfo().filter(resource => resource === 'Timeout').length

      for (let index = 0; index < 20; index += 1) {
        const controller = new AbortController()
        const listenersBefore = getEventListeners(controller.signal, 'abort').length
        const { ack, watch } = await world.startAsk(sessionId, `pergunta ${index}`, controller.signal)
        const iterator = watch[Symbol.asyncIterator]()
        const accepted = await iterator.next()
        assert.equal((accepted.value as BtwChunk).kind, 'accepted', `ask ${index}: ACK`)
        if (index % 2 === 0) {
          const tail = await drain(iterator)
          assert.equal(tail.error, undefined)
          assert.equal(tail.chunks.at(-1)?.kind, 'done', `ask ${index}: done`)
        } else {
          await iterator.next() // 1.º delta: alcança o portão fechado
          controller.abort()
          assert.equal(await world.cancelExchange(sessionId, ack.exchangeId), true)
          await drain(iterator)
        }
        assert.equal(world.core.activeCount(), 0, `ask ${index}: slot liberado`)
        assert.equal(
          getEventListeners(controller.signal, 'abort').length,
          listenersBefore,
          `ask ${index}: nenhum listener de abort fica pendurado no signal do chamador`,
        )
        assert.equal(tracker.live(), ctxBaseline, `ask ${index}: nenhum listener ctx.on vazado`)
      }

      assert.equal(world.lateral?.remaining(), 0, 'o roteiro do lateral foi consumido exatamente 1× por ask')
      await tick()
      const timeoutsAfter = process.getActiveResourcesInfo().filter(resource => resource === 'Timeout').length
      assert.ok(timeoutsAfter <= timeoutsBefore, `watchdogs vazados: Timeout ${timeoutsBefore}→${timeoutsAfter}`)

      const t0 = performance.now()
      await world.core.dispose()
      const elapsed = performance.now() - t0
      console.log(`N6 dispose do núcleo: ${elapsed.toFixed(1)} ms`)
      assert.ok(elapsed < 1000, `dispose levou ${elapsed} ms`)
      tracker.dispose()
    } finally {
      await world.dispose()
    }
  })

  // ──────────────────────────────────────────────────────────────────────────
  // N7 — abort do stream do Gateway e `peer.dispose()` (aba fechada)
  // ──────────────────────────────────────────────────────────────────────────

  it('N7 — abort do stream do Gateway e peer.dispose terminam < 1000 ms (S)', async () => {
    if (infra === undefined) throw new Error('sem checkout')
    const gateA = gate()
    const gateB = gate()
    const world = await createWorld({
      kind: 'S',
      parentVia: 'kit',
      parentScript: IDLE_PARENT_SCRIPT,
      lateralScript: [
        { blocks: [{ type: 'text', text: 'ABORT-BY-SIGNAL', deltas: 2 }], gate: { afterChunks: 2, until: gateA.until } },
        { blocks: [{ type: 'text', text: 'ABORT-BY-PEER', deltas: 2 }], gate: { afterChunks: 2, until: gateB.until } },
      ],
    })
    try {
      await world.startParent()
      const sessionId = sessionOf(world)
      const parentTypesBefore = normalizedTypes(world.parent.session)

      // (a) abortar o `signal` do `typertGateway.stream` encerra o iterador < 1 s.
      const controller = new AbortController()
      const first = await world.startAsk(sessionId, 'aborta por signal', controller.signal)
      const firstIterator = first.watch[Symbol.asyncIterator]()
      await firstIterator.next()
      await firstIterator.next()
      const adapterA = world.lateral?.calls[0]?.signal
      assert.ok(adapterA !== undefined)
      const tSignal = performance.now()
      controller.abort()
      const drainedA = await drain(firstIterator)
      const elapsedSignal = performance.now() - tSignal
      console.log(`N7a abort do stream→fim: ${elapsedSignal.toFixed(1)} ms`)
      assert.ok(elapsedSignal < 1000, `abort do stream levou ${elapsedSignal} ms`)
      // O `signal` do watch NÃO é a troca (semântica documentada no remote.ts).
      assert.equal(adapterA.aborted, false, 'o signal do watch não aborta a troca; o cancel aborta')
      if (drainedA.error !== undefined) {
        assert.equal(remoteCode(drainedA.error), 'gateway/cancelled')
      }
      // A parada explícita (`cancel`) é o que aborta o adaptador lateral.
      let adapterAAt = 0
      const adapterAAborted = new Promise<void>((resolve) => {
        adapterA.addEventListener('abort', () => { adapterAAt = performance.now(); resolve() }, { once: true })
      })
      const cancelAt = performance.now()
      assert.equal(await world.cancelExchange(sessionId, first.ack.exchangeId), true)
      await adapterAAborted
      const elapsedCancelA = adapterAAt - cancelAt
      console.log(`N7a cancel→abort do adaptador: ${elapsedCancelA.toFixed(1)} ms`)
      assert.ok(elapsedCancelA < 1000)
      assert.equal(adapterA.aborted, true)

      // O pai segue intacto.
      assert.equal(world.parent.status, 'idle')
      assert.deepEqual(normalizedTypes(world.parent.session), parentTypesBefore)

      // (b) `peer.dispose()` com o stream aberto (equivale a fechar/recarregar a aba).
      const second = await world.startAsk(sessionId, 'aborta por peer')
      const secondIterator = second.watch[Symbol.asyncIterator]()
      await secondIterator.next()
      await secondIterator.next()
      const adapterB = world.lateral?.calls[1]?.signal
      assert.ok(adapterB !== undefined)
      // Um peer NOVO abre o watch e é descartado (a aba fecha).
      const peer = new infra.Peer(world.rootContext, { principal: { kind: 'owner' } })
      const peerWatch = await world.streamAs(peer, sessionId, second.ack.exchangeId)
      const peerIterator = peerWatch[Symbol.asyncIterator]()
      // O baseline do buffer entrega o que já existe; o stream fica aguardando.
      await peerIterator.next()
      const tPeer = performance.now()
      const tailPromise = drain(peerIterator)
      await peer.dispose()
      const drainedB = await tailPromise
      const elapsedPeer = performance.now() - tPeer
      console.log(`N7b peer.dispose→fim: ${elapsedPeer.toFixed(1)} ms`)
      assert.ok(elapsedPeer < 1000, `peer.dispose levou ${elapsedPeer} ms`)
      assert.equal(remoteCode(drainedB.error), 'gateway/cancelled', 'peer descartado ⇒ gateway/cancelled')

      let adapterBAt = 0
      const adapterBAborted = new Promise<void>((resolve) => {
        adapterB.addEventListener('abort', () => { adapterBAt = performance.now(); resolve() }, { once: true })
      })
      const cancelBAt = performance.now()
      assert.equal(await world.cancelExchange(sessionId, second.ack.exchangeId), true)
      await adapterBAborted
      const elapsedCancelB = adapterBAt - cancelBAt
      console.log(`N7b cancel→abort do adaptador: ${elapsedCancelB.toFixed(1)} ms`)
      assert.ok(elapsedCancelB < 1000)
      assert.equal(adapterB.aborted, true)
      assert.equal(world.parent.status, 'idle', 'o pai segue intacto nos dois modos')
    } finally {
      gateA.open()
      gateB.open()
      await world.dispose()
    }
  })

  // ──────────────────────────────────────────────────────────────────────────
  // N8 — store (cliente REAL) → Gateway → Remote → BtwCore → adaptador lateral
  // ──────────────────────────────────────────────────────────────────────────

  it('N8 — store até o adaptador: cancel aborta o adaptador em < 1000 ms (S)', async () => {
    if (src === undefined) throw new Error('sem checkout')
    const world = await createWorld({
      kind: 'S',
      parentVia: 'kit',
      parentScript: IDLE_PARENT_SCRIPT,
      lateralScript: [
        {
          blocks: [{ type: 'text', text: 'PARTIAL-ANSWER', deltas: 2 }],
          gate: { afterChunks: 2, until: new Promise<void>(() => {}) },
        },
      ],
    })
    try {
      await world.startParent()
      const sessionId = sessionOf(world)
      const storeModule = await src.load<{
        BtwStores: new (deps: unknown) => { of(id: string): any, disposeAll(): void }
      }>('src/client/store.ts')
      const locales = await src.load<{ en: Record<string, string> }>('src/client/locales.ts')
      const translate = (key: string, params: Record<string, unknown> = {}): string =>
        (locales.en[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) =>
          name in params ? String(params[name]) : match)
      let requestCounter = 0
      const remote = createLoopbackRemote(world)
      const stores = new storeModule.BtwStores({
        remote,
        newId: () => { requestCounter += 1; return `n8-${requestCounter}` },
        t: translate,
      })
      const store = stores.of(sessionId)
      try {
        const firstText = gate()
        const unsubscribe = store.view.subscribe(() => {
          if (store.view.getSnapshot().text !== '') firstText.open()
        })
        try {
          await store.ask('pergunta lateral')
          assert.equal(store.view.getSnapshot().state, 'streaming', 'ACK resolvido no start')
          await firstText.until
        } finally {
          unsubscribe()
        }
        const adapterSignal = world.lateral?.calls[0]?.signal
        assert.ok(adapterSignal !== undefined, 'o adaptador lateral recebeu o pedido')
        let abortedAt = 0
        const aborted = new Promise<void>((resolve) => {
          adapterSignal.addEventListener('abort', () => { abortedAt = performance.now(); resolve() }, { once: true })
        })
        const t0 = performance.now()
        store.cancel()
        await aborted
        const elapsed = abortedAt - t0
        console.log(`N8 cancel→abort do adaptador: ${elapsed.toFixed(1)} ms`)
        assert.ok(elapsed >= 0 && elapsed < 1000, `cancel do store levou ${elapsed} ms`)
        assert.equal(adapterSignal.aborted, true, 'o AbortSignal chegou ao adaptador LLM')
        const view = store.view.getSnapshot()
        assert.equal(view.state, 'idle', 'UI volta a idle')
        assert.equal(view.cancelled, true, 'UI marca cancelled')
        assert.notEqual(view.text, '', 'o texto parcial é preservado')
        const cancelledExchangeId = remote.exchangeIds[0]
        assert.ok(cancelledExchangeId !== undefined, 'o start do store produziu um exchangeId')
        assert.deepEqual(remote.cancelledCalls, [{ sessionId, exchangeId: cancelledExchangeId }], 'o store pediu o cancel unário da troca')
        assert.equal(world.parent.status, 'idle', 'o pai não é afetado')
        assert.equal(normalizedTypes(world.parent.session).at(-1), 'turn/end')
      } finally {
        stores.disposeAll()
      }
    } finally {
      await world.dispose()
    }
  })
})

// ────────────────────────────────────────────────────────────────────────────
// Loopback `BtwRemoteApi` do N8: embrulha o Gateway in-process no contrato
// estrutural que a store consome (resultados `{ok}` e handle com `dispose`).
// ────────────────────────────────────────────────────────────────────────────

/** `BtwRemoteResult` estrutural (o mesmo do `src/client/store.ts`). */
type LoopbackResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }

/** Remote loopback do N8 (Gateway por baixo, contrato do cliente por cima). */
interface LoopbackRemote {
  start(sessionId: string, request: { question: string; clientRequestId: string }): Promise<LoopbackResult<unknown>>
  watch(sessionId: string, exchangeId: string, signal?: AbortSignal): AsyncIterable<BtwChunk> & { dispose(): void }
  cancel(sessionId: string, exchangeId: string): Promise<LoopbackResult<boolean>>
  list(sessionId: string): Promise<LoopbackResult<unknown[]>>
  clear(sessionId: string): Promise<LoopbackResult<void>>
  status(sessionId: string): Promise<LoopbackResult<unknown>>
  promote(sessionId: string, exchangeId: string): Promise<LoopbackResult<unknown>>
  /** Trocas canceladas (oráculo do N8). */
  readonly cancelledCalls: { sessionId: string; exchangeId: string }[]
  /** `exchangeId` de cada `start` aceito (oráculo do N8). */
  readonly exchangeIds: string[]
}

/** Converte um erro do Gateway no resultado estrutural do cliente. */
function loopbackFailure(error: unknown): { readonly ok: false; readonly error: { readonly code: string; readonly message: string } } {
  const code = remoteCode(error) ?? 'btw/internal'
  const message = error instanceof Error && error.message !== '' ? error.message : 'falha do Gateway'
  return { ok: false, error: { code, message } }
}

/**
 * Cria o Remote loopback do N8.
 * @param world - mundo com o Gateway e o serviço REAIS.
 * @returns a face estrutural consumida pela store.
 */
function createLoopbackRemote(world: World): LoopbackRemote {
  const cancelledCalls: { sessionId: string; exchangeId: string }[] = []
  const exchangeIds: string[] = []
  return {
    cancelledCalls,
    exchangeIds,
    async start(sessionId, request) {
      try {
        const value = await world.invoke('start', { sessionId, request })
        if (typeof value?.exchangeId === 'string') exchangeIds.push(value.exchangeId)
        return { ok: true, value }
      } catch (error) {
        return loopbackFailure(error)
      }
    },
    watch(sessionId, exchangeId, signal) {
      const internal = new AbortController()
      const onCallerAbort = (): void => { internal.abort() }
      if (signal !== undefined) {
        if (signal.aborted) internal.abort()
        else signal.addEventListener('abort', onCallerAbort, { once: true })
      }
      let disposed = false
      let streamPromise: Promise<AsyncIterable<BtwChunk>> | undefined
      const cleanup = (): void => {
        if (disposed) return
        disposed = true
        signal?.removeEventListener('abort', onCallerAbort)
        internal.abort()
      }
      const handle = {
        dispose(): void { cleanup() },
        async *[Symbol.asyncIterator](): AsyncGenerator<BtwChunk> {
          try {
            streamPromise ??= world.gatewayStream(sessionId, exchangeId, internal.signal)
            const stream = await streamPromise
            for await (const chunk of stream) yield chunk
          } finally {
            cleanup()
          }
        },
      }
      return handle
    },
    async cancel(sessionId, exchangeId) {
      cancelledCalls.push({ sessionId, exchangeId })
      try {
        return { ok: true, value: await world.cancelExchange(sessionId, exchangeId) }
      } catch (error) {
        return loopbackFailure(error)
      }
    },
    async list(sessionId) {
      try {
        return { ok: true, value: await world.invoke('list', { sessionId }) as unknown[] }
      } catch (error) {
        return loopbackFailure(error)
      }
    },
    async clear(sessionId) {
      try {
        await world.invoke('clear', { sessionId })
        return { ok: true, value: undefined }
      } catch (error) {
        return loopbackFailure(error)
      }
    },
    async status(sessionId) {
      try {
        return { ok: true, value: await world.invoke('status', { sessionId }) }
      } catch (error) {
        return loopbackFailure(error)
      }
    },
    async promote(sessionId, exchangeId) {
      try {
        return { ok: true, value: await world.invoke('promote', { sessionId, exchangeId }) }
      } catch (error) {
        return loopbackFailure(error)
      }
    },
  }
}

/**
 * Conta listeners `ctx.on` vivos (oráculo de vazamento do N6).
 *
 * Só conta o que é registrado DEPOIS da instalação; disposers devolvidos pelo
 * `on` original devolvem a contagem. `dispose()` restaura o `on` do contexto.
 * @param ctx - contexto da composição.
 * @returns o contador e o restaurador.
 */
function trackListeners(ctx: unknown): { live(): number; dispose(): void } {
  type OnFn = (name: string, listener: (...args: never[]) => unknown, options?: unknown) => () => unknown
  const target = ctx as { on?: OnFn }
  const original = target.on
  if (typeof original !== 'function') return { live: () => 0, dispose: () => {} }
  let live = 0
  const wrapped: OnFn = function (this: unknown, name, listener, options) {
    const off = original.call(this, name, listener, options)
    live += 1
    let active = true
    return () => {
      if (active) {
        active = false
        live -= 1
      }
      return typeof off === 'function' ? off() : undefined
    }
  }
  try {
    Object.defineProperty(target, 'on', { value: wrapped, configurable: true, writable: true })
  } catch {
    return { live: () => 0, dispose: () => {} }
  }
  return {
    live: () => live,
    dispose: () => { Object.defineProperty(target, 'on', { value: original, configurable: true, writable: true }) },
  }
}
