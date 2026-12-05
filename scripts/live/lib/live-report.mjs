/**
 * F5-03 — closed report schema `dsh-btw-live/1`, exit mapping and the final
 * `LIVE_RESULT` line of the live suite (ROADMAP F5-03 PASSO 1/PASSO 3).
 *
 * `buildReport()` maps the F1-10 summary block (`f1-real:summary`) plus the raw
 * `--json` results to the closed schema. `validateReport()` rejects any key or
 * value outside the schema (an unknown key throws — the F5-10 nightly job and
 * the F5-RC consume this contract without reading the code).
 * `mapExit()` is the single place where a child exit code + report become the
 * runner's `(result, exit)` pair, and `liveResultLine()` renders the one-line
 * summary that consumers grep.
 *
 * Only metrics live in the report: no prompt, no model output, no headers, no
 * key material (the runner's canary enforces it by value).
 */

import { readFileSync } from 'node:fs'
import { EXIT, K2_MIN, MIN_REQUESTS, MIN_SCENARIOS, RESULTS, SCHEMA } from './live-profile.mjs'
import { round } from './report.mjs'

/** Plugin version of the report (`package.json`; never fails the build). */
const PLUGIN_VERSION = (() => {
  try {
    const manifest = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'))
    return typeof manifest.version === 'string' && manifest.version.length > 0 ? manifest.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

/** Top-level allowlist of `dsh-btw-live/1` (unknown key ⇒ throw). */
export const REPORT_KEYS = Object.freeze([
  'schema', 'startedAt', 'durationMs', 'mode', 'scheduled', 'dsh', 'plugin', 'node',
  'model', 'policy', 'peak', 'ceilingUsd', 'totalCostUsd', 'requests', 'aborted',
  'k2', 'k3', 'zeroWrite', 'scenarios', 'scenariosRun', 'result', 'exit',
])

/** Nested allowlists of the schema. */
const NESTED_KEYS = Object.freeze({
  dsh: Object.freeze(['version', 'commit']),
  plugin: Object.freeze(['version', 'commit']),
  model: Object.freeze(['provider', 'id', 'effort']),
  k2: Object.freeze(['target', 'median', 'pass']),
  k3: Object.freeze(['pass']),
  scenario: Object.freeze(['name', 'attempts', 'ok', 'hitMedian']),
})

/** Modes and results accepted by the contract. */
const MODES = Object.freeze(['real', 'dry'])
const POLICIES = Object.freeze(['omit', 'pass-and-exclude'])

/** `true` for a plain object (not array, not null). */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Non-empty string or the fallback. */
function str(value, fallback) {
  return typeof value === 'string' && value.length > 0 ? value : fallback
}

/** Finite number or the fallback. */
function num(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Finite number or `null`. */
function nullableNum(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Boolean or `null`. */
function nullableBool(value) {
  return typeof value === 'boolean' ? value : null
}

/** Non-negative integer or the fallback. */
function integer(value, fallback) {
  return Number.isInteger(value) && value >= 0 ? value : fallback
}

/**
 * Map the raw F1-10 results to `scenarios[]` (counts, `ok` verdict and the
 * median hit-rate per scenario). A `no-tools` entry comes from `raw.noTools`
 * when the F1-10 statistics did not carry one.
 * @param {unknown} raw raw `--json` results of the child.
 * @param {'real' | 'dry'} mode report mode.
 * @returns {{ name: string, attempts: number, ok: boolean | null, hitMedian: number | null }[]}
 */
function mapScenarios(raw, mode) {
  const source = isRecord(raw) ? raw : {}
  const stats = Array.isArray(source.scenarioStats) ? source.scenarioStats : []
  const perScenario = isRecord(source.k2) && isRecord(source.k2.perScenario) ? source.k2.perScenario : {}
  const noTools = isRecord(source.noTools) ? source.noTools : null
  const scenarios = []
  for (const stat of stats) {
    if (!isRecord(stat) || typeof stat.scenario !== 'string' || stat.scenario.length === 0) continue
    const name = stat.scenario
    const hitMedian = typeof stat.median === 'number' && Number.isFinite(stat.median) ? round(stat.median, 6) : null
    let ok = null
    if (mode === 'real') {
      ok = name === 'no-tools'
        ? nullableBool(noTools?.pass)
        : nullableBool(isRecord(perScenario[name]) ? perScenario[name].pass : null)
    }
    scenarios.push({
      name,
      attempts: integer(stat.attempts, 0),
      ok,
      hitMedian,
    })
  }
  if (noTools !== null && scenarios.every(entry => entry.name !== 'no-tools')) {
    scenarios.push({
      name: 'no-tools',
      attempts: Array.isArray(noTools.attempts) ? noTools.attempts.length : 0,
      ok: mode === 'real' ? nullableBool(noTools.pass) : null,
      hitMedian: null,
    })
  }
  return scenarios.slice(0, 20)
}

/**
 * Build the closed `dsh-btw-live/1` report from the child summary + raw results.
 * Deterministic for a given input pair; `startedAt`/`durationMs`/`exit`/`result`
 * are owned by the runner (the clock is not read here).
 * @param {object} input
 * @param {object | null} input.summary parsed `f1-real:summary` block.
 * @param {object | null} input.raw raw `--json` results of the child.
 * @param {string} input.startedAt ISO-8601 UTC instant of the run start.
 * @param {number} input.durationMs run duration in ms.
 * @param {'real' | 'dry'} input.mode report mode.
 * @param {boolean} input.scheduled `--scheduled` mode of the runner.
 * @param {number} input.ceilingUsd effective spend ceiling of the run (US$).
 * @param {number} input.exit runner exit code (0–5).
 * @param {string} input.result verdict from {@link mapExit}.
 * @returns {object} the report (validate with {@link validateReport}).
 */
export function buildReport(input) {
  const summary = isRecord(input?.summary) ? input.summary : {}
  const raw = isRecord(input?.raw) ? input.raw : {}
  const mode = input?.mode === 'real' ? 'real' : 'dry'
  const scenarios = mapScenarios(raw, mode)
  const k2 = isRecord(summary.k2) ? summary.k2 : {}
  return {
    schema: SCHEMA,
    startedAt: str(input?.startedAt, new Date(0).toISOString()),
    durationMs: integer(input?.durationMs, 0),
    mode,
    scheduled: input?.scheduled === true,
    dsh: {
      version: str(summary.dshVersion ?? raw.dshVersion, 'unknown'),
      commit: str(raw.dshCommit, 'unknown'),
    },
    plugin: {
      version: PLUGIN_VERSION,
      commit: str(summary.commit ?? raw.commit, 'unknown'),
    },
    node: process.version,
    model: {
      provider: str(summary.route ?? raw.route, 'openrouter'),
      id: str(summary.model ?? raw.model, 'unknown'),
      effort: str(summary.effort ?? raw.effort, 'inherit'),
    },
    policy: POLICIES.includes(summary.policy) ? summary.policy : 'omit',
    peak: typeof summary.peak === 'boolean' ? summary.peak : raw.peak === true,
    ceilingUsd: num(input?.ceilingUsd, 0),
    totalCostUsd: num(summary.spendUsd ?? raw.spendUsd, 0),
    requests: integer(summary.requests ?? raw.requests, 0),
    aborted: input?.result === 'aborted-cost',
    k2: {
      target: num(k2.target, K2_MIN),
      median: nullableNum(k2.median),
      pass: nullableBool(k2.pass),
    },
    // In `dry` mode the K2/K3 verdicts are n/a by design (mock has no real
    // cache); only the `real` run carries a K3 verdict.
    k3: { pass: mode === 'real' ? nullableBool(isRecord(summary.k3) ? summary.k3.pass : null) : null },
    zeroWrite: summary.zeroWrite === true || (summary.zeroWrite === undefined && raw.zeroWrite === true),
    scenarios,
    scenariosRun: scenarios.length,
    result: RESULTS.includes(input?.result) ? input.result : 'fail',
    exit: Number.isInteger(input?.exit) && input.exit >= EXIT.OK && input.exit <= EXIT.LEAK ? input.exit : EXIT.FAIL,
  }
}

/**
 * Run one validator per field and throw on the first violation, naming the
 * offending path (never a value). Factored to keep {@link validateReport}
 * readable and to make every message actionable.
 * @param {boolean} condition condition that must hold.
 * @param {string} message actionable problem (no secret values).
 * @returns {void}
 * @throws {Error} when the condition is false.
 */
function check(condition, message) {
  if (!condition) throw new Error(`live-report: ${message}`)
}

/**
 * Validate every field of a `dsh-btw-live/1` report.
 *
 * Enforced: closed key allowlist (unknown key ⇒ throw), strings ≤ 80 chars,
 * finite numbers, at most 20 scenarios, enum membership and the numeric exit
 * code range 0–5.
 * @param {unknown} report candidate report.
 * @returns {true} `true` when valid (throws otherwise).
 * @throws {Error} naming the offending field path (never a value).
 */
export function validateReport(report) {
  check(isRecord(report), 'the report must be a JSON object')
  for (const key of Object.keys(report)) {
    check(REPORT_KEYS.includes(key), `unknown field "${key}" (closed schema ${SCHEMA})`)
  }
  for (const key of REPORT_KEYS) check(key in report, `missing field "${key}"`)
  check(report.schema === SCHEMA, `schema must be "${SCHEMA}"`)
  check(typeof report.startedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(report.startedAt), 'startedAt must be a full ISO-8601 UTC instant')
  check(Number.isInteger(report.durationMs) && report.durationMs >= 0, 'durationMs must be a non-negative integer')
  check(MODES.includes(report.mode), `mode must be one of ${MODES.join('|')}`)
  check(typeof report.scheduled === 'boolean', 'scheduled must be a boolean')
  for (const field of ['dsh', 'plugin']) {
    check(isRecord(report[field]), `${field} must be an object`)
    for (const key of Object.keys(report[field])) check(NESTED_KEYS[field].includes(key), `unknown field "${field}.${key}"`)
    for (const key of NESTED_KEYS[field]) {
      check(typeof report[field][key] === 'string' && report[field][key].length > 0, `${field}.${key} must be a non-empty string`)
    }
  }
  check(typeof report.node === 'string' && report.node.length > 0, 'node must be a non-empty string')
  check(isRecord(report.model), 'model must be an object')
  for (const key of Object.keys(report.model)) check(NESTED_KEYS.model.includes(key), `unknown field "model.${key}"`)
  for (const key of NESTED_KEYS.model) check(typeof report.model[key] === 'string' && report.model[key].length > 0, `model.${key} must be a non-empty string`)
  check(POLICIES.includes(report.policy), `policy must be one of ${POLICIES.join('|')}`)
  check(typeof report.peak === 'boolean', 'peak must be a boolean')
  check(typeof report.ceilingUsd === 'number' && Number.isFinite(report.ceilingUsd) && report.ceilingUsd >= 0, 'ceilingUsd must be a finite non-negative number')
  check(typeof report.totalCostUsd === 'number' && Number.isFinite(report.totalCostUsd) && report.totalCostUsd >= 0, 'totalCostUsd must be a finite non-negative number')
  check(Number.isInteger(report.requests) && report.requests >= 0, 'requests must be a non-negative integer')
  check(typeof report.aborted === 'boolean', 'aborted must be a boolean')
  check(isRecord(report.k2), 'k2 must be an object')
  for (const key of Object.keys(report.k2)) check(NESTED_KEYS.k2.includes(key), `unknown field "k2.${key}"`)
  check(typeof report.k2.target === 'number' && Number.isFinite(report.k2.target), 'k2.target must be a finite number')
  check(report.k2.median === null || (typeof report.k2.median === 'number' && Number.isFinite(report.k2.median)), 'k2.median must be a finite number or null')
  check(report.k2.pass === null || typeof report.k2.pass === 'boolean', 'k2.pass must be a boolean or null')
  check(isRecord(report.k3), 'k3 must be an object')
  for (const key of Object.keys(report.k3)) check(NESTED_KEYS.k3.includes(key), `unknown field "k3.${key}"`)
  check(report.k3.pass === null || typeof report.k3.pass === 'boolean', 'k3.pass must be a boolean or null')
  check(typeof report.zeroWrite === 'boolean', 'zeroWrite must be a boolean')
  check(Array.isArray(report.scenarios), 'scenarios must be an array')
  check(report.scenarios.length <= 20, 'scenarios must have at most 20 entries')
  for (const scenario of report.scenarios) {
    check(isRecord(scenario), 'each scenario must be an object')
    for (const key of Object.keys(scenario)) check(NESTED_KEYS.scenario.includes(key), `unknown field "scenarios[].${key}"`)
    check(typeof scenario.name === 'string' && scenario.name.length > 0, 'scenarios[].name must be a non-empty string')
    check(Number.isInteger(scenario.attempts) && scenario.attempts >= 0, 'scenarios[].attempts must be a non-negative integer')
    check(scenario.ok === null || typeof scenario.ok === 'boolean', 'scenarios[].ok must be a boolean or null')
    check(scenario.hitMedian === null || (typeof scenario.hitMedian === 'number' && Number.isFinite(scenario.hitMedian)), 'scenarios[].hitMedian must be a finite number or null')
  }
  check(Number.isInteger(report.scenariosRun) && report.scenariosRun >= 0, 'scenariosRun must be a non-negative integer')
  check(report.scenariosRun === report.scenarios.length, 'scenariosRun must equal scenarios.length')
  check(RESULTS.includes(report.result), `result must be one of ${RESULTS.join('|')}`)
  check(Number.isInteger(report.exit) && report.exit >= EXIT.OK && report.exit <= EXIT.LEAK, `exit must be an integer in 0..${EXIT.LEAK}`)
  walkStrings(report, 'report')
  walkNumbers(report, 'report')
  return true
}

/** Reject any string longer than 80 characters anywhere in the report. */
function walkStrings(value, path) {
  if (typeof value === 'string') {
    check(value.length <= 80, `${path} exceeds 80 characters`)
    return
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => walkStrings(entry, `${path}[${index}]`))
    return
  }
  if (isRecord(value)) {
    for (const [key, entry] of Object.entries(value)) walkStrings(entry, `${path}.${key}`)
  }
}

/** Reject NaN/±Infinity anywhere in the report (JSON cannot carry them). */
function walkNumbers(value, path) {
  if (typeof value === 'number') {
    check(Number.isFinite(value), `${path} is not a finite number`)
    return
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => walkNumbers(entry, `${path}[${index}]`))
    return
  }
  if (isRecord(value)) {
    for (const [key, entry] of Object.entries(value)) walkNumbers(entry, `${path}.${key}`)
  }
}

/** Number of scenarios that actually ran (for the anti false-green floor). */
function scenariosRunOf(raw) {
  if (!isRecord(raw)) return 0
  const names = new Set()
  for (const stat of Array.isArray(raw.scenarioStats) ? raw.scenarioStats : []) {
    if (isRecord(stat) && typeof stat.scenario === 'string') names.add(stat.scenario)
  }
  if (isRecord(raw.noTools)) names.add('no-tools')
  return names.size
}

/**
 * Map the child outcome to the runner's `(result, exit)` pair.
 *
 * Child mapping (ROADMAP F5-03 PASSO 3): `0` + `k2.pass`/`k3.pass` ≠ false +
 * `zeroWrite` true ⇒ pass; `1` or any `pass:false` ⇒ fail; `2` ⇒ config;
 * `4` ⇒ aborted-cost; anything else ⇒ fail. A leak always wins (exit 5), a
 * timeout is inconclusive (exit 3) and a `real` run with fewer than
 * `MIN_SCENARIOS` scenarios or `MIN_REQUESTS` requests is a fail (anti
 * false-green: "skipped" is never a pass in scheduled mode).
 *
 * In `dry` mode the K2/K3 verdicts are n/a (the mock has no real cache), so the
 * `pass:false` rule does not apply: the dry run only has to produce a valid
 * report and zero-write (ROADMAP F5-03 PASSO 5: `DSH_LIVE_DRY=1` ⇒ exit 0).
 * @param {object} input outcome facts.
 * @param {number | null} input.childExit exit code of the child (null = never ran).
 * @param {object | null} input.summary parsed child summary (null = absent/invalid).
 * @param {object | null} input.raw raw child results (null = absent).
 * @param {boolean} [input.leak] a secret value was found in the artifacts.
 * @param {boolean} [input.timedOut] the child was killed by the timeout.
 * @param {'real' | 'dry'} [input.mode] run mode.
 * @param {boolean} [input.scheduled] `--scheduled` mode.
 * @returns {{ result: string, exit: number }} the contractual pair.
 */
export function mapExit(input) {
  const mode = input?.mode === 'real' ? 'real' : 'dry'
  const summary = isRecord(input?.summary) ? input.summary : null
  if (input?.leak === true) return { result: 'leak', exit: EXIT.LEAK }
  if (input?.timedOut === true) return { result: 'inconclusive', exit: EXIT.INCONCLUSIVE }
  const childExit = input?.childExit
  if (childExit === EXIT.CONFIG) return { result: 'config', exit: EXIT.CONFIG }
  if (childExit === EXIT.SPEND_CAP) return { result: 'aborted-cost', exit: EXIT.SPEND_CAP }
  if (childExit !== EXIT.OK) return { result: 'fail', exit: EXIT.FAIL }
  if (summary === null) return { result: 'fail', exit: EXIT.FAIL }
  if (summary.zeroWrite !== true) return { result: 'fail', exit: EXIT.FAIL }
  if (mode === 'real') {
    const k2 = isRecord(summary.k2) ? summary.k2 : {}
    const k3 = isRecord(summary.k3) ? summary.k3 : {}
    if (k2.pass === false || k3.pass === false) return { result: 'fail', exit: EXIT.FAIL }
    const requests = Number.isInteger(summary.requests) && summary.requests >= 0 ? summary.requests : 0
    if (scenariosRunOf(input?.raw) < MIN_SCENARIOS || requests < MIN_REQUESTS) return { result: 'fail', exit: EXIT.FAIL }
  }
  return { result: 'pass', exit: EXIT.OK }
}

/**
 * Render the one-line `LIVE_RESULT` contract (stdout, one line, metrics only).
 * @param {object} report report-like object (fields may be absent on skip/config).
 * @param {string} [reportPath] written report path, or `'none'`.
 * @returns {string} the line (ends without a newline).
 */
export function liveResultLine(report, reportPath) {
  const source = isRecord(report) ? report : {}
  const mode = MODES.includes(source.mode) ? source.mode : 'skipped'
  const result = RESULTS.includes(source.result) ? source.result : 'fail'
  const exit = Number.isInteger(source.exit) && source.exit >= EXIT.OK && source.exit <= EXIT.LEAK ? source.exit : EXIT.FAIL
  const cost = typeof source.totalCostUsd === 'number' && Number.isFinite(source.totalCostUsd) ? source.totalCostUsd.toFixed(4) : '0.0000'
  const requests = Number.isInteger(source.requests) && source.requests >= 0 ? source.requests : 0
  const scenarios = Number.isInteger(source.scenariosRun) && source.scenariosRun >= 0 ? source.scenariosRun : 0
  const median = isRecord(source.k2) && typeof source.k2.median === 'number' && Number.isFinite(source.k2.median)
    ? source.k2.median.toFixed(3)
    : 'na'
  const peak = typeof source.peak === 'boolean' ? String(source.peak) : 'na'
  const path = typeof reportPath === 'string' && reportPath.length > 0 ? reportPath : 'none'
  return `LIVE_RESULT mode=${mode} result=${result} exit=${exit} cost_usd=${cost} requests=${requests} `
    + `scenarios=${scenarios} k2_median=${median} peak=${peak} report=${path}`
}
