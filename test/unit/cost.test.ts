import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  PRICE_SOURCE,
  PRICE_TABLE,
  estimateCost,
  formatHitPercent,
  formatUsd,
  hitRatio,
  isPeak,
  normalizePriceOverride,
  priceFor,
  scenarioUsage,
  type CostOptions,
  type ModelPrice,
  type PriceEntry,
  type PriceTable,
  type RouteLike,
  type UsageLike,
} from '../../src/host/cost.ts'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** Instante fixo off-peak: sábado 2026-12-05 12:00 UTC (fim de semana inteiro é off-peak). */
const OFF_DATE = new Date('2026-12-05T12:00:00Z')

/** Instante fixo de pico: segunda 2026-12-07 02:00 UTC (janela [01:00, 04:00)). */
const PEAK_DATE = new Date('2026-12-07T02:00:00Z')

const FLASH_ROUTE: RouteLike = { model: 'deepseek-flash' }
const PRO_ROUTE: RouteLike = { model: 'deepseek-v4-pro' }

function closeTo(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) <= 1e-9, `${label}: ${actual} != ${expected} (tolerância 1e-9)`)
}

/** Custo que precisa existir: falha com a célula no texto se a rota não tiver preço. */
function costOf(usage: UsageLike, route: RouteLike, now: Date | number, options?: CostOptions): number {
  const value = estimateCost(usage, route, now, options)
  if (value === null) assert.fail(`rota ${route.provider ?? '∅'}/${route.model} deveria ter preço`)
  return value
}

type ModeId = 'flash-off' | 'flash-peak' | 'pro-off' | 'pro-peak'

interface Mode {
  readonly id: ModeId
  readonly model: 'deepseek-flash' | 'deepseek-v4-pro'
  readonly now: Date
  /** Nome da linha no script do §7.9. */
  readonly scriptName: string
}

const MODES: readonly Mode[] = [
  { id: 'flash-off', model: 'deepseek-flash', now: OFF_DATE, scriptName: 'deepseek-flash / off-peak' },
  { id: 'flash-peak', model: 'deepseek-flash', now: PEAK_DATE, scriptName: 'deepseek-flash / peak' },
  { id: 'pro-off', model: 'deepseek-v4-pro', now: OFF_DATE, scriptName: 'deepseek-v4-pro / off-peak' },
  { id: 'pro-peak', model: 'deepseek-v4-pro', now: PEAK_DATE, scriptName: 'deepseek-v4-pro / peak' },
]

function modeOf(id: ModeId): Mode {
  const mode = MODES.find(candidate => candidate.id === id)
  if (mode === undefined) assert.fail(`modo desconhecido: ${id}`)
  return mode
}

function routeOf(mode: Mode): RouteLike {
  return { model: mode.model }
}

/** Uma chamada única do §3.6: prefixo lido do cache (preservado) ou re-pago inteiro (quebrado). */
function singleCost(mode: Mode, prefix: number, kind: 'preserved' | 'broken'): number {
  return costOf(scenarioUsage(prefix, kind), routeOf(mode), mode.now)
}

/** Cenário "5 perguntas @120K" do §3.6: /btw preservado/quebrado × fio principal com/sem compactação. */
function fiveCosts(mode: Mode): { preserved: number; main: number; compact: number; broken: number } {
  const preserved = 5 * singleCost(mode, 120_000, 'preserved')
  const broken = 5 * singleCost(mode, 120_000, 'broken')
  const main = costOf({ cacheReadTokens: 72_000, inputTokens: 1_000, outputTokens: 5_000 }, routeOf(mode), mode.now)
  const compaction = costOf({ inputTokens: 150_000, outputTokens: 2_000 }, routeOf(mode), mode.now)
  return { preserved, main, compact: main + compaction, broken }
}

interface SingleCell {
  readonly mode: ModeId
  readonly prefix: number
  /** Valor exato do §3.6. */
  readonly preserved: number
  readonly broken: number
  /** Arredondamentos publicados: preservado (4 casas), quebrado (4 casas), razão quebrado/preservado (1 casa). */
  readonly published: readonly [string, string, string]
}

