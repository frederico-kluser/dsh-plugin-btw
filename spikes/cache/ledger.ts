/**
 * Ledger persistente e atómico do spike F0-09 (PASSO 2).
 *
 * `ledger.json` = `{ capUsd, spentUsd, calls: [{ t, phase, scenario, model, usage, usd, estimated? }] }`.
 * `guard(worstCaseUsd)` aborta (exit 5 "CAP") quando `spentUsd + piorCaso > 90%` do
 * teto; `record(usage)` grava depois de CADA resposta. O arquivo vive fora do
 * repositório (estado no Mac) e a gravação é atómica (tmp + rename) para que
 * `--resume` encontre sempre um JSON válido.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { costUsd } from './cost.ts'

/** Exit code contratual de teto de gasto (run.ts). */
export const EXIT_CAP = 5

/** Erro de teto: encerra o run com exit 5 e não despacha a chamada. */
export class CapExceededError extends Error {
  readonly code = 'CAP'
  readonly spentUsd: number
  readonly worstCaseUsd: number
  readonly capUsd: number
  constructor(message: string, spentUsd: number, worstCaseUsd: number, capUsd: number) {
    super(message)
    this.name = 'CapExceededError'
    this.spentUsd = spentUsd
    this.worstCaseUsd = worstCaseUsd
    this.capUsd = capUsd
  }
}

/** Teto efetivo de gasto do spike (ROADMAP §6.5). */
export const DEFAULT_CAP_USD = 2.0

/** Fração do teto que o guard não deixa ultrapassar (PASSO 0: aborta a US$ 1,80). */
export const CAP_GUARD_RATIO = 0.9

/** Uma linha do ledger. */
export interface LedgerCall {
  readonly t: string
  readonly phase: string
  readonly scenario: string
  readonly model: string
  readonly usage: {
    inputTokens: number
    outputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
    reasoningTokens?: number
  }
  readonly usd: number
  readonly estimated?: boolean
}

/** Ledger persistente com guard de teto. */
export class Ledger {
  readonly file: string
  readonly capUsd: number
  private calls: LedgerCall[]
  private spent: number
  private closed = false

  constructor(options: { dir: string; capUsd?: number }) {
    mkdirSync(options.dir, { recursive: true, mode: 0o700 })
    this.file = join(options.dir, 'ledger.json')
    this.capUsd = options.capUsd ?? DEFAULT_CAP_USD
    this.calls = []
    this.spent = 0
    this.load()
  }

