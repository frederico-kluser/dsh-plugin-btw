/**
 * Controlador da promoção `f` no cliente — **F3-05, PASSO 1**.
 *
 * Módulo **puro** (sem DSH, sem DOM, sem React, sem timers reais): traduz o
 * Remote `promote(sessionId, exchangeId)` da F3-04 em estado de UI por troca
 * (`idle → promoting → done | error → idle`), garante a **idempotência no
 * cliente** (duplo clique, `f f` e `f` + clique da MESMA troca compartilham uma
 * única chamada; promover outra troca depois é permitido) e concentra a tabela
 * `BtwPromoteReason → mensagem i18n · retryable · oculta o botão`.
 *
 * Regras:
 * - discriminação de erro SEMPRE por `code`/`details.reason` do Remote, nunca
 *   por `instanceof` (o DSH carrega cópias de módulo);
 * - o cliente **não** amplia permissões nem escolhe preset/modelo: a política
 *   do filho é do Host (R8); aqui só há UX;
 * - nenhuma mensagem do Host vaza para a tela fora de `{hint}` do erro
 *   genérico; nada de pergunta/sessão em estado de erro;
 * - `aborted` é **silencioso**: o estado volta a `idle` sem mensagem.
 *
 * O cartão consome {@link PromoteSnapshot} por um hook seletor
 * (`inject.hooks.promote`); o `mount.ts` cria UM controlador por sessão dentro
 * do ciclo de vida do `BtwStores.of(sessionId)` (nunca estado de módulo).
 */

import { BTW_PROMOTE_REASONS } from '../shared/errors.ts'
import type { BtwPromoteReason } from '../shared/errors.ts'

/**
 * Estado da promoção de UMA troca lateral.
 *
 * `done` carrega o recibo do Host (`{ childId, name }`); `error` carrega o
 * `reason` estável do F3-04 (ou `'unknown'` para falha de transporte) e a
 * mensagem crua do Host só para o `{hint}` do erro genérico.
 */
export type PromoteState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'promoting' }
  | { readonly kind: 'done'; readonly childId: string; readonly name: string }
  | {
    readonly kind: 'error'
    readonly reason: BtwPromoteReason | 'unknown'
    readonly retryable: boolean
    readonly hostMessage?: string
  }

/** Estado `idle` compartilhado (imutável: não aloca no caminho comum). */
export const PROMOTE_IDLE: PromoteState = Object.freeze({ kind: 'idle' })

/** Estado `promoting` compartilhado (transitório, imutável). */
const PROMOTE_PROMOTING: PromoteState = Object.freeze({ kind: 'promoting' })

/** Snapshot imutável dos estados de promoção de uma sessão (vazio por padrão). */
export interface PromoteSnapshot {
  /** Estado por `exchangeId`; trocas ausentes estão em `idle`. */
  readonly states: Readonly<Record<string, PromoteState>>
}

/** Snapshot vazio compartilhado (sessão sem promoções). */
export const EMPTY_PROMOTE_SNAPSHOT: PromoteSnapshot = Object.freeze({ states: Object.freeze({}) })

/** Recibo da promoção (mesma forma de `BtwPromoteReceipt` do fio). */
export interface PromoteReceiptLike {
  readonly childId: string
  readonly name: string
}

/**
 * Face ESTRUTURAL do erro do Remote: `RemoteError` do DSH
 * (`{ code, message, details }`) ou o objeto lançado por uma falha de
 * transporte. `details.reason` é o vocabulário do F3-04.
 */
export interface RemoteErrorLike {
  /** Código estável do fio (`btw/*`, `gateway/*`, …). */
  readonly code: string
  /** Mensagem do Host (só entra no `{hint}` do erro genérico). */
  readonly message?: string
  /** `true` quando repetir a operação faz sentido (campo de topo, defensivo). */
  readonly retryable?: boolean
  /** Detalhes tipados do Remote (F3-04): `retryable` + `reason`. */
  readonly details?: {
    readonly retryable?: boolean
    readonly reason?: string
  }
}

/** Resultado unário do Remote visto pelo controlador (espelha `RemoteResult`). */
export type RemoteResultLike<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: RemoteErrorLike }

