#!/usr/bin/env node
/**
 * F5-03 — runner of the opt-in live suite (`pnpm run test:live`), ROADMAP
 * F5-03 PASSO 3.
 *
 * The runner builds on the F1-10 harness (`f1-real.mjs` + helpers) instead of
 * rewriting it: it owns the **spend profile** (US$ 0,30 per run, abort at 90 %),
 * the **stable contract** (flags, exit codes 0–5, the final `LIVE_RESULT` line,
 * the closed report `dsh-btw-live/1`), the **canary by value** over every
 * artifact, the **`--scheduled` anti false-green mode** and the zero-cost
 * **`--dry-run`**.
 *
 * Usage (Mac mini):
 *   node scripts/live/run-live.mjs [--scheduled] [--dry-run] [--report FILE]
 *     [--log FILE] [--no-offline] [--help]
 *
 * Exit codes: 0 ok/skipped · 1 fail (asserts, offline suite, invalid report,
 * empty real run) · 2 preflight/config/skipped under `--scheduled` · 3
 * inconclusive (provider-down after retries, no verdict, timeout) · 4 spend cap
 * · 5 secret leak. The one-line result is always last on stdout:
 * `LIVE_RESULT mode=<real|dry|skipped> result=<…> exit=<0-5> cost_usd=<…> …`
 */

import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, realpathSync } from 'node:url'

import { needles, scanFiles } from './lib/canary.mjs'
import { gate } from './lib/env.mjs'
import {
  CEILING_USD, EXIT, GUARD_RATIO, pessimisticProfileUsd, profileArgs,
} from './lib/live-profile.mjs'
import { buildReport, liveResultLine, mapExit, validateReport } from './lib/live-report.mjs'
import { preflight } from './lib/preflight.mjs'

/** Repository root (this file lives in `<root>/scripts/live`). */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** Directory of the live scripts. */
const LIVE_DIR = join(REPO_ROOT, 'scripts', 'live')

/** F1-10 harness absorbed by this runner (default child). */
const F1_REAL = join(LIVE_DIR, 'f1-real.mjs')

/** Environment allowlist bridge of the F1-10 harness. */
const WITH_KEYS = join(LIVE_DIR, 'with-keys.mjs')

/** Summary reader of the F1-10 harness (`--check` contract). */
const SUMMARY = join(LIVE_DIR, 'summary.mjs')

/** Offline test glob (node:test expands it; no key, no network). */
const OFFLINE_GLOB = 'test/live/*.test.ts'

/** Default child timeout: 20 min (ROADMAP F5-03 PASSO 3). */
const DEFAULT_TIMEOUT_MS = 1_200_000

/** `KILL` grace after `SIGTERM` before the timeout is enforced with `SIGKILL`. */
const KILL_GRACE_MS = 5_000

/** The fake key format the offline tests use (`DSH_LIVE_CHILD` allow rule). */
const CANARY_KEY_PATTERN = /^sk-live-canary-[0-9a-f]+$/

/** Exact prefix of the skip line (asserted by the acceptance criteria). */
const SKIP_PREFIX = 'SKIPPED real scenarios (opt-in:'

/** One-line message of any thrown value (never includes secrets). */
function messageOf(error) {
  if (error instanceof Error) return error.message === '' ? error.name : error.message
  try {
    return String(error)
  } catch {
    return 'unknown error'
  }
}

/**
 * Parse the runner arguments. A stray `--` is tolerated and ignored: pnpm 11
 * can hand `pnpm run test:live -- --scheduled` to the script as `-- --scheduled`.
 * @param {readonly string[]} argv arguments after the script path.
 * @returns {{ scheduled: boolean, dryRun: boolean, report?: string, log?: string, noOffline: boolean, help: boolean }} options.
 * @throws {Error} on an unknown flag or a flag without a value (caller exits 2).
 */
