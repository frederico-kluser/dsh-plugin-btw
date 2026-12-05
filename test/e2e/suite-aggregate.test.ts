/**
 * test/e2e/suite-aggregate.test.ts — testes OFFLINE do agregador da suíte (F5-02).
 *
 * Monta `RUNS_ROOT` sintéticos em `os.tmpdir()` (nenhum browser, nenhum servidor)
 * e prova o contrato do `scripts/e2e/suite/aggregate.mjs`:
 *
 * - matriz fase × check × resultado IDÊNTICA entre execuções ⇒ exit 0 e
 *   `SUITE_RESULT runs=<n> green=<n> phases=<n>`;
 * - um check invertido entre execuções ⇒ `flaky` listado e exit 1;
 * - `token=` num arquivo de `out/` ⇒ `token_leaks` > 0 e exit 1;
 * - `byRequirement` agrega por `meta.covers` das fases;
 * - `screenshots` conta PNGs > 1 KiB; `readEffectiveGroups` prefere `groups.json`
 *   (o runner grava o subconjunto de `--phases`) e cai em `groups.txt` sem ele.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  collectRun,
  evaluateRuns,
  readEffectiveGroups,
  readGroups,
} from '../../scripts/e2e/suite/aggregate.mjs'

/** Grupos sintéticos (subconjunto da suíte real; evita browser). */
const GROUPS = [
  { name: 'g1', bootPerPhase: false, phases: ['followup', 'keys'] },
  { name: 'g2', bootPerPhase: false, phases: ['xss-corpus'] },
]

/**
 * Cria uma raiz de execuções sintética.
 * @param {string} prefix - prefixo do diretório temporário.
 * @returns {string} o `RUNS_ROOT`.
 */
function makeRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `btw-suite-${prefix}-`))
}

/**
 * Grava o relatório de UMA fase no lugar que o agregador lê.
 * @param {string} runDir - `<RUNS_ROOT>/run<N>`.
 * @param {string} group - grupo.
 * @param {string} phase - fase.
 * @param {{ name: string, ok: boolean }[]} checks - checks do relatório.
 * @param {{ durationMs?: number, pageErrors?: string[], bootWarnings?: string[] }} [extra] - extras.
 * @returns {void}
 */
function writeReport(
  runDir: string,
  group: string,
  phase: string,
  checks: { name: string, ok: boolean }[],
  extra: { durationMs?: number, pageErrors?: string[], bootWarnings?: string[] } = {},
): void {
  const outDir = join(runDir, group, 'out')
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, `${phase}.report.json`), JSON.stringify({
    phase,
    checks,
    pageErrors: extra.pageErrors ?? [],
    bootWarnings: extra.bootWarnings ?? [],
  }))
  writeFileSync(join(outDir, 'durations.txt'), '', { flag: 'a' })
  const durationLine = `${phase} ${extra.durationMs ?? 1000}\n`
  writeFileSync(join(outDir, 'durations.txt'), durationLine, { flag: 'a' })
}

/**
 * Cria uma execução completa (`run.json` + os três relatórios do contrato).
 * @param {string} runsRoot - raiz.
 * @param {number} index - número da execução.
 * @param {{ flip?: string, runMs?: number }} [options] - inverte um check (`flip`).
 * @returns {string} o diretório da execução.
 */
function makeRun(runsRoot: string, index: number, options: { flip?: string, runMs?: number } = {}): string {
  const runDir = join(runsRoot, `run${index}`)
  mkdirSync(runDir, { recursive: true })
  writeFileSync(join(runDir, 'run.json'), JSON.stringify({ run: `run${index}`, runMs: options.runMs ?? 1000 }))
  const ok = (name: string) => !(options.flip !== undefined && name === options.flip)
  writeReport(runDir, 'g1', 'followup', [
    { name: 'followup/fu1: pai ok', ok: true },
    { name: 'followup/r2: sessão intacta', ok: ok('followup/r2: sessão intacta') },
  ])
  writeReport(runDir, 'g1', 'keys', [
    { name: 'keys/ky1: copia', ok: true },
    { name: 'keys/r2: sessão intacta', ok: true },
  ])
  writeReport(runDir, 'g2', 'xss-corpus', [
    { name: 'xss-corpus/dom: neutralizado', ok: true },
    { name: 'xss-corpus/r2: sessão intacta', ok: true },
  ])
  return runDir
}