/** Dependências do controlador (injetadas pelo `mount.ts`; puro nos testes). */
export interface PromoteControllerDeps {
  /**
   * Chama o Remote `promote(sessionId, exchangeId)` já ligado à sessão.
   * Resolve com o recibo ou com `{ ok: false, error }`; uma rejeição é tratada
   * como falha de transporte (`reason: 'unknown'`).
   */
  readonly call: (exchangeId: string) => Promise<RemoteResultLike<PromoteReceiptLike>>
  /** Re-hidrata o `status` (chamado quando o erro oculta o botão). */
  readonly refreshStatus: () => Promise<void>
}

/** Controlador da promoção de UMA sessão (idempotente por `exchangeId`). */
export interface PromoteController {
  /** Estado atual da troca (`idle` quando nunca promovida). */
  stateOf(exchangeId: string): PromoteState
  /**
   * Promove a troca. Idempotente: em `promoting` devolve a MESMA promessa; em
   * `done` devolve o estado sem chamar o Host.
   * @param exchangeId - troca lateral a promover.
   * @returns o estado estável resultante (`done`, `error` ou `idle`).
   */
  promote(exchangeId: string): Promise<PromoteState>
  /** Assina as mudanças de estado; devolve o desassinador. */
  subscribe(listener: () => void): () => void
  /**
   * Snapshot imutável de TODOS os estados da sessão (estável entre mudanças:
   * é o `getSnapshot` do hook seletor do cartão).
   * @returns o snapshot corrente.
   */
  snapshot(): PromoteSnapshot
}

/** Entrada da função pura {@link canPromote}. */
export interface CanPromoteInput {
  /** `status.promotion` do Host. */
  readonly promotion: 'available' | 'unavailable'
  /** A sessão em tela é de subagente (`session.subagent != null`). */
  readonly isSubagent: boolean
  /** A linha em foco é uma troca CONCLUÍDA (de `thread`, não a ao vivo). */
  readonly rowCommitted: boolean
  /** Estado atual da promoção daquela troca. */
  readonly state: PromoteState
}

/**
 * Decide se o botão/tecla de promoção existem para a linha em foco.
 *
 * Exige `status.promotion === 'available'`, sessão que não é de subagente,
 * troca concluída e nenhum erro que OCULTE o botão. Durante `promoting` e em
 * erros repetíveis o botão continua existindo (o cartão o desabilita ou oferece
 * "Tentar de novo"); após `done` ele some (já há subagente para a troca).
 * @param input - disponibilidade, sessão, linha e estado da troca.
 * @returns `true` quando a promoção pode ser oferecida.
 */
export function canPromote(input: CanPromoteInput): boolean {
  if (input.promotion !== 'available') return false
  if (input.isSubagent) return false
  if (!input.rowCommitted) return false
  if (input.state.kind === 'done') return false
  if (input.state.kind === 'error' && describePromoteError(input.state).hidesButton) return false
  return true
}

/** Entrada da função pura {@link describePromoteError}. */
export interface PromoteErrorLike {
  /** `details.reason` do Remote (vocabulário `BtwPromoteReason`). */
  readonly reason?: string
  /** `true` quando repetir a promoção faz sentido. */
  readonly retryable?: boolean
  /** Mensagem do Host (vai em `{hint}` SÓ no erro genérico). */
  readonly message?: string
}

/** Tradução de uma falha da promoção para a UI. */
export interface PromoteErrorDescription {
  /** Chave de i18n (`BtwKey`) da mensagem localizada. */
  readonly key: string
  /** `true` quando a UI oferece "Tentar de novo". */
  readonly retryable: boolean
  /** `true` quando o botão/tecla de promoção deixam de existir. */
  readonly hidesButton: boolean
  /** `true` para `aborted`: volta a `idle` sem mostrar nada. */
  readonly silent: boolean
}

/**
 * Mapeia a falha da promoção para a chave i18n, `retryable` e `hidesButton`.
 *
 * Tabela fixa da F3-05 (ROADMAP/PASSO 1): `no-delegation`/`promotion-disabled`
 * e `subagent-session` escondem o botão; `capacity-reached`, `draining`,
 * `closing`, `provider-changed` e `parent-running` são repetíveis; `aborted` é
 * silencioso; `model-unavailable`, `unexpected` e qualquer outro (inclusive
 * `gateway/*`) caem no erro genérico com o `retryable` do Host.
 * @param error - razão/retryable/mensagem da falha.
 * @returns a descrição pronta para o cartão.
 */
