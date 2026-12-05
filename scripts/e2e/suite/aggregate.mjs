#!/usr/bin/env node
/**
 * scripts/e2e/suite/aggregate.mjs — agregador da suíte E2E de browser da F5-02.
 *
 * Duas operações:
 *
 *   node scripts/e2e/suite/aggregate.mjs --run <RUN>
 *     Lê `<RUN>/<grupo>/out/<fase>.report.json` (e `<fase>.crash.json`), grava
 *     `<RUN>/summary.json` no formato da F2-08 (`{ phase, ok, checks,
 *     durationMs, pageErrors, bootWarnings }`) + `group` e sai 1 se alguma fase
 *     falhou. As durações vêm de `<grupo>/out/durations.txt` (o `run-group.sh`
 *     mede cada fase).
 *
 *   node scripts/e2e/suite/aggregate.mjs --final <RUNS_ROOT>
 *     Agrega TODAS as execuções `run<N>`, grava `<RUNS_ROOT>/suite-report.json`
 *     (o contrato consumido pelo F5-RC) e imprime a tabela, a linha
 *     `SUITE_RESULT runs=<n> green=<g> phases=<p> max_run_ms=<ms>` e a linha
 *     `VERIFY pageerrors=<n> warnings=<n> r2_checks=<ok>/<total>
 *     screenshots=<n> token_leaks=<n> flaky=<n>`.
 *
 * A tela por requisito (`byRequirement`) usa `meta.covers` das fases; a MATRIZ
 * exige o MESMO conjunto `[fase, nome do check, resultado]` em todas as
 * execuções — qualquer diferença vira `flaky` e reprova. `token_leaks` varre os
 * `out/` das fases por `token=` e soma os contadores dos `*.secrets.jsonl`
 * (o log do servidor tem o token e só é CONTADO, nunca lido cru aqui).
 *
 * @module suite/aggregate
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Raiz do repo (`scripts/e2e/suite/aggregate.mjs` → quatro níveis acima do arquivo). */
const REPO_ROOT = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))))
/** Grupos da suíte (a fonte da verdade das fases/ordem). */
const GROUPS_TXT = join(REPO_ROOT, 'scripts', 'e2e', 'suite', 'groups.txt')
/** Diretório das fases. */
const PHASES_DIR = join(REPO_ROOT, 'scripts', 'e2e', 'suite', 'phases')
/** Requisitos que o aceite exige (informativo: R3/N8 entram como cobertura). */
export const REQUIRED = ['R1', 'R2', 'R4', 'R6', 'R7', 'R8', 'N5', 'N6']

/**
 * Lê `groups.txt` na ordem (sem comentários): `{ name, bootPerPhase, phases[] }`.
 * @param {string} [file] - caminho alternativo (testes).
 * @returns {{ name: string, bootPerPhase: boolean, phases: string[] }[]} os grupos.
 */
export function readGroups(file = GROUPS_TXT) {
  /** @type {{ name: string, bootPerPhase: boolean, phases: string[] }[]} */
  const groups = []
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    const line = raw.replace(/#.*$/u, '').trim()
    if (line === '') continue
    const tokens = line.split(/\s+/u)
    const name = tokens[0]
    const bootPerPhase = tokens[1] === '--boot-per-phase'
    const phases = tokens.slice(bootPerPhase ? 2 : 1)
    if (name === undefined || phases.length === 0) {
      throw new Error(`Erro: linha inválida em ${file}: ${line} — Solução: use '<grupo> [--boot-per-phase] <fase>...'`)
    }
    groups.push({ name, bootPerPhase, phases })
  }
  if (groups.length === 0) throw new Error(`Erro: nenhum grupo em ${file} — Solução: confira scripts/e2e/suite/groups.txt`)
  return groups
}

/**
 * Metadados (`meta.covers`) das fases — importa só os módulos de fase.
 * @param {string[]} phases - fases a carregar.
 * @returns {Promise<Record<string, { covers: string[], budgetMs?: number }>>} mapa fase → meta.
 */
export async function loadCovers(phases) {
  /** @type {Record<string, { covers: string[], budgetMs?: number }>} */
  const covers = {}
  for (const phase of phases) {
    try {
      const module = await import(pathToFileURL(join(PHASES_DIR, `${phase}.mjs`)).href)
      const meta = module.meta !== null && typeof module.meta === 'object' ? module.meta : {}
      covers[phase] = { covers: Array.isArray(meta.covers) ? meta.covers : [], budgetMs: meta.budgetMs }
    } catch {
      covers[phase] = { covers: [] }
    }
  }
  return covers
}

