/**
 * Banner de progresso/erro do cartão `/btw` — módulo PURO (F4-03, PASSO 5).
 *
 * Traduz o chunk `status`/`error` do fio em uma decisão de UI **testável sem
 * DOM**: tom (`info|warn|error`), chave de i18n + parâmetros, se o botão
 * "tentar de novo" aparece e qual `substate` de espera. O cartão e a store só
 * consomem este resultado; nada aqui toca React, DSH, rede ou timers.
 *
 * Regras:
 * - `status.retrying` usa `btw.status.retryingAfter` quando há `retryAfterMs`
 *   (a contagem "em N s" decai com o relógio injetado — `nowMs` × `startedAtMs`
 *   é o instante em que a espera começou) e `btw.status.retrying` quando não há;
 * - `status.waiting` conta os SEGUNDOS de silêncio (`elapsedMs`);
 * - `error` mostra a mensagem do motivo estável (`BtwFailureReason`, catálogo
 *   da F4-03) e só oferece retry quando `retryable === true` — "repetir à mão
 *   pode funcionar", nunca "já foi repetido";
 * - chunk desconhecido/malformado devolve `undefined` (nunca lança: o fio é
 *   dado não confiável e a união NÃO é para `switch` exaustivo).
 */

import type { BtwFailureReason, BtwStatusState } from '../shared/wire.ts'
import { BTW_FAILURE_REASONS, BTW_STATUS_STATES } from '../shared/wire.ts'
import { errorKeyOf, reasonKeyOf } from './locales.ts'
import type { BtwKey } from './locales.ts'

/** Tom visual do banner (`info` = espera normal, `warn` = retry, `error` = falha). */
export type BannerTone = 'info' | 'warn' | 'error'

/** Parâmetro de template aceito pelo `t` do namespace. */
export type BannerParam = string | number

/** Decisão de banner pronta para o cartão. */
export interface Banner {
  /** Tom visual. */
  readonly tone: BannerTone
  /** Chave de i18n do texto. */
  readonly messageKey: BtwKey
  /** Parâmetros do template (sempre números formatados aqui). */
  readonly params: Readonly<Record<string, BannerParam>>
  /** `true` somente quando `retryable` (mostra o botão "tentar de novo"). */
  readonly showRetry: boolean
  /** Subestado de espera em curso (`data-btw-substate`), se houver. */
  readonly substate?: BtwStatusState
}

/** `true` para objeto não-nulo. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Número finito ou `undefined`. */
function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Inteiro ≥ 1 ou `undefined`. */
function positiveInteger(value: unknown): number | undefined {
  const parsed = numberOf(value)
  if (parsed === undefined) return undefined
  const rounded = Math.trunc(parsed)
  return rounded >= 1 ? rounded : undefined
}

/** `true` quando o valor é um motivo do catálogo (dado não confiável). */
function isFailureReason(value: unknown): value is BtwFailureReason {
  return typeof value === 'string' && (BTW_FAILURE_REASONS as readonly string[]).includes(value)
}

/** `true` quando o valor é um estado do chunk `status`. */
function isStatusState(value: unknown): value is BtwStatusState {
  return typeof value === 'string' && (BTW_STATUS_STATES as readonly string[]).includes(value)
}

/**
 * Banner de um chunk `status` (retry/fila/espera).
 * @param chunk - chunk `status` cru (dado não confiável).
 * @param nowMs - relógio atual injetado (ms).
 * @param startedAtMs - instante em que a espera começou (ms).
 * @returns o banner, ou `undefined` para estado desconhecido.
 */
function statusBanner(
  chunk: Record<string, unknown>,
  nowMs: number,
  startedAtMs: number,
): Banner | undefined {
  const rawState = chunk['state']
  if (!isStatusState(rawState)) return undefined
  if (rawState === 'retrying') {
    const attempt = positiveInteger(chunk['attempt']) ?? 1
    const maxAttempts = positiveInteger(chunk['maxAttempts']) ?? attempt
    const retryAfterMs = numberOf(chunk['retryAfterMs'])
    const params: Record<string, BannerParam> = { n: attempt, max: maxAttempts }
    if (retryAfterMs !== undefined && retryAfterMs > 0) {
      // Contagem RESTANTE: a espera real é `retryAfterMs` e o relógio injetado
      // informa quanto dela já decorreu (`nowMs - startedAtMs`).
      const elapsed = Math.max(0, nowMs - startedAtMs)
      const remaining = Math.max(0, retryAfterMs - elapsed)
      params['seconds'] = Math.max(1, Math.ceil(remaining / 1000))
      return { tone: 'warn', messageKey: 'btw.status.retryingAfter', params, showRetry: false, substate: rawState }
    }
    return { tone: 'warn', messageKey: 'btw.status.retrying', params, showRetry: false, substate: rawState }
  }
  if (rawState === 'queued') {
    const position = positiveInteger(chunk['position']) ?? 1
    return {
      tone: 'info',
      messageKey: 'btw.status.queued',
      params: { position },
      showRetry: false,
      substate: rawState,
    }
  }
  const elapsedMs = numberOf(chunk['elapsedMs']) ?? 0
  return {
    tone: 'info',
    messageKey: 'btw.status.stalled',
    params: { seconds: Math.max(0, Math.round(elapsedMs / 1000)) },
    showRetry: false,
    substate: rawState,
  }
}

/**
 * Banner de um chunk `error` terminal: mensagem do motivo estável e botão de
 * retry só com `retryable`.
 * @param chunk - chunk `error` cru (dado não confiável).
 * @returns o banner de erro.
 */
function errorBanner(chunk: Record<string, unknown>): Banner {
  const reason = chunk['reason']
  const code = chunk['code']
  const messageKey = isFailureReason(reason)
    ? reasonKeyOf(reason)
    : errorKeyOf(typeof code === 'string' ? code : '')
  return {
    tone: 'error',
    messageKey,
    params: {},
    showRetry: chunk['retryable'] === true,
  }
}

/**
 * Decisão de banner para UM chunk do fio lateral.
 *
 * Chunks de conteúdo (`text-delta`/`reasoning-delta`), `done`, `accepted` e
 * `usage` devolvem `undefined` (o banner é limpo pelo consumidor); `error` vira
 * banner de erro; `status` vira banner de espera.
 * @param chunk - chunk cru do stream (dado não confiável).
 * @param nowMs - relógio atual injetado (padrão `0`).
 * @param startedAtMs - instante em que a espera corrente começou (padrão `0`).
 * @returns o banner, ou `undefined` quando não há nada a mostrar.
 */
export function bannerFor(chunk: unknown, nowMs = 0, startedAtMs = 0): Banner | undefined {
  if (!isRecord(chunk)) return undefined
  const kind = chunk['kind']
  if (kind === 'status') return statusBanner(chunk, nowMs, startedAtMs)
  if (kind === 'error') return errorBanner(chunk)
  return undefined
}
