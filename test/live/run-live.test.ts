/**
 * F5-03 — contract of `scripts/live/run-live.mjs` (ROADMAP F5-03 PASSO 4).
 *
 * Every runner branch is driven through a CHILD PROCESS with the fake child
 * (`test/live/fixtures/fake-f1-real.mjs`) so the contract is tested from the
 * outside, exactly like the nightly job will consume it. No network, no real
 * key, no spend: the only child that touches the checkout is the "ignored
 * DSH_LIVE_CHILD" case, which aborts at the spend guard before any request.
 */

import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'

import { parseArgs } from '../../scripts/live/run-live.mjs'
import { validateReport } from '../../scripts/live/lib/live-report.mjs'
import { dshSkip } from '../helpers/dsh-loader.ts'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const RUN_LIVE = join(REPO_ROOT, 'scripts', 'live', 'run-live.mjs')
const FAKE = join(REPO_ROOT, 'test', 'live', 'fixtures', 'fake-f1-real.mjs')
const LIVE_RESULT_PATTERN = /^LIVE_RESULT mode=(real|dry|skipped) result=(pass|fail|inconclusive|aborted-cost|skipped|leak|config) exit=([0-5]) cost_usd=\d+\.\d{4} requests=\d+ scenarios=\d+ k2_median=(\d+\.\d{3}|na) peak=(true|false|na) report=(\S+|none)$/
const CANARY_KEY = 'sk-live-canary-0123456789abcdef'

/** Variables the runner interprets: removed from the inherited environment. */
const RUNNER_VARIABLES = [
  'DEEPSEEK_API_KEY', 'OPENROUTER_API_KEY', 'DEEPCLAUDE_API_KEY', 'DSH_E2E_REAL',
  'DSH_LIVE_KEY_VAR', 'DSH_LIVE_MAX_USD', 'DSH_LIVE_DRY', 'DSH_LIVE_FORCE_FAIL',
  'DSH_LIVE_CHILD', 'DSH_LIVE_TIMEOUT_MS', 'DSH_LIVE_KEEP_TMP', 'DSH_LIVE_TMP',
  'DSH_LIVE_FAKE_EXIT', 'DSH_LIVE_FAKE_SCENARIOS', 'DSH_LIVE_FAKE_REQUESTS',
  'DSH_LIVE_FAKE_K2_PASS', 'DSH_LIVE_FAKE_K3_PASS', 'DSH_LIVE_FAKE_ZERO',
  'DSH_LIVE_FAKE_NO_REPORT', 'DSH_LIVE_FAKE_LEAK', 'DSH_LIVE_FAKE_ENVDUMP',
  'DSH_LIVE_FAKE_MARKER', 'FOO_SECRET', 'GITHUB_TOKEN',
]

const liveResultOf = (stdout: string): { line: string; mode: string; result: string; exit: number } => {
  const lines = stdout.trim().split('\n').filter(line => line.startsWith('LIVE_RESULT '))
  assert.equal(lines.length, 1, `exactly one LIVE_RESULT line, got:\n${stdout}`)
  const line = lines[0]!
  assert.match(line, LIVE_RESULT_PATTERN)
  const parsed = /mode=(\w+) result=([\w-]+) exit=(\d)/.exec(line)!
  return { line, mode: parsed[1]!, result: parsed[2]!, exit: Number(parsed[3]!) }
}

/** `false` when a built checkout is available (contract tests that need it). */
const realSkip = dshSkip()
const noSkip = realSkip === false

/** Clean environment of the runner (no key/opt-in); `extra` wins. */
function cleanEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = { ...process.env }
  for (const name of RUNNER_VARIABLES) delete env[name]
  if (env['DSH_CHECKOUT'] === undefined && noSkip) env['DSH_CHECKOUT'] = '/Volumes/Ext2TB/Projects/deepseek-harness'
  return { ...env, ...extra } as NodeJS.ProcessEnv
}

/**
 * Spawn the runner with `--no-offline` (the offline suite has its own tests; the
 * runner step is covered by the acceptance run) and return the captured result.
 */