const SINGLE_CELLS: readonly SingleCell[] = [
  { mode: 'flash-off', prefix: 50_000, preserved: 0.0004275, broken: 0.0077775, published: ['0.0004', '0.0078', '18.2'] },
  { mode: 'flash-off', prefix: 100_000, preserved: 0.0005775, broken: 0.0152775, published: ['0.0006', '0.0153', '26.5'] },
  { mode: 'flash-off', prefix: 200_000, preserved: 0.0008775, broken: 0.0302775, published: ['0.0009', '0.0303', '34.5'] },
  { mode: 'flash-peak', prefix: 50_000, preserved: 0.000855, broken: 0.015555, published: ['0.0009', '0.0156', '18.2'] },
  { mode: 'flash-peak', prefix: 100_000, preserved: 0.001155, broken: 0.030555, published: ['0.0012', '0.0306', '26.5'] },
  { mode: 'flash-peak', prefix: 200_000, preserved: 0.001755, broken: 0.060555, published: ['0.0018', '0.0606', '34.5'] },
  { mode: 'pro-off', prefix: 50_000, preserved: 0.002057, broken: 0.033957, published: ['0.0021', '0.0340', '16.5'] },
  { mode: 'pro-off', prefix: 100_000, preserved: 0.003157, broken: 0.066957, published: ['0.0032', '0.0670', '21.2'] },
  { mode: 'pro-off', prefix: 200_000, preserved: 0.005357, broken: 0.132957, published: ['0.0054', '0.1330', '24.8'] },
  { mode: 'pro-peak', prefix: 50_000, preserved: 0.004114, broken: 0.067914, published: ['0.0041', '0.0679', '16.5'] },
  { mode: 'pro-peak', prefix: 100_000, preserved: 0.006314, broken: 0.133914, published: ['0.0063', '0.1339', '21.2'] },
  { mode: 'pro-peak', prefix: 200_000, preserved: 0.010714, broken: 0.265914, published: ['0.0107', '0.2659', '24.8'] },
]

interface FiveCell {
  readonly mode: ModeId
  readonly preserved: number
  readonly main: number
  readonly compact: number
  readonly broken: number
  /** Arredondamentos publicados do §3.6 (5 casas), na ordem preservado/main/compactação/quebrado. */
  readonly published: readonly [string, string, string, string]
  readonly ratioBroken: string
  readonly ratioCompact: string
}

const FIVE_CELLS: readonly FiveCell[] = [
  {
    mode: 'flash-off',
    preserved: 0.0031875,
    main: 0.003366,
    compact: 0.027066,
    broken: 0.0913875,
    published: ['0.00319', '0.00337', '0.02707', '0.09139'],
    ratioBroken: '28.7',
    ratioCompact: '8.5',
  },
  {
    mode: 'flash-peak',
    preserved: 0.006375,
    main: 0.006732,
    compact: 0.054132,
    broken: 0.182775,
    published: ['0.00638', '0.00673', '0.05413', '0.18277'],
    ratioBroken: '28.7',
    ratioCompact: '8.5',
  },
  {
    mode: 'pro-off',
    preserved: 0.017985,
    main: 0.012144,
    compact: 0.115104,
    broken: 0.400785,
    published: ['0.01799', '0.01214', '0.11510', '0.40079'],
    ratioBroken: '22.3',
    ratioCompact: '6.4',
  },
  {
    mode: 'pro-peak',
    preserved: 0.03597,
    main: 0.024288,
    compact: 0.230208,
    broken: 0.80157,
    published: ['0.03597', '0.02429', '0.23021', '0.80157'],
    ratioBroken: '22.3',
    ratioCompact: '6.4',
  },
]

interface ScriptRow {
  readonly mode: ModeId
  readonly single: Readonly<Record<'50K' | '100K' | '200K', { preserved: string; broken: string; ratio: string }>>
  readonly five: { preserved: string; main: string; compact: string; broken: string; ratio: string }
}

const MODE_BY_SCRIPT_NAME: Readonly<Record<string, ModeId>> = {
  'deepseek-flash / off-peak': 'flash-off',
  'deepseek-flash / peak': 'flash-peak',
  'deepseek-v4-pro / off-peak': 'pro-off',
  'deepseek-v4-pro / peak': 'pro-peak',
}

/** Formato exato das 4 linhas do script do §7.9 (US$ com 4/5 casas e razão com 1 casa). */
const SCRIPT_LINE_RE =
  /^(?<name>.+?)\s+\| 50K: \$(?<p50>\d+\.\d{4}) -> \$(?<b50>\d+\.\d{4}) \((?<r50>\d+\.\d)x\) \| 100K: \$(?<p100>\d+\.\d{4}) -> \$(?<b100>\d+\.\d{4}) \((?<r100>\d+\.\d)x\) \| 200K: \$(?<p200>\d+\.\d{4}) -> \$(?<b200>\d+\.\d{4}) \((?<r200>\d+\.\d)x\) \| 5x@120K: preservado \$(?<pres>\d+\.\d{5}) · fio s\/ compact\. \$(?<main>\d+\.\d{5}) · fio \+1 compact\. \$(?<comp>\d+\.\d{5}) · quebrado \$(?<brk>\d+\.\d{5}) \((?<r5>\d+\.\d)x\)$/

