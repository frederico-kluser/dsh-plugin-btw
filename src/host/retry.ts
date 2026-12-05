/**
 * Retry próprio e mapeamento TOTAL de falhas do `/btw` (ROADMAP F1-08, PASSO 3;
 * requisitos N8/P1; ADR-03/05; RC-05).
 *
 * Por que retry próprio: o `dsh-llm-retry` só atua no ponto de extensão
 * `agent/request-error` do *loop* do agente — uma chamada avulsa (`purpose:
 * 'btw'`) não passa por ele e gravaria `llm/retry` na sessão-pai (RC-05, G7).
 * Este módulo implementa a MESMA fórmula de atraso do `llm-retry`
 * (`packages/llm/llm-retry/src/index.ts`): `exp = min(initial·2^(n-1), max)`,
 * `jitter = 1 − j + 2·j·random()`, `delay = min(exp·jitter, max)`, e honra
 * `providerRetryAfterMs` (429 = concorrência/QPS por conta).
 *
 * Regras duras:
 * - **ALLOWLIST**: só os 6 códigos de {@link SIDE_TRANSIENT_CODES} podem ser
 *   retentados automaticamente, e só se a política do provedor também os listar
 *   (modo `always` dispensa a lista, mas não o teto);
 * - **teto próprio** {@link SIDE_RETRY_CEILING} = 3 (não é config de usuário:
 *   `maxRetries` da política é limitado a ele — evita tempestade de retries);
 * - **nunca** retenta depois do 1.º delta de conteúdo (`contentEmitted`) nem
 *   depois de abort/exaustão — retry pós-conteúdo duplicaria texto na UI;
 * - {@link classifyFailure} mapeia TODO `LlmFailure.code` (e `HTTP_4xx`/
 *   `HTTP_5xx`) para `BtwErrorCode` + `retryable` + mensagem acionável de UMA
 *   linha (≤ 200 chars, sem `cause`/stack; texto do provedor só por `oneLine`).
 *   Código novo/desconhecido cai em `btw/internal`; o teste de *drift* compara
 *   {@link CLASSIFIED_CODES} com `LLM_FAILURE_CODES` do checkout e falha
 *   nomeando o código novo (ele ganha uma linha explícita na tabela).
 *
 * Módulo puro: sem DSH, rede, sessão ou `await` (o `Scheduler` injetado dorme).
 */

import { oneLine } from '../shared/errors.ts'
import type { BtwErrorCode } from '../shared/wire.ts'

/**
 * Teto próprio de retentativas (1 tentativa + até 3 retries = 4 chamadas no
 * pior caso). Constante nomeada ÚNICA: se a F3-06 trouxer `limits.maxRetries`,
 * este é o valor padrão a usar (nota do ROADMAP F1-08).
 */
export const SIDE_RETRY_CEILING = 3

/**
 * ALLOWLIST de códigos retentáveis automaticamente (transitórios). Um código
 * fora daqui NUNCA é retentado, mesmo que a política do provedor o liste.
 */
export const SIDE_TRANSIENT_CODES = [
  'RATE_LIMIT',
  'SERVER',
  'TIMEOUT',
  'TRANSPORT',
  'STREAM_CLOSED',
  'EMPTY_RESPONSE',
] as const

/** Um dos códigos da ALLOWLIST. */
export type SideTransientCode = (typeof SIDE_TRANSIENT_CODES)[number]

/** Falha crua observada numa tentativa (`LlmFailure`/`LlmError` por duck typing). */
export interface FailureLike {
  /** Código cru (`LlmFailure.code` ou interno, ex.: `btw/internal`). */
  readonly code: string
  /** Mensagem crua do provedor/interno. */
  readonly message: string
  /** Status HTTP quando o adaptador o carrega. */
  readonly status?: number
  /** `Retry-After` do provedor em ms (429/503), quando houver. */
  readonly providerRetryAfterMs?: number
}

/** Visão estrutural de `PreparedLlmCall.retryPolicy` (sem importar o DSH). */
export interface RetryPolicyLike {
  /** `normal` = só `retryableCodes`; `always` = qualquer código (teto local). */
  readonly mode: 'normal' | 'always'
  /** Máximo de retentativas locais (modo `normal`); limitado ao teto próprio. */
  readonly maxRetries?: number
  /** Códigos elegíveis (modo `normal`). */
  readonly retryableCodes?: readonly string[]
  /** Atraso inicial do *backoff* exponencial (ms). */
  readonly initialDelayMs: number
  /** Teto de qualquer atraso local (ms). */
  readonly maxDelayMs: number
  /** Fração de *jitter* simétrico (0..1). */
  readonly jitterRatio: number
}

