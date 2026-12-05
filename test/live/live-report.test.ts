/**
 * F5-03 — closed report schema `dsh-btw-live/1`, `mapExit` and the
 * `LIVE_RESULT` line (ROADMAP F5-03 PASSO 4).
 *
 * The mapping is pinned against a REAL `--dry-run` of the F1-10 harness (so the
 * test never derives the raw shape from the code under test) plus synthetic
 * fixtures for each exit branch. No network, no sleep, no key.
 */

import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'

import { buildReport, liveResultLine, mapExit, validateReport } from '../../scripts/live/lib/live-report.mjs'
import { extractSummary } from '../../scripts/live/lib/report.mjs'
import { EXIT, K2_MIN, MIN_REQUESTS, MIN_SCENARIOS, SCHEMA } from '../../scripts/live/lib/live-profile.mjs'
import { dshSkip } from '../helpers/dsh-loader.ts'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const F1_REAL = join(REPO_ROOT, 'scripts', 'live', 'f1-real.mjs')
const LIVE_RESULT_PATTERN = /^LIVE_RESULT mode=(real|dry|skipped) result=(pass|fail|inconclusive|aborted-cost|skipped|leak|config) exit=([0-5]) cost_usd=\d+\.\d{4} requests=\d+ scenarios=\d+ k2_median=(\d+\.\d{3}|na) peak=(true|false|na) report=(\S+|none)$/

/** Minimal summary block (the F1-10 machine contract) with overrides. */
function summaryFixture(overrides: Record<string, unknown> = {}) {
  return {
    date: '2026-12-05T03:10:00.000Z',
    commit: 'cbec098deadbeef',
    dshVersion: 'dsh-v0.2.3-alpha.3',
    model: 'deepseek/deepseek-v4.1-flash',
    effort: 'inherit',
    policy: 'omit',
    peak: false,
    k2: { target: K2_MIN, median: 0.9998, pass: true },
    k3: { pass: true, basis: 'official-table-projection', routePass: false },
    zeroWrite: true,
    spendUsd: 0.0234,
    requests: 16,
    mode: 'live',
    route: 'openrouter',
    ...overrides,
  }
}

/** Raw `--json` fixture with the scenario stats + per-scenario K2 verdicts. */
function rawFixture(overrides: Record<string, unknown> = {}) {
  const scenarioStats = [
    { scenario: 'idle', attempts: 3, measured: 3, median: 0.9998 },
    { scenario: 'open-turn', attempts: 2, measured: 2, median: 0.9997 },
    { scenario: 'follow-up', attempts: 3, measured: 3, median: 0.9996 },
    { scenario: 'no-tools', attempts: 2, measured: 2, median: null },
  ]
  return {
    mode: 'live',
    commit: 'cbec098deadbeef',
    dshVersion: 'dsh-v0.2.3-alpha.3',
    dshCommit: '841f76d3c5fakedscommit',
    model: 'deepseek/deepseek-v4.1-flash',
    effort: 'inherit',
    policy: 'omit',
    peak: false,
    requests: 16,
    spendUsd: 0.0234,
    zeroWrite: true,
    route: 'openrouter',
    scenarioStats,
    k2: {
      target: K2_MIN,
      median: 0.9998,
      pass: true,
      perScenario: {
        idle: { n: 3, required: 3, median: 0.9998, pass: true },
        'open-turn': { n: 2, required: 2, median: 0.9997, pass: true },
        'follow-up': { n: 3, required: 2, median: 0.9996, pass: true },
      },
    },
    noTools: { attempts: [{}, {}], lookupExecutions: 0, zeroWrite: true, degraded: ['tool-call-attempt', null], pass: true },
    ...overrides,
  }
}

/** A valid report built from the fixtures (loosely typed for the assertions). */
function reportFixture(overrides: Record<string, unknown> = {}): Record<string, any> {
  return buildReport({
    summary: summaryFixture(),
    raw: rawFixture(),
    startedAt: '2026-12-05T03:10:00.000Z',
    durationMs: 120_000,
    mode: 'real',
    scheduled: false,
    ceilingUsd: 0.3,
    exit: EXIT.OK,
    result: 'pass',
    ...overrides,
  }) as Record<string, any>
}