function runRunner(args: readonly string[], env: NodeJS.ProcessEnv, timeout = 300_000) {
  return spawnSync(process.execPath, [RUN_LIVE, '--no-offline', ...args], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
    timeout,
  })
}

/** Scratch directory helpers in `$TMPDIR`. */
function scratch(): { dir: string, report: string, log: string } {
  const dir = mkdtempSync(join(tmpdir(), 'btw-run-live-'))
  return { dir, report: join(dir, 'report.json'), log: join(dir, 'child.log') }
}

describe('run-live · flags e contrato estável', () => {
  test('parseArgs tolera um `--` solto e ignora-o (contrato do pnpm 11)', () => {
    const withStray = parseArgs(['--', '--scheduled']) as Record<string, unknown>
    assert.equal(withStray['scheduled'], true)
    const plain = parseArgs(['--dry-run', '--report', 'x.json', '--log', 'y.log']) as Record<string, unknown>
    assert.equal(plain['dryRun'], true)
    assert.equal(plain['report'], 'x.json')
    assert.equal(plain['log'], 'y.log')
    assert.throws(() => parseArgs(['--bogus']), /unexpected argument/)
    assert.throws(() => parseArgs(['--report']), /needs a value/)
  })

  test('--help imprime o contrato (flags, variáveis, códigos e LIVE_RESULT)', () => {
    const result = runRunner(['--help'], cleanEnv())
    assert.equal(result.status, 0, result.stderr)
    for (const token of ['--scheduled', '--dry-run', '--report', '--log', 'DSH_E2E_REAL', 'DSH_LIVE_MAX_USD', 'LIVE_RESULT', 'Exit codes: 0', '5 secret leak']) {
      assert.ok(result.stdout.includes(token), `--help deve citar ${token}`)
    }
  })
})

describe('run-live · anti falso-verde (opt-in e --scheduled)', () => {
  test('sem opt-in ⇒ SKIPPED real scenarios + LIVE_RESULT mode=skipped exit=0', () => {
    const result = runRunner([], cleanEnv())
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /^SKIPPED real scenarios \(opt-in: DSH_E2E_REAL=1 \+ DEEPSEEK_API_KEY\)$/m)
    const line = liveResultOf(result.stdout)
    assert.equal(line.mode, 'skipped')
    assert.equal(line.result, 'skipped')
    assert.equal(line.exit, 0)
  })

  test('--scheduled sem opt-in ⇒ exit 2 com Erro: … — Solução: …', () => {
    const result = runRunner(['--scheduled'], cleanEnv())
    assert.equal(result.status, 2, result.stderr)
    assert.match(result.stderr, /Erro: .+ — Solução: .+/)
    const line = liveResultOf(result.stdout)
    assert.equal(line.result, 'config')
    assert.equal(line.exit, 2)
  })

  test('DSH_E2E_REAL=1 sem a chave em --scheduled ⇒ exit 2', () => {
    const result = runRunner(['--scheduled'], cleanEnv({ DSH_E2E_REAL: '1' }))
    assert.equal(result.status, 2, result.stderr)
    assert.match(result.stderr, /Erro: .+ — Solução: .+/)
    assert.equal(liveResultOf(result.stdout).result, 'config')
  })

  test('um `--` solto antes das flags equivale à flag (pnpm 11)', () => {
    const scheduled = runRunner(['--', '--scheduled'], cleanEnv())
    assert.equal(scheduled.status, 2, scheduled.stderr)
    assert.equal(liveResultOf(scheduled.stdout).result, 'config')
  })
})

