/**
 * F5-03 — profile of the opt-in live suite (`pnpm run test:live`).
 *
 * Every constant below is *written down*, never parsed from the gate markdown
 * at runtime (ROADMAP F5-03 PASSO 1). Each one cites its source:
 *
 * - `CEILING_USD` — ROADMAP F5-03 (HITL): hard ceiling of **US$ 0,30 per run**.
 * - `GUARD_RATIO` — the lead's order: abort at **90 %** of the ceiling.
 * - `MODEL`/`PROVIDER` — F0-09/F1-10 (`deepseek/deepseek-v4.1-flash` through
 *   the OpenRouter route, provider pinned to `Wafer` by the F1-10 harness).
 * - `EFFORT` — F0-GATE: the side effort is **inherited** (`low`/`off` dropped
 *   the hit-rate to 0 % in F0-09). `f1-real.mjs` maps the literal `inherit`
 *   back to "do not send `reasoningEffort`".
 * - `WAIT_MS` — F0-GATE: cache persistence wait of **0 ms** (immediate already
 *   above K2).
 * - `K2_MIN` — F0-GATE accepted K2 = **0,90** (`K2_OPEN = 0,90`).
 * - `MIN_REQUESTS`/`MIN_SCENARIOS` — anti false-green floor of a real run
 *   (ROADMAP F5-03 PASSO 1/PASSO 3).
 * - `PROFILE` — ROADMAP F5-03 PASSO 1: the fixed scenario mix (16 requests
 *   worst case × 50K miss tokens + 1.024 output tokens ≈ US$ 0,13 off-peak /
 *   ≈ US$ 0,26 peak on the official table).
 * - `EXIT`/`RESULTS`/`SCHEMA` — runner contract (ROADMAP F5-03 PASSO 3).
 */

import { priceFor } from '../../../src/host/cost.ts'

/** Hard ceiling of one live run in US$ (ROADMAP F5-03 HITL; never raised here). */
export const CEILING_USD = 0.3

/** The pessimistic pre-run guard refuses to cross this fraction of the ceiling. */
export const GUARD_RATIO = 0.9

/** Model id measured by F0-09/F1-10 (never mix model ids in one run). */
export const MODEL = 'deepseek/deepseek-v4.1-flash'

/** Route the harness pins (F0-09/F1-10: OpenRouter + provider `Wafer`). */
export const PROVIDER = 'openrouter'

/** Side effort policy of F0-GATE: inherit the parent (`inherit` proves it). */
export const EFFORT = 'inherit'

/** Cache-persistence wait before the first side call (F0-GATE: 0 ms). */
export const WAIT_MS = 0

/** Accepted K2 target of F0-GATE (K2_OPEN = 0,90). */
export const K2_MIN = 0.9

/** Anti false-green floor: fewer requests than this in `real` mode ⇒ fail. */
export const MIN_REQUESTS = 8

/** Anti false-green floor: fewer scenarios than this in `real` mode ⇒ fail. */
export const MIN_SCENARIOS = 3

/** Machine-readable report schema id (docs/validation/f5-live.md). */
export const SCHEMA = 'dsh-btw-live/1'

/**
 * Fixed run profile (ROADMAP F5-03 PASSO 1; ≈ 16 requests, worst case
 * ≈ US$ 0,13 off-peak / ≈ US$ 0,26 peak on the official §3.6 table).
 */
export const PROFILE = Object.freeze({
  scenarios: 'idle,open-turn,follow-up,no-tools',
  nIdle: 3,
  nOpen: 2,
  nFollow: 2,
  nNoTools: 2,
  maxAttempts: 3,
  prefixTokens: 50_000,
  sideMaxTokens: 1_536,
  parentMaxTokens: 2_048,
})

/** Contractual exit codes of the runner (ROADMAP F5-03 PASSO 3). */
export const EXIT = Object.freeze({
  OK: 0,
  FAIL: 1,
  CONFIG: 2,
  INCONCLUSIVE: 3,
  SPEND_CAP: 4,
  LEAK: 5,
})

/** Every `result` value of the `LIVE_RESULT` line and of the report schema. */
export const RESULTS = Object.freeze([
  'pass', 'fail', 'inconclusive', 'aborted-cost', 'skipped', 'leak', 'config',
])

/**
 * Pessimistic shape of the profile used by the cost guard (ROADMAP F5-03
 * "Entradas": ≈ 16 requisições × 50K tokens de miss e 1.024 de saída).
 */
export const PESSIMISTIC = Object.freeze({
  requests: 16,
  prefixTokens: 50_000,
  outputTokens: 1_024,
})

/**
 * Pessimistic worst case of the whole profile on the **official** price table,
 * always using the peak (higher) price of both input and output. This is the
 * pre-run guard of the runner: it never lets a profile whose worst case passes
 * the 90 % guard start.
 * @returns {number} worst-case US$ of one profile run (≈ 0,2597).
 * @throws {Error} when the official flash table is missing (never invent a price).
 */
export function pessimisticProfileUsd() {
  const entry = priceFor({ model: 'deepseek-flash' })
  if (entry === null) throw new Error('live-profile: the official flash price table is missing')
  const miss = Math.max(entry.offPeak.miss, entry.peak.miss)
  const out = Math.max(entry.offPeak.out, entry.peak.out)
  return (PESSIMISTIC.requests * (PESSIMISTIC.prefixTokens * miss + PESSIMISTIC.outputTokens * out)) / 1e6
}

/**
 * Arguments the runner passes to `f1-real.mjs` for the fixed profile (without
 * `--out`/`--json`/`--dry-run`, which the runner owns).
 * @returns {string[]} argv fragment (flag/value pairs in a stable order).
 */
export function profileArgs() {
  return [
    '--model', MODEL,
    '--effort', EFFORT,
    '--k2', String(K2_MIN),
    '--wait-ms', String(WAIT_MS),
    '--scenarios', PROFILE.scenarios,
    '--n-idle', String(PROFILE.nIdle),
    '--n-open', String(PROFILE.nOpen),
    '--n-follow', String(PROFILE.nFollow),
    '--n-notools', String(PROFILE.nNoTools),
    '--max-attempts', String(PROFILE.maxAttempts),
    '--prefix-tokens', String(PROFILE.prefixTokens),
  ]
}
