/**
 * Suporte das invariantes T4 da F1-09 (ROADMAP F1-09, PASSO 1): montagem do
 * `BtwCore` numa composição REAL (a mesma instância de `ctx` do `composeReal`),
 * fixtures compartilhados, observadores passivos e os oráculos de mundo/fio.
 *
 * Regras (herdadas do kit F1-06):
 * - nada aqui toca a rede além do `llm-mock-server` em loopback da composição;
 * - nenhum `sleep` fixo: barreiras (`deferredGate`, `deferredSignal`) e
 *   `waitFor` com `setImmediate` (sem `setTimeout`);
 * - `assertZeroWrite` emite a linha `K4 case=… parent_mutations=0` DEPOIS de o
 *   diff do mundo passar — controles negativos NÃO chamam este helper.
 */

import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, Message, StreamChunk, ToolSchema } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent, SessionStore } from '@deepseek-ai/dsh-session'
import { BtwCore } from '../../../src/host/service.ts'
import type { BtwCoreDeps } from '../../../src/host/service.ts'
import type { BtwConfig, DeepPartial } from '../../../src/shared/config.ts'
import type { BtwChunk } from '../../../src/shared/wire.ts'
import type { SeedOptions, SessionBuilder } from '../../helpers/session-builder.ts'
import { DEFAULT_TOOLS, sessionFromMessages } from '../../helpers/session-builder.ts'
import type { Dsh } from '../../helpers/dsh-loader.ts'
import { assertWorldUnchanged, diffWorld, type WorldSnapshot, type WorldSource } from '../../helpers/diff-session.ts'
import type { BaseComposition, RealComposition } from '../../helpers/composition.ts'
import type { WireBody, WireMessage } from '../../helpers/wire-diff.ts'

/** Rota real usada pelas fixtures fabricadas (adaptador DeepSeek do `composeReal`). */
export function realRoute(model: string): { provider: string; model: string } {
  return { provider: 'deepseek-official', model }
}

/** Provider registrado pelo `llm-deepseek-api-key` da composição real. */
export const REAL_PROVIDER = 'deepseek-official'

/** Serviço `sessions` (store real) de uma composição. */
export function sessionsOf(comp: { readonly ctx: Context }): SessionStore {
  return (comp.ctx as unknown as { readonly sessions: SessionStore }).sessions
}

/**
 * Monta um `BtwCore` como serviço Cordis da composição (mesma fibra, mesmo
 * `ctx`, limpeza automática) e o devolve.
 * @param comp - composição real (`composeReal`).
 * @param config - parcial de `BtwConfig`.
 * @param deps - dependências injetáveis (relógio, seams, hooks).
 * @returns o núcleo montado.
 */
export async function mountCore(
  comp: Pick<BaseComposition, 'mountService'>,
  config: DeepPartial<BtwConfig> = {},
  deps: BtwCoreDeps = {},
): Promise<BtwCore> {
  return comp.mountService(scope => new BtwCore(scope, config, deps))
}

/** Portão manual resolvido quando o teste liberar (substitui `sleep`). */
export interface Gate {
  /** Promessa que trava até `release()`. */
  readonly until: Promise<void>
  /** Idempotente. */
  release(): void
}

/**
 * Cria um portão fechado.
 * @returns o portão.
 */
export function deferredGate(): Gate {
  let release: () => void = () => {}
  const until = new Promise<void>((resolve) => { release = resolve })
  let released = false
  return {
    until,
    release(): void {
      if (released) return
      released = true
      release()
    },
  }
}

/** Sinal de uma barreira de arranque (similar ao portão, sem liberar nada além do fato). */
export interface Signal {
  /** Promessa resolvida no primeiro `signal()`. */
  readonly until: Promise<void>
  /** `true` depois do primeiro `signal()`. */
  readonly fired: boolean
  /** Idempotente. */
  signal(): void
}

