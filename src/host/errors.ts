/**
 * Catálogo de falhas, saneamento de mensagens do provedor e relógio de espera
 * do `/btw` (ROADMAP F4-03, PASSO 2; requisitos N8; lição do dsh-TUI #1631:
 * falha silenciosa).
 *
 * Este módulo É PURO: sem DSH, rede, sessão, `await` de I/O ou timers globais —
 * recebe o {@link Scheduler} injetado (`FakeClock` nos testes). Ele:
 *
 * - {@link describeFailure} ESTENDE o `classifyFailure` da F1-08: `code`,
 *   `retryable` e `message` vêm SEMPRE de lá (a tabela da F1-08 é a fonte única)
 *   e aqui só se ACRESCENTA `reason` (motivo estável de
 *   {@link BtwFailureReason}), `httpStatus?` e `retryAfterMs?`;
 * - {@link sanitizeProviderMessage} garante que NENHUMA mensagem de erro carrega
 *   segredo do provedor (`sk-…`, `Bearer …`, `token=…` em query) — toda
 *   `message`/`detail` da UI passa por aqui (N5/G3);
 * - {@link statusChunk} monta o chunk `status` (retry/fila/espera) e
 *   {@link withStallTicks} é o relógio próprio que detecta SILÊNCIO do provedor
 *   (o *idle timeout* do adaptador é zerado pelos comentários keep-alive do SSE;
 *   `web-research.md` §4.5): emite `tick` (1.º em `stalledNoticeMs`, depois a
 *   cada `stalledRepeatMs`) SOMENTE até o 1.º chunk de conteúdo e `timeout` em
 *   `firstChunkTimeoutMs` (0 = desligado). A MESMA promessa de `next()` fica
 *   pendente entre ticks (nunca se chama `next()` de novo antes de resolver) e
 *   o `finally` limpa timers e chama `source.return()`.
 */

import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { oneLine } from '../shared/errors.ts'
import type { BtwErrorCode, BtwFailureReason, BtwStatusChunk, BtwStatusState } from '../shared/wire.ts'
import { classifyFailure } from './retry.ts'
import type { FailureLike } from './retry.ts'
import type { Scheduler } from './watchdog.ts'

/** Falha crua aceita por {@link describeFailure} (subconjunto de `FailureLike`). */
export type FailureInput = FailureLike

/** Falha classificada COM o motivo estável e os fatos de transporte (F4-03). */
export interface DescribedFailure {
  /** Código estável do fio (SEMPRE vindo de `classifyFailure`). */
  readonly code: BtwErrorCode
  /** Motivo estável do catálogo (`BtwFailureReason`); ausente só em `ABORTED`. */
  readonly reason?: BtwFailureReason
  /** `true` quando repetir à mão pode funcionar (SEMPRE vindo de `classifyFailure`). */
  readonly retryable: boolean
  /** Status HTTP observado (do adaptador ou derivado de `HTTP_<status>`). */
  readonly httpStatus?: number
  /** `Retry-After` do provedor em ms, quando positivo e finito. */
  readonly retryAfterMs?: number
  /** Mensagem acionável de UMA linha, já saneada (sem segredo/quebra). */
  readonly message: string
}

/** Código interno do estouro do relógio de 1.º chunk (não é código do DSH). */
export const FIRST_CHUNK_TIMEOUT_CODE = 'FIRST_CHUNK_TIMEOUT'

/** Mensagem do terminal `first-chunk-timeout` (linha única, sem segredo). */
const FIRST_CHUNK_TIMEOUT_MESSAGE = 'the provider did not send the first content chunk in time'

/**
 * Erro do relógio de 1.º chunk: o provedor ficou em silêncio além de
 * `resilience.firstChunkTimeoutMs`. NUNCA é retentado automaticamente no laço
 * (repetir só reenfileiraria a mesma espera) — mas `retryable` do fio é `true`
 * (tentar à mão faz sentido).
 */
export class FirstChunkTimeoutError extends Error {
  /** Código estável reconhecido por {@link describeFailure}. */
  readonly code: string

  /**
   * @param elapsedMs - silêncio observado até o estouro (ms).
   */
  constructor(elapsedMs?: number) {
    super(elapsedMs === undefined
      ? FIRST_CHUNK_TIMEOUT_MESSAGE
      : `${FIRST_CHUNK_TIMEOUT_MESSAGE} (${Math.max(1, Math.round(elapsedMs / 1000))} s)`)
    this.name = 'FirstChunkTimeoutError'
    this.code = FIRST_CHUNK_TIMEOUT_CODE
  }
}