test('matriz idêntica em 2 execuções ⇒ exit 0, SUITE_RESULT e byRequirement', async () => {
  const runsRoot = makeRoot('green')
  makeRun(runsRoot, 1, { runMs: 1234 })
  makeRun(runsRoot, 2, { runMs: 1300 })
  const result = await evaluateRuns(runsRoot, { groups: GROUPS })
  assert.equal(result.exitCode, 0, result.lines.join('\n'))
  const suite = result.lines.find((line) => line.startsWith('SUITE_RESULT '))
  assert.match(suite as string, /^SUITE_RESULT runs=2 green=2 phases=3 max_run_ms=1300$/u)
  const verify = result.lines.find((line) => line.startsWith('VERIFY '))
  assert.match(verify as string, /r2_checks=6\/6/u)
  assert.equal(result.report.flakes.length, 0)
  assert.equal(result.report.byRequirement.R7.ok, 2)
  assert.equal(result.report.byRequirement.R7.total, 2)
  assert.equal(result.report.byRequirement.N5.total, 1)
  assert.deepEqual(result.report.byRequirement.R7.phases, ['followup', 'keys'])
})

test('check invertido entre execuções ⇒ flaky listado e exit 1', async () => {
  const runsRoot = makeRoot('flaky')
  makeRun(runsRoot, 1)
  makeRun(runsRoot, 2, { flip: 'followup/r2: sessão intacta' })
  const result = await evaluateRuns(runsRoot, { groups: GROUPS })
  assert.equal(result.exitCode, 1)
  assert.deepEqual(result.report.flakes, ['followup :: followup/r2: sessão intacta'])
  assert.match(result.lines.join('\n'), /flaky=1/u)
})

test('token= num arquivo de out/ ⇒ token_leaks > 0 e exit 1', async () => {
  const runsRoot = makeRoot('leak')
  const runDir = makeRun(runsRoot, 1)
  writeFileSync(join(runDir, 'g1', 'out', 'leak.txt'), 'url=http://127.0.0.1:1/?token=abc123\n')
  const result = await evaluateRuns(runsRoot, { groups: GROUPS })
  assert.equal(result.exitCode, 1)
  assert.ok(result.report.tokenLeaks >= 1, `tokenLeaks=${result.report.tokenLeaks}`)
  assert.deepEqual(result.report.leakFiles, ['g1/out/leak.txt'])
  assert.match(result.lines.join('\n'), /token_leaks=\d+/u)
})

test('screenshots conta PNG > 1 KiB e não conta PNG pequeno', async () => {
  const runsRoot = makeRoot('shots')
  const runDir = makeRun(runsRoot, 1)
  const outDir = join(runDir, 'g1', 'out')
  writeFileSync(join(outDir, 'big.png'), Buffer.alloc(2048, 1))
  writeFileSync(join(outDir, 'tiny.png'), Buffer.alloc(10, 1))
  const result = await evaluateRuns(runsRoot, { groups: GROUPS })
  assert.equal(result.report.screenshots, 1)
})

test('fase sem relatório ⇒ entrada falsa e run não verde', async () => {
  const runsRoot = makeRoot('missing')
  const runDir = makeRun(runsRoot, 1)
  const emptyRun = join(runsRoot, 'run2')
  mkdirSync(emptyRun, { recursive: true })
  writeFileSync(join(emptyRun, 'run.json'), JSON.stringify({ run: 'run2', runMs: 500 }))
  const summary = await collectRun(runDir, GROUPS)
  assert.equal(summary.ok, true)
  const result = await evaluateRuns(runsRoot, { groups: GROUPS })
  assert.equal(result.exitCode, 1)
  assert.equal(result.report.runs[1]?.ok, false)
})

test('readEffectiveGroups prefere groups.json (subconjunto) e cai em groups.txt', () => {
  const runsRoot = makeRoot('groups')
  writeFileSync(join(runsRoot, 'groups.json'), JSON.stringify([{ name: 'g1', bootPerPhase: false, phases: ['followup'] }]))
  assert.deepEqual(readEffectiveGroups(runsRoot), [{ name: 'g1', bootPerPhase: false, phases: ['followup'] }])
  const full = readGroups()
  assert.equal(full.reduce((total, group) => total + group.phases.length, 0), 12, 'groups.txt com as 12 fases')
  assert.deepEqual(readEffectiveGroups(makeRoot('nogroups')), full, 'sem groups.json ⇒ suíte inteira')
})

test('--run (collectRun) grava summary.json com as durações do run-group.sh', async () => {
  const runsRoot = makeRoot('collect')
  const runDir = makeRun(runsRoot, 1, { runMs: 4321 })
  const summary = await collectRun(runDir, GROUPS)
  assert.equal(summary.runMs, 4321)
  assert.equal(summary.entries.length, 3)
  assert.equal(summary.entries[0]?.durationMs, 1000)
  assert.equal(summary.ok, true)
})