/** Motivos de recusa do retry (observáveis em teste e diagnóstico). */
export type RetryReason =
  | 'non-retryable'
  | 'exhausted'
  | 'content-emitted'
  | 'aborted'
  | 'retry-after-exceeds-max'

/** Decisão de retry: atraso em ms ou motivo do não-retry. */
export type RetryVerdict =
  | { readonly retry: true; readonly delayMs: number }
  | { readonly retry: false; readonly reason: RetryReason }

/** Falha classificada para o fio lateral. */
export interface ClassifiedFailure {
  /** Código estável do fio. */
  readonly code: BtwErrorCode
  /** `true` quando retentar À MÃO faz sentido (o auto-retry usa a ALLOWLIST). */
  readonly retryable: boolean
  /** Mensagem acionável de UMA linha (≤ 200 chars). */
  readonly message: string
}

/** Grupo de credencial: ausente ou recusada (definitivo, sem retry). */
const AUTH_CODES = [
  'AUTH',
  'MISSING_CREDENTIAL',
  'INVALID_CREDENTIAL',
  'ACCOUNT_SIGN_IN_REQUIRED',
  'ACCOUNT_TOKEN_INVALID',
  'CLIENT_UPGRADE_REQUIRED',
] as const

/** Grupo de saldo/cota esgotados (definitivo, sem retry — 402 é definitivo). */
const QUOTA_CODES = ['QUOTA', 'ACCOUNT_QUOTA'] as const

/** Transitórios do provedor: `retryable` manual; auto-retry só se `SIDE_TRANSIENT_CODES`. */
const TRANSIENT_PROVIDER_CODES = [
  'SERVER',
  'TIMEOUT',
  'TRANSPORT',
  'STREAM_CLOSED',
  'EMPTY_RESPONSE',
  'MALFORMED_RESPONSE',
  'INVALID_RESPONSE',
  'INVALID_TOOL_ARGUMENTS',
] as const

/** Entrada grande demais para a janela/limite do modelo. */
const TOO_LONG_CODES = ['CONTEXT_WINDOW_EXCEEDED', 'IMAGE_OFFLOAD_REQUIRED'] as const

/** Pedido inválido/recusado pelo provedor (definitivo). */
const INVALID_REQUEST_CODES = [
  'INVALID_REQUEST',
  'MODEL_UNSUPPORTED',
  'UNKNOWN_MODEL',
  'CONTENT_REFUSED',
  'INVALID_CONFIG',
  'UNSUPPORTED_CONTENT',
  'UNSUPPORTED_OPTION',
  'UNSUPPORTED_REASONING_EFFORT',
  'INVALID_MODEL_CONTEXT',
  'INVALID_MODEL_INFO',
  'INVALID_MODEL_MAX_TOKENS',
  'INVALID_MODEL_REASONING',
  'REQUEST_EXTENSION',
  'REQUEST_HEADERS',
] as const

/** Provedor/adaptador/descoberta indisponível ou mal configurado (definitivo). */
const PROVIDER_UNAVAILABLE_CODES = [
  'NO_ADAPTER',
  'INVALID_ADAPTER',
  'DUPLICATE_ADAPTER',
  'REGISTRATION_DISPOSED',
  'DISCOVERY_FAILED',
  'DISCOVERY_UNSUPPORTED',
  'NO_DISCOVERY',
  'NO_CREDENTIAL_STORE',
  'INVALID_CATALOG',
  'INVALID_DIRECTORY',
  'INVALID_DISCOVERY',
  'DUPLICATE_DIRECTORY',
  'DUPLICATE_DISCOVERY',
  'PI_AI_ERROR',
  'FILES_API',
] as const

/** Falhas internas do harness/plugin (definitivo; bug ou estado inconsistente). */
const INTERNAL_CODES = [
  'INVALID_PREPARED_CALL',
  'INVALID_REPLAY_STATE',
  'MODEL_SWITCH_COMPACTION_FAILED',
  'UNSTORABLE_PROVIDER_ID',
  'UNKNOWN',
] as const

/**
 * Todo código com regra EXPLÍCITA em {@link classifyFailure} (os padrões
 * `HTTP_4xx`/`HTTP_5xx` são tratados à parte, por prefixo, e o desconhecido cai
 * em `btw/internal`). O teste de *drift* compara esta lista com
 * `LLM_FAILURE_CODES` do checkout do DSH.
 */