/** Grupo de credencial: `reason: 'auth'`. */
const AUTH_CODES: ReadonlySet<string> = new Set([
  'AUTH',
  'MISSING_CREDENTIAL',
  'INVALID_CREDENTIAL',
  'ACCOUNT_SIGN_IN_REQUIRED',
  'ACCOUNT_TOKEN_INVALID',
  'CLIENT_UPGRADE_REQUIRED',
])

/** Grupo de saldo/cota: `reason: 'quota'`. */
const QUOTA_CODES: ReadonlySet<string> = new Set(['QUOTA', 'ACCOUNT_QUOTA'])

/** Grupo de pedido inválido/recusado: `reason: 'invalid-request'`. */
const INVALID_REQUEST_CODES: ReadonlySet<string> = new Set([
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
])

/** Grupo de janela/limite de contexto: `reason: 'context-window'`. */
const TOO_LONG_CODES: ReadonlySet<string> = new Set(['CONTEXT_WINDOW_EXCEEDED', 'IMAGE_OFFLOAD_REQUIRED'])

/** Resposta malformada do provedor: `reason: 'server-error'`. */
const MALFORMED_CODES: ReadonlySet<string> = new Set([
  'MALFORMED_RESPONSE',
  'INVALID_RESPONSE',
  'INVALID_TOOL_ARGUMENTS',
])

/** Rotas pi-ai: `reason: 'server-error'` (definitivo, sem retry). */
const PI_AI_ERROR_CODE = 'PI_AI_ERROR'
/** Transporte quebrado: `reason: 'network'`. */
const TRANSPORT_CODE = 'TRANSPORT'
/** Fim de stream sem terminal do provedor: `reason: 'stream-closed'`. */
const STREAM_CLOSED_CODE = 'STREAM_CLOSED'
/** Provedor devolveu resposta vazia: `reason: 'empty-response'`. */
const EMPTY_RESPONSE_CODE = 'EMPTY_RESPONSE'
/** Timeout do provedor (`TIMEOUT`/`HTTP_408`): `reason: 'timeout'`. */
const TIMEOUT_CODES: ReadonlySet<string> = new Set(['TIMEOUT', 'HTTP_408'])

/** `HTTP_<3 dígitos>` sintético (rotas que perdem o status numérico). */
const HTTP_CODE = /^HTTP_(\d{3})$/

/**
 * Deriva o status HTTP do código sintético `HTTP_<status>` (melhor esforço:
 * rotas sem o campo numérico ainda deixam o status no código).
 * @param code - código cru da falha.
 * @returns o status, ou `undefined` quando o código não o carrega.
 */
function statusFromCode(code: string): number | undefined {
  const match = HTTP_CODE.exec(code)
  if (match === null || match[1] === undefined) return undefined
  const parsed = Number(match[1])
  return Number.isInteger(parsed) ? parsed : undefined
}

/**
 * Escolhe `reason` para uma falha de servidor/indisponibilidade a partir do
 * status HTTP e, SÓ como melhor esforço, do texto (`/^(50[34])\b/` — rotas
 * pi-ai achatam o erro em texto e perdem o `status`).
 * @param status - status HTTP observado, se houver.
 * @param message - mensagem crua da falha.
 * @returns o motivo estável (`overloaded`/`gateway-timeout`/`server-error`).
 */
function serverReason(status: number | undefined, message: string): BtwFailureReason {
  if (status === 503) return 'overloaded'
  if (status === 504) return 'gateway-timeout'
  if (status !== undefined) return 'server-error'
  const text = /^(50[34])\b/.exec(message.trim())
  if (text !== null && text[1] === '503') return 'overloaded'
  if (text !== null && text[1] === '504') return 'gateway-timeout'
  return 'server-error'
}

/**
 * Mapeia a falha crua para `reason` (tabela do PASSO 2 da F4-03), reusando o
 * código de fio de {@link classifyFailure} como discriminante.
 * @param failure - falha crua da tentativa.
 * @param code - código de fio já classificado.
 * @returns o motivo estável (ou `undefined` para `btw/aborted`).
 */
