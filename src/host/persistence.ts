/**
 * Persistência **opt-in** `private-jsonl` do fio lateral `/btw` (ROADMAP F3-02;
 * requisitos R6/N5; ADR-09/14): implementa a porta `ThreadPersistencePort` da
 * F3-01 gravando **um arquivo 0600 por sessão** dentro de
 * `$DSH_HOME/btw-sidecar/` (**0700**), com TTL (7 dias), máximo global de
 * registros (500), escrita atômica (tmp + `rename`) e leitura tolerante a
 * linhas corrompidas/hostis.
 *
 * Regras do módulo:
 * - **Node puro**: nenhum pacote `@deepseek-ai/*`; o único reuso do Host é
 *   `redactSecrets` de `./inflight.ts` (F1-04), aplicado à cópia de disco.
 * - **Opt-in, nunca padrão**: a composição (`src/index.ts`) só cria a porta
 *   quando `persistence === 'private-jsonl'`; `memory`/`none` não tocam o FS.
 * - **Nunca lança**: `loadAll`/`save`/`remove`/`purge`/`dispose` degradam a
 *   porta (`degraded === true`, 1 aviso por código de erro) e o store volta a
 *   operar só em memória — o `ask()` nunca é derrubado.
 * - **Relógio e scheduler injetáveis**: TTL/ordem pelo `clock` (padrão
 *   `Date.now`); a poda periódica usa `scheduler.every` (padrão
 *   `setInterval(...).unref()`, 1 h) e o teste usa um scheduler falso.
 * - **`homeDir` real do processo**: vem de `getHomeDir(ctx)` na composição
 *   (F1-01); testes usam `mkdtemp` e **nunca** o `~/.dsh` de produção.
 *
 * Decisões fixas (PASSO 1 da F3-02):
 * - **D1 — diretório:** `join(homeDir, PRIVATE_JSONL_DIR_NAME)` com `homeDir`
 *   **absoluto**; caminho relativo (ou vazio) ⇒ porta degradada, sem tocar o
 *   FS. Componentes **pais** podem ser *symlink* (ex.: `/var` →
 *   `/private/var` no macOS); só o último componente é checado.
 * - **D2 — nomes:** `sha256(sessionId)` em hex, 32 primeiros caracteres +
 *   `.jsonl`. Nenhum id cru no nome do arquivo, nenhum *path traversal*
 *   possível; o `sessionId` vai **dentro** das linhas e é conferido contra o
 *   hash do nome (arquivo 0600).
 * - **D3 — formato:** 1 linha JSON por troca
 *   `{"v":1,"sessionId":"…","exchange":{"id","question","answer","at","openTurn",
 *   "usage"?,"degraded"?}}`, UTF-8, `\n`; `reasoning` **nunca** é persistido
 *   (só memória, R6/N5); o arquivo inteiro é reescrito a cada `save` (o anel
 *   da F3-01 limita a ≤ `history.maxExchanges` registros).
 * - **D4 — segredos:** `redactSecrets` é aplicado a `question`/`answer`
 *   **somente na cópia de disco** (melhor esforço, cobre os padrões do redator
 *   da F1-04; NÃO substitui a revisão do usuário nem é DLP) e o `exchange`
 *   original fica intacto.
 * - **D5 — TTL e máximo:** `maxRecords` é **global** no diretório; a poda
 *   remove os mais antigos por `at` (desempate por `id`); `ttlDays` descarta
 *   registro com `now − Date.parse(at) > ttlDays·86_400_000` (exatamente no
 *   limite **fica**) ou com `at` não parseável. `save` aplica o TTL ao que
 *   escreve (não ressuscita registro expirado) e agenda `purge()` quando o
 *   total passa de `maxRecords` (microtarefa; o disco converge no próximo
 *   evento do laço).
 * - **D6 — plataforma:** `platform === 'win32'` ⇒ recusa (porta degradada com
 *   1 aviso): 0700/0600 não são garantíveis. `platform` é injetável.
 * - **D7 — falhas:** qualquer falha de FS (EACCES, ENOSPC, …) ⇒
 *   `degraded = true`, **1 aviso por código** sem conteúdo de troca (canário);
 *   as operações públicas nunca lançam e as seguintes são no-op.
 *
 * Diferenças macOS × Linux observadas (insumo do README da F5-06 e do aviso de
 * privacidade):
 * - *umask* padrão **022** nos dois; os modos são impostos por `mkdir(mode)` +
 *   `chmod` no diretório e por `open(‘wx’, 0o600)` + `fchmod` no arquivo (a
 *   *umask* pode tirar bits da criação).
 * - APFS é *case-insensitive*: por isso os nomes só usam hex **minúsculo** —
 *   dois hashes que difiram só em caixa não podem coexistir.
 * - `/var` → `/private/var` é *symlink* de componente **pai** (aceito), como
 *   `/tmp` → `/private/tmp`; o teste de integração cobre o caso.
 * - volumes externos exFAT/NTFS não honram `chmod`: a porta recusa (degrada) e
 *   o teste *probe* falha ruidosamente em vez de pular — nunca um falso senso
 *   de privacidade.
 * - `mkfifo` existe no macOS; Windows está fora do alvo (`win32` recusado).
 *
 * Concorrência: dentro do processo, as operações de um MESMO arquivo passam por
 * uma fila com coalescência (só o último `save` pendente executa); entre
 * processos vale o último escritor (o `rename` atômico nunca deixa leitura
 * parcial). A poda e a limpeza só tocam nomes que casam
 * `^[0-9a-f]{32}\.jsonl$` e temporários
 * `^[0-9a-f]{32}\.jsonl\.[0-9a-f]{12}\.tmp$` com `mtime` > 10 min; qualquer
 * outro arquivo do diretório é preservado.
 */