/**
 * Lê as durações de `<grupo>/out/durations.txt` (`<fase> <ms>` por linha).
 * @param {string} runDir - execução.
 * @param {string} group - nome do grupo.
 * @returns {Map<string, number>} fase → ms.
 */
function readDurations(runDir, group) {
  /** @type {Map<string, number>} */
  const durations = new Map()
  try {
    const text = readFileSync(join(runDir, group, 'out', 'durations.txt'), 'utf8')
    for (const line of text.split('\n')) {
      const [phase, ms] = line.trim().split(/\s+/u)
      const value = Number(ms)
      if (typeof phase === 'string' && phase !== '' && Number.isFinite(value)) durations.set(phase, value)
    }
  } catch {
    /* sem durações: 0 no summary */
  }
  return durations
}

/**
 * Lê o relatório de UMA fase (ausente/corrompido ⇒ `null`).
 * @param {string} dir - `<RUN>/<grupo>/out`.
 * @param {string} phase - fase.
 * @returns {{ [key: string]: unknown } | null} o relatório.
 */
function readReport(dir, phase) {
  try {
    return JSON.parse(readFileSync(join(dir, `${phase}.report.json`), 'utf8'))
  } catch {
    return null
  }
}

/**
 * Coleta as fases de UMA execução e grava `<RUN>/summary.json`.
 * @param {string} runDir - `<RUNS_ROOT>/run<N>`.
 * @param {{ name: string, phases: string[] }[]} groups - grupos da suíte.
 * @returns {Promise<{ run: string, runMs: number, entries: Record<string, any>[], ok: boolean }>} o resumo.
 */
export async function collectRun(runDir, groups) {
  let runMs = 0
  try {
    const info = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8'))
    if (typeof info.runMs === 'number' && info.runMs >= 0) runMs = info.runMs
  } catch {
    /* execução sem run.json (chamada manual): runMs 0 */
  }
  /** @type {object[]} */
  const entries = []
  for (const group of groups) {
    const outDir = join(runDir, group.name, 'out')
    const durations = readDurations(runDir, group.name)
    for (const phase of group.phases) {
      const report = readReport(outDir, phase)
      const checks = report !== null && Array.isArray(report.checks) ? report.checks : []
      const pageErrors = report !== null && Array.isArray(report.pageErrors) ? report.pageErrors : []
      const bootWarnings = report !== null && Array.isArray(report.bootWarnings) ? report.bootWarnings : []
      const crashed = existsSync(join(outDir, `${phase}.crash.json`)) || typeof report?.crashed === 'string'
      entries.push({
        phase,
        group: group.name,
        ok: report !== null && !crashed && checks.length > 0
          && checks.every((check) => check.ok === true)
          && pageErrors.length === 0 && bootWarnings.length === 0,
        checks,
        durationMs: durations.get(phase) ?? 0,
        pageErrors,
        bootWarnings,
      })
    }
  }
  const summary = { run: basename(runDir), runMs, entries }
  writeFileSync(join(runDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
  return { ...summary, ok: entries.every((entry) => entry.ok) }
}

/**
 * Lista os PNGs (> 1 KiB) sob uma raiz (recursivo).
 * @param {string} root - raiz.
 * @returns {string[]} caminhos dos screenshots.
 */
export function walkScreenshots(root) {
  /** @type {string[]} */
  const files = []
  const walk = (dir) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (!entry.name.endsWith('.png')) continue
      try {
        if (statSync(full).size > 1024) files.push(full)
      } catch {
        /* arquivo sumiu: ignora */
      }
    }
  }
  walk(root)
  return files
}

/**
 * Varre os `out/` de uma execução por `token=` e soma os `*.secrets.jsonl`.
 * @param {string} runDir - `<RUN>`.
 * @returns {{ leaks: string[], secrets: { tokenLines: number, sk: number, bearer: number, files: number } }}
 *   arquivos vazados e contadores do gate de segredos.
 */
