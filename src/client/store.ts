/**
 * Estado do `/btw` no cliente — **puro, sem DSH** (F2-02, PASSO 4; F3-03,
 * PASSO 1).
 *
 * Uma store por `sessionId` (nada vaza entre sessões). O `ask()` consome o
 * transporte `(b)` do ADR-02/F2-01 pelo **handle bruto**: `start` unário é o
 * ACK (primeiro chunk `accepted`), o `watch` é o stream retomável lido com
 * `for await` e `cancel` aborta a troca no Host. O supervisor do Remote NUNCA
 * é usado aqui: ele repete a chamada depois de uma falha isolada, o que
 * reexecutaria uma pergunta lateral (não repetível).
 *
 * A promessa de `ask()` resolve no ACK — nunca no fim do stream: é o que libera
 * o editor do compositor em ≤ 1 round-trip (RC-26). Em toda rejeição de
 * admissão a view volta ao valor anterior.
 *
 * ## Fio lateral (F3-03)
 *
 * A view ganhou campos **opcionais** (as fixtures da F2-04 continuam
 * compilando): `thread` (trocas concluídas, mais antiga → mais nova, já aparada
 * em `historyMax`), `focusIndex` (ausente = acompanha a troca mais nova),
 * `historyMax`, `persistence`, `promotion`, `promotionDelivery` e
 * `followUpDraft`. Nada é hidratado na criação da store: `hydrate()` (status +
 * list) roda em `reopen()` com fio vazio e **uma vez** em segundo plano após o
 * 1.º ACK de `ask` — nunca 2 chamadas Remote por sessão que nem usa `/btw`.
 */

import { BTW_STATES } from '../shared/wire.ts'
import type {
  BtwAskRequest,
  BtwChunk,
  BtwExchange,
  BtwFailureReason,
  BtwPromoteReceipt,
  BtwStartResult,
  BtwStatus,
  BtwStatusState,
  BtwUsage,
} from '../shared/wire.ts'
import { bannerFor } from './error-ui.ts'
import type { Banner } from './error-ui.ts'
import { describeError } from './locales.ts'
import type { BtwKey } from './locales.ts'

/** Estado da UI do cartão (`data-btw-state`). */
export type BtwUiState = (typeof BTW_STATES)[number]

/** Rota efetivamente usada pelo pedido lateral (herdada do pai). */
export interface BtwViewRoute {
  readonly provider: string
  readonly model: string
  readonly effort?: string
}

/** Erro de admissão exibido no compositor/cartão. */
export interface BtwViewError {
  readonly code: string
  readonly message: string
  readonly retryable?: boolean
  /** Motivo estável do chunk `error` (F4-03); ausente em erros de admissão. */
  readonly reason?: BtwFailureReason
  /** Status HTTP observado, quando o Host o envia. */
  readonly httpStatus?: number
  /** `Retry-After` do provedor em ms, quando o Host o envia. */
  readonly retryAfterMs?: number
}

/** Snapshot imutável da UI de UMA sessão. */
export interface BtwView {
  readonly state: BtwUiState
  readonly visible: boolean
  readonly question: string
  readonly reasoning: string
  readonly text: string
  readonly usage?: BtwUsage
  readonly error?: BtwViewError
  readonly degraded?: 'tool-call-attempt' | 'max-tokens'
  readonly cancelled?: boolean
  readonly exchangeId?: string
  readonly openTurn?: boolean
  readonly route?: BtwViewRoute
  /** Trocas concluídas da sessão (mais antiga → mais nova); padrão `[]`. */
  readonly thread?: readonly BtwExchange[]
  /** Índice da troca em foco em {@link buildRows}; ausente = segue a mais nova. */
  readonly focusIndex?: number
  /** Teto de trocas retidas (`status.history.max`); padrão 20. */
  readonly historyMax?: number
  /** Modo efetivo de persistência vindo do `status` (padrão `memory`). */
  readonly persistence?: 'memory' | 'none' | 'private-jsonl'
  /** Disponibilidade da promoção `f` vinda do `status` (padrão `unavailable`). */
  readonly promotion?: 'available' | 'unavailable'
  /** Entrega da promoção vinda do `status` (padrão `parent`). */
  readonly promotionDelivery?: 'parent' | 'caller'
  /** Rascunho do campo de follow-up (sobrevive a `hide()`/`reopen()`). */
  readonly followUpDraft?: string
  /**
   * Subestado de espera em curso (`retrying`/`queued`/`waiting`; F4-03) —
   * `data-btw-substate` do banner. Limpo no 1.º conteúdo, `done` ou `error`.
   */
  readonly substate?: BtwStatusState
  /** Banner decidido para o chunk `status` corrente (F4-03; limpo como `substate`). */
  readonly banner?: Banner
}

/** Fonte observável no formato `HostObservable` que o slot do DSH consome. */
export interface BtwObservable<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

/**
 * Erro do Remote no cliente (estrutural): `code` estável + mensagem e, desde a
 * F3-05, os `details` tipados que o Remote da F3-04 preserva
 * (`retryable` e o vocabulário `BtwPromoteReason` em `reason`). A extensão é
 * **aditiva**: um Host antigo que não os envia mantém o cliente compilando e
 * o comportamento anterior.
 */
export interface BtwRemoteError {
  /** Código estável do fio (`btw/*`, `gateway/*`, …). */
  readonly code: string
  /** Mensagem do Host (a UI só a usa no `{hint}` do erro genérico). */
  readonly message: string
  /** Detalhes tipados do Remote (F3-04): se repetir faz sentido e o motivo. */
  readonly details?: {
    readonly retryable?: boolean
    readonly reason?: string
  }
}

/** Resultado unário do Remote (estrutural: espelha o `RemoteResult` do DSH). */
export type BtwRemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: BtwRemoteError }

/**
 * Face ESTRUTURAL do namespace `remote.btw` (transporte `(b)` do ADR-02).
 *
 * `watch` devolve o handle bruto (`AsyncIterable` + `dispose`) e aceita o
 * `signal` opcional final — o cancelamento explícito é o `cancel` unário.
 */
export interface BtwRemoteApi {
  start(sessionId: string, request: BtwAskRequest): Promise<BtwRemoteResult<BtwStartResult>>
  watch(sessionId: string, exchangeId: string, signal?: AbortSignal): AsyncIterable<BtwChunk> & { dispose(): void }
  cancel(sessionId: string, exchangeId: string): Promise<BtwRemoteResult<boolean>>
  list(sessionId: string): Promise<BtwRemoteResult<BtwExchange[]>>
  clear(sessionId: string): Promise<BtwRemoteResult<void>>
  status(sessionId: string): Promise<BtwRemoteResult<BtwStatus>>
  promote(sessionId: string, exchangeId: string): Promise<BtwRemoteResult<BtwPromoteReceipt>>
}

