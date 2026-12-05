/**
 * Mundo de medição do `/btw` (ROADMAP F5-05, PASSO 1).
 *
 * Monta a composição REAL do kit (`composeLight` da F1-06: `LlmRuntime`,
 * `SessionStore` e `SessionProjectionRegistry` reais, `agents` falso) com um
 * adaptador controlado e o serviço `BtwCore` + fio lateral (`BtwThreadStore`,
 * F3-01) ligados como em produção: o anel de trocas é o mesmo, o commit da
 * troca é o mesmo e o `status()` do Remote é o mesmo.
 *
 * Dois adaptadores:
 * - {@link createTimedAdapter}: o `TimedAdapter` do ROADMAP — delega
 *   `resolveModel`/`providerRetryPolicy`/`stream` ao `.adapter` do
 *   `ScriptedAdapter` do kit e registra `tEnter` (entrada no `stream()`) e
 *   `tEmit` (imediatamente antes de repassar o 1.º chunk de conteúdo). O atraso
 *   `firstChunkDelayMs` via `setTimeout` é o **modelo de latência** do LLM —
 *   NUNCA uma espera de sincronização do teste: os timestamps `tEnter`/`tEmit`
 *   ficam de fora do `host = pré + pós` por construção.
 * - {@link createTextAdapter}: adaptador sem retenção de pedidos (o `calls` do
 *   `ScriptedAdapter` cresceria com N perguntas e contaminaria as medições de
 *   memória); opcionalmente deriva a resposta do texto da pergunta (marcador de
 *   sessão no teste de concorrência) e injeta a mesma latência-modelo.
 *
 * O histórico sintético é determinístico (PRNG `mulberry32`, semente
 * `0xBEEF` impressa no relatório): ~200 chars por mensagem, com
 * `reasoning`/`tool-call`/`system`/`developer` intercalados e 25% dos turnos com
 * ferramenta. Tamanhos do ROADMAP: small 10 mensagens; mid 1.000 (≈50K tokens);
 * large 4.000 (≈200K tokens); tokens ≈ chars/4 (valor real registrado).
 */

import { setImmediate as tick } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import type {
  GenerateOptions,
  LlmAdapter,
  LlmResolvedModelInfo,
  Message,
  StreamChunk,
  TokenUsage,
} from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import type { BtwConfig, DeepPartial } from '../../../src/shared/config.ts'
import { resolveConfig } from '../../../src/shared/config.ts'
import { BtwError } from '../../../src/shared/errors.ts'
import type { BtwChunk } from '../../../src/shared/wire.ts'
import { BtwCore } from '../../../src/host/service.ts'
import { createThreadStore } from '../../../src/host/store.ts'
import type { BtwThreadStore } from '../../../src/host/store.ts'
import { createBtwRemoteApi } from '../../../src/host/remote.ts'
import type { BtwRemoteApi } from '../../../src/host/remote.ts'
import { composeLight } from '../../helpers/composition.ts'
import type { LightComposition } from '../../helpers/composition.ts'
import { createScriptedAdapter } from '../../helpers/scripted-adapter.ts'
import type { ScriptedAdapterHandle } from '../../helpers/scripted-adapter.ts'
import { DEFAULT_TOOLS, seedMessages } from '../../helpers/session-builder.ts'
import { createPrng } from '../../helpers/prng.ts'
import type { Dsh } from '../../helpers/dsh-loader.ts'

/** Semente canônica do PRNG do relatório (ROADMAP F5-05). */
export const PERF_SEED = 0xBEEF

/** Rota dos adaptadores de medição (família `unknown` ⇒ pedido-espelho puro). */
export const PERF_PROVIDER = 'perf-timed'
/** Modelo da rota de medição. */
export const PERF_MODEL = 'perf-model'

/** Tamanhos de histórico do ROADMAP (mensagens). */
export const HISTORY_SIZES = Object.freeze({ small: 10, mid: 1_000, large: 4_000 })

/** Chars por mensagem do histórico sintético (~200 ⇒ ≈50 tokens). */
const MESSAGE_CHARS = 200

