/**
 * Offline suite for the F1-10 live-validation helpers (`scripts/live/**`).
 *
 * No network and no real key: every paid path is exercised through pure helpers,
 * `--dry-run` smoke (checkout's `llm-mock-server`) or child processes whose
 * environment is stripped. The opt-in contract, allowlist, spend cap, K3
 * numbers, report format and summary block are pinned here.
 */

import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'

import {
  assertNoSecret, gate, redact, secretValues, skipLine, strictError,
} from '../../scripts/live/lib/env.mjs'
import {
  KEY_TARGET, MissingKeyError, buildEnv, parseArgs as parseWithKeysArgs,
} from '../../scripts/live/with-keys.mjs'
import {
  MAX_CAP_USD, SpendCapExceeded, SpendTracker, officialProjectionOverride,
  pessimisticEstimate, routeOverride,
} from '../../scripts/live/lib/spend.mjs'
import { k3 } from '../../scripts/live/lib/k3.mjs'
import {
  checkSummary, extractSummary, median, percent, percentile, renderReport, summaryBlock,
} from '../../scripts/live/lib/report.mjs'
import { main as summaryMain } from '../../scripts/live/summary.mjs'
import { dshSkip } from '../helpers/dsh-loader.ts'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const LIVE_DIR = join(REPO_ROOT, 'scripts', 'live')
const F1_REAL = join(LIVE_DIR, 'f1-real.mjs')
const WITH_KEYS = join(LIVE_DIR, 'with-keys.mjs')
const SUMMARY = join(LIVE_DIR, 'summary.mjs')

/** Environment without any real key/opt-in, for the SKIP/strict assertions. */
function strippedEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env['DEEPSEEK_API_KEY']
  delete env['OPENROUTER_API_KEY']
  delete env['DEEPCLAUDE_API_KEY']
  delete env['DSH_E2E_REAL']
  return { ...env, ...extra }
}

/** Minimal `results` object accepted by `renderReport`/`summaryBlock`. */
function sampleResults(overrides: Record<string, unknown> = {}) {
  const results = {
    mode: 'live',
    dryRun: false,
    date: '2026-12-05T03:00:00.000Z',
    commit: 'cbec098deadbeef',
    dshVersion: 'dsh-v0.2.3-alpha.3',
    dshCheckout: '/Volumes/Ext2TB/Projects/deepseek-harness',
    model: 'deepseek/deepseek-v4.1-flash',
    effort: 'inherit/default',
    policy: 'omit',
    sideMaxTokens: 1536,
    maxTokensParent: 2048,
    peak: false,
    capUsd: 0.5,
    route: 'openrouter',
    routeNote: 'OpenRouter',
    routePricingNote: 'Wafer prices',
    fixture: { seed: 1, nonce: '1-f1real', turns: 3, estimatedTokens: 60_000, slack: 1.2 },
    attempts: [
      {
        scenario: 'idle', attempt: 1, warmup: false, usage: { inputTokens: 500, cacheReadTokens: 51_500, cacheWriteTokens: 0, outputTokens: 100 },
        hitRate: 51_500 / 52_000, costUsd: 0.001, openTurn: false, zeroWrite: true, error: null,
        k3: { preserved: 0.0011, broken: 0.0028, measured: 0.0011 },
      },
      {
        scenario: 'idle', attempt: 2, warmup: false, usage: { inputTokens: 500, cacheReadTokens: 51_600, cacheWriteTokens: 0, outputTokens: 90 },
        hitRate: 51_600 / 52_100, costUsd: 0.001, openTurn: false, zeroWrite: true, error: null,
        k3: { preserved: 0.0011, broken: 0.0028, measured: 0.0011 },
      },
    ],
    scenarioStats: [
      { scenario: 'idle', attempts: 2, measured: 2, warmups: 0, n: 2, median: 0.99, p10: 0.99, min: 0.99, max: 0.99, medianCost: 0.001, medianCacheRead: 51_550, medianPreserved: 0.0011, medianBroken: 0.0028 },
    ],
    zeroWrite: true,
    zeroWriteChecks: 2,
    zeroWriteFailures: [] as string[],
    requests: 10,
    spendUsd: 0.004,
    spendGuardTripped: false,
    retries: [] as unknown[],
    prefix: { serviceParentVsSide: true, followUpPrefix: true },
    openTurn: { attempts: [], inconclusive: false, allOpenTurn: true, parentFinished: true, answerHasValue: true },
    asserts: [{ id: '(i)', label: 'cacheRead > 0', pass: true, evidence: '51500' }],
    k2: { target: 0.9, median: 0.99, p10: 0.99, pass: true, perScenario: { idle: { n: 2, required: 10, median: 0.99, p10: 0.99, pass: true } } },
    k3: { official: { measured: 0.0011, preserved: 0.0011, broken: 0.0028, vsPreserved: 1, brokenOverMeasured: 2.5, pass: true }, route: { measured: 0.0011, preserved: 0.0011, broken: 0.0028, vsPreserved: 1, brokenOverMeasured: 2.5, pass: false } },
    k3Options: {},
    risks: ['risk'],
    routeDeviation: 'route deviation',
    conclusion: 'conclusion',
    startedAt: '2026-12-05T03:00:00.000Z',
    stateDir: '/tmp/x',
    parent: { precedingInput: 52_000, prefixShort: false },
  }
  return { ...results, ...overrides }
}

