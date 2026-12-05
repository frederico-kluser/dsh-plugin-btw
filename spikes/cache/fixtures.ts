/**
 * Exporta fixtures do spike F0-09 para `test/fixtures/cache-viability/*.json`.
 *
 * Regra (PASSO 7): os fixtures só podem conter `usage`, headers permitidos,
 * hashes, contagens e tempos. Nunca prompt, texto de resposta, chave,
 * `x-api-key`, `authorization` ou o corpo do pedido. Este módulo filtra o JSONL
 * do estado e escreve um ficheiro por fase; a doc (`docs/spikes/cache-viability.md`)
 * é escrita à mão a partir de `analyze.ts`.
 *
 * Uso (no Mac, no root do repo):
 *   node spikes/cache/fixtures.ts [--state DIR] [--out DIR]
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { defaultStateDir } from './host.ts'

/** Campos permitidos por chamada lateral nos fixtures. */
function lateralFixture(call: any): any {
  if (call === undefined) return undefined
  return {
    framing: call.framing,
    maxTokens: call.maxTokens,
    omitTools: call.omitTools === true,
    effort: call.effort,
    hitRate: call.hitRate,
    ttfbMs: call.ttfbMs,
    totalMs: call.totalMs,
    finishKind: call.finishKind,
    usage: call.usage,
    usd: call.usd,
    estimatedCost: call.estimatedCost === true,
    outputChars: call.outputChars,
    toolCallAttempted: call.toolCallAttempted === true,
    wire: call.wire === undefined ? undefined : {
      requestBytes: call.wire.requestBytes,
      wireMessageCount: call.wire.wireMessageCount,
      parity: call.wire.parity === undefined ? undefined : {
        identical: call.wire.parity.identical,
        systemEqual: call.wire.parity.systemEqual,
        toolsEqual: call.wire.parity.toolsEqual,
        commonMessages: call.wire.parity.commonMessages,
        parentMessages: call.wire.parity.parentMessages,
        lateralMessages: call.wire.parity.lateralMessages,
        firstMismatch: call.wire.parity.firstMismatch,
      },
    },
  }
}

/** Campos permitidos da base (sem prompts). */
function baseFixture(base: any): any {
  if (base === undefined) return undefined
  return {
    precedingInput: base.precedingInput,
    cut: base.cut,
    messageCount: base.messageCount,
    firstCacheRead: base.firstCacheRead,
    requests: base.requests,
    turnUsages: base.turnUsages,
    parentWire: base.parentWire === undefined ? undefined : {
      systemSha: base.parentWire.systemSha,
      toolsSha: base.parentWire.toolsSha,
      toolsCount: base.parentWire.toolsCount,
      messageCount: base.parentWire.messageCount,
      messageShas: base.parentWire.messageShas,
    },
  }
}

/** Um registo exportável (sem `repId` de fora da fase e sem prompt). */
function recordFixture(record: any): any {
  const out: any = {
    repId: record.repId,
    phase: record.phase,
    valid: record.valid,
    invalidReason: record.valid === false ? 'ver docs/spikes/cache-viability.md (causa no JSONL de estado)' : undefined,
    delayMs: record.delayMs,
    base: baseFixture(record.base),
    hitFirst: record.hitFirst,
    hitBest3: record.hitBest3,
    attempts: Array.isArray(record.attempts) ? record.attempts.map(lateralFixture) : undefined,
    calls: Array.isArray(record.calls) ? record.calls.map(lateralFixture) : undefined,
    steps: Array.isArray(record.steps) ? record.steps.map((step: any) => ({
      maxTokens: step.maxTokens,
      ...lateralFixture(step) ?? {},
    })) : undefined,
    pair: record.pair === undefined ? undefined : {
      order: record.pair.order,
      tailKind: record.pair.tailKind,
      scriptOk: record.pair.scriptOk,
      delta: record.pair.delta,
      d0: lateralFixture(record.pair.d0),
      d1: lateralFixture(record.pair.d1),
    },
    scenario: record.scenario,
    language: record.language,
    effort: record.effort,
    nextStep: record.nextStep,
    c0: record.c0,
    c1: record.c1,
    c2: record.c2,
    c3: record.c3,
    candidates: record.candidates,
    durationMs: record.durationMs,
  }
  return prune(out)
}

/** Remove chaves `undefined` e qualquer chave proibida (defesa em profundidade). */
function prune(value: any): any {
  if (Array.isArray(value)) return value.map(prune)
  if (typeof value !== 'object' || value === null) return value
  const out: any = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) continue
    if (key === 'question' || key === 'outputText' || key === 'text' || key === 'error') continue
    out[key] = prune(entry)
  }
  return out
}

/** Lê todos os registos (dedupe por repId, o último vence). */
function readRecords(stateDir: string): any[] {
  const summaryFile = join(stateDir, 'results', 'summary.json')
  const summary = existsSync(summaryFile) ? JSON.parse(readFileSync(summaryFile, 'utf8')) : undefined
  const files: string[] = summary?.resultsFile !== undefined
    ? [summary.resultsFile]
    : [join(stateDir, 'results', 'live-deepseek-flash.jsonl')]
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
  return [...byRep.values()]
}

/** CLI. */
function main(): number {
  const argv = process.argv.slice(2)
  let stateDir = defaultStateDir()
  let outDir = resolve(process.cwd(), 'test', 'fixtures', 'cache-viability')
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--state') { stateDir = argv[index + 1]; index += 1 }
    else if (argv[index] === '--out') { outDir = argv[index + 1]; index += 1 }
    else if (argv[index] === '--help') {
      console.log('Uso: node spikes/cache/fixtures.ts [--state DIR] [--out DIR]')
      return 0
    } else {
      console.error(`Erro: argumento "${argv[index]}" desconhecido — Solução: use --state DIR --out DIR`)
      return 2
    }
  }
  const records = readRecords(stateDir)
  if (records.length === 0) {
    console.error(`Erro: nenhum resultado em ${stateDir}/results — Solução: rode run.ts primeiro`)
    return 2
  }
  const summaryFile = join(stateDir, 'results', 'summary.json')
  const summary = existsSync(summaryFile) ? JSON.parse(readFileSync(summaryFile, 'utf8')) : {}
  mkdirSync(outDir, { recursive: true })
  const groups: Record<string, any[]> = {
    controls: records.filter(record => record.phase === 'CONTROLS'),
    q11: records.filter(record => record.phase === 'Q11'),
    f1: records.filter(record => record.phase === 'F1'),
    f2: records.filter(record => record.phase === 'F2'),
    f3: records.filter(record => record.phase === 'F3'),
    f4: records.filter(record => record.phase === 'F4'),
  }
  const files: string[] = []
  for (const [name, group] of Object.entries(groups)) {
    if (group.length === 0) continue
    const payload = {
      generatedBy: 'spikes/cache/fixtures.ts',
      phase: name,
      model: summary.model,
      mode: summary.mode,
      route: summary.route,
      provider: summary.provider,
      prefixTokens: summary.prefixTokens,
      dshCheckout: summary.dshCheckout,
      generatedAt: new Date().toISOString(),
      records: group.map(recordFixture),
    }
    const file = join(outDir, `${name}.json`)
    writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
    files.push(`${name}.json (${group.length} reps)`)
  }
  console.log(`fixtures: ${files.join(', ')} ⇒ ${outDir}`)
  return 0
}

process.exitCode = main()
