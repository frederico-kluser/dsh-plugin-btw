/**
 * Read the machine-readable summary of a F1-10 report (F1-GATE contract,
 * ROADMAP F1-10 PASSO 2).
 *
 *   node scripts/live/summary.mjs <relatório.md> [--check] [--field k2.median]
 *
 * - no flags: prints the JSON block between the `f1-real:summary` markers;
 * - `--check`: validates the required fields/types (exit 1 when absent/invalid);
 * - `--field <path>`: prints one dot-path value (`k2.median`, `spendUsd`, …).
 *
 * Exit codes: 0 ok · 1 absent/invalid · 2 usage.
 */

import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { checkSummary, extractSummary } from './lib/report.mjs'

/**
 * Read one dot-path of an object.
 * @param {unknown} value root value.
 * @param {string} path dotted path (`k2.median`).
 * @returns {unknown} the value, or `undefined`.
 */
export function fieldOf(value, path) {
  let current = value
  for (const part of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined
    current = current[part]
  }
  return current
}

/**
 * CLI entry point (exported for the offline tests).
 * @param {readonly string[]} argv arguments after the script path.
 * @returns {{ code: number, stdout: string, stderr: string }} outcome.
 */
export function main(argv) {
  const positionals = []
  let field
  let check = false
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--check') {
      check = true
      continue
    }
    if (argument === '--field') {
      field = argv[index + 1]
      index += 1
      continue
    }
    if (argument.startsWith('--field=')) {
      field = argument.slice('--field='.length)
      continue
    }
    if (argument.startsWith('--')) continue
    positionals.push(argument)
  }
  const file = positionals[0]
  if (file === undefined) {
    return { code: 2, stdout: '', stderr: 'Erro: report file is missing — Solução: node scripts/live/summary.mjs <relatório.md> [--check] [--field k2.median]\n' }
  }
  let markdown
  try {
    markdown = readFileSync(file, 'utf8')
  } catch (error) {
    return { code: 2, stdout: '', stderr: `Erro: cannot read "${file}" (${error instanceof Error ? error.message : String(error)}) — Solução: pass the report generated with --out\n` }
  }
  const summary = extractSummary(markdown)
  if (summary === null) {
    return { code: 1, stdout: '', stderr: `Erro: no valid f1-real:summary block in "${file}" — Solução: regenerate the report with scripts/live/f1-real.mjs\n` }
  }
  if (check) {
    const result = checkSummary(summary)
    if (!result.ok) {
      return { code: 1, stdout: '', stderr: `Erro: invalid f1-real summary in "${file}": ${result.problems.join('; ')} — Solução: regenerate the report; the F1-GATE reads these fields\n` }
    }
    return { code: 0, stdout: `${JSON.stringify(summary, null, 2)}\n`, stderr: '' }
  }
  if (field !== undefined) {
    const value = fieldOf(summary, field)
    if (value === undefined) {
      return { code: 1, stdout: '', stderr: `Erro: field "${field}" is absent from the summary — Solução: read the block with no flags to see the available fields\n` }
    }
    return { code: 0, stdout: `${typeof value === 'string' ? value : JSON.stringify(value)}\n`, stderr: '' }
  }
  return { code: 0, stdout: `${JSON.stringify(summary, null, 2)}\n`, stderr: '' }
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
  const result = main(process.argv.slice(2))
  if (result.stdout.length > 0) process.stdout.write(result.stdout)
  if (result.stderr.length > 0) process.stderr.write(result.stderr)
  process.exitCode = result.code
}