export const CLASSIFIED_CODES: readonly string[] = Object.freeze([
  'ABORTED',
  'RATE_LIMIT',
  ...AUTH_CODES,
  ...QUOTA_CODES,
  ...TRANSIENT_PROVIDER_CODES,
  ...TOO_LONG_CODES,
  ...INVALID_REQUEST_CODES,
  ...PROVIDER_UNAVAILABLE_CODES,
  ...INTERNAL_CODES,
])

/** Conjuntos derivados das listas (classificação O(1), sem `switch`). */
const AUTH_SET: ReadonlySet<string> = new Set(AUTH_CODES)
const QUOTA_SET: ReadonlySet<string> = new Set(QUOTA_CODES)
const TRANSIENT_PROVIDER_SET: ReadonlySet<string> = new Set(TRANSIENT_PROVIDER_CODES)
const TOO_LONG_SET: ReadonlySet<string> = new Set(TOO_LONG_CODES)
const INVALID_REQUEST_SET: ReadonlySet<string> = new Set(INVALID_REQUEST_CODES)
const PROVIDER_UNAVAILABLE_SET: ReadonlySet<string> = new Set(PROVIDER_UNAVAILABLE_CODES)
const SIDE_TRANSIENT_SET: ReadonlySet<string> = new Set(SIDE_TRANSIENT_CODES)
/** `HTTP_4xx` / `HTTP_5xx` (códigos sintéticos de status do adaptador). */
const HTTP_CLIENT_ERROR = /^HTTP_4\d\d$/
const HTTP_SERVER_ERROR = /^HTTP_5\d\d$/

/** Mensagem curta do provedor (1 linha, sem stack) — só onde o template a pede. */
function shortProviderMessage(failure: FailureLike): string {
  const raw = typeof failure.message === 'string' ? failure.message : ''
  return oneLine(raw, 120)
}

/**
 * Mapeia a falha crua para o fio (tabela do ROADMAP F1-08, PASSO 3): código,
 * `retryable` (retentar à mão faz sentido?) e mensagem pt-BR de UMA linha.
 * @param failure - falha crua da tentativa.
 * @returns a classificação pronta para `errorChunk`.
 */
export function classifyFailure(failure: FailureLike): ClassifiedFailure {
  const code = typeof failure.code === 'string' && failure.code !== '' ? failure.code : 'UNKNOWN'

  if (code === 'ABORTED') return { code: 'btw/aborted', retryable: false, message: 'Pergunta cancelada.' }
  if (AUTH_SET.has(code)) {
    return {
      code: 'btw/provider',
      retryable: false,
      message: `Credencial ausente ou recusada (${code}); configure a chave na página de modelos.`,
    }
  }
  if (QUOTA_SET.has(code)) {
    return {
      code: 'btw/provider',
      retryable: false,
      message: `Saldo ou cota esgotados (${code}); recarregue e tente de novo.`,
    }
  }
  if (code === 'RATE_LIMIT') {
    return {
      code: 'btw/provider',
      retryable: true,
      message: 'Limite de requisições/concorrência do provedor (429); aguarde e tente de novo.',
    }
  }
  // ⚑ F4-03: `HTTP_408` é o único 4xx TRANSITÓRIO (a F1-08 tratava todo
  // `HTTP_4xx` como pedido inválido): timeout do cliente/gateway, retentável.
  if (code === 'HTTP_408') {
    return {
      code: 'btw/provider',
      retryable: true,
      message: 'O provedor não respondeu a tempo (408); tente de novo.',
    }
  }
  // F4-03: código INTERNO do relógio de 1.º chunk (`FirstChunkTimeoutError`).
  // Falha de provedor (não é bug do plugin) e o retry MANUAL faz sentido; o
  // laço não retenta automaticamente porque o código não está na ALLOWLIST.
  if (code === 'FIRST_CHUNK_TIMEOUT') {
    return {
      code: 'btw/provider',
      retryable: true,
      message: 'O provedor não enviou o primeiro trecho de conteúdo a tempo; tente de novo.',
    }
  }
  if (TRANSIENT_PROVIDER_SET.has(code) || HTTP_SERVER_ERROR.test(code)) {
    return {
      code: 'btw/provider',
      retryable: true,
      message: `O provedor falhou ou está indisponível (${code}); tente de novo.`,
    }
  }
  if (TOO_LONG_SET.has(code)) {
    return {
      code: 'btw/too-long',
      retryable: false,
      message: 'O contexto excede a janela do modelo; compacte a conversa ou abra outra.',
    }
  }
  if (INVALID_REQUEST_SET.has(code) || HTTP_CLIENT_ERROR.test(code)) {
    const detail = shortProviderMessage(failure)
    return {
      code: 'btw/invalid-request',
      retryable: false,
      message: detail === ''
        ? `Pedido recusado pelo provedor (${code}).`
        : `Pedido recusado pelo provedor (${code}): ${detail}`,
    }
  }
  if (PROVIDER_UNAVAILABLE_SET.has(code)) {
    return {
      code: 'btw/provider',
      retryable: false,
      message: `Provedor ou adaptador de modelo indisponível/mal configurado para a rota atual (${code}).`,
    }
  }
  // Grupo interno EXPLÍCITO e qualquer código novo/desconhecido (o drift test
  // avisa quando um código do DSH chega aqui sem regra própria).
  const detail = shortProviderMessage(failure)
  return {
    code: 'btw/internal',
    retryable: false,
    message: detail === ''
      ? `Falha interna inesperada (${code}).`
      : `Falha interna inesperada (${code}): ${detail}`,
  }
}

