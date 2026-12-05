/**
 * Ponto de entrada do spike F0-09 (PASSO 2/8).
 *
 *   node spikes/cache/run.ts --mock --reps 1                 # smoke offline, sem chave nem gasto
 *   node spikes/cache/run.ts --dry-run                       # custo nominal por fase (off-peak × pico)
 *   node spikes/cache/run.ts --live --confirm-spend 2.00 \
 *     --model deepseek-flash --key-env DEEPCLAUDE_API_KEY --resume
 *
 * Exit codes: 0 ok · 2 pré-condição · 5 teto de gasto · 6 controlo reprovado.
 *
 * Requisitos do modo real (G8/§6.5): `DSH_E2E_REAL=1`, chave presente no
 * ambiente (só presença; nunca o valor) e `--confirm-spend` explícito.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleepTimer } from 'node:timers/promises'

import { dshSkip } from '../zero-write/harness/dsh-loader.ts'
import { Ledger, CapExceededError, DEFAULT_CAP_USD, ensureStateDir } from './ledger.ts'
import { unitPrice } from './cost.ts'
import { defaultStateDir, hasKey } from './host.ts'
import { installObserver, observerRecords, restoreObserver } from './redact.ts'
import { PHASES, planReps } from './scenarios.ts'
import type { RunConfig } from './scenarios.ts'

const EXIT_OK = 0
const EXIT_PRECONDITION = 2
const EXIT_CAP = 5
const EXIT_CONTROL = 6

/** Argumentos suportados (PASSO 2). */
interface Args {
  mock: boolean
  dryRun: boolean
  live: boolean
  confirmSpend?: number
  model: string
  only?: string
  reps?: number
  scale: number
  prefixTokens: number
  capUsd: number
  keyEnv: string
  resume: boolean
  noSessionLog: boolean
  seed: number
  help: boolean
}

/** Parseia `--flag [valor]` (sem dependências). */
function parseArgs(argv: readonly string[]): Args {
  const args: Args = {
    mock: false,
    dryRun: false,
    live: false,
    model: 'deepseek-flash',
    scale: 1,
    prefixTokens: 50_000,
    capUsd: DEFAULT_CAP_USD,
    keyEnv: 'DEEPSEEK_API_KEY',
    resume: false,
    noSessionLog: false,
    seed: 20261204,
    help: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = (): string => {
      const value = argv[index + 1]
      if (value === undefined) throw new Error(`missing value for ${arg}`)
      index += 1
      return value
    }
    switch (arg) {
      case '--mock': args.mock = true; break
      case '--dry-run': args.dryRun = true; break
      case '--live': args.live = true; break
      case '--resume': args.resume = true; break
      case '--no-session-log': args.noSessionLog = true; break
      case '--help': case '-h': args.help = true; break
      case '--confirm-spend': args.confirmSpend = Number(next()); break
      case '--model': args.model = next(); break
      case '--only': args.only = next(); break
      case '--reps': args.reps = Number(next()); break
      case '--scale': args.scale = Number(next()); break
      case '--prefix-tokens': args.prefixTokens = Number(next()); break
      case '--cap-usd': args.capUsd = Number(next()); break
      case '--key-env': args.keyEnv = next(); break
      case '--seed': args.seed = Number(next()); break
      default: throw new Error(`unknown argument "${arg}"`)
    }
  }
  return args
}

/** Escritor JSONL com índice por `repId` (reentrante). */
class RepWriter {
  readonly file: string
  private readonly known = new Map<string, any>()

  constructor(file: string) {
    this.file = file
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    if (existsSync(file)) {
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (line.trim().length === 0) continue
        try {
          const record = JSON.parse(line)
          if (typeof record.repId === 'string') this.known.set(record.repId, record)
        } catch { /* linha parcial de execução interrompida: ignora */ }
      }
    }
  }

  has(repId: string): boolean {
    const record = this.known.get(repId)
    return record !== undefined && record.valid === true
  }

  write(record: any): void {
    this.known.set(record.repId, record)
    appendFileSync(this.file, `${JSON.stringify(record)}\n`, { mode: 0o600 })
  }

  records(): any[] {
    return [...this.known.values()]
  }

  /** Repetições ainda por executar (não invalidadas). */
  invalidCount(): number {
    return [...this.known.values()].filter(record => record.valid === false).length
  }
}