describe('f1-real · env.gate (opt-in duplo)', () => {
  test('sem DSH_E2E_REAL=1 ⇒ run:false com motivo', () => {
    const decision = gate({ env: {} })
    assert.equal(decision.run, false)
    assert.match((decision as { reason: string }).reason, /DSH_E2E_REAL=1/)
  })

  test('com opt-in e sem a chave ⇒ run:false (o CLI sai 2 sob --strict)', () => {
    const decision = gate({ env: { DSH_E2E_REAL: '1' } })
    assert.equal(decision.run, false)
    assert.match((decision as { reason: string }).reason, /DEEPSEEK_API_KEY/)
  })

  test('com opt-in e chave presente ⇒ run:true (só presença)', () => {
    const decision = gate({ env: { DSH_E2E_REAL: '1', DEEPSEEK_API_KEY: 'sk-canary-value' } })
    assert.equal(decision.run, true)
    assert.equal((decision as { keyVar: string }).keyVar, 'DEEPSEEK_API_KEY')
  })

  test('skipLine começa por SKIP: e não contém segredo', () => {
    const line = skipLine({ reason: 'DSH_E2E_REAL=1 is not set' })
    assert.match(line, /^SKIP: /)
    assert.match(line, /nothing was sent/)
  })

  test('strictError segue o formato Erro: … — Solução: …', () => {
    const line = strictError({ reason: 'DEEPSEEK_API_KEY is not set' })
    assert.match(line, /^Erro: .+ — Solução: .+$/)
  })

  test('redact substitui o VALOR do segredo', () => {
    const value = 'sk-live-0123456789abcdef'
    const text = `erro com ${value} no meio`
    assert.equal(redact(text, [value]), 'erro com [REDACTED] no meio')
  })

  test('assertNoSecret lança quando o valor aparece (canário por valor)', () => {
    const value = 'sk-live-0123456789abcdef'
    assert.throws(() => assertNoSecret(`x ${value} y`, [value], 'report'), /leaked/)
    assert.doesNotThrow(() => assertNoSecret('texto limpo', [value], 'report'))
  })

  test('redact ignora valores curtos (não destrói o texto)', () => {
    assert.equal(redact('abc', ['ab']), 'abc')
  })

  test('secretValues devolve só valores não vazios', () => {
    assert.deepEqual(secretValues({ DEEPSEEK_API_KEY: 'x', OPENROUTER_API_KEY: '' }), ['x'])
  })
})

