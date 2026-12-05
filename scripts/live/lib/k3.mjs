/**
 * K3 — economic ratio of a preserved prefix versus a broken prefix (F1-10
 * PASSO 2; ROADMAP §3.6/§7.9).
 *
 * Pure function built ONLY on the F1-05 cost functions:
 *   lateralInput = inputTokens + cacheReadTokens + cacheWriteTokens
 *   suffixIn     = max(0, lateralInput − prefixTokens)
 *   preserved    = estimateCost(prefix read as cache + suffixIn miss + output)
 *   broken       = estimateCost(whole input as miss + output)
 *   measured     = estimateCost(usage)
 *   pass         = measured ≤ 1,2 × preserved AND broken ≥ 10 × measured
 *
 * An unknown price yields `pass: null` (never a made-up cost). The caller
 * decides which price table scores the measurement (the official §3.6
 * projection for the KPI and the route's own prices for transparency).
 */

import { estimateCost, scenarioUsage } from '../../../src/host/cost.ts'

/**
 * Compute K3 for one measured side call.
 * @param {object} input
 * @param {object} input.usage measured usage (`inputTokens`/`cacheReadTokens`/`cacheWriteTokens`/`outputTokens`).
 * @param {number} input.prefixTokens tokens of the parent's preceding request.
 * @param {{ provider?: string, model: string }} input.route priced route.
 * @param {number | Date} input.now instant used to select peak/off-peak.
 * @param {object} [input.options] `CostOptions` (e.g. `pricingOverride`).
 * @returns {{ measured: number | null, preserved: number | null, broken: number | null,
 *   vsPreserved: number | null, brokenOverMeasured: number | null, pass: boolean | null,
 *   suffixIn: number, lateralInput: number }} the K3 view.
 */
export function k3(input) {
  const usage = input.usage ?? {}
  const count = value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)
  const lateralInput = count(usage.inputTokens) + count(usage.cacheReadTokens) + count(usage.cacheWriteTokens)
  const prefixTokens = count(input.prefixTokens)
  const suffixIn = Math.max(0, lateralInput - prefixTokens)
  const output = count(usage.outputTokens)
  const suffix = { input: suffixIn, output }
  const preserved = estimateCost(scenarioUsage(prefixTokens, 'preserved', suffix), input.route, input.now, input.options)
  const broken = estimateCost(scenarioUsage(prefixTokens, 'broken', suffix), input.route, input.now, input.options)
  const measured = estimateCost(usage, input.route, input.now, input.options)
  const vsPreserved = measured === null || preserved === null || preserved === 0 ? null : measured / preserved
  const brokenOverMeasured = measured === null || broken === null || measured === 0 ? null : broken / measured
  const pass = measured === null || preserved === null || broken === null
    ? null
    : measured <= 1.2 * preserved && broken >= 10 * measured
  return { measured, preserved, broken, vsPreserved, brokenOverMeasured, pass, suffixIn, lateralInput }
}
