/**
 * Armazém EFÊMERO do fio lateral `/btw` (ROADMAP F3-01; requisitos R6/R7/N5;
 * ADR-09; RC-24): um anel circular de `history.maxExchanges` trocas por
 * `sessionId` (padrão **20**), em que cada nova pergunta reenvia as trocas
 * anteriores **somente no sufixo** do pedido (o prefixo do pai fica
 * byte-idêntico — G6/cache-safety).
 *
 * Regras do módulo:
 * - **Sem DSH e sem Cordis** (`grep @deepseek-ai src/host/store.ts` vazio): só
 *   `import type` de `wire.ts`/`config.ts`/`remote.ts`; roda com `node --test`
 *   direto no fonte.
 * - **Relógio injetável** (`clock.now()`; o padrão é `Date.now`): TTL preguiçoso
 *   (sem timers) e `at`/LRU sempre pelo relógio injetado. Nenhum `Math.random`.
 * - **Isolamento estrito** (N5): todo o estado vive em `Map<sessionId, …>`;
 *   nenhuma função aceita lista de sessões nem devolve dados de outra.
 * - **Modos** (ADR-09): `memory` (padrão), `none` (retém ZERO: `commit` ⇒
 *   `false`, `snapshot`/`list` ⇒ `[]`) e `private-jsonl` (porta injetada pela
 *   F3-02; degrada para `memory` com **1** aviso quando a porta falta ou falha).
 * - **Época** (`begin`/`commit`/`abandon`): um `clear` (tecla `x`) invalida o
 *   `ask` em voo — a troca não ressuscita quando o *stream* termina.
 * - **Higiene**: trocas são cópias PROFUNDAS congeladas (`structuredClone` +
 *   `Object.freeze`); `reasoning` truncado em `caps.maxReasoningChars`; tetos de
 *   sessões/memória com evicção LRU da sessão e, só então, corte das trocas
 *   mais antigas.
 * - **`snapshot` síncrono × hidratação assíncrona** (F3-02): `ready` carrega a
 *   porta de persistência *eager*; `list` é síncrono e pode devolver `[]` na
 *   janela de boot antes de `ready` resolver (documentado no TSDoc da classe).
 *
 * `BtwThreadStore` satisfaz a porta `BtwThreadPort` da F2-01 (`list`/`clear`) e
 * a porta estrutural `BtwCoreThreadPort` da F1-07/F3-01 (`ready`/`snapshot`/
 * `begin`/`abandon`).
 */

import type { BtwConfig } from '../shared/config.ts'
import type { BtwExchange, BtwUsage } from '../shared/wire.ts'
import type { BtwThreadPort } from './remote.ts'

/**
 * Porta de persistência do modo `private-jsonl` (preenchida pela **F3-02**).
 *
 * Contrato: `save` SUBSTITUI o fio inteiro da sessão (nunca concatena) e tanto
 * `save` quanto `remove` **nunca lançam** (falhas viram `degraded`); `loadAll`
 * devolve os fios persistidos por sessão. O store ignora a porta para sempre
 * após `degraded` virar `true` (ou após uma falha observada) e avisa 1×.
 */
export interface ThreadPersistencePort {
  /** Carrega todos os fios persistidos (chave = `sessionId`). */
  loadAll(): Promise<ReadonlyMap<string, readonly BtwExchange[]>>
  /** Substitui o fio inteiro da sessão; **nunca lança**. */
  save(sessionId: string, exchanges: readonly BtwExchange[]): Promise<void>
  /** Remove o fio persistido da sessão; **nunca lança**. */
  remove(sessionId: string): Promise<void>
  /** Apaga os registros antigos (TTL/limite da F3-02). */
  purge(): Promise<{ readonly removedRecords: number; readonly removedFiles: number }>
  /** `true` após uma falha de FS: o store passa a operar só em memória. */
  readonly degraded: boolean
  /** Fecha a porta (nunca lança por contrato). */
  dispose(): Promise<void>
}

