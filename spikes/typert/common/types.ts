/**
 * Contratos de fio do spike F0-07.
 *
 * A primeira metade é cópia VERBATIM de `src/shared/wire.ts` (ROADMAP §5.3);
 * a segunda traz os tipos nomeados da F2-01 (Q14) e os tipos SÓ do spike
 * (probe/medições). Tudo aqui é JSON-only: é o que o gerador Typert precisa
 * para emitir codecs e o que o Gateway valida no fio.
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

// --- tipos nomeados da F2-01 (Q14: o 1º parâmetro é sessionId: string) -------

/** Estado do serviço exposto pelo Remote `status`. */
export interface BtwStatus {
  readonly enabled: boolean
  readonly compat: 'ok' | 'degraded'
  readonly busy: boolean
  readonly persistence: 'memory' | 'none' | 'private-jsonl'
  readonly promotion: 'available' | 'unavailable'
}

/** Recibo da promoção `f` (sessão-filha criada). */
export interface BtwPromoteReceipt {
  readonly childId: string
  readonly name: string
}

/** Detalhes tipados dos erros `btw/busy` e `btw/invalid-request`. */
export interface BtwErrorDetails {
  readonly retryable: boolean
  readonly reason?: string
}

// --- tipos SÓ do spike (probe e medições) -----------------------------------

/** Amostra de `signal.aborted` após o término NORMAL de uma chamada. */
export interface ProbeSample {
  readonly t0: boolean
  readonly t100: boolean
  readonly t1000: boolean
}

/**
 * Uma chamada instrumentada no Host (probe do spike). Mutável no Host até a
 * amostra final; o probe devolve uma cópia JSON-only.
 */
export interface ProbeCall {
  id: string
  method: string
  /** Date.now() na entrada do método (primeiro `next()` em métodos stream). */
  openedAt: number
  /** Date.now() no `finally`; 0 = ainda não executou. */
  finallyRanAt: number
  /** Date.now() do evento `abort` do signal; 0 = signal nunca abortou. */
  signalAbortedAt: number
  /** Quantos valores o método produziu. */
  chunks: number
  /** Término normal (não abortado e sem exceção). */
  normalEnd: boolean
  /** Amostra pós-término normal, `null` antes de 1000 ms. */
  afterDone: ProbeSample | null
}

/** Um endpoint e se ele está registrado no descritor *strict* do registry. */
export interface ProbeEndpoint {
  readonly endpoint: string
  readonly strict: boolean
}

/** Resultado do Remote de diagnóstico `btw/spikeProbe`. */
export interface ProbeLog {
  readonly calls: readonly ProbeCall[]
  readonly strictRegistered: readonly ProbeEndpoint[]
  /** Exchanges com buffer em memória ainda vivos no Host. */
  readonly liveExchanges: readonly string[]
  readonly ts: number
}

/** Um tick do stream `spikeWatch` (buffer em memória do Host). */
export interface SpikeTick {
  readonly seq: number
  readonly text: string
  readonly at: number
}

/** Item entregue por `spikeWatch`: baseline do buffer ou tick ao vivo. */
export interface SpikeWatchItem {
  readonly kind: 'baseline' | 'live'
  /** baseline: último seq já bufferizado (-1 = vazio); live: seq do tick. */
  readonly seq: number
  /** baseline: quantos ticks o buffer tem no momento da abertura. */
  readonly count: number
  readonly at: number
}

/** Resposta do `spikeStart` (padrão (b): início unário + watch). */
export interface SpikeStartResult {
  readonly exchangeId: string
}

/** Resposta do `spikeUnary` (Q13: o Gateway aborta o signal ao concluir?). */
export interface SpikeUnaryResult {
  readonly ok: true
}