/** Falha de admissão de uma pergunta lateral (`code` estável do serviço). */
export class BtwAskError extends Error {
  readonly code: string
  readonly retryable: boolean

  /**
   * Construtor explícito (sem *parameter properties*: `erasableSyntaxOnly`).
   * @param code - código estável (`btw/*` ou código de Gateway).
   * @param message - mensagem localizada para a UI.
   * @param retryable - se repetir a pergunta faz sentido.
   */
  constructor(code: string, message: string, retryable = false) {
    super(message)
    this.name = 'BtwAskError'
    this.code = code
    this.retryable = retryable
  }
}

/** Temporizador injetável (testes usam `mock.timers`; a UI usa `setTimeout`). */
export interface BtwTimers {
  set(fn: () => void, ms: number): () => void
}

/** Dependências da store (injetáveis: relógio, ids, i18n e avisos). */
export interface BtwStoreDeps {
  readonly remote: BtwRemoteApi
  readonly newId: () => string
  readonly t: (key: BtwKey, params?: Record<string, unknown>) => string
  readonly ackTimeoutMs?: number
  readonly timers?: BtwTimers
  readonly warn?: (line: string) => void
  /**
   * Ids das sessões na tela principal do DSH (`sessions.list`, via
   * `retainedBy.mainView > 0` — a mesma leitura do `ui-open-in-app`).
   *
   * Política NOVA da F2-06: cada `ask` é ARMADO quando a sessão está na tela
   * principal no seu início. Se uma sessão armada com stream ativo SAI do
   * conjunto (troca de sessão / fechar a aba), a store chama `cancel()`; uma
   * sessão que nunca esteve na tela principal (conversa embutida) fica fora da
   * política, e sair/voltar não reinicia nada (a decisão de UX provisória da
   * F2-06 é cancelar o stream de quem saiu de tela; sem `onScreen` a política
   * não é aplicada).
   */
  readonly onScreen?: BtwObservable<ReadonlySet<string>>
}

/** Face de uma store por sessão (o que a UI consome). */
export interface BtwStore {
  readonly sessionId: string
  readonly view: BtwObservable<BtwView>
  ask(question: string): Promise<void>
  cancel(): void
  reopen(): void
  hide(): void
  clear(): void
  /**
   * Hidrata `status` + `list` do Host e mescla com o fio local (mais antiga →
   * mais nova, dedupe por `id`, aparado em `historyMax`). Falha ⇒ mantém o
   * estado local, sem erro visível.
   *
   * OPCIONAL no TIPO só para as fixtures da F2-05 continuarem compilando: toda
   * store real implementa (ver {@link ThreadedBtwStore}).
   */
  hydrate?(): Promise<void>
  /** Foca a linha `index` de {@link buildRows} (todas, inclusive as antigas). */
  focusAt?(index: number): void
  /** Foca a troca anterior à em foco (da mais nova para a mais antiga). */
  focusPrev?(): void
  /** Foca a próxima troca; passar da mais nova volta a acompanhá-la. */
  focusNext?(): void
  /** Atualiza o rascunho do campo de follow-up. */
  setFollowUpDraft?(text: string): void
  /** Descarta o fio local (modo `none`; nada além da própria view). */
  discard?(): void
  /**
   * Reenvia a MESMA pergunta depois de um erro com `retryable` (F4-03).
   * Idempotente (clique duplo = UM pedido) e no-op fora de `state === 'error'`.
   */
  retry?(): void
  dispose(): void
}

/** Controles do fio lateral da F3-03 (implementados por TODA store real). */
export interface BtwThreadControls {
  hydrate(): Promise<void>
  focusAt(index: number): void
  focusPrev(): void
  focusNext(): void
  setFollowUpDraft(text: string): void
  discard(): void
  /** Reenvia a mesma pergunta de um erro retentável (F4-03; OBRIGATÓRIO na store real). */
  retry(): void
}

/**
 * Store completa de uma sessão: a face da F2-02 + os controles do fio da
 * F3-03. É o tipo devolvido por {@link BtwStores.of}; as fixtures antigas
 * continuam usando só {@link BtwStore}.
 */
export type ThreadedBtwStore = BtwStore & BtwThreadControls

/** View inicial: nada a mostrar e o cartão invisível (hero/sessão nova). */
export const INITIAL_VIEW: BtwView = {
  state: 'idle',
  visible: false,
  question: '',
  reasoning: '',
  text: '',
}

/** Teto padrão de trocas do fio (`config.history.maxExchanges`, F3-01). */
export const DEFAULT_HISTORY_MAX = 20

/** Fio vazio congelado (evita alocação no caminho comum). */
const EMPTY_THREAD: readonly BtwExchange[] = Object.freeze([])

/** Teto padrão do ACK (`btw/ackTimeout`): o Host confirma a admissão antes disto. */
const DEFAULT_ACK_TIMEOUT_MS = 15_000

/** Temporizador padrão do cliente (browser/jsdom; os testes injetam outro). */
const DEFAULT_TIMERS: BtwTimers = {
  set(fn: () => void, ms: number): () => void {
    const handle = setTimeout(fn, ms)
    return () => { clearTimeout(handle) }
  },
}

/** `true` para objeto não-nulo (arrays inclusive). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** `true` quando o valor é a `BtwUsage` do fio (campos numéricos obrigatórios). */
function isUsage(value: unknown): value is BtwUsage {
  if (!isRecord(value)) return false
  const numeric = ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens'] as const
  for (const field of numeric) {
    if (typeof value[field] !== 'number') return false
  }
  const hit = value['cacheHitRatio']
  const cost = value['costUsd']
  return (hit === null || typeof hit === 'number') && (cost === null || typeof cost === 'number')
}

/** `true` quando o valor é uma rota `{provider, model, effort?}` do fio. */
function isRoute(value: unknown): value is BtwViewRoute {
  if (!isRecord(value)) return false
  const effort = value['effort']
  return typeof value['provider'] === 'string' && typeof value['model'] === 'string'
    && (effort === undefined || typeof effort === 'string')
}

