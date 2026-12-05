/**
 * F5-03 — environment allowlist contract of `scripts/live/with-keys.mjs`
 * (ROADMAP F5-03 PASSO 1: the nightly job F5-10 wraps the RUNNER itself with
 * `with-keys.mjs --key-env NAME -- node scripts/live/run-live.mjs …`).
 *
 * The child keeps `DSH_E2E_REAL`, `DSH_E2E_MAX_WORKERS`, every `DSH_LIVE_*`,
 * `DSH_CHECKOUT` and `TZ` (the contract variables), gets the key mapped to
 * `DEEPSEEK_API_KEY` and discards everything else (`FOO_SECRET`, `GITHUB_TOKEN`).
 * No network, no sleep, no real key.
 */

import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'

import { KEY_TARGET, MissingKeyError, buildEnv } from '../../scripts/live/with-keys.mjs'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const WITH_KEYS = join(REPO_ROOT, 'scripts', 'live', 'with-keys.mjs')

/** Environment with the contract variables, the key aliases and two secrets. */
function contractEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    PATH: '/usr/bin',
    HOME: '/Users/tester',
    TZ: 'America/Sao_Paulo',
    DSH_E2E_REAL: '1',
    DSH_E2E_MAX_WORKERS: '2',
    DSH_LIVE_KEY_VAR: 'OPENROUTER_API_KEY',
    DSH_LIVE_MAX_USD: '0.30',
    DSH_LIVE_CHILD: 'test/live/fixtures/fake-f1-real.mjs',
    DSH_CHECKOUT: '/Volumes/Ext2TB/Projects/deepseek-harness',
    OPENROUTER_API_KEY: 'fake-openrouter-key-value',
    FOO_SECRET: 'nope',
    GITHUB_TOKEN: 'nope',
    ...extra,
  } as NodeJS.ProcessEnv
}

describe('with-keys · contrato do F5-03/F5-10', () => {
  test('mantém DSH_E2E_REAL, DSH_E2E_MAX_WORKERS, DSH_LIVE_*, DSH_CHECKOUT e TZ', () => {
    const env = buildEnv(contractEnv(), { keyEnv: 'OPENROUTER_API_KEY' })
    assert.equal(env['DSH_E2E_REAL'], '1')
    assert.equal(env['DSH_E2E_MAX_WORKERS'], '2')
    assert.equal(env['DSH_LIVE_KEY_VAR'], 'OPENROUTER_API_KEY')
    assert.equal(env['DSH_LIVE_MAX_USD'], '0.30')
    assert.equal(env['DSH_LIVE_CHILD'], 'test/live/fixtures/fake-f1-real.mjs')
    assert.equal(env['DSH_CHECKOUT'], '/Volumes/Ext2TB/Projects/deepseek-harness')
    assert.equal(env['TZ'], 'America/Sao_Paulo')
  })

  test('descarta FOO_SECRET e GITHUB_TOKEN', () => {
    const env = buildEnv(contractEnv(), { keyEnv: 'OPENROUTER_API_KEY' })
    assert.equal(env['FOO_SECRET'], undefined)
    assert.equal(env['GITHUB_TOKEN'], undefined)
  })

  test('mapeia --key-env para DEEPSEEK_API_KEY e não passa o nome de origem', () => {
    const env = buildEnv(contractEnv(), { keyEnv: 'OPENROUTER_API_KEY' })
    assert.equal(env[KEY_TARGET], 'fake-openrouter-key-value')
    assert.equal(env['OPENROUTER_API_KEY'], undefined)
  })

  test('sem a chave ⇒ MissingKeyError/exit 4 (nunca imprime o valor)', () => {
    const source = contractEnv()
    delete source['OPENROUTER_API_KEY']
    assert.throws(() => buildEnv(source, { keyEnv: 'OPENROUTER_API_KEY' }), (error: unknown) => {
      assert.ok(error instanceof MissingKeyError)
      assert.equal((error as MissingKeyError).exitCode, 4)
      return true
    })
    const base = { PATH: process.env['PATH'] ?? '/usr/bin' }
    const result = spawnSync(process.execPath, [WITH_KEYS, '--key-env', 'OPENROUTER_API_KEY', '--', process.execPath, '-e', '0'], {
      cwd: REPO_ROOT,
      env: base,
      encoding: 'utf8',
    })
    assert.equal(result.status, 4, result.stderr)
    assert.match(result.stderr, /Erro: .+ — Solução: .+/)
  })

  test('o wrapper noturno (F5-10) pode envolver o PRÓPRIO runner: DSH_LIVE_* chegam ao filho', () => {
    const env = buildEnv(contractEnv(), { keyEnv: 'OPENROUTER_API_KEY' })
    const contract = Object.keys(env).filter(name => name.startsWith('DSH_LIVE_'))
    assert.deepEqual(contract.sort(), ['DSH_LIVE_CHILD', 'DSH_LIVE_KEY_VAR', 'DSH_LIVE_MAX_USD'])
  })
})