describe('live-report · schema fechado dsh-btw-live/1', () => {
  test('o relatório de um --dry-run real valida (mapping do formato F1-10)', { skip: dshSkip() }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'btw-live-report-'))
    try {
      const out = join(dir, 'live.md')
      const json = join(dir, 'live.json')
      const run = spawnSync(process.execPath, [
        F1_REAL, '--dry-run', '--scenarios', 'idle,follow-up,no-tools',
        '--n-idle', '2', '--n-follow', '1', '--n-notools', '2',
        '--prefix-tokens', '2000', '--gap-ms', '0', '--wait-ms', '0',
        '--out', out, '--json', json,
      ], {
        cwd: REPO_ROOT,
        env: { ...process.env, DSH_CHECKOUT: process.env['DSH_CHECKOUT'] ?? '' },
        encoding: 'utf8',
        timeout: 180_000,
      })
      assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`)
      const markdown = readFileSync(out, 'utf8')
      const summary = extractSummary(markdown)
      assert.ok(summary !== null)
      const raw = JSON.parse(readFileSync(json, 'utf8')) as Record<string, unknown>
      const report = buildReport({
        summary,
        raw,
        startedAt: '2026-12-05T03:10:00.000Z',
        durationMs: 1000,
        mode: 'dry',
        scheduled: false,
        ceilingUsd: 0.3,
        exit: EXIT.OK,
        result: 'pass',
      }) as Record<string, any>
      assert.equal(validateReport(report), true)
      assert.equal(report.mode, 'dry')
      assert.equal(report.scenariosRun, report.scenarios.length)
      assert.ok(report.scenarios.some((entry: { name: string }) => entry.name === 'no-tools'))
      assert.equal(report.aborted, false)
      assert.equal(report.k2.median, null, 'dry-run: K2 n/a')
      assert.equal(report.k3.pass, null, 'dry-run: K3 n/a (sem cache real)')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('constantes do contrato: schema, K2, pisos anti falso-verde', () => {
    assert.equal(SCHEMA, 'dsh-btw-live/1')
    assert.equal(K2_MIN, 0.9)
    assert.equal(MIN_REQUESTS, 8)
    assert.equal(MIN_SCENARIOS, 3)
  })

  test('chave desconhecida ⇒ validateReport lança', () => {
    const report = { ...reportFixture(), extra: true }
    assert.throws(() => validateReport(report), /unknown field "extra"/)
    const nested = reportFixture()
    ;(nested.k2 as Record<string, unknown>)['leak'] = 1
    assert.throws(() => validateReport(nested), /unknown field "k2\.leak"/)
  })

  test('string > 80 caracteres e número infinito são rejeitados', () => {
    const long = reportFixture()
    long.plugin.commit = 'x'.repeat(81)
    assert.throws(() => validateReport(long), /exceeds 80 characters/)
    const infinite = reportFixture()
    infinite.totalCostUsd = Number.POSITIVE_INFINITY
    assert.throws(() => validateReport(infinite), /finite non-negative number/)
    const nan = reportFixture()
    nan.k2.median = Number.NaN
    assert.throws(() => validateReport(nan), /k2\.median/)
  })

  test('mais de 20 cenários é rejeitado', () => {
    const report = reportFixture()
    report.scenarios = Array.from({ length: 21 }, (_, index) => ({ name: `s${index}`, attempts: 1, ok: null, hitMedian: null }))
    report.scenariosRun = 21
    assert.throws(() => validateReport(report), /at most 20/)
  })

  test('o relatório real mapeia custo, K2 e o veredito por cenário', () => {
    const report = reportFixture()
    assert.equal(report.totalCostUsd, 0.0234)
    assert.equal(report.requests, 16)
    assert.equal(report.k2.median, 0.9998)
    assert.equal(report.k2.pass, true)
    assert.equal(report.k3.pass, true)
    assert.equal(report.zeroWrite, true)
    assert.deepEqual(report.scenarios.map((entry: { name: string }) => entry.name), ['idle', 'open-turn', 'follow-up', 'no-tools'])
    assert.equal(report.scenarios[3]!.ok, true, 'no-tools usa raw.noTools.pass')
  })
})

describe('live-report · mapExit (códigos 0–5)', () => {
  test('filho 0 saudável ⇒ pass/0', () => {
    assert.deepEqual(
      mapExit({ childExit: 0, summary: summaryFixture(), raw: rawFixture(), leak: false, timedOut: false, mode: 'real' }),
      { result: 'pass', exit: 0 },
    )
  })

  test('filho 1 ⇒ fail/1; filho 3 ⇒ fail/1; filho desconhecido ⇒ fail/1', () => {
    for (const childExit of [1, 3, 130]) {
      assert.deepEqual(
        mapExit({ childExit, summary: summaryFixture(), raw: rawFixture(), leak: false, timedOut: false, mode: 'real' }),
        { result: 'fail', exit: 1 },
      )
    }
  })

  test('filho 2 ⇒ config/2 e filho 4 ⇒ aborted-cost/4', () => {
    assert.deepEqual(mapExit({ childExit: 2, summary: null, raw: null, leak: false, timedOut: false, mode: 'real' }), { result: 'config', exit: 2 })
    assert.deepEqual(mapExit({ childExit: 4, summary: null, raw: null, leak: false, timedOut: false, mode: 'real' }), { result: 'aborted-cost', exit: 4 })
  })

  test('timeout ⇒ inconclusive/3 e vazamento ⇒ leak/5 (o vazamento vence)', () => {
    assert.deepEqual(mapExit({ childExit: null, summary: null, raw: null, leak: false, timedOut: true, mode: 'real' }), { result: 'inconclusive', exit: 3 })
    assert.deepEqual(mapExit({ childExit: 0, summary: summaryFixture(), raw: rawFixture(), leak: true, timedOut: false, mode: 'real' }), { result: 'leak', exit: 5 })
  })

  test('filho 0 sem relatório ⇒ fail/1', () => {
    assert.deepEqual(mapExit({ childExit: 0, summary: null, raw: null, leak: false, timedOut: false, mode: 'dry' }), { result: 'fail', exit: 1 })
  })

  test('k2.pass false, k3.pass false ou zeroWrite false ⇒ fail/1', () => {
    const k2Fail = summaryFixture({ k2: { target: K2_MIN, median: 0.1, pass: false } })
    assert.deepEqual(mapExit({ childExit: 0, summary: k2Fail, raw: rawFixture(), leak: false, timedOut: false, mode: 'real' }), { result: 'fail', exit: 1 })
    const k3Fail = summaryFixture({ k3: { pass: false } })
    assert.deepEqual(mapExit({ childExit: 0, summary: k3Fail, raw: rawFixture(), leak: false, timedOut: false, mode: 'real' }), { result: 'fail', exit: 1 })
    const writeFail = summaryFixture({ zeroWrite: false })
    assert.deepEqual(mapExit({ childExit: 0, summary: writeFail, raw: rawFixture(), leak: false, timedOut: false, mode: 'real' }), { result: 'fail', exit: 1 })
  })

  test('em --dry-run os vereditos K2/K3 são n/a e não reprovam (PASSO 5: dry-run ⇒ 0)', () => {
    const dryVerdicts = summaryFixture({
      k2: { target: K2_MIN, median: 0.1, pass: false },
      k3: { pass: false },
      zeroWrite: true,
    })
    assert.deepEqual(
      mapExit({ childExit: 0, summary: dryVerdicts, raw: rawFixture(), leak: false, timedOut: false, mode: 'dry' }),
      { result: 'pass', exit: 0 },
    )
  })

  test('execução real "vazia" (poucas requisições ou < 3 cenários) ⇒ fail/1', () => {
    const fewRequests = summaryFixture({ requests: MIN_REQUESTS - 1 })
    assert.deepEqual(mapExit({ childExit: 0, summary: fewRequests, raw: rawFixture(), leak: false, timedOut: false, mode: 'real' }), { result: 'fail', exit: 1 })
    const fewScenarios = rawFixture({ scenarioStats: [{ scenario: 'idle', attempts: 3, measured: 3, median: 0.99 }], noTools: undefined })
    assert.deepEqual(mapExit({ childExit: 0, summary: summaryFixture(), raw: fewScenarios, leak: false, timedOut: false, mode: 'real' }), { result: 'fail', exit: 1 })
    // O mesmo relatório em dry-run é aceito (a régua anti falso-verde é do modo real).
    assert.deepEqual(mapExit({ childExit: 0, summary: fewRequests, raw: fewScenarios, leak: false, timedOut: false, mode: 'dry' }), { result: 'pass', exit: 0 })
  })
})

describe('live-report · linha LIVE_RESULT', () => {
  test('casa a regex do contrato e não contém segredo', () => {
    const line = liveResultLine(reportFixture(), 'docs/validation/f5-live-20261205.json')
    assert.match(line, LIVE_RESULT_PATTERN)
    assert.ok(!line.includes('sk-'))
    assert.equal(line.split('\n').length, 1)
  })

  test('campos ausentes viram na/none (skip, config e leak)', () => {
    assert.match(liveResultLine({ mode: 'skipped', result: 'skipped', exit: 0 }, 'none'), LIVE_RESULT_PATTERN)
    assert.match(liveResultLine({ mode: 'real', result: 'config', exit: 2 }, 'none'), LIVE_RESULT_PATTERN)
    assert.match(liveResultLine({ mode: 'real', result: 'aborted-cost', exit: 4 }, 'none'), /result=aborted-cost exit=4/)
    const dry = liveResultLine({
      mode: 'dry', result: 'pass', exit: 0, totalCostUsd: 0, requests: 0, scenariosRun: 0,
      k2: { median: null }, peak: false,
    }, 'none')
    assert.match(dry, /mode=dry result=pass exit=0/)
    assert.match(dry, /k2_median=na/, 'dry-run: mediana n/a')
    assert.match(dry, /peak=false/)
  })
})