/** `true` quando o valor é a `BtwExchange` do fio (campos mínimos). */
function isExchange(value: unknown): value is BtwExchange {
  if (!isRecord(value)) return false
  const degraded = value['degraded']
  return typeof value['id'] === 'string' && typeof value['question'] === 'string'
    && typeof value['answer'] === 'string' && typeof value['at'] === 'string'
    && typeof value['openTurn'] === 'boolean'
    && (value['reasoning'] === undefined || typeof value['reasoning'] === 'string')
    && (value['usage'] === undefined || isUsage(value['usage']))
    // `aborted` é defensivo: o Host atual não envia `done` depois de abortar.
    && (degraded === undefined || degraded === 'tool-call-attempt' || degraded === 'max-tokens' || degraded === 'aborted')
}

/**
 * Remove o banner/subestado de espera do snapshot (F4-03).
 *
 * Devolve a MESMA referência quando não há nada a limpar (o `reduceChunk` só
 * aloca um snapshot novo quando o chunk muda o estado).
 * @param view - snapshot atual.
 * @returns o snapshot sem `banner`/`substate`.
 */
function clearBanner(view: BtwView): BtwView {
  if (view.banner === undefined && view.substate === undefined) return view
  const next = { ...view }
  delete (next as { banner?: Banner }).banner
  delete (next as { substate?: BtwStatusState }).substate
  return next
}

/**
 * Aplica UM chunk ao snapshot, devolvendo um snapshot novo (puro).
 *
 * `kind` desconhecido, malformado ou não-objeto devolve a **MESMA referência**
 * (nunca `switch` exaustivo: a F4-03 agregou `status` sem quebrar isto).
 * @param view - snapshot atual.
 * @param chunk - chunk vindo do stream (dado não confiável).
 * @returns o próximo snapshot.
 */
export function reduceChunk(view: BtwView, chunk: unknown): BtwView {
  if (!isRecord(chunk)) return view
  switch (chunk['kind']) {
    case 'accepted': {
      const exchangeId = chunk['exchangeId']
      if (typeof exchangeId !== 'string') return view
      const openTurn = chunk['openTurn']
      const route = chunk['route']
      return {
        ...clearBanner(view),
        state: 'streaming',
        exchangeId,
        ...(typeof openTurn === 'boolean' ? { openTurn } : {}),
        ...(isRoute(route) ? { route } : {}),
      }
    }
    case 'status': {
      // F4-03: indicador NÃO terminal de retry/fila/espera. `data-btw-state`
      // continua `accepting` enquanto não chega conteúdo; o banner carrega o
      // texto e o substate. Estado/motivo desconhecido é ignorado.
      const banner = bannerFor(chunk)
      if (banner === undefined) return view
      return {
        ...view,
        state: 'accepting',
        ...(banner.substate === undefined ? {} : { substate: banner.substate }),
        banner,
      }
    }
    case 'reasoning-delta': {
      const text = chunk['text']
      if (typeof text !== 'string') return view
      const base = clearBanner(view)
      return { ...base, reasoning: base.reasoning + text }
    }
    case 'text-delta': {
      const text = chunk['text']
      if (typeof text !== 'string') return view
      const base = clearBanner(view)
      return { ...base, text: base.text + text }
    }
    case 'degraded': {
      const reason = chunk['reason']
      if (reason !== 'tool-call-attempt' && reason !== 'max-tokens') return view
      return { ...view, state: 'degraded', degraded: reason }
    }
    case 'usage': {
      const usage = chunk['usage']
      return isUsage(usage) ? { ...view, usage } : view
    }
    case 'done': {
      const exchange = chunk['exchange']
      if (!isExchange(exchange)) return view
      const degraded = exchange.degraded as string | undefined
      const base: BtwView = {
        ...clearBanner(view),
        text: exchange.answer,
        exchangeId: exchange.id,
        ...(exchange.reasoning === undefined ? {} : { reasoning: exchange.reasoning }),
        ...(exchange.usage === undefined ? {} : { usage: exchange.usage }),
      }
      if (degraded === 'aborted') return { ...base, state: 'idle', visible: true, cancelled: true }
      if (degraded !== undefined || view.state === 'degraded') {
        const reason = degraded === 'tool-call-attempt' || degraded === 'max-tokens' ? degraded : undefined
        return { ...base, state: 'degraded', degraded: reason ?? view.degraded ?? 'tool-call-attempt' }
      }
      return { ...base, state: 'done' }
    }
    case 'error': {
      const code = chunk['code']
      const message = chunk['message']
      if (typeof code !== 'string' || typeof message !== 'string') return view
      const retryable = chunk['retryable'] === true
      const reason = chunk['reason']
      const httpStatus = chunk['httpStatus']
      const retryAfterMs = chunk['retryAfterMs']
      return {
        ...clearBanner(view),
        state: 'error',
        error: {
          code,
          message,
          ...(retryable ? { retryable } : {}),
          ...(typeof reason === 'string' ? { reason: reason as BtwFailureReason } : {}),
          ...(typeof httpStatus === 'number' ? { httpStatus } : {}),
          ...(typeof retryAfterMs === 'number' ? { retryAfterMs } : {}),
        },
      }
    }
    default:
      return view
  }
}

/** Linha do fio lateral renderizada pelo cartão (troca concluída ou ao vivo). */
export interface Row {
  /** `exchangeId` da troca (`''` enquanto a admissão não devolveu um). */
  readonly id: string
  readonly question: string
  readonly answer: string
  readonly reasoning?: string
  readonly usage?: BtwUsage
  readonly degraded?: 'tool-call-attempt' | 'max-tokens'
  /** `true` para a troca em andamento/erro ainda fora de `thread`. */
  readonly live: boolean
  /** Erro de admissão/stream (só existe na linha ao vivo). */
  readonly error?: BtwViewError
}

/**
 * Monta as linhas do fio lateral a partir da view (função PURA).
 *
 * `rows = [...thread]` mais UMA linha ao vivo quando `view.question !== ''` e a
 * troca da view ainda não está em `thread` (`accepting`, `streaming`, `error`,
 * `idle`+`cancelled` e `degraded` antes do `done`). Ao `done` a troca entra em
 * `thread` pela store e a linha ao vivo some — nunca duplica.
 * @param view - snapshot corrente da UI.
 * @returns as linhas na ordem do fio (mais antiga → mais nova).
 */