import { createHash, randomBytes } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { DEFAULT_BTW_CONFIG } from '../shared/config.ts'
import type { BtwConfig } from '../shared/config.ts'
import type { BtwExchange, BtwUsage } from '../shared/wire.ts'
import { redactSecrets } from './inflight.ts'
import type { ThreadPersistencePort } from './store.ts'

/** Nome do diretório dentro de `$DSH_HOME` (ADR-09). */
export const PRIVATE_JSONL_DIR_NAME = 'btw-sidecar'

/** Versão do formato de linha (D3); linha com outra versão é descartada. */
const RECORD_VERSION = 1

/** Teto de bytes de UMA linha JSON aceita por `parseRecord` (1 MiB). */
export const MAX_RECORD_BYTES = 1024 * 1024

/** Teto de bytes lidos de um arquivo de sessão (D7/`maxFileBytes`). */
const DEFAULT_MAX_FILE_BYTES = 8 * 1024 * 1024

/** Teto de bytes lidos no total por `loadAll` (leitura parcial além disso). */
const MAX_TOTAL_READ_BYTES = 32 * 1024 * 1024

/** Teto de entradas de diretório varridas por `purge`. */
const MAX_DIR_ENTRIES = 10_000

/** Intervalo padrão da poda periódica (1 h). */
const DEFAULT_PURGE_INTERVAL_MS = 3_600_000

/** `mtime` mínimo de um temporário para a limpeza considerá-lo abandonado. */
const STALE_TMP_MS = 10 * 60_000

/** Um dia em ms (TTL é `ttlDays` dias). */
const DAY_MS = 86_400_000

/** Nome de arquivo de sessão aceito (D2): hex minúsculo + `.jsonl`. */
const FILE_NAME_PATTERN = /^[0-9a-f]{32}\.jsonl$/u

/** Nome de temporário aceito: `<alvo>.<12 hex>.tmp` (D2/PASSO 3). */
const TMP_NAME_PATTERN = /^[0-9a-f]{32}\.jsonl\.[0-9a-f]{12}\.tmp$/u

/** `false`/`undefined` viram o padrão congelado (nunca redefine defaults). */
function positiveInteger(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback
}

/** Limites efetivos de uma config (`ttlDays`/`maxRecords`), relidos por operação. */
interface JsonlLimits {
  readonly ttlMs: number
  readonly maxRecords: number
}

/**
 * Normaliza `privateJsonl.{ttlDays,maxRecords}` (D5); valor inválido cai nos
 * padrões do `DEFAULT_BTW_CONFIG` (§5.4) — nunca redefine defaults.
 */
function limitsOf(config: BtwConfig): JsonlLimits {
  const ttlDays = positiveInteger(config.privateJsonl.ttlDays, DEFAULT_BTW_CONFIG.privateJsonl.ttlDays)
  const maxRecords = positiveInteger(config.privateJsonl.maxRecords, DEFAULT_BTW_CONFIG.privateJsonl.maxRecords)
  return { ttlMs: ttlDays * DAY_MS, maxRecords }
}

/** `true` para objeto JSON não-nulo (exclui arrays). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Código errno de um `unknown` (ou `EUNKNOWN`). */
function codeOf(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const code = (error as { readonly code?: unknown }).code
    if (typeof code === 'string' && code !== '') return code
  }
  return 'EUNKNOWN'
}

/** Erro de FS sintético com `code` errno (D7: relatório nunca leva conteúdo). */
function fsError(code: string, message: string): NodeJS.ErrnoException {
  const error = new Error(message) as NodeJS.ErrnoException
  error.code = code
  return error
}

/** Avisadores injetáveis (nunca lançam do lado de dentro da porta). */
type Emit = (message: string) => void

/** Scheduler mínimo da poda periódica (injetável; padrão `setInterval`). */
interface JsonlScheduler {
  every(fn: () => void, ms: number): () => void
}

/** Scheduler padrão: `setInterval(...).unref()` (não segura o processo vivo). */
const DEFAULT_SCHEDULER: JsonlScheduler = {
  every(fn: () => void, ms: number): () => void {
    const timer = setInterval(fn, ms)
    if (typeof timer.unref === 'function') timer.unref()
    return () => { clearInterval(timer) }
  },
}

/** Opções de {@link createPrivateJsonlPort}. */
export interface PrivateJsonlOptions {
  /** Home do processo (`getHomeDir(ctx)`), **absoluto**; relativo ⇒ degrada (D1). */
  readonly homeDir: string
  /** Config efetiva; `ttlDays`/`maxRecords` relidos a cada operação (D5). */
  readonly getConfig: () => BtwConfig
  /** Relógio em ms (padrão `Date.now`); nunca dorme. */
  readonly clock?: { now(): number }
  /** Scheduler da poda periódica (padrão `setInterval(...).unref()`). */
  readonly scheduler?: JsonlScheduler
  /** Plataforma (`process.platform`); `win32` recusa a porta (D6). */
  readonly platform?: NodeJS.Platform
  /** Aviso (1× por código de erro, nunca com conteúdo de troca — D7). */
  readonly warn?: (message: string) => void
  /** Informativo (1 linha na criação da porta). */
  readonly info?: (message: string) => void
  /** Intervalo da poda periódica em ms (padrão 3_600_000). */
  readonly purgeIntervalMs?: number
  /** Teto de bytes de UM arquivo de sessão (padrão 8 MiB). */
  readonly maxFileBytes?: number
  /** Sufixo do temporário (padrão 12 hex de `randomBytes`; injetável no teste do link plantado). */
  readonly tmpSuffix?: () => string
}