export function parseArgs(argv) {
  const options = { scheduled: false, dryRun: false, report: undefined, log: undefined, noOffline: false, help: false }
  const valueOf = (index, flag) => {
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`)
    return value
  }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--') continue
    if (argument === '--scheduled') { options.scheduled = true; continue }
    if (argument === '--dry-run') { options.dryRun = true; continue }
    if (argument === '--no-offline') { options.noOffline = true; continue }
    if (argument === '--help' || argument === '-h') { options.help = true; continue }
    if (argument === '--report') { options.report = valueOf(index, argument); index += 1; continue }
    if (argument === '--log') { options.log = valueOf(index, argument); index += 1; continue }
    throw new Error(`unexpected argument: ${argument}`)
  }
  return options
}

/** The full `--help` contract (flags, variables, exit codes, LIVE_RESULT). */
export function helpText() {
  return [
    'node scripts/live/run-live.mjs [--scheduled] [--dry-run] [--report FILE] [--log FILE] [--no-offline] [--help]',
    '',
    'Flags:',
    '  --scheduled    CI/nightly mode: a skip is a CONFIG error (exit 2), never a pass;',
    '                 the child runs with --strict; the offline suite always runs first.',
    '  --dry-run      zero-cost run against the checkout llm-mock-server (no network/key).',
    '                 DSH_LIVE_DRY=1 is the same as this flag.',
    '  --report FILE  write the closed dsh-btw-live/1 JSON report to FILE.',
    '  --log FILE     child combined output (default <tmp>/child.log; always mode 0600).',
    '  --no-offline   skip the offline suite step (the offline tests themselves use it).',
    '  --help         print this contract.',
    '',
    'Environment:',
    '  DSH_E2E_REAL=1        opt-in lock #1 (real model only).',
    '  DSH_LIVE_KEY_VAR=NAME name of the key variable (default DEEPSEEK_API_KEY;',
    '                        e.g. OPENROUTER_API_KEY on the Mac route).',
    '  DSH_LIVE_MAX_USD=N    may only LOWER the US$ 0.30 ceiling; N > 0.30 is exit 2.',
    '  DSH_LIVE_DRY=1        same as --dry-run.',
    '  DSH_LIVE_FORCE_FAIL=1 dry-run only: finish in fail/exit 1 after a normal run.',
    '  DSH_LIVE_TIMEOUT_MS=N child timeout (default 1200000); timeout => inconclusive/3.',
    '  DSH_CHECKOUT          built DeepSeek Harness checkout (default /Volumes/Ext2TB/Projects/deepseek-harness).',
    '  DSH_LIVE_TMP=DIR      temp root (default /Volumes/Ext2TB/tmp when present, else os.tmpdir()).',
    '  DSH_LIVE_KEEP_TMP=1   keep the temporary directory (debug only).',
    '  DSH_LIVE_CHILD=SCRIPT test-only child override: honored only with --dry-run or',
    '                        with the fake canary key sk-live-canary-<hex>.',
    '',
    'Profile: scenarios=idle,open-turn,follow-up,no-tools · n=3/2/2/2 · attempts<=3 ·',
    '         prefix=50000 tokens · model deepseek/deepseek-v4.1-flash · effort inherit ·',
    '         wait-ms 0 · K2 >= 0.90 · ceiling US$ 0.30 (abort at 90%).',
    '',
    'Exit codes: 0 ok/skipped · 1 fail · 2 preflight/config/scheduled-skip ·',
    '            3 inconclusive · 4 spend cap · 5 secret leak.',
    '',
    'Last stdout line (one line, metrics only):',
    '  LIVE_RESULT mode=<real|dry|skipped> result=<pass|fail|inconclusive|aborted-cost|skipped|leak|config>',
    '    exit=<0-5> cost_usd=<0.0000> requests=<n> scenarios=<n> k2_median=<0.000|na> peak=<true|false|na> report=<path|none>',
  ].join('\n')
}

/**
 * Run one child process, capturing combined output.
 * @param {object} input
 * @param {string} input.file executable.
 * @param {readonly string[]} input.args arguments.
 * @param {NodeJS.ProcessEnv} input.env environment.
 * @param {number} input.timeoutMs hard timeout.
 * @param {string} [input.cwd] working directory.
 * @returns {Promise<{ code: number | null, signal: string | null, timedOut: boolean, output: string }>}
 */
function runProcess(input) {
  return new Promise(resolvePromise => {
    let child
    try {
      child = spawn(input.file, input.args, {
        cwd: input.cwd ?? REPO_ROOT,
        env: input.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      resolvePromise({ code: null, signal: null, timedOut: false, output: `Erro: ${messageOf(error)} — Solução: verifique o comando\n` })
      return
    }
    let output = ''
    let timedOut = false
    let killTimer
    const timer = Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true
          child.kill('SIGTERM')
          killTimer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS)
        }, input.timeoutMs)
      : undefined
    child.stdout?.on('data', chunk => { output += String(chunk) })
    child.stderr?.on('data', chunk => { output += String(chunk) })
    child.once('error', error => {
      if (timer !== undefined) clearTimeout(timer)
      if (killTimer !== undefined) clearTimeout(killTimer)
      resolvePromise({ code: null, signal: null, timedOut, output: `${output}Erro: ${messageOf(error)}\n` })
    })
    child.once('close', (code, signal) => {
      if (timer !== undefined) clearTimeout(timer)
      if (killTimer !== undefined) clearTimeout(killTimer)
      resolvePromise({ code, signal, timedOut, output })
    })
  })
}

/**
 * Write one captured output to the log file (mode 0600, parent directories).
 * @param {string} path log path.
 * @param {string} output captured stdout+stderr.
 * @returns {void}
 */
function writeLog(path, output) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, output, { mode: 0o600 })
  try { chmodSync(path, 0o600) } catch { /* best effort on exotic filesystems */ }
}

/** Counts of the node:test reporter (`ℹ tests/pass/fail/skipped`). */
function testCounts(output) {
  const counts = { tests: 0, pass: 0, fail: 0, skipped: 0 }
  for (const line of output.split('\n')) {
    const match = /^\s*ℹ (tests|pass|fail|skipped) (\d+)\s*$/.exec(line)
    if (match !== null) counts[match[1]] = Number(match[2])
  }
  return counts
}

/**
 * Step (1) of the contract: the offline suite (`node --test`, no network and no
 * key). A failure aborts the runner with exit 1 BEFORE any paid request.
 * @param {NodeJS.ProcessEnv} env environment (inherited).
 * @returns {Promise<{ ok: boolean, counts: object, output: string }>}
 */
async function runOfflineSuite(env) {
  const result = await runProcess({
    file: process.execPath,
    args: ['--test', '--test-concurrency=1', OFFLINE_GLOB],
    env,
    timeoutMs: DEFAULT_TIMEOUT_MS,
  })
  const counts = testCounts(result.output)
  return { ok: result.code === 0 && !result.timedOut, counts, output: result.output }
}

/** Temp root: `DSH_LIVE_TMP` when it exists as a directory, else `os.tmpdir()`. */
function tmpRoot(env) {
  const configured = env['DSH_LIVE_TMP']
  if (typeof configured === 'string' && configured.length > 0) {
    try {
      if (statSync(configured).isDirectory()) return configured
    } catch { /* fall through to os.tmpdir() */ }
  }
  return tmpdir()
}

/**
 * Resolve the child script. `DSH_LIVE_CHILD` is a TEST-ONLY override and is
 * honored only in `--dry-run` or when the key present is the fake canary
 * (`sk-live-canary-<hex>`); with a real key it is ignored with a warning
 * (ROADMAP F5-03 PASSO 3/riscos).
 * @param {object} input
 * @param {NodeJS.ProcessEnv} input.env environment.
 * @param {boolean} input.dry dry run.
 * @param {string} input.keyVar key variable name.
 * @returns {string} child script path.
 */
function childScriptOf({ env, dry, keyVar }) {
  const override = env['DSH_LIVE_CHILD']
  if (typeof override !== 'string' || override.length === 0) return F1_REAL
  const candidate = isAbsolute(override) ? override : resolve(REPO_ROOT, override)
  if (dry) return candidate
  const key = env[keyVar]
  if (typeof key === 'string' && CANARY_KEY_PATTERN.test(key)) return candidate
  process.stderr.write('warning: DSH_LIVE_CHILD ignored (honored only in --dry-run or with the fake canary key)\n')
  return F1_REAL
}

/**
 * Read `DSH_LIVE_TIMEOUT_MS` (default 20 min).
 * @param {NodeJS.ProcessEnv} env environment.
 * @returns {number} timeout in ms.
 * @throws {Error} on a non-positive/non-integer value (caller exits 2).
 */
function timeoutOf(env) {
  const raw = env['DSH_LIVE_TIMEOUT_MS']
  if (raw === undefined || raw === '') return DEFAULT_TIMEOUT_MS
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`DSH_LIVE_TIMEOUT_MS="${raw}" is not a positive integer`)
  }
  return value
}

/**
 * Environment of the dry-run child: the real key variables and the real opt-in
 * are removed and only the fake canary key remains (the dry run never talks to
 * a provider; the canary proves the scan path end to end).
 * @param {NodeJS.ProcessEnv} env runner environment.
 * @param {string} canaryKey fake `sk-live-canary-<hex>` key.
 * @returns {NodeJS.ProcessEnv} child environment.
 */
function dryEnv(env, canaryKey) {
  const out = { ...env }
  delete out['DEEPSEEK_API_KEY']
  delete out['OPENROUTER_API_KEY']
  delete out['DEEPCLAUDE_API_KEY']
  delete out['DSH_E2E_REAL']
  out['DEEPSEEK_API_KEY'] = canaryKey
  return out
}

/**
 * Print the final contract line (one stdout line, metrics only).
 * @param {object} report report-like object.
 * @param {string} path written report path or `'none'`.
 * @returns {void}
 */
function printResult(report, path) {
  process.stdout.write(`${liveResultLine(report, path)}\n`)
}

/** Report-like object of a run that produced no report (skip/config/guard/leak). */
function bareOutcome({ mode, result, exit, cost = 0, requests = 0, scenarios = 0, k2Median = null, peak = null }) {
  return { mode, result, exit, totalCostUsd: cost, requests, scenariosRun: scenarios, k2: { median: k2Median }, peak }
}

/**
 * CLI entry point (exported so the offline tests can pin every contract branch).
 * @param {readonly string[]} argv arguments after the script path.
 * @param {object} [runtime] injection seam for tests (`{ env }`).
 * @returns {Promise<number>} exit code 0–5.
 */
export async function main(argv, runtime = {}) {
  const startedAt = new Date().toISOString()
  const startedMs = Date.now()
  const env = runtime.env ?? process.env
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    process.stderr.write(`Erro: ${messageOf(error)} — Solução: node scripts/live/run-live.mjs --help\n`)
    return EXIT.CONFIG
  }
  if (options.help) {
    process.stdout.write(`${helpText()}\n`)
    return EXIT.OK
  }
  const dry = options.dryRun || env['DSH_LIVE_DRY'] === '1'
  const mode = dry ? 'dry' : 'real'

  // (1) Offline suite: a red suite never reaches the paid path.
  if (!options.noOffline) {
    const offline = await runOfflineSuite(env)
    if (!offline.ok) {
      process.stdout.write(`offline: FAIL (tests=${offline.counts.tests} pass=${offline.counts.pass} fail=${offline.counts.fail}) — the paid run was not started\n`)
      process.stderr.write(offline.output)
      printResult(bareOutcome({ mode, result: 'fail', exit: EXIT.FAIL }), 'none')
      return EXIT.FAIL
    }
    process.stdout.write(`offline: pass (tests=${offline.counts.tests} pass=${offline.counts.pass} fail=${offline.counts.fail} skipped=${offline.counts.skipped})\n`)
  }

  // (2) Preflight (presence of the key only; budget checks in every mode).
  const pf = preflight({ env, scheduled: options.scheduled, dry })
  if (pf.ok !== true) {
    process.stderr.write(`${pf.message}\n`)
    printResult(bareOutcome({ mode, result: 'config', exit: EXIT.CONFIG }), 'none')
    return EXIT.CONFIG
  }
  const { keyVar, ceilingUsd } = pf

  // (3) Double opt-in gate; a manual no-opt-in run is a documented SKIP (exit 0),
  // a scheduled one is a CONFIG error (exit 2 — anti false-green).
  if (!dry) {
    const decision = gate({ env, keyVar })
    if (decision.run !== true) {
      if (options.scheduled) {
        process.stderr.write(`Erro: ${decision.reason} — Solução: export DSH_E2E_REAL=1 and ${keyVar} before the scheduled run\n`)
        printResult(bareOutcome({ mode, result: 'config', exit: EXIT.CONFIG }), 'none')
        return EXIT.CONFIG
      }
      process.stdout.write(`${SKIP_PREFIX} DSH_E2E_REAL=1 + ${keyVar})\n`)
      printResult(bareOutcome({ mode: 'skipped', result: 'skipped', exit: EXIT.OK }), 'none')
      return EXIT.OK
    }
  }

  // (4) Zero-cost spend guard. The F1-10 child has its own SpendTracker on the
  // paid path; on `--dry-run` there is no tracker (nothing is spent), so the
  // runner proves the abort path itself with the profile's pessimistic cost.
  let worst = 0
  try {
    worst = pessimisticProfileUsd()
  } catch (error) {
    process.stderr.write(`Erro: ${messageOf(error)} — Solução: o preço oficial do deepseek-flash deve existir em src/host/cost.ts\n`)
    printResult(bareOutcome({ mode, result: 'config', exit: EXIT.CONFIG }), 'none')
    return EXIT.CONFIG
  }
  if (dry && worst > ceilingUsd * GUARD_RATIO) {
    process.stderr.write(`Erro: the pessimistic worst case of the profile (US$ ${worst.toFixed(4)}) crosses the 90 % guard of the ceiling `
      + `US$ ${ceilingUsd.toFixed(4)} — Solução: raise DSH_LIVE_MAX_USD (hard ceiling US$ ${CEILING_USD.toFixed(2)}) or reduce the profile; `
      + 'no request was sent and no money was spent\n')
    printResult(bareOutcome({ mode, result: 'aborted-cost', exit: EXIT.SPEND_CAP }), 'none')
    return EXIT.SPEND_CAP
  }

  // (5) Temporary directory (0700) and child command.
  let timeoutMs
  try {
    timeoutMs = timeoutOf(env)
  } catch (error) {
    process.stderr.write(`Erro: ${messageOf(error)} — Solução: unset DSH_LIVE_TIMEOUT_MS or pass a positive integer\n`)
    printResult(bareOutcome({ mode, result: 'config', exit: EXIT.CONFIG }), 'none')
    return EXIT.CONFIG
  }
  const tmpDir = mkdtempSync(join(tmpRoot(env), 'dsh-btw-live-'))
  chmodSync(tmpDir, 0o700)
  const outMd = join(tmpDir, 'live.md')
  const outJson = join(tmpDir, 'live.json')
  const logPath = options.log !== undefined ? resolve(options.log) : join(tmpDir, 'child.log')
  const reportPath = options.report !== undefined ? resolve(options.report) : undefined
  const dryCanaryKey = `sk-live-canary-${randomBytes(8).toString('hex')}`
  const scanSecret = dry ? dryCanaryKey : env[keyVar]
  const childScript = childScriptOf({ env, dry, keyVar })
  const childArgs = [...profileArgs(), '--cap-usd', String(ceilingUsd), '--out', outMd, '--json', outJson]
  if (options.scheduled) childArgs.push('--strict')
  const child = dry
    ? { file: process.execPath, args: [childScript, '--dry-run', ...childArgs], env: dryEnv(env, dryCanaryKey) }
    : { file: process.execPath, args: [WITH_KEYS, '--key-env', keyVar, '--', process.execPath, childScript, ...childArgs], env }

  const cleanup = () => {
    if (env['DSH_LIVE_KEEP_TMP'] === '1') return
    try { rmSync(tmpDir, { recursive: true, force: true }) } catch { /* best effort */ }
  }

  // (6) Run the child; its combined output goes to the log, never to stdout.
  const childRun = await runProcess({ ...child, timeoutMs })
  writeLog(logPath, childRun.output)

  // (7) Read the F1-10 summary block with the F1-10 validator, plus the raw JSON.
  let summary = null
  const check = spawnSync(process.execPath, [SUMMARY, outMd, '--check'], { cwd: REPO_ROOT, env, encoding: 'utf8', timeout: 120_000 })
  if (check.status === 0) {
    try { summary = JSON.parse(check.stdout) } catch { summary = null }
  }
  let raw = null
  try { raw = JSON.parse(readFileSync(outJson, 'utf8')) } catch { raw = null }

  // (8) Map the child outcome; a leak always wins (exit 5, artifacts deleted).
  const mapped = mapExit({
    childExit: childRun.code,
    summary,
    raw,
    leak: false,
    timedOut: childRun.timedOut,
    mode,
    scheduled: options.scheduled,
  })
  let forceFail = false
  if (env['DSH_LIVE_FORCE_FAIL'] === '1') {
    if (dry) forceFail = true
    else process.stderr.write('warning: DSH_LIVE_FORCE_FAIL ignored in a real run (it only proves the fail path in --dry-run)\n')
  }
  const final = forceFail ? { result: 'fail', exit: EXIT.FAIL } : mapped

  // (9) Build/write the closed report, then canary-scan every artifact (by value).
  let report = null
  let reportWritten = 'none'
  if (summary !== null || raw !== null) {
    report = buildReport({
      summary,
      raw,
      startedAt,
      durationMs: Math.max(0, Date.now() - startedMs),
      mode,
      scheduled: options.scheduled,
      ceilingUsd,
      exit: final.exit,
      result: final.result,
    })
    try {
      validateReport(report)
    } catch (error) {
      process.stderr.write(`Erro: ${messageOf(error)} — Solução: o formato do relatório do f1-real divergiu; rode --dry-run e inspecione o --json\n`)
      report = null
      final.result = 'fail'
      final.exit = EXIT.FAIL
    }
    if (report !== null && reportPath !== undefined) {
      mkdirSync(dirname(reportPath), { recursive: true })
      writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
      reportWritten = reportPath
    }
  }
  const artifacts = [outMd, outJson, logPath]
  if (reportWritten !== 'none') artifacts.push(reportWritten)
  const scanned = scanFiles(artifacts, needles(scanSecret))
  const leaked = scanned.filter(entry => entry.count > 0)
  if (leaked.length > 0) {
    for (const path of [outMd, outJson, logPath, reportWritten]) {
      if (path === 'none') continue
      try { rmSync(path, { force: true }) } catch { /* best effort */ }
    }
    cleanup()
    process.stderr.write(`Erro: segredo detectado em ${leaked.length} arquivo(s) — Solução: os artefatos foram apagados; `
      + 'rotacione a chave se ela apareceu em algum log externo (o valor nunca é impresso)\n')
    printResult(bareOutcome({ mode, result: 'leak', exit: EXIT.LEAK }), 'none')
    return EXIT.LEAK
  }

  // (10) Scenario table (metrics only) and the final contract line.
  if (report !== null) {
    for (const scenario of report.scenarios) {
      process.stdout.write(`  scenario ${scenario.name} attempts=${scenario.attempts} `
        + `ok=${scenario.ok === null ? 'na' : String(scenario.ok)} `
        + `hit_median=${scenario.hitMedian === null ? 'na' : scenario.hitMedian.toFixed(3)}\n`)
    }
  }
  printResult(report ?? bareOutcome({ mode, result: final.result, exit: final.exit }), reportWritten)
  cleanup()
  return final.exit
}

/** `true` when this module is the process entry point (not imported by a test). */
function isEntry() {
  const entry = process.argv[1]
  if (entry === undefined) return false
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isEntry()) {
  main(process.argv.slice(2)).then(
    code => { process.exitCode = code },
    (error) => {
      process.stderr.write(`Erro: ${messageOf(error)} — Solução: rode node scripts/live/run-live.mjs --help\n`)
      process.exitCode = EXIT.FAIL
    },
  )
}
