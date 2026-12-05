/**
 * API do serviço Remote `btw` — transporte `(b)` do ADR-02 (medido no spike
 * F0-07/M10): `start` unário entrega o ACK, `watch` é o stream retomável
 * (baseline do buffer + ao vivo) e `cancel` é o unário que aborta a troca.
 *
 * Regras do arquivo (espelham a decisão da F2-01 e o §5.3):
 * - **D1/Q14** — `sessionId: string` é SEMPRE o 1º parâmetro de topo (é o nome
 *   literal que faz o Gateway derivar o recurso `session` da ACL); o *lookup*
 *   `agent` faz *cold-resume* e recusa subagente antes do nosso código.
 * - **D2** — `start`/`watch` são o caminho da pergunta lateral e NUNCA
 *   rejeitam por erro de negócio: `start` traduz a recusa em `RemoteError`
 *   `btw/<código>` (unário) e `watch` entrega chunk terminal
 *   `{kind:'error',code,message,retryable}`. Só o Gateway rejeita o stream.
 * - **Zero conteúdo em diagnóstico/erro**: `deps.log` recebe só
 *   `error.name`; mensagens são fixas (pt-BR, 1 linha, ≤ 200 chars).
 * - **Isolamento por sessão** (N5/ADR-14): os buffers vivem num mapa
 *   `sessionId → exchangeId`; um `exchangeId` de outra sessão é
 *   `btw/invalid-request` (nunca devolve dados alheios).
 * - **Ciclo de vida** — `dispose()` aborta as trocas em voo e recusa novos
 *   `start`/`watch` com `btw/disabled`.
 *
 * ## Regras de cancelamento (F2-06/N2 — `AbortSignal` de ponta a ponta, sem polling)
 *
 * 1. O `signal` do Remote cancela só o stream do `/btw`: abortar o `watch`
 *    encerra o iterador, libera os listeners e **não** aborta a troca — o
 *    buffer continua no Host para a retomada após reload/queda da portadora;
 *    a parada explícita de uma troca é o unário `cancel` (é ele que aborta o
 *    gerador do núcleo e libera o *slot* de concorrência).
 * 2. Parar o agente principal **NÃO cancela um /btw aceito** (ele termina; o
 *    watchdog é a rede de segurança). O caminho da pergunta lateral nunca
 *    chama o cancelamento do agente, o *inbox* nem o log da sessão.
 * 3. Descarregar o plugin cancela tudo: `dispose()` aborta as trocas em voo,
 *    libera os buffers e recusa `start`/`watch` seguintes com `btw/disabled`.
 *
 * Este módulo NÃO importa valor do DSH e não tem decoradores: roda com
 * `node --test` direto no fonte (o serviço Cordis fica em `src/index.ts`).
 */

import type {
  BtwAskRequest,
  BtwChunk,
  BtwErrorCode,
  BtwExchange,
  BtwPromoteReceipt,
  BtwPromotionDelivery,
  BtwProviderPolicyInfo,
  BtwStartResult,
  BtwStatus,
} from '../shared/wire.ts'
import { BTW_NAMESPACE } from '../shared/wire.ts'
import { DEFAULT_BTW_CONFIG } from '../shared/config.ts'
import type { BtwErrorChunk, BtwErrorDetails } from '../shared/errors.ts'
import { BtwError, errorChunk } from '../shared/errors.ts'
import { ownsExchange } from './authz.ts'

/** Teto (em chars) do id de sessão aceito no fio. */
const SESSION_ID_MAX = 200
/** Teto (em chars) do id de troca aceito no fio. */
const EXCHANGE_ID_MAX = 128
/** Forma do `clientRequestId` (JSON puro, funciona em HTTP de LAN). */
const CLIENT_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/
/** Trocas FINALIZADAS mantidas por sessão para a retomada do `watch`. */
const DEFAULT_MAX_FINISHED_PER_SESSION = 20

