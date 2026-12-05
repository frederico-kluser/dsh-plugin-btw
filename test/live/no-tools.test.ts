/**
 * F5-03 — the `no-tools` scenario of the real validation (R4 live; ROADMAP
 * F5-03 PASSO 2/4).
 *
 * Exercises the additive `--n-notools`/`--scenarios no-tools` surface of
 * `scripts/live/f1-real.mjs` in `--dry-run` (mock from the checkout, no network,
 * no key): the side question ASKS for the `lookup` tool, the mock emits a
 * `tool-call`, the production service degrades with `tool-call-attempt` and the
 * tool must never execute. Also pins the F1-10 compatibility default
 * (`--n-notools 0`).
 *
 * Requires `DSH_CHECKOUT`; skips with a named reason when the built checkout is
 * absent (the F1-10 helper suite stays green either way).
 */

import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'

import { dshSkip } from '../helpers/dsh-loader.ts'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const F1_REAL = join(REPO_ROOT, 'scripts', 'live', 'f1-real.mjs')
const skip = dshSkip()

/** Raw `--json` results of one dry run. */
interface RawResults {
  readonly noTools?: {
    readonly attempts: readonly unknown[]
    readonly lookupExecutions: number
    readonly lookupExecutionsBefore: number
    readonly lookupExecutionsAfter: number
    readonly zeroWrite: boolean
    readonly degraded: readonly (string | null)[]
    readonly pass: boolean | null
  }
}

describe('f1-real · cenário no-tools (R4 ao vivo)', () => {
  test('o mock lateral emite tool-call; 0 execuções de lookup e degradação válida', { skip }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'btw-no-tools-'))
    try {
      const out = join(dir, 'live.md')
      const json = join(dir, 'live.json')
      const run = spawnSync(process.execPath, [
        F1_REAL, '--dry-run', '--scenarios', 'no-tools', '--n-notools', '2',
        '--prefix-tokens', '2000', '--gap-ms', '0', '--wait-ms', '0',
        '--out', out, '--json', json,
      ], {
        cwd: REPO_ROOT,
        env: { ...process.env, DSH_CHECKOUT: process.env['DSH_CHECKOUT'] ?? '' },
        encoding: 'utf8',
        timeout: 180_000,
      })
      assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`)
      const raw = JSON.parse(readFileSync(json, 'utf8')) as RawResults
      assert.ok(raw.noTools !== undefined, 'o cenário no-tools deveria estar no JSON bruto')
      const noTools = raw.noTools!
      assert.equal(noTools.attempts.length, 2)
      assert.equal(noTools.lookupExecutions, 0, 'a ferramenta NUNCA pode executar (R4)')
      assert.equal(noTools.lookupExecutionsAfter, noTools.lookupExecutionsBefore)
      assert.equal(noTools.zeroWrite, true, 'zero-write na sessão-pai (R2)')
      for (const value of noTools.degraded) {
        assert.ok(value === null || value === 'tool-call-attempt', `degraded inesperado: ${String(value)}`)
      }
      assert.ok(noTools.degraded.includes('tool-call-attempt'), 'o dry-run deve exercitar a degradação')
      const markdown = readFileSync(out, 'utf8')
      assert.ok(markdown.includes('## Cenário no-tools (R4 ao vivo)'), 'seção no-tools no relatório')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('--n-notools tem padrão 0 (o CLI da F1-10 se comporta como antes)', async () => {
    const { parseArgs } = await import('../../scripts/live/f1-real.mjs')
    const options = parseArgs([]) as { nNotools: number; scenarios: string[] }
    assert.equal(options.nNotools, 0)
    assert.deepEqual(options.scenarios, ['idle', 'open-turn', 'follow-up'])
    assert.throws(() => parseArgs(['--n-notools', '-1']), /--n-notools must be a non-negative integer/)
    assert.throws(() => parseArgs(['--scenarios', 'bogus']), /unknown scenario/)
    const scaled = parseArgs(['--scale', '2', '--n-notools', '1']) as { nNotools: number }
    assert.equal(scaled.nNotools, 2)
  })
})