function runCostTable(): readonly ScriptRow[] {
  const output = execFileSync('node', ['scripts/cost-table.mjs'], { cwd: ROOT, encoding: 'utf8' })
  const lines = output.trimEnd().split('\n')
  assert.equal(lines.length, 4, `o script deve imprimir 4 linhas (uma por modo de preço); veio:\n${output}`)
  return lines.map(line => {
    const groups = SCRIPT_LINE_RE.exec(line)?.groups
    if (groups === undefined) assert.fail(`linha fora do formato do §7.9: ${line}`)
    const mode = MODE_BY_SCRIPT_NAME[(groups['name'] ?? '').trim()]
    if (mode === undefined) assert.fail(`nome de preço desconhecido na linha: ${line}`)
    return {
      mode,
      single: {
        '50K': { preserved: groups['p50'] ?? '', broken: groups['b50'] ?? '', ratio: groups['r50'] ?? '' },
        '100K': { preserved: groups['p100'] ?? '', broken: groups['b100'] ?? '', ratio: groups['r100'] ?? '' },
        '200K': { preserved: groups['p200'] ?? '', broken: groups['b200'] ?? '', ratio: groups['r200'] ?? '' },
      },
      five: {
        preserved: groups['pres'] ?? '',
        main: groups['main'] ?? '',
        compact: groups['comp'] ?? '',
        broken: groups['brk'] ?? '',
        ratio: groups['r5'] ?? '',
      },
    }
  })
}

// ---------------------------------------------------------------------------
// Reprodução do §3.6 (a fixture)
// ---------------------------------------------------------------------------

test('§3.6 chamada única: 24 valores exatos + arredondamentos + razões publicadas', () => {
  for (const cell of SINGLE_CELLS) {
    const mode = modeOf(cell.mode)
    const label = `${cell.mode} ${cell.prefix / 1000}K`
    const preserved = singleCost(mode, cell.prefix, 'preserved')
    const broken = singleCost(mode, cell.prefix, 'broken')
    closeTo(preserved, cell.preserved, `${label} preservado`)
    closeTo(broken, cell.broken, `${label} quebrado`)
    assert.equal(preserved.toFixed(4), cell.published[0], `${label} preservado (4 casas)`)
    assert.equal(broken.toFixed(4), cell.published[1], `${label} quebrado (4 casas)`)
    assert.equal((broken / preserved).toFixed(1), cell.published[2], `${label} razão quebrado/preservado`)
  }
})

test('§3.6 5 perguntas @120K: 16 valores exatos + arredondamentos + razões publicadas', () => {
  for (const cell of FIVE_CELLS) {
    const mode = modeOf(cell.mode)
    const five = fiveCosts(mode)
    closeTo(five.preserved, cell.preserved, `${cell.mode} 5x preservado`)
    closeTo(five.main, cell.main, `${cell.mode} fio principal sem compactação`)
    closeTo(five.compact, cell.compact, `${cell.mode} fio principal +1 compactação`)
    closeTo(five.broken, cell.broken, `${cell.mode} 5x quebrado`)
    assert.equal(five.preserved.toFixed(5), cell.published[0], `${cell.mode} preservado (5 casas)`)
    assert.equal(five.main.toFixed(5), cell.published[1], `${cell.mode} fio sem compactação (5 casas)`)
    assert.equal(five.compact.toFixed(5), cell.published[2], `${cell.mode} fio +1 compactação (5 casas)`)
    assert.equal(five.broken.toFixed(5), cell.published[3], `${cell.mode} quebrado (5 casas)`)
    assert.equal((five.broken / five.preserved).toFixed(1), cell.ratioBroken, `${cell.mode} razão quebrado/preservado`)
    assert.equal((five.compact / five.preserved).toFixed(1), cell.ratioCompact, `${cell.mode} razão compactação/preservado`)
  }
})

test('K3: quebrado/preservado ≥ 10 nas 12 células de chamada única', () => {
  assert.equal(SINGLE_CELLS.length, 12, 'o §3.6 tem 4 modos × 3 tamanhos de prefixo')
  for (const cell of SINGLE_CELLS) {
    const mode = modeOf(cell.mode)
    const preserved = singleCost(mode, cell.prefix, 'preserved')
    const broken = singleCost(mode, cell.prefix, 'broken')
    const ratio = broken / preserved
    assert.ok(ratio >= 10, `${cell.mode} ${cell.prefix / 1000}K: ${ratio.toFixed(2)}x < 10x (K3)`)
  }
})

// ---------------------------------------------------------------------------
// Script do §7.9: identidade com o ROADMAP, saída e paridade com a biblioteca
// ---------------------------------------------------------------------------

