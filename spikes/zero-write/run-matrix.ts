/**
 * Executes the F0-08 zero-write matrix against the REAL Host composition and
 * writes `results/zero-write.json` plus a Markdown report to stdout.
 *
 * Run on the Mac mini (never on the Acer, G1), from the repository root:
 *
 *   DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness \
 *     node spikes/zero-write/run-matrix.ts
 *
 * Compositions (PASSO 3): C0 = persistence + SessionLog + Checkpoint;
 * C1 = persistence + Checkpoint (sem log); C2 = persistence + SessionLog
 * (sem checkpoint); C3 = nua.
 * Variants: V1 = sessionId, sem exclusão; V2 = sessionId + exclusão
 * `purpose === 'btw'`; V3 = sem sessionId; V4 = sessionId + exclusão
 * registrada, `purpose` ausente (controle negativo). V2/V4 são "n/a" em C1/C3.
 * Each measured cell runs 3 consecutive lateral calls in the same parent.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { dshSkip, loadDsh, resolveCheckout } from './harness/dsh-loader.ts'
import { composeReal, MOCK_API_KEY } from './harness/composition.ts'
import { runLoopLike, runSide } from './harness/side-call.ts'
import { snapshotWorld } from './harness/diff-session.ts'
import { wireFacts } from './harness/wire-diff.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const RESULTS_FILE = join(HERE, 'results', 'zero-write.json')
const CALLS_PER_CELL = 3
const TTFB_SAMPLES = 20

const COMPOSITIONS = {
  C0: { persistence: true, sessionLog: true, checkpoint: true },
  C1: { persistence: true, sessionLog: false, checkpoint: true },
  C2: { persistence: true, sessionLog: true, checkpoint: false },
  C3: { persistence: false, sessionLog: false, checkpoint: false },
}

const VARIANTS = {
  V1: { sessionId: 'parent', purpose: 'btw', exclusion: 'none' },
  V2: { sessionId: 'parent', purpose: 'btw', exclusion: 'btw' },
  V3: { sessionId: 'omit', purpose: 'btw', exclusion: 'none' },
  V4: { sessionId: 'parent', purpose: undefined, exclusion: 'btw' },
}

/** V2/V4 need the SessionLog plugin to exist (the exclusion is log-specific). */
function isNotApplicable(composition, variant) {
  return !COMPOSITIONS[composition].sessionLog && (variant === 'V2' || variant === 'V4')
}