/**
 * Hash do `sessionId` usado como nome de arquivo (D2).
 * @param sessionId - id da sessão-pai.
 * @returns 32 hex minúsculos de `sha256(sessionId)` (path-safe por construção).
 */
export function hashSessionId(sessionId: string): string {
  return createHash('sha256').update(sessionId, 'utf8').digest('hex').slice(0, 32)
}

/** Valida/normaliza o `usage` de uma troca (só os campos do contrato). */
function parseUsage(raw: unknown): BtwUsage | undefined {
  if (!isRecord(raw)) return undefined
  const fields = ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens'] as const
  const values: Record<(typeof fields)[number], number> = {
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
  }
  for (const field of fields) {
    const value = raw[field]
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
    values[field] = value
  }
  const nullable = (key: 'cacheHitRatio' | 'costUsd'): number | null | undefined => {
    const value = raw[key]
    if (value === undefined || value === null) return null
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined
  }
  const cacheHitRatio = nullable('cacheHitRatio')
  const costUsd = nullable('costUsd')
  if (cacheHitRatio === undefined || costUsd === undefined) return undefined
  return {
    inputTokens: values.inputTokens,
    cacheReadTokens: values.cacheReadTokens,
    cacheWriteTokens: values.cacheWriteTokens,
    outputTokens: values.outputTokens,
    cacheHitRatio,
    costUsd,
  }
}

/** `degraded` aceito por `parseRecord` (união fechada do `wire.ts`). */
function parseDegraded(raw: unknown): BtwExchange['degraded'] | undefined {
  if (raw === undefined) return undefined
  return raw === 'tool-call-attempt' || raw === 'max-tokens' ? raw : undefined
}

/**
 * Serializa UMA troca na linha de disco (D3/D4) — a única forma de escrever no
 * arquivo. Aplica `redactSecrets` a `question`/`answer` **só na cópia de
 * disco**, remove `reasoning` e qualquer campo desconhecido, e normaliza o
 * `usage` aos campos do contrato.
 * @param sessionId - id da sessão-pai (vai dentro da linha; D2).
 * @param exchange - troca do fio (nunca é mutada).
 * @returns a linha JSON (sem `\n`) pronta para o arquivo.
 */
export function serializeRecord(sessionId: string, exchange: BtwExchange): string {
  const source = isRecord(exchange as unknown) ? exchange as unknown as Record<string, unknown> : {}
  const usage = parseUsage(source['usage'])
  const degraded = parseDegraded(source['degraded'])
  return JSON.stringify({
    v: RECORD_VERSION,
    sessionId,
    exchange: {
      id: typeof source['id'] === 'string' ? source['id'] : '',
      question: typeof source['question'] === 'string' ? redactSecrets(source['question']) : '',
      answer: typeof source['answer'] === 'string' ? redactSecrets(source['answer']) : '',
      at: typeof source['at'] === 'string' ? source['at'] : '',
      ...usage === undefined ? {} : { usage },
      ...degraded === undefined ? {} : { degraded },
      openTurn: source['openTurn'] === true,
    },
  })
}

/** Valida a troca de uma linha já parseada (tipos estritos; campos extras somem). */
function parseExchange(raw: unknown): BtwExchange | undefined {
  if (!isRecord(raw)) return undefined
  const id = raw['id']
  const question = raw['question']
  const answer = raw['answer']
  const at = raw['at']
  const openTurn = raw['openTurn']
  if (typeof id !== 'string' || id === '') return undefined
  if (typeof question !== 'string' || typeof answer !== 'string') return undefined
  if (typeof at !== 'string') return undefined
  if (!Number.isFinite(Date.parse(at))) return undefined
  if (typeof openTurn !== 'boolean') return undefined
  const rawUsage = raw['usage']
  const usage = rawUsage === undefined ? undefined : parseUsage(rawUsage)
  if (rawUsage !== undefined && usage === undefined) return undefined
  const rawDegraded = raw['degraded']
  const degraded = parseDegraded(rawDegraded)
  if (rawDegraded !== undefined && degraded === undefined) return undefined
  return {
    id,
    question,
    answer,
    at,
    ...usage === undefined ? {} : { usage },
    ...degraded === undefined ? {} : { degraded },
    openTurn,
  }
}

/**
 * Valida UMA linha de disco (PASSO 2/3): versão, tipos, teto de tamanho e
 * `sessionId` conferido contra o hash do nome do arquivo.
 * @param line - linha crua (sem `\n`).
 * @param expectedHash - hash do nome do arquivo (`hashSessionId`).
 * @returns `{ sessionId, exchange }` ou `undefined` (linha descartada).
 */