describe('run-live · orçamento e provas gratuitas', () => {
  test('DSH_LIVE_MAX_USD=0.5 ⇒ exit 2 (o teto só pode baixar)', () => {
    const result = runRunner([], cleanEnv({ DSH_LIVE_DRY: '1', DSH_LIVE_MAX_USD: '0.5' }))
    assert.equal(result.status, 2, result.stderr)
    assert.match(result.stderr, /DSH_LIVE_MAX_USD=0.5 exceeds the US\$ 0.30 ceiling/)
    assert.equal(liveResultOf(result.stdout).result, 'config')
  })

  test('DSH_LIVE_MAX_USD=0.00001 em --dry-run ⇒ exit 4 aborted-cost sem rodar o filho', () => {
    const { dir, log } = scratch()
    try {
      const marker = join(dir, 'child-ran')
      const result = runRunner([], cleanEnv({
        DSH_LIVE_DRY: '1', DSH_LIVE_MAX_USD: '0.00001',
        DSH_LIVE_CHILD: FAKE, DSH_LIVE_FAKE_MARKER: marker,
      }))
      assert.equal(result.status, 4, result.stderr)
      assert.match(result.stderr, /Erro: .+ — Solução: .+/)
      const line = liveResultOf(result.stdout)
      assert.equal(line.result, 'aborted-cost')
      assert.equal(line.exit, 4)
      assert.equal(existsSync(marker), false, 'o guarda roda antes do filho')
      assert.equal(existsSync(log), false, 'nenhum log foi escrito')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('--dry-run com o fake saudável ⇒ exit 0, relatório válido e tabela de cenários', () => {
    const { dir, report } = scratch()
    try {
      const result = runRunner(['--report', report], cleanEnv({ DSH_LIVE_DRY: '1', DSH_LIVE_CHILD: FAKE }))
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
      const line = liveResultOf(result.stdout)
      assert.equal(line.mode, 'dry')
      assert.equal(line.result, 'pass')
      assert.equal(line.exit, 0)
      assert.ok(result.stdout.includes('scenario idle attempts=3'), result.stdout)
      assert.ok(result.stdout.includes('scenario no-tools attempts=2'), result.stdout)
      assert.ok(existsSync(report), 'o relatório deveria existir')
      const parsed = JSON.parse(readFileSync(report, 'utf8')) as Record<string, unknown>
      assert.equal(validateReport(parsed), true)
      assert.equal(parsed['schema'], 'dsh-btw-live/1')
      assert.equal(parsed['mode'], 'dry')
      assert.equal(parsed['result'], 'pass')
      assert.equal(parsed['exit'], 0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('DSH_LIVE_FORCE_FAIL=1 em --dry-run ⇒ exit 1 result=fail (e o relatório diz fail)', () => {
    const { dir, report } = scratch()
    try {
      const result = runRunner(['--report', report], cleanEnv({
        DSH_LIVE_DRY: '1', DSH_LIVE_CHILD: FAKE, DSH_LIVE_FORCE_FAIL: '1',
      }))
      assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`)
      assert.equal(liveResultOf(result.stdout).result, 'fail')
      const parsed = JSON.parse(readFileSync(report, 'utf8')) as Record<string, unknown>
      assert.equal(validateReport(parsed), true)
      assert.equal(parsed['result'], 'fail')
      assert.equal(parsed['exit'], 1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('run-live · códigos do filho e vazamento', () => {
  for (const [childExit, result, exit] of [
    [1, 'fail', 1], [2, 'config', 2], [4, 'aborted-cost', 4],
  ] as const) {
    test(`fake com exit ${childExit} ⇒ result=${result} exit=${exit}`, () => {
      const { dir } = scratch()
      try {
        const run = runRunner([], cleanEnv({ DSH_LIVE_DRY: '1', DSH_LIVE_CHILD: FAKE, DSH_LIVE_FAKE_EXIT: String(childExit) }))
        assert.equal(run.status, exit, `${run.stdout}\n${run.stderr}`)
        const line = liveResultOf(run.stdout)
        assert.equal(line.result, result)
        assert.equal(line.exit, exit)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }

  test('fake que escreve a chave canária no --log ⇒ exit 5 e artefatos apagados', () => {
    const { dir, report, log } = scratch()
    try {
      const run = runRunner(['--report', report, '--log', log], cleanEnv({
        DSH_LIVE_DRY: '1', DSH_LIVE_CHILD: FAKE, DSH_LIVE_FAKE_LEAK: '1',
      }))
      assert.equal(run.status, 5, `${run.stdout}\n${run.stderr}`)
      assert.match(run.stderr, /Erro: segredo detectado em \d+ arquivo\(s\) — Solução: .+/)
      assert.ok(!run.stderr.includes('sk-live-canary-'), 'o valor nunca é impresso')
      assert.equal(liveResultOf(run.stdout).result, 'leak')
      assert.equal(existsSync(report), false, 'relatório apagado')
      assert.equal(existsSync(log), false, 'log apagado')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('timeout do filho (DSH_LIVE_TIMEOUT_MS) ⇒ inconclusive/3', () => {
    const { dir } = scratch()
    try {
      const run = runRunner([], cleanEnv({
        DSH_LIVE_DRY: '1', DSH_LIVE_CHILD: FAKE,
        DSH_LIVE_FAKE_SLEEP_MS: '5000', DSH_LIVE_TIMEOUT_MS: '300',
      }), 60_000)
      assert.equal(run.status, 3, `${run.stdout}\n${run.stderr}`)
      assert.equal(liveResultOf(run.stdout).result, 'inconclusive')
      assert.equal(liveResultOf(run.stdout).exit, 3)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('run-live · filho real com a chave canária (sem gasto)', () => {
  test('o filho do modo real recebe só a allowlist (FOO_SECRET/GITHUB_TOKEN ausentes)', { skip: realSkip }, () => {
    const { dir, log } = scratch()
    try {
      const run = runRunner(['--log', log], cleanEnv({
        DSH_E2E_REAL: '1', DEEPSEEK_API_KEY: CANARY_KEY,
        DSH_LIVE_CHILD: FAKE, DSH_LIVE_FAKE_ENVDUMP: '1',
        FOO_SECRET: 'should-not-pass', GITHUB_TOKEN: 'should-not-pass',
      }))
      assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`)
      assert.equal(liveResultOf(run.stdout).result, 'pass')
      const logged = readFileSync(log, 'utf8')
      const dumpLine = logged.split('\n').find(line => line.startsWith('fake-env: '))
      assert.ok(dumpLine !== undefined, 'o fake deveria despejar os nomes do ambiente')
      const names = new Set(dumpLine!.replace('fake-env: ', '').split(','))
      assert.equal(names.has('FOO_SECRET'), false)
      assert.equal(names.has('GITHUB_TOKEN'), false)
      assert.equal(names.has('DEEPSEEK_API_KEY'), true, 'a chave (nome) chega ao filho')
      assert.equal(names.has('DSH_LIVE_FAKE_ENVDUMP'), true, 'DSH_LIVE_* é contrato')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('execução real "vazia" (poucas requisições e 1 cenário) ⇒ exit 1', { skip: realSkip }, () => {
    const { dir, report } = scratch()
    try {
      const run = runRunner(['--report', report], cleanEnv({
        DSH_E2E_REAL: '1', DEEPSEEK_API_KEY: CANARY_KEY, DSH_LIVE_CHILD: FAKE,
        DSH_LIVE_FAKE_REQUESTS: '2', DSH_LIVE_FAKE_SCENARIOS: '1',
      }))
      assert.equal(run.status, 1, `${run.stdout}\n${run.stderr}`)
      const line = liveResultOf(run.stdout)
      assert.equal(line.mode, 'real')
      assert.equal(line.result, 'fail')
      const parsed = JSON.parse(readFileSync(report, 'utf8')) as Record<string, unknown>
      assert.equal(parsed['requests'], 2)
      assert.equal(parsed['scenariosRun'], 1)
      assert.equal(parsed['result'], 'fail')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('DSH_LIVE_CHILD é ignorado com uma chave que não é a canária', { skip: realSkip }, () => {
    const { dir, report } = scratch()
    try {
      const marker = join(dir, 'fake-ran')
      const run = runRunner(['--report', report], cleanEnv({
        DSH_E2E_REAL: '1', DEEPSEEK_API_KEY: 'sk-test-0123456789abcdef',
        DSH_LIVE_CHILD: FAKE, DSH_LIVE_FAKE_MARKER: marker, DSH_LIVE_MAX_USD: '0.00001',
      }))
      assert.equal(run.status, 4, `${run.stdout}\n${run.stderr}`)
      assert.equal(liveResultOf(run.stdout).result, 'aborted-cost')
      assert.equal(existsSync(marker), false, 'o fake NÃO pode ter rodado')
      assert.match(run.stderr, /warning: DSH_LIVE_CHILD ignored/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