/**
 * Atraso local do `llm-retry` para a retentativa `retry` (1-based).
 * @param policy - política resolvida do provedor.
 * @param retry - número da retentativa que vai acontecer (1 = primeiro retry).
 * @param random - amostra em `[0, 1)` para o *jitter* simétrico.
 * @returns o atraso em ms (fórmula idêntica ao `dsh-llm-retry`).
 */
function localDelayMs(policy: RetryPolicyLike, retry: number, random: () => number): number {
  const exponent = Math.min(retry - 1, 1024)
  const exponential = Math.min(policy.initialDelayMs * 2 ** exponent, policy.maxDelayMs)
  const jitter = 1 - policy.jitterRatio + 2 * policy.jitterRatio * random()
  return Math.min(exponential * jitter, policy.maxDelayMs)
}

/**
 * Número de repetições EFETIVAS autorizadas pela política, já limitado ao teto
 * próprio {@link SIDE_RETRY_CEILING}. É a fonte ÚNICA de `maxAttempts` do chunk
 * `status` (F4-03) e da decisão de {@link decideRetry} — modo `always` também
 * respeita o teto (não existe 2.º teto nem config `resilience.maxRetriesCap`).
 * @param policy - política resolvida do provedor.
 * @returns o teto de repetições (inteiro ≥ 0).
 */
export function retryAllowance(policy: RetryPolicyLike): number {
  return policy.mode === 'always'
    ? SIDE_RETRY_CEILING
    : Math.min(policy.maxRetries ?? 0, SIDE_RETRY_CEILING)
}

/**
 * Decide se a tentativa falha pode ser repetida automaticamente, nesta ordem:
 * abortado ⇒ não; conteúdo já emitido ⇒ não; fora da ALLOWLIST (ou fora de
 * `retryableCodes` no modo `normal`) ⇒ não; retries esgotados (teto próprio)
 * ⇒ não; `providerRetryAfterMs` (finito > 0) vence a fórmula — se exceder
 * `maxDelayMs`, modo `normal` não retenta e `always` usa o atraso local.
 * @param input - falha, retries já feitos, política, conteúdo emitido, abort e PRNG.
 * @returns a decisão (atraso em ms ou motivo).
 */
export function decideRetry(input: {
  readonly failure: FailureLike
  readonly retriesDone: number
  readonly policy: RetryPolicyLike
  readonly contentEmitted: boolean
  readonly aborted: boolean
  readonly random: () => number
}): RetryVerdict {
  if (input.aborted) return { retry: false, reason: 'aborted' }
  if (input.contentEmitted) return { retry: false, reason: 'content-emitted' }
  const { failure, policy } = input
  const code = failure.code
  if (!SIDE_TRANSIENT_SET.has(code)) return { retry: false, reason: 'non-retryable' }
  if (policy.mode === 'normal' && !(policy.retryableCodes ?? []).includes(code)) {
    return { retry: false, reason: 'non-retryable' }
  }
  const allowance = retryAllowance(policy)
  if (input.retriesDone >= allowance) return { retry: false, reason: 'exhausted' }

  const requestedDelay = failure.providerRetryAfterMs
  if (requestedDelay !== undefined && Number.isFinite(requestedDelay) && requestedDelay > 0) {
    if (requestedDelay > policy.maxDelayMs) {
      if (policy.mode === 'normal') return { retry: false, reason: 'retry-after-exceeds-max' }
      return { retry: true, delayMs: localDelayMs(policy, input.retriesDone + 1, input.random) }
    }
    return { retry: true, delayMs: requestedDelay }
  }
  return { retry: true, delayMs: localDelayMs(policy, input.retriesDone + 1, input.random) }
}
