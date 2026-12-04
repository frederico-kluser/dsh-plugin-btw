/**
 * Deterministic PRNG for the test kit (no `Math.random` anywhere in tests).
 *
 * `mulberry32` is NOT duplicated: the canonical copy lives in
 * `test/helpers/gen-history.ts` (F1-02) and this module reexports it.
 *
 * API (fixed by ROADMAP F1-06):
 *   createPrng(seed)                    Prng
 *   seedFromEnv(name?, fallback?)       number
 *   Prng: next() · int(maxExclusive) · pick(xs) · bool(p?) · fork(label)
 */

import { mulberry32 } from './gen-history.ts'

export { mulberry32 }

/** Deterministic source of test data. */
export interface Prng {
  /** Uniform float in `[0, 1)` (mulberry32). */
  next(): number
  /** Uniform integer in `[0, maxExclusive)`. */
  int(maxExclusive: number): number
  /** Uniform element of a non-empty array. */
  pick<T>(xs: readonly T[]): T
  /** `true` with probability `p` (default `0.5`). */
  bool(p?: number): boolean
  /** Independent child stream derived from `(seed, label)`; never consumes the parent. */
  fork(label: string): Prng
}

/** FNV-1a 32-bit hash, used only to derive independent fork seeds. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * Build a seeded PRNG over the project's canonical `mulberry32`.
 * @param seed - 32-bit seed; the stream is a pure function of it.
 * @returns the generator.
 */
export function createPrng(seed: number): Prng {
  const random = mulberry32(seed)
  const prng: Prng = {
    next: () => random(),
    int(maxExclusive: number): number {
      if (!Number.isSafeInteger(maxExclusive) || maxExclusive <= 0) {
        throw new Error(`prng: int() needs a positive safe integer bound (got ${String(maxExclusive)})`)
      }
      return Math.floor(random() * maxExclusive)
    },
    pick<T>(xs: readonly T[]): T {
      if (xs.length === 0) throw new Error('prng: pick() needs a non-empty array')
      return xs[Math.floor(random() * xs.length)] as T
    },
    bool(p = 0.5): boolean {
      if (!Number.isFinite(p) || p < 0 || p > 1) {
        throw new Error(`prng: bool() probability must be within [0, 1] (got ${String(p)})`)
      }
      return random() < p
    },
    fork(label: string): Prng {
      return createPrng((seed ^ fnv1a(label)) >>> 0)
    },
  }
  return prng
}

/**
 * Seed from an environment variable, so a failing property test is replayable
 * from the report (`BTW_SEED=<n>`); registered in the ROADMAP §7.5 workflow.
 * @param name - environment variable name (default `BTW_SEED`).
 * @param fallback - seed used when the variable is absent (default `20261204`).
 * @returns the 32-bit seed.
 */
export function seedFromEnv(name = 'BTW_SEED', fallback = 20261204): number {
  const raw = process.env[name]
  if (raw === undefined || raw.trim().length === 0) return fallback
  const parsed = Number(raw)
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`prng: ${name} must be an integer seed (got ${JSON.stringify(raw)})`)
  }
  return parsed >>> 0
}