/**
 * Cria um sinal de barreira (ex.: ferramenta começou a executar).
 * @returns o sinal.
 */
export function deferredSignal(): Signal {
  let fire: () => void = () => {}
  const until = new Promise<void>((resolve) => { fire = resolve })
  let fired = false
  return {
    until,
    get fired() { return fired },
    signal(): void {
      if (fired) return
      fired = true
      fire()
    },
  }
}

/**
 * Espera (sem `sleep`) até o predicado ficar verdadeiro; falha nomeando-o no
 * teto de tempo. Usa `setImmediate`, nunca `setTimeout`.
 * @param predicate - condição observável.
 * @param label - descrição do que se espera (vai na mensagem de falha).
 * @param deadlineMs - teto em ms (o `--test-timeout` da suíte é maior).
 */
export async function waitFor(predicate: () => boolean, label: string, deadlineMs = 10_000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > deadlineMs) assert.fail(`timed out waiting for ${label}`)
    await new Promise<void>(resolve => setImmediate(resolve))
  }
}

/** Falha de PREPARAÇÃO do cenário (não do oráculo): sob carga o turno do pai pode não produzir os pedidos esperados. */
export class FixtureFlakeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FixtureFlakeError'
  }
}

/**
 * Reexecuta o CENÁRIO (fixture) quando ele falha por {@link FixtureFlakeError};
 * falhas de ASSERTIVA (oráculo) nunca são reexecutadas.
 * @param run - fábrica do cenário completo.
 * @param options - tentativas (padrão 2) e observador de retry.
 * @returns o resultado do cenário bem-sucedido.
 */
export async function retryFixtureFlake<T>(
  run: () => Promise<T>,
  options: { readonly attempts?: number; readonly onRetry?: (error: FixtureFlakeError, attempt: number) => void } = {},
): Promise<T> {
  const attempts = options.attempts ?? 2
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run()
    } catch (error) {
      if (!(error instanceof FixtureFlakeError) || attempt >= attempts) throw error
      options.onRetry?.(error, attempt)
    }
  }
}

/**
 * Espera (sem `sleep`) até o predicado do CENÁRIO; falha como
 * {@link FixtureFlakeError} para o retry de preparação.
 * @param predicate - condição observável.
 * @param label - descrição.
 * @param options - teto e diagnóstico.
 */
export async function waitForFixture(
  predicate: () => boolean,
  label: string,
  options: { readonly deadlineMs?: number; readonly diagnose?: () => string } = {},
): Promise<void> {
  try {
    await waitFor(predicate, label, options.deadlineMs ?? 20_000)
  } catch (error) {
    const detail = options.diagnose?.() ?? ''
    throw new FixtureFlakeError(
      `${label}${detail === '' ? '' : ` | ${detail}`} (${error instanceof Error ? error.message : String(error)})`,
    )
  }
}

/**
 * Espera a ferramenta do pai começar a executar (a requisição do passo já foi
 * capturada); falha como {@link FixtureFlakeError} para o retry de preparação.
 * @param started - sinal do fixture da ferramenta.
 * @param label - descrição.
 * @param options - diagnóstico opcional.
 */
export async function waitForToolStart(
  started: Signal,
  label: string,
  options: { readonly deadlineMs?: number; readonly diagnose?: () => string } = {},
): Promise<void> {
  await waitForFixture(() => started.fired, label, options)
}

/**
 * Barreira determinística: espera o mock server capturar ao menos `count`
 * pedidos (o pai terminou o turno, mas a requisição pode ainda estar no
 * caminho sob carga). Nunca usa `sleep`.
 * @param composition - composição com o `server` do mock.
 * @param count - número mínimo de pedidos capturados.
 * @param label - descrição do que se espera (vai na mensagem de falha).
 * @param deadlineMs - teto em ms.
 */
