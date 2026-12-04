/**
 * Modelo de custo e métricas de cache do `/btw` (ROADMAP §3.6/§7.9; requisito
 * N4 e KPI K3).
 *
 * Funções PURAS: zero dependências, zero rede, sem `Date.now()` (quem chama
 * passa o instante), sem `Intl` (a saída independe de locale) e sem segredos.
 * Os preços são DADOS versionados em {@link PRICE_TABLE}; a data da verificação
 * fica em {@link PRICE_SOURCE}. Um override por configuração
 * (`cost.pricingOverride`, §5.4) entra por {@link CostOptions.pricingOverride},
 * normalmente produzido por {@link normalizePriceOverride}.
 *
 * Contagens do `TokenUsage` do DSH são DISJUNTAS: `inputTokens` já exclui os
 * acertos de cache; `cacheReadTokens`/`cacheWriteTokens` são opcionais. Na
 * DeepSeek a escrita de cache é grátis (`cache_creation_input_tokens` é sempre
 * 0), por isso `write` = 0 na tabela. `reasoningTokens` não é cobrado em
 * separado (o raciocínio já está em `outputTokens`) e é deliberadamente
 * ignorado.
 */

/** Preço de um tipo de token, em US$ por 1M de tokens. */
export interface ModelPrice {
  /** US$ por 1M de tokens de entrada lidos do cache (`cacheReadTokens`). */
  readonly hit: number
  /** US$ por 1M de tokens de entrada cobrados sem cache (`inputTokens`). */
  readonly miss: number
  /** US$ por 1M de tokens de saída (`outputTokens`, incluindo raciocínio). */
  readonly out: number
  /** US$ por 1M de tokens escritos no cache; na DeepSeek é sempre 0. */
  readonly write: number
}

/** Preços de uma rota nos dois períodos tarifários (off-peak e peak). */
export interface PriceEntry {
  /** Tarifa fora do pico (inclui fins de semana inteiros). */
  readonly offPeak: ModelPrice
  /** Tarifa do pico (seg–sex, 01:00–04:00 e 06:00–10:00 UTC, exceto feriados chineses). */
  readonly peak: ModelPrice
}

/**
 * Tabela de preços: chave `${provider}/${model}` ou só `${model}`.
 * A precedência de leitura é `override[provider/model]` → `override[model]` →
 * `PRICE_TABLE[provider/model]` → `PRICE_TABLE[model]` (ver {@link priceFor}).
 */
export type PriceTable = Readonly<Record<string, PriceEntry>>

/**
 * Contagens de tokens aceitas por este módulo.
 * Estruturalmente compatível com o `TokenUsage` do DSH: campos extras
 * (`totalTokens`, `reasoningTokens`, …) são aceitos e ignorados.
 */
export interface UsageLike {
  /** Tokens de entrada cobrados sem cache (disjunto dos acertos). */
  readonly inputTokens?: number
  /** Tokens de saída (a DeepSeek cobra o raciocínio como saída). */
  readonly outputTokens?: number
  /** Tokens de entrada lidos do cache (hit). */
  readonly cacheReadTokens?: number
  /** Tokens de entrada escritos no cache (na DeepSeek sempre 0). */
  readonly cacheWriteTokens?: number
}

/** Rota de modelo: `provider` é opcional; `model` é o ID do modelo. */
export interface RouteLike {
  /** Provedor (ex.: `deepseek-official`). */
  readonly provider?: string
  /** Modelo (ex.: `deepseek-flash`). */
  readonly model: string
}

/** Opções de precificação passadas às funções de custo. */
export interface CostOptions {
  /** Tabela normalizada (ex.: saída de {@link normalizePriceOverride}); vence `PRICE_TABLE`. */
  readonly pricingOverride?: PriceTable
  /** Feriados públicos no formato `YYYY-MM-DD` (UTC); ausente = conjunto vazio. */
  readonly holidays?: ReadonlySet<string>
}

/** Entrada padrão do sufixo lateral (§3.6): 250 tokens de entrada. */
const DEFAULT_SUFFIX_INPUT = 250

/** Saída padrão do sufixo lateral (§3.6): 400 tokens de saída. */
const DEFAULT_SUFFIX_OUTPUT = 400

/** Divisor do preço por 1M de tokens. */
const TOKENS_PER_PRICE_UNIT = 1_000_000

/** Preço do `deepseek-flash` off-peak (US$ por 1M de tokens). */
const FLASH_OFF_PEAK: ModelPrice = Object.freeze({ hit: 0.003, miss: 0.15, out: 0.6, write: 0 })

