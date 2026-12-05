/**
 * F5-03 — preflight of the opt-in live suite (ROADMAP F5-03 PASSO 1).
 *
 * Pure function of the environment map: it never touches the network, never
 * prints and never persists a secret. It only reports **presence** of the key
 * variable and the shape of the budget controls. In `--dry-run` nothing about
 * the paid route is required (the dry run spends nothing); the budget checks
 * still run because they are the object of the free acceptance proofs:
 * `DSH_LIVE_MAX_USD` may only LOWER the US$ 0,30 ceiling (a larger value is a
 * configuration error, exit 2).
 *
 * Error messages follow the project's mandatory form `Erro: … — Solução: …`.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { CEILING_USD } from './live-profile.mjs'

/** Default built checkout of the Mac mini (ROADMAP §6.2). */
export const DEFAULT_DSH_CHECKOUT = '/Volumes/Ext2TB/Projects/deepseek-harness'

/** Opt-in flag of the real-model path (never exists upstream; project convention). */
export const OPT_IN_VAR = 'DSH_E2E_REAL'

/** Default key variable (an alternative name comes from `DSH_LIVE_KEY_VAR`). */
export const DEFAULT_KEY_VAR = 'DEEPSEEK_API_KEY'

/** Actionable error line (project format: `Erro: … — Solução: …`). */
function errorLine(what, solution) {
  return `Erro: ${what} — Solução: ${solution}`
}

/**
 * Check the binary preconditions of a live run.
 *
 * `preflight()` never demands the key when the run is a dry run or when the
 * operator did not opt in to a manual real run (the runner then prints the
 * `SKIPPED` contract). It DOES demand the opt-in when `--scheduled` is set:
 * a scheduled run must never silently skip (anti false-green).
 * @param {object} input
 * @param {Record<string, string | undefined>} input.env environment map.
 * @param {boolean} [input.scheduled] `--scheduled` mode (skip is an error).
 * @param {boolean} [input.dry] dry run (nothing paid is required).
 * @param {string} [input.keyVar] key variable name (defaults to `DSH_LIVE_KEY_VAR` or `DEEPSEEK_API_KEY`).
 * @returns {{ ok: true, keyVar: string, checkout: string, ceilingUsd: number } |
 *   { ok: false, message: string }} decision; `message` is never empty.
 */
export function preflight(input = {}) {
  const env = input.env ?? process.env
  const scheduled = input.scheduled === true
  const dry = input.dry === true
  const keyVar = typeof input.keyVar === 'string' && input.keyVar.length > 0
    ? input.keyVar
    : (typeof env['DSH_LIVE_KEY_VAR'] === 'string' && env['DSH_LIVE_KEY_VAR'].length > 0
      ? env['DSH_LIVE_KEY_VAR']
      : DEFAULT_KEY_VAR)

  // Budget: DSH_LIVE_MAX_USD may only LOWER the contractual ceiling.
  let ceilingUsd = CEILING_USD
  const rawMax = env['DSH_LIVE_MAX_USD']
  if (rawMax !== undefined && rawMax !== '') {
    const parsed = Number(rawMax)
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return {
        ok: false,
        message: errorLine(
          `DSH_LIVE_MAX_USD="${rawMax}" is not a positive number`,
          'set DSH_LIVE_MAX_USD to a dollar amount > 0 and <= 0.30, or unset it',
        ),
      }
    }
    if (parsed > CEILING_USD) {
      return {
        ok: false,
        message: errorLine(
          `DSH_LIVE_MAX_USD=${parsed} exceeds the US$ ${CEILING_USD.toFixed(2)} ceiling of the live suite (it may only lower the cap)`,
          `set DSH_LIVE_MAX_USD <= ${CEILING_USD.toFixed(2)} or unset it (the cap is contractual; raising it needs new HITL)`,
        ),
      }
    }
    ceilingUsd = parsed
  }

  const checkout = typeof env['DSH_CHECKOUT'] === 'string' && env['DSH_CHECKOUT'].length > 0
    ? env['DSH_CHECKOUT']
    : DEFAULT_DSH_CHECKOUT
  if (dry) return { ok: true, keyVar, checkout, ceilingUsd }

  if (scheduled && env[OPT_IN_VAR] !== '1') {
    return {
      ok: false,
      message: errorLine(
        `the scheduled live suite needs the double opt-in and ${OPT_IN_VAR}=1 is not set (a scheduled run must never skip silently)`,
        `export ${OPT_IN_VAR}=1 and ${keyVar} (presence only), or run the manual command without --scheduled`,
      ),
    }
  }
  const optedIn = env[OPT_IN_VAR] === '1'
  const keyPresent = typeof env[keyVar] === 'string' && env[keyVar].length > 0
  if (optedIn && !keyPresent) {
    return {
      ok: false,
      message: errorLine(
        `${OPT_IN_VAR}=1 is set but the key variable ${keyVar} is absent or empty (presence only; the value is never read here)`,
        `export ${keyVar} in the Mac environment or map another variable with DSH_LIVE_KEY_VAR=NAME, then re-run`,
      ),
    }
  }
  if (!optedIn) return { ok: true, keyVar, checkout, ceilingUsd }

  if (!existsSync(join(checkout, 'apps/cli/lib/bin.js'))) {
    return {
      ok: false,
      message: errorLine(
        `DSH_CHECKOUT="${checkout}" has no built apps/cli/lib/bin.js (the live composition needs a built checkout)`,
        'export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness (or another built checkout) before running',
      ),
    }
  }
  return { ok: true, keyVar, checkout, ceilingUsd }
}
