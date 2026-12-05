/**
 * Análise do spike F0-09 (PASSO 6): JSONL ⇒ tabelas Markdown + decisões.
 *
 * As decisões são APLICADAS POR REGRA NUMÉRICA (ROADMAP §F0-09 PASSO 6), nunca
 * por opinião. Limiares:
 * - ADR-04/Q5: D0 sse Δ = mediana(hit-first pass-excl) − mediana(hit-first omit)
 *   em a0 ≥ 0,05; senão D1.
 * - ADR-06: D1 sse Δ_pool (b-live+c+d+e) ≥ 0,10 e nenhum cenário com Δ < −0,05.
 * - ADR-03: confirmado sse mediana(a0) ≥ 0,80 e tools omitidas ≤ mediana(a0) − 0,30.
 * - ADR-05: `none` opt-in sse mediana(none) ≥ mediana(a0) − 0,02 e 0 tentativas
 *   de tool-call com `none`; senão abortar no 1.º tool-call-delta.
 * - maxTokens: menor degrau com 5/5 `stop`, × 1,5 arredondado a múltiplo de 256.
 * - K2' = maior múltiplo de 0,05 ≤ mediana(hit-best3 a0-omit) − 0,03, limitado a 0,90.
 * - K2_OPEN = idem sobre hit-first de (c) no enquadramento escolhido; < 0,50 ⇒ não garantido.
 * - espera de persistência = menor atraso {0, 5 s, 30 s} com mediana(hit-first) ≥ K2'.
 * - Q6: não polui sse mediana(com lateral) ≥ mediana(controlo) − 0,02.
 *
 * Uso: node spikes/cache/analyze.ts [--state DIR] [--markdown] [--json]
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { defaultStateDir } from './host.ts'

/** Estado lido do spike. */
interface State {
  records: any[]
  summary?: any
}

