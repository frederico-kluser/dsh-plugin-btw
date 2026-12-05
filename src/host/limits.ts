/**
 * Limites do `/btw` (ROADMAP F1-08, PASSO 2; requisitos N8/P1; ADR-14):
 * admissão de pergunta, concorrência por sessão/global **sem fila** e o
 * orçamento de bytes da resposta.
 *
 * - {@link LimitsGuard} lê SÓ `BtwConfig['limits']` (nada de literal de limite
 *   aqui: os valores vêm de `resolveConfig`, F0-04) e devolve {@link Refusal}
 *   pronta para o fio (`btw/invalid-request`, `btw/too-long`, `btw/busy`);
 * - `acquire()` é SÍNCRONO e imediato: quando não cabe, recusa com
 *   `retryable: true` e `scope` (`session` × `global`) — a F4-03 usa o
 *   `deps.onRetry`/estado para o indicador de espera; a fila é da F4-03, não
 *   daqui (RC-06: não existe `dsh-llm-gate` oficial);
 * - {@link AnswerBudget} conta **bytes UTF-8** de texto + raciocínio e corta o
 *   delta na fronteira de *code point* (nunca meio caractere); a resposta
 *   truncada degrada (`degraded: 'max-tokens'`) no núcleo, reusando o motivo do
 *   contrato de fio (§5.3) — o fio NÃO muda.
 *
 * Módulo puro: sem DSH, rede, sessão ou `await`.
 */

import type { BtwConfig } from '../shared/config.ts'

/** Códigos de recusa da admissão (subconjunto de `BtwErrorCode`). */
export type RefusalCode = 'btw/invalid-request' | 'btw/too-long' | 'btw/busy'

/** Escopo de uma recusa de concorrência (`session` × `global`). */
export type RefusalScope = 'session' | 'global'

/** Recusa de admissão já pronta para virar chunk `error`. */
export interface Refusal {
  readonly ok: false
  /** Código estável do fio. */
  readonly code: RefusalCode
  /** Mensagem acionável de uma linha. */
  readonly message: string
  /** `true` quando repetir a pergunta faz sentido (ex.: `btw/busy`). */
  readonly retryable: boolean
  /** Em `btw/busy`: qual teto foi atingido. */
  readonly scope?: RefusalScope
}

/** Admissão aprovada: `ok` + função de liberação idempotente do *slot*. */
export interface AcquiredSlot {
  readonly ok: true
  /** Devolve o *slot*; idempotente. */
  release(): void
}

/** Resultado de {@link LimitsGuard.checkQuestion}. */
export type QuestionVerdict = { readonly ok: true } | Refusal

/** Resultado de {@link LimitsGuard.acquire}. */
export type AcquireVerdict = AcquiredSlot | Refusal

/**
 * Guarda de admissão e concorrência: contadores explícitos por sessão e global,
 * sem fila (`busy` é imediato). `release()` é idempotente por ticket.
 */
export class LimitsGuard {
  readonly #limits: BtwConfig['limits'] | (() => BtwConfig['limits'])
  readonly #slots = new Map<string, Set<object>>()
  #active = 0

  /**
   * @param limits - bloco `limits` já resolvido por `resolveConfig` **ou** um
   *   getter (F3-06: o núcleo passa `() => this.config.limits`, então os campos
   *   voláteis valem já na próxima operação, sem remontar o plugin).
   */
  constructor(limits: BtwConfig['limits'] | (() => BtwConfig['limits'])) {
    this.#limits = limits
  }