/** Histórico sintético + o custo que o relatório registra. */
export interface GeneratedHistory {
  /** Mensagens na ordem da sessão (formato V4). */
  readonly messages: Message[]
  /** Soma de chars de texto/argumentos (custo aproximado de tokens = chars/4). */
  readonly chars: number
  /** Estimativa de tokens (`chars/4`). */
  readonly estimatedTokens: number
  /** Mensagens geradas (igual ao alvo). */
  readonly messageCount: number
  /** Semente do PRNG (reprodutibilidade). */
  readonly seed: number
}

/** Texto de preenchimento determinístico de comprimento fixo. */
function filler(prng: ReturnType<typeof createPrng>, length: number, tag: string): string {
  const head = `${tag}${prng.int(1_000_000)}:`
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789 '
  let text = head
  while (text.length < length) text += alphabet[prng.int(alphabet.length)]
  return text.slice(0, Math.max(head.length, length))
}

/** Assistente de histórico: um passo com texto (e talvez reasoning). */
function assistantTextMessage(prng: ReturnType<typeof createPrng>, seq: number): Message {
  const content: { type: 'reasoning' | 'text'; text: string }[] = []
  if (prng.bool(0.5)) content.push({ type: 'reasoning', text: filler(prng, 60, 'think') })
  content.push({ type: 'text', text: filler(prng, MESSAGE_CHARS, 'a') })
  return {
    id: `p${seq}`,
    role: 'assistant',
    content,
    source: { kind: 'model', provider: PERF_PROVIDER, model: PERF_MODEL },
  } as unknown as Message
}

/** Turno com ferramenta: assistant com 1–3 `tool-call` + uma `tool` por call. */
function toolTurnMessages(prng: ReturnType<typeof createPrng>, seq: number, calls: number): Message[] {
  const content: unknown[] = []
  if (prng.bool(0.5)) content.push({ type: 'reasoning', text: filler(prng, 60, 'think') })
  content.push({ type: 'text', text: filler(prng, 80, 't') })
  const messages: Message[] = []
  const ids: string[] = []
  for (let index = 0; index < calls; index += 1) {
    const id = `call-${seq}-${index}`
    ids.push(id)
    content.push({ type: 'tool-call', id, name: 'lookup', arguments: JSON.stringify({ key: filler(prng, 40, 'k') }) })
  }
  messages.push({
    id: `p${seq}`,
    role: 'assistant',
    content,
    source: { kind: 'model', provider: PERF_PROVIDER, model: PERF_MODEL },
  } as unknown as Message)
  for (const callId of ids) {
    messages.push({
      id: `r${callId}`,
      role: 'tool',
      toolCallId: callId,
      content: [{ type: 'text', text: filler(prng, MESSAGE_CHARS, 'r') }],
      source: { kind: 'tool', callId },
    } as unknown as Message)
  }
  return messages
}

/** Bloco `user` (pergunta do pai). */
function userMessage(prng: ReturnType<typeof createPrng>, seq: number): Message {
  return {
    id: `u${seq}`,
    role: 'user',
    content: [{ type: 'text', text: filler(prng, MESSAGE_CHARS, 'q') }],
    source: { kind: 'user' },
  } as unknown as Message
}

/** Bloco `system` de atualização (nó 0 já cobre o system prompt). */
function systemUpdateMessage(prng: ReturnType<typeof createPrng>, seq: number): Message {
  return {
    id: `s${seq}`,
    role: 'system',
    content: [{ type: 'text', text: filler(prng, 120, 'sys') }],
    source: { kind: 'system-prompt' },
  } as unknown as Message
}

/** Bloco `developer` de atualização de ferramentas. */
function developerMessage(prng: ReturnType<typeof createPrng>, seq: number): Message {
  return {
    id: `d${seq}`,
    role: 'developer',
    content: [{ type: 'tool-addition', toolName: 'lookup', description: filler(prng, 80, 'tool') }],
    source: { kind: 'tool-registry' },
  } as unknown as Message
}

/** Soma de chars de texto/argumentos de uma mensagem. */
function messageChars(message: Message): number {
  let total = 0
  for (const block of message.content as unknown as readonly { type?: string; text?: string; arguments?: string; description?: string }[]) {
    if (typeof block.text === 'string') total += block.text.length
    if (typeof block.arguments === 'string') total += block.arguments.length
    if (typeof block.description === 'string') total += block.description.length
  }
  return total
}