export function buildRows(view: BtwView): readonly Row[] {
  const thread = view.thread ?? EMPTY_THREAD
  const rows: Row[] = thread.map((exchange) => ({
    id: exchange.id,
    question: exchange.question,
    answer: exchange.answer,
    ...(exchange.reasoning === undefined || exchange.reasoning === ''
      ? {}
      : { reasoning: exchange.reasoning }),
    ...(exchange.usage === undefined ? {} : { usage: exchange.usage }),
    ...(exchange.degraded === undefined ? {} : { degraded: exchange.degraded }),
    live: false,
  }))
  if (view.question === '') return rows
  const liveId = view.exchangeId
  if (liveId !== undefined && thread.some((exchange) => exchange.id === liveId)) return rows
  if (view.state === 'done') return rows
  rows.push({
    id: liveId ?? '',
    question: view.question,
    answer: view.text,
    ...(view.reasoning === '' ? {} : { reasoning: view.reasoning }),
    ...(view.usage === undefined ? {} : { usage: view.usage }),
    ...(view.degraded === undefined ? {} : { degraded: view.degraded }),
    live: true,
    ...(view.error === undefined ? {} : { error: view.error }),
  })
  return rows
}

/**
 * Índice da linha AO VIVO em {@link buildRows} (a próxima troca ganha essa
 * posição no fio quando o `done` chega), ou `undefined` quando não há.
 * @param view - snapshot corrente.
 * @returns o índice absoluto da linha ao vivo, se existir.
 */
function liveRowIndex(view: BtwView): number | undefined {
  if (view.question === '') return undefined
  const thread = view.thread ?? EMPTY_THREAD
  const liveId = view.exchangeId
  if (liveId !== undefined && thread.some((exchange) => exchange.id === liveId)) return undefined
  if (view.state === 'done') return undefined
  return thread.length
}

/**
 * Teto efetivo de trocas da view (nunca assume 20: o Host manda `history.max`).
 * @param view - snapshot corrente.
 * @returns o teto (inteiro ≥ 1).
 */
function historyMaxOf(view: BtwView): number {
  const value = view.historyMax
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) return Math.floor(value)
  return DEFAULT_HISTORY_MAX
}