/** Tetos de memória do store (parciais; os padrões são os do PASSO 2). */
export interface ThreadStoreCaps {
  /** Sessões simultâneas com fio em memória (LRU). */
  readonly maxSessions: number
  /** Soma `question+answer+reasoning` de TODAS as sessões (chars). */
  readonly maxTotalChars: number
  /** Teto do `reasoning` de cada troca (chars), com sufixo `…[truncated]`. */
  readonly maxReasoningChars: number
}

/** Opções de {@link createThreadStore}. */
export interface ThreadStoreOptions {
  /** Configuração efetiva, lida a CADA chamada (leitura reativa — F3-06). */
  readonly getConfig: () => BtwConfig
  /** Relógio em ms (padrão `Date.now`); nunca dorme. */
  readonly clock?: { now(): number }
  /** Porta do `private-jsonl` (ausente + modo `private-jsonl` ⇒ degrada). */
  readonly persistence?: ThreadPersistencePort
  /** TTL opcional em ms (purga preguiçosa no próximo acesso; sem timers). */
  readonly memoryTtlMs?: number
  /** Tetos parciais de memória (padrões 64 · 16 MiB · 32.768). */
  readonly caps?: Partial<ThreadStoreCaps>
  /** Aviso de degradação (1× por motivo); nunca lança no store. */
  readonly warn?: (message: string) => void
}

/** Padrões do PASSO 2: 64 sessões · 16 MiB · 32.768 chars de raciocínio. */
export const DEFAULT_THREAD_CAPS: ThreadStoreCaps = Object.freeze({
  maxSessions: 64,
  maxTotalChars: 16 * 1024 * 1024,
  maxReasoningChars: 32_768,
})

/** Marcador de `reasoning` cortado (mesmo texto do framing). */
const TRUNCATED_MARKER = '…[truncated]'

/** Lista vazia congelada (evita alocação no caminho comum). */
const EMPTY_EXCHANGES: readonly BtwExchange[] = Object.freeze([])

/** Estado de UMA sessão (nunca vaza para fora do módulo). */
interface SessionThread {
  /** Trocas confirmadas, da mais antiga para a mais nova. */
  exchanges: BtwExchange[]
  /** Soma `question+answer+reasoning` das trocas guardadas (cache do teto). */
  chars: number
  /** Época da sessão: incrementada por `clear` (invalida `ask` em voo). */
  epoch: number
  /** Relógio do último toque (LRU/TTL) em ms. */
  lastTouched: number
  /** `exchangeId → época` no `begin` (o `commit` exige a época corrente). */
  pending: Map<string, number>
}

/** `true` para objeto JSON não-nulo (exclui arrays). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Normaliza um inteiro ≥ `minimum`; não finito cai no padrão. */
function normalizeInteger(value: unknown, fallback: number, minimum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(minimum, Math.floor(value))
}

/** Mescla os tetos parciais sobre {@link DEFAULT_THREAD_CAPS}. */
function resolveCaps(partial: Partial<ThreadStoreCaps> | undefined): ThreadStoreCaps {
  if (partial === undefined) return DEFAULT_THREAD_CAPS
  return {
    maxSessions: normalizeInteger(partial.maxSessions, DEFAULT_THREAD_CAPS.maxSessions, 1),
    maxTotalChars: normalizeInteger(partial.maxTotalChars, DEFAULT_THREAD_CAPS.maxTotalChars, 0),
    maxReasoningChars: normalizeInteger(partial.maxReasoningChars, DEFAULT_THREAD_CAPS.maxReasoningChars, 0),
  }
}

/** Congela um valor JSON em profundidade (objetos e arrays). */
function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      freezeDeep((value as Record<string, unknown>)[key])
    }
    Object.freeze(value)
  }
  return value
}

/** Corta `text` em `max` chars preservando o início e marcando o corte. */
function truncateReasoning(text: string, max: number): string {
  if (text.length <= max) return text
  if (max <= TRUNCATED_MARKER.length) return text.slice(0, Math.max(0, max))
  return `${text.slice(0, max - TRUNCATED_MARKER.length)}${TRUNCATED_MARKER}`
}