/**
 * Gera um histórico V4 fechado (cauda ociosa) com exatamente `messageCount`
 * mensagens: `system` no nó 0, turnos `user` + `assistant` (25% com ferramenta,
 * `reasoning`/`system`/`developer` intercalados) e ~200 chars por mensagem.
 *
 * @param messageCount - total de mensagens (mínimo 4).
 * @param seed - semente do PRNG (padrão {@link PERF_SEED}).
 * @returns as mensagens, o custo em chars e a estimativa de tokens.
 */
export function generateHistory(messageCount: number, seed: number = PERF_SEED): GeneratedHistory {
  if (!Number.isSafeInteger(messageCount) || messageCount < 4) {
    throw new Error(`world: generateHistory() needs messageCount >= 4 (got ${String(messageCount)})`)
  }
  const prng = createPrng(seed)
  const messages: Message[] = []
  const push = (message: Message | readonly Message[]): void => {
    if (Array.isArray(message)) messages.push(...message)
    else messages.push(message as Message)
  }
  let seq = 0
  push({
    id: `p${seq++}`,
    role: 'system',
    content: [{ type: 'text', text: filler(prng, 160, 'system prompt ') }],
    source: { kind: 'system-prompt' },
  } as unknown as Message)
  // Mantém 2 mensagens finais reservadas para fechar o último turno (user+assistant).
  const limit = messageCount - 2
  while (messages.length < limit) {
    const remaining = limit - messages.length
    const roll = prng.int(100)
    if (roll < 10 && remaining >= 1) {
      push(systemUpdateMessage(prng, seq++))
      continue
    }
    if (roll < 18 && remaining >= 1) {
      push(developerMessage(prng, seq++))
      continue
    }
    if (roll < 43 && remaining >= 3) {
      // Turno com ferramenta: user + assistant(calls) + N resultados.
      const calls = Math.min(3, prng.int(3) + 1)
      const group = toolTurnMessages(prng, seq++, calls)
      if (messages.length + 1 + group.length <= limit) {
        push(userMessage(prng, seq++))
        push(group)
        continue
      }
    }
    if (remaining >= 2) {
      push(userMessage(prng, seq++))
      push(assistantTextMessage(prng, seq++))
      continue
    }
    push(assistantTextMessage(prng, seq++))
  }
  // Fecha a cauda com um turno ocioso: user + assistant (sempre válido).
  push(userMessage(prng, seq++))
  push(assistantTextMessage(prng, seq++))
  let chars = 0
  for (const message of messages) chars += messageChars(message)
  return {
    messages,
    chars,
    estimatedTokens: Math.round(chars / 4),
    messageCount: messages.length,
    seed,
  }
}

/** Um pedido observado pelo adaptador (sem retenção no adaptador de texto). */
export interface ObservedCall {
  /** Pedido projetado pelo `LlmRuntime` (congelado). */
  readonly options: GenerateOptions
}

/** Handle do `TimedAdapter` (F5-05, camada A). */
export interface TimedAdapterHandle {
  /** O adaptador registrável no `ctx.llm`. */
  readonly adapter: LlmAdapter
  /** Handle interno do `ScriptedAdapter` (pedidos/resolve contam). */
  readonly scripted: ScriptedAdapterHandle
  /** Timestamps de cada `stream()` na ordem de chegada. */
  readonly timings: readonly StreamTiming[]
  /** Streams abertos agora (0 depois de drenar; vazamento ⇒ > 0). */
  readonly openStreams: number
  /** Esvazia os timestamps (começo de um lote/série). */
  resetTimings(): void
}

/** Timestamps de um `stream()` do adaptador. */
export interface StreamTiming {
  /** `performance.now()` na entrada do `stream()` (o LLM ainda não respondeu). */
  readonly tEnter: number
  /** `performance.now()` imediatamente antes de repassar o 1.º chunk de conteúdo. */
  tEmit: number | null
}

