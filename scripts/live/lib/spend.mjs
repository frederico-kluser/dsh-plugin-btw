/**
 * Spend cap, pessimistic pre-call estimate and route pricing of the F1-10 real
 * validation (ROADMAP F1-10 PASSO 2; §6.5).
 *
 * The cap is FORCED to at most US$ 0,50 (a larger `--cap-usd` is refused), and
 * the guard aborts when the already-spent total plus a PESSIMISTIC estimate of
 * the next request would pass 90 % of the cap — the next request is never sent.
 *
 * Cost always comes from the F1-05 pure functions (`estimateCost`); this module
 * only supplies the route price data and the conservative pre-call estimate:
 *   worst case = prefix tokens × miss price + maxTokens × output price
 * with the HIGHER of off-peak/peak for a table-backed route, and the route
 * override (flat) when one is configured.
 */

import { estimateCost, isPeak, priceFor } from '../../../src/host/cost.ts'

/** Hard ceiling of this task (ROADMAP §6.5: teto US$ 0,50). */
export const MAX_CAP_USD = 0.5

/** Fraction of the cap the guard refuses to cross (the lead ordered abort at 90 %). */
export const GUARD_RATIO = 0.9

/**
 * Effective OpenRouter/Wafer prices measured by the F0-09 spike on
 * `deepseek/deepseek-v4.1-flash` (US$ per 1M tokens; hit = cache read).
 * The route is third-party: these are NOT the official §3.6 numbers and are
 * used only for this task's cost report/guard (see docs/validation/f1-real.md).
 */
export const OPENROUTER_WAFER_PRICING = Object.freeze({ hit: 0.018, miss: 0.0503, out: 0.48, write: 0 })

/**
 * Conservative route price for the cap: the higher of the F0-09 effective
 * Wafer price and the model's pi-ai/OpenRouter catalog price
 * (`input 0.00576 · output 0.72 · cacheRead 0.0054` per 1M), so underestimating
 * the bill is impossible.
 */
export const OPENROUTER_PESSIMISTIC_PRICING = Object.freeze({ hit: 0.018, miss: 0.0503, out: 0.72, write: 0 })

/**
 * Build an `estimateCost` price-table override for one route from a flat price.
 * @param {{ provider?: string, model: string }} route route the override belongs to.
 * @param {{ hit: number, miss: number, out: number, write?: number }} pricing US$ per 1M tokens.
 * @returns {Record<string, { offPeak: object, peak: object }>} override accepted by `CostOptions.pricingOverride`.
 */
export function routeOverride(route, pricing) {
  const entry = Object.freeze({
    hit: pricing.hit,
    miss: pricing.miss,
    out: pricing.out,
    write: pricing.write ?? 0,
  })
  const key = route.provider === undefined ? route.model : `${route.provider}/${route.model}`
  return Object.freeze({ [key]: Object.freeze({ offPeak: entry, peak: entry }) })
}

/**
 * Official-table projection override for the measured route: the §3.6 flash
 * prices applied to the route's usage. The K3 KPI is defined over the product
 * price table, so the projection is how the measured tokens are scored; the
 * OpenRouter route itself is also reported with its own prices.
 * @param {{ provider?: string, model: string }} route measured route.
 * @param {'offPeak' | 'peak'} [tariff] official tariff to project (default off-peak).
 * @returns {Record<string, { offPeak: object, peak: object }>} override for `estimateCost`.
 */
export function officialProjectionOverride(route, tariff = 'offPeak') {
  const entry = priceFor({ model: 'deepseek-flash' })
  if (entry === null) throw new Error('spend: the official flash price table is missing')
  const price = entry[tariff]
  return routeOverride(route, price)
}

/** Spend-tracker refusal: the next request must not be dispatched (exit 4). */
export class SpendCapExceeded extends Error {
  /** Contractual exit code (F1-10 PASSO 2/3). */
  readonly exitCode = 4
  /** Already-spent total when the guard tripped (US$). */
  readonly spentUsd
  /** Pessimistic estimate of the refused request (US$). */
  readonly estimateUsd
  /** Effective cap (US$). */
  readonly capUsd

  /**
   * @param {string} message actionable line (no secrets).
   * @param {{ spentUsd: number, estimateUsd: number, capUsd: number }} facts guard facts.
   */
  constructor(message, facts) {
    super(message)
    this.name = 'SpendCapExceeded'
    this.spentUsd = facts.spentUsd
    this.estimateUsd = facts.estimateUsd
    this.capUsd = facts.capUsd
  }
}

/**
 * Pessimistic per-request cost before dispatch: every prompt token billed as a
 * cache MISS plus the full output cap. Never raises the cap by underestimating.
 * @param {object} input
 * @param {number} input.prefixTokens tokens the request will carry (prompt side).
 * @param {number} input.maxOutputTokens output cap of the request.
 * @param {{ provider?: string, model: string }} input.route priced route.
 * @param {object} [input.pricingOverride] `CostOptions.pricingOverride` for a third-party route.
 * @returns {number} worst-case US$ of the request.
 */