describe('f1-real · with-keys (allowlist de ambiente)', () => {
  test('buildEnv descarta FOO_SECRET e GITHUB_TOKEN e mantém PATH/DSH_HOME/a chave', () => {
    const env = buildEnv({
      PATH: '/usr/bin', HOME: '/Users/x', DSH_HOME: '/Volumes/Ext2TB/x', DSH_E2E_REAL: '1',
      FOO_SECRET: 'nope', GITHUB_TOKEN: 'nope', OPENROUTER_API_KEY: 'fake-openrouter-key', DEEPSEEK_API_KEY: 'fake-deepseek-key',
    } as NodeJS.ProcessEnv)
    assert.equal(env['PATH'], '/usr/bin')
    assert.equal(env['DSH_HOME'], '/Volumes/Ext2TB/x')
    assert.equal(env['DSH_E2E_REAL'], '1')
    assert.equal(env[KEY_TARGET], 'fake-deepseek-key')
    assert.equal(env['FOO_SECRET'], undefined)
    assert.equal(env['GITHUB_TOKEN'], undefined)
  })

  test('--key-env mapeia outro nome para DEEPSEEK_API_KEY e NÃO passa o nome original', () => {
    const env = buildEnv({
      PATH: '/usr/bin', OPENROUTER_API_KEY: 'fake-openrouter-key', LC_ALL: 'pt_BR.UTF-8', NVM_DIR: '/nvm',
    } as NodeJS.ProcessEnv, { keyEnv: 'OPENROUTER_API_KEY' })
    assert.equal(env[KEY_TARGET], 'fake-openrouter-key')
    assert.equal(env['OPENROUTER_API_KEY'], undefined, 'o nome de origem não pode vazar para o filho')
    assert.equal(env['LC_ALL'], 'pt_BR.UTF-8')
    assert.equal(env['NVM_DIR'], '/nvm')
  })

  test('sem a chave ⇒ MissingKeyError com exitCode 4 (nunca imprime o valor)', () => {
    try {
      buildEnv({ PATH: '/usr/bin' } as NodeJS.ProcessEnv)
      assert.fail('should have thrown')
    } catch (error) {
      assert.ok(error instanceof MissingKeyError)
      assert.equal((error as MissingKeyError).exitCode, 4)
      assert.match((error as Error).message, /DEEPSEEK_API_KEY/)
    }
  })

  test('CLI sem a chave sai com 4', () => {
    const baseEnv = strippedEnv()
    if (process.env['PATH'] !== undefined) baseEnv['PATH'] = process.env['PATH']
    const result = spawnSync(process.execPath, [WITH_KEYS, '--', 'true'], { env: baseEnv, encoding: 'utf8' })
    assert.equal(result.status, 4, result.stderr)
    assert.match(result.stderr, /Erro: .+ — Solução: .+/)
  })

  test('parseArgs recusa argumento inesperado', () => {
    assert.throws(() => parseWithKeysArgs(['bogus']), /unexpected argument/)
  })
})

describe('f1-real · CLI parsing', () => {
  test('--scale multiplica n-idle/n-open/n-follow', async () => {
    const { parseArgs } = await import('../../scripts/live/f1-real.mjs')
    const options = parseArgs(['--scale', '2', '--dry-run']) as { nIdle: number; nOpen: number; nFollow: number; scale: number }
    assert.equal(options.nIdle, 20)
    assert.equal(options.nOpen, 10)
    assert.equal(options.nFollow, 8)
    assert.equal(options.scale, 2)
    assert.throws(() => parseArgs(['--scale', '0']), /--scale must be a positive integer/)
  })

  test('defaults do protocolo F1-10 (K2 0.90, cap 0.50, wait-ms 0, prefix 50000)', async () => {
    const { parseArgs } = await import('../../scripts/live/f1-real.mjs')
    const options = parseArgs([]) as {
      k2: number; capUsd: number; waitMs: number; prefixTokens: number; maxAttempts: number; scenarios: string[]
    }
    assert.equal(options.k2, 0.9)
    assert.equal(options.capUsd, 0.5)
    assert.equal(options.waitMs, 0)
    assert.equal(options.prefixTokens, 50_000)
    assert.equal(options.maxAttempts, 3)
    assert.deepEqual(options.scenarios, ['idle', 'open-turn', 'follow-up'])
  })
})