/** Milissegundos de um `at` ISO-8601; `0` para data inválida (ordena primeiro). */
function timeOf(exchange: BtwExchange): number {
  const parsed = Date.parse(exchange.at)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Anexa (ou substitui, por `id`) uma troca concluída ao fio, aparando o teto.
 * @param thread - fio atual (mais antiga → mais nova).
 * @param exchange - troca concluída.
 * @param max - teto de trocas retidas (≥ 1).
 * @returns o próximo fio.
 */
function appendExchange(
  thread: readonly BtwExchange[],
  exchange: BtwExchange,
  max: number,
): readonly BtwExchange[] {
  const next = thread.filter((item) => item.id !== exchange.id)
  next.push(exchange)
  if (next.length > max) next.splice(0, next.length - max)
  return next
}

/**
 * Mescla o fio local com o `list` do Host: dedupe por `id` (o Host vence),
 * ordena por `Date.parse(at)` e apara a `max` (as mais antigas saem).
 * @param local - fio local (mais antiga → mais nova).
 * @param remote - trocas do `list` do Host (ordem não confiável).
 * @param max - teto efetivo.
 * @returns o fio ordenado e aparado.
 */
function mergeThread(
  local: readonly BtwExchange[],
  remote: readonly BtwExchange[],
  max: number,
): readonly BtwExchange[] {
  const byId = new Map<string, BtwExchange>()
  for (const exchange of local) {
    if (isExchange(exchange)) byId.set(exchange.id, exchange)
  }
  for (const exchange of remote) {
    if (!isExchange(exchange)) continue
    // `aborted` é defensivo: o Host atual não envia `done` depois de abortar.
    if ((exchange.degraded as string | undefined) === 'aborted') continue
    byId.set(exchange.id, exchange)
  }
  const merged = [...byId.values()].sort((left, right) => timeOf(left) - timeOf(right))
  return merged.length > max ? merged.slice(merged.length - max) : merged
}

/** Estado observável do serviço (`status`) saneado para a view. */
interface NormalizedStatus {
  readonly historyMax: number
  readonly persistence: 'memory' | 'none' | 'private-jsonl'
  readonly promotion: 'available' | 'unavailable'
  readonly promotionDelivery: 'parent' | 'caller'
}

/**
 * Sanea o `status` do Remote (JSON não confiável) para os campos da view.
 * @param raw - valor devolvido pelo `status`.
 * @returns os campos normalizados (padrões da F3-01 quando ausentes).
 */
function normalizeStatus(raw: unknown): NormalizedStatus | undefined {
  if (!isRecord(raw)) return undefined
  const persistence = raw['persistence']
  const promotion = raw['promotion']
  const delivery = raw['promotionDelivery']
  const history = raw['history']
  const max = isRecord(history) ? history['max'] : undefined
  return {
    historyMax: typeof max === 'number' && Number.isFinite(max) && max >= 1 ? Math.floor(max) : DEFAULT_HISTORY_MAX,
    persistence: persistence === 'none' || persistence === 'private-jsonl' ? persistence : 'memory',
    promotion: promotion === 'available' ? 'available' : 'unavailable',
    promotionDelivery: delivery === 'caller' ? 'caller' : 'parent',
  }
}

/** ACK aguardando resolução (uma pergunta lateral por vez). */
interface PendingAck {
  readonly seq: number
  readonly previous: BtwView
  settle(error?: unknown): void
}

/** `true` quando o chunk encerra a troca. */
function isTerminalChunk(chunk: unknown): boolean {
  if (!isRecord(chunk)) return false
  const kind = chunk['kind']
  return kind === 'done' || kind === 'error'
}

/** Código estável de um erro lançado (o `RemoteError` do DSH carrega `code`). */
function codeOf(error: unknown): string | undefined {
  if (!isRecord(error)) return undefined
  return typeof error['code'] === 'string' ? error['code'] : undefined
}

/** `true` quando o erro do Gateway é declarado repetível. */
function retryableOf(error: unknown): boolean {
  if (!isRecord(error)) return false
  if (error['retryable'] === true) return true
  const details = error['details']
  return isRecord(details) && details['retryable'] === true
}

/** Store de uma única sessão. */
class BtwSessionStore implements BtwStore {
  readonly sessionId: string
  readonly view: BtwObservable<BtwView>

  private readonly deps: BtwStoreDeps
  private readonly listeners = new Set<() => void>()
  private current: BtwView = INITIAL_VIEW
  private seq = 0
  private disposed = false
  /** F2-06: a sessão estava na tela principal quando o `ask` corrente começou. */
  private armed = false
  private pending: PendingAck | undefined
  private controller: AbortController | undefined
  private handle: (AsyncIterable<BtwChunk> & { dispose(): void }) | undefined
  /** F3-03: `hydrate()` de segundo plano já rodou depois do 1.º ACK. */
  private acked = false
  /** Hidratação em voo (reentrância: `reopen()` + ACK não chamam 2×). */
  private hydrateInFlight: Promise<void> | undefined
  /** `retry()` em voo (clique duplo envia UM pedido; F4-03). */
  private retrying = false

  /**
   * Cria a store de uma sessão (o `BtwStores` é o dono do ciclo de vida).
   * @param sessionId - sessão-pai dona do estado.
   * @param deps - Remote estrutural, ids, i18n, timers e avisos.
   */
  constructor(sessionId: string, deps: BtwStoreDeps) {
    this.sessionId = sessionId
    this.deps = deps
    this.view = {
      getSnapshot: (): BtwView => this.current,
      subscribe: (listener: () => void): (() => void) => {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    }
  }

  /**
   * Pergunta lateral desta sessão.
   * @param question - pergunta (o vazio é recusado sem chamar o Host).
   * @returns promessa que resolve no ACK e rejeita com {@link BtwAskError}.
   */
  ask(question: string): Promise<void> {
    if (this.disposed) return Promise.reject(new BtwAskError('btw/disabled', this.deps.t('btw.error.disabled')))
    const text = question.trim()
    if (text === '') {
      return Promise.reject(new BtwAskError('btw/invalid-request', this.deps.t('btw.error.invalidRequest', { message: '' })))
    }
    if (this.current.state === 'accepting' || this.current.state === 'streaming') {
      return Promise.reject(new BtwAskError('btw/busy', this.deps.t('btw.error.busy')))
    }
    if (this.current.state === 'degraded') {
      // Troca anterior degradada que ainda pode estar fechando: libera o
      // stream antigo (a view anterior fica como `prev` do rollback).
      const previousExchange = this.current.exchangeId
      this.abortLive()
      if (previousExchange !== undefined) this.cancelRemote(previousExchange)
    }
    const previous = this.current
    // F2-06: a política de saída de tela só vale para sessões que estavam na
    // tela principal quando ESTE ask começou (conversas embutidas ficam fora).
    this.armed = this.deps.onScreen?.getSnapshot().has(this.sessionId) === true
    const seq = ++this.seq
    const controller = new AbortController()
    this.controller = controller
    // F3-03: o fio/config do cartão SOBREVIVEM ao início de uma nova troca; o
    // foco volta a acompanhar a mais nova.
    this.setView({ ...this.freshView(), state: 'accepting', visible: true, question: text, focusIndex: undefined })
    const request: BtwAskRequest = { question: text, clientRequestId: this.deps.newId() }
    const timers = this.deps.timers ?? DEFAULT_TIMERS
    const pendingPromise = new Promise<void>((resolve, reject) => {
      let settled = false
      let cancelTimer: () => void = () => {}
      const settle = (error?: unknown): void => {
        if (settled) return
        settled = true
        cancelTimer()
        if (this.pending?.seq === seq) this.pending = undefined
        if (error === undefined) resolve()
        else reject(error)
      }
      cancelTimer = timers.set(() => {
        if (settled) return
        this.abortLive()
        if (this.seq === seq) this.setView(previous)
        settle(new BtwAskError('btw/internal', this.deps.t('btw.error.ackTimeout'), true))
      }, this.deps.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS)
      this.pending = { seq, previous, settle }
      let started: Promise<BtwRemoteResult<BtwStartResult>>
      try {
        started = this.deps.remote.start(this.sessionId, request)
      } catch (error) {
        if (this.seq === seq) this.setView(previous)
        settle(this.admissionError(error))
        return
      }
      started.then(
        (result) => {
          if (settled || this.seq !== seq) {
            if (result.ok) this.cancelLiveBestEffort(result.value.exchangeId)
            return
          }
          if (!result.ok) {
            this.setView(previous)
            settle(this.admissionError(result.error))
            return
          }
          // O cartão foi FECHADO no modo `none` durante a admissão: nada é
          // retido (R6) — a troca é cancelada no Host e a view fica no estado
          // inicial invisível.
          if (this.current.persistence === 'none' && this.current.visible !== true) {
            settle()
            this.cancelRemote(result.value.exchangeId)
            return
          }
          this.setView({
            ...this.current,
            state: 'streaming',
            exchangeId: result.value.exchangeId,
            openTurn: result.value.openTurn,
            ...(isRoute(result.value.route) ? { route: result.value.route } : {}),
          })
          settle()
          // F3-03: UMA hidratação em segundo plano depois do 1.º ACK da store
          // (traz status.promotion/history.max e as trocas que o Host guardou,
          // p.ex. depois de recarregar a página). Nunca na criação da store.
          if (!this.acked) {
            this.acked = true
            void this.hydrate()
          }
          void this.pump(seq, controller, result.value.exchangeId)
        },
        (error: unknown) => {
          if (settled || this.seq !== seq) return
          this.setView(previous)
          settle(this.admissionError(error))
        },
      )
    })
    // Uma rejeição que ninguém observou (ex.: `dispose()` durante o ACK) não
    // pode virar `unhandledRejection` no processo do host: o chamador que
    // aguarda continua vendo a rejeição normalmente.
    void pendingPromise.catch(() => {})
    return pendingPromise
  }

  /** Aborta a troca em voo (idempotente) e mantém o texto parcial. */
  cancel(): void {
    const state = this.current.state
    if (state === 'accepting' && this.pending !== undefined) {
      const pending = this.pending
      this.seq += 1
      this.pending = undefined
      pending.settle(new BtwAskError('btw/aborted', this.deps.t('btw.error.aborted')))
      this.abortLive()
      this.setView(pending.previous)
      return
    }
    // F4-03: `accepting` SEM ACK pendente é o indicador de retry/fila/espera de
    // um stream JÁ aceito (o chunk `status` mantém `data-btw-state=accepting`):
    // o `btw-stop` continua aparecendo e precisa cancelar de verdade.
    if (state !== 'accepting' && state !== 'streaming' && state !== 'degraded') return
    const exchangeId = this.current.exchangeId
    this.seq += 1
    this.abortLive()
    this.setView({ ...this.current, state: 'idle', visible: true, cancelled: true })
    if (exchangeId !== undefined) this.cancelRemote(exchangeId)
  }

  /**
   * Reenvia a MESMA pergunta de um erro `retryable` (F4-03, PASSO 5) pelo
   * handle BRUTO do transporte (`ask` → `remote.start`), com `clientRequestId`
   * novo. Idempotente: um clique duplo dispara UM pedido; fora de
   * `state === 'error'`/sem `retryable` é no-op.
   */
  retry(): void {
    if (this.disposed || this.retrying) return
    if (this.current.state !== 'error') return
    if (this.current.error?.retryable !== true) return
    const question = this.current.question
    if (question === '') return
    this.retrying = true
    void this.ask(question)
      .catch(() => {})
      .finally(() => { this.retrying = false })
  }

  /**
   * Aplica a política de saída de tela (F2-06): uma sessão ARMADA com stream
   * ativo que deixou a tela principal é cancelada UMA vez; voltar para a tela
   * não reinicia nada (um novo `ask` é que re-arma).
   * @param screen - ids das sessões na tela principal agora.
   */
  onScreenChanged(screen: ReadonlySet<string>): void {
    if (this.disposed || !this.armed) return
    if (screen.has(this.sessionId)) return
    const state = this.current.state
    if (state !== 'accepting' && state !== 'streaming' && state !== 'degraded') return
    this.armed = false
    this.cancel()
  }

  /**
   * Mostra o cartão de novo. Com o fio local VAZIO e modo diferente de `none`,
   * hidrata do Host (status + list): é o caminho do `/btw` vazio depois de um
   * reload da página.
   */
  reopen(): void {
    if (this.disposed) return
    this.setView({ ...this.current, visible: true })
    const thread = this.current.thread ?? EMPTY_THREAD
    if (thread.length === 0 && this.current.persistence !== 'none') void this.hydrate()
  }

  /**
   * Esconde o cartão; o stream continua (a view só muda de visibilidade).
   *
   * F3-03/R6: no modo `none` "fechar" é zero retenção — o fio local é
   * descartado e a view volta ao estado inicial invisível; um `done` que chegue
   * com o cartão oculto não é retido (o pump descarta os chunks enquanto
   * `persistence === 'none'` e o cartão está oculto).
   */
  hide(): void {
    if (this.disposed) return
    if (this.current.persistence === 'none') {
      this.setView(this.noneHiddenView())
      return
    }
    this.setView({ ...this.current, visible: false })
  }

  /**
   * Cancela e descarta o estado local; `remote.clear` best-effort.
   *
   * F3-03: zera também `thread`/`focusIndex`/`followUpDraft` e PRESERVA a
   * configuração efetiva (`persistence`/`historyMax`/`promotion`); uma falha do
   * Remote só vira `warn` — o próximo `reopen()` hidrata e mostra a verdade.
   */
  clear(): void {
    if (this.disposed) return
    this.cancel()
    this.seq += 1
    this.abortLive()
    this.setView({
      ...this.freshView(),
      thread: undefined,
      focusIndex: undefined,
      followUpDraft: '',
    })
    try {
      const cleared = this.deps.remote.clear(this.sessionId)
      void cleared.then(
        (result) => { if (!result.ok) this.warnLine(`clear falhou: ${result.error.code}`) },
        () => { this.warnLine('clear falhou') },
      )
    } catch {
      this.warnLine('clear falhou')
    }
  }

  /**
   * Hidrata `status` + `list` do Host e mescla com o fio local (F3-03).
   *
   * Falha de qualquer um dos dois ⇒ mantém o estado local, **sem** erro
   * visível. Resultado de uma hidratação iniciada antes de um `ask`/`clear`
   * novo é descartado (a geração `seq` mudou).
   * @returns promessa que resolve sempre (nunca rejeita).
   */
  async hydrate(): Promise<void> {
    if (this.disposed) return
    const inFlight = this.hydrateInFlight
    if (inFlight !== undefined) return inFlight
    const running = this.runHydrate()
    this.hydrateInFlight = running
    try {
      await running
    } finally {
      if (this.hydrateInFlight === running) this.hydrateInFlight = undefined
    }
  }

  /**
   * Foca a linha `index` de {@link buildRows} (inclusive as fora da janela das
   * 5). Índice inválido é ignorado.
   * @param index - índice absoluto no fio.
   */
  focusAt(index: number): void {
    if (this.disposed) return
    if (typeof index !== 'number' || !Number.isFinite(index)) return
    const rows = buildRows(this.current)
    const target = Math.trunc(index)
    if (target < 0 || target >= rows.length) return
    if (this.current.focusIndex === target) return
    this.setView({ ...this.current, focusIndex: target })
  }

  /** Foca a troca anterior; da mais nova (acompanhando) para a penúltima. */
  focusPrev(): void {
    if (this.disposed) return
    const rows = buildRows(this.current)
    if (rows.length === 0) return
    const current = this.current.focusIndex
    if (current === undefined) {
      if (rows.length < 2) return
      this.setView({ ...this.current, focusIndex: rows.length - 2 })
      return
    }
    if (current <= 0) return
    this.setView({ ...this.current, focusIndex: current - 1 })
  }

  /** Foca a próxima troca; passar da mais nova volta a acompanhá-la. */
  focusNext(): void {
    if (this.disposed) return
    const current = this.current.focusIndex
    if (current === undefined) return
    const rows = buildRows(this.current)
    if (rows.length === 0) return
    const target = current + 1
    if (target >= rows.length - 1) {
      this.setView({ ...this.current, focusIndex: undefined })
      return
    }
    this.setView({ ...this.current, focusIndex: Math.max(0, target) })
  }

  /**
   * Atualiza o rascunho do campo de follow-up (sobrevive a `hide()`/`reopen()`).
   * @param text - texto digitado (o cartão chama a cada tecla).
   */
  setFollowUpDraft(text: string): void {
    if (this.disposed) return
    const next = typeof text === 'string' ? text : ''
    if ((this.current.followUpDraft ?? '') === next) return
    this.setView({ ...this.current, followUpDraft: next })
  }

  /** Descarta o fio local (modo `none`): `thread` vazio e foco na mais nova. */
  discard(): void {
    if (this.disposed) return
    const thread = this.current.thread
    if ((thread === undefined || thread.length === 0) && this.current.focusIndex === undefined) return
    this.setView({ ...this.current, thread: EMPTY_THREAD, focusIndex: undefined })
  }

  /** Aborta em silêncio e trava `ask` futuros (idempotente). */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.seq += 1
    const pending = this.pending
    this.pending = undefined
    this.abortLive()
    pending?.settle(new BtwAskError('btw/aborted', this.deps.t('btw.error.aborted')))
  }

  /**
   * Base da view inicial PRESERVANDO o estado durável do cartão (fio, foco,
   * configuração efetiva e rascunho de follow-up). Usada por `ask`/`clear`.
   * @returns a view inicial com os campos duráveis copiados.
   */
  private freshView(): BtwView {
    const current = this.current
    return {
      ...INITIAL_VIEW,
      ...(current.thread === undefined ? {} : { thread: current.thread }),
      ...(current.historyMax === undefined ? {} : { historyMax: current.historyMax }),
      ...(current.persistence === undefined ? {} : { persistence: current.persistence }),
      ...(current.promotion === undefined ? {} : { promotion: current.promotion }),
      ...(current.promotionDelivery === undefined ? {} : { promotionDelivery: current.promotionDelivery }),
      ...(current.followUpDraft === undefined ? {} : { followUpDraft: current.followUpDraft }),
    }
  }

  /** View do modo `none` ao fechar o cartão: invisível e SEM nenhuma retenção. */
  private noneHiddenView(): BtwView {
    const current = this.current
    return {
      ...INITIAL_VIEW,
      persistence: 'none',
      ...(current.historyMax === undefined ? {} : { historyMax: current.historyMax }),
      ...(current.promotion === undefined ? {} : { promotion: current.promotion }),
      ...(current.promotionDelivery === undefined ? {} : { promotionDelivery: current.promotionDelivery }),
    }
  }

  /**
   * Corpo do {@link hydrate}: `status` + `list`, mescla por `id`, ordena por
   * `at`, apara `historyMax`. Qualquer falha mantém a view como está.
   * @returns promessa que resolve sempre.
   */
  private async runHydrate(): Promise<void> {
    const seq = this.seq
    let statusRaw: unknown
    let listRaw: unknown
    try {
      const status = await this.deps.remote.status(this.sessionId)
      if (status.ok !== true) return
      statusRaw = status.value
      const list = await this.deps.remote.list(this.sessionId)
      if (list.ok !== true) return
      listRaw = list.value
    } catch {
      return
    }
    if (this.disposed || this.seq !== seq) return
    const status = normalizeStatus(statusRaw)
    if (status === undefined) return
    const remote = Array.isArray(listRaw) ? (listRaw as readonly BtwExchange[]) : EMPTY_THREAD
    const local = this.current.thread ?? EMPTY_THREAD
    const thread = mergeThread(local, remote, status.historyMax)
    const focusIndex = this.current.focusIndex !== undefined && this.current.focusIndex < thread.length
      ? this.current.focusIndex
      : undefined
    this.setView({
      ...this.current,
      thread,
      focusIndex,
      historyMax: status.historyMax,
      persistence: status.persistence,
      promotion: status.promotion,
      promotionDelivery: status.promotionDelivery,
    })
  }

  /**
   * Aplica o pós-processamento de um chunk ao snapshot reduzido: no `done`, a
   * troca entra no fio (`thread`) sem duplicar e o foco acompanha a mais nova
   * quando apontava para a linha ao vivo.
   * @param next - snapshot já reduzido pelo {@link reduceChunk}.
   * @param chunk - chunk cru do stream.
   * @returns o próximo snapshot.
   */
  private afterChunk(next: BtwView, chunk: unknown): BtwView {
    if (!isRecord(chunk) || chunk['kind'] !== 'done') return next
    // R6 (modo `none`): um `done` com o cartão oculto NÃO é retido.
    if (next.persistence === 'none' && next.visible !== true) return this.noneHiddenView()
    const exchange = chunk['exchange']
    if (!isExchange(exchange)) return next
    if ((exchange.degraded as string | undefined) === 'aborted') return next
    const max = historyMaxOf(next)
    const before = next.thread ?? EMPTY_THREAD
    const pending = liveRowIndex(next)
    const thread = appendExchange(before, exchange, max)
    const focusIndex = pending === undefined
      ? next.focusIndex !== undefined && next.focusIndex < thread.length ? next.focusIndex : undefined
      : next.focusIndex === pending ? undefined : next.focusIndex
    return { ...next, thread, focusIndex }
  }

  /** Troca o snapshot e notifica os assinantes (no-op se for o mesmo objeto). */
  private setView(next: BtwView): void {
    if (next === this.current) return
    this.current = next
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch {
        /* um assinante que lança não pode derrubar o stream */
      }
    }
  }

  /** Normaliza um erro de admissão em {@link BtwAskError} localizado. */
  private admissionError(error: unknown): BtwAskError {
    if (error instanceof BtwAskError) return error
    const code = codeOf(error) ?? 'btw/internal'
    const hostMessage = isRecord(error) && typeof error['message'] === 'string' ? error['message'] : ''
    return new BtwAskError(code, describeError(code, hostMessage, this.deps.t), retryableOf(error))
  }

  /** Aborta o controller e descarta o handle atuais (idempotente). */
  private abortLive(): void {
    const controller = this.controller
    this.controller = undefined
    try {
      controller?.abort()
    } catch {
      /* AbortController nunca lança em `abort()`; defensivo */
    }
    const handle = this.handle
    this.handle = undefined
    try {
      handle?.dispose()
    } catch {
      /* disposer do handle não pode derrubar a store */
    }
  }

  /** `remote.cancel` best-effort (ACK atrasado depois de timeout/cancel). */
  private cancelLiveBestEffort(exchangeId: string): void {
    this.cancelRemote(exchangeId)
  }

  /** `remote.cancel` best-effort: a troca é abortada no Host, sem lançar. */
  private cancelRemote(exchangeId: string): void {
    try {
      const cancelled = this.deps.remote.cancel(this.sessionId, exchangeId)
      void cancelled.then(
        () => {},
        () => this.warnLine('cancel falhou'),
      )
    } catch {
      this.warnLine('cancel falhou')
    }
  }

  /** Emite um diagnóstico de 1 linha (nunca com a pergunta/sessão). */
  private warnLine(line: string): void {
    try {
      this.deps.warn?.(line)
    } catch {
      /* aviso nunca derruba o fluxo */
    }
  }

  /**
   * Consome o `watch` em segundo plano até o chunk terminal.
   * @param seq - geração do `ask`; chunks de geração antiga são descartados.
   * @param controller - sinal entregue ao handle; `cancel` o aborta.
   * @param exchangeId - troca aceita pelo Host.
   */
  private async pump(seq: number, controller: AbortController, exchangeId: string): Promise<void> {
    if (this.seq !== seq) return
    const handle = this.openWatch(exchangeId, controller, seq)
    if (handle === undefined) return
    this.handle = handle
    try {
      for await (const chunk of handle) {
        if (this.seq !== seq) return
        // R6: fechado no modo `none`, nada do stream é retido (nem o `done`).
        if (this.current.persistence === 'none' && this.current.visible !== true) {
          if (isTerminalChunk(chunk)) return
          continue
        }
        this.setView(this.afterChunk(reduceChunk(this.current, chunk), chunk))
        if (isTerminalChunk(chunk)) return
      }
      if (this.seq !== seq) return
      // Fim do stream SEM chunk terminal (F4-03): falha explícita, nunca
      // silêncio — `reason: 'stream-closed'` alimenta a UI e o retry manual.
      this.setView(this.errorView('btw/internal', this.deps.t('btw.error.interrupted'), undefined, 'stream-closed'))
    } catch (error) {
      if (this.seq !== seq) return
      const code = codeOf(error) ?? 'btw/internal'
      const hostMessage = isRecord(error) && typeof error['message'] === 'string' ? error['message'] : ''
      this.setView(this.errorView(code, describeError(code, hostMessage, this.deps.t)))
    } finally {
      try {
        handle.dispose()
      } catch {
        /* disposer idempotente */
      }
      if (this.handle === handle) this.handle = undefined
      if (this.controller === controller) this.controller = undefined
    }
  }

  /**
   * Snapshot de erro, preservando o texto parcial já recebido.
   * @param code - código estável.
   * @param message - mensagem localizada.
   * @param error - erro cru (para `retryable` do Remote).
   * @param reason - motivo estável quando conhecido no cliente (ex.: `stream-closed`).
   * @returns o snapshot de erro.
   */
  private errorView(code: string, message: string, error?: unknown, reason?: BtwFailureReason): BtwView {
    return {
      ...clearBanner(this.current),
      state: 'error',
      error: {
        code,
        message,
        ...(retryableOf(error) ? { retryable: true } : {}),
        ...(reason === undefined ? {} : { reason }),
      },
    }
  }

  /**
   * Abre o `watch` da troca, convertendo uma falha síncrona em estado `error`.
   * @param exchangeId - troca aceita pelo Host.
   * @param controller - sinal do stream (abortado pelo `cancel`).
   * @param seq - geração do `ask` dono do stream.
   * @returns o handle bruto, ou `undefined` quando já virou estado de erro.
   */
  private openWatch(
    exchangeId: string,
    controller: AbortController,
    seq: number,
  ): (AsyncIterable<BtwChunk> & { dispose(): void }) | undefined {
    try {
      return this.deps.remote.watch(this.sessionId, exchangeId, controller.signal)
    } catch (error) {
      if (this.seq !== seq) return undefined
      this.setView(this.errorView('btw/internal', this.deps.t('btw.error.interrupted'), error))
      return undefined
    }
  }
}

