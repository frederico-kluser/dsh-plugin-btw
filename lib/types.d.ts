/**
 * Contratos de fio do `/btw` (ROADMAP §5.3) — somente JSON, para o transporte
 * Typert Remote. `sessionId` é SEMPRE parâmetro de topo (decisão Q14 da F2-01):
 * o Gateway deriva o recurso `session` da ACL a partir dele.
 *
 * Transporte `(b)` do ADR-02/F0-07: `start` unário (ACK) + `watch` em stream
 * (baseline + ao vivo) + `cancel` unário. O ACK é {@link BtwStartResult} e a
 * troca é retomável pelo `exchangeId` — o buffer vive no Host.
 */
/** Pedido de uma pergunta lateral. */
export interface BtwAskRequest {
    readonly question: string;
    readonly clientRequestId: string;
}
/** Rota efetivamente usada (herdada do pedido do pai). */
export interface BtwRoute {
    readonly provider: string;
    readonly model: string;
    readonly effort?: string;
}
/** Uso de tokens de uma troca lateral + derivados de cache/custo. */
export interface BtwUsage {
    readonly inputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
    readonly outputTokens: number;
    readonly cacheHitRatio: number | null;
    readonly costUsd: number | null;
}
/** Uma troca do fio lateral (pergunta + resposta). */
export interface BtwExchange {
    readonly id: string;
    readonly question: string;
    readonly answer: string;
    readonly reasoning?: string;
    readonly at: string;
    readonly usage?: BtwUsage;
    readonly degraded?: 'tool-call-attempt' | 'max-tokens';
    readonly openTurn: boolean;
}
/** Códigos de erro estáveis do serviço (usados pelo cliente e pelo Remote). */
export declare const BTW_ERROR_CODES: readonly ["btw/no-header", "btw/subagent-unsupported", "btw/busy", "btw/too-long", "btw/aborted", "btw/provider", "btw/invalid-request", "btw/compat", "btw/disabled", "btw/internal"];
/** Código de erro do serviço. */
export type BtwErrorCode = (typeof BTW_ERROR_CODES)[number];
/**
 * Motivo ESTÁVEL de uma falha do provedor (F4-03; catálogo do §5.3): é o rótulo
 * curto que a UI traduz (`btw.error.<motivo>`) e que o diagnóstico usa, sem
 * nunca carregar a mensagem crua do provedor. Um cliente NÃO pode tratar a
 * união como fechada: use `default`/fallback (`btw.error.unknown`) e ignore
 * motivos que não conhece — extensões futuras são aditivas.
 */
export declare const BTW_FAILURE_REASONS: readonly ["rate-limit", "quota", "overloaded", "gateway-timeout", "server-error", "timeout", "first-chunk-timeout", "network", "auth", "invalid-request", "context-window", "empty-response", "stream-closed", "http-error", "unknown"];
/** Motivo estável de uma falha do provedor. */
export type BtwFailureReason = (typeof BTW_FAILURE_REASONS)[number];
/** Estados do chunk `status` (indicador de fila/espera/retry; F4-03). */
export declare const BTW_STATUS_STATES: readonly ["retrying", "queued", "waiting"];
/** Estado do indicador de progresso do chunk `status`. */
export type BtwStatusState = (typeof BTW_STATUS_STATES)[number];
/**
 * Chunk `status` (F4-03): indicador NÃO terminal de retry/fila/espera.
 *
 * Contrato de leitura (não trate a união como exaustiva):
 * - `attempt` é o número da REPETIÇÃO, 1-based (a 1.ª repetição é `1`); o 1.º
 *   pedido não emite `status`;
 * - `maxAttempts` é o número de repetições EFETIVAS (`min(política, teto)`);
 * - `state: 'retrying'` usa `attempt`/`maxAttempts`/`retryAfterMs` (espera real
 *   em ms); `state: 'waiting'` usa `elapsedMs` (silêncio do provedor);
 *   `state: 'queued'` usa `position` (1-based) — hoje o Host NUNCA enfileira
 *   (recusa `btw/busy` na hora), então `queued` é reservado a extensões;
 * - `reason`/`httpStatus` são os mesmos do catálogo de falhas (`wire.ts`).
 */