test('scripts/cost-table.mjs é byte-idêntico ao bloco do ROADMAP §7.9', () => {
  const roadmap = readFileSync(new URL('../../ROADMAP.md', import.meta.url), 'utf8')
  const section = roadmap.indexOf('### 7.9 Modelo de custo executável')
  assert.ok(section >= 0, 'seção §7.9 ausente no ROADMAP.md')
  const fenceOpen = roadmap.indexOf('```js\n', section)
  assert.ok(fenceOpen >= 0, 'bloco ```js do §7.9 ausente no ROADMAP.md')
  const contentStart = fenceOpen + '```js\n'.length
  const fenceClose = roadmap.indexOf('\n```', contentStart)
  assert.ok(fenceClose >= 0, 'fechamento ``` do bloco §7.9 ausente no ROADMAP.md')
  const expected = `${roadmap.slice(contentStart, fenceClose)}\n`
  const script = readFileSync(new URL('../../scripts/cost-table.mjs', import.meta.url), 'utf8')
  assert.equal(script, expected, 'scripts/cost-table.mjs divergiu do bloco do ROADMAP §7.9')
})

test('script §7.9: 4 linhas com os números publicados', () => {
  const rows = runCostTable()
  assert.equal(new Set(rows.map(row => row.mode)).size, 4, 'uma linha por modo de preço')
  const byMode = new Map(rows.map(row => [row.mode, row]))
  for (const cell of SINGLE_CELLS) {
    const row = byMode.get(cell.mode)
    if (row === undefined) assert.fail(`linha ausente para ${cell.mode}`)
    const key = `${cell.prefix / 1000}K` as '50K' | '100K' | '200K'
    assert.deepEqual(
      row.single[key],
      { preserved: cell.published[0], broken: cell.published[1], ratio: cell.published[2] },
      `${cell.mode} ${key}`,
    )
  }
  for (const cell of FIVE_CELLS) {
    const row = byMode.get(cell.mode)
    if (row === undefined) assert.fail(`linha ausente para ${cell.mode}`)
    assert.deepEqual(
      row.five,
      {
        preserved: cell.published[0],
        main: cell.published[1],
        compact: cell.published[2],
        broken: cell.published[3],
        ratio: cell.ratioBroken,
      },
      `${cell.mode} 5x@120K`,
    )
  }
})

test('paridade script × biblioteca: 0 diferenças', () => {
  const rows = runCostTable()
  const differences: string[] = []
  const check = (actual: string, expected: string, label: string): void => {
    if (actual !== expected) differences.push(`${label}: script=${actual} biblioteca=${expected}`)
  }
  for (const row of rows) {
    const mode = modeOf(row.mode)
    for (const prefix of [50_000, 100_000, 200_000] as const) {
      const key = `${prefix / 1000}K` as '50K' | '100K' | '200K'
      const preserved = singleCost(mode, prefix, 'preserved')
      const broken = singleCost(mode, prefix, 'broken')
      check(row.single[key].preserved, preserved.toFixed(4), `${row.mode} ${key} preservado`)
      check(row.single[key].broken, broken.toFixed(4), `${row.mode} ${key} quebrado`)
      check(row.single[key].ratio, (broken / preserved).toFixed(1), `${row.mode} ${key} razão`)
    }
    const five = fiveCosts(mode)
    check(row.five.preserved, five.preserved.toFixed(5), `${row.mode} 5x preservado`)
    check(row.five.main, five.main.toFixed(5), `${row.mode} fio sem compactação`)
    check(row.five.compact, five.compact.toFixed(5), `${row.mode} fio +1 compactação`)
    check(row.five.broken, five.broken.toFixed(5), `${row.mode} 5x quebrado`)
    check(row.five.ratio, (five.broken / five.preserved).toFixed(1), `${row.mode} 5x razão`)
  }
  assert.deepEqual(differences, [], `${differences.length} diferenças:\n${differences.join('\n')}`)
})

// ---------------------------------------------------------------------------
// isPeak
// ---------------------------------------------------------------------------

interface PeakCase {
  readonly at: Date | number
  readonly expected: boolean
  readonly holidays?: ReadonlySet<string>
}