function reasonOf(failure: FailureInput, code: BtwErrorCode): BtwFailureReason | undefined {
  const raw = failure.code
  if (raw === 'ABORTED' || code === 'btw/aborted') return undefined
  if (raw === 'RATE_LIMIT') return 'rate-limit'
  if (QUOTA_CODES.has(raw)) return 'quota'
  if (raw === 'SERVER' || /^HTTP_5\d\d$/.test(raw)) return serverReason(failure.status, failure.message)
  if (TIMEOUT_CODES.has(raw)) return 'timeout'
  if (raw === FIRST_CHUNK_TIMEOUT_CODE) return 'first-chunk-timeout'
  if (raw === TRANSPORT_CODE) return 'network'
  if (raw === STREAM_CLOSED_CODE) return 'stream-closed'
  if (raw === EMPTY_RESPONSE_CODE) return 'empty-response'
  if (AUTH_CODES.has(raw)) return 'auth'
  if (INVALID_REQUEST_CODES.has(raw)) return 'invalid-request'
  // HTTP_422 é o 4xx de validação do provedor (semântica de pedido inválido).
  if (raw === 'HTTP_422') return 'invalid-request'
  if (TOO_LONG_CODES.has(raw)) return 'context-window'
  if (MALFORMED_CODES.has(raw)) return 'server-error'
  if (raw === PI_AI_ERROR_CODE) return 'server-error'
  if (/^HTTP_4\d\d$/.test(raw)) return 'http-error'
  // Grupo interno/provedor-indisponível e QUALQUER código novo/desconhecido.
  return 'unknown'
}

/**
 * Estende a classificação da F1-08 com o motivo estável e os fatos de
 * transporte. `code`, `retryable` e `message` NUNCA são recalculados aqui: vêm
 * de {@link classifyFailure} (fonte única) e a mensagem passa por
 * {@link sanitizeProviderMessage} para nunca carregar segredo.
 * @param failure - falha crua da tentativa.
 * @returns a falha descrita, pronta para o chunk `error`.
 */
export function describeFailure(failure: FailureInput): DescribedFailure {
  const classified = classifyFailure(failure)
  const reason = reasonOf(failure, classified.code)
  const httpStatus = typeof failure.status === 'number' && Number.isFinite(failure.status)
    ? failure.status
    : statusFromCode(typeof failure.code === 'string' ? failure.code : '')
  const retryAfterMs = typeof failure.providerRetryAfterMs === 'number'
    && Number.isFinite(failure.providerRetryAfterMs)
    && failure.providerRetryAfterMs > 0
    ? failure.providerRetryAfterMs
    : undefined
  return {
    code: classified.code,
    ...reason === undefined ? {} : { reason },
    retryable: classified.retryable,
    ...httpStatus === undefined ? {} : { httpStatus },
    ...retryAfterMs === undefined ? {} : { retryAfterMs },
    message: sanitizeProviderMessage(classified.message),
  }
}

/** Teto padrão de uma mensagem do provedor exibida na UI (chars). */
const SANITIZE_MAX = 240

/** Chave de API no formato `sk-…` (OpenAI/DeepSeek/pi-ai). */
const SECRET_KEY = /\bsk-[A-Za-z0-9_-]{6,}\b/g

/** Cabeçalho `Authorization: Bearer …` achatado em texto. */
const SECRET_BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{4,}/gi