export interface BtwStatusChunk {
    readonly kind: 'status';
    readonly state: BtwStatusState;
    /** Número da repetição (1 = 1.º retry); ausente em `queued`/`waiting`. */
    readonly attempt?: number;
    /** Repetições efetivas (teto próprio da F1-08 aplicado); ausente fora de `retrying`. */
    readonly maxAttempts?: number;
    /** Espera REAL decidida para a repetição, em ms. */
    readonly retryAfterMs?: number;
    /** Posição 1-based na fila (`queued`); reservado. */
    readonly position?: number;
    /** Silêncio observado até agora em ms (`waiting`). */
    readonly elapsedMs?: number;
    /** Motivo estável da falha que motivou a espera. */
    readonly reason?: BtwFailureReason;
    /** Status HTTP observado na falha que motivou a espera. */
    readonly httpStatus?: number;
}
/** Chunk do stream do `/btw` (Remote em modo `stream`). */
export type BtwChunk = {
    readonly kind: 'accepted';
    readonly exchangeId: string;
    readonly openTurn: boolean;
    readonly route: BtwRoute;
} | BtwStatusChunk | {
    readonly kind: 'reasoning-delta';
    readonly text: string;
} | {
    readonly kind: 'text-delta';
    readonly text: string;
} | {
    readonly kind: 'degraded';
    readonly reason: 'tool-call-attempt' | 'max-tokens';
} | {
    readonly kind: 'usage';
    readonly usage: BtwUsage;
} | {
    readonly kind: 'done';
    readonly exchange: BtwExchange;
} | {
    readonly kind: 'error';
    readonly code: BtwErrorCode;
    readonly message: string;
    readonly retryable: boolean;
    /** Motivo estável (F4-03); aditivo e opcional — um Host antigo não o envia. */
    readonly reason?: BtwFailureReason;
    /** Status HTTP observado, quando houver. */
    readonly httpStatus?: number;
    /** `Retry-After` do provedor em ms, quando a UI deve mostrá-lo. */
    readonly retryAfterMs?: number;
};
/** Estados da UI expostos em `data-btw-state` (barreira própria do E2E). */
export declare const BTW_STATES: readonly ["idle", "accepting", "streaming", "done", "error", "degraded"];
/** Estado da UI do cartão do `/btw`. */
export type BtwState = (typeof BTW_STATES)[number];
/** Tipos de chunk (ordem = contrato do stream). */
export declare const BTW_CHUNK_KINDS: readonly ["accepted", "status", "reasoning-delta", "text-delta", "degraded", "usage", "done", "error"];
/** Tipo de chunk do stream. */
export type BtwChunkKind = (typeof BTW_CHUNK_KINDS)[number];
/** Janela do fio lateral exposta no `status` (F3-01; consumida pela F3-03). */
export interface BtwHistoryInfo {
    /** Número máximo de trocas retidas por sessão (`config.history.maxExchanges`). */
    readonly max: number;
}
/**
 * Política por provedor observável no `status` (F4-02; aditiva e opcional).
 *
 * `toolChoice` é o estado do opt-in EXPERIMENTAL do `tool_choice: none` via
 * extensão de corpo do adaptador DeepSeek oficial (ADR-05/Q4): `off` = a
 * configuração está desligada; `active` = o campo é registrado e injetado
 * SOMENTE em pedidos com `purpose: 'btw'`; `unavailable` = o opt-in foi pedido
 * mas o registro de extensões do DSH não está montado (ou já tinha o campo) —
 * o pedido lateral continua sem o campo e sem lançar.
 */
export interface BtwProviderPolicyInfo {
    /** Estado do opt-in experimental (`off` | `active` | `unavailable`). */
    readonly toolChoice: 'off' | 'active' | 'unavailable';
}
/**
 * `delivery` da promoção exposta no `status` (F3-01; consumida pela F3-04/05).
 * Espelha `PROMOTION_DELIVERIES` de `src/shared/config.ts` — a igualdade é
 * verificada por atribuição em `src/host/remote.ts` (largura estreita).
 */
export type BtwPromotionDelivery = 'parent' | 'caller';
/**
 * Estado do serviço exposto pelo Remote `status` (JSON-only).
 *
 * `history` e `promotionDelivery` são **aditivos e opcionais** (F3-01): o Host
 * novo sempre os preenche; um cliente antigo os ignora e um Host antigo que
 * não os envia deixa o cliente assumir os padrões (`20` / `'parent'`).
 * `persistence` reflete o modo **efetivo** (`'memory'` quando o
 * `private-jsonl` degrada).
 */
export interface BtwStatus {
    readonly enabled: boolean;
    readonly compat: 'ok' | 'degraded';
    readonly busy: boolean;
    readonly persistence: 'memory' | 'none' | 'private-jsonl';
    readonly promotion: 'available' | 'unavailable';
    readonly history?: BtwHistoryInfo;
    readonly promotionDelivery?: BtwPromotionDelivery;
    /** Estado do opt-in de `tool_choice` por rota (F4-02; aditivo e opcional). */
    readonly providerPolicy?: BtwProviderPolicyInfo;
}
/** Recibo da promoção `f` (sessão-filha criada; F3-04). */
export interface BtwPromoteReceipt {
    readonly childId: string;
    readonly name: string;
}
/**
 * ACK do Remote `start` (transporte `(b)`): a troca abriu no Host e a rota foi
 * resolvida ANTES do primeiro token. Os demais chunks chegam pelo `watch`.
 */
export interface BtwStartResult {
    readonly exchangeId: string;
    readonly route: BtwRoute;
    readonly openTurn: boolean;
}
/** Namespace Cordis/Typert do serviço (`super(ctx, 'btw', { namespace: 'btw' })`). */
export declare const BTW_NAMESPACE: "btw";
/**
 * Métodos Remote do serviço no transporte `(b)` (ordem estável): `start`/`watch`
 * carregam a troca, `cancel` a aborta e os demais são o contrato do §5.3.
 */
export declare const BTW_REMOTE_METHODS: readonly ["start", "watch", "cancel", "list", "clear", "status", "promote"];
/** Nome de um método Remote do serviço. */
export type BtwRemoteMethod = (typeof BTW_REMOTE_METHODS)[number];