export async function waitForRequestCount(
  composition: { readonly server: { readonly requests: readonly unknown[] } },
  count: number,
  label: string,
  options: { readonly deadlineMs?: number; readonly diagnose?: () => string } = {},
): Promise<void> {
  const deadlineMs = options.deadlineMs ?? 20_000
  try {
    await waitFor(
      () => composition.server.requests.length >= count,
      `${label}: ${count} pedidos no mock (capturados ${composition.server.requests.length}) antes do ask`,
      deadlineMs,
    )
  } catch (error) {
    const detail = options.diagnose?.() ?? ''
    const suffix = detail === '' ? '' : ` | ${detail}`
    throw new FixtureFlakeError(
      `${error instanceof Error ? error.message : String(error)}${suffix}`,
    )
  }
}

/** Observador passivo do waterfall `llm/stream` (nível pré-serializador). */
export interface StreamRecorder {
  /** Toda `GenerateOptions` despachada, na ordem de chegada. */
  readonly options: GenerateOptions[]
  /** Remove o listener (idempotente). */
  dispose(): void
}

/**
 * Instala um listener PASSIVO de `llm/stream` que registra as opções e segue o
 * waterfall (`next()`), sem servir nenhum lado.
 * @param ctx - contexto da composição.
 * @returns o recorder (descarte no fim do teste).
 */