const PEAK_CASES: readonly PeakCase[] = [
  { at: new Date('2026-12-04T00:59:59.999Z'), expected: false },
  { at: new Date('2026-12-04T01:00:00.000Z'), expected: true },
  { at: new Date('2026-12-04T03:59:59.999Z'), expected: true },
  { at: new Date('2026-12-04T04:00:00.000Z'), expected: false },
  { at: new Date('2026-12-04T05:59:59.999Z'), expected: false },
  { at: new Date('2026-12-04T06:00:00.000Z'), expected: true },
  { at: new Date('2026-12-04T09:59:59.999Z'), expected: true },
  { at: new Date('2026-12-04T10:00:00.000Z'), expected: false },
  { at: new Date('2026-12-04T23:00:00.000Z'), expected: false },
  { at: new Date('2026-12-05T02:00:00.000Z'), expected: false },
  { at: new Date('2026-12-06T07:00:00.000Z'), expected: false },
  { at: new Date('2026-12-07T02:00:00.000Z'), expected: true },
  { at: new Date('2026-12-07T02:00:00.000Z'), expected: false, holidays: new Set(['2026-12-07']) },
  { at: new Date('2026-12-07T02:00:00.000Z'), expected: true, holidays: new Set<string>() },
  { at: new Date('2026-10-01T02:00:00.000Z'), expected: true },
  { at: new Date('2026-10-01T02:00:00.000Z'), expected: false, holidays: new Set(['2026-10-01']) },
  { at: Date.UTC(2026, 11, 7, 2), expected: true },
  { at: Date.UTC(2026, 11, 5, 12), expected: false },
  { at: Number.NaN, expected: false },
  { at: Number.POSITIVE_INFINITY, expected: false },
  { at: new Date(Number.NaN), expected: false },
]

test('isPeak: bordas meio-abertas, fim de semana, feriado injetado e Date inválida', () => {
  for (const peakCase of PEAK_CASES) {
    const label = typeof peakCase.at === 'number' ? `ms ${peakCase.at}` : `Date ${peakCase.at.getTime()}`
    assert.equal(isPeak(peakCase.at, peakCase.holidays), peakCase.expected, label)
  }
})

// ---------------------------------------------------------------------------
// hitRatio
// ---------------------------------------------------------------------------

test('hitRatio: acertos / (input + read + write), denominador 0 ⇒ null', () => {
  const cases: readonly [UsageLike, number | null][] = [
    [{ inputTokens: 250, cacheReadTokens: 99_750 }, 0.9975],
    [{ inputTokens: 100_000 }, 0],
    [{}, null],
    [{ inputTokens: 0, cacheReadTokens: 0 }, null],
    [{ inputTokens: 100, cacheReadTokens: 100, cacheWriteTokens: 200 }, 0.25],
    [{ inputTokens: Number.NaN, cacheReadTokens: -5 }, null],
    [{ inputTokens: 100, cacheReadTokens: Number.POSITIVE_INFINITY, cacheWriteTokens: Number.NaN }, 0],
    [{ inputTokens: -100, cacheReadTokens: 10, cacheWriteTokens: -2 }, 1],
    [{ inputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 100 }, 0],
  ]
  for (const [usage, expected] of cases) {
    assert.equal(hitRatio(usage), expected, JSON.stringify(usage))
  }
  const tokenUsage = { inputTokens: 250, outputTokens: 400, cacheReadTokens: 99_750, totalTokens: 100_400, reasoningTokens: 0 }
  assert.equal(hitRatio(tokenUsage), 0.9975, 'TokenUsage real com campos extras é aceito')
})

// ---------------------------------------------------------------------------
// priceFor / estimateCost / scenarioUsage
// ---------------------------------------------------------------------------

test('priceFor: rota conhecida devolve a entrada da tabela; desconhecida ⇒ null', () => {
  assert.equal(priceFor({ model: 'deepseek-flash' }), PRICE_TABLE['deepseek-flash'])
  assert.equal(priceFor({ provider: 'qualquer', model: 'deepseek-v4-pro' }), PRICE_TABLE['deepseek-v4-pro'])
  assert.equal(priceFor({ model: 'gpt-5' }), null)
})

test('estimateCost: rota desconhecida ⇒ null; uso vazio ⇒ 0', () => {
  assert.equal(estimateCost({}, { model: 'gpt-5' }, OFF_DATE), null)
  assert.equal(estimateCost({}, { provider: 'anthropic', model: 'claude-x' }, OFF_DATE), null)
  assert.equal(estimateCost({}, { model: 'gpt-5' }, OFF_DATE, { pricingOverride: {} }), null)
  assert.equal(estimateCost({}, FLASH_ROUTE, OFF_DATE), 0)
})

test('estimateCost: só outputTokens:1000 no flash off-peak ⇒ 0.0006', () => {
  closeTo(costOf({ outputTokens: 1_000 }, FLASH_ROUTE, OFF_DATE), 0.0006, 'saída de 1000 tokens')
})