/** Imprime a ajuda. */
function usage(): void {
  console.log(`Uso: node spikes/cache/run.ts [--mock|--dry-run|--live --confirm-spend 2.00] [opções]

  --mock                 servidor llm-mock local (sem chave, sem gasto)
  --dry-run              custo nominal por fase (off-peak e pico)
  --live                 API real (exige --confirm-spend e DSH_E2E_REAL=1)
  --confirm-spend N      confirmação HITL do teto em US$ (mín. 2.00)
  --model ID             ID do modelo (default deepseek-flash; Q11 confirma)
  --key-env NOME         nome da variável da chave (default DEEPSEEK_API_KEY)
  --only FASE            CONTROLS|Q11|F1|F2|F3|F4 (repetível por vírgula)
  --reps N               força n repetições por cenário (mock: 1)
  --scale X              reduz n (mínimo 5; a0 mantém ≥10)
  --prefix-tokens N      alvo do prefixo da base (default 50000)
  --cap-usd N            teto (default 2.00; guarda aborta a 90%)
  --no-session-log       sem session-log-deepseek (Q5 fica «não medido»)
  --resume               salta repetições já válidas no JSONL
  --seed N               semente do PRNG (registada nos resultados)
  --help                 esta ajuda`)
}

/** Custo nominal da execução, por fase (pior caso, sem cache). */
function dryRun(args: Args): void {
  const cfg = fakeConfig(args)
  const plan = planReps(cfg)
  const perPhase = new Map<string, { bases: number; calls: number; inputTokens: number; outputTokens: number }>()
  const add = (phase: string, bases: number, calls: number, inputTokens: number, outputTokens: number): void => {
    const entry = perPhase.get(phase) ?? { bases: 0, calls: 0, inputTokens: 0, outputTokens: 0 }
    entry.bases += bases
    entry.calls += calls
    entry.inputTokens += inputTokens
    entry.outputTokens += outputTokens
    perPhase.set(phase, entry)
  }
  const T = 10_000
  const baseInput = 15 * T + 2 * (T * 5 + T) // 5 turnos + 2 requisições do turno de ferramenta
  const baseOutput = 6 * 300
  for (const entry of plan) {
    const label = entry.label
    if (label.startsWith('controls-')) { add('CONTROLS', 1, 3, baseInput + 3 * args.prefixTokens, baseOutput + 3 * 300); continue }
    if (label === 'q11') { add('Q11', 0, 3, 3 * 600, 3 * 64); continue }
    if (label.startsWith('f1-a0')) { add('F1', 1, 3, baseInput + 3 * args.prefixTokens, baseOutput + 3 * 1024); continue }
    if (label.startsWith('f1-a5') || label.startsWith('f1-a30') || label.startsWith('f1-tools')) {
      add('F1', 1, 1, baseInput + args.prefixTokens, baseOutput + 1024); continue
    }
    if (label.startsWith('f2-')) { add('F2', 1, 2, baseInput + 3000 + 2 * args.prefixTokens, baseOutput + 2 * 1024); continue }
    if (label.startsWith('f3-effort')) { add('F3', 1, 1, baseInput + args.prefixTokens, baseOutput + 1024); continue }
    if (label.startsWith('f3-ladder')) { add('F3', 1, 4, baseInput + 4 * args.prefixTokens, baseOutput + 4 * 8192); continue }
    if (label.startsWith('f3-q6')) { add('F3', 1, 2, baseInput + args.prefixTokens + (T * 5 + T), baseOutput + 1024 + 300); continue }
    if (label.startsWith('f4-')) { add('F4', 1, 2, baseInput + 2 * args.prefixTokens, baseOutput + 2 * 512); continue }
  }
  const model = args.model
  const offPeak = unitPrice(model, false)
  const peak = unitPrice(model, true)
  console.log(`Custo nominal do PLANO — modelo ${model}`)
  console.log('  «sem cache» = pior caso absoluto (cada pedido paga todo o prefixo a miss).')
  console.log('  «com cache» = estimativa do redator: por base só o texto novo de cada turno é miss; laterais acertam o prefixo.')
  console.log(`  ${'fase'.padEnd(10)} ${'bases'.padStart(6)} ${'chamadas'.padStart(9)} ${'entrada'.padStart(12)} ${'saída'.padStart(10)} ${'off-peak s/ cache'.padStart(17)} ${'off-peak c/ cache'.padStart(17)} ${'pico c/ cache'.padStart(15)}`)
  let totalOff = 0
  let totalPeak = 0
  let totalCachedOff = 0
  let totalCachedPeak = 0
  for (const [phase, entry] of perPhase) {
    const off = (entry.inputTokens * offPeak.miss + entry.outputTokens * offPeak.out) / 1_000_000
    const pk = (entry.inputTokens * peak.miss + entry.outputTokens * peak.out) / 1_000_000
    const missTokens = entry.bases * (5 * T + 400) + entry.calls * 300
    const hitTokens = Math.max(0, entry.inputTokens - missTokens)
    const cachedOff = (missTokens * offPeak.miss + hitTokens * offPeak.hit + entry.outputTokens * offPeak.out) / 1_000_000
    const cachedPeak = (missTokens * peak.miss + hitTokens * peak.hit + entry.outputTokens * peak.out) / 1_000_000
    totalOff += off
    totalPeak += pk
    totalCachedOff += cachedOff
    totalCachedPeak += cachedPeak
    console.log(`  ${phase.padEnd(10)} ${String(entry.bases).padStart(6)} ${String(entry.calls).padStart(9)} ${String(entry.inputTokens).padStart(12)} ${String(entry.outputTokens).padStart(10)} ${('$' + off.toFixed(3)).padStart(17)} ${('$' + cachedOff.toFixed(3)).padStart(17)} ${('$' + cachedPeak.toFixed(3)).padStart(15)}`)
  }
  console.log(`  ${'TOTAL'.padEnd(10)} ${''.padStart(6)} ${''.padStart(9)} ${''.padStart(12)} ${''.padStart(10)} ${('$' + totalOff.toFixed(3)).padStart(17)} ${('$' + totalCachedOff.toFixed(3)).padStart(17)} ${('$' + totalCachedPeak.toFixed(3)).padStart(15)}`)
  console.log(`\nTeto: US$ ${args.capUsd.toFixed(2)} (guarda aborta a US$ ${(args.capUsd * 0.9).toFixed(2)})`)
  if (totalCachedOff > args.capUsd * 0.9) {
    console.log(`AVISO: a estimativa «com cache» FORA DO PICO já passa de 90% do teto; reduza n com --scale (ex.: 0.5) ou rode fases isoladas com --only.`)
  }
  if (totalCachedPeak > args.capUsd) {
    console.log(`AVISO: no PICO a estimativa «com cache» estoura o teto — rode FORA do pico (UTC: fora de 01–04 e 06–10, seg–sex).`)
  }
}