export function scanSecrets(runDir) {
  /** @type {string[]} */
  const leaks = []
  let tokenLines = 0
  let sk = 0
  let bearer = 0
  let files = 0
  for (const entry of readdirSync(runDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const outDir = join(runDir, entry.name, 'out')
    if (!existsSync(outDir)) continue
    for (const name of readdirSync(outDir)) {
      if (name.endsWith('.png')) continue
      try {
        if (readFileSync(join(outDir, name), 'utf8').includes('token=')) leaks.push(`${entry.name}/out/${name}`)
      } catch {
        /* binário/ilegível: o `token=` textual é o alvo */
      }
    }
  }
  for (const name of readdirSync(runDir)) {
    if (!name.endsWith('.secrets.jsonl')) continue
    for (const line of readFileSync(join(runDir, name), 'utf8').split('\n')) {
      if (line.trim() === '') continue
      try {
        const counts = JSON.parse(line)
        tokenLines += Number(counts.tokenLines) || 0
        sk += Number(counts.sk) || 0
        bearer += Number(counts.bearer) || 0
        files += 1
      } catch {
        /* linha parcial: ignora */
      }
    }
  }
  return { leaks, secrets: { tokenLines, sk, bearer, files } }
}

/**
 * Agrega TODAS as execuções `run<N>` de um `RUNS_ROOT`.
 * @param {string} runsRoot - raiz do runner.
 * @param {{ groups?: { name: string, phases: string[] }[] }} [options] - injetável nos testes.
 * @returns {Promise<{ report: Record<string, any>, exitCode: number, lines: string[] }>} relatório e saída.
 */
export async function evaluateRuns(runsRoot, options = {}) {
  const groups = options.groups ?? readGroups()
  const expectedPhases = groups.flatMap((group) => group.phases)
  /** @type {string[]} */
  const runDirs = []
  for (const entry of readdirSync(runsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^run\d+$/u.test(entry.name)) continue
    runDirs.push(join(runsRoot, entry.name))
  }
  runDirs.sort()
  if (runDirs.length === 0) throw new Error(`Erro: nenhuma execução run*/ em ${runsRoot} — Solução: confira o runner`)
  const covers = await loadCovers(expectedPhases)

  /** @type {{ run: string, runMs: number, entries: object[], ok: boolean }[]} */
  const runs = []
  for (const dir of runDirs) {
    const summaryPath = join(dir, 'summary.json')
    if (existsSync(summaryPath)) {
      try {
        const parsed = JSON.parse(readFileSync(summaryPath, 'utf8'))
        const entries = Array.isArray(parsed.entries) ? parsed.entries : []
        runs.push({ run: String(parsed.run ?? basename(dir)), runMs: Number(parsed.runMs) || 0, entries, ok: entries.length > 0 && entries.every((entry) => entry.ok) })
        continue
      } catch {
        /* summary corrompido: recolhe da fonte */
      }
    }
    runs.push(await collectRun(dir, groups))
  }

  // --- matriz determinística ------------------------------------------
  /** @type {Map<string, (boolean | null)[]>} */
  const matrix = new Map()
  runs.forEach((run, runIndex) => {
    const seen = new Set()
    for (const entry of run.entries) {
      const phase = String(entry.phase)
      seen.add(phase)
      for (const check of Array.isArray(entry.checks) ? entry.checks : []) {
        const key = `${phase} :: ${String(check.name)}`
        const values = matrix.get(key) ?? new Array(runs.length).fill(null)
        values[runIndex] = check.ok === true
        matrix.set(key, values)
      }
    }
    for (const phase of expectedPhases) {
      if (!seen.has(phase)) {
        const key = `${phase} :: <fase ausente>`
        const values = matrix.get(key) ?? new Array(runs.length).fill(null)
        values[runIndex] = false
        matrix.set(key, values)
      }
    }
  })
  /** @type {string[]} */
  const flakes = []
  for (const [key, values] of matrix) {
    const first = values[0]
    const same = values.every((value) => value === first)
    if (!same) flakes.push(key)
  }

  // --- byRequirement (status da 1.ª execução; matriz já garante igualdade) ---
  /** @type {Record<string, { ok: number, total: number, phases: string[] }>} */
  const byRequirement = {}
  const firstRun = runs[0]
  for (const phase of expectedPhases) {
    const entry = firstRun.entries.find((candidate) => candidate.phase === phase)
    const phaseCovers = covers[phase]?.covers ?? []
    for (const requirement of phaseCovers) {
      const slot = byRequirement[requirement] ?? { ok: 0, total: 0, phases: [] }
      slot.total += 1
      slot.phases.push(phase)
      if (entry !== undefined && entry.ok === true) slot.ok += 1
      byRequirement[requirement] = slot
    }
  }
  for (const requirement of REQUIRED) if (byRequirement[requirement] === undefined) byRequirement[requirement] = { ok: 0, total: 0, phases: [] }

  // --- screenshots, segredos, erros -----------------------------------
  let screenshots = 0
  let pageErrors = 0
  let bootWarnings = 0
  let tokenLeaks = 0
  /** @type {Record<string, { tokenLines: number, sk: number, bearer: number, files: number }>} */
  const secretCounts = {}
  /** @type {string[]} */
  const leakFiles = []
  for (const run of runs) {
    for (const entry of run.entries) {
      pageErrors += Array.isArray(entry.pageErrors) ? entry.pageErrors.length : 0
      bootWarnings += Array.isArray(entry.bootWarnings) ? entry.bootWarnings.length : 0
    }
  }
  const runsWithDirs = runDirs.map((dir) => join(dir))
  for (const dir of runsWithDirs) {
    screenshots += walkScreenshots(dir).length
    const scanned = scanSecrets(dir)
    leakFiles.push(...scanned.leaks)
    tokenLeaks += scanned.leaks.length
    secretCounts[basename(dir)] = scanned.secrets
  }
  for (const counts of Object.values(secretCounts)) tokenLeaks += counts.tokenLines + counts.sk + counts.bearer

  // --- notas de decisão das fases -------------------------------------
  /** @type {Record<string, Record<string, string>>} */
  const notes = {}
  for (const dir of runsWithDirs) {
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      try {
        const parsed = JSON.parse(readFileSync(join(dir, entry.name, 'out', 'suite-notes.json'), 'utf8'))
        if (parsed !== null && typeof parsed === 'object') notes[entry.name] = parsed
      } catch {
        /* grupo sem notas */
      }
    }
  }

  // --- r2 checks e veredito -------------------------------------------
  let r2Total = 0
  let r2Ok = 0
  for (const run of runs) {
    for (const entry of run.entries) {
      for (const check of Array.isArray(entry.checks) ? entry.checks : []) {
        if (!String(check.name).includes('/r2')) continue
        r2Total += 1
        if (check.ok === true) r2Ok += 1
      }
    }
  }
  const maxRunMs = runs.reduce((max, run) => Math.max(max, run.runMs), 0)
  const greenRuns = runs.filter((run) => run.ok && run.entries.length === expectedPhases.length).length
  const phasesCount = Math.max(...runs.map((run) => run.entries.filter((entry) => entry.ok).length))
  const tokenLeakTotal = tokenLeaks + leakFiles.length
  const report = {
    generatedAt: new Date().toISOString(),
    runsRoot,
    runs: runs.map((run) => ({
      run: run.run,
      runMs: run.runMs,
      ok: run.ok,
      phaseCount: run.entries.length,
      checkCount: run.entries.reduce((total, entry) => total + (Array.isArray(entry.checks) ? entry.checks.length : 0), 0),
      failed: run.entries.filter((entry) => !entry.ok).map((entry) => entry.phase),
    })),
    phases: expectedPhases.map((phase) => {
      const entries = runs.map((run) => run.entries.find((entry) => entry.phase === phase))
      return {
        phase,
        group: entries[0]?.group ?? groups.find((group) => group.phases.includes(phase))?.name ?? '',
        covers: covers[phase]?.covers ?? [],
        checks: entries[0] !== undefined && Array.isArray(entries[0].checks) ? entries[0].checks.map((check) => String(check.name)) : [],
        runs: entries.map((entry) => ({
          ok: entry !== undefined && entry.ok === true,
          checks: entry !== undefined && Array.isArray(entry.checks) ? entry.checks.filter((check) => check.ok === true).length : 0,
          total: entry !== undefined && Array.isArray(entry.checks) ? entry.checks.length : 0,
          durationMs: entry !== undefined && typeof entry.durationMs === 'number' ? entry.durationMs : 0,
        })),
      }
    }),
    byRequirement,
    flakes,
    r2Checks: { ok: r2Ok, total: r2Total },
    screenshots,
    tokenLeaks: tokenLeakTotal,
    leakFiles,
    secretCounts,
    pageErrors,
    bootWarnings,
    notes,
    maxRunMs,
    greenRuns,
    phasesCount,
  }
  writeFileSync(join(runsRoot, 'suite-report.json'), `${JSON.stringify(report, null, 2)}\n`)

  // --- saída -----------------------------------------------------------
  const lines = []
  const pad = (text, width) => String(text).padEnd(width)
  lines.push('')
  lines.push(`${pad('phase', 16)}${runs.map((_, index) => pad(`run${index + 1}`, 22)).join('')}grupo`)
  for (const phase of report.phases) {
    const cells = phase.runs.map((run) => pad(run.ok ? `PASS ${run.checks}/${run.total} · ${(run.durationMs / 1000).toFixed(1)}s` : `FAIL ${run.checks}/${run.total}`, 22))
    lines.push(`${pad(phase.phase, 16)}${cells.join('')}${phase.group}`)
  }
  lines.push('')
  lines.push('requisito  ok/total  fases')
  for (const [requirement, slot] of Object.entries(byRequirement)) {
    lines.push(`${pad(requirement, 11)}${pad(`${slot.ok}/${slot.total}`, 9)}${slot.phases.join(',')}`)
  }
  lines.push('')
  lines.push(`SUITE_RESULT runs=${runs.length} green=${greenRuns} phases=${phasesCount} max_run_ms=${maxRunMs}`)
  lines.push(
    `VERIFY pageerrors=${pageErrors} warnings=${bootWarnings} r2_checks=${r2Ok}/${r2Total}`
      + ` screenshots=${screenshots} token_leaks=${tokenLeakTotal} flaky=${flakes.length}`,
  )
  const exitCode = greenRuns === runs.length && flakes.length === 0 && tokenLeakTotal === 0
    && pageErrors === 0 && bootWarnings === 0 && r2Total > 0 && r2Ok === r2Total ? 0 : 1
  return { report, exitCode, lines }
}