export function installStreamRecorder(ctx: Context): StreamRecorder {
  const options: GenerateOptions[] = []
  type EventSource = {
    on(
      name: string,
      listener: (request: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>,
    ): () => unknown
  }
  const off = (ctx as unknown as EventSource).on('llm/stream', (request, next) => {
    options.push(request)
    return next()
  })
  let disposed = false
  return {
    options,
    dispose(): void {
      if (disposed) return
      disposed = true
      off()
    },
  }
}

/** Evento de sessão capturado pelo observador. */
export interface RecordedSessionEvent {
  /** Id da sessão que gerou o evento. */
  readonly sessionId: string
  /** Tipo durável (`tool/call`, `tool/result`, …). */
  readonly type: string
  /** Payload durável. */
  readonly data: Record<string, unknown>
}

/** Observador passivo de `session/event` (pós-commit). */
export interface SessionEventRecorder {
  /** Eventos na ordem de commit. */
  readonly events: RecordedSessionEvent[]
  /** Remove o listener (idempotente). */
  dispose(): void
}

/**
 * Instala um observador passivo de `session/event`.
 * @param ctx - contexto da composição.
 * @returns o recorder (descarte no fim do teste).
 */
export function installSessionEventRecorder(ctx: Context): SessionEventRecorder {
  const events: RecordedSessionEvent[] = []
  type EventSource = { on(name: string, listener: (session: Session, event: SessionEvent) => void): () => unknown }
  const off = (ctx as unknown as EventSource).on('session/event', (session, event) => {
    events.push({
      sessionId: String(session.id),
      type: String(event.type),
      data: event.data as unknown as Record<string, unknown>,
    })
  })
  let disposed = false
  return {
    events,
    dispose(): void {
      if (disposed) return
      disposed = true
      off()
    },
  }
}

/**
 * Escreve o `request/header` que o loop REAL já teria gravado antes do 1.º
 * dispatch (as fixtures de `session-builder` só o gravam quando há assistant).
 * @param session - sessão fabricada.
 * @param route - rota resolvida do pedido (provider/model).
 * @param tools - declarações do header (padrão: `DEFAULT_TOOLS`; `[]` omite).
 */
export function seedRequestHeader(
  session: Session,
  route: { provider: string; model: string },
  tools: readonly ToolSchema[] = DEFAULT_TOOLS,
): void {
  if (session.requestHeader() !== undefined) return
  const sink = session as unknown as { append(type: string, data: unknown, options?: unknown): unknown }
  sink.append('request/header', {
    header: {
      config: { ...route },
      ...tools.length === 0 ? {} : { tools: [...tools] },
    },
    reason: 'initial',
  })
}

/**
 * Sessão-pai ociosa (um turno fechado) numa composição de agentes falsos.
 * @param comp - composição real em modo `agents: 'fake'`.
 * @returns o builder para o teste continuar a montar o cenário.
 */
export function idleParentBuilder(comp: RealComposition): SessionBuilder {
  const builder = comp.newSession()
  builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
  return builder
}

/**
 * Cria uma sessão fabricada a partir de mensagens (`sessionFromMessages`) já
 * com o `request/header` que o loop real gravaria.
 * @param comp - composição real em modo `agents: 'fake'`.
 * @param dsh - módulos do checkout (o `comp.dsh`).
 * @param messages - mensagens do histórico derivado.
 * @param options - id, rota, `openTail` e declarações do header.
 * @returns a sessão fabricada (registrar no serviço de agentes falsos).
 */
export function sessionFromHistory(
  dsh: Dsh,
  messages: readonly Message[],
  options: {
    readonly id: string
    readonly route: { provider: string; model: string }
    readonly openTail: boolean
    readonly tools?: readonly ToolSchema[]
  },
): Session {
  const session = sessionFromMessages(dsh, messages, { id: options.id, openTail: options.openTail } as SeedOptions)
  seedRequestHeader(session, options.route, options.tools ?? DEFAULT_TOOLS)
  return session
}

/**
 * Asserção de zero-escrita: `assertWorldUnchanged` + linha `K4` de diagnóstico.
 * NUNCA use em controle negativo (o critério proíbe linhas K4 neles).
 * @param t - contexto do `it` (para o diagnóstico).
 * @param before - snapshot ANTES.
 * @param after - snapshot DEPOIS.
 * @param label - rótulo estável do caso (vai na linha K4).
 */
export function assertZeroWrite(
  t: TestContext,
  before: WorldSnapshot,
  after: WorldSnapshot,
  label: string,
): void {
  try {
    assertWorldUnchanged(before, after)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    assert.fail(`zero-write [${label}]: ${detail}`)
  }
  t.diagnostic(`K4 case=${label} parent_mutations=0`)
}

/**
 * Tipos de evento de um snapshot; com prefixo, só os que casam.
 * @param snapshot - snapshot do mundo.
 * @param prefix - prefixo do tipo (ex.: `command/`).
 * @returns os tipos presentes (ordenados).
 */
export function typesWithPrefix(snapshot: WorldSnapshot, prefix: string): string[] {
  return Object.keys(snapshot.typeCounts).filter(type => type.startsWith(prefix)).sort()
}

/**
 * Lista os ids de sessão do store (`ctx.sessions.list()`), ordenados.
 * @param ctx - contexto da composição.
 * @returns os ids como strings.
 */
export function sessionIds(ctx: Context): string[] {
  type SessionLister = { list(): readonly { readonly id: unknown }[] }
  return (ctx as unknown as { sessions: SessionLister }).sessions.list().map(entry => String(entry.id)).sort()
}

/** Resultado do oráculo independente de pareamento de tool-calls no fio. */
export type WirePairingResult = { readonly ok: true } | { readonly ok: false; readonly reason: string }

/** Bloco de fio (estrutural: o kit não possui o DTO do adaptador). */
interface WireBlockShape {
  readonly type?: unknown
  readonly id?: unknown
  readonly tool_use_id?: unknown
}

/**
 * Oráculo INDEPENDENTE do pareamento de tool-calls no corpo do fio: todo
 * `tool_use` tem todos os `tool_result` no `user` imediatamente seguinte e
 * nenhum resultado é órfão (o histórico não termina com chamadas pendentes).
 * @param messages - `body.messages` do corpo capturado.
 * @returns `ok` ou a razão da primeira violação.
 */
export function wirePairingOk(messages: readonly WireMessage[] | undefined): WirePairingResult {
  const list = messages ?? []
  let pending = new Set<string>()
  for (let index = 0; index < list.length; index += 1) {
    const message = list[index] as WireMessage | undefined
    const blocks = (message?.content ?? []) as readonly WireBlockShape[]
    if (message?.role === 'assistant') {
      if (pending.size > 0) {
        return { ok: false, reason: `assistant na posição ${index} com chamadas pendentes: ${[...pending].join(',')}` }
      }
      const next = new Set<string>()
      for (const block of blocks) {
        if (block.type !== 'tool_use') continue
        const id = String(block.id)
        if (next.has(id)) return { ok: false, reason: `tool_use duplicado "${id}" na posição ${index}` }
        next.add(id)
      }
      pending = next
      continue
    }
    if (message?.role !== 'user') continue
    for (const block of blocks) {
      if (block.type !== 'tool_result') continue
      const id = String(block.tool_use_id)
      if (!pending.delete(id)) return { ok: false, reason: `tool_result órfão "${id}" na posição ${index}` }
    }
    if (pending.size > 0) {
      return { ok: false, reason: `resultados ausentes para ${[...pending].join(',')} na posição ${index}` }
    }
  }
  if (pending.size > 0) {
    return { ok: false, reason: `histórico termina com chamadas pendentes: ${[...pending].join(',')}` }
  }
  return { ok: true }
}

/** Texto plano de um bloco de fio de texto. */
function textOfBlock(block: unknown): string {
  const shape = block as { type?: unknown; text?: unknown }
  return shape.type === 'text' && typeof shape.text === 'string' ? shape.text : ''
}

/**
 * Texto concatenado dos blocos `text` da ÚLTIMA mensagem do corpo do fio.
 * @param body - corpo capturado.
 * @returns o texto (vazio quando não há).
 */
export function lastWireText(body: WireBody): string {
  const messages = body.messages ?? []
  const last = messages[messages.length - 1] as WireMessage | undefined
  return (last?.content ?? []).map(textOfBlock).join('')
}

/**
 * `true` quando o corpo do fio contém algum bloco do tipo dado
 * (`tool_use`, `tool_result`, …).
 * @param body - corpo capturado.
 * @param types - tipos de bloco procurados.
 * @returns `true` se algum aparecer.
 */
export function wireHasBlockType(body: WireBody, ...types: readonly string[]): boolean {
  const wanted = new Set(types)
  for (const message of body.messages ?? []) {
    for (const block of (message as WireMessage).content ?? []) {
      const type = (block as { type?: unknown }).type
      if (typeof type === 'string' && wanted.has(type)) return true
    }
  }
  return false
}

/**
 * Conta blocos de um tipo (`tool_use`, `tool_result`, `text`, …) no corpo do fio.
 * @param body - corpo capturado.
 * @param type - tipo do bloco.
 * @returns a contagem.
 */
export function countWireBlocks(body: WireBody, type: string): number {
  let count = 0
  for (const message of body.messages ?? []) {
    for (const block of (message as WireMessage).content ?? []) {
      if ((block as { type?: unknown }).type === type) count += 1
    }
  }
  return count
}

/**
 * Conta eventos de um tipo no log de uma sessão.
 * @param session - sessão viva.
 * @param type - tipo durável.
 * @returns a contagem.
 */
export function countEvents(session: Session, type: string): number {
  type EventLister = { snapshotEvents(): readonly { readonly type: string }[] }
  return (session as unknown as EventLister).snapshotEvents().filter(event => event.type === type).length
}

/**
 * `seq` atual de uma sessão como número.
 * @param session - sessão viva.
 * @returns o `seq` (contagem de eventos).
 */
export function seqOf(session: Session): number {
  return Number((session as unknown as { seq: unknown }).seq)
}

/** Exposição do diff para controles negativos (sem `assertZeroWrite`). */
export { diffWorld }

/** Tipos reexportados para conveniência das suítes. */
export type { BtwChunk, GenerateOptions, Message, Session, WorldSnapshot, WorldSource }
