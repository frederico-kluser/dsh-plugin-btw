/**
 * Erros do serviço `/btw` (ROADMAP F1-07, PASSO 1): código estável do fio,
 * erro tipado do Host e helpers de chunk/linha. `BTW_ERROR_CODES` continua a
 * fonte única em `wire.ts` (F0-04) — este módulo apenas reexporta e trava a
 * correspondência entre o tipo e a lista em tempo de compilação.
 *
 * Regras: nada aqui toca o DSH, rede ou sessão; `oneLine` nunca devolve stack,
 * quebra de linha ou caractere de controle (mensagens de erro são exibidas na
 * UI e podem acabar em log).
 */

import type { BtwChunk, BtwErrorCode, BtwFailureReason, BtwStatus } from './wire.ts'
import { BTW_ERROR_CODES } from './wire.ts'

export { BTW_ERROR_CODES }

/** Falha se `T` não for exatamente `never` (guarda de compilação). */
type AssertNever<T extends never> = T

/**
 * Verificação de compilação (PASSO 1): o tipo `BtwErrorCode` e a lista
 * `BTW_ERROR_CODES` não podem divergir em nenhuma direção. Se um código novo
 * entrar só no tipo (ou só na lista), estes aliases param de compilar e a
 * tarefa que o introduziu ganha a dica exata.
 */
export type BtwErrorCodeMissingFromList = AssertNever<Exclude<BtwErrorCode, (typeof BTW_ERROR_CODES)[number]>>
/** O inverso de {@link BtwErrorCodeMissingFromList}: código listado fora do tipo. */
export type BtwErrorCodeMissingFromUnion = AssertNever<Exclude<(typeof BTW_ERROR_CODES)[number], BtwErrorCode>>

/** Chunk terminal `error` do fio lateral. */
export type BtwErrorChunk = Extract<BtwChunk, { kind: 'error' }>

/**
 * Detalhes tipados de TODO erro `btw/*` do Remote ({@link BtwErrorDetailsMap}):
 * `retryable` espelha o chunk de erro e `reason` é um rótulo estável e curto
 * (nunca conteúdo da pergunta/sessão). Estenda só de forma ADITIVA: mudar a
 * tabela de códigos/detalhes exige regenerar os artefatos Typert.
 */
export interface BtwErrorDetails {
  readonly retryable: boolean
  readonly reason?: string
}

/**
 * Erro tipado do serviço: carrega o código estável do fio e se a operação pode
 * ser repetida sem mudar o pedido. A mensagem deve ser acionável e de uma
 * linha (use {@link oneLine}).
 */
export class BtwError extends Error {
  /** Código estável exibido no cliente e usado nos testes. */
  readonly code: BtwErrorCode
  /** `true` quando repetir a pergunta faz sentido (ex.: `btw/busy`). */
  readonly retryable: boolean
  /**
   * Rótulo estável curto do motivo (vai em `details.reason` no fio; F3-04).
   * Nunca contém conteúdo de pergunta/sessão.
   */
  readonly reason?: string

  /**
   * Construtor EXPLÍCITO (sem *parameter properties*: `erasableSyntaxOnly`).
   * @param code - código estável do fio (`wire.ts`).
   * @param message - mensagem acionável (de preferência já por {@link oneLine}).
   * @param retryable - se vale repetir a pergunta (padrão `false`).
   * @param reason - rótulo estável do motivo (opcional; F3-04).
   */
  constructor(code: BtwErrorCode, message: string, retryable = false, reason?: string) {
    super(message)
    this.name = 'BtwError'
    this.code = code
    this.retryable = retryable
    this.reason = reason
  }
}

/**
 * Vocabulário de `details.reason` da promoção `f` (F3-04; ADR-10). É a união
 * dos motivos de recusa do {@link BtwPromoter} com os códigos de
 * `SubagentError` mapeados; o cliente (F3-05) usa o MESMO vocabulário.
 * `parent-running` existe para a alternativa D-06(b) (exigir pai ocioso) — a
 * decisão do titular é aceitar o pai `running` com *snapshot* textual.
 */
export const BTW_PROMOTE_REASONS = [
  'promotion-disabled',
  'subagent-session',
  'exchange-not-found',
  'parent-not-live',
  'parent-running',
  'depth-exceeded',
  'capacity-reached',
  'draining',
  'closing',
  'provider-changed',
  'persistence-unavailable',
  'no-delegation',
  'model-unavailable',
  'aborted',
  'unexpected',
] as const

/** Motivo estável de uma recusa/falha da promoção `f` (`details.reason`). */
export type BtwPromoteReason = (typeof BTW_PROMOTE_REASONS)[number]

/**
 * Campos ADITIVOS do chunk `error` (F4-03): motivo estável, status HTTP e
 * `Retry-After` do provedor quando há. Tudo opcional — um Host antigo os omite
 * e um cliente antigo os ignora.
 */
export interface BtwErrorChunkExtras {
  /** Motivo estável do catálogo (`BtwFailureReason`). */
  readonly reason?: BtwFailureReason
  /** Status HTTP observado na falha. */
  readonly httpStatus?: number
  /** `Retry-After` do provedor em ms (para a UI mostrar a espera restante). */
  readonly retryAfterMs?: number
}

/**
 * Monta o chunk terminal `error` (JSON-only, congelado).
 * @param code - código estável do fio.
 * @param message - mensagem acionável (a UI a exibe como está).
 * @param retryable - se repetir a pergunta faz sentido (padrão `false`).
 * @param extras - `reason`/`httpStatus`/`retryAfterMs` (F4-03; ausentes = omitidos).
 * @returns o chunk `error` pronto para o gerador.
 */
export function errorChunk(
  code: BtwErrorCode,
  message: string,
  retryable = false,
  extras: BtwErrorChunkExtras = {},
): BtwErrorChunk {
  return Object.freeze({
    kind: 'error' as const,
    code,
    message,
    retryable,
    ...extras.reason === undefined ? {} : { reason: extras.reason },
    ...extras.httpStatus === undefined ? {} : { httpStatus: extras.httpStatus },
    ...extras.retryAfterMs === undefined ? {} : { retryAfterMs: extras.retryAfterMs },
  })
}

/** Teto padrão de uma linha de diagnóstico/mensagem de erro (chars). */
const DEFAULT_ONE_LINE_MAX = 200

/** Caracteres de controle (C0 + DEL/C1), que nunca aparecem numa linha. */
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]+/g

/**
 * Normaliza uma mensagem para UMA linha exibível: colapsa quebras de
 * linha/tabulações e caracteres de controle em espaço, reduz espaços repetidos,
 * apara as pontas e trunca com `…` quando passar de `max` (nunca inclui stack).
 * @param message - texto cru (pode ser multilinha ou vir de um `Error`).
 * @param max - teto de caracteres (padrão 200); valores < 1 devolvem `''`.
 * @returns a linha normalizada.
 */
export function oneLine(message: string, max = DEFAULT_ONE_LINE_MAX): string {
  const text = typeof message === 'string' ? message : String(message)
  const limit = Number.isFinite(max) ? Math.floor(max) : DEFAULT_ONE_LINE_MAX
  if (limit <= 0) return ''
  const flat = text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(CONTROL_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (flat.length <= limit) return flat
  let head = flat.slice(0, limit - 1)
  // Não deixar um substituto UTF-16 alto órfão na fronteira do corte.
  const last = head.charCodeAt(head.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1)
  return `${head}…`
}
