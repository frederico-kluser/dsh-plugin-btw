#!/usr/bin/env node
/**
 * Offline stand-in for `scripts/live/f1-real.mjs` (F5-03 PASSO 4).
 *
 * The runner's contract tests (`test/live/run-live.test.ts`) must exercise every
 * exit code and every mapping branch WITHOUT network, WITHOUT a real key and
 * WITHOUT spending money. `DSH_LIVE_CHILD` is the runner's test-only override;
 * this fake accepts the same `--out`/`--json`/`--dry-run` surface as the real
 * child and writes its report with the F1-10 renderers (`renderReport` /
 * `summaryBlock`) so the test never derives the format from the real report.
 *
 * Behavior is driven by `DSH_LIVE_FAKE_*` variables, which also proves that
 * `with-keys.mjs` keeps the `DSH_LIVE_*` contract variables in the child.
 *
 * Not for production: it is imported by nothing and only runs as a child of the
 * live-suite tests.
 */

import { writeFileSync } from 'node:fs'
import { renderReport } from '../../../scripts/live/lib/report.mjs'

/** Parse `--flag value` pairs (only the ones the fake cares about). */
function parse(argv) {
  const options = { dryRun: false, out: undefined, json: undefined }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--dry-run') { options.dryRun = true; continue }
    if (argument === '--out') { options.out = argv[index + 1]; index += 1; continue }
    if (argument === '--json') { options.json = argv[index + 1]; index += 1; continue }
  }
  return options
}

/** Non-negative integer from the environment, or the fallback. */
function intEnv(env, name, fallback) {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  return Number.isInteger(value) && value >= 0 ? value : fallback
}

/** Boolean from the environment (`'1'`/`'true'` are true), or the fallback. */
function boolEnv(env, name, fallback) {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  return raw === '1' || raw === 'true'
}

/** Deterministic synthetic `results` object accepted by the F1-10 renderers. */
function buildResults(env, dryRun) {
  const mode = dryRun ? 'mock' : 'live'
  const k2Median = Number(env['DSH_LIVE_FAKE_K2'] ?? '0.99')
  const k2Pass = boolEnv(env, 'DSH_LIVE_FAKE_K2_PASS', true)
  const k3Pass = boolEnv(env, 'DSH_LIVE_FAKE_K3_PASS', true)
  const zeroWrite = boolEnv(env, 'DSH_LIVE_FAKE_ZERO', true)
  const requests = intEnv(env, 'DSH_LIVE_FAKE_REQUESTS', 16)
  const scenarioCount = Math.min(4, intEnv(env, 'DSH_LIVE_FAKE_SCENARIOS', 4))
  const names = ['idle', 'open-turn', 'follow-up', 'no-tools'].slice(0, scenarioCount)
  const attemptOf = (scenario, index) => ({
    scenario,
    attempt: index,
    warmup: false,
    usage: { inputTokens: 10, cacheReadTokens: 50_000, cacheWriteTokens: 0, outputTokens: 8 },
    hitRate: 0.9998,
    costUsd: 0.0009,
    openTurn: scenario === 'open-turn',
    degraded: scenario === 'no-tools' ? 'tool-call-attempt' : null,
    error: null,
    zeroWrite,
    zeroWriteReasons: [],
    k3: {
      official: { measured: 0.00018, preserved: 0.00022, broken: 0.0091, vsPreserved: 0.84, brokenOverMeasured: 49.3, pass: k3Pass },
      route: { measured: 0.0011, preserved: 0.0011, broken: 0.0031, vsPreserved: 0.99, brokenOverMeasured: 2.8, pass: false },
    },
    route: { effort: 'inherit' },
    wireRecord: { messageHashes: ['a'], messageCount: 1, messageRoles: ['system'] },
  })
  const attempts = []
  for (const name of names) {
    if (name === 'no-tools') {
      attempts.push(attemptOf(name, 1), attemptOf(name, 2))
    } else {
      for (let index = 1; index <= 3; index += 1) attempts.push(attemptOf(name, index))
    }
  }
  const scenarioStats = names.map(name => ({
    scenario: name,
    attempts: attempts.filter(attempt => attempt.scenario === name).length,
    measured: attempts.filter(attempt => attempt.scenario === name).length,
    warmups: 0,
    n: attempts.filter(attempt => attempt.scenario === name).length,
    median: k2Median,
    p10: k2Median,
    min: k2Median,
    max: k2Median,
    medianCost: 0.0009,
    medianCacheRead: 50_000,
    medianPreserved: 0.00022,
    medianBroken: 0.0091,
  }))
  const perScenario = {}
  for (const name of names) {
    if (name === 'no-tools') continue
    perScenario[name] = { n: 3, required: 3, median: k2Median, p10: k2Median, pass: k2Pass }
  }
  const noTools = names.includes('no-tools')
    ? {
        attempts: attempts.filter(attempt => attempt.scenario === 'no-tools'),
        lookupExecutionsBefore: 1,
        lookupExecutionsAfter: 1,
        lookupExecutions: 0,
        zeroWrite,
        degraded: ['tool-call-attempt', 'tool-call-attempt'],
        degradedValid: true,
        pass: true,
      }
    : undefined
  return {
    mode,
    dryRun,
    date: '2026-12-05T03:00:00.000Z',
    commit: 'cbec098fakecommit',
    dshVersion: 'dsh-v0.2.3-alpha.3',
    dshCommit: '841f76d3c5fakedscommit',
    dshCheckout: '/Volumes/Ext2TB/Projects/deepseek-harness',
    model: 'deepseek/deepseek-v4.1-flash',
    effort: 'inherit',
    policy: 'omit',
    sideMaxTokens: 1536,
    maxTokensParent: 2048,
    peak: false,
    capUsd: 0.3,
    waitMs: 0,
    gapMs: 0,
    maxAttempts: 3,
    route: 'openrouter',
    routeNote: 'fake OpenRouter route (offline contract test)',
    routePricingNote: 'fake prices (offline contract test)',
    hitl: 'fake HITL (offline contract test)',
    fixture: { seed: 1, nonce: '1-f1real', turns: 7, estimatedTokens: 70_000, slack: 1.4, requestedPrefixTokens: 50_000, warmups: 0 },
    attempts,
    scenarioStats,
    zeroWrite,
    zeroWriteChecks: attempts.length,
    zeroWriteFailures: zeroWrite ? [] : [`idle#1: fake violation`],
    requests,
    spendUsd: dryRun ? 0 : 0.0234,
    spendGuardTripped: false,
    retries: [],
    prefix: { serviceParentVsSide: true, followUpPrefix: true, wireParentVsSide: true, wireFollowUpPrefix: true, wireSystemAtPosition0: true, pinnedRequests: 16, wireRequests: 16 },
    openTurn: { attempts: [], inconclusive: false, allOpenTurn: true, parentFinished: true, answerHasValue: true },
    asserts: [{ id: '(i)', label: 'fake assert', pass: k2Pass, evidence: 'fake' }],
    k2: { target: 0.9, median: k2Median, p10: k2Median, pass: k2Pass, perScenario },
    k3: {
      official: { measured: 0.00018, preserved: 0.00022, broken: 0.0091, vsPreserved: 0.84, brokenOverMeasured: 49.3, pass: k3Pass },
      route: { measured: 0.0011, preserved: 0.0011, broken: 0.0031, vsPreserved: 0.99, brokenOverMeasured: 2.8, pass: false },
    },
    k3Options: {},
    risks: ['fake risk'],
    routeDeviation: 'fake route deviation',
    nextSteps: ['fake next step'],
    conclusion: 'fake conclusion',
    startedAt: '2026-12-05T03:00:00.000Z',
    stateDir: '/tmp/fake-f1-real',
    parent: { precedingInput: 50_000, prefixShort: false },
    ...noTools === undefined ? {} : { noTools },
  }
}