  /** Bloco `limits` atual (lido por chamada quando o argumento é um getter). */
  #current(): BtwConfig['limits'] {
    return typeof this.#limits === 'function' ? this.#limits() : this.#limits
  }

  /**
   * Valida a pergunta: vazia/branca ⇒ `btw/invalid-request`; acima de
   * `limits.maxQuestionChars` ⇒ `btw/too-long`.
   * @param question - pergunta já em texto.
   * @returns aprovada (`ok`) ou a recusa.
   */
  checkQuestion(question: string): QuestionVerdict {
    if (typeof question !== 'string' || question.trim() === '') {
      return { ok: false, code: 'btw/invalid-request', message: 'a pergunta lateral está vazia', retryable: false }
    }
    const max = this.#current().maxQuestionChars
    if (question.length > max) {
      return {
        ok: false,
        code: 'btw/too-long',
        message: `a pergunta lateral tem ${question.length} caracteres; o limite é ${max}`,
        retryable: false,
      }
    }
    return { ok: true }
  }

  /**
   * Tenta reservar um *slot*: primeiro o teto da sessão
   * (`limits.maxActivePerSession`), depois o global (`limits.maxActiveGlobal`).
   * @param sessionId - sessão-pai dona da pergunta.
   * @returns o *slot* (com `release`) ou a recusa imediata (sem fila).
   */
  acquire(sessionId: string): AcquireVerdict {
    const limits = this.#current()
    if (this.activeCount(sessionId) >= limits.maxActivePerSession) {
      return {
        ok: false,
        code: 'btw/busy',
        message: 'too many side questions in flight for this session',
        retryable: true,
        scope: 'session',
      }
    }
    if (this.#active >= limits.maxActiveGlobal) {
      return {
        ok: false,
        code: 'btw/busy',
        message: 'too many side questions in flight (global limit reached)',
        retryable: true,
        scope: 'global',
      }
    }
    const ticket = {}
    const bucket = this.#slots.get(sessionId)
    if (bucket === undefined) this.#slots.set(sessionId, new Set([ticket]))
    else bucket.add(ticket)
    this.#active += 1
    let released = false
    return {
      ok: true,
      release: (): void => {
        if (released) return
        released = true
        const current = this.#slots.get(sessionId)
        if (current === undefined || !current.delete(ticket)) return
        this.#active -= 1
        if (current.size === 0) this.#slots.delete(sessionId)
      },
    }
  }

  /**
   * Perguntas ativas.
   * @param sessionId - sessão a contar; omitida ⇒ total global.
   */
  activeCount(sessionId?: string): number {
    if (sessionId === undefined) return this.#active
    return this.#slots.get(sessionId)?.size ?? 0
  }
}

/**
 * Orçamento de bytes da resposta: conta **bytes UTF-8** de texto + raciocínio
 * e corta na fronteira de *code point*. O delta que cruza o teto devolve só a
 * parte que cabe (`truncated: true`), de modo que o núcleo emite o texto e
 * degrada com `max-tokens` em vez de descartar a resposta inteira.
 */
export class AnswerBudget {
  readonly #maxBytes: number
  #bytes = 0

  /**
   * @param maxBytes - teto em bytes UTF-8 (`limits.maxAnswerBytes`).
   */
  constructor(maxBytes: number) {
    if (!Number.isFinite(maxBytes) || maxBytes < 0) {
      throw new Error(`limits: AnswerBudget needs a finite non-negative maxBytes (got ${String(maxBytes)})`)
    }
    this.#maxBytes = Math.floor(maxBytes)
  }

  /** Bytes UTF-8 já aceitos (≤ `maxBytes`). */
  get bytes(): number {
    return this.#bytes
  }

  /**
   * Consome um delta de texto ou raciocínio.
   * @param delta - pedaço de texto do *stream*.
   * @returns o trecho que CABE (`text`) e se o delta foi cortado (`truncated`).
   */
  push(delta: string): { text: string; truncated: boolean } {
    if (typeof delta !== 'string') {
      throw new Error(`limits: AnswerBudget.push needs a string delta (got ${typeof delta})`)
    }
    if (delta === '') return { text: '', truncated: false }
    let text = ''
    for (const codePoint of delta) {
      const size = byteLength(codePoint)
      if (this.#bytes + size > this.#maxBytes) return { text, truncated: true }
      this.#bytes += size
      text += codePoint
    }
    return { text, truncated: false }
  }
}

/** Bytes UTF-8 de um único *code point*. */
function byteLength(codePoint: string): number {
  return Buffer.byteLength(codePoint, 'utf8')
}