/**
 * Grupos efetivos de uma execução/raiz: `$RUNS_ROOT/groups.json` quando o runner
 * rodou um subconjunto (`--phases`), senão `groups.txt`. O runner sempre grava o
 * arquivo; chamadas manuais (sem ele) caem na suíte inteira.
 * @param {string} runsRoot - raiz do runner (`$RUNS_ROOT`).
 * @returns {{ name: string, bootPerPhase: boolean, phases: string[] }[]} os grupos.
 */
export function readEffectiveGroups(runsRoot) {
  try {
    const parsed = JSON.parse(readFileSync(join(runsRoot, 'groups.json'), 'utf8'))
    if (Array.isArray(parsed) && parsed.length > 0) {
      const groups = parsed
        .filter((group) => group !== null && typeof group === 'object'
          && typeof group.name === 'string' && Array.isArray(group.phases) && group.phases.length > 0)
        .map((group) => ({
          name: group.name,
          bootPerPhase: group.bootPerPhase === true,
          phases: group.phases.map((phase) => String(phase)),
        }))
      if (groups.length > 0) return groups
    }
  } catch {
    /* sem groups.json: suíte inteira */
  }
  return readGroups()
}

/**
 * Roda o CLI (`--run` ou `--final`).
 * @returns {Promise<void>} resolve com o exit code do processo.
 */