/** Opções do `TimedAdapter`. */
export interface TimedAdapterOptions {
  /** Texto da resposta (padrão `ok`). */
  readonly text?: string
  /** Número de deltas do texto (padrão 1). */
  readonly deltas?: number
  /** `TokenUsage` reportado antes do `finish` (opcional). */
  readonly usage?: TokenUsage
  /** Atraso do 1.º chunk em ms: MODELO de latência do LLM (padrão 50). */
  readonly firstChunkDelayMs?: number
}

/**
 * Modelo de latência: agenda a chegada do 1.º chunk do LLM falso. É o RELÓGIO
 * do modelo (dado da medição), nunca uma espera de sincronização do teste.
 * @param ms - atraso em ms.
 * @returns promessa que resolve após o atraso.
 */
export function modelDelay(ms: number): Promise<void> {
  // modelo de latência: o atraso do LLM falso NUNCA sincroniza o teste.
  return new Promise<void>((resolve) => { setTimeout(resolve, ms) })
}

/**
 * Cria o `TimedAdapter` do ROADMAP: subclasse REAL do `LlmAdapter` do checkout,
 * delegando ao `ScriptedAdapter` do kit e registrando `tEnter`/`tEmit`.
 * @param dsh - módulos do checkout (`loadDsh`).
 * @param options - texto, deltas, usage e o atraso-modelo do 1.º chunk.
 * @returns o handle (adaptador + timings + streams abertos).
 */
export function createTimedAdapter(dsh: Dsh, options: TimedAdapterOptions = {}): TimedAdapterHandle {
  const AdapterBase = dsh.llm.LlmAdapter as unknown as new () => LlmAdapter
  const delayMs = options.firstChunkDelayMs ?? 50
  const scripted = createScriptedAdapter(dsh, {
    script: [{
      blocks: [{ type: 'text', text: options.text ?? 'ok', deltas: options.deltas ?? 1 }],
      ...options.usage === undefined ? {} : { usage: options.usage },
    }],
    repeatLast: true,
  })
  const timings: StreamTiming[] = []
  let openStreams = 0
  let tEnter = 0
  let tEmit: number | null = null

  class TimedAdapter extends AdapterBase {
    override async resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
      return scripted.adapter.resolveModel(provider, model, signal)
    }

    override providerRetryPolicy(provider: string): ReturnType<LlmAdapter['providerRetryPolicy']> {
      return scripted.adapter.providerRetryPolicy(provider)
    }

    override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
      tEnter = performance.now()
      tEmit = null
      const timing: StreamTiming = { tEnter, tEmit: null }
      timings.push(timing)
      openStreams += 1
      try {
        let delayed = false
        for await (const chunk of scripted.adapter.stream(request)) {
          if (!delayed) {
            delayed = true
            if (delayMs > 0) await modelDelay(delayMs)
          }
          if (timing.tEmit === null && (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta')) {
            tEmit = performance.now()
            timing.tEmit = tEmit
          }
          yield chunk
        }
      } finally {
        openStreams -= 1
      }
    }
  }

  const adapter = new TimedAdapter()
  return {
    adapter,
    scripted,
    get timings() { return timings },
    get openStreams() { return openStreams },
    resetTimings(): void {
      timings.length = 0
    },
  }
}

/** Handle do adaptador de texto (sem retenção de pedidos). */
export interface TextAdapterHandle {
  /** O adaptador registrável no `ctx.llm`. */
  readonly adapter: LlmAdapter
  /** Número de `resolveModel` chamados. */
  readonly resolveCalls: number
  /** Streams abertos agora. */
  readonly openStreams: number
  /** Último pedido visto (só o último; nada de retenção ilimitada). */
  readonly lastOptions: GenerateOptions | undefined
  /** Total de `stream()` despachados (contador, sem retenção). */
  readonly streams: number
}

/** Opções do adaptador de texto. */
export interface TextAdapterOptions {
  /** Texto da resposta quando não há marcador. */
  readonly text?: string
  /** Atraso-modelo antes do texto (0 = adaptador "sem atraso"). */
  readonly delayMs?: number
  /** Deriva a resposta do último `user` do pedido (marcador de concorrência). */
  readonly answerFrom?: (userText: string) => string | undefined
  /** `TokenUsage` reportado antes do `finish`. */
  readonly usage?: TokenUsage
}