test('estimateCost: cacheWrite é grátis na DeepSeek; override write:1 adiciona 0.001', () => {
  const usage: UsageLike = { cacheWriteTokens: 1_000 }
  closeTo(costOf(usage, FLASH_ROUTE, OFF_DATE), 0, 'sem override (write = 0)')
  const override: PriceTable = {
    'deepseek-flash': {
      offPeak: { hit: 0, miss: 0, out: 0, write: 1 },
      peak: { hit: 0, miss: 0, out: 0, write: 1 },
    },
  }
  closeTo(costOf(usage, FLASH_ROUTE, OFF_DATE, { pricingOverride: override }), 0.001, 'override write:1')
})

test('deepseek-v4-flash é alias de deepseek-flash', () => {
  const usage = scenarioUsage(50_000, 'preserved')
  assert.equal(
    costOf(usage, { model: 'deepseek-v4-flash' }, OFF_DATE),
    costOf(usage, { model: 'deepseek-flash' }, OFF_DATE),
  )
  assert.deepEqual(PRICE_TABLE['deepseek-v4-flash'], PRICE_TABLE['deepseek-flash'])
})

test('provider qualquer acha preço pelo modelo', () => {
  const usage: UsageLike = { outputTokens: 1_000 }
  assert.equal(
    costOf(usage, { provider: 'outro-provider', model: 'deepseek-flash' }, OFF_DATE),
    costOf(usage, { model: 'deepseek-flash' }, OFF_DATE),
  )
})

function flatEntry(out: number): PriceEntry {
  const price: ModelPrice = { hit: 0, miss: 0, out, write: 0 }
  return { offPeak: price, peak: price }
}

test('precedência: override[provider/model] > override[model] > PRICE_TABLE[model]', () => {
  const override: PriceTable = {
    'p1/deepseek-flash': flatEntry(3),
    'deepseek-flash': flatEntry(30),
  }
  const usage: UsageLike = { outputTokens: 1_000_000 }
  closeTo(costOf(usage, { provider: 'p1', model: 'deepseek-flash' }, OFF_DATE, { pricingOverride: override }), 3, 'provider/model vence')
  closeTo(costOf(usage, { provider: 'p2', model: 'deepseek-flash' }, OFF_DATE, { pricingOverride: override }), 30, 'model vence')
  closeTo(costOf(usage, { model: 'deepseek-flash' }, OFF_DATE, { pricingOverride: override }), 30, 'model (sem provider)')
  closeTo(costOf(usage, { provider: 'p1', model: 'deepseek-v4-pro' }, OFF_DATE, { pricingOverride: override }), 1.98, 'cai na tabela')
})

test('peak × off-peak mudam só pelo now (2× na DeepSeek)', () => {
  const usage: UsageLike = { inputTokens: 1_000_000 }
  const off = costOf(usage, FLASH_ROUTE, OFF_DATE)
  const peak = costOf(usage, FLASH_ROUTE, PEAK_DATE)
  closeTo(off, 0.15, 'off-peak')
  closeTo(peak, 0.3, 'peak')
  assert.equal(peak, off * 2)
  closeTo(costOf(usage, PRO_ROUTE, OFF_DATE), 0.66, 'pro off-peak')
  closeTo(costOf(usage, PRO_ROUTE, PEAK_DATE), 1.32, 'pro peak')
})

test('estimateCost: reasoningTokens não altera o custo', () => {
  const base: UsageLike = { inputTokens: 1_000, outputTokens: 2_000 }
  const withReasoning = { inputTokens: 1_000, outputTokens: 2_000, reasoningTokens: 5_000 }
  assert.equal(costOf(withReasoning, FLASH_ROUTE, OFF_DATE), costOf(base, FLASH_ROUTE, OFF_DATE))
})

test('scenarioUsage: preserved lê o prefixo do cache; broken re-paga o prefixo', () => {
  assert.deepEqual(scenarioUsage(50_000, 'preserved'), {
    inputTokens: 250,
    outputTokens: 400,
    cacheReadTokens: 50_000,
    cacheWriteTokens: 0,
  })
  assert.deepEqual(scenarioUsage(50_000, 'broken'), {
    inputTokens: 50_250,
    outputTokens: 400,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  })
  assert.deepEqual(scenarioUsage(10, 'preserved', { input: 5, output: 7 }), {
    inputTokens: 5,
    outputTokens: 7,
    cacheReadTokens: 10,
    cacheWriteTokens: 0,
  })
  assert.deepEqual(scenarioUsage(10, 'broken', { input: 5, output: 7 }), {
    inputTokens: 15,
    outputTokens: 7,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  })
  assert.deepEqual(scenarioUsage(10, 'preserved', { input: 5 }), {
    inputTokens: 5,
    outputTokens: 400,
    cacheReadTokens: 10,
    cacheWriteTokens: 0,
  })
  assert.deepEqual(scenarioUsage(10, 'preserved', {}), {
    inputTokens: 250,
    outputTokens: 400,
    cacheReadTokens: 10,
    cacheWriteTokens: 0,
  })
})