export function describePromoteError(error: PromoteErrorLike): PromoteErrorDescription {
  const reason = typeof error.reason === 'string' ? error.reason : undefined
  switch (reason) {
    case 'no-delegation':
    case 'promotion-disabled':
      return { key: 'btw.promote.unavailable', retryable: false, hidesButton: true, silent: false }
    case 'subagent-session':
      return { key: 'btw.error.subagent', retryable: false, hidesButton: true, silent: false }
    case 'depth-exceeded':
      return { key: 'btw.promote.error.depth', retryable: false, hidesButton: false, silent: false }
    case 'capacity-reached':
      return { key: 'btw.promote.error.capacity', retryable: true, hidesButton: false, silent: false }
    case 'draining':
    case 'closing':
    case 'provider-changed':
      return { key: 'btw.promote.error.busy', retryable: true, hidesButton: false, silent: false }
    case 'parent-running':
      return { key: 'btw.promote.error.parentRunning', retryable: true, hidesButton: false, silent: false }
    case 'persistence-unavailable':
      return { key: 'btw.promote.error.persistence', retryable: false, hidesButton: false, silent: false }
    case 'parent-not-live':
      return { key: 'btw.promote.error.notLive', retryable: false, hidesButton: false, silent: false }
    case 'exchange-not-found':
      return { key: 'btw.promote.error.notFound', retryable: false, hidesButton: false, silent: false }
    case 'aborted':
      return { key: 'btw.error.aborted', retryable: false, hidesButton: false, silent: true }
    default:
      // `model-unavailable`, `unexpected`, ausente e `gateway/*`: genérico com
      // o retryable do Host (a mensagem crua só entra em `{hint}`).
      return {
        key: 'btw.promote.error.generic',
        retryable: error.retryable === true,
        hidesButton: false,
        silent: false,
      }
  }
}

/**
 * Endereço `SessionTarget` do subagente promovido (F3-04: filho local e
 * `continuable`; `SubagentAddress` do DSH).
 */
export interface ContinuableAddress {
  readonly parentSessionId: string
  readonly childSessionId: string
  readonly mode: 'continuable'
}

/**
 * Monta o endereço exato esperado por `ctx.uiWorkspace.openSession`.
 * @param parentSessionId - sessão-pai dona da troca promovida.
 * @param childId - id durável da sessão-filha (recibo do Host).
 * @returns o `SubagentAddress` com `mode: 'continuable'`.
 */
export function continuableAddress(parentSessionId: string, childId: string): ContinuableAddress {
  return { parentSessionId, childSessionId: childId, mode: 'continuable' }
}

/** `true` para objeto não-nulo. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Vocabulário de `BtwPromoteReason` (mesma lista do Host). */
const REASONS: ReadonlySet<string> = new Set(BTW_PROMOTE_REASONS)

/**
 * Normaliza `details.reason` para o vocabulário tipado (`'unknown'` fora dele).
 * @param reason - razão crua do Remote.
 * @returns a razão tipada.
 */
function normalizeReason(reason: unknown): BtwPromoteReason | 'unknown' {
  return typeof reason === 'string' && REASONS.has(reason) ? (reason as BtwPromoteReason) : 'unknown'
}

/**
 * Extrai razão/retryable/mensagem de um erro (RemoteError, valor de
 * `details` ou qualquer objeto) sem lançar.
 * @param error - erro cru (qualquer `unknown`).
 * @returns os campos reconhecidos.
 */
function errorLikeOf(error: unknown): PromoteErrorLike {
  if (!isRecord(error)) return {}
  const result: { reason?: string; retryable?: boolean; message?: string } = {}
  const reason = error['reason']
  if (typeof reason === 'string') result.reason = reason
  const retryable = error['retryable']
  if (typeof retryable === 'boolean') result.retryable = retryable
  const message = error['message']
  if (typeof message === 'string') result.message = message
  const details = error['details']
  if (isRecord(details)) {
    const detailReason = details['reason']
    if (result.reason === undefined && typeof detailReason === 'string') result.reason = detailReason
    const detailRetryable = details['retryable']
    if (result.retryable === undefined && typeof detailRetryable === 'boolean') result.retryable = detailRetryable
  }
  return result
}

/**
 * Cria o controlador da promoção de UMA sessão.
 *
 * O mesmo `exchangeId` nunca dispara duas chamadas ao Host: a segunda chamada
 * concorrente recebe a MESMA promessa e uma chamada depois de `done` devolve o
 * estado sem tocar no Remote.
 * @param deps - `call` (Remote ligado à sessão) e `refreshStatus` (hidratação).
 * @returns o controlador pronto para a face do cartão.
 */
