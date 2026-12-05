#!/usr/bin/env node
/**
 * scripts/compat/k7.mjs — veredito K7 (ROADMAP §7.6) a partir dos resultados.
 *
 *   node scripts/compat/k7.mjs [--json]
 *
 * Imprime:
 *   K7: PASS — <tagA> ✔ + <tagB> ✔ (consecutivas; Host S1–S4)
 *   K7-client: alpha.3 ✔ (baseline); <tag>: Host-only (<causa>); …
 *
 * K7-Host exige um par ADJACENTE em `train` (matrix.json) com S1–S4 verdes nas
 * duas tags — S5 (cliente Web) NÃO entra no K7-Host. O exit é 0 só quando o
 * K7-Host passa E o S5 do baseline (alpha.3) está verde; 1 caso contrário.
 */
import {
  adjacentInTrain, fail, loadMatrix, readResult, tagEntry,
} from './lib.mjs'

/** Suítes do eixo Host. */
const HOST_SUITES = ['S1', 'S2', 'S3', 'S4']

/** Baseline do eixo cliente: alpha.3 (ou a 1ª tag com clientSupported:true). */
function baselineOf(matrix) {
  const alpha3 = matrix.tags.find((entry) => entry.version === '0.2.3-alpha.3')
  if (alpha3 !== undefined) return alpha3
  const withClient = matrix.tags.find((entry) => entry.clientSupported === true)
  if (withClient !== undefined) return withClient
  fail('matrix.json sem baseline de cliente (nenhuma tag clientSupported:true)', 'declare o baseline alpha.3 em matrix.json')
}

/** Uma suíte passou? */
function suitePass(result, name) {
  return result?.suites?.[name]?.status === 'pass'
}

/** Todas as suítes Host passaram na tag? */
function hostGreen(result) {
  return HOST_SUITES.every((name) => suitePass(result, name))
}

/** Estado de S5 na tag (para a linha K7-client). */
function clientState(matrix, entry) {
  const result = readResult(matrix, entry.tag)
  if (result === undefined) return { label: 'n/d', ok: false }
  const s5 = result.suites?.S5
  if (entry.clientSupported === true) {
    return s5?.status === 'pass'
      ? { label: `${entry.tag} ✔ (cliente)`, ok: true }
      : { label: `${entry.tag}: cliente ✘ (S5 ${s5?.status ?? 'n/d'})`, ok: false }
  }
  // clientSupported !== true: Host-only. A causa pode ser o próprio S5 (vermelho)
  // ou os fatos estáticos do cliente (React 18 / ui-slots sem dsh.client), que o
  // S5 estrutural não enxerga — o `clientCause` do results/<tag>.json carrega isso.
  const cause = result.clientCause ?? s5?.note ?? 'cliente incompatível'
  return { label: `${entry.tag}: Host-only (${String(cause).replace(/\s+/gu, ' ').slice(0, 160)})`, ok: false }
}

function main(argv) {
  const asJson = argv.includes('--json')
  const matrix = loadMatrix()
  const tested = matrix.tags.filter((entry) => readResult(matrix, entry.tag) !== undefined)
  const results = new Map(tested.map((entry) => [entry.tag, readResult(matrix, entry.tag)]))

  // --- K7-Host: par adjacente em `train` com S1–S4 verdes nas duas tags. ---
  const pairs = []
  for (const left of matrix.tags) {
    for (const right of matrix.tags) {
      // Par ordenado uma única vez (train[i] → train[i+1]).
      const leftIndex = matrix.train.indexOf(left.version)
      const rightIndex = matrix.train.indexOf(right.version)
      if (leftIndex === -1 || rightIndex !== leftIndex + 1) continue
      if (!adjacentInTrain(matrix, left.tag, right.tag)) continue
      const leftResult = results.get(left.tag)
      const rightResult = results.get(right.tag)
      if (leftResult === undefined || rightResult === undefined) continue
      if (leftResult.version !== left.version || rightResult.version !== right.version) continue
      if (hostGreen(leftResult) && hostGreen(rightResult)) pairs.push([left, right])
    }
  }
  const k7Host = pairs.length > 0
  const pair = pairs[0]

  const hostLine = k7Host
    ? `K7: PASS — ${pair[0].tag} ✔ + ${pair[1].tag} ✔ (consecutivas; Host S1–S4)`
    : `K7: FAIL — ${k7FailureReason(matrix, tested, results)}`

  // --- K7-client: baseline verde + estado de cada tag testada. -------------
  const baseline = baselineOf(matrix)
  const baselineResult = readResult(matrix, baseline.tag)
  const baselinePass = HOST_SUITES.every((name) => suitePass(baselineResult, name)) && suitePass(baselineResult, 'S5')
  const clientParts = [`${baseline.tag} ${suitePass(baselineResult, 'S5') ? '✔ (baseline)' : `✘ (baseline: S5 ${baselineResult?.suites?.S5?.status ?? 'n/d'})`}`]
  for (const entry of tested) {
    if (entry.tag === baseline.tag) continue
    clientParts.push(clientState(matrix, entry).label)
  }
  const clientLine = `K7-client: ${clientParts.join('; ')}`

  if (asJson) {
    process.stdout.write(`${JSON.stringify({
      k7Host,
      pair: pair === undefined ? null : [pair[0].tag, pair[1].tag],
      clientBaseline: { tag: baseline.tag, pass: suitePass(baselineResult, 'S5') },
      tags: tested.map((entry) => ({
        tag: entry.tag,
        host: hostGreen(results.get(entry.tag)),
        s5: results.get(entry.tag)?.suites?.S5?.status ?? null,
        clientSupported: entry.clientSupported,
      })),
    }, null, 2)}\n`)
  } else {
    process.stdout.write(`${hostLine}\n${clientLine}\n`)
  }

  if (k7Host && baselinePass) return 0
  if (!k7Host) process.stderr.write(`K7: par adjacente Host-verde ausente — rode as suítes das tags do par (alpha.2 + alpha.3)\n`)
  else process.stderr.write(`K7: S5 do baseline ${baseline.tag} não está verde — falha da tarefa (eixo cliente do baseline)\n`)
  return 1
}

/** Motivo legível de um K7-Host vermelho (quais tags/suítes faltam). */
function k7FailureReason(matrix, tested, results) {
  if (tested.length === 0) return 'nenhum resultado encontrado em <stateRoot>/results (rode pnpm run test:compat)'
  const parts = []
  for (const entry of matrix.tags) {
    if (entry.version === '0.2.3-alpha.1' && entry.required !== true) continue
    const result = results.get(entry.tag)
    if (result === undefined) {
      parts.push(`${entry.tag}: sem resultado`)
      continue
    }
    const failing = HOST_SUITES.filter((name) => !suitePass(result, name))
    parts.push(failing.length === 0 ? `${entry.tag}: Host ✔` : `${entry.tag}: ${failing.join('/')} ✘`)
  }
  const adjacent = []
  for (const left of matrix.tags) {
    const entry = matrix.tags.find((candidate) => matrix.train.indexOf(candidate.version) === matrix.train.indexOf(left.version) + 1)
    if (entry !== undefined) adjacent.push(`${left.tag}+${entry.tag}`)
  }
  return `${parts.join('; ')} — par(es) adjacente(s) em train: ${adjacent.join(', ')}`
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
}