/** Chars contados no teto total de memória. */
function charCount(exchange: BtwExchange): number {
  return exchange.question.length + exchange.answer.length + (exchange.reasoning?.length ?? 0)
}

/**
 * Cópia profunda e congelada de uma troca; `undefined` quando a forma é
 * inválida (dado persistido corrompido nunca derruba o boot — F3-02).
 * @param raw - troca viva ou dado cru da persistência.
 * @param maxReasoningChars - teto do `reasoning` (com marcador de corte).
 * @returns a troca própria do store (congelada) ou `undefined`.
 */
function copyExchange(raw: unknown, maxReasoningChars: number): BtwExchange | undefined {
  if (!isRecord(raw)) return undefined
  if (typeof raw['id'] !== 'string' || raw['id'] === '') return undefined
  if (typeof raw['question'] !== 'string' || typeof raw['answer'] !== 'string') return undefined
  if (typeof raw['at'] !== 'string') return undefined
  if (typeof raw['openTurn'] !== 'boolean') return undefined
  let clone: Record<string, unknown>
  try {
    clone = structuredClone(raw) as Record<string, unknown>
  } catch {
    return undefined
  }
  const reasoning = typeof clone['reasoning'] === 'string' && clone['reasoning'] !== ''
    ? truncateReasoning(clone['reasoning'], maxReasoningChars)
    : undefined
  const usage = isRecord(clone['usage']) ? clone['usage'] as unknown as BtwUsage : undefined
  const degraded = clone['degraded'] === 'tool-call-attempt' || clone['degraded'] === 'max-tokens'
    ? clone['degraded']
    : undefined
  return freezeDeep({
    id: clone['id'] as string,
    question: clone['question'] as string,
    answer: clone['answer'] as string,
    ...reasoning === undefined ? {} : { reasoning },
    at: clone['at'] as string,
    ...usage === undefined ? {} : { usage },
    ...degraded === undefined ? {} : { degraded },
    openTurn: clone['openTurn'] as boolean,
  })
}

/**
 * Anel circular do fio lateral por sessão (ADR-09; R6/R7/N5).
 *
 * `ready` é a hidratação *eager* da porta `private-jsonl`; `list` é SÍNCRONO
 * (porta da F2-01) e devolve `[]` na janela curta de boot antes de `ready`
 * resolver. `snapshot` nunca inclui a troca em curso (só o `commit` a anexa).
 */
export class BtwThreadStore implements BtwThreadPort {
  /** Promessa de hidratação (resolve sempre; falha degrada para `memory`). */
  readonly ready: Promise<void>

  readonly #getConfig: () => BtwConfig
  readonly #now: () => number
  readonly #caps: ThreadStoreCaps
  readonly #ttlMs: number | undefined
  readonly #persistence: ThreadPersistencePort | undefined
  readonly #warn: (message: string) => void
  readonly #sessions = new Map<string, SessionThread>()
  readonly #saves = new Set<Promise<void>>()
  #degraded = false
  #warnedUnavailable = false
  #warnedDegraded = false
  #disposed = false

  /**
   * Monta o store vazio e inicia a hidratação (nunca lança).
   * @param options - config reativa, relógio, porta de persistência, TTL e tetos.
   */
  constructor(options: ThreadStoreOptions) {
    this.#getConfig = options.getConfig
    this.#now = options.clock === undefined ? () => Date.now() : () => options.clock!.now()
    this.#caps = resolveCaps(options.caps)
    this.#ttlMs = typeof options.memoryTtlMs === 'number' && Number.isFinite(options.memoryTtlMs) && options.memoryTtlMs > 0
      ? options.memoryTtlMs
      : undefined
    this.#persistence = options.persistence
    this.#warn = options.warn ?? (() => {})
    this.ready = this.#hydrate()
  }

  /**
   * Modo de persistência EFETIVO: `private-jsonl` só vale com a porta presente e
   * saudável; sem ela (ou após falha) o modo degrada para `memory` com 1 aviso.
   */
  effectiveMode(): BtwConfig['persistence'] {
    return this.#mode()
  }