describe('f1-real · SpendTracker (teto e guarda de 90 %)', () => {
  test('cap é FORÇADO a ≤ 0,50 (valor maior é recusado, não silenciado)', () => {
    assert.throws(() => new SpendTracker(0.51, { route: { model: 'deepseek-flash' } }), /exceeds the hard ceiling/)
    assert.equal(MAX_CAP_USD, 0.5)
    const tracker = new SpendTracker(0.5, { route: { model: 'deepseek-flash' } })
    assert.equal(tracker.capUsd, 0.5)
  })

  test('wouldExceed dispara ao cruzar 90 % do teto', () => {
    const tracker = new SpendTracker(0.5, { route: { model: 'deepseek-flash' } })
    assert.equal(tracker.wouldExceed(0.46), true)
    assert.equal(tracker.wouldExceed(0.1), false)
  })

  test('guard lança SpendCapExceeded com exitCode 4 e não gasta', () => {
    const tracker = new SpendTracker(0.5, { route: { model: 'deepseek-flash' } })
    try {
      tracker.guard(0.49, 'request')
      assert.fail('should have thrown')
    } catch (error) {
      assert.ok(error instanceof SpendCapExceeded)
      assert.equal((error as SpendCapExceeded).exitCode, 4)
      assert.equal(tracker.total(), 0)
      assert.equal(tracker.tripped, error)
    }
  })

  test('add() acumula custo/requisições e preserva a tabela oficial', () => {
    const tracker = new SpendTracker(0.5, { route: { model: 'deepseek-flash' } })
    const usd = tracker.add({ inputTokens: 250, cacheReadTokens: 100_000, cacheWriteTokens: 0, outputTokens: 400 }, 'deepseek-flash', Date.UTC(2026, 11, 5, 12, 0, 0))
    assert.ok(usd > 0 && usd < 0.001)
    assert.equal(tracker.requests(), 1)
    assert.ok(tracker.total() > 0)
  })

  test('rota desconhecida nunca ganha preço inventado', () => {
    const tracker = new SpendTracker(0.5, { route: { model: 'unknown-model' } })
    assert.throws(() => tracker.add({ inputTokens: 1, outputTokens: 1 }, 'unknown-model'), /no price/)
  })

  test('pessimisticEstimate = prefixo × miss + saída × out (pior caso)', () => {
    const estimate = pessimisticEstimate({ prefixTokens: 100_000, maxOutputTokens: 1000, route: { model: 'deepseek-flash' } })
    // pior caso: 100000 × 0.30/M (pico) + 1000 × 1.20/M = 0.03 + 0.0012
    assert.ok(Math.abs(estimate - 0.0312) < 1e-9, String(estimate))
  })
})