export function createPromoteController(deps: PromoteControllerDeps): PromoteController {
  /** Estado atual por troca. */
  const states = new Map<string, PromoteState>()
  /** Promessas em voo por troca (idempotência de `promoting`). */
  const inflight = new Map<string, Promise<PromoteState>>()
  /** Assinantes do hook seletor. */
  const listeners = new Set<() => void>()
  /** Snapshot imutável memoizado (identidade estável entre mudanças). */
  let snapshot: PromoteSnapshot = EMPTY_PROMOTE_SNAPSHOT

  const rebuildSnapshot = (): void => {
    const next: Record<string, PromoteState> = {}
    let count = 0
    for (const [exchangeId, state] of states) {
      if (state.kind === 'idle') continue
      next[exchangeId] = state
      count += 1
    }
    snapshot = count === 0 ? EMPTY_PROMOTE_SNAPSHOT : Object.freeze({ states: Object.freeze(next) })
  }

  const notify = (): void => {
    rebuildSnapshot()
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        /* um assinante quebrado não pode derrubar o controlador */
      }
    }
  }

  const stateOf = (exchangeId: string): PromoteState => states.get(exchangeId) ?? PROMOTE_IDLE

  /**
   * Fecha uma falha no estado de erro (ou volta a `idle` quando silenciosa).
   * @param exchangeId - troca promovida.
   * @param error - erro cru (RemoteError, rejeição ou recibo malformado).
   * @returns o estado estável resultante.
   */
  const settleError = (exchangeId: string, error: unknown): PromoteState => {
    const extracted = errorLikeOf(error)
    const description = describePromoteError(extracted)
    if (description.silent) {
      states.delete(exchangeId)
      notify()
      return PROMOTE_IDLE
    }
    const state: PromoteState = {
      kind: 'error',
      reason: normalizeReason(extracted.reason),
      retryable: description.retryable,
      ...(typeof extracted.message === 'string' && extracted.message !== ''
        ? { hostMessage: extracted.message }
        : {}),
    }
    states.set(exchangeId, state)
    notify()
    // Riscos do ROADMAP: `status.promotion` pode estar desatualizado (delegação
    // desligada depois). O erro oculta o botão e a UI re-hidrata a verdade.
    if (extracted.reason === 'no-delegation' || extracted.reason === 'promotion-disabled') {
      try {
        void Promise.resolve(deps.refreshStatus()).catch(() => {})
      } catch {
        /* a hidratação nunca pode derrubar o controlador */
      }
    }
    return state
  }

  /** Uma tentativa de promoção (a idempotência fica no `promote`). */
  const run = async (exchangeId: string): Promise<PromoteState> => {
    let result: RemoteResultLike<PromoteReceiptLike>
    try {
      result = await deps.call(exchangeId)
    } catch (error) {
      return settleError(exchangeId, error)
    }
    if (result.ok !== true) return settleError(exchangeId, result.error)
    const receipt = result.value
    if (!isRecord(receipt) || typeof receipt['childId'] !== 'string' || typeof receipt['name'] !== 'string') {
      return settleError(exchangeId, { details: { reason: 'unexpected', retryable: false } })
    }
    const done: PromoteState = { kind: 'done', childId: receipt['childId'], name: receipt['name'] }
    states.set(exchangeId, done)
    notify()
    return done
  }

  return {
    stateOf,
    promote(exchangeId: string): Promise<PromoteState> {
      if (typeof exchangeId !== 'string' || exchangeId === '') return Promise.resolve(PROMOTE_IDLE)
      const current = stateOf(exchangeId)
      if (current.kind === 'done') return Promise.resolve(current)
      if (current.kind === 'promoting') {
        const pending = inflight.get(exchangeId)
        if (pending !== undefined) return pending
        return Promise.resolve(current)
      }
      states.set(exchangeId, PROMOTE_PROMOTING)
      notify()
      const running = run(exchangeId)
      inflight.set(exchangeId, running)
      void running.finally(() => {
        if (inflight.get(exchangeId) === running) inflight.delete(exchangeId)
      })
      return running
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    snapshot(): PromoteSnapshot {
      return snapshot
    },
  }
}