/** `api_key=…`, `token: …`, `authorization = …` etc. (também em query de URL). */
const SECRET_ASSIGNMENT = /\b(api[_-]?key|access[_-]?token|token|authorization|secret|key)\s*[=:]\s*["']?[^\s"'&,;]+/gi

/** Texto de substituição das partes sigilosas. */
const REDACTED = '[redacted]'

/**
 * Sanitiza uma mensagem do provedor para a UI/log (N5/G3): UMA linha, sem
 * caracteres de controle, com `sk-…`, `Bearer …`, `api_key|token|authorization =
 * …` e segredos em query de URL redigidos e corte com `…` acima de `max`.
 *
 * NUNCA lança: entrada não-string é convertida por `String`.
 * @param raw - mensagem crua (do provedor/interna).
 * @param max - teto de caracteres (padrão {@link SANITIZE_MAX}; < 1 devolve `''`).
 * @returns a linha saneada.
 */
export function sanitizeProviderMessage(raw: unknown, max = SANITIZE_MAX): string {
  let text: string
  try {
    text = typeof raw === 'string' ? raw : String(raw)
  } catch {
    text = ''
  }
  const limit = Number.isFinite(max) ? Math.floor(max) : SANITIZE_MAX
  if (limit <= 0) return ''
  const flat = text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const redacted = flat
    .replace(SECRET_KEY, `sk-${REDACTED}`)
    .replace(SECRET_BEARER, `Bearer ${REDACTED}`)
    .replace(SECRET_ASSIGNMENT, `$1=${REDACTED}`)
  if (redacted.length <= limit) return redacted
  let head = redacted.slice(0, limit - 1)
  const last = head.charCodeAt(head.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1)
  return `${head}…`
}

/** Campos aceitos por {@link statusChunk} (todos opcionais além de `state`). */
export interface StatusChunkInput {
  readonly state: BtwStatusState
  readonly attempt?: number
  readonly maxAttempts?: number
  readonly retryAfterMs?: number
  readonly position?: number
  readonly elapsedMs?: number
  readonly reason?: BtwFailureReason
  readonly httpStatus?: number
}

/**
 * Monta o chunk `status` (JSON-only, congelado; campos `undefined` omitidos).
 * @param input - estado e números do indicador.
 * @returns o chunk `status` pronto para o gerador.
 */
export function statusChunk(input: StatusChunkInput): BtwStatusChunk {
  return Object.freeze({
    kind: 'status' as const,
    state: input.state,
    ...input.attempt === undefined ? {} : { attempt: input.attempt },
    ...input.maxAttempts === undefined ? {} : { maxAttempts: input.maxAttempts },
    ...input.retryAfterMs === undefined ? {} : { retryAfterMs: input.retryAfterMs },
    ...input.position === undefined ? {} : { position: input.position },
    ...input.elapsedMs === undefined ? {} : { elapsedMs: input.elapsedMs },
    ...input.reason === undefined ? {} : { reason: input.reason },
    ...input.httpStatus === undefined ? {} : { httpStatus: input.httpStatus },
  })
}

/** Config do relógio de espera (`config.resilience`). */
export interface StallConfig {
  /** Aviso de silêncio do provedor (ms). */
  readonly stalledNoticeMs: number
  /** Repetição do aviso de silêncio (ms). */
  readonly stalledRepeatMs: number
  /** Teto do silêncio antes do 1.º chunk (`0` desliga). */
  readonly firstChunkTimeoutMs: number
}

/** Evento produzido por {@link withStallTicks}. */
export type StallEvent =
  | { readonly kind: 'chunk'; readonly chunk: StreamChunk }
  | { readonly kind: 'tick'; readonly elapsedMs: number }
  | { readonly kind: 'timeout' }

/**
 * `true` para o chunk que marca o INÍCIO do conteúdo (o relógio de espera para
 * de avisar): `block-start`, `text-delta`, `reasoning-delta` ou
 * `tool-call-delta`. `usage` (e `block-end`/`finish`) NÃO contam.
 * @param chunk - chunk do stream do provedor.
 * @returns `true` quando o chunk é conteúdo.
 */
export function isContentChunk(chunk: StreamChunk): boolean {
  return chunk.type === 'block-start'
    || chunk.type === 'text-delta'
    || chunk.type === 'reasoning-delta'
    || chunk.type === 'tool-call-delta'
}

/** Handle mínimo de iterador assíncrono (aceita `AsyncIterable` também). */
type ChunkSource = AsyncIterable<StreamChunk> | AsyncIterator<StreamChunk>

/**
 * Normaliza a fonte para um `AsyncIterator` (não chama `next()` ainda).
 * @param source - iterável ou iterador de chunks.
 * @returns o iterador.
 */
function iteratorOf(source: ChunkSource): AsyncIterator<StreamChunk> {
  if (typeof (source as AsyncIterator<StreamChunk>).next === 'function') {
    return source as AsyncIterator<StreamChunk>
  }
  return (source as AsyncIterable<StreamChunk>)[Symbol.asyncIterator]()
}

/**
 * Relógio próprio de silêncio do provedor sobre o stream de UMA tentativa.
 *
 * - `tick` ({elapsedMs}) no 1.º silêncio de `stalledNoticeMs` e depois a cada
 *   `stalledRepeatMs`, SOMENTE até o 1.º chunk de conteúdo;
 * - `timeout` quando o silêncio atinge `firstChunkTimeoutMs` (`0` desliga);
 * - a MESMA promessa de `next()` continua pendente entre ticks (nunca se chama
 *   `next()` de novo antes de ela resolver);
 * - o `finally` limpa TODOS os timers e chama `source.return()`.
 *
 * O consumidor decide o que fazer no `timeout` (a F4-03 aborta a tentativa e
 * emite `error{reason:'first-chunk-timeout'}` sem retry automático).
 * @param source - stream do provedor (`prepared.stream(options)`).
 * @param clock - relógio/timer injetado (`FakeClock` nos testes).
 * @param cfg - `config.resilience`.
 * @returns o gerador de eventos `chunk`/`tick`/`timeout`.
 */
export async function* withStallTicks(
  source: ChunkSource,
  clock: Scheduler,
  cfg: StallConfig,
): AsyncGenerator<StallEvent, void, void> {
  const iterator = iteratorOf(source)
  const startedAt = clock.now()
  const pendingEvents: StallEvent[] = []
  let nextResult: IteratorResult<StreamChunk> | undefined
  let nextElsewhere: { readonly error: unknown } | undefined
  let nextStarted = false
  let contentSeen = false
  let finished = false
  let tickHandle: unknown
  let timeoutHandle: unknown
  let wake: (() => void) | undefined
  /** Sinal pendente: um timer disparou ou o `next()` resolveu ANTES de o laço esperar. */
  let notified = false

  /** Acorda o laço (um timer disparou ou o `next()` resolveu). */
  const wakeUp = (): void => {
    notified = true
    const current = wake
    wake = undefined
    if (current !== undefined) {
      notified = false
      current()
    }
  }

  /**
   * Espera o próximo evento (timer ou resolução de `next()`). O sinal que
   * chegou antes desta espera fica GUARDADO em `notified` (sem isso o laço
   * dormiria para sempre — o deadline é determinístico e roda com `FakeClock`).
   */
  const waitForSignal = (): Promise<void> => {
    if (notified) {
      notified = false
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      wake = () => {
        notified = false
        resolve()
      }
    })
  }

  /** Limpa os timers do relógio (idempotente). */
  const clearTimers = (): void => {
    if (tickHandle !== undefined) {
      clock.clearTimeout(tickHandle)
      tickHandle = undefined
    }
    if (timeoutHandle !== undefined) {
      clock.clearTimeout(timeoutHandle)
      timeoutHandle = undefined
    }
  }

  /** Arma o próximo aviso de silêncio (1.º `stalledNoticeMs`, depois a repetição). */
  const armTick = (delayMs: number): void => {
    if (contentSeen || finished) return
    tickHandle = clock.setTimeout(() => {
      tickHandle = undefined
      if (contentSeen || finished) return
      pendingEvents.push({ kind: 'tick', elapsedMs: clock.now() - startedAt })
      armTick(cfg.stalledRepeatMs)
      wakeUp()
    }, delayMs)
  }

  /** Arma o teto do 1.º chunk (`0` desliga). */
  const armTimeout = (): void => {
    if (contentSeen || finished || cfg.firstChunkTimeoutMs <= 0) return
    timeoutHandle = clock.setTimeout(() => {
      timeoutHandle = undefined
      if (contentSeen || finished) return
      pendingEvents.push({ kind: 'timeout' })
      clearTimers()
      wakeUp()
    }, cfg.firstChunkTimeoutMs)
  }

  /** Dispara UMA única vez o `next()` da fonte e captura o resultado. */
  const startNext = (): void => {
    if (nextStarted) return
    nextStarted = true
    let pending: Promise<IteratorResult<StreamChunk>>
    try {
      pending = iterator.next()
    } catch (error) {
      nextElsewhere = { error }
      wakeUp()
      return
    }
    void pending.then(
      (result) => {
        nextResult = result
        wakeUp()
      },
      (error: unknown) => {
        nextElsewhere = { error }
        wakeUp()
      },
    )
  }

  try {
    startNext()
    armTick(cfg.stalledNoticeMs)
    armTimeout()
    for (;;) {
      if (nextElsewhere !== undefined) {
        finished = true
        throw nextElsewhere.error
      }
      const timerEvent = pendingEvents.shift()
      if (timerEvent !== undefined) {
        if (timerEvent.kind === 'timeout') {
          finished = true
          yield timerEvent
          return
        }
        yield timerEvent
        continue
      }
      if (nextResult !== undefined) {
        const result = nextResult
        nextResult = undefined
        if (result.done === true) {
          finished = true
          return
        }
        if (!contentSeen && isContentChunk(result.value)) {
          contentSeen = true
          clearTimers()
        }
        // A promessa anterior já resolveu: a próxima `next()` pode ser chamada.
        nextStarted = false
        startNext()
        yield { kind: 'chunk', chunk: result.value }
        continue
      }
      await waitForSignal()
    }
  } finally {
    finished = true
    clearTimers()
    try {
      const closing = iterator.return?.(undefined)
      if (closing !== undefined) void Promise.resolve(closing).catch(() => {})
    } catch {
      /* `return()` de um iterador já encerrado nunca derruba o consumidor */
    }
  }
}
