#!/usr/bin/env node
/**
 * scripts/e2e/summary.mjs — junta os relatórios das fases em `summary.json`.
 *
 * Usado por `scripts/e2e/run-ui-suite.sh` ao fim de uma execução:
 *
 *   node scripts/e2e/summary.mjs "$RUN" basic:41230 cancel:38770 …
 *
 * Lê `$RUN/<fase>/out/<fase>.report.json` (gravado pelo `finish()`/`crash()` do
 * `ui-e2e.mjs`), grava `$RUN/summary.json` como ARRAY com um objeto por fase —
 * `{ phase, ok, checks, durationMs, pageErrors, bootWarnings }` — e imprime a
 * tabela + a linha `summary: <ok>/<total>`. A última linha (`total: <n> s`) é do
 * runner. Exit 1 se alguma fase não estiver ok (o runner propaga).
 *
 * @module summary
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [run, ...pairs] = process.argv.slice(2)
if (run === undefined || run === '') {
  console.error('Erro: diretório da execução ausente — Solução: node scripts/e2e/summary.mjs <RUN> <fase:ms>…')
  process.exit(2)
}

/**
 * Lê o relatório de uma fase (ausente = fase não chegou a gravar).
 * @param {string} runDir - `$RUN`.
 * @param {string} phase - nome da fase.
 * @returns {{ [key: string]: unknown } | null} o relatório, ou `null`.
 */
function readReport(runDir, phase) {
  try {
    return JSON.parse(readFileSync(join(runDir, phase, 'out', `${phase}.report.json`), 'utf8'))
  } catch {
    return null
  }
}

/**
 * `true` quando o relatório de uma fase é verde (checks ok, sem pageErrors nem
 * bootWarnings e sem crash).
 * @param {{ [key: string]: unknown } | null} report - relatório.
 * @param {{ ok: boolean }[]} checks - checks lidos.
 * @param {unknown[]} pageErrors - pageErrors lidos.
 * @param {unknown[]} bootWarnings - bootWarnings lidos.
 * @returns {boolean} o veredito da fase.
 */
function phaseOk(report, checks, pageErrors, bootWarnings) {
  if (report === null) return false
  if (typeof report.crashed === 'string') return false
  if (checks.length === 0) return false
  return checks.every((check) => check.ok === true) && pageErrors.length === 0 && bootWarnings.length === 0
}

/** Duração em segundos com uma casa (ex.: `41.2`). */
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`

const entries = []
for (const pair of pairs) {
  const separator = pair.lastIndexOf(':')
  const phase = separator === -1 ? pair : pair.slice(0, separator)
  const durationMs = separator === -1 ? 0 : Number(pair.slice(separator + 1)) || 0
  const report = readReport(run, phase)
  const checks = Array.isArray(report?.checks) ? report.checks : []
  const pageErrors = Array.isArray(report?.pageErrors) ? report.pageErrors : []
  const bootWarnings = Array.isArray(report?.bootWarnings) ? report.bootWarnings : []
  entries.push({
    phase,
    ok: phaseOk(report, checks, pageErrors, bootWarnings),
    checks,
    durationMs,
    pageErrors,
    bootWarnings,
  })
}

writeFileSync(join(run, 'summary.json'), `${JSON.stringify(entries, null, 2)}\n`)

const pad = (text, width) => String(text).padEnd(width, ' ')
console.log('')
console.log(`${pad('phase', 16)}${pad('ok', 6)}${pad('checks', 10)}${pad('duration', 12)}${pad('pageErrors', 12)}bootWarnings`)
for (const entry of entries) {
  const passed = entry.checks.filter((check) => check.ok === true).length
  console.log(
    `${pad(entry.phase, 16)}${pad(entry.ok ? 'PASS' : 'FAIL', 6)}${pad(`${passed}/${entry.checks.length}`, 10)}${pad(seconds(entry.durationMs), 12)}${pad(entry.pageErrors.length, 12)}${entry.bootWarnings.length}`,
  )
}
const okCount = entries.filter((entry) => entry.ok).length
console.log(`summary: ${okCount}/${entries.length}`)
process.exit(okCount === entries.length && entries.length > 0 ? 0 : 1)