/** Config falsa para `--dry-run`/planeamento (sem host). */
function fakeConfig(args: Args): RunConfig {
  return {
    mode: 'live',
    model: args.model,
    keyEnv: args.keyEnv,
    stateDir: defaultStateDir(),
    seed: args.seed,
    scale: args.scale,
    ...args.reps === undefined ? {} : { reps: args.reps },
    resume: args.resume,
    runTag: `${Date.now().toString(36)}-${process.pid.toString(36)}`,
    prefixTokens: args.prefixTokens,
    noSessionLog: args.noSessionLog,
    ledger: undefined,
    writer: undefined,
    log: () => {},
    sleep: async () => {},
  }
}

/** Avalia os controlos C0–C3 (exit 6 se reprovados; mock só avisa). */
function evaluateControls(records: any[], mock: boolean): { ok: boolean; failures: string[] } {
  const failures: string[] = []
  const controls = records.find(record => record.repId === 'controls-c0-c2-c3')
  const c1 = records.find(record => record.repId === 'controls-c1')
  if (controls === undefined || controls.valid !== true) failures.push('C0/C2/C3: repetição ausente ou inválida')
  else {
    if (controls.c0?.pass !== true) failures.push(`C0: máximo hit-rate das repetições ${JSON.stringify(controls.c0?.hitRates ?? [])} < 0,95`)
    if (controls.c2?.identical !== true) failures.push(`C2: paridade do fio reprovada (${(controls.c2?.reasons ?? []).join('; ')})`)
    if (controls.c3?.measured !== true) failures.push('C3: não medido')
    else {
      if (controls.c3.delta > 8) failures.push(`C3: |(input+cacheRead)| 1.º × 2.º = ${controls.c3.delta} > 8`)
      if (controls.c3.cacheReadIncreasing !== true) failures.push('C3: cacheRead do 2.º pedido não é maior')
      if (controls.c3.cacheWriteZero !== true) failures.push('C3: cacheWriteTokens != 0')
      if (controls.c3.reasoningTokensAbsent !== true) failures.push('C3: reasoningTokens presente (RC-04)')
    }
  }
  if (c1 === undefined || c1.valid !== true) failures.push('C1: repetição ausente ou inválida')
  else if (c1.c1?.pass !== true) failures.push(`C1: cacheRead da 1.ª requisição = ${c1.c1?.firstCacheRead} > 256`)
  if (mock) {
    if (failures.length > 0) console.log(`[mock] controlos não aplicáveis (${failures.join(' | ')})`)
    return { ok: true, failures }
  }
  return { ok: failures.length === 0, failures }
}