/** Preço do `deepseek-flash` no pico (2× o off-peak). */
const FLASH_PEAK: ModelPrice = Object.freeze({ hit: 0.006, miss: 0.3, out: 1.2, write: 0 })

/** Preço do `deepseek-v4-pro` off-peak (US$ por 1M de tokens). */
const PRO_OFF_PEAK: ModelPrice = Object.freeze({ hit: 0.022, miss: 0.66, out: 1.98, write: 0 })

/** Preço do `deepseek-v4-pro` no pico (2× o off-peak). */
const PRO_PEAK: ModelPrice = Object.freeze({ hit: 0.044, miss: 1.32, out: 3.96, write: 0 })

/** Entrada do `deepseek-flash` (off-peak + peak), congelada em profundidade. */
const FLASH_ENTRY: PriceEntry = Object.freeze({ offPeak: FLASH_OFF_PEAK, peak: FLASH_PEAK })

/** Entrada do `deepseek-v4-pro` (off-peak + peak), congelada em profundidade. */
const PRO_ENTRY: PriceEntry = Object.freeze({ offPeak: PRO_OFF_PEAK, peak: PRO_PEAK })

/** Tabela vazia congelada (usada quando o override é inválido na raiz). */
const EMPTY_PRICE_TABLE: PriceTable = Object.freeze<Record<string, PriceEntry>>({})

/**
 * Tabela de preços verificada da DeepSeek (US$ por 1M de tokens; §3.6).
 *
 * `deepseek-v4-flash` é o alias legado de `deepseek-flash` e compartilha a
 * mesma entrada. Modelo desconhecido NUNCA recebe preço inventado: as funções
 * devolvem `null`.
 */
export const PRICE_TABLE: PriceTable = Object.freeze<Record<string, PriceEntry>>({
  'deepseek-flash': FLASH_ENTRY,
  'deepseek-v4-flash': FLASH_ENTRY,
  'deepseek-v4-pro': PRO_ENTRY,
})

/**
 * Origem e data da verificação dos preços de {@link PRICE_TABLE}.
 *
 * Revalidar a página na F5-RC (os preços mudam por data de vigência). O `§3.6`
 * do ROADMAP é a fixture dos testes: se a página divergir, NÃO altere a tabela
 * sem decisão do titular.
 */
export const PRICE_SOURCE: { readonly url: string; readonly verifiedOn: '2026-12-04' } = Object.freeze({
  url: 'https://api-docs.deepseek.com/quick_start/pricing',
  verifiedOn: '2026-12-04',
} as const)

/** `true` se o valor é um objeto simples (não nulo, não array). */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Normaliza uma contagem de tokens: ausente, não finita ou negativa vira 0
 * (contagens do provedor nunca podem aumentar o custo).
 */