/** Raiz das stores: uma por `sessionId`, com `sweep` por catálogo de sessões. */
export class BtwStores {
  private readonly deps: BtwStoreDeps
  private readonly stores = new Map<string, BtwSessionStore>()
  private live: ReadonlySet<string> = new Set<string>()
  /** Desassina o catálogo `onScreen` (F2-06); `undefined` sem o hook. */
  private unsubscribeOnScreen: (() => void) | undefined

  /**
   * Cria a raiz das stores (nada é montado antes do primeiro `of`).
   * @param deps - dependências comuns de todas as stores.
   */
  constructor(deps: BtwStoreDeps) {
    this.deps = deps
    const onScreen = deps.onScreen
    if (onScreen !== undefined) {
      this.unsubscribeOnScreen = onScreen.subscribe(() => { this.applyOnScreen() })
    }
  }

  /** Aplica a política de saída de tela a TODAS as stores vivas. */
  private applyOnScreen(): void {
    const onScreen = this.deps.onScreen
    if (onScreen === undefined) return
    const screen = onScreen.getSnapshot()
    for (const store of [...this.stores.values()]) store.onScreenChanged(screen)
  }

  /**
   * Devolve (criando) a store da sessão.
   * @param sessionId - sessão-pai.
   * @returns a store estável daquela sessão.
   */
  of(sessionId: string): ThreadedBtwStore {
    const existing = this.stores.get(sessionId)
    if (existing !== undefined) return existing
    const created = new BtwSessionStore(sessionId, this.deps)
    this.stores.set(sessionId, created)
    return created
  }