export function parseRecord(line: string, expectedHash: string): { sessionId: string; exchange: BtwExchange } | undefined {
  if (typeof line !== 'string' || line === '') return undefined
  if (line.length > MAX_RECORD_BYTES || Buffer.byteLength(line, 'utf8') > MAX_RECORD_BYTES) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return undefined
  }
  if (!isRecord(parsed)) return undefined
  if (parsed['v'] !== RECORD_VERSION) return undefined
  const sessionId = parsed['sessionId']
  if (typeof sessionId !== 'string' || sessionId === '') return undefined
  if (hashSessionId(sessionId) !== expectedHash) return undefined
  const exchange = parseExchange(parsed['exchange'])
  if (exchange === undefined) return undefined
  return { sessionId, exchange }
}

/** Chave de ordenação estável por `at` e, no empate, por `id`. */
function compareByAtThenId(a: { readonly at: string; readonly id: string }, b: { readonly at: string; readonly id: string }): number {
  const left = Date.parse(a.at)
  const right = Date.parse(b.at)
  if (left !== right) return left - right
  if (a.id < b.id) return -1
  if (a.id > b.id) return 1
  return 0
}

/**
 * Aplica o TTL e o máximo **global** (D5): primeiro descarta os registros com
 * `at` não parseável, depois os expirados (`now − at > ttlMs`; exatamente no
 * limite fica) e por fim os mais antigos além de `max` (desempate por `id`).
 * @param rows - registros com `at` ISO-8601 e `id`.
 * @param now - instante de referência (ms).
 * @param ttlMs - TTL em ms.
 * @param max - máximo de registros mantidos (os mais novos).
 * @returns `keep` em ordem crescente de `at` (desempate por `id`) e `dropped`.
 */
export function selectSurvivors<T extends { readonly at: string; readonly id: string }>(
  rows: readonly T[],
  now: number,
  ttlMs: number,
  max: number,
): { keep: T[]; dropped: T[] } {
  const dropped: T[] = []
  const survivors: { readonly row: T; readonly at: number }[] = []
  for (const row of rows) {
    const at = typeof row?.at === 'string' ? Date.parse(row.at) : Number.NaN
    if (!Number.isFinite(at)) {
      dropped.push(row)
      continue
    }
    if (now - at > ttlMs) {
      dropped.push(row)
      continue
    }
    survivors.push({ row, at })
  }
  survivors.sort((a, b) => {
    if (a.at !== b.at) return a.at - b.at
    if (a.row.id < b.row.id) return -1
    if (a.row.id > b.row.id) return 1
    return 0
  })
  const limit = typeof max === 'number' && Number.isFinite(max) ? Math.max(0, Math.floor(max)) : survivors.length
  const excess = survivors.length - limit
  if (excess > 0) {
    for (let index = 0; index < excess; index += 1) {
      const victim = survivors[index]
      if (victim !== undefined) dropped.push(victim.row)
    }
  }
  const kept = excess > 0 ? survivors.slice(excess) : survivors
  return { keep: kept.map(entry => entry.row), dropped }
}

/** Operação enfileirada por arquivo (save vazio/`remove` ⇒ unlink). */
type QueueOperation =
  | { readonly kind: 'write'; readonly lines: readonly string[] }
  | { readonly kind: 'remove' }

/** Fila de UMA sessão (por hash): coalescência + serialização. */
interface FileQueue {
  active: boolean
  op: QueueOperation | undefined
  readonly waiters: (() => void)[]
}

/** Orçamento de leitura total do `loadAll` (32 MiB; parcial ao esgotar). */
interface ReadBudget {
  remaining: number
  exhausted: boolean
}

/** Registro validado de UM arquivo (sessão + troca). */
interface ParsedRow {
  readonly sessionId: string
  readonly exchange: BtwExchange
}

/** Resultado de uma poda. */
interface PurgeResult {
  readonly removedRecords: number
  readonly removedFiles: number
}

/** Resultado vazio de poda (congelado: nunca entregue mutável). */
const EMPTY_PURGE: PurgeResult = Object.freeze({ removedRecords: 0, removedFiles: 0 })

/** Mapa vazio (novo por chamada: o contrato devolve `ReadonlyMap`). */
function emptyLoadResult(): Map<string, readonly BtwExchange[]> {
  return new Map()
}

/**
 * Porta `private-jsonl` do fio lateral (ADR-09; R6/N5) — ver o TSDoc do módulo
 * para as decisões D1–D7, o formato e as garantias. `degraded` vira `true` na
 * primeira falha de FS e todas as operações seguintes são no-op (o store volta
 * a `memory`).
 */
export class PrivateJsonlPort implements ThreadPersistencePort {
  readonly #getConfig: () => BtwConfig
  readonly #now: () => number
  readonly #scheduler: JsonlScheduler | undefined
  readonly #platform: NodeJS.Platform
  readonly #warn: Emit
  readonly #info: Emit
  readonly #purgeIntervalMs: number
  readonly #maxFileBytes: number
  readonly #tmpSuffix: () => string
  readonly #fallback: JsonlLimits
  readonly #fileQueues = new Map<string, FileQueue>()
  readonly #counts = new Map<string, number>()
  readonly #drains = new Set<Promise<void>>()
  readonly #warned = new Set<string>()
  #dir = ''
  #initialization: Promise<void> | undefined
  #stopScheduler: (() => void) | undefined
  #purgeScheduled = false
  #disposeRequested = false
  #disposed = false
  #degraded = false