describe('f1-real · k3 (números do ROADMAP)', () => {
  test('prefixo 100 000, sufixo 250, saída 400, flash off-peak ⇒ preserved≈0,0005775 e broken≈0,0152775', () => {
    const result = k3({
      usage: { inputTokens: 250, cacheReadTokens: 100_000, cacheWriteTokens: 0, outputTokens: 400 },
      prefixTokens: 100_000,
      route: { model: 'deepseek-flash' },
      now: Date.UTC(2026, 11, 5, 12, 0, 0), // sábado 12:00 UTC ⇒ off-peak
    })
    assert.ok(Math.abs((result.preserved as number) - 0.0005775) < 1e-12)
    assert.ok(Math.abs((result.broken as number) - 0.0152775) < 1e-12)
    assert.ok(Math.abs((result.brokenOverMeasured as number) - 26.4545454545) < 1e-6)
  })

  test('measured == preserved ⇒ vsPreserved == 1 e pass', () => {
    const result = k3({
      usage: { inputTokens: 250, cacheReadTokens: 100_000, cacheWriteTokens: 0, outputTokens: 400 },
      prefixTokens: 100_000,
      route: { model: 'deepseek-flash' },
      now: Date.UTC(2026, 11, 5, 12, 0, 0),
    })
    assert.equal(result.vsPreserved, 1)
    assert.equal(result.pass, true)
  })

  test('preço desconhecido ⇒ pass null (nunca inventa)', () => {
    const result = k3({
      usage: { inputTokens: 250, cacheReadTokens: 100_000, outputTokens: 400 },
      prefixTokens: 100_000,
      route: { model: 'unknown-model' },
      now: Date.now(),
    })
    assert.equal(result.pass, null)
    assert.equal(result.measured, null)
  })

  test('rota com preço próprio (Wafer) reprova no limiar de 10× — a razão hit/miss é 2,8×', () => {
    const route = { provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' }
    const override = routeOverride(route, { hit: 0.018, miss: 0.0503, out: 0.48 })
    const result = k3({
      usage: { inputTokens: 500, cacheReadTokens: 51_500, cacheWriteTokens: 0, outputTokens: 100 },
      prefixTokens: 52_000,
      route,
      now: Date.now(),
      options: { pricingOverride: override },
    })
    assert.equal(typeof result.pass, 'boolean')
    assert.ok((result.brokenOverMeasured as number) < 10)
    assert.equal(result.pass, false)
  })

  test('officialProjectionOverride devolve a tabela oficial para a rota medida', () => {
    const route = { provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' }
    const override = officialProjectionOverride(route)
    const entry = override[`${route.provider}/${route.model}`] as { offPeak: { hit: number; miss: number } }
    assert.ok(entry !== undefined)
    assert.equal(entry.offPeak.hit, 0.003)
    assert.equal(entry.offPeak.miss, 0.15)
  })
})

describe('f1-real · report e summary', () => {
  test('median/percentile helpers', () => {
    assert.equal(median([3, 1, 2]), 2)
    assert.equal(median([1, 2, 3, 4]), 2.5)
    assert.equal(percentile([1, 2, 3, 4, 5], 10), 1)
    assert.equal(Number.isNaN(median([])), true)
    assert.equal(percent(0.9963), '99.63%')
  })

  test('renderReport tem as colunas exigidas e um bloco summary parseável', () => {
    const markdown = renderReport(sampleResults() as never)
    for (const column of ['Cenário', 'cacheRead', 'cacheWrite', 'hit-rate', 'preservado', 'quebrado', 'openTurn', 'warmup']) {
      assert.ok(markdown.includes(column), `coluna ausente: ${column}`)
    }
    for (const section of ['## Método', '## Tabela por cenário', '## Tentativas', '## Asserts (PASS/FAIL)', '## K3', '## Custo', '## Desvio de rota', '## Conclusão']) {
      assert.ok(markdown.includes(section), `seção ausente: ${section}`)
    }
    const summary = extractSummary(markdown)
    assert.ok(summary !== null)
    const checked = checkSummary(summary)
    assert.deepEqual(checked.problems, [])
    assert.equal(checked.ok, true)
    assert.equal((summary as { k2: { median: number } }).k2.median, 0.99)
  })

  test('summaryBlock é JSON válido entre os marcadores', () => {
    const block = summaryBlock(sampleResults() as never)
    assert.ok(block.startsWith('<!-- f1-real:summary:start -->'))
    assert.ok(block.endsWith('<!-- f1-real:summary:end -->'))
    const parsed = JSON.parse(block.split('<!-- f1-real:summary:start -->')[1]!.split('<!-- f1-real:summary:end -->')[0]!) as Record<string, unknown>
    assert.equal(parsed['zeroWrite'], true)
    assert.equal(parsed['spendUsd'], 0.004)
  })

  test('checkSummary rejeita bloco sem campos/tipos exigidos', () => {
    const broken = checkSummary({ date: 'not-a-date', commit: '', dshVersion: 3, model: 'm', effort: 'e', policy: 'omit', peak: 'yes', k2: {}, k3: {}, zeroWrite: 'true', spendUsd: 'x', requests: -1 })
    assert.equal(broken.ok, false)
    assert.ok(broken.problems.length >= 8)
  })

  test('nenhum valor parecido com chave no relatório (assertNoSecret por valor)', () => {
    const markdown = renderReport(sampleResults() as never)
    assert.doesNotMatch(markdown, /sk-[A-Za-z0-9]{16,}/)
    assert.doesNotThrow(() => assertNoSecret(markdown, ['sk-canary-value-0123456789'], 'markdown'))
  })

  test('summary.mjs --check aceita um relatório gerado em --dry-run', () => {
    const dir = mkdtempSync(join(tmpdir(), 'btw-f1-summary-'))
    try {
      const file = join(dir, 'report.md')
      writeFileSync(file, renderReport(sampleResults({ mode: 'mock', k2: { target: 0.9, median: null, p10: null, pass: null, perScenario: {} }, k3: { official: {}, route: {} } }) as never))
      const accepted = summaryMain([file, '--check'])
      assert.equal(accepted.code, 0, accepted.stderr)
      const field = summaryMain([file, '--field', 'k2.target'])
      assert.equal(field.code, 0)
      assert.equal(field.stdout.trim(), '0.9')
      const medianField = summaryMain([file, '--field', 'k2.median'])
      assert.equal(medianField.code, 0)
      assert.equal(medianField.stdout.trim(), 'null')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('summary.mjs rejeita bloco ausente e campo faltando', () => {
    const dir = mkdtempSync(join(tmpdir(), 'btw-f1-summary-'))
    try {
      const missing = join(dir, 'missing.md')
      writeFileSync(missing, '# sem bloco\n')
      assert.equal(summaryMain([missing, '--check']).code, 1)
      assert.equal(summaryMain([missing]).code, 1)
      const invalid = join(dir, 'invalid.md')
      writeFileSync(invalid, '<!-- f1-real:summary:start -->\n{"foo":1}\n<!-- f1-real:summary:end -->\n')
      assert.equal(summaryMain([invalid, '--check']).code, 1)
      assert.equal(summaryMain([invalid, '--field', 'k2.median']).code, 1)
      assert.equal(summaryMain([]).code, 2)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('f1-real · CLI pré-condições (offline)', () => {
  test('sem DSH_E2E_REAL=1 ⇒ exit 0 e saída SKIP: (zero requisições)', () => {
    const result = spawnSync(process.execPath, [F1_REAL], { cwd: REPO_ROOT, env: strippedEnv(), encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /^SKIP: /)
  })

  test('DSH_E2E_REAL=1 sem a chave sob --strict ⇒ exit 2 e Erro: … — Solução: …', () => {
    const result = spawnSync(process.execPath, [F1_REAL, '--strict'], { cwd: REPO_ROOT, env: strippedEnv({ DSH_E2E_REAL: '1' }), encoding: 'utf8' })
    assert.equal(result.status, 2, result.stderr)
    assert.match(result.stderr, /^Erro: .+ — Solução: .+$/m)
  })

  test('--cap-usd acima de 0,50 é recusado antes de qualquer chamada', () => {
    const result = spawnSync(process.execPath, [F1_REAL, '--dry-run', '--cap-usd', '2.00'], { cwd: REPO_ROOT, env: strippedEnv(), encoding: 'utf8' })
    assert.equal(result.status, 2)
    assert.match(result.stderr, /exceeds the F1-10 ceiling/)
  })
})

const dryRunSkip = dshSkip()
const dryRunSmoke = (): void => {
  const dir = mkdtempSync(join(tmpdir(), 'btw-f1-dryrun-'))
  try {
    const out = join(dir, 'report.md')
    const json = join(dir, 'raw.json')
    const result = spawnSync(process.execPath, [
      F1_REAL, '--dry-run', '--scenarios', 'idle', '--n-idle', '2',
      '--prefix-tokens', '2000', '--gap-ms', '0', '--wait-ms', '0',
      '--out', out, '--json', json,
    ], {
      cwd: REPO_ROOT,
      env: strippedEnv({ DSH_CHECKOUT: process.env['DSH_CHECKOUT'] ?? '' }),
      encoding: 'utf8',
      timeout: 180_000,
    })
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
    assert.ok(existsSync(out), 'relatório deveria existir')
    assert.ok(existsSync(json), 'json deveria existir')
    const markdown = readFileSync(out, 'utf8')
    for (const column of ['Cenário', 'cacheRead', 'hit-rate', 'warmup']) assert.ok(markdown.includes(column), column)
    const summary = extractSummary(markdown)
    assert.ok(summary !== null)
    assert.equal((summary as { k2: { median: unknown } }).k2.median, null, 'dry-run: K2 n/a')
    assert.equal((summary as { mode: string }).mode, 'mock')
    assert.equal((summary as { zeroWrite: boolean }).zeroWrite, true, 'zero-write deve passar no mock')
    const raw = JSON.parse(readFileSync(json, 'utf8')) as { spendUsd: number; requests: number }
    assert.equal(raw.spendUsd, 0)
    assert.ok(raw.requests > 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (dryRunSkip === false) {
  test('fumaça --dry-run (mock da F1-06) ⇒ exit 0, relatório com colunas e K2/K3 n/a', dryRunSmoke)
} else {
  test('fumaça --dry-run (mock da F1-06) — sem DSH_CHECKOUT não há como compor o Host', { skip: dryRunSkip }, () => {})
}