/** Texto do último bloco `user` do pedido (o sufixo lateral). */
function lastUserText(messages: readonly unknown[]): string {
  const last = messages.at(-1) as { role?: string; content?: readonly { type?: string; text?: string }[] } | undefined
  return (last?.content ?? []).map(block => (block.type === 'text' ? block.text ?? '' : '')).join('')
}

/**
 * Cria um adaptador de texto mínimo, SEM reter pedidos: para o soak (N
 * perguntas) e a concorrência, onde a memória retida pelo adaptador de teste
 * contaminaria os oráculos de heap.
 * @param dsh - módulos do checkout (`loadDsh`).
 * @param options - texto/atraso-modelo/marcador/usage.
 * @returns o handle.
 */
export function createTextAdapter(dsh: Dsh, options: TextAdapterOptions = {}): TextAdapterHandle {
  const AdapterBase = dsh.llm.LlmAdapter as unknown as new () => LlmAdapter
  const delayMs = options.delayMs ?? 0
  let resolveCalls = 0
  let openStreams = 0
  let streams = 0
  let lastOptions: GenerateOptions | undefined

  class TextAdapter extends AdapterBase {
    override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
      resolveCalls += 1
      return { provider, id: model, name: model }
    }

    override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
      streams += 1
      lastOptions = request
      openStreams += 1
      try {
        const derived = options.answerFrom?.(lastUserText(request.messages))
        const answer = derived ?? options.text ?? 'ok'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        if (delayMs > 0) await modelDelay(delayMs)
        yield { type: 'text-delta', index: 0, text: answer }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
        if (options.usage !== undefined) yield { type: 'usage', usage: options.usage }
        yield { type: 'finish', reason: { kind: 'stop' } }
      } finally {
        openStreams -= 1
      }
    }
  }

  const adapter = new TextAdapter()
  return {
    adapter,
    get resolveCalls() { return resolveCalls },
    get openStreams() { return openStreams },
    get lastOptions() { return lastOptions },
    get streams() { return streams },
  }
}

/** Sessão do mundo de medição. */
export interface PerfSession {
  /** Id da sessão-pai. */
  readonly id: string
  /** A sessão real (store-owned) do DSH. */
  readonly session: Session
}

/** Núcleo comum dos mundos de medição. */
export interface PerfCore {
  /** Composição do kit (contexto, store, sessão). */
  readonly comp: LightComposition
  /** Módulos do checkout. */
  readonly dsh: Dsh
  /** Núcleo real do `/btw` (F1-07). */
  readonly core: BtwCore
  /** Fio lateral real (F3-01). */
  readonly store: BtwThreadStore
  /** API do Remote (F2-01) — usada para `status()` como em produção. */
  readonly api: BtwRemoteApi
  /** Configuração efetiva (defaults do plugin). */
  readonly config: BtwConfig
  /** Primeira sessão (pai das medições). */
  readonly session: PerfSession
  /**
   * Cria mais uma sessão-pai store-owned COM o histórico O(n) injetado.
   * @param options - id, quantidade de mensagens e semente do histórico.
   * @returns a sessão registrada no `agents` falso.
   */
  addSession(options: { id: string; messageCount?: number; seed?: number }): PerfSession
  /**
   * Limpa o fio lateral de uma sessão (o `clear` do `x`), sem tocar na sessão-pai.
   * @param sessionId - sessão (padrão: a primeira).
   */
  clear(sessionId?: string): void
  /** Encerra o mundo (core, API, store, adaptadores e composição). */
  close(): Promise<void>
}

/** Opções comuns do mundo. */
export interface PerfWorldOptions {
  /** Quantidade de mensagens do histórico da 1.ª sessão (padrão small). */
  readonly messageCount?: number
  /** Config parcial do plugin (defaults do `resolveConfig`). */
  readonly config?: DeepPartial<BtwConfig>
}