  /**
   * Cria a porta (síncrona); a inicialização do diretório é preguiçosa e
   * assíncrona na primeira operação (`loadAll`/`save`/…). A criação só valida
   * `homeDir`/`platform` e emite a linha `info` (D1/D6).
   * @param options - home, config reativa, relógio, scheduler e injetáveis.
   */
  constructor(options: PrivateJsonlOptions) {
    this.#getConfig = options.getConfig
    const clock = options.clock
    this.#now = clock === undefined ? () => Date.now() : () => clock.now()
    this.#platform = options.platform ?? process.platform
    this.#warn = typeof options.warn === 'function' ? options.warn : () => {}
    this.#info = typeof options.info === 'function' ? options.info : () => {}
    this.#purgeIntervalMs = positiveInteger(options.purgeIntervalMs, DEFAULT_PURGE_INTERVAL_MS)
    this.#maxFileBytes = positiveInteger(options.maxFileBytes, DEFAULT_MAX_FILE_BYTES)
    this.#tmpSuffix = typeof options.tmpSuffix === 'function'
      ? options.tmpSuffix
      : () => randomBytes(6).toString('hex')
    this.#scheduler = options.scheduler ?? DEFAULT_SCHEDULER
    let fallback: JsonlLimits
    try {
      fallback = limitsOf(options.getConfig())
    } catch {
      fallback = limitsOf(DEFAULT_BTW_CONFIG)
    }
    this.#fallback = fallback

    const homeDir = typeof options.homeDir === 'string' ? options.homeDir : ''
    if (this.#platform === 'win32') {
      this.#degrade('EPLATFORM', 'platform')
      return
    }
    if (homeDir === '' || !isAbsolute(homeDir)) {
      this.#degrade('EINVAL', 'homeDir')
      return
    }
    this.#dir = join(homeDir, PRIVATE_JSONL_DIR_NAME)
    this.#emitInfo()
    this.#startScheduler()
  }

  /** `true` após uma falha de FS: o store passa a operar só em memória (D7). */
  get degraded(): boolean {
    return this.#degraded
  }

