/**
 * Contratos de fio do `/btw` (ROADMAP §5.3) — somente JSON, para o transporte
 * Typert Remote. `sessionId` é SEMPRE parâmetro de topo (decisão Q14 da F2-01):
 * o Gateway deriva o recurso `session` da ACL a partir dele.
 */

/** Pedido de uma pergunta lateral. */
export interface BtwAskRequest {
  readonly question: string
  readonly clientRequestId: string
}

/** Rota efetivamente usada (herdada do pedido do pai). */
export interface BtwRoute {
  readonly provider: string
  readonly model: string
  readonly effort?: string
}

/** Uso de tokens de uma troca lateral + derivados de cache/custo. */
export interface BtwUsage {
  readonly inputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly outputTokens: number
  readonly cacheHitRatio: number | null
  readonly costUsd: number | null
}

/** Uma troca do fio lateral (pergunta + resposta). */
export interface BtwExchange {
  readonly id: string
  readonly question: string
  readonly answer: string
  readonly reasoning?: string
  readonly at: string
  readonly usage?: BtwUsage
  readonly degraded?: 'tool-call-attempt' | 'max-tokens'
  readonly openTurn: boolean
}

/** Códigos de erro estáveis do serviço (usados pelo cliente e pelo Remote). */
export const BTW_ERROR_CODES = [
  'btw/no-header',
  'btw/subagent-unsupported',
  'btw/busy',
  'btw/too-long',
  'btw/aborted',
  'btw/provider',
  'btw/invalid-request',
  'btw/compat',
  'btw/disabled',
  'btw/internal',
] as const

/** Código de erro do serviço. */
export type BtwErrorCode = (typeof BTW_ERROR_CODES)[number]

/** Chunk do stream do `/btw` (Remote em modo `stream`). */
export type BtwChunk =
  | { readonly kind: 'accepted'; readonly exchangeId: string; readonly openTurn: boolean; readonly route: BtwRoute }
  | { readonly kind: 'reasoning-delta'; readonly text: string }
  | { readonly kind: 'text-delta'; readonly text: string }
  | { readonly kind: 'degraded'; readonly reason: 'tool-call-attempt' | 'max-tokens' }
  | { readonly kind: 'usage'; readonly usage: BtwUsage }
  | { readonly kind: 'done'; readonly exchange: BtwExchange }
  | { readonly kind: 'error'; readonly code: BtwErrorCode; readonly message: string; readonly retryable: boolean }

/** Estados da UI expostos em `data-btw-state` (barreira própria do E2E). */
export const BTW_STATES = ['idle', 'accepting', 'streaming', 'done', 'error', 'degraded'] as const

/** Estado da UI do cartão do `/btw`. */
export type BtwState = (typeof BTW_STATES)[number]

/** Tipos de chunk (ordem = contrato do stream). */
export const BTW_CHUNK_KINDS = [
  'accepted',
  'reasoning-delta',
  'text-delta',
  'degraded',
  'usage',
  'done',
  'error',
] as const

/** Tipo de chunk do stream. */
export type BtwChunkKind = (typeof BTW_CHUNK_KINDS)[number]