/** Monta a composição + núcleo + store + API, e a 1.ª sessão. */
async function composePerf(options: PerfWorldOptions): Promise<{
  core: BtwCore
  store: BtwThreadStore
  api: BtwRemoteApi
  comp: LightComposition
  config: BtwConfig
}> {
  const config = resolveConfig(options.config)
  const comp = await composeLight({})
  const store = createThreadStore({ getConfig: () => config })
  const core = new BtwCore(comp.ctx, undefined, {
    getConfig: () => config,
    thread: store,
    onExchangeDone: (sessionId, exchange) => { store.commit(sessionId, exchange) },
  })
  const api = createBtwRemoteApi({
    core,
    thread: store,
    fail: (code, message) => { throw new BtwError(code, message) },
    log: () => {},
  })
  return { core, store, api, comp, config }
}

/** Encerra o mundo na ordem correta (idempotente). */
async function closePerf(parts: {
  core: BtwCore
  api: BtwRemoteApi
  store: BtwThreadStore
  comp: LightComposition
}): Promise<void> {
  await parts.core.dispose()
  parts.api.dispose()
  await parts.store.dispose()
  await parts.comp.close()
}

/**
 * Grava um `request/header` com a rota de medição DEPOIS da semeadura do
 * histórico (o `seedMessages` do kit grava a rota padrão `scripted`; o serviço
 * lê o header mais recente para espelhar o pedido). Mantém as MESMAS `tools` do
 * fixture (o pedido lateral espelha o array do pai — G6).
 * @param session - sessão-pai store-owned.
 * @param provider - rota registrada com o adaptador de medição.
 */
function reheader(session: Session, provider: string): void {
  const sink = session as unknown as { append(type: string, data: unknown, options?: unknown): unknown }
  sink.append('request/header', {
    header: { config: { provider, model: PERF_MODEL }, tools: [...DEFAULT_TOOLS] },
    reason: 'change',
  })
}

/** Mundo da camada A (latência do Host) com o `TimedAdapter`. */
export interface TimedWorld extends PerfCore {
  /** O `TimedAdapter` registrado na rota de medição. */
  readonly adapter: TimedAdapterHandle
  /** Histórico da 1.ª sessão. */
  readonly history: GeneratedHistory
}

/**
 * Cria o mundo da camada A: `TimedAdapter` (atraso-modelo de 50 ms) + serviço.
 * @param options - mensagens do histórico, config parcial.
 * @returns o mundo (fechar com `close()`).
 */
export async function createTimedWorld(options: PerfWorldOptions = {}): Promise<TimedWorld> {
  const { core, store, api, comp, config } = await composePerf(options)
  const history = generateHistory(options.messageCount ?? HISTORY_SIZES.small)
  const timed = createTimedAdapter(comp.dsh, { firstChunkDelayMs: 50 })
  const route = 'perf-timed'
  const off = comp.ctx.llm.registerAdapter([route], timed.adapter)
  const builder = comp.newSession({
    id: 'perf-timed-session',
    route: { provider: route, model: PERF_MODEL },
  })
  seedMessages(comp.dsh, builder.session, history.messages, { withRequestHeader: true })
  reheader(builder.session, route)
  const first: PerfSession = { id: builder.id, session: builder.session }
  const world: TimedWorld = {
    comp,
    dsh: comp.dsh,
    core,
    store,
    api,
    config,
    adapter: timed,
    history,
    session: first,
    addSession: (sessionOptions) => {
      const built = comp.newSession({
        id: sessionOptions.id,
        route: { provider: route, model: PERF_MODEL },
      })
      seedMessages(comp.dsh, built.session, generateHistory(sessionOptions.messageCount ?? HISTORY_SIZES.small, sessionOptions.seed ?? PERF_SEED).messages, { withRequestHeader: true })
      reheader(built.session, route)
      return { id: built.id, session: built.session }
    },
    clear: (sessionId) => { store.clear(sessionId ?? first.id) },
    close: async () => {
      off()
      await closePerf({ core, api, store, comp })
    },
  }
  return world
}

/** Mundo do soak/concorrência com o adaptador de texto sem retenção. */
export interface TextWorld extends PerfCore {
  /** O adaptador de texto registrado na rota de medição. */
  readonly adapter: TextAdapterHandle
  /** Histórico da 1.ª sessão. */
  readonly history: GeneratedHistory
}