  /**
   * Trocas confirmadas da sessão, da mais antiga para a mais nova, como cópia
   * CONGELADA; `[]` no modo `none` ou antes da hidratação (`ready`).
   * @param sessionId - sessão do pai.
   */
  snapshot(sessionId: string): readonly BtwExchange[] {
    const now = this.#now()
    this.#sweep(now)
    if (this.#mode() === 'none') return EMPTY_EXCHANGES
    const state = this.#sessions.get(sessionId)
    if (state === undefined) return EMPTY_EXCHANGES
    return Object.freeze([...state.exchanges])
  }

  /**
   * Porta `BtwThreadPort` (F2-01): igual a {@link snapshot}.
   * @param sessionId - sessão do pai.
   */
  list(sessionId: string): readonly BtwExchange[] {
    return this.snapshot(sessionId)
  }

  /**
   * Admissão de um `ask()` (ainda SEM troca): fixa a época corrente da sessão
   * para que um `clear` posterior recuse o `commit`.
   * @param sessionId - sessão do pai.
   * @param exchangeId - id do chunk `accepted`.
   */
  begin(sessionId: string, exchangeId: string): void {
    if (this.#disposed) return
    const now = this.#now()
    this.#sweep(now)
    const state = this.#ensure(sessionId, now)
    state.pending.set(exchangeId, state.epoch)
    state.lastTouched = now
  }

  /**
   * Confirma a troca no anel (o serviço chama pelo `onExchangeDone`, 1× antes do
   * chunk `done`). `false` (e nada é gravado) quando o modo é `none`, quando o
   * `exchangeId` nunca passou por {@link begin} ou quando um `clear` aconteceu
   * desde o `begin` (época diferente).
   * @param sessionId - sessão do pai.
   * @param exchange - troca concluída (`BtwExchange` do `wire.ts`).
   * @returns `true` quando a troca entrou no anel.
   */
  commit(sessionId: string, exchange: BtwExchange): boolean {
    if (this.#disposed) return false
    const config = this.#getConfig()
    const mode = this.#mode(config)
    if (mode === 'none') return false
    const state = this.#sessions.get(sessionId)
    if (state === undefined) return false
    const begunEpoch = state.pending.get(exchange.id)
    if (begunEpoch === undefined || begunEpoch !== state.epoch) {
      state.pending.delete(exchange.id)
      return false
    }
    state.pending.delete(exchange.id)
    const stored = copyExchange(exchange, this.#caps.maxReasoningChars)
    if (stored === undefined) return false
    const now = this.#now()
    state.exchanges.push(stored)
    state.chars += charCount(stored)
    state.lastTouched = now
    const max = Math.max(1, config.history.maxExchanges)
    while (state.exchanges.length > max) {
      const removed = state.exchanges.shift()
      if (removed === undefined) break
      state.chars -= charCount(removed)
    }
    this.#enforceLimits()
    this.#saveThrough(sessionId, mode)
    return true
  }

  /**
   * Descarta o pendente de um `ask()` (erro/aborto/consumidor que chama
   * `return()` cedo); no-op para id desconhecido (a troca nunca entra no anel).
   * @param sessionId - sessão do pai.
   * @param exchangeId - id do chunk `accepted`.
   */
  abandon(sessionId: string, exchangeId: string): void {
    this.#sessions.get(sessionId)?.pending.delete(exchangeId)
  }

  /**
   * Esvazia o fio da sessão e incrementa a época (um `ask` em voo não repõe a
   * troca). No modo `private-jsonl` a remoção persistida é *fire-and-forget*
   * (rastreada por {@link flush}); sessão desconhecida é no-op.
   * @param sessionId - sessão do pai.
   */
  clear(sessionId: string): void {
    const state = this.#sessions.get(sessionId)
    if (state === undefined) return
    const now = this.#now()
    this.#sweep(now)
    if (!this.#sessions.has(sessionId)) return
    state.epoch += 1
    state.exchanges = []
    state.chars = 0
    state.lastTouched = now
    if (this.#mode() === 'private-jsonl') this.#removeThrough(sessionId)
  }

  /**
   * Troca mais nova da sessão ("reabrir a última" — `/btw` vazio da F3-03) ou
   * `undefined` sem fio.
   * @param sessionId - sessão do pai.
   */
  last(sessionId: string): BtwExchange | undefined {
    return this.snapshot(sessionId).at(-1)
  }

  /**
   * `agent/disposed` (composição, F3-01): em `memory`/`none` apaga o fio da
   * sessão; em `private-jsonl` MANTÉM (a persistência é o ponto do modo).
   * @param sessionId - sessão do agente descartado.
   */
  dropSession(sessionId: string): void {
    if (!this.#sessions.has(sessionId)) return
    if (this.#mode() === 'private-jsonl') return
    this.#sessions.delete(sessionId)
  }

  /** Aguarda as gravações de `save`/`remove` em voo (nunca lança). */
  async flush(): Promise<void> {
    await this.ready.catch(() => {})
    while (this.#saves.size > 0) {
      await Promise.allSettled([...this.#saves])
    }
  }

  /** Libera o estado e fecha a porta de persistência (idempotente, nunca lança). */
  async dispose(): Promise<void> {
    if (this.#disposed) return
    this.#disposed = true
    await this.flush()
    this.#sessions.clear()
    const port = this.#persistence
    if (port === undefined) return
    try {
      await port.dispose()
    } catch {
      this.#warnDegraded('dispose')
    }
  }

  // ── internos ─────────────────────────────────────────────────────────────

  /** Cria o estado da sessão quando ausente. */
  #ensure(sessionId: string, now: number): SessionThread {
    const current = this.#sessions.get(sessionId)
    if (current !== undefined) return current
    const created: SessionThread = { exchanges: [], chars: 0, epoch: 0, lastTouched: now, pending: new Map() }
    this.#sessions.set(sessionId, created)
    return created
  }

  /** `true` quando a porta de persistência reportou falha (getter hostil conta). */
  #portDegraded(): boolean {
    const port = this.#persistence
    if (port === undefined) return false
    try {
      return port.degraded === true
    } catch {
      return true
    }
  }

  /** Modo efetivo; emite o aviso de degradação UMA vez por motivo. */
  #mode(config?: BtwConfig): BtwConfig['persistence'] {
    const requested = (config ?? this.#getConfig()).persistence
    if (requested !== 'private-jsonl') return requested
    if (this.#persistence === undefined) {
      if (!this.#warnedUnavailable) {
        this.#warnedUnavailable = true
        this.#emitWarn('[dsh-btw] persistence=private-jsonl sem porta de persistência; usando memory')
      }
      return 'memory'
    }
    if (this.#degraded || this.#portDegraded()) {
      if (!this.#warnedDegraded) {
        this.#warnedDegraded = true
        this.#emitWarn('[dsh-btw] persistência private-jsonl degradada; usando memory')
      }
      return 'memory'
    }
    return 'private-jsonl'
  }

  /** Chama `warn` engolindo exceções (diagnóstico nunca derruba o fluxo). */
  #emitWarn(message: string): void {
    try {
      this.#warn(message)
    } catch {
      /* um warn que lança não pode derrubar o store */
    }
  }

  /** Marca a porta como degradada e avisa 1×. */
  #warnDegraded(operation: string): void {
    this.#degraded = true
    if (this.#warnedDegraded) return
    this.#warnedDegraded = true
    this.#emitWarn(`[dsh-btw] falha na persistência private-jsonl (${operation}); usando memory`)
  }

  /** Hidrata a porta (eager); `private-jsonl` mescla respeitando anel e tetos. */
  async #hydrate(): Promise<void> {
    const port = this.#persistence
    if (port === undefined) return
    let config: BtwConfig
    try {
      config = this.#getConfig()
    } catch {
      return
    }
    if (config.persistence !== 'private-jsonl') return
    let loaded: ReadonlyMap<string, readonly BtwExchange[]>
    try {
      loaded = await port.loadAll()
    } catch {
      this.#warnDegraded('loadAll')
      return
    }
    const max = Math.max(1, config.history.maxExchanges)
    const now = this.#now()
    for (const [sessionId, exchanges] of loaded) {
      if (typeof sessionId !== 'string' || sessionId === '' || !Array.isArray(exchanges)) continue
      const tail = exchanges.slice(Math.max(0, exchanges.length - max))
      const stored: BtwExchange[] = []
      let chars = 0
      for (const exchange of tail) {
        const copy = copyExchange(exchange, this.#caps.maxReasoningChars)
        if (copy === undefined) continue
        stored.push(copy)
        chars += charCount(copy)
      }
      if (stored.length === 0) continue
      this.#sessions.set(sessionId, { exchanges: stored, chars, epoch: 0, lastTouched: now, pending: new Map() })
    }
    this.#enforceLimits()
  }

  /** Descarta sessões cujo último toque + TTL já passou (preguiçoso, sem timers). */
  #sweep(now: number): void {
    const ttl = this.#ttlMs
    if (ttl === undefined || this.#sessions.size === 0) return
    for (const [sessionId, state] of this.#sessions) {
      if (now - state.lastTouched > ttl) this.#sessions.delete(sessionId)
    }
  }

  /** Sessão menos recentemente tocada (desempate: ordem de inserção). */
  #lruSession(): string | undefined {
    let victim: string | undefined
    let oldest = Number.POSITIVE_INFINITY
    for (const [sessionId, state] of this.#sessions) {
      if (state.lastTouched < oldest) {
        oldest = state.lastTouched
        victim = sessionId
      }
    }
    return victim
  }

  /** Soma de chars de TODAS as sessões (o cache por sessão não serve aqui). */
  #totalChars(): number {
    let total = 0
    for (const state of this.#sessions.values()) total += state.chars
    return total
  }

  /**
   * Aplica os tetos: evicta sessões pela LRU (sessões demais ou memória total) e,
   * só quando resta UMA sessão acima do teto, corta as trocas mais antigas dela.
   */
  #enforceLimits(): void {
    while (this.#sessions.size > this.#caps.maxSessions) {
      const victim = this.#lruSession()
      if (victim === undefined) return
      this.#sessions.delete(victim)
    }
    while (this.#totalChars() > this.#caps.maxTotalChars) {
      const victim = this.#lruSession()
      if (victim === undefined) return
      if (this.#sessions.size > 1) {
        this.#sessions.delete(victim)
        continue
      }
      const state = this.#sessions.get(victim)
      if (state === undefined) return
      const removed = state.exchanges.shift()
      if (removed === undefined) return
      state.chars -= charCount(removed)
      if (state.chars < 0) state.chars = 0
    }
  }

  /** Write-through do fio inteiro (`private-jsonl`), rastreado por `flush`. */
  #saveThrough(sessionId: string, mode: BtwConfig['persistence']): void {
    if (mode !== 'private-jsonl') return
    const port = this.#persistence
    if (port === undefined) return
    const state = this.#sessions.get(sessionId)
    if (state === undefined) return
    const payload = Object.freeze([...state.exchanges])
    this.#track(async () => {
      try {
        await port.save(sessionId, payload)
      } catch {
        this.#warnDegraded('save')
      }
    })
  }

  /** Remoção persistida (`clear`), rastreada por `flush`. */
  #removeThrough(sessionId: string): void {
    const port = this.#persistence
    if (port === undefined) return
    this.#track(async () => {
      try {
        await port.remove(sessionId)
      } catch {
        this.#warnDegraded('remove')
      }
    })
  }

  /** Rastreia uma operação de persistência (nunca rejeita; `flush` aguarda). */
  #track(operation: () => Promise<void>): void {
    const task: Promise<void> = operation()
    this.#saves.add(task)
    void task.then(() => { this.#saves.delete(task) }, () => { this.#saves.delete(task) })
  }
}

/**
 * Cria o {@link BtwThreadStore}.
 * @param options - config reativa, relógio, porta de persistência, TTL e tetos.
 * @returns o store pronto (hidratação em `ready`).
 */
export function createThreadStore(options: ThreadStoreOptions): BtwThreadStore {
  return new BtwThreadStore(options)
}