  /**
   * Store existente, sem criar.
   * @param sessionId - sessão-pai.
   * @returns a store, ou `undefined`.
   */
  peek(sessionId: string): ThreadedBtwStore | undefined {
    return this.stores.get(sessionId)
  }

  /**
   * Descarta a store de uma sessão (abortando a troca em voo).
   * @param sessionId - sessão-pai.
   */
  dispose(sessionId: string): void {
    const store = this.stores.get(sessionId)
    if (store === undefined) return
    this.stores.delete(sessionId)
    store.dispose()
  }

  /**
   * Descarta só as stores cujo id estava no catálogo ANTERIOR e sumiu agora.
   *
   * Uma store de id nunca visto numa lista é MANTIDA: o catálogo pode estar
   * defasado e uma sessão recém-criada não pode ter o `ask` cancelado.
   * @param live - ids vivos agora (`sessions.list` com `phase === 'ready'`).
   * @returns os ids removidos (para limpar a face memoizada do slot).
   */
  sweep(live: ReadonlySet<string>): readonly string[] {
    const removed: string[] = []
    for (const sessionId of this.live) {
      if (live.has(sessionId)) continue
      const store = this.stores.get(sessionId)
      if (store === undefined) continue
      this.stores.delete(sessionId)
      store.dispose()
      removed.push(sessionId)
    }
    this.live = new Set(live)
    return removed
  }

  /** Descarta todas as stores (desmonte do plugin). */
  disposeAll(): void {
    const unsubscribe = this.unsubscribeOnScreen
    this.unsubscribeOnScreen = undefined
    if (unsubscribe !== undefined) {
      try {
        unsubscribe()
      } catch {
        /* desassinar um catálogo já descartado não pode derrubar o desmonte */
      }
    }
    const stores = [...this.stores.values()]
    this.stores.clear()
    this.live = new Set<string>()
    for (const store of stores) store.dispose()
  }
}