function nonNegative(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/** Formata um número < 10 com dois dígitos (data UTC sem `Intl`). */
function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

/** Data UTC no formato `YYYY-MM-DD` (mesma convenção da lista de feriados). */
function utcDateKey(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

/**
 * Diz se um instante cai na tarifa de PICO (§3.6).
 *
 * Tudo em UTC: pico = segunda a sexta (`getUTCDay()` 1..5), horário em
 * `[01:00, 04:00)` ∪ `[06:00, 10:00)` (janelas meio-abertas: `01:00:00.000`
 * e `09:59:59.999` são pico; `04:00:00.000` e `10:00:00.000` não) e data UTC
 * fora de `holidays`. `Date` inválida devolve `false`.
 *
 * `holidays` contém datas `YYYY-MM-DD` em UTC (padrão: conjunto vazio). A lista
 * é PARÂMETRO, nunca um calendário hardcoded: sem a lista, o custo de um dia
 * útil feriado é SUPERESTIMADO (2× o off-peak), porque o pico seria cobrado.
 */
export function isPeak(at: Date | number, holidays?: ReadonlySet<string>): boolean {
  const date = typeof at === 'number' ? new Date(at) : at
  const time = date.getTime()
  if (!Number.isFinite(time)) return false
  const day = date.getUTCDay()
  if (day < 1 || day > 5) return false
  const hour = date.getUTCHours()
  if (!((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10))) return false
  if (holidays === undefined) return true
  return !holidays.has(utcDateKey(date))
}

/**
 * Taxa de acerto de cache (`hitRatio`) do uso informado.
 *
 * `cacheReadTokens / (inputTokens + cacheReadTokens + cacheWriteTokens)`, com
 * cada contagem ausente/não finita/negativa tratada como 0. Denominador 0
 * devolve `null` (sem leitura não há taxa), nunca `NaN`.
 */
export function hitRatio(usage: UsageLike): number | null {
  const read = nonNegative(usage.cacheReadTokens)
  const input = nonNegative(usage.inputTokens)
  const write = nonNegative(usage.cacheWriteTokens)
  const total = input + read + write
  return total === 0 ? null : read / total
}

/**
 * Procura uma entrada na tabela, na ordem `[provider/model]` → `[model]`.
 * Usada tanto para o override quanto para {@link PRICE_TABLE}, o que garante a
 * precedência global `override[provider/model]` → `override[model]` →
 * `PRICE_TABLE[provider/model]` → `PRICE_TABLE[model]`.
 */
function lookupEntry(table: PriceTable, route: RouteLike): PriceEntry | null {
  if (route.provider !== undefined) {
    const byProvider = table[`${route.provider}/${route.model}`]
    if (byProvider !== undefined) return byProvider
  }
  return table[route.model] ?? null
}

/**
 * Entrada de preço da rota (off-peak + peak), ou `null` se a rota é
 * desconhecida. Modelo desconhecido NUNCA recebe preço inventado (a UI mostra
 * `—`); a ordem de precedência está documentada em {@link lookupEntry}.
 */
export function priceFor(route: RouteLike, options?: CostOptions): PriceEntry | null {
  const override = options?.pricingOverride
  if (override !== undefined) {
    const hit = lookupEntry(override, route)
    if (hit !== null) return hit
  }
  return lookupEntry(PRICE_TABLE, route)
}

/**
 * Custo estimado em US$ do uso informado na rota, no instante `now`.
 *
 * `null` quando a rota não tem preço. A tarifa (`peak`/`offPeak`) é escolhida
 * por {@link isPeak}. A fórmula é a do §3.6, sem arredondar:
 * `(read·hit + input·miss + write·write + output·out) / 1e6`. `reasoningTokens`
 * é ignorado (o raciocínio já está em `outputTokens`); contagens
 * ausentes/não finitas/negativas valem 0.
 */
export function estimateCost(
  usage: UsageLike,
  route: RouteLike,
  now: Date | number,
  options?: CostOptions,
): number | null {
  const entry = priceFor(route, options)
  if (entry === null) return null
  const price = isPeak(now, options?.holidays) ? entry.peak : entry.offPeak
  const read = nonNegative(usage.cacheReadTokens)
  const input = nonNegative(usage.inputTokens)
  const write = nonNegative(usage.cacheWriteTokens)
  const output = nonNegative(usage.outputTokens)
  return (read * price.hit + input * price.miss + write * price.write + output * price.out) / TOKENS_PER_PRICE_UNIT
}

/**
 * Uso sintético do cenário do §3.6 para um prefixo e um tipo de chamada.
 *
 * - `preserved`: o prefixo é lido do cache (`cacheReadTokens = prefix`) e o
 *   sufixo lateral entra como `inputTokens`/`outputTokens` (padrão 250/400).
 * - `broken`: o prefixo cai em `inputTokens` (`prefix + sufixo`) e não há hit;
 *   é o cenário de cache quebrado, usado no K3.
 */
export function scenarioUsage(
  prefixTokens: number,
  kind: 'preserved' | 'broken',
  suffix?: { input?: number; output?: number },
): Required<UsageLike> {
  const input = suffix?.input ?? DEFAULT_SUFFIX_INPUT
  const output = suffix?.output ?? DEFAULT_SUFFIX_OUTPUT
  const read = kind === 'preserved' ? prefixTokens : 0
  const miss = kind === 'preserved' ? input : prefixTokens + input
  return { inputTokens: miss, outputTokens: output, cacheReadTokens: read, cacheWriteTokens: 0 }
}

/** Lê um preço: precisa ser número finito e ≥ 0; senão registra o problema. */
function readPrice(value: unknown, path: string, problems: string[]): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  problems.push(`${path}: must be a finite number >= 0`)
  return null
}

/** Valida e monta um {@link ModelPrice} a partir de um objeto cru. */
function parseModelPrice(raw: Record<string, unknown>, path: string, problems: string[]): ModelPrice | null {
  const hit = readPrice(raw['hit'], `${path}.hit`, problems)
  const miss = readPrice(raw['miss'], `${path}.miss`, problems)
  const out = readPrice(raw['out'], `${path}.out`, problems)
  const writeRaw = raw['write']
  const write = writeRaw === undefined ? 0 : readPrice(writeRaw, `${path}.write`, problems)
  if (hit === null || miss === null || out === null || write === null) return null
  return Object.freeze({ hit, miss, out, write })
}

/**
 * Normaliza UMA entrada de override em duas formas aceitas:
 *
 * - **dividida** `{ offPeak:{hit,miss,out,write?}, peak?:{…} }` — formato do
 *   `cost.pricingOverride` da config (§5.4); `peak` omitido = `offPeak`;
 * - **plana** `{ hit, miss, out, write? }` — atalho que vale para off-peak E
 *   peak.
 *
 * Misturar chaves das duas formas na mesma entrada é ambíguo e inválida a
 * entrada; entrada inválida é descartada com texto em `problems`.
 */
function normalizeEntry(raw: unknown, path: string, problems: string[]): PriceEntry | null {
  if (!isPlainObject(raw)) {
    problems.push(`${path}: must be an object`)
    return null
  }
  const hasFlat = ['hit', 'miss', 'out', 'write'].some(key => Object.hasOwn(raw, key))
  const hasSplit = ['offPeak', 'peak'].some(key => Object.hasOwn(raw, key))
  if (hasFlat && hasSplit) {
    problems.push(`${path}: ambiguous mix of flat {hit,miss,out,write?} and split {offPeak,peak?} forms`)
    return null
  }
  if (hasSplit) {
    const offPeakRaw = raw['offPeak']
    if (offPeakRaw === undefined) {
      problems.push(`${path}.offPeak: is required`)
      return null
    }
    if (!isPlainObject(offPeakRaw)) {
      problems.push(`${path}.offPeak: must be an object`)
      return null
    }
    const offPeak = parseModelPrice(offPeakRaw, `${path}.offPeak`, problems)
    if (offPeak === null) return null
    const peakRaw = raw['peak']
    if (peakRaw === undefined) return Object.freeze({ offPeak, peak: offPeak })
    if (!isPlainObject(peakRaw)) {
      problems.push(`${path}.peak: must be an object`)
      return null
    }
    const peak = parseModelPrice(peakRaw, `${path}.peak`, problems)
    if (peak === null) return null
    return Object.freeze({ offPeak, peak })
  }
  if (hasFlat) {
    const price = parseModelPrice(raw, path, problems)
    if (price === null) return null
    return Object.freeze({ offPeak: price, peak: price })
  }
  problems.push(`${path}: must have either {hit,miss,out[,write]} or {offPeak,peak?}`)
  return null
}

/**
 * Normaliza o override de preços vindo de configuração/JSON para uma
 * {@link PriceTable} congelada, acumulando problemas em texto legível.
 *
 * Aceita `{ <chave>: <entrada> }`, com `<chave>` = `${provider}/${model}` ou
 * `${model}` e `<entrada>` nas formas descritas em {@link normalizeEntry}.
 * Números precisam ser finitos e ≥ 0; `write` padrão 0. Entradas inválidas são
 * DESCARTADAS (as válidas sobrevivem) e cada uma vira `override[<chave>]: …`.
 * Raiz não-objeto devolve `{ table: {}, problems: ['pricingOverride must be an
 * object'] }`.
 */
export function normalizePriceOverride(raw: unknown): { table: PriceTable; problems: string[] } {
  if (!isPlainObject(raw)) {
    return { table: EMPTY_PRICE_TABLE, problems: ['pricingOverride must be an object'] }
  }
  const problems: string[] = []
  const table: Record<string, PriceEntry> = {}
  for (const key of Object.keys(raw)) {
    const entry = normalizeEntry(raw[key], `override[${key}]`, problems)
    if (entry !== null) table[key] = entry
  }
  return { table: Object.freeze(table), problems }
}

/**
 * Formata um valor em US$ para o rodapé do cartão (sem símbolo).
 *
 * Regra numérica IDÊNTICA à do `formatUsdAmount` do cliente (F2-04), que
 * devolve `undefined` no lugar de `'—'`: `null`/não finito/negativo ⇒ `'—'`;
 * `0` ⇒ `'0'`; `0 < v < 0,0001` ⇒ `'<0.0001'`; `v < 0,01` ⇒ 4 casas; senão
 * 2 casas. Nunca usa `Intl` (independe de locale).
 */
export function formatUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value < 0) return '—'
  if (value === 0) return '0'
  if (value < 0.0001) return '<0.0001'
  if (value < 0.01) return value.toFixed(4)
  return value.toFixed(2)
}

/**
 * Formata a taxa de acerto de cache como percentual inteiro (sem `%`).
 *
 * `null` ⇒ `'—'`; senão `String(Math.round(ratio * 100))` limitado a 0..100 —
 * a mesma regra do `cachePercent` do cliente (F2-04).
 */
export function formatHitPercent(ratio: number | null): string {
  if (ratio === null) return '—'
  return String(Math.min(100, Math.max(0, Math.round(ratio * 100))))
}