  /** Lê o ledger existente (para `--resume`/reentrada) sem duplicar chamadas. */
  private load(): void {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8'))
      if (typeof raw !== 'object' || raw === null) return
      if (typeof raw.capUsd === 'number' && Number.isFinite(raw.capUsd) && raw.capUsd > 0) {
        // Um cap explícito do CLI vence o gravado; o gravado só é aceite no resume.
        if (raw.capUsd < this.capUsd) this.capUsdOverride(raw.capUsd)
      }
      if (Array.isArray(raw.calls)) this.calls = raw.calls
      if (typeof raw.spentUsd === 'number' && Number.isFinite(raw.spentUsd) && raw.spentUsd >= 0) this.spent = raw.spentUsd
      else this.spent = this.calls.reduce((total, call) => total + (Number(call.usd) || 0), 0)
    } catch (error) {
      if (error instanceof Error && error.code === 'ENOENT') return
      // Ledger corrompido é fail-closed: não gastar sobre estado ilegível.
      throw new Error(`ledger: "${this.file}" is unreadable (${error instanceof Error ? error.message : String(error)})`)
    }
  }

  /** O ledger gravado com cap menor (resume) prevalece sobre o default. */
  private capUsdOverride(recordedCap: number): void {
    Object.defineProperty(this, 'capUsd', { value: recordedCap, writable: false, configurable: true })
  }

  /** Total gasto até agora (US$). */
  get spentUsd(): number {
    return this.spent
  }

  /** Número de chamadas registadas. */
  get callCount(): number {
    return this.calls.length
  }

  /** Limite que o guard respeita (90% do teto). */
  get guardLimitUsd(): number {
    return this.capUsd * CAP_GUARD_RATIO
  }

  /** Cópia das chamadas (relatório). */
  get allCalls(): readonly LedgerCall[] {
    return this.calls
  }

  /** `true` quando o gasto já passou do limite do guard. */
  get exhausted(): boolean {
    return this.spent > this.guardLimitUsd
  }

  /**
   * Aborta se `spent + worstCase` passaria de 90% do teto.
   * @throws {CapExceededError}
   */
  guard(worstCaseUsdValue: number, label = 'call'): void {
    const projected = this.spent + Math.max(0, worstCaseUsdValue)
    if (projected > this.guardLimitUsd) {
      throw new CapExceededError(
        `CAP: ${label}: spent $${this.spent.toFixed(4)} + worst-case $${Math.max(0, worstCaseUsdValue).toFixed(4)}`
          + ` > 90% of $${this.capUsd.toFixed(2)}; aborting before spend`,
        this.spent,
        worstCaseUsdValue,
        this.capUsd,
      )
    }
  }

  /**
   * Regista uma resposta real. `usage` deve ser o do provedor (pai ou lateral).
   * @returns o custo estimado em US$
   */
  record(options: {
    phase: string
    scenario: string
    model: string
    usage: unknown
    at?: Date | number
    estimated?: boolean
    /** Custo REAL já apurado (ex.: `usage.cost` do OpenRouter); vence a tabela. */
    usd?: number
  }): number {
    const usage = normalizeUsage(options.usage)
    const at = options.at ?? Date.now()
    const usd = typeof options.usd === 'number' && Number.isFinite(options.usd) && options.usd >= 0
      ? options.usd
      : costUsd(usage, options.model, at)
    this.calls.push({
      t: new Date(typeof at === 'number' ? at : at.getTime()).toISOString(),
      phase: options.phase,
      scenario: options.scenario,
      model: options.model,
      usage,
      usd,
      ...options.estimated === true ? { estimated: true } : {},
    })
    this.spent += usd
    this.persist()
    return usd
  }

  /** Grava o estado de forma atómica com permissões 0600. */
  persist(): void {
    if (this.closed) return
    const payload = JSON.stringify({
      capUsd: this.capUsd,
      spentUsd: Number(this.spent.toFixed(8)),
      calls: this.calls,
    }, null, 2)
    const temporary = `${this.file}.tmp-${process.pid}`
    writeFileSync(temporary, `${payload}\n`, { mode: 0o600 })
    renameSync(temporary, this.file)
  }

  /** Impede gravações posteriores (fecho). */
  close(): void {
    this.closed = true
  }
}

/** Normaliza `usage` do DSH para o subconjunto do ledger (nunca valores negativos). */
export function normalizeUsage(raw: unknown): LedgerCall['usage'] {
  const value = typeof raw === 'object' && raw !== null ? raw : {}
  const count = (key: string): number => {
    const v = value[key]
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0
  }
  const out = {
    inputTokens: count('inputTokens'),
    outputTokens: count('outputTokens'),
    cacheReadTokens: count('cacheReadTokens'),
    cacheWriteTokens: count('cacheWriteTokens'),
  }
  const reasoning = typeof value.reasoningTokens === 'number' && Number.isFinite(value.reasoningTokens)
    && value.reasoningTokens > 0 ? value.reasoningTokens : 0
  return reasoning > 0 ? { ...out, reasoningTokens: reasoning } : out
}

/** Cria o diretório de estado do spike (Mac: HD externo; G2). */
export function ensureStateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  mkdirSync(join(dir, 'results'), { recursive: true, mode: 0o700 })
  mkdirSync(join(dir, 'home'), { recursive: true, mode: 0o700 })
  mkdirSync(dirname(join(dir, 'ledger.json')), { recursive: true, mode: 0o700 })
}