// ---------------------------------------------------------------------------
// normalizePriceOverride
// ---------------------------------------------------------------------------

test('normalizePriceOverride: forma plana vale para off-peak e peak', () => {
  const { table, problems } = normalizePriceOverride({ 'deepseek-flash': { hit: 1, miss: 2, out: 3 } })
  assert.deepEqual(problems, [])
  const entry = table['deepseek-flash'] ?? assert.fail('entrada ausente')
  assert.deepEqual(entry.offPeak, { hit: 1, miss: 2, out: 3, write: 0 })
  assert.deepEqual(entry.peak, entry.offPeak)
  const usage: UsageLike = { outputTokens: 1_000_000 }
  assert.equal(
    costOf(usage, FLASH_ROUTE, PEAK_DATE, { pricingOverride: table }),
    costOf(usage, FLASH_ROUTE, OFF_DATE, { pricingOverride: table }),
  )
})

test('normalizePriceOverride: forma dividida completa, peak omitido e write default 0', () => {
  const complete = normalizePriceOverride({
    'p/deepseek-flash': { offPeak: { hit: 1, miss: 2, out: 3 }, peak: { hit: 4, miss: 5, out: 6, write: 7 } },
  })
  assert.deepEqual(complete.problems, [])
  const completeEntry = complete.table['p/deepseek-flash'] ?? assert.fail('entrada completa ausente')
  assert.deepEqual(completeEntry.offPeak, { hit: 1, miss: 2, out: 3, write: 0 })
  assert.deepEqual(completeEntry.peak, { hit: 4, miss: 5, out: 6, write: 7 })

  const omitted = normalizePriceOverride({ x: { offPeak: { hit: 1, miss: 2, out: 3 } } })
  assert.deepEqual(omitted.problems, [])
  const omittedEntry = omitted.table['x'] ?? assert.fail('entrada com peak omitido ausente')
  assert.deepEqual(omittedEntry.peak, omittedEntry.offPeak)
  assert.equal(omittedEntry.offPeak.write, 0)
})

test('normalizePriceOverride: inválidos descartados com problems; válidos preservados', () => {
  const { table, problems } = normalizePriceOverride({
    ok: { hit: 1, miss: 2, out: 3 },
    mixed: { hit: 1, offPeak: { hit: 1, miss: 2, out: 3 } },
    negative: { hit: -1, miss: 2, out: 3 },
    nan: { hit: Number.NaN, miss: 2, out: 3 },
    missing: { hit: 1, miss: 2 },
    notObject: 42,
    array: [1, 2, 3],
    nullish: null,
    empty: {},
    splitNoOffPeak: { peak: { hit: 1, miss: 2, out: 3 } },
    splitBadOffPeak: { offPeak: 7 },
    splitBadOffPeakFields: { offPeak: { hit: -1, miss: 2, out: 3 } },
    splitBadPeak: { offPeak: { hit: 1, miss: 2, out: 3 }, peak: 'x' },
    splitPeakInvalid: { offPeak: { hit: 1, miss: 2, out: 3 }, peak: { hit: 1 } },
    writeInvalid: { hit: 1, miss: 2, out: 3, write: -1 },
  })
  assert.deepEqual(Object.keys(table), ['ok'], 'só a entrada válida sobrevive')
  assert.ok(problems.length >= 15, `esperado >= 15 problemas, veio ${problems.length}:\n${problems.join('\n')}`)
  for (const expected of [
    'override[mixed]: ambiguous mix of flat {hit,miss,out,write?} and split {offPeak,peak?} forms',
    'override[negative].hit: must be a finite number >= 0',
    'override[nan].hit: must be a finite number >= 0',
    'override[missing].out: must be a finite number >= 0',
    'override[notObject]: must be an object',
    'override[array]: must be an object',
    'override[nullish]: must be an object',
    'override[empty]: must have either {hit,miss,out[,write]} or {offPeak,peak?}',
    'override[splitNoOffPeak].offPeak: is required',
    'override[splitBadOffPeak].offPeak: must be an object',
    'override[splitBadOffPeakFields].offPeak.hit: must be a finite number >= 0',
    'override[splitBadPeak].peak: must be an object',
    'override[splitPeakInvalid].peak.miss: must be a finite number >= 0',
    'override[writeInvalid].write: must be a finite number >= 0',
  ]) {
    assert.ok(problems.includes(expected), `problema ausente: ${expected}`)
  }
})