export function pessimisticEstimate(input) {
  const entry = priceFor(input.route, input.pricingOverride === undefined ? undefined : { pricingOverride: input.pricingOverride })
  if (entry === null) throw new Error(`spend: no price for route ${input.route.provider ?? ''}/${input.route.model}`)
  const miss = Math.max(entry.offPeak.miss, entry.peak.miss)
  const out = Math.max(entry.offPeak.out, entry.peak.out)
  const prefix = Number.isFinite(input.prefixTokens) && input.prefixTokens > 0 ? input.prefixTokens : 0
  const output = Number.isFinite(input.maxOutputTokens) && input.maxOutputTokens > 0 ? input.maxOutputTokens : 0
  return (prefix * miss + output * out) / 1e6
}

/** One recorded request in the ledger. */
/** @typedef {{ at: string, model: string, usd: number, usage: object, peak: boolean, label?: string }} SpendCall */

/**
 * Monotonic spend tracker with a hard cap and a 90 % guard.
 *
 * `add()` is called after every completed request; `guard()` (or
 * `wouldExceed()`) is called BEFORE dispatching the next one, which is how the
 * run aborts with exit 4 without ever sending a request that would exceed the
 * cap.
 */
export class SpendTracker {
  /** Effective cap (US$), always ≤ {@link MAX_CAP_USD}. */
  readonly capUsd
  /** Route the ledger is priced on. */
  readonly route
  /** Optional `CostOptions.pricingOverride` for a third-party route. */
  readonly pricingOverride
  /** @type {SpendCall[]} */
  readonly #calls = []
  #total = 0
  /** The refusal that tripped the guard, if any (the CLI exits 4 with it). */
  tripped = undefined

  /**
   * @param {number} capUsd requested cap in US$.
   * @param {object} [options]
   * @param {{ provider?: string, model: string }} [options.route] priced route.
   * @param {object} [options.pricingOverride] route price override.
   */
  constructor(capUsd, options = {}) {
    const requested = Number(capUsd)
    if (!Number.isFinite(requested) || requested <= 0) {
      throw new Error(`spend: capUsd must be a positive number (got ${String(capUsd)})`)
    }
    if (requested > MAX_CAP_USD) {
      throw new Error(`spend: capUsd ${requested} exceeds the hard ceiling US$ ${MAX_CAP_USD} of F1-10 (refused, not clamped silently)`)
    }
    this.capUsd = requested
    this.route = options.route ?? { model: 'deepseek-flash' }
    this.pricingOverride = options.pricingOverride
  }

  /** Total spent so far (US$). */
  total() {
    return this.#total
  }

  /** Number of recorded requests. */
  requests() {
    return this.#calls.length
  }

  /** Copy of the ledger entries (report). */
  calls() {
    return this.#calls.map(call => ({ ...call }))
  }

  /** True when the 90 % guard has already been crossed. */
  get exhausted() {
    return this.#total > this.capUsd * GUARD_RATIO
  }

  /**
   * `true` when spending `estimateUsd` more would cross the 90 % guard.
   * @param {number} estimateUsd pessimistic estimate of the next request.
   * @returns {boolean} the decision.
   */
  wouldExceed(estimateUsd) {
    const estimate = Number.isFinite(estimateUsd) && estimateUsd > 0 ? estimateUsd : 0
    return this.#total + estimate > this.capUsd * GUARD_RATIO
  }

  /**
   * Refuse the next request when it would cross the guard.
   * @param {number} estimateUsd pessimistic estimate of the next request.
   * @param {string} [label] request label for the ledger/error (no secrets).
   * @returns {void}
   * @throws {SpendCapExceeded} exit 4 — the caller must NOT dispatch.
   */
  guard(estimateUsd, label) {
    if (this.wouldExceed(estimateUsd)) {
      const refusal = new SpendCapExceeded(
        `Erro: the next ${label ?? 'request'} could cross the 90 % spend guard`
        + ` (spent US$ ${this.#total.toFixed(4)}, pessimistic estimate US$ ${estimateUsd.toFixed(4)}, cap US$ ${this.capUsd.toFixed(2)})`
        + ' — Solução: stop here and report the spend; the cap is contractual (raise it only with new HITL)',
        { spentUsd: this.#total, estimateUsd, capUsd: this.capUsd },
      )
      this.tripped = refusal
      throw refusal
    }
  }

  /**
   * Record one completed request and return its estimated cost.
   * @param {object} usage `TokenUsage`/`UsageLike` of the request.
   * @param {string} model model id actually used.
   * @param {number} [now] epoch ms of the request.
   * @param {object} [options] `CostOptions` (e.g. `pricingOverride`).
   * @returns {number} estimated US$ of the request.
   * @throws {Error} when the route has no price (never invents one).
   */
  add(usage, model, now = Date.now(), options = {}) {
    const at = typeof now === 'number' ? now : Date.now()
    const route = { provider: this.route.provider, model }
    const costOptions = options.pricingOverride !== undefined
      ? options
      : this.pricingOverride === undefined ? undefined : { pricingOverride: this.pricingOverride }
    const usd = estimateCost(usage, route, at, costOptions)
    if (usd === null) throw new Error(`spend: no price for model "${model}" — never invent a cost`)
    this.#total += usd
    this.#calls.push({
      at: new Date(at).toISOString(),
      model,
      usd,
      peak: isPeak(at),
      usage: {
        inputTokens: usage.inputTokens ?? 0,
        outputTokens: usage.outputTokens ?? 0,
        cacheReadTokens: usage.cacheReadTokens ?? 0,
        cacheWriteTokens: usage.cacheWriteTokens ?? 0,
      },
    })
    return usd
  }
}