/** Mediana de uma lista numérica (0 itens ⇒ null). */
function median(values: readonly number[]): number | null {
  const clean = values.filter(value => typeof value === 'number' && Number.isFinite(value))
  if (clean.length === 0) return null
  const sorted = [...clean].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Média de uma lista numérica (0 itens ⇒ null). */
function average(values: readonly number[]): number | null {
  const clean = values.filter(value => typeof value === 'number' && Number.isFinite(value))
  if (clean.length === 0) return null
  return clean.reduce((total, value) => total + value, 0) / clean.length
}

/** Percentil nearest-rank. */
function percentile(values: readonly number[], p: number): number | null {
  const clean = values.filter(value => typeof value === 'number' && Number.isFinite(value))
  if (clean.length === 0) return null
  const sorted = [...clean].sort((a, b) => a - b)
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[rank]
}

/** Formata uma fração [0,1] como percentagem (ou —). */
function pct(value: number | null): string {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`
}

/** Formata um hit-rate como 4 casas (ou —). */
function num(value: number | null, digits = 4): string {
  return value === null ? '—' : value.toFixed(digits)
}

/** Arredonda para cima a múltiplo de 256 (teto de maxTokens). */
function roundUp256(value: number): number {
  return Math.ceil(value / 256) * 256
}

/** Maior múltiplo de 0,05 ≤ `value − 0,03`, limitado a 0,90. */
function k2From(hitRate: number | null): { k2: number | null; k2capped: boolean } {
  if (hitRate === null) return { k2: null, k2capped: false }
  const raw = hitRate - 0.03
  const k2 = Math.min(0.9, Math.floor(raw / 0.05 + 1e-9) * 0.05)
  return { k2: Math.max(0, Number(k2.toFixed(2))), k2capped: raw >= 0.9 }
}

/** Lê o estado. */
function readState(stateDir: string): State {
  const summaryFile = join(stateDir, 'results', 'summary.json')
  const summary = existsSync(summaryFile) ? JSON.parse(readFileSync(summaryFile, 'utf8')) : undefined
  const files = summary?.resultsFile !== undefined
    ? [summary.resultsFile]
    : ['live-deepseek-flash.jsonl', 'mock-deepseek-flash.jsonl'].map(name => join(stateDir, 'results', name))
  const byRep = new Map<string, any>()
  for (const file of files) {
    if (!existsSync(file)) continue
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (line.trim().length === 0) continue
      try {
        const record = JSON.parse(line)
        if (typeof record.repId === 'string') byRep.set(record.repId, record)
      } catch { /* ignora linha parcial */ }
    }
  }
  return { records: [...byRep.values()], summary }
}

/** Agrega um conjunto de repetições (hit-first e hit-best3; custo; ttfb). */
function aggregate(records: readonly any[]): any {
  const valid = records.filter(record => record.valid === true)
  const invalid = records.filter(record => record.valid === false)
  const first = valid.map(record => record.hitFirst).filter(isNumber)
  const best = valid.map(record => record.hitBest3 ?? record.hitFirst).filter(isNumber)
  const costs = valid.map(record => recordCost(record)).filter((value: number) => value > 0)
  const ttfbs = valid.flatMap(record => recordCalls(record).map((call: any) => call.ttfbMs)).filter((value: number) => value > 0)
  return {
    n: valid.length,
    invalid: invalid.length,
    invalidReasons: invalid.map(record => record.invalidReason ?? 'sem causa'),
    median: median(first),
    p10: percentile(first, 10),
    min: first.length === 0 ? null : Math.min(...first),
    max: first.length === 0 ? null : Math.max(...first),
    mean: average(first),
    best3: median(best),
    cost: costs.reduce((total, value) => total + value, 0),
    ttfbMedian: median(ttfbs),
    values: first,
  }
}

/** Todas as chamadas (laterais) de uma repetição. */
function recordCalls(record: any): any[] {
  const calls: any[] = []
  if (Array.isArray(record.attempts)) calls.push(...record.attempts)
  if (Array.isArray(record.calls)) calls.push(...record.calls)
  if (record.lateral !== undefined) calls.push(record.lateral)
  if (record.pair !== undefined) calls.push(record.pair.d0, record.pair.d1)
  if (Array.isArray(record.steps)) calls.push(...record.steps)
  return calls.filter(call => call !== undefined)
}

/** Custo das chamadas laterais de uma repetição. */
function recordCost(record: any): number {
  return recordCalls(record).reduce((total: number, call: any) => total + (Number(call.usd) || 0), 0)
}

/** Repetições válidas cujo `repId` começa por um prefixo. */
function reps(records: readonly any[], prefix: string): any[] {
  return records.filter(record => typeof record.repId === 'string' && record.repId.startsWith(prefix))
}

/** Calcula todas as decisões do PASSO 6. */
export function decide(records: readonly any[]): any {
  const a0Omit = aggregate(reps(records, 'f1-a0-omit-'))
  const a0Pass = aggregate(reps(records, 'f1-a0-pass-excl-'))
  const a5 = aggregate(reps(records, 'f1-a5-omit-'))
  const a30 = aggregate(reps(records, 'f1-a30-omit-'))
  const toolsOmitted = aggregate(reps(records, 'f1-tools-omitted-'))
  const a0FirstOmit = a0Omit
  const a0FirstPass = a0Pass

  // ADR-04/Q5 — Δ = mediana(hit-first pass-excl) − mediana(hit-first omit) em a0.
  const q5Delta = a0FirstPass.median === null || a0FirstOmit.median === null
    ? null
    : a0FirstPass.median - a0FirstOmit.median
  const adr04 = q5Delta === null ? 'inconclusivo' : q5Delta >= 0.05 ? 'D0 (passar sessionId + exclusão)' : 'D1 (omitir sessionId)'

  // ADR-06 — pares D0 × D1 no pool b-live+c+d+e (b-hold informativo).
  const poolScenarios = ['b-live', 'c', 'd', 'e']
  const pairStats: Record<string, any> = {}
  const poolD0: number[] = []
  const poolD1: number[] = []
  const scenarioDeltas: Record<string, number | null> = {}
  for (const scenario of [...poolScenarios, 'b-hold']) {
    const pairs = reps(records, `f2-${scenario}-`).filter(record => record.valid === true && record.pair !== undefined)
    const d0 = pairs.map(record => record.pair.d0?.hitRate).filter(isNumber)
    const d1 = pairs.map(record => record.pair.d1?.hitRate).filter(isNumber)
    const deltas = pairs
      .map(record => record.pair.d0?.hitRate !== null && record.pair.d1?.hitRate !== null
        ? record.pair.d1.hitRate - record.pair.d0.hitRate
        : null)
      .filter(isNumber)
    pairStats[scenario] = {
      n: d0.length,
      d0Median: median(d0),
      d1Median: median(d1),
      deltaMedian: median(deltas),
      scriptOk: pairs.filter(record => record.pair.scriptOk !== false).length,
      tailKinds: [...new Set(pairs.map(record => record.pair.tailKind))],
      cost: pairs.reduce((total, record) => total + recordCost(record) + (record.base?.costUsd ?? 0), 0),
      ttfbMedian: median(pairs.flatMap(record => [record.pair.d0?.ttfbMs, record.pair.d1?.ttfbMs]).filter(isNumber)),
    }
    scenarioDeltas[scenario] = scenario === 'b-hold' ? null : pairStats[scenario].deltaMedian
    if (scenario !== 'b-hold') {
      poolD0.push(...d0)
      poolD1.push(...d1)
    }
  }
  const poolDelta = poolD0.length === 0 || poolD1.length === 0
    ? null
    : (median(poolD1) ?? 0) - (median(poolD0) ?? 0)
  const anyBadScenario = poolScenarios.some(scenario => {
    const delta = scenarioDeltas[scenario]
    return delta !== null && delta < -0.05
  })
  const adr06 = poolDelta === null ? 'inconclusivo' : poolDelta >= 0.10 && !anyBadScenario
    ? 'D1 (cut-to-assistant)'
    : 'D0 (anexar/fundir)'

  // ADR-03 — mediana(a0) ≥ 0,80 e tools omitidas ≤ mediana(a0) − 0,30.
  const a0Median = a0Omit.median
  const adr03Confirmed = a0Median !== null && toolsOmitted.median !== null
    && a0Median >= 0.80 && toolsOmitted.median <= a0Median - 0.30
  const adr03 = a0Median === null || toolsOmitted.median === null ? 'inconclusivo'
    : adr03Confirmed ? '✅ confirmado' : '❌ não confirmado'
  const r3AtRisk = a0Median !== null && a0Median < 0.50

  // ADR-05/Q4 — `none` opt-in.
  const noneCalls = reps(records, 'f4-tool-choice-none-').flatMap(record => record.calls ?? [])
  const noneHits = noneCalls.map((call: any) => call.hitRate).filter(isNumber)
  const noneToolAttempts = noneCalls.filter((call: any) => call.toolCallAttempted === true).length
  const adr05 = noneCalls.length === 0 || a0Median === null
    ? 'não medido (orçamento)'
    : (median(noneHits) ?? 0) >= a0Median - 0.02 && noneToolAttempts === 0
      ? '`tool_choice: none` como opt-in'
      : 'abortar no 1.º tool-call-delta (sem `none`)'

  // F4 sem `none`: taxa de tentativa de ferramenta e tokens até ao abort.
  const temptingCalls = [
    ...reps(records, 'f4-tempting-pt-').flatMap(record => record.calls ?? []),
    ...reps(records, 'f4-tempting-en-').flatMap(record => record.calls ?? []),
  ]
  const f4 = {
    n: temptingCalls.length,
    toolAttemptRate: temptingCalls.length === 0 ? null : temptingCalls.filter((call: any) => call.toolCallAttempted === true).length / temptingCalls.length,
    medianOutputChars: median(temptingCalls.map((call: any) => call.outputChars).filter(isNumber)),
    pt: temptingCalls.length === 0 ? null : aggregateTempting(reps(records, 'f4-tempting-pt-')),
    en: temptingCalls.length === 0 ? null : aggregateTempting(reps(records, 'f4-tempting-en-')),
    noneAttempts: noneToolAttempts,
  }

  // maxTokens: menor degrau com 5/5 `stop`, × 1,5 arredondado a múltiplo de 256.
  const ladderRecords = reps(records, 'f3-ladder-').filter(record => record.valid === true && Array.isArray(record.steps))
  const ladder: any[] = []
  for (const maxTokens of [1024, 2048, 4096, 8192]) {
    const steps = ladderRecords.map(record => record.steps.find((step: any) => step.maxTokens === maxTokens)).filter(Boolean)
    const stops = steps.filter((step: any) => step.finishKind === 'stop').length
    ladder.push({
      maxTokens,
      n: steps.length,
      stops,
      stopRate: steps.length === 0 ? null : stops / steps.length,
      medianOutput: median(steps.map((step: any) => step.usage?.outputTokens).filter(isNumber)),
      medianReasoning: median(steps.map((step: any) => step.usage?.reasoningTokens).filter(isNumber)),
    })
  }
  const fiveFive = ladder.find(step => step.n >= 5 && step.stops === step.n)
  const maxTokensRecommendation = fiveFive === undefined
    ? { chosen: null, recommended: 16384, needs16384: true, ladder }
    : { chosen: fiveFive.maxTokens, recommended: roundUp256(fiveFive.maxTokens * 1.5), needs16384: false, ladder }

  // F3: Q3 (effort) e Q6 (poluição do próximo passo).
  const effortLow = aggregate(reps(records, 'f3-effort-low-'))
  const effortOff = aggregate(reps(records, 'f3-effort-off-'))
  const q6Lateral = reps(records, 'f3-q6-lateral-').filter(record => record.valid === true)
  const q6Control = reps(records, 'f3-q6-control-').filter(record => record.valid === true)
  const q6LateralHits = q6Lateral.map(record => record.nextStep?.hitRate).filter(isNumber)
  const q6ControlHits = q6Control.map(record => record.nextStep?.hitRate).filter(isNumber)
  const q6 = {
    nLateral: q6Lateral.length,
    nControl: q6Control.length,
    medianLateral: median(q6LateralHits),
    medianControl: median(q6ControlHits),
    delta: median(q6LateralHits) === null || median(q6ControlHits) === null
      ? null
      : (median(q6LateralHits) ?? 0) - (median(q6ControlHits) ?? 0),
    cacheReadLateral: median(q6Lateral.map(record => record.nextStep?.cacheReadTokens).filter(isNumber)),
    cacheReadControl: median(q6Control.map(record => record.nextStep?.cacheReadTokens).filter(isNumber)),
  }
  const q6NoPollution = q6.delta === null ? null : q6.delta >= -0.02

  // K2 realista e K2_OPEN.
  const k2Info = k2From(a0Omit.best3)
  const framing = adr06.startsWith('D1') ? 'd1' : 'd0'
  const cPairs = reps(records, 'f2-c-').filter(record => record.valid === true && record.pair !== undefined)
  const cHits = cPairs.map(record => framing === 'd1' ? record.pair.d1?.hitRate : record.pair.d0?.hitRate).filter(isNumber)
  const k2OpenInfo = k2From(median(cHits))
  const cMedian = median(cHits)
  const waitCandidates = [
    { delayMs: 0, median: a0FirstOmit.median },
    { delayMs: 5000, median: a5.median },
    { delayMs: 30_000, median: a30.median },
  ]
  const k2 = k2Info.k2
  const wait = k2 === null ? null : waitCandidates.find(candidate => candidate.median !== null && candidate.median >= k2) ?? null

  return {
    a0: { omit: a0Omit, passExcl: a0Pass, firstOmit: a0FirstOmit, firstPass: a0FirstPass },
    a5,
    a30,
    toolsOmitted,
    q5: { delta: q5Delta, decision: adr04, threshold: 0.05 },
    adr06: { decision: adr06, poolDelta, anyBadScenario, scenarios: pairStats, framing },
    adr03: { decision: adr03, confirmed: adr03Confirmed, a0Median, toolsOmittedMedian: toolsOmitted.median, r3AtRisk },
    adr05: { decision: adr05, noneCalls: noneCalls.length, noneToolAttempts, noneMedian: median(noneHits), a0Median },
    f4,
    maxTokens: maxTokensRecommendation,
    effort: { inherited: a0Omit.median, low: effortLow.median, off: effortOff.median, lowAggregate: effortLow, offAggregate: effortOff },
    q6,
    k2: {
      ...k2Info,
      basis: a0Omit.best3,
      p10: a0Omit.p10,
      waitMs: wait?.delayMs ?? null,
      waitCandidates,
    },
    k2Open: {
      ...k2OpenInfo,
      basis: cMedian,
      guaranteed: cMedian !== null && cMedian >= 0.50,
      framing,
    },
    controls: {
      c0: records.find(record => record.repId === 'controls-c0-c2-c3')?.c0,
      c1: records.find(record => record.repId === 'controls-c1')?.c1,
      c2: records.find(record => record.repId === 'controls-c0-c2-c3')?.c2,
      c3: records.find(record => record.repId === 'controls-c0-c2-c3')?.c3,
    },
    q11: records.find(record => record.repId === 'q11')?.candidates ?? [],
    invalid: records.filter(record => record.valid === false).map(record => ({ repId: record.repId, phase: record.phase, reason: record.invalidReason })),
    counts: { records: records.length, valid: records.filter(record => record.valid === true).length },
  }
}

/** Agrega as chamadas «tentadoras» de um idioma. */
function aggregateTempting(records: readonly any[]): any {
  const calls = records.flatMap(record => record.calls ?? [])
  return {
    n: calls.length,
    toolAttemptRate: calls.length === 0 ? null : calls.filter((call: any) => call.toolCallAttempted === true).length / calls.length,
    medianOutputChars: median(calls.map((call: any) => call.outputChars).filter(isNumber)),
    medianOutputTokens: median(calls.map((call: any) => call.usage?.outputTokens).filter(isNumber)),
    finishes: [...new Set(calls.map((call: any) => call.finishKind))],
  }
}

/** Type guard numérico. */
function isNumber(value: any): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Renderiza as tabelas Markdown + decisões. */
export function render(decision: any, state: State): string {
  const lines: string[] = []
  const summary = state.summary ?? {}
  const spent = summary.ledger?.spentUsd
  lines.push('# F0-09 — análise do spike de cache (gerada por `analyze.ts`)')
  lines.push('')
  lines.push(`- Rota: ${summary.route ?? 'dsh-adapter'}${summary.provider === undefined ? '' : ` · provedor pinado: \`${summary.provider}\``} · modelo: \`${summary.model ?? '?'}\` · modo: ${summary.mode ?? '?'} · prefixo alvo: ${summary.prefixTokens ?? '?'} tokens · escala: ${summary.scale ?? '?'}`)
  lines.push(`- Custo (ledger): US$ ${typeof spent === 'number' ? spent.toFixed(6) : '—'} · chamadas: ${summary.ledger?.calls ?? '—'}`)
  lines.push(`- Repetições: ${decision.counts.valid}/${decision.counts.records} válidas · inválidas: ${decision.invalid.length}`)
  lines.push('')
  lines.push('## Controlos C0–C3')
  lines.push('')
  lines.push('| Controlo | Resultado |')
  lines.push('|---|---|')
  lines.push(`| C0 (repetição idêntica ≥ 0,95) | ${decision.controls.c0?.pass === true ? '✅' : '❌'} · hit-rates ${JSON.stringify(decision.controls.c0?.hitRates ?? [])} (${decision.controls.c0?.attempts ?? 0} tentativas) |`)
  lines.push(`| C1 (1.ª requisição ≤ 256) | ${decision.controls.c1?.pass === true ? '✅' : '❌'} · cacheRead=${decision.controls.c1?.firstCacheRead ?? '—'} |`)
  lines.push(`| C2 (paridade system/tools/mensagens) | ${decision.controls.c2?.identical === true ? '✅' : '❌'} · ${(decision.controls.c2?.reasons ?? []).join('; ') || 'idêntico'} |`)
  lines.push(`| C3 (usage disjunto/crescente) | ${decision.controls.c3?.measured === true ? '✅ medido' : '❌'} · Δ=${decision.controls.c3?.delta ?? '—'} tokens; cacheRead cresce=${decision.controls.c3?.cacheReadIncreasing ?? '—'}; write=0=${decision.controls.c3?.cacheWriteZero ?? '—'} |`)
  lines.push('')
  lines.push('## Tabela por cenário')
  lines.push('')
  lines.push('| Cenário | n | hit-first mediana | p10 | mín | máx | hit-best3 mediana | custo US$ | ttfb mediano | inválidas |')
  lines.push('|---|---|---|---|---|---|---|---|---|---|')
  const tableRow = (label: string, agg: any): void => {
    lines.push(`| ${label} | ${agg.n} | ${pct(agg.median)} | ${pct(agg.p10)} | ${pct(agg.min)} | ${pct(agg.max)} | ${agg.best3 === undefined ? '—' : pct(agg.best3)} | ${Number.isFinite(agg.cost) && agg.cost > 0 ? agg.cost.toFixed(4) : '—'} | ${agg.ttfbMedian === null ? '—' : `${Math.round(agg.ttfbMedian)} ms`} | ${agg.invalid} |`)
  }
  tableRow('a0 omit', decision.a0.omit)
  tableRow('a0 pass-excl', decision.a0.passExcl)
  tableRow('a5 omit', decision.a5)
  tableRow('a30 omit', decision.a30)
  tableRow('a0 tools omitidas', decision.toolsOmitted)
  for (const [scenario, stats] of Object.entries(decision.adr06.scenarios as Record<string, any>)) {
    lines.push(`| F2 ${scenario} D0 (n=${stats.n}) | ${stats.n} | ${pct(stats.d0Median)} | — | — | — | — | ${stats.cost > 0 ? stats.cost.toFixed(4) : '—'} | ${stats.ttfbMedian === null ? '—' : `${Math.round(stats.ttfbMedian)} ms`} | — |`)
    lines.push(`| F2 ${scenario} D1 (n=${stats.n}) | ${stats.n} | ${pct(stats.d1Median)} | — | — | — | — | ${stats.cost > 0 ? stats.cost.toFixed(4) : '—'} | — | — |`)
    lines.push(`| F2 ${scenario} Δ (D1−D0) | ${stats.n} | ${pct(stats.deltaMedian)} | — | — | — | — | — | — | — |`)
  }
  lines.push(`| F3 effort low | ${decision.effort.lowAggregate.n} | ${pct(decision.effort.low)} | ${pct(decision.effort.lowAggregate.p10)} | ${pct(decision.effort.lowAggregate.min)} | ${pct(decision.effort.lowAggregate.max)} | — | ${decision.effort.lowAggregate.cost > 0 ? decision.effort.lowAggregate.cost.toFixed(4) : '—'} | ${decision.effort.lowAggregate.ttfbMedian === null ? '—' : `${Math.round(decision.effort.lowAggregate.ttfbMedian)} ms`} | ${decision.effort.lowAggregate.invalid} |`)
  lines.push(`| F3 effort off | ${decision.effort.offAggregate.n} | ${pct(decision.effort.off)} | ${pct(decision.effort.offAggregate.p10)} | ${pct(decision.effort.offAggregate.min)} | ${pct(decision.effort.offAggregate.max)} | — | ${decision.effort.offAggregate.cost > 0 ? decision.effort.offAggregate.cost.toFixed(4) : '—'} | ${decision.effort.offAggregate.ttfbMedian === null ? '—' : `${Math.round(decision.effort.offAggregate.ttfbMedian)} ms`} | ${decision.effort.offAggregate.invalid} |`)
  lines.push(`| F4 tentadora (pt/en) | ${decision.f4.n} | tentativa de ferramenta ${pct(decision.f4.toolAttemptRate)} | — | — | — | — | — | — | — |`)
  lines.push(`| F4 tool_choice none | ${decision.adr05.noneCalls} | ${pct(decision.adr05.noneMedian)} | — | — | — | — | — | — | tentativas=${decision.adr05.noneToolAttempts} |`)
  lines.push('')
  lines.push('### Escada de `maxTokens` (F3)')
  lines.push('')
  lines.push('| maxTokens | n | stop | output mediano | reasoning mediano |')
  lines.push('|---|---|---|---|---|')
  for (const step of decision.maxTokens.ladder) {
    lines.push(`| ${step.maxTokens} | ${step.n} | ${step.stops}/${step.n} | ${step.medianOutput ?? '—'} | ${step.medianReasoning ?? '—'} |`)
  }
  lines.push('')
  lines.push('## Decisões (PASSO 6)')
  lines.push('')
  lines.push(`- **ADR-04 / Q5**: Δ = ${pct(decision.q5.delta)} (limiar ≥ 0,05) ⇒ **${decision.q5.decision}**.`)
  lines.push(`- **ADR-06**: Δ_pool = ${pct(decision.adr06.poolDelta)} (limiar ≥ 0,10; cenário < −0,05: ${decision.adr06.anyBadScenario ? 'sim' : 'não'}) ⇒ **${decision.adr06.decision}**.`)
  lines.push(`- **ADR-03**: mediana(a0) = ${pct(decision.adr03.a0Median)}; tools omitidas = ${pct(decision.adr03.toolsOmittedMedian)} (regra: ≥ 0,80 e ≤ mediana(a0) − 0,30) ⇒ **${decision.adr03.decision}**.${decision.adr03.r3AtRisk ? ' **ACHADO CRÍTICO: mediana(a0) < 0,50 (R3 em risco).**' : ''}`)
  lines.push(`- **ADR-05 / Q4**: mediana(none) = ${pct(decision.adr05.noneMedian)}; tentativas de ferramenta com none = ${decision.adr05.noneToolAttempts} ⇒ **${decision.adr05.decision}**.`)
  lines.push(`- **maxTokens**: ${decision.maxTokens.needs16384 ? 'nenhum degrau ≤ 8192 com 5/5 stop ⇒ recomendar 16384' : `menor degrau 5/5 stop = ${decision.maxTokens.chosen} ⇒ recomendado ${decision.maxTokens.recommended}`}.`)
  lines.push(`- **K2'**: ${decision.k2.k2 === null ? 'inconclusivo' : decision.k2.k2.toFixed(2)} (base hit-best3 a0-omit = ${pct(decision.k2.basis)}; p10 = ${pct(decision.k2.p10)})${decision.k2.k2capped ? ' — limite 0,90 atingido: K2 permanece.' : ''}`)
  lines.push(`- **K2_OPEN**: ${decision.k2Open.k2 === null ? 'inconclusivo' : decision.k2Open.k2.toFixed(2)} (hit-first de (c) = ${pct(decision.k2Open.basis)}; < 0,50 ⇒ não garantido: ${decision.k2Open.guaranteed ? 'não' : 'sim'})`)
  lines.push(`- **Espera de persistência (--wait-ms)**: ${decision.k2.waitMs === null ? "nenhum atraso testado atinge K2'" : `${decision.k2.waitMs} ms`}.`)
  lines.push(`- **Q6**: mediana(cacheRead do próximo passo) com lateral = ${pct(decision.q6.medianLateral)} × controlo = ${pct(decision.q6.medianControl)} ⇒ ${decision.q6.delta !== null && decision.q6.delta >= -0.02 ? 'o lateral NÃO polui o próximo passo' : 'inconclusivo/polui'}.`)
  lines.push('')
  lines.push('## Q11 — ID de modelo')
  lines.push('')
  if (decision.q11.length === 0) lines.push('- não medido')
  for (const candidate of decision.q11) {
    lines.push(`- \`${candidate.model}\`: ${candidate.accepted ? '✅ aceite' : '❌ recusado'} (finish=${candidate.finishKind}${candidate.error === undefined ? '' : `, erro=${candidate.error}`})`)
  }
  lines.push('')
  lines.push('## Repetições inválidas')
  lines.push('')
  if (decision.invalid.length === 0) lines.push('- nenhuma')
  for (const invalid of decision.invalid) lines.push(`- \`${invalid.repId}\` (${invalid.phase}): ${invalid.reason}`)
  lines.push('')
  return lines.join('\n')
}

/** CLI. */
function cli(): number {
  const argv = process.argv.slice(2)
  let stateDir = defaultStateDir()
  let json = false
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--state') { stateDir = argv[index + 1]; index += 1 }
    else if (argv[index] === '--json') json = true
    else if (argv[index] === '--markdown') { /* formato por omissão */ }
    else if (argv[index] === '--help') {
      console.log('Uso: node spikes/cache/analyze.ts [--state DIR] [--json] [--markdown]')
      return 0
    } else {
      console.error(`Erro: argumento "${argv[index]}" desconhecido — Solução: use --state DIR`)
      return 2
    }
  }
  const state = readState(stateDir)
  if (state.records.length === 0) {
    console.error(`Erro: nenhum resultado em ${stateDir}/results — Solução: rode run.ts primeiro`)
    return 2
  }
  const decision = decide(state.records)
  if (json) {
    console.log(JSON.stringify({ state: { summary: state.summary }, decision }, null, 2))
  } else {
    console.log(render(decision, state))
  }
  return 0
}

const exitCode = cli()
process.exitCode = exitCode