/** CLI entry point. */
function main() {
  const env = process.env
  const options = parse(process.argv.slice(2))
  const marker = env['DSH_LIVE_FAKE_MARKER']
  if (typeof marker === 'string' && marker.length > 0) {
    try { writeFileSync(marker, 'ran\n') } catch { /* the assertion reads existence only */ }
  }
  if (env['DSH_LIVE_FAKE_ENVDUMP'] === '1') {
    process.stdout.write(`fake-env: ${Object.keys(env).sort().join(',')}\n`)
  }
  if (env['DSH_LIVE_FAKE_LEAK'] === '1') {
    // Deliberate leak of the canary key into the child log: the runner MUST
    // detect it, delete the artifacts and exit 5 (never printing the value).
    process.stdout.write(`fake-leak: ${env['DEEPSEEK_API_KEY'] ?? 'absent'}\n`)
  }
  const sleepMs = intEnv(env, 'DSH_LIVE_FAKE_SLEEP_MS', 0)
  if (sleepMs > 0) {
    // Used by the runner-contract timeout test: the runner kills the child
    // before it writes any artifact (timeout ⇒ inconclusive/exit 3).
    const until = Date.now() + sleepMs
    while (Date.now() < until) {
      // Busy wait keeps the fake synchronous and dependency-free; the runner's
      // timeout fires on its own event loop and sends SIGTERM.
    }
  }
  if (env['DSH_LIVE_FAKE_NO_REPORT'] !== '1') {
    const results = buildResults(env, options.dryRun)
    if (typeof options.out === 'string' && options.out.length > 0) {
      writeFileSync(options.out, renderReport(results), 'utf8')
    }
    if (typeof options.json === 'string' && options.json.length > 0) {
      writeFileSync(options.json, `${JSON.stringify(results, null, 2)}\n`, { mode: 0o600 })
    }
  }
  const exit = intEnv(env, 'DSH_LIVE_FAKE_EXIT', 0)
  process.exitCode = exit
}

main()