  /**
   * Carrega todos os fios persistidos: inicializa o diretório, lê cada arquivo
   * válido (teto de 32 MiB no total; excedeu ⇒ aviso e parcial), descarta
   * linhas inválidas/estrangeiras, aplica TTL e devolve
   * `Map<sessionId, BtwExchange[]>` em ordem crescente de `at` (desempate por
   * `id`). Nunca lança.
   */
  async loadAll(): Promise<ReadonlyMap<string, readonly BtwExchange[]>> {
    const result = emptyLoadResult()
    try {
      await this.#ensureInitialized()
      if (this.#isDead()) return result
      const limits = this.#limits()
      const now = this.#now()
      let entries: string[]
      try {
        entries = readdirSync(this.#dir)
      } catch (error) {
        this.#degrade(codeOf(error), 'loadAll')
        return result
      }
      const budget: ReadBudget = { remaining: MAX_TOTAL_READ_BYTES, exhausted: false }
      for (const name of entries) {
        if (!FILE_NAME_PATTERN.test(name)) continue
        const hash = name.slice(0, 32)
        let lines: string[] | undefined
        try {
          lines = this.#readLines(join(this.#dir, name), budget)
        } catch (error) {
          this.#degrade(codeOf(error), 'loadAll')
          return result
        }
        if (budget.exhausted) {
          this.#warnOnce('budget', '[dsh-btw] private-jsonl: read budget exhausted; loading a partial side thread')
          break
        }
        if (lines === undefined) continue
        const groups = new Map<string, { at: number; exchange: BtwExchange }[]>()
        let total = 0
        for (const line of lines) {
          if (line === '') continue
          const parsed = parseRecord(line, hash)
          if (parsed === undefined) continue
          const at = Date.parse(parsed.exchange.at)
          if (!Number.isFinite(at)) continue
          if (now - at > limits.ttlMs) continue
          const group = groups.get(parsed.sessionId)
          if (group === undefined) groups.set(parsed.sessionId, [{ at, exchange: parsed.exchange }])
          else group.push({ at, exchange: parsed.exchange })
          total += 1
        }
        this.#counts.set(hash, total)
        for (const [sessionId, rows] of groups) {
          rows.sort((a, b) => {
            if (a.at !== b.at) return a.at - b.at
            if (a.exchange.id < b.exchange.id) return -1
            if (a.exchange.id > b.exchange.id) return 1
            return 0
          })
          if (result.size >= MAX_DIR_ENTRIES) break
          result.set(sessionId, rows.map(row => row.exchange))
        }
      }
      return result
    } catch (error) {
      this.#degrade(codeOf(error), 'loadAll')
      return result
    }
  }

  /**
   * Substitui o fio INTEIRO da sessão (nunca concatena): aplica o TTL, redige a
   * cópia de disco, grava atômico e remove o arquivo quando o fio fica vazio.
   * Agenda `purge()` quando o total passa do máximo global. Nunca lança.
   */
  async save(sessionId: string, exchanges: readonly BtwExchange[]): Promise<void> {
    try {
      await this.#ensureInitialized()
      if (this.#isDead()) return
      if (typeof sessionId !== 'string' || sessionId === '' || !Array.isArray(exchanges)) return
      const limits = this.#limits()
      const now = this.#now()
      const rows = exchanges.filter((exchange): exchange is BtwExchange => isRecord(exchange)
        && typeof exchange['id'] === 'string' && exchange['id'] !== ''
        && typeof exchange['at'] === 'string')
      const kept = selectSurvivors(rows, now, limits.ttlMs, Number.MAX_SAFE_INTEGER).keep
      const lines = kept.map(exchange => serializeRecord(sessionId, exchange))
      const hash = hashSessionId(sessionId)
      if (lines.length === 0) {
        await this.#enqueue(hash, { kind: 'remove' })
        this.#counts.delete(hash)
      } else {
        await this.#enqueue(hash, { kind: 'write', lines })
        this.#counts.set(hash, lines.length)
      }
      this.#maybeSchedulePurge()
    } catch (error) {
      this.#degrade(codeOf(error), 'save')
    }
  }

  /** Remove o fio persistido da sessão (ignora `ENOENT`). Nunca lança. */
  async remove(sessionId: string): Promise<void> {
    try {
      await this.#ensureInitialized()
      if (this.#isDead()) return
      if (typeof sessionId !== 'string' || sessionId === '') return
      const hash = hashSessionId(sessionId)
      await this.#enqueue(hash, { kind: 'remove' })
      this.#counts.delete(hash)
    } catch (error) {
      this.#degrade(codeOf(error), 'remove')
    }
  }

  /**
   * Varre o diretório (teto de 10 mil entradas), aplica `selectSurvivors`
   * global, reescreve só os arquivos alterados, apaga os temporários
   * abandonados (> 10 min) e os arquivos que ficaram vazios. Nunca toca nomes
   * fora do padrão. Nunca lança.
   */
  async purge(): Promise<{ readonly removedRecords: number; readonly removedFiles: number }> {
    try {
      await this.#ensureInitialized()
      if (this.#isDead()) return EMPTY_PURGE
      return await this.#purgeOnce()
    } catch (error) {
      this.#degrade(codeOf(error), 'purge')
      return EMPTY_PURGE
    }
  }

  /** Para a poda periódica e aguarda as escritas em voo (nunca lança). */
  async dispose(): Promise<void> {
    try {
      if (this.#disposeRequested) {
        await this.#awaitDrains()
        return
      }
      this.#disposeRequested = true
      const stop = this.#stopScheduler
      this.#stopScheduler = undefined
      if (stop !== undefined) {
        try {
          stop()
        } catch {
          /* desfazer o scheduler nunca derruba o dispose */
        }
      }
      await this.#awaitDrains()
      this.#disposed = true
      this.#fileQueues.clear()
      this.#counts.clear()
    } catch {
      /* o contrato do dispose é nunca lançar */
    }
  }

  // ── internos ─────────────────────────────────────────────────────────────

  /** `true` quando a porta não pode mais operar (degradada, descartada ou fechando). */
  #isDead(): boolean {
    return this.#degraded || this.#disposed || this.#disposeRequested
  }

  /** Limites efetivos (config reativa); config hostil cai no último valor válido. */
  #limits(): JsonlLimits {
    try {
      return limitsOf(this.#getConfig())
    } catch {
      return this.#fallback
    }
  }

  /** Emite a linha `info` única da criação (D1/PASSO 4). */
  #emitInfo(): void {
    const ttlDays = Math.round(this.#fallback.ttlMs / DAY_MS)
    const line = `[dsh-btw] persistence=private-jsonl: side exchanges (question and answer, never reasoning) `
      + `are stored in ${this.#dir} with owner-only permissions; ttl=${ttlDays}d max=${this.#fallback.maxRecords} records`
    this.#emit(this.#info, line)
  }

  /** Registra a poda periódica no scheduler injetado (desfeita em `dispose`). */
  #startScheduler(): void {
    const scheduler = this.#scheduler
    if (scheduler === undefined) return
    try {
      this.#stopScheduler = scheduler.every(() => {
        void this.purge()
      }, this.#purgeIntervalMs)
    } catch (error) {
      this.#degrade(codeOf(error), 'scheduler')
    }
  }

  /** Chama um avisador engolindo exceção (diagnóstico nunca derruba a porta). */
  #emit(emit: Emit, message: string): void {
    try {
      emit(message)
    } catch {
      /* um avisador que lança não pode derrubar a porta */
    }
  }

  /**
   * Degrada a porta na PRIMEIRA falha (D7): para a poda periódica e emite 1
   * aviso por código de erro, sem nenhum conteúdo de troca.
   */
  #degrade(code: string, operation: string): void {
    if (this.#degraded) return
    this.#degraded = true
    const stop = this.#stopScheduler
    this.#stopScheduler = undefined
    if (stop !== undefined) {
      try {
        stop()
      } catch {
        /* parar a poda nunca derruba a degradação */
      }
    }
    if (this.#warned.has(code)) return
    this.#warned.add(code)
    this.#emit(this.#warn, `[dsh-btw] private-jsonl unavailable (${code} during ${operation}); the side thread stays in memory`)
  }

  /** Aviso diagnóstico 1× por chave (nunca degrada a porta). */
  #warnOnce(key: string, message: string): void {
    if (this.#warned.has(key)) return
    this.#warned.add(key)
    this.#emit(this.#warn, message)
  }

  /** Inicialização preguiçosa: cria/endurece o diretório e roda a poda inicial. */
  #ensureInitialized(): Promise<void> {
    if (this.#isDead()) return Promise.resolve()
    if (this.#initialization !== undefined) return this.#initialization
    this.#initialization = this.#initialize()
    return this.#initialization
  }

  /** Corpo da inicialização (nunca rejeita: falha degrada). */
  async #initialize(): Promise<void> {
    try {
      this.#ensureDirectory()
      await this.#purgeOnce()
    } catch (error) {
      this.#degrade(codeOf(error), 'init')
    }
  }

  /**
   * Cria o diretório com 0700 ou endurece um pré-existente; recusa *symlink*,
   * não-diretório e volume que não honra modos POSIX (PASSO 3/D1).
   */
  #ensureDirectory(): void {
    const dir = this.#dir
    let existing: ReturnType<typeof lstatSync> | undefined
    try {
      existing = lstatSync(dir)
    } catch (error) {
      if (codeOf(error) !== 'ENOENT') throw error
    }
    if (existing === undefined) {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
    } else {
      if (existing.isSymbolicLink()) throw fsError('ELOOP', 'refusing a symbolic link at the sidecar directory')
      if (!existing.isDirectory()) throw fsError('ENOTDIR', 'refusing a non-directory at the sidecar directory')
    }
    chmodSync(dir, 0o700)
    const stat = statSync(dir)
    if ((stat.mode & 0o077) !== 0) {
      throw fsError('EPERM', 'the filesystem does not honour owner-only permissions')
    }
  }

  /**
   * Lê um arquivo de sessão sem confiar no caminho (modelo ORQ): abre com
   * `O_RDONLY|O_NOFOLLOW|O_NONBLOCK` e confere no DESCRITOR (regular e ≤
   * `maxFileBytes`), lendo até `size+1` bytes. `undefined` = ausente/recusado
   * (nunca lança por link/FIFO/diretório/grande demais); erro de FS propaga.
   */
  #readLines(file: string, budget?: ReadBudget): string[] | undefined {
    let fd: number
    try {
      fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    } catch (error) {
      const code = codeOf(error)
      if (code === 'ENOENT') return undefined
      if (code === 'ELOOP' || code === 'EMLINK') return undefined
      throw error
    }
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile()) return undefined
      if (stat.size > this.#maxFileBytes) return undefined
      if (budget !== undefined) {
        if (stat.size > budget.remaining) {
          budget.exhausted = true
          return undefined
        }
        budget.remaining -= stat.size
      }
      const buffer = Buffer.allocUnsafe(stat.size + 1)
      let length = 0
      for (;;) {
        const read = readSync(fd, buffer, length, buffer.length - length, null)
        if (read === 0) break
        length += read
        if (length === buffer.length) return undefined
      }
      const text = buffer.toString('utf8', 0, length)
      return text === '' ? [] : text.split('\n')
    } finally {
      closeSync(fd)
    }
  }

  /** Caminho do arquivo da sessão (`<hash>.jsonl`). */
  #fileOf(hash: string): string {
    return join(this.#dir, `${hash}.jsonl`)
  }

  /** Enfileira a operação de UM arquivo e resolve quando ela (ou a sucessora) grava. */
  #enqueue(hash: string, op: QueueOperation): Promise<void> {
    if (this.#isDead()) return Promise.resolve()
    let entry = this.#fileQueues.get(hash)
    if (entry === undefined) {
      entry = { active: false, op: undefined, waiters: [] }
      this.#fileQueues.set(hash, entry)
    }
    entry.op = op
    const promise = new Promise<void>((resolve) => { entry.waiters.push(resolve) })
    if (!entry.active) {
      entry.active = true
      const drain = this.#drain(hash, entry)
      this.#drains.add(drain)
      void drain.then(() => { this.#drains.delete(drain) }, () => { this.#drains.delete(drain) })
    }
    return promise
  }

  /** Drena a fila de UM arquivo (coalescência: só o último `op` pendente executa). */
  async #drain(hash: string, entry: FileQueue): Promise<void> {
    try {
      while (entry.op !== undefined) {
        const op = entry.op
        entry.op = undefined
        const waiters = entry.waiters.splice(0)
        try {
          await this.#applyOperation(hash, op)
        } catch (error) {
          this.#degrade(codeOf(error), op.kind)
        } finally {
          for (const resolve of waiters) resolve()
        }
      }
    } finally {
      entry.active = false
      if (entry.op === undefined && entry.waiters.length === 0) this.#fileQueues.delete(hash)
    }
  }

  /** Aplica a operação: escrita atômica 0600 ou `unlink` (ignora `ENOENT`). */
  async #applyOperation(hash: string, op: QueueOperation): Promise<void> {
    if (this.#degraded) return
    const file = this.#fileOf(hash)
    if (op.kind === 'remove') {
      try {
        unlinkSync(file)
      } catch (error) {
        if (codeOf(error) !== 'ENOENT') throw error
      }
      return
    }
    this.#writeAtomic(file, op.lines.length === 0 ? '' : `${op.lines.join('\n')}\n`)
  }

  /**
   * Escrita atômica (PASSO 3): temporário `<alvo>.<sufixo>.tmp` aberto com `wx`
   * e modo 0600, `fchmod` pelo descritor (a *umask* pode ter tirado bits),
   * conteúdo, e `rename` sobre o alvo (um *symlink* no alvo é substituído,
   * nunca atravessado). Em falha, o temporário é removido antes de propagar.
   */
  #writeAtomic(file: string, content: string): void {
    const suffix = this.#tmpSuffix()
    if (typeof suffix !== 'string' || !/^[0-9a-f]{1,64}$/u.test(suffix)) {
      throw fsError('EINVAL', 'invalid temporary suffix')
    }
    const tmp = `${file}.${suffix}.tmp`
    try {
      const fd = openSync(tmp, 'wx', 0o600)
      try {
        fchmodSync(fd, 0o600)
        writeFileSync(fd, content)
      } finally {
        closeSync(fd)
      }
      renameSync(tmp, file)
    } catch (error) {
      try {
        rmSync(tmp, { force: true })
      } catch {
        /* nada a limpar (ou nada que se possa limpar): o erro original prevalece */
      }
      throw error
    }
  }

  /** Soma dos registros conhecidos no índice interno (para o máximo global). */
  #totalRecords(): number {
    let total = 0
    for (const count of this.#counts.values()) total += count
    return total
  }

  /** Agenda `purge()` numa microtarefa quando o total passa de `maxRecords` (D5). */
  #maybeSchedulePurge(): void {
    if (this.#purgeScheduled || this.#isDead()) return
    if (this.#totalRecords() <= this.#limits().maxRecords) return
    this.#purgeScheduled = true
    queueMicrotask(() => {
      this.#purgeScheduled = false
      void this.purge()
    })
  }

  /** Aguarda todas as filas de escrita em voo (nunca rejeita). */
  async #awaitDrains(): Promise<void> {
    while (this.#drains.size > 0) {
      await Promise.allSettled([...this.#drains])
    }
  }

  /** Poda de fato (chamada pela inicialização e pelo scheduler). */
  async #purgeOnce(): Promise<PurgeResult> {
    const limits = this.#limits()
    const now = this.#now()
    let entries: string[]
    try {
      entries = readdirSync(this.#dir)
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return EMPTY_PURGE
      throw error
    }
    if (entries.length > MAX_DIR_ENTRIES) {
      this.#warnOnce('entries', `[dsh-btw] private-jsonl: more than ${MAX_DIR_ENTRIES} entries; purging a part`)
      entries = entries.slice(0, MAX_DIR_ENTRIES)
    }
    for (const name of entries) {
      if (!TMP_NAME_PATTERN.test(name)) continue
      const file = join(this.#dir, name)
      try {
        const stat = lstatSync(file)
        if (now - stat.mtimeMs > STALE_TMP_MS) rmSync(file, { force: true })
      } catch {
        /* um temporário que sumiu na corrida não é falha */
      }
    }
    const files: { readonly hash: string; readonly name: string; readonly rows: ParsedRow[] }[] = []
    const flat: { fileIndex: number; rowIndex: number; at: string; id: string }[] = []
    for (const name of entries) {
      if (!FILE_NAME_PATTERN.test(name)) continue
      const hash = name.slice(0, 32)
      const lines = this.#readLines(join(this.#dir, name))
      if (lines === undefined) {
        this.#counts.delete(hash)
        continue
      }
      const rows: ParsedRow[] = []
      for (const line of lines) {
        if (line === '') continue
        const parsed = parseRecord(line, hash)
        if (parsed !== undefined) rows.push(parsed)
      }
      const fileIndex = files.length
      files.push({ hash, name, rows })
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
        const row = rows[rowIndex]
        if (row === undefined) continue
        flat.push({ fileIndex, rowIndex, at: row.exchange.at, id: row.exchange.id })
      }
    }
    const { keep } = selectSurvivors(flat, now, limits.ttlMs, limits.maxRecords)
    const keepFlags: boolean[][] = files.map(file => file.rows.map(() => false))
    for (const kept of keep) {
      const flags = keepFlags[kept.fileIndex]
      if (flags !== undefined) flags[kept.rowIndex] = true
    }
    let removedRecords = 0
    let removedFiles = 0
    for (let fileIndex = 0; fileIndex < files.length; fileIndex += 1) {
      const file = files[fileIndex]
      if (file === undefined) continue
      const flags = keepFlags[fileIndex] ?? []
      const keptRows = file.rows.filter((_, rowIndex) => flags[rowIndex] === true)
      this.#counts.set(file.hash, keptRows.length)
      if (keptRows.length === file.rows.length) continue
      removedRecords += file.rows.length - keptRows.length
      if (keptRows.length === 0) {
        await this.#enqueue(file.hash, { kind: 'remove' })
        this.#counts.delete(file.hash)
        removedFiles += 1
        continue
      }
      keptRows.sort((a, b) => compareByAtThenId(
        { at: a.exchange.at, id: a.exchange.id },
        { at: b.exchange.at, id: b.exchange.id },
      ))
      await this.#enqueue(file.hash, {
        kind: 'write',
        lines: keptRows.map(row => serializeRecord(row.sessionId, row.exchange)),
      })
    }
    return { removedRecords, removedFiles }
  }
}

/**
 * Cria a porta `private-jsonl` (fábrica **síncrona**; o diretório só é tocado
 * na primeira operação). A composição só a cria no modo `private-jsonl`.
 * @param options - home absoluto, config reativa, relógio, scheduler e injetáveis.
 * @returns a porta pronta para o `BtwThreadStore` da F3-01.
 */
export function createPrivateJsonlPort(options: PrivateJsonlOptions): ThreadPersistencePort {
  return new PrivateJsonlPort(options)
}