/** Order-preserving median of a numeric array. */
function median(values) {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Event types added between two snapshots, as "type×N". */
function newEventTypes(before, after) {
  const added = []
  for (const [type, count] of Object.entries(after.typeCounts)) {
    const delta = count - (before.typeCounts[type] ?? 0)
    if (delta > 0) added.push(`${type}×${delta}`)
  }
  return added
}

/** Files that exist only in the after snapshot. */
function newFiles(before, after) {
  const known = new Set(before.files.map(file => file.path))
  return after.files.map(file => file.path).filter(path => !known.has(path))
}

/** One distinct file-content change (same path, different bytes). */
function changedFiles(before, after) {
  const known = new Map(before.files.map(file => [file.path, file.sha256]))
  return after.files.filter(file => known.has(file.path) && known.get(file.path) !== file.sha256).map(file => file.path)
}

/** Compact fact set of one lateral call. */
function callFacts(call, before, after, flushDelta) {
  const facts = wireFacts(call.record)
  return {
    call: call.call,
    finishKind: call.finishKind,
    ttfbMs: Number(call.ttfbMs.toFixed(3)),
    requestDelta: call.requestDelta,
    deltaSeq: after.seq - before.seq,
    newEventTypes: newEventTypes(before, after),
    eventsSha256Before: before.eventsSha256,
    eventsSha256After: after.eventsSha256,
    newFiles: newFiles(before, after),
    changedFiles: changedFiles(before, after),
    deltaFlush: flushDelta,
    dshSessionLog: {
      present: facts.hasDshSessionLog,
      events: facts.logEvents,
      hasAccepted: facts.logHasAccepted,
      afterSeq: facts.logAfterSeq,
      throughSeq: facts.logThroughSeq,
    },
    headers: facts.headers,
    bodyBytes: facts.bodyBytes,
    hasSystem: facts.hasSystem,
    toolsCount: facts.toolsCount,
    messageCount: facts.messageCount,
    behavior: facts.behavior,
  }
}

/** Summary line of a cell, used by the Markdown table. */
function summarise(calls) {
  const unique = (values) => [...new Set(values)]
  const seqs = calls.map(call => call.deltaSeq)
  const flushes = calls.map(call => call.deltaFlush)
  const log = calls.map(call => call.dshSessionLog)
  return {
    deltaSeq: unique(seqs).length === 1 ? `${seqs[0]} (3×)` : seqs.join(','),
    newEventTypes: [...new Set(calls.flatMap(call => call.newEventTypes))].join(', ') || '—',
    hashChanged: calls.some(call => call.eventsSha256Before !== call.eventsSha256After),
    deltaFlush: unique(flushes).length === 1 ? `${flushes[0]} (3×)` : flushes.join(','),
    dshSessionLog: log.every(entry => !entry.present)
      ? 'não'
      : `sim (${log.map(entry => entry.events).join(',')} eventos; accepted ${log.map(entry => entry.hasAccepted ? 'sim' : 'não').join(',')})`,
    headers: [...new Set(calls.map(call => Object.keys(call.headers).sort().join(',') || '—'))].join(' | '),
    bodyBytes: calls.map(call => call.bodyBytes).join(','),
    newFiles: [...new Set(calls.flatMap(call => call.newFiles))].join(', ') || '—',
    changedFiles: [...new Set(calls.flatMap(call => call.changedFiles))].join(', ') || '—',
  }
}

/** Measure one composition × variant cell (3 consecutive lateral calls). */
async function measureCell(dsh, compositionKey, variantKey) {
  const compositionOptions = COMPOSITIONS[compositionKey]
  const variant = VARIANTS[variantKey]
  if (isNotApplicable(compositionKey, variantKey)) {
    const composition = await composeReal(compositionOptions)
    try {
      const missing = composition.ctx.get('sessionLogDeepSeek') === undefined
      return {
        composition: compositionKey,
        variant: variantKey,
        status: missing ? 'n/a' : 'erro',
        reason: 'sem SessionLog não há exclusão/campo a medir (célula n/a)',
        serviceAbsent: missing,
        calls: [],
      }
    } finally {
      await composition.close()
    }
  }

  const composition = await composeReal({ ...compositionOptions, exclusion: variant.exclusion })
  try {
    const builder = await composition.newParent({ scenario: 'idleConversation' })
    const session = builder.session
    const calls = []
    let world = await snapshotWorld(composition, session, { flush: true })
    for (let index = 1; index <= CALLS_PER_CELL; index += 1) {
      const before = await snapshotWorld(composition, session, { flush: false })
      const flushBefore = composition.flushCount()
      const result = await runSide(dsh, composition, session, {
        sessionId: variant.sessionId,
        purpose: variant.purpose,
        question: `pergunta lateral ${index} do spike F0-08`,
      })
      const flushAfter = composition.flushCount()
      const after = await snapshotWorld(composition, session, { flush: true })
      calls.push(callFacts({ call: index, ...result }, before, after, flushAfter - flushBefore))
      world = after
    }
    return {
      composition: compositionKey,
      variant: variantKey,
      status: 'measured',
      parentSeq: world.seq,
      calls,
      summary: summarise(calls),
    }
  } finally {
    await composition.close()
  }
}

/** Why each hypothesis is expected; the observed columns decide. */
const HYPOTHESES = [
  {
    id: 'H1',
    cells: ['C0-V1'],
    statement: "V1 ⇒ +1 evento 'session-log-deepseek/delivery-accepted' e campo dsh_session_log",
    check: cell => cell.calls.every(call => call.deltaSeq === 1
      && call.newEventTypes.includes('session-log-deepseek/delivery-accepted×1')
      && call.dshSessionLog.present),
  },
  {
    id: 'H2',
    cells: ['C0-V2'],
    statement: 'V2 ⇒ 0 eventos, sem dsh_session_log, com flush (C0/C1)',
    check: cell => cell.calls.every(call => call.deltaSeq === 0 && !call.dshSessionLog.present && call.deltaFlush === 1),
  },
  {
    id: 'H3',
    cells: ['C0-V3'],
    statement: 'V3 ⇒ 0 eventos, sem dsh_session_log, sem header session-id e sem flush',
    check: cell => cell.calls.every(call => call.deltaSeq === 0
      && !call.dshSessionLog.present
      && call.headers['x-deepseek-harness-session-id'] === undefined
      && call.deltaFlush === 0),
  },
  {
    id: 'H4',
    cells: ['C0-V4'],
    statement: 'V4 ≈ V1 (exclusão só casa purpose "btw"; purpose ausente não é excluído)',
    check: cell => cell.calls.every(call => call.deltaSeq === 1 && call.dshSessionLog.present),
  },
  {
    id: 'H5',
    cells: ['C1-V1', 'C1-V3', 'C3-V1', 'C3-V3'],
    statement: 'C1/C3 sem efeito de log (sem dsh_session_log em nenhuma chamada)',
    check: cell => cell.calls.every(call => !call.dshSessionLog.present),
  },
  {
    id: 'H6',
    cells: ['C2-V1', 'C2-V2', 'C2-V3', 'C2-V4', 'C3-V1', 'C3-V3'],
    statement: 'C2/C3 sem flush (nenhum checkpoint por construção)',
    check: cell => cell.calls.every(call => call.deltaFlush === 0),
  },
  {
    id: 'H7',
    cells: ['C0-V1'],
    statement: "O accept() da chamada anterior reaparece no sufixo da seguinte (V1 C0: chamada 1 sem 'delivery-accepted', chamadas 2-3 com)",
    check: cell => cell.calls[0].dshSessionLog.hasAccepted === false
      && cell.calls[1].dshSessionLog.hasAccepted === true
      && cell.calls[2].dshSessionLog.hasAccepted === true,
  },
]

/** K1: a plain loop-shaped request keeps uploading the parent log after V2 laterals. */
async function controlK1(dsh) {
  const composition = await composeReal({ ...COMPOSITIONS.C0, exclusion: 'btw' })
  try {
    const builder = await composition.newParent({ scenario: 'idleConversation' })
    const session = builder.session
    await runSide(dsh, composition, session, { sessionId: 'parent', purpose: 'btw', question: 'lateral V2 (K1)' })
    const before = await snapshotWorld(composition, session, { flush: false })
    const loop = await runLoopLike(dsh, composition, session)
    const after = await snapshotWorld(composition, session, { flush: true })
    const facts = wireFacts(loop.record)
    return {
      statement: 'K1 — pedido "de loop" (sessionId, sem purpose) depois de laterais V2 continua enviando dsh_session_log',
      finishKind: loop.finishKind,
      requestDelta: loop.requestDelta,
      parentSendsLog: facts.hasDshSessionLog,
      parentLogEvents: facts.logEvents,
      parentHeaders: facts.headers,
      deltaSeq: after.seq - before.seq,
      newEventTypes: newEventTypes(before, after),
      confirmed: facts.hasDshSessionLog === true
        && facts.headers['x-deepseek-harness-session-id'] === String(session.id)
        && loop.finishKind === 'stop',
    }
  } finally {
    await composition.close()
  }
}

/** K2: registering the exclusion AFTER a V1 call does not undo the accepted event. */
async function controlK2(dsh) {
  const composition = await composeReal({ ...COMPOSITIONS.C0, exclusion: 'none' })
  try {
    const builder = await composition.newParent({ scenario: 'idleConversation' })
    const session = builder.session
    const order = []
    const first = await runSide(dsh, composition, session, { sessionId: 'parent', purpose: 'btw', question: 'lateral V1 (K2)' })
    const firstFacts = wireFacts(first.record)
    const afterFirst = await snapshotWorld(composition, session, { flush: true })
    order.push(`1) lateral V1 sem exclusão → seq=${afterFirst.seq}, dsh_session_log=${firstFacts.hasDshSessionLog}`)
    composition.ctx.sessionLogDeepSeek.registerExclusion(request => request.purpose === 'btw')
    order.push('2) registerExclusion(purpose === "btw") registrada depois')
    const beforeSecond = await snapshotWorld(composition, session, { flush: false })
    const second = await runSide(dsh, composition, session, { sessionId: 'parent', purpose: 'btw', question: 'lateral V2 (K2)' })
    const secondFacts = wireFacts(second.record)
    const afterSecond = await snapshotWorld(composition, session, { flush: true })
    order.push(`3) lateral V2 com exclusão → Δseq=${afterSecond.seq - beforeSecond.seq}, dsh_session_log=${secondFacts.hasDshSessionLog}`)
    return {
      statement: 'K2 — registerExclusion registrada depois da 1ª chamada V1 não desfaz o evento já escrito',
      order,
      acceptedEventsAfterFirst: afterFirst.typeCounts['session-log-deepseek/delivery-accepted'] ?? 0,
      acceptedEventsAfterSecond: afterSecond.typeCounts['session-log-deepseek/delivery-accepted'] ?? 0,
      secondCallDeltaSeq: afterSecond.seq - beforeSecond.seq,
      secondCallHasLog: secondFacts.hasDshSessionLog,
      confirmed: (afterSecond.typeCounts['session-log-deepseek/delivery-accepted'] ?? 0) === 1
        && afterSecond.seq - beforeSecond.seq === 0
        && secondFacts.hasDshSessionLog === false,
    }
  } finally {
    await composition.close()
  }
}

/** K3: a pending-tool-call parent plus the balanced cut is accepted by the real serializer. */
async function controlK3(dsh) {
  const composition = await composeReal({ ...COMPOSITIONS.C0, exclusion: 'btw' })
  try {
    const builder = await composition.newParent({ scenario: 'pendingToolCall' })
    const session = builder.session
    const result = await runSide(dsh, composition, session, { sessionId: 'parent', purpose: 'btw', question: 'lateral com tool pendente (K3)' })
    const facts = result.record === undefined ? undefined : wireFacts(result.record)
    return {
      statement: 'K3 — pai pendingToolCall + corte balanceado: o serializador real aceita (HTTP 200 do mock)',
      finishKind: result.finishKind,
      requestDelta: result.requestDelta,
      behavior: facts?.behavior,
      messageCount: facts?.messageCount,
      momToolCallsPresent: JSON.stringify(result.request.messages).includes('tool_use') === false,
      confirmed: result.finishKind === 'stop' && result.requestDelta === 1 && facts?.behavior === 'success',
    }
  } finally {
    await composition.close()
  }
}

/** Median time-to-first-chunk of N consecutive lateral calls in one parent. */
async function measureTtfb(dsh, variant) {
  const composition = await composeReal({ ...COMPOSITIONS.C0, exclusion: variant.exclusion })
  try {
    const builder = await composition.newParent({ scenario: 'idleConversation' })
    const samples = []
    const bodies = []
    for (let index = 0; index < TTFB_SAMPLES; index += 1) {
      const result = await runSide(dsh, composition, builder.session, {
        sessionId: variant.sessionId,
        purpose: variant.purpose,
        question: `amostra TTFB ${index + 1}`,
      })
      samples.push(result.ttfbMs)
      if (result.record !== undefined) bodies.push(wireFacts(result.record).bodyBytes)
    }
    return {
      samples: TTFB_SAMPLES,
      medianMs: Number(median(samples).toFixed(3)),
      minMs: Number(Math.min(...samples).toFixed(3)),
      maxMs: Number(Math.max(...samples).toFixed(3)),
      bodyBytesMedian: median(bodies),
    }
  } finally {
    await composition.close()
  }
}

/** Checkout facts recorded with the run (versions, not claims about the product). */
function environment() {
  const checkout = resolveCheckout()
  const facts = { checkout, node: process.version, platform: `${process.platform}/${process.arch}`, mockApiKey: MOCK_API_KEY }
  if (checkout === undefined) return facts
  try {
    facts.dshVersion = JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8')).version
  } catch { facts.dshVersion = undefined }
  try {
    facts.dshCommit = execFileSync('git', ['-C', checkout, 'rev-parse', '--short=10', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch { facts.dshCommit = undefined }
  return facts
}

/** Markdown table of the matrix. */
function renderMarkdown(report) {
  const lines = []
  lines.push('# Matriz zero-write (F0-08) — gerada por `spikes/zero-write/run-matrix.ts`')
  lines.push('')
  lines.push(`Gerada em ${report.generatedAt} · DSH \`${report.environment.dshVersion ?? '?'}\` (\`${report.environment.dshCommit ?? '?'}\`) · node ${report.environment.node}`)
  lines.push('')
  lines.push('Cada célula medida executa 3 chamadas laterais consecutivas no mesmo pai; `Δ` compara snapshots do mundo (eventos + arquivos) antes/depois de CADA chamada.')
  lines.push('')
  lines.push('| Célula | Δ seq | Eventos novos | Hash dos eventos muda? | Arquivos novos | Arquivos alterados | Δ flush | `dsh_session_log` | Headers `x-deepseek-harness-*` | bodyBytes (3 chamadas) |')
  lines.push('|---|---|---|---|---|---|---|---|---|---|')
  for (const cell of report.matrix) {
    if (cell.status !== 'measured') {
      lines.push(`| ${cell.composition}-${cell.variant} | n/a | — | — | — | — | — | n/a | — | — |`)
      continue
    }
    const summary = cell.summary
    lines.push(`| ${cell.composition}-${cell.variant} | ${summary.deltaSeq} | ${summary.newEventTypes} | ${summary.hashChanged ? 'sim' : 'não'} | ${summary.newFiles} | ${summary.changedFiles} | ${summary.deltaFlush} | ${summary.dshSessionLog} | ${summary.headers} | ${summary.bodyBytes} |`)
  }
  lines.push('')
  lines.push('## TTFB (informativo, 20 chamadas consecutivas na mesma composição)')
  lines.push('')
  const { V2, V3 } = report.ttfb
  lines.push(`- C0-V2: mediana **${V2.medianMs} ms** (min ${V2.minMs}, max ${V2.maxMs}); bodyBytes mediano ${V2.bodyBytesMedian}`)
  lines.push(`- C0-V3: mediana **${V3.medianMs} ms** (min ${V3.minMs}, max ${V3.maxMs}); bodyBytes mediano ${V3.bodyBytesMedian}`)
  lines.push(`- custo medido do flush (mediana C0-V2 − C0-V3): **${report.ttfb.flushCostMs} ms** (não conclusivo abaixo de 5 ms; latência real fica para F0-09/F1-10)`)
  lines.push('')
  lines.push('## Controles')
  lines.push('')
  for (const control of report.controls) {
    lines.push(`- **${control.confirmed ? 'CONFIRMADO' : 'REFUTADO'}** — ${control.statement}`)
    if (control.id === 'K1') lines.push(`  - pedido de loop: finish=${control.finishKind}, Δrequests=${control.requestDelta}, dsh_session_log=${control.parentSendsLog} (${control.parentLogEvents} eventos), headers=${JSON.stringify(control.parentHeaders)}, Δseq=${control.deltaSeq}, novos=${JSON.stringify(control.newEventTypes)}`)
    if (control.id === 'K2') {
      for (const step of control.order) lines.push(`  - ${step}`)
      lines.push(`  - delivery-accepted depois da 2ª chamada: ${control.acceptedEventsAfterSecond}; 2ª chamada Δseq=${control.secondCallDeltaSeq}, dsh_session_log=${control.secondCallHasLog}`)
    }
    if (control.id === 'K3') lines.push(`  - finish=${control.finishKind}, Δrequests=${control.requestDelta}, behavior=${control.behavior}, wire messages=${control.messageCount}`)
  }
  lines.push('')
  lines.push('## Hipóteses (PASSO 3) × observado')
  lines.push('')
  lines.push('| ID | Hipótese | Resultado |')
  lines.push('|---|---|---|')
  for (const hypothesis of report.hypotheses) {
    lines.push(`| ${hypothesis.id} | ${hypothesis.statement} | ${hypothesis.confirmed ? 'CONFIRMADA' : 'REFUTADA'} |`)
  }
  lines.push('')
  lines.push(`Divergências das hipóteses: ${report.divergences.length === 0 ? 'nenhuma' : report.divergences.join('; ')}`)
  return lines.join('\n')
}

/** Run the whole matrix and write the JSON/Markdown report. */
async function main() {
  const skip = dshSkip()
  if (skip !== false) {
    console.error(`Erro: ${skip} — Solução: exporte DSH_CHECKOUT para um checkout buildado do DSH`)
    process.exitCode = 1
    return
  }
  const dsh = await loadDsh()
  const report = {
    spike: 'F0-08 — zero-write (PASSO 3)',
    generatedAt: new Date().toISOString(),
    environment: environment(),
    compositions: COMPOSITIONS,
    variants: VARIANTS,
    matrix: [],
    ttfb: {},
    controls: [],
    hypotheses: [],
    divergences: [],
  }

  for (const composition of Object.keys(COMPOSITIONS)) {
    for (const variant of Object.keys(VARIANTS)) {
      report.matrix.push(await measureCell(dsh, composition, variant))
    }
  }

  report.ttfb = {
    composition: 'C0',
    samplesPerVariant: TTFB_SAMPLES,
    V2: await measureTtfb(dsh, VARIANTS.V2),
    V3: await measureTtfb(dsh, VARIANTS.V3),
  }
  report.ttfb.flushCostMs = Number((report.ttfb.V2.medianMs - report.ttfb.V3.medianMs).toFixed(3))

  report.controls = [
    { id: 'K1', ...await controlK1(dsh) },
    { id: 'K2', ...await controlK2(dsh) },
    { id: 'K3', ...await controlK3(dsh) },
  ]

  report.hypotheses = HYPOTHESES.map((hypothesis) => {
    const cells = hypothesis.cells.map((ids) => {
      const [composition, variant] = ids.split('-')
      return report.matrix.find(cell => cell.composition === composition && cell.variant === variant)
    })
    const confirmed = cells.length > 0 && cells.every(cell => cell?.status === 'measured' && hypothesis.check(cell))
    return { id: hypothesis.id, statement: hypothesis.statement, cells: hypothesis.cells, confirmed }
  })
  for (const hypothesis of report.hypotheses) {
    if (!hypothesis.confirmed) report.divergences.push(`${hypothesis.id} refutada — ver células correspondentes na tabela`)
  }

  mkdirSync(dirname(RESULTS_FILE), { recursive: true })
  writeFileSync(RESULTS_FILE, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  const markdown = renderMarkdown(report)
  writeFileSync(join(HERE, 'results', 'zero-write.md'), `${markdown}\n`, 'utf8')
  console.log(markdown)
}

await main()