/** Escreve o resumo final da execução. */
function writeSummary(stateDir: string, payload: any): void {
  writeFileSync(join(stateDir, 'results', 'summary.json'), `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
}

/** Executa o run. */
async function main(): Promise<number> {
  let args: Args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`Erro: ${(error as Error).message} — Solução: use --help`)
    return EXIT_PRECONDITION
  }
  if (args.help) { usage(); return EXIT_OK }
  const modes = [args.mock, args.dryRun, args.live].filter(Boolean).length
  if (modes !== 1) {
    console.error('Erro: escolha exactamente um de --mock, --dry-run, --live — Solução: veja --help')
    return EXIT_PRECONDITION
  }
  if (args.dryRun) { dryRun(args); return EXIT_OK }

  const skip = dshSkip()
  if (skip !== false) {
    console.error(`Erro: checkout do DSH ausente/incompleto — Solução: ${skip}`)
    return EXIT_PRECONDITION
  }
  if (!Number.isFinite(args.scale) || args.scale <= 0) {
    console.error('Erro: --scale inválido — Solução: use um número > 0 (ex.: 0.5)')
    return EXIT_PRECONDITION
  }
  if (args.live) {
    if (process.env.DSH_E2E_REAL !== '1') {
      console.error('Erro: opt-in duplo em falta (DSH_E2E_REAL=1) — Solução: exporte DSH_E2E_REAL=1 para o teste real')
      return EXIT_PRECONDITION
    }
    if (args.confirmSpend === undefined || !Number.isFinite(args.confirmSpend)) {
      console.error('Erro: --live exige --confirm-spend 2.00 (HITL) — Solução: confirmar o teto com o titular')
      return EXIT_PRECONDITION
    }
    if (args.confirmSpend < args.capUsd) {
      console.error(`Erro: --confirm-spend ${args.confirmSpend} < teto ${args.capUsd} — Solução: confirmar o teto inteiro`)
      return EXIT_PRECONDITION
    }
    if (!hasKey(args.keyEnv)) {
      console.error(`Erro: chave ausente (${args.keyEnv} não está definida/não vazia) — Solução: exporte o NOME certo no ambiente do processo`)
      return EXIT_PRECONDITION
    }
  }

  const stateDir = defaultStateDir()
  ensureStateDir(stateDir)
  const resultsFile = join(stateDir, 'results', `${args.mock ? 'mock' : 'live'}-${args.model}.jsonl`)
  const writer = new RepWriter(resultsFile)
  const ledger = new Ledger({ dir: stateDir, capUsd: args.capUsd })
  const started = Date.now()
  const log = (message: string) => console.log(message)
  const cfg: RunConfig = {
    mode: args.mock ? 'mock' : 'live',
    model: args.model,
    keyEnv: args.keyEnv,
    stateDir,
    seed: args.seed,
    scale: args.scale,
    ...args.reps === undefined ? {} : { reps: args.reps },
    resume: args.resume,
    runTag: `${Date.now().toString(36)}-${process.pid.toString(36)}`,
    prefixTokens: args.prefixTokens,
    noSessionLog: args.noSessionLog,
    ledger,
    writer,
    log,
    sleep: async (ms: number) => { await sleepTimer(ms) },
  }
  log(`run: mode=${cfg.mode} model=${cfg.model} scale=${cfg.scale} prefix=${cfg.prefixTokens}`
    + ` state=${stateDir} results=${resultsFile}`)
  log(`ledger: cap=$${ledger.capUsd.toFixed(2)} spent=$${ledger.spentUsd.toFixed(4)} calls=${ledger.callCount}`)
  if (args.reps === undefined && cfg.mode === 'live' && !args.resume) {
    log('nota: --dry-run antes do sim; o guard do ledger aborta a 90% do teto')
  }

  installObserver()
  let exitCode = EXIT_OK
  try {
    let plan = planReps(cfg)
    if (args.only !== undefined) {
      const allowed = new Set(args.only.split(',').map(phase => phase.trim().toUpperCase()))
      for (const phase of allowed) {
        if (!PHASES.includes(phase)) {
          console.error(`Erro: fase "${phase}" desconhecida — Solução: use ${PHASES.join(', ')}`)
          return EXIT_PRECONDITION
        }
      }
      plan = plan.filter(entry => allowed.has(entry.phase))
    }
    if (cfg.mode === 'mock') {
      // Smoke offline: só o subconjunto sem ferramentas obrigatórias (PASSO 2).
      const allowed = new Set(['controls-c0-c2-c3', 'controls-c1', 'q11'])
      plan = plan.filter(entry => allowed.has(entry.label)
        || entry.label === 'f1-a0-omit-1'
        || entry.label === 'f1-a0-pass-excl-1'
        || entry.label === 'f1-tools-omitted-1'
        || entry.label === 'f2-b-live-1'
        || entry.label === 'f2-b-hold-1')
      log(`mock: ${plan.length} repetições (cenários com ferramenta: skipped (mock))`)
    }
    const controlsRequested = args.only === undefined
      || args.only.split(',').map(phase => phase.trim().toUpperCase()).includes('CONTROLS')
    const controlsPosition = plan.findIndex(entry => entry.phase === 'CONTROLS')
    for (const [index, entry] of plan.entries()) {
      await entry.run()
      if (entry.phase === 'CONTROLS' && cfg.mode === 'live' && controlsRequested) {
        const afterControls = plan[index + 1]?.phase !== 'CONTROLS'
        if (afterControls) {
          const verdict = evaluateControls(writer.records(), false)
          if (!verdict.ok) {
            console.error(`CONTROLES REPROVADOS: ${verdict.failures.join(' | ')}`)
            exitCode = EXIT_CONTROL
            break
          }
          log('controlos C0–C3: PASS')
        }
      }
      void controlsPosition
    }
    if (exitCode === EXIT_OK && cfg.mode === 'live' && controlsRequested) {
      const verdict = evaluateControls(writer.records(), false)
      if (!verdict.ok) {
        console.error(`CONTROLES REPROVADOS: ${verdict.failures.join(' | ')}`)
        exitCode = EXIT_CONTROL
      }
    }
  } catch (error) {
    if (error instanceof CapExceededError) {
      console.error(error.message)
      exitCode = EXIT_CAP
    } else {
      console.error(`Erro: ${error instanceof Error ? error.message : String(error)}`)
      exitCode = 1
    }
  } finally {
    const observedRequests = observerRecords().length
    restoreObserver()
    ledger.persist()
    const elapsedMs = Date.now() - started
    const summary = {
      mode: cfg.mode,
      model: cfg.model,
      scale: cfg.scale,
      prefixTokens: cfg.prefixTokens,
      seed: cfg.seed,
      startedAt: new Date(started).toISOString(),
      elapsedMs,
      exitCode,
      ledger: { capUsd: ledger.capUsd, spentUsd: Number(ledger.spentUsd.toFixed(8)), calls: ledger.callCount },
      records: writer.records().length,
      invalidReps: writer.records().filter(record => record.valid === false).length,
      providerRequests: observedRequests,
      resultsFile,
      dshCheckout: process.env.DSH_CHECKOUT ?? '(default)',
    }
    writeSummary(stateDir, summary)
    console.log(`\nledger final: spentUsd=${summary.ledger.spentUsd.toFixed(6)} calls=${summary.ledger.calls}`
      + ` cap=${summary.ledger.capUsd.toFixed(2)}`)
    console.log(`reps registadas=${summary.records} inválidas=${summary.invalidReps} pedidos-observados=${summary.providerRequests}`)
    console.log(`resumo: ${join(stateDir, 'results', 'summary.json')}`)
    console.log(`EXIT=${exitCode}`)
  }
  return exitCode
}

const code = await main()
process.exitCode = code