test('normalizePriceOverride: raiz não-objeto ⇒ table vazia e problema único', () => {
  for (const raw of [null, [], 'x', 42, undefined]) {
    const result = normalizePriceOverride(raw)
    assert.deepEqual(result.table, {})
    assert.deepEqual(result.problems, ['pricingOverride must be an object'])
  }

  const empty = normalizePriceOverride({})
  assert.deepEqual(empty.table, {})
  assert.deepEqual(empty.problems, [])
})

// ---------------------------------------------------------------------------
// PRICE_TABLE / PRICE_SOURCE
// ---------------------------------------------------------------------------

test('PRICE_TABLE reproduz o §3.6 e é congelada em profundidade', () => {
  const flash = PRICE_TABLE['deepseek-flash'] ?? assert.fail('deepseek-flash ausente')
  assert.deepEqual(flash.offPeak, { hit: 0.003, miss: 0.15, out: 0.6, write: 0 })
  assert.deepEqual(flash.peak, { hit: 0.006, miss: 0.3, out: 1.2, write: 0 })
  const pro = PRICE_TABLE['deepseek-v4-pro'] ?? assert.fail('deepseek-v4-pro ausente')
  assert.deepEqual(pro.offPeak, { hit: 0.022, miss: 0.66, out: 1.98, write: 0 })
  assert.deepEqual(pro.peak, { hit: 0.044, miss: 1.32, out: 3.96, write: 0 })
  assert.deepEqual(PRICE_TABLE['deepseek-v4-flash'], flash)
  assert.equal(PRICE_SOURCE.url, 'https://api-docs.deepseek.com/quick_start/pricing')
  assert.equal(PRICE_SOURCE.verifiedOn, '2026-12-04')
  assert.ok(Object.isFrozen(PRICE_SOURCE))

  for (const entry of [flash, pro]) {
    assert.ok(Object.isFrozen(entry))
    assert.ok(Object.isFrozen(entry.offPeak))
    assert.ok(Object.isFrozen(entry.peak))
  }
  assert.ok(Object.isFrozen(PRICE_TABLE))
  assert.throws(() => {
    ;(PRICE_TABLE as unknown as Record<string, PriceEntry>)['x'] = flash
  }, TypeError)
  assert.throws(() => {
    ;(flash.offPeak as unknown as { hit: number }).hit = 1
  }, TypeError)
})

// ---------------------------------------------------------------------------
// Formatação (mesma regra numérica do cliente, F2-04)
// ---------------------------------------------------------------------------

test('formatUsd: null/não finito/negativo ⇒ —, 0 ⇒ 0, e regra numérica da F2-04', () => {
  const cases: readonly [number | null, string][] = [
    [null, '—'],
    [Number.NaN, '—'],
    [Number.POSITIVE_INFINITY, '—'],
    [-0.5, '—'],
    [0, '0'],
    [0.00001, '<0.0001'],
    [0.00004, '<0.0001'],
    [0.0001, '0.0001'],
    [0.0004275, '0.0004'],
    [0.00061, '0.0006'],
    [0.0077775, '0.0078'],
    [0.00999, '0.0100'],
    [0.01, '0.01'],
    [0.0152775, '0.02'],
    [0.0913875, '0.09'],
    [0.1534, '0.15'],
    [0.5, '0.50'],
    [1, '1.00'],
    [1.5, '1.50'],
    [12.3, '12.30'],
  ]
  for (const [value, expected] of cases) {
    assert.equal(formatUsd(value), expected, `formatUsd(${String(value)})`)
  }
})

test('formatHitPercent: null ⇒ —, arredonda e satura em 0..100', () => {
  const cases: readonly [number | null, string][] = [
    [null, '—'],
    [0.9049, '90'],
    [1, '100'],
    [0, '0'],
    [0.995, '100'],
    [1.7, '100'],
    [-1, '0'],
  ]
  for (const [ratio, expected] of cases) {
    assert.equal(formatHitPercent(ratio), expected, `formatHitPercent(${String(ratio)})`)
  }
})

// ---------------------------------------------------------------------------
// Pureza (grep do PASSO 3) e independência de locale
// ---------------------------------------------------------------------------

test('pureza: cost.ts sem import, Date.now(), new Date() ou Intl. fora de comentários', () => {
  const source = readFileSync(new URL('../../src/host/cost.ts', import.meta.url), 'utf8')
  const hits: string[] = []
  source.split('\n').forEach((line, index) => {
    if (!/^import|Date\.now|new Date\(\)|Intl\./.test(line)) return
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return
    hits.push(`${index + 1}: ${line}`)
  })
  assert.deepEqual(hits, [])
})