/** Mensagem única das validações de fio (nunca ecoa conteúdo). */
const INVALID_REQUEST_MESSAGE = 'Pedido de pergunta lateral malformado.'
/** Mensagem de `watch`/`cancel` para um `exchangeId` que não é desta sessão. */
const UNKNOWN_EXCHANGE_MESSAGE = 'Troca desconhecida nesta sessão.'
/** Mensagem dos métodos depois de {@link BtwRemoteApi.dispose}. */
const DISPOSED_MESSAGE = 'Serviço /btw descarregado.'
/** Mensagem de falha inesperada do núcleo (sem stack, sem conteúdo). */
const INTERNAL_MESSAGE = 'Erro interno do serviço /btw.'
/** Mensagem do núcleo que termina sem chunk terminal. */
const UNFINISHED_MESSAGE = 'O núcleo encerrou sem concluir a resposta.'
/** Mensagem do cancelamento explícito. */
const CANCELLED_MESSAGE = 'A troca lateral foi cancelada.'
/** Mensagem de `promote` sem a porta ligada (perfil sem promoção). */
const PROMOTION_DISABLED_MESSAGE = 'A promoção para subagente não está disponível neste perfil.'
/** Mensagem de `promote` com id fora da forma aceita. */
const PROMOTE_INVALID_ID_MESSAGE = 'Identificador de troca inválido.'

/** `true` quando o valor é um objeto JSON não-nulo (arrays inclusive). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Valida o `sessionId` de topo (string, não vazia, ≤ {@link SESSION_ID_MAX}). */
function isSessionId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= SESSION_ID_MAX
}

/** Valida o pedido de pergunta lateral (JSON-only; a semântica é do núcleo). */
function isAskRequest(value: unknown): value is BtwAskRequest {
  if (!isRecord(value)) return false
  const question = value['question']
  const clientRequestId = value['clientRequestId']
  return typeof question === 'string' && question.trim() !== ''
    && typeof clientRequestId === 'string' && CLIENT_REQUEST_ID.test(clientRequestId)
}

/** Valida a forma mínima de um `exchangeId` (o Host só usa ids que ele abriu). */
function isExchangeId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= EXCHANGE_ID_MAX
}

/** Nome da classe de um erro (`error.name`), sem mensagem/stack/conteúdo. */
function errorNameOf(error: unknown): string {
  if (error instanceof Error && error.name !== '') return error.name
  return 'Error'
}

/**
 * Superfície do núcleo usada pelo Remote (F1-07). Estrutural de propósito: é o
 * que permite injetar um núcleo falso nos testes e não acoplar o módulo ao
 * `BtwCore`/DSH.
 */
export interface BtwCorePort {
  /** Gera a troca; a 1ª iteração produz o chunk `accepted` (ACK). */
  ask(
    sessionId: string,
    question: string,
    options?: { readonly signal?: AbortSignal; readonly clientRequestId?: string },
  ): AsyncIterable<BtwChunk>
  /** `true` quando a sessão já atingiu o limite de trocas simultâneas. */
  isBusy(sessionId: string): boolean
  /** Estado do compat do DSH (`'degraded'` recusa com `btw/compat`). */
  readonly compat: 'ok' | 'degraded'
  /**
   * Configuração efetiva do serviço (subconjunto observável pelo `status`).
   * `history`/`promotion` são opcionais (F3-01): núcleos anteriores à tarefa
   * não os expõem e o `status` usa os padrões de `DEFAULT_BTW_CONFIG`.
   */
  readonly config: {
    readonly enabled: boolean
    readonly persistence: BtwStatus['persistence']
    readonly history?: { readonly maxExchanges: number }
    readonly promotion?: { readonly delivery: BtwPromotionDelivery }
  }
  /**
   * Estado do opt-in de `tool_choice` por rota (F4-02; opcional): núcleos
   * anteriores à tarefa não o expõem e o `status` apenas OMITE o campo aditivo
   * `providerPolicy`.
   */
  readonly providerPolicy?: () => BtwProviderPolicyInfo
}

/** Fio lateral (F3-01 implementa): `list`/`clear` por sessão. */
export interface BtwThreadPort {
  list(sessionId: string): readonly BtwExchange[]
  clear(sessionId: string): void
  /**
   * Modo de persistência EFETIVO (opcional, F3-01): `'memory'` quando o
   * `private-jsonl` degradou. Ausente ⇒ o `status` usa `core.config.persistence`.
   */
  effectiveMode?(): BtwStatus['persistence']
}