/** Opções do mundo de texto. */
export interface TextWorldOptions extends PerfWorldOptions {
  /** Texto da resposta (padrão 2 KiB). */
  readonly text?: string
  /** Atraso-modelo antes do texto (padrão 0 = "sem atraso"). */
  readonly delayMs?: number
  /** Deriva a resposta do último `user` (marcador de concorrência). */
  readonly answerFrom?: (userText: string) => string | undefined
  /** `usage` reportado (opcional). */
  readonly usage?: TokenUsage
}

/**
 * Cria o mundo das camadas C/D: adaptador sem retenção de pedidos.
 * @param options - histórico, texto/atraso/marcador e config parcial.
 * @returns o mundo (fechar com `close()`).
 */
export async function createTextWorld(options: TextWorldOptions = {}): Promise<TextWorld> {
  const { core, store, api, comp, config } = await composePerf(options)
  const history = generateHistory(options.messageCount ?? HISTORY_SIZES.small)
  const textAdapter = createTextAdapter(comp.dsh, {
    text: options.text ?? 'x'.repeat(2048),
    delayMs: options.delayMs ?? 0,
    ...options.answerFrom === undefined ? {} : { answerFrom: options.answerFrom },
    ...options.usage === undefined ? {} : { usage: options.usage },
  })
  const route = 'perf-text'
  const off = comp.ctx.llm.registerAdapter([route], textAdapter.adapter)
  const builder = comp.newSession({
    id: 'perf-text-session',
    route: { provider: route, model: PERF_MODEL },
  })
  seedMessages(comp.dsh, builder.session, history.messages, { withRequestHeader: true })
  reheader(builder.session, route)
  const first: PerfSession = { id: builder.id, session: builder.session }
  const world: TextWorld = {
    comp,
    dsh: comp.dsh,
    core,
    store,
    api,
    config,
    adapter: textAdapter,
    history,
    session: first,
    addSession: (sessionOptions) => {
      const built = comp.newSession({
        id: sessionOptions.id,
        route: { provider: route, model: PERF_MODEL },
      })
      seedMessages(comp.dsh, built.session, generateHistory(sessionOptions.messageCount ?? HISTORY_SIZES.small, sessionOptions.seed ?? PERF_SEED).messages, { withRequestHeader: true })
      reheader(built.session, route)
      return { id: built.id, session: built.session }
    },
    clear: (sessionId) => { store.clear(sessionId ?? first.id) },
    close: async () => {
      off()
      await closePerf({ core, api, store, comp })
    },
  }
  return world
}

/**
 * Drena um gerador de chunks (estado final e evidência).
 * @param generator - gerador de `BtwChunk` do serviço.
 * @returns os chunks na ordem de chegada.
 */
export async function drain(generator: AsyncGenerator<BtwChunk, void, void>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of generator) chunks.push(chunk)
  return chunks
}

/**
 * Força duas coletas de GC com uma volta do event loop no meio e devolve o
 * `heapUsed` estabilizado.
 * @returns `process.memoryUsage().heapUsed` após o GC.
 */
export async function settleHeap(): Promise<number> {
  const gc = (globalThis as { gc?: () => void }).gc
  if (gc === undefined) {
    throw new Error('Erro: rode com --expose-gc — Solução: pnpm run test:perf')
  }
  gc()
  await tick()
  gc()
  return process.memoryUsage().heapUsed
}

/**
 * Espera (sem sleep fixo) até `predicate` devolver um valor verdadeiro.
 * Usa apenas voltas do event loop, para sintetizar estados intermediários
 * (nunca sincroniza uma espera de medição).
 * @param predicate - condição.
 * @param label - nome para a mensagem de erro.
 * @param deadlineMs - teto em ms.
 * @returns o valor devolvido pelo predicado.
 */
export async function until<T>(predicate: () => T | undefined | false, label: string, deadlineMs = 10_000): Promise<T> {
  const started = Date.now()
  for (;;) {
    const value = predicate()
    if (value !== undefined && value !== false) return value
    if (Date.now() - started > deadlineMs) {
      throw new Error(`Erro: timeout esperando ${label} (${deadlineMs} ms) — Solução: verifique a condição do teste`)
    }
    await tick()
  }
}

/** Reexporta o tipo de sessão do DSH para os testes (sem import direto repetido). */
export type { Session }