async function main() {
  const argv = process.argv.slice(2)
  const index = argv.findIndex((value) => value === '--run' || value === '--final')
  if (index < 0 || argv[index + 1] === undefined) {
    console.error('Erro: argumento ausente — Solução: aggregate.mjs --run <RUN> | --final <RUNS_ROOT>')
    process.exit(2)
  }
  const mode = argv[index]
  const target = argv[index + 1]
  if (mode === '--run') {
    const groups = readEffectiveGroups(dirname(target))
    const result = await collectRun(target, groups)
    for (const entry of result.entries) {
      const passed = entry.checks.filter((check) => check.ok === true).length
      console.log(`${entry.ok ? 'PASS' : 'FAIL'} ${entry.phase} ${passed}/${entry.checks.length} ${(entry.durationMs / 1000).toFixed(1)}s grupo=${entry.group}`)
    }
    const okCount = result.entries.filter((entry) => entry.ok).length
    const expected = groups.reduce((total, group) => total + group.phases.length, 0)
    console.log(`summary: ${okCount}/${result.entries.length} (run=${result.run})`)
    process.exit(result.ok && result.entries.length === expected ? 0 : 1)
  }
  const result = await evaluateRuns(target, { groups: readEffectiveGroups(target) })
  for (const line of result.lines) console.log(line)
  process.exit(result.exitCode)
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