/**
 * Promoção `f` (F3-04 implementa; sem `signal` — ADR-10/Q13). A porta é
 * opcional: sem ela o `promote` do Remote recusa com `btw/disabled`.
 */
export interface BtwPromotePort {
  /**
   * Estado observável da promoção para a sessão (F3-04, opcional): o `status`
   * o usa em `promotion`. Ausente ⇒ `'available'` quando a porta existe.
   */
  availability?(sessionId: string): 'available' | 'unavailable'
  /** Promove a troca; devolve `{ childId, name }` ou lança `btw/*`. */
  promote(sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt>
}

/** Dependências injetáveis do {@link createBtwRemoteApi}. */
export interface BtwRemoteDeps {
  /** Núcleo do `/btw` (F1-07) — real em produção, falso nos testes. */
  readonly core: BtwCorePort
  /** Fio lateral (opcional até a F3-01; sem ele `list` = `[]` e `clear` = no-op). */
  readonly thread?: BtwThreadPort
  /** Porta da promoção (opcional até a F3-04; sem ela `promote` = `btw/disabled`). */
  readonly promote?: BtwPromotePort
  /** Lança o `RemoteError` do fio (injetado para o módulo não importar o DSH). */
  readonly fail: (code: BtwErrorCode, message: string, details: BtwErrorDetails) => never
  /** Diagnóstico de 1 linha (sem conteúdo de sessão/pergunta). */
  readonly log: (line: string) => void
  /** Teto de trocas finalizadas retidas por sessão (padrão 20). */
  readonly maxFinishedPerSession?: number
}

/** API pública do Remote `btw` (o serviço Cordis delega 1:1). */
export interface BtwRemoteApi {
  /** Abre a troca e devolve o ACK (ou lança `btw/<código>` na recusa). */
  start(sessionId: string, request: BtwAskRequest): Promise<BtwStartResult>
  /** Baseline do buffer + chunks ao vivo; cancelável pelo `signal` do stream. */
  watch(sessionId: string, exchangeId: string, signal: AbortSignal): AsyncIterable<BtwChunk>
  /** Aborta a troca aberta e libera o buffer; `false` se já não existia. */
  cancel(sessionId: string, exchangeId: string): Promise<boolean>
  /** Cópia das trocas guardadas da sessão (fio da F3-01). */
  list(sessionId: string): Promise<BtwExchange[]>
  /** Descarta o fio da sessão e aborta as trocas em voo dela. */
  clear(sessionId: string): Promise<void>
  /** Estado observável do serviço para a sessão. */
  status(sessionId: string): Promise<BtwStatus>
  /** Promoção `f` (`btw/disabled` sem porta ligada; F3-04). */
  promote(sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt>
  /** Aborta tudo e recusa chamadas seguintes (idempotente). */
  dispose(): void
}

/** Estado de UMA troca aberta no Host (buffer por `exchangeId`). */
interface ExchangeState {
  readonly sessionId: string
  readonly exchangeId: string
  /** Chunks já produzidos, na ordem; o 1º é o `accepted` (ACK). */
  readonly chunks: BtwChunk[]
  /** Cancela o `signal` entregue ao núcleo. */
  readonly controller: AbortController
  /** Acordados quando chega chunk/terminal/liberação. */
  readonly waiters: Set<() => void>
  /** Terminou com um chunk terminal (`done`/`error`). */
  finished: boolean
  /** `cancel()` pediu o abort (o buffer é liberado ao fim do pump). */
  cancelled: boolean
  /** Fora do mapa: mais nenhum `watch`/`cancel` a encontra. */
  released: boolean
  /** Resolve quando o pump do núcleo termina (`undefined` antes de iniciar). */
  done: Promise<void> | undefined
}

/** `true` para os chunks que terminam a troca. */
function isTerminal(chunk: BtwChunk): boolean {
  return chunk.kind === 'done' || chunk.kind === 'error'
}

/**
 * Cria a API do Remote `btw` (transporte `(b)`).
 * @param deps - núcleo, portas opcionais, tradutor de erro e logger.
 * @returns a API que o `BtwSidecarService` expõe método a método.
 */
export function createBtwRemoteApi(deps: BtwRemoteDeps): BtwRemoteApi {
  const maxFinished = deps.maxFinishedPerSession ?? DEFAULT_MAX_FINISHED_PER_SESSION
  /** Buffers vivos por sessão (`sessionId → exchangeId → estado`). */
  const sessions = new Map<string, Map<string, ExchangeState>>()
  /** Ordem de conclusão por sessão, para o teto de buffers retidos. */
  const finishedOrder = new Map<string, string[]>()
  let disposed = false

  const exchangeMap = (sessionId: string): Map<string, ExchangeState> => {
    const current = sessions.get(sessionId)
    if (current !== undefined) return current
    const created = new Map<string, ExchangeState>()
    sessions.set(sessionId, created)
    return created
  }

  const notify = (state: ExchangeState): void => {
    const waiters = [...state.waiters]
    state.waiters.clear()
    for (const wake of waiters) wake()
  }

  const release = (state: ExchangeState): void => {
    if (state.released) return
    state.released = true
    const map = sessions.get(state.sessionId)
    if (map !== undefined) {
      if (map.get(state.exchangeId) === state) map.delete(state.exchangeId)
      if (map.size === 0) sessions.delete(state.sessionId)
    }
    notify(state)
  }

  const append = (state: ExchangeState, chunk: BtwChunk): void => {
    state.chunks.push(chunk)
    notify(state)
    if (isTerminal(chunk)) finish(state)
  }

  const finish = (state: ExchangeState): void => {
    if (state.finished || state.released) return
    state.finished = true
    notify(state)
    if (state.cancelled) {
      release(state)
      return
    }
    const order = finishedOrder.get(state.sessionId) ?? []
    order.push(state.exchangeId)
    finishedOrder.set(state.sessionId, order)
    while (order.length > maxFinished) {
      const oldest = order.shift()
      if (oldest === undefined) break
      const map = sessions.get(state.sessionId)
      const stale = map?.get(oldest)
      if (stale !== undefined) release(stale)
    }
  }

  /**
   * Consome o gerador do núcleo em segundo plano e enche o buffer. Toda saída
   * SEM chunk terminal sintetiza um (o `watch` nunca fica sem desfecho).
   */
  const pump = async (state: ExchangeState, iterator: AsyncIterator<BtwChunk>): Promise<void> => {
    try {
      while (true) {
        const step = await iterator.next()
        if (step.done === true) break
        append(state, step.value)
        if (state.finished) return
      }
      if (state.finished || state.released) return
      const aborted = state.controller.signal.aborted
      append(state, aborted
        ? errorChunk('btw/aborted', CANCELLED_MESSAGE, false)
        : errorChunk('btw/internal', UNFINISHED_MESSAGE, false))
    } catch (error) {
      if (state.finished || state.released) return
      if (state.controller.signal.aborted) {
        append(state, errorChunk('btw/aborted', CANCELLED_MESSAGE, false))
        return
      }
      // Diagnóstico: só o NOME da falha (nunca message/pergunta/stack).
      try {
        deps.log(`[dsh-btw] remote ask failed: ${errorNameOf(error)}`)
      } catch {
        /* um logger que lança não pode derrubar o stream */
      }
      append(state, errorChunk('btw/internal', INTERNAL_MESSAGE, false))
    } finally {
      try {
        await iterator.return?.(undefined)
      } catch {
        /* o gerador do núcleo nunca deve lançar no return; se lançar, é diagn. */
      }
    }
  }

  /** Falha unária de negócio (o `fail` injetado lança o `RemoteError`). */
  const reject = (code: BtwErrorCode, message: string, retryable: boolean, reason?: string): never => {
    const details: BtwErrorDetails = {
      retryable,
      ...(reason === undefined ? {} : { reason }),
    }
    return deps.fail(code, message, details)
  }

  const start = async (sessionId: string, request: BtwAskRequest): Promise<BtwStartResult> => {
    if (disposed) return reject('btw/disabled', DISPOSED_MESSAGE, false, 'disposed')
    if (!isSessionId(sessionId) || !isAskRequest(request)) {
      return reject('btw/invalid-request', INVALID_REQUEST_MESSAGE, false, 'wire')
    }
    const controller = new AbortController()
    const iterator = deps.core
      .ask(sessionId, request.question, { signal: controller.signal, clientRequestId: request.clientRequestId })
      [Symbol.asyncIterator]()
    let first: IteratorResult<BtwChunk, void> | undefined
    try {
      first = await iterator.next()
    } catch (error) {
      if (error instanceof Error && error.name !== '') {
        try {
          deps.log(`[dsh-btw] remote start failed: ${errorNameOf(error)}`)
        } catch {
          /* diagnóstico nunca derruba a chamada */
        }
      }
      return reject('btw/internal', INTERNAL_MESSAGE, false, 'core-threw')
    }
    /* v8 ignore next -- `reject` acima é `never`; a guarda só satisfaz o tipo. */
    if (first === undefined) return reject('btw/internal', INTERNAL_MESSAGE, false, 'core-threw')
    if (first.done === true) {
      return reject('btw/internal', UNFINISHED_MESSAGE, false, 'core-empty')
    }
    const chunk = first.value
    if (chunk.kind !== 'accepted') {
      try {
        await iterator.return?.(undefined)
      } catch {
        /* recusa já decidida */
      }
      if (chunk.kind === 'error') {
        reject(chunk.code, chunk.message, chunk.retryable, 'core-refused')
      }
      return reject('btw/internal', UNFINISHED_MESSAGE, false, 'core-first-chunk')
    }
    const state: ExchangeState = {
      sessionId,
      exchangeId: chunk.exchangeId,
      chunks: [chunk],
      controller,
      waiters: new Set(),
      finished: false,
      cancelled: false,
      released: false,
      done: undefined,
    }
    exchangeMap(sessionId).set(state.exchangeId, state)
    state.done = pump(state, iterator)
    return { exchangeId: state.exchangeId, route: chunk.route, openTurn: chunk.openTurn }
  }

  const watch = async function* watch(
    sessionId: string,
    exchangeId: string,
    signal: AbortSignal,
  ): AsyncGenerator<BtwChunk, void, void> {
    if (disposed) {
      yield errorChunk('btw/disabled', DISPOSED_MESSAGE, false)
      return
    }
    if (!isSessionId(sessionId) || !isExchangeId(exchangeId)) {
      yield errorChunk('btw/invalid-request', INVALID_REQUEST_MESSAGE, false)
      return
    }
    const state = sessions.get(sessionId)?.get(exchangeId)
    if (state === undefined) {
      yield errorChunk('btw/invalid-request', UNKNOWN_EXCHANGE_MESSAGE, false)
      return
    }
    let cursor = 0
    let waiter: (() => void) | undefined
    try {
      while (true) {
        while (cursor < state.chunks.length) {
          const next = state.chunks[cursor]
          cursor += 1
          if (next === undefined) break
          yield next
        }
        if (state.finished || state.released || signal.aborted) return
        await new Promise<void>((resolve) => {
          const wake = (): void => {
            state.waiters.delete(wake)
            signal.removeEventListener('abort', wake)
            resolve()
          }
          waiter = wake
          state.waiters.add(wake)
          signal.addEventListener('abort', wake, { once: true })
          if (signal.aborted) wake()
        })
        waiter = undefined
        if (signal.aborted) return
      }
    } finally {
      if (waiter !== undefined) {
        state.waiters.delete(waiter)
        signal.removeEventListener('abort', waiter)
      }
    }
  }

  const cancel = async (sessionId: string, exchangeId: string): Promise<boolean> => {
    if (!isSessionId(sessionId) || !isExchangeId(exchangeId)) {
      return reject('btw/invalid-request', INVALID_REQUEST_MESSAGE, false, 'wire')
    }
    const state = sessions.get(sessionId)?.get(exchangeId)
    if (state === undefined) return false
    if (state.cancelled) return true
    state.cancelled = true
    state.controller.abort()
    if (state.finished) release(state)
    else if (state.done !== undefined) void state.done.finally(() => { release(state) })
    notify(state)
    return true
  }

  const list = async (sessionId: string): Promise<BtwExchange[]> => {
    if (!isSessionId(sessionId)) return reject('btw/invalid-request', INVALID_REQUEST_MESSAGE, false, 'wire')
    return [...(deps.thread?.list(sessionId) ?? [])]
  }

  const clear = async (sessionId: string): Promise<void> => {
    if (!isSessionId(sessionId)) return reject('btw/invalid-request', INVALID_REQUEST_MESSAGE, false, 'wire')
    const map = sessions.get(sessionId)
    if (map !== undefined) {
      for (const state of [...map.values()]) {
        state.cancelled = true
        state.controller.abort()
        release(state)
      }
      sessions.delete(sessionId)
    }
    finishedOrder.delete(sessionId)
    deps.thread?.clear(sessionId)
  }

  const status = async (sessionId: string): Promise<BtwStatus> => {
    if (!isSessionId(sessionId)) return reject('btw/invalid-request', INVALID_REQUEST_MESSAGE, false, 'wire')
    const config = deps.core.config
    // F4-02: campo ADITIVO do fio; núcleos sem o seam apenas o omitem.
    const providerPolicy = deps.core.providerPolicy?.()
    return {
      enabled: config.enabled,
      compat: deps.core.compat,
      busy: deps.core.isBusy(sessionId),
      persistence: deps.thread?.effectiveMode?.() ?? config.persistence,
      promotion: deps.promote?.availability?.(sessionId)
        ?? (deps.promote === undefined ? 'unavailable' : 'available'),
      history: { max: config.history?.maxExchanges ?? DEFAULT_BTW_CONFIG.history.maxExchanges },
      promotionDelivery: config.promotion?.delivery ?? DEFAULT_BTW_CONFIG.promotion.delivery,
      ...providerPolicy === undefined ? {} : { providerPolicy },
    }
  }

  const promote = async (sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt> => {
    if (!isSessionId(sessionId)) return reject('btw/invalid-request', INVALID_REQUEST_MESSAGE, false, 'wire')
    if (typeof exchangeId !== 'string' || exchangeId.length === 0 || exchangeId.length > EXCHANGE_ID_MAX) {
      return reject('btw/invalid-request', PROMOTE_INVALID_ID_MESSAGE, false, 'wire')
    }
    const port = deps.promote
    if (port === undefined) return reject('btw/disabled', PROMOTION_DISABLED_MESSAGE, false, 'promotion-disabled')
    // F2-07/N5: o id precisa ser de uma troca DESTA sessão. O `thread` é o
    // único registro de propriedade no Host; quando ele TEM trocas, um id
    // ausente é positivamente de outra sessão e a recusa é fechada aqui (nada
    // alheio chega à porta). Com o fio VAZIO não há dado de propriedade a
    // consultar: a porta de promoção (F3-04) é a dona da precedência das
    // recusas (parent-not-live, subagent-session, exchange-not-found) e é ela
    // que valida o id em `findExchange(sessionId, exchangeId)` — preemptá-la
    // mascararia as recusas de domínio do próprio Host.
    const knownExchanges = deps.thread?.list(sessionId) ?? []
    if (knownExchanges.length > 0 && !ownsExchange(knownExchanges, exchangeId)) {
      return reject('btw/invalid-request', UNKNOWN_EXCHANGE_MESSAGE, false, 'exchange-not-found')
    }
    try {
      return await port.promote(sessionId, exchangeId)
    } catch (error) {
      // Conversor erro-de-domínio → RemoteError (F3-04): a porta lança `BtwError`
      // com código/`retryable`/`reason`; uma falha crua continua `btw/internal`.
      if (error instanceof BtwError) {
        return reject(error.code, error.message, error.retryable, error.reason)
      }
      return reject('btw/internal', INTERNAL_MESSAGE, false, 'promote-failed')
    }
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    for (const map of sessions.values()) {
      for (const state of map.values()) {
        state.cancelled = true
        state.controller.abort()
        release(state)
      }
    }
    sessions.clear()
    finishedOrder.clear()
  }

  return { start, watch, cancel, list, clear, status, promote, dispose }
}

/** Reexport do chunk de erro tipado (testes e TSDoc de consumidores). */
export type { BtwErrorChunk }

/** Namespace do serviço, reexportado para o entry Host (`src/index.ts`). */
export { BTW_NAMESPACE }
