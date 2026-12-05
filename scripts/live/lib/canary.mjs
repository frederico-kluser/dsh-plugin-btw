/**
 * F5-03 — canary of secrets **by value** over the live-suite artifacts
 * (ROADMAP F5-03 PASSO 1; skill `dsh-plugin-dev-agent-skill/docs/testes.md`
 * §7/§12: canary por VALOR, nunca por nome).
 *
 * The key is never printed, persisted or returned by this module: `needles()`
 * derives the search strings from the value and `scanFiles()` returns only
 * per-file COUNTS. The caller decides what to do with a positive count
 * (the runner deletes the artifacts and exits 5).
 */

import { readFileSync } from 'node:fs'

/**
 * Search strings derived from one secret VALUE.
 *
 * The four canonical forms of a leak:
 * - the raw value (logs, JSON, markdown);
 * - its base64 encoding (headers, bundles);
 * - its `encodeURIComponent` form (URLs/query strings);
 * - its last 10 characters when the value is long enough (`length >= 24`),
 *   which survives a truncated log line.
 *
 * The result never contains the raw value more than once and empty encodings
 * are dropped (an empty needle would match every file).
 * @param {string} value secret value (never logged by this module).
 * @returns {string[]} deduplicated needles (may be empty for a non-string).
 */
export function needles(value) {
  if (typeof value !== 'string' || value.length === 0) return []
  const forms = [value, Buffer.from(value, 'utf8').toString('base64'), encodeURIComponent(value)]
  if (value.length >= 24) forms.push(value.slice(-10))
  const unique = []
  for (const form of forms) {
    if (form.length === 0) continue
    if (!unique.includes(form)) unique.push(form)
  }
  return unique
}

/**
 * Count how many times each needle occurs in one text (overlaps not counted).
 * @param {string} text text to scan.
 * @param {readonly string[]} needles needles from {@link needles}.
 * @returns {number} total occurrences of all needles.
 */
export function countInText(text, needles) {
  let total = 0
  for (const needle of needles ?? []) {
    if (typeof needle !== 'string' || needle.length === 0) continue
    total += String(text).split(needle).length - 1
  }
  return total
}

/**
 * Scan a list of artifact paths for the needles.
 *
 * Only files that exist and are readable are reported (a missing artifact was
 * not written and cannot leak); a clean existing file yields `count: 0`.
 * Never throws for an unreadable path (the artifact list is best-effort) and
 * NEVER returns or prints the needle values.
 * @param {readonly string[]} paths artifact paths.
 * @param {readonly string[]} needles needles from {@link needles}.
 * @returns {{ path: string, count: number }[]} per-file counts (only counts).
 */
export function scanFiles(paths, needles) {
  const results = []
  for (const path of paths ?? []) {
    if (typeof path !== 'string' || path.length === 0) continue
    let text
    try {
      text = readFileSync(path, 'utf8')
    } catch {
      continue
    }
    results.push({ path, count: countInText(text, needles) })
  }
  return results
}
