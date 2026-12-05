/**
 * Estado do `/btw` no cliente — **puro, sem DSH** (F2-02, PASSO 4).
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
 */

import { BTW_STATES } from '../shared/wire.ts'
import type {
  BtwAskRequest,
  BtwChunk,
  BtwExchange,
  BtwPromoteReceipt,
  BtwStartResult,
  BtwStatus,
  BtwUsage,
} from '../shared/wire.ts'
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
}

/** Fonte observável no formato `HostObservable` que o slot do DSH consome. */
export interface BtwObservable<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

/** Resultado unário do Remote (estrutural: espelha o `RemoteResult` do DSH). */
export type BtwRemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }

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
  dispose(): void
}

/** View inicial: nada a mostrar e o cartão invisível (hero/sessão nova). */
export const INITIAL_VIEW: BtwView = {
  state: 'idle',
  visible: false,
  question: '',
  reasoning: '',
  text: '',
}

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
 * Aplica UM chunk ao snapshot, devolvendo um snapshot novo (puro).
 *
 * `kind` desconhecido, malformado ou não-objeto devolve a **MESMA referência**
 * (nunca `switch` exaustivo: a F4-03 acrescenta `status` sem quebrar isto).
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
        ...view,
        state: 'streaming',
        exchangeId,
        ...(typeof openTurn === 'boolean' ? { openTurn } : {}),
        ...(isRoute(route) ? { route } : {}),
      }
    }
    case 'reasoning-delta': {
      const text = chunk['text']
      return typeof text === 'string' ? { ...view, reasoning: view.reasoning + text } : view
    }
    case 'text-delta': {
      const text = chunk['text']
      return typeof text === 'string' ? { ...view, text: view.text + text } : view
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
        ...view,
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
      return { ...view, state: 'error', error: { code, message, ...(retryable ? { retryable } : {}) } }
    }
    default:
      return view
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
    this.setView({ ...INITIAL_VIEW, state: 'accepting', visible: true, question: text })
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
          this.setView({
            ...this.current,
            state: 'streaming',
            exchangeId: result.value.exchangeId,
            openTurn: result.value.openTurn,
            ...(isRoute(result.value.route) ? { route: result.value.route } : {}),
          })
          settle()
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
    if (state === 'accepting') {
      const pending = this.pending
      if (pending === undefined) return
      this.seq += 1
      this.pending = undefined
      pending.settle(new BtwAskError('btw/aborted', this.deps.t('btw.error.aborted')))
      this.abortLive()
      this.setView(pending.previous)
      return
    }
    if (state !== 'streaming' && state !== 'degraded') return
    const exchangeId = this.current.exchangeId
    this.seq += 1
    this.abortLive()
    this.setView({ ...this.current, state: 'idle', visible: true, cancelled: true })
    if (exchangeId !== undefined) this.cancelRemote(exchangeId)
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

  /** Mostra o cartão de novo (sem troca ⇒ cartão vazio). */
  reopen(): void {
    if (this.disposed) return
    this.setView({ ...this.current, visible: true })
  }

  /** Esconde o cartão; o stream continua (a view só muda de visibilidade). */
  hide(): void {
    if (this.disposed) return
    this.setView({ ...this.current, visible: false })
  }

  /** Cancela e descarta o estado local; `remote.clear` best-effort. */
  clear(): void {
    if (this.disposed) return
    this.cancel()
    this.seq += 1
    this.abortLive()
    this.setView(INITIAL_VIEW)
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
        this.setView(reduceChunk(this.current, chunk))
        if (isTerminalChunk(chunk)) return
      }
      if (this.seq !== seq) return
      this.setView(this.errorView('btw/internal', this.deps.t('btw.error.interrupted')))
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

  /** Snapshot de erro, preservando o texto parcial já recebido. */
  private errorView(code: string, message: string, error?: unknown): BtwView {
    return {
      ...this.current,
      state: 'error',
      error: { code, message, ...(retryableOf(error) ? { retryable: true } : {}) },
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
  of(sessionId: string): BtwStore {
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
  peek(sessionId: string): BtwStore | undefined {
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
