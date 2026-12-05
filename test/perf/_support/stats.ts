/**
 * Estatística das medições de desempenho (ROADMAP F5-05, PASSO 1).
 *
 * Percentil por *nearest-rank* (`ceil(p/100 · n)`), resumo de uma amostra,
 * mediana dos p95 dos lotes e regressão linear simples — tudo puro e sem
 * dependências, para que o oráculo do teste seja auditável.
 *
 * Regras do arquivo: nenhuma aleatoriedade global (a ordem dos lotes vem do
 * PRNG com semente do teste), nada de timers, nada de I/O.
 */

/** Resumo de um vetor de amostras (ms). */
export interface Summary {
  /** Número de amostras. */
  readonly n: number
  /** Menor valor. */
  readonly min: number
  /** Mediana (p50). */
  readonly p50: number
  /** Percentil 95. */
  readonly p95: number
  /** Percentil 99. */
  readonly p99: number
  /** Maior valor. */
  readonly max: number
  /** Média aritmética. */
  readonly mean: number
}

/** Resumo + os valores crus ordenados (evidência do relatório). */
export interface SummaryWithValues extends Summary {
  /** Amostras ordenadas de forma ascendente. */
  readonly values: readonly number[]
}

/**
 * Percentil por *nearest-rank*: `rank = ceil(p/100 · n)`, 1-based, preso a
 * `[1, n]`; devolve `xs[rank-1]` do vetor ordenado.
 *
 * @param xs - amostras (não precisa estar ordenado; não é mutado).
 * @param p - percentil em `[0, 100]`.
 * @returns o valor do percentil.
 * @throws quando o vetor está vazio ou `p` está fora da faixa.
 */
export function percentile(xs: readonly number[], p: number): number {
  if (xs.length === 0) throw new Error('stats: percentile() needs at least one sample')
  if (!Number.isFinite(p) || p < 0 || p > 100) throw new Error(`stats: percentile() needs p in [0, 100] (got ${String(p)})`)
  const sorted = [...xs].sort((a, b) => a - b)
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)))
  return sorted[rank - 1] as number
}

/**
 * Resumo de uma amostra de latências.
 * @param xs - amostras em ms.
 * @returns `{n, min, p50, p95, p99, max, mean}`.
 */
export function summarize(xs: readonly number[]): Summary {
  if (xs.length === 0) throw new Error('stats: summarize() needs at least one sample')
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY
  let sum = 0
  for (const value of xs) {
    if (value < min) min = value
    if (value > max) max = value
    sum += value
  }
  return {
    n: xs.length,
    min,
    p50: percentile(xs, 50),
    p95: percentile(xs, 95),
    p99: percentile(xs, 99),
    max,
    mean: sum / xs.length,
  }
}

/**
 * {@link summarize} mantendo o vetor ordenado (evidência e depuração).
 * @param xs - amostras em ms.
 * @returns o resumo com `values` ordenado.
 */
export function summarizeWithValues(xs: readonly number[]): SummaryWithValues {
  const summary = summarize(xs)
  return { ...summary, values: [...xs].sort((a, b) => a - b) }
}

/**
 * Mediana de uma lista de números (não precisa estar ordenada).
 * @param xs - valores.
 * @returns a mediana.
 */
export function median(xs: readonly number[]): number {
  return percentile(xs, 50)
}

/**
 * Mediana dos p95 dos lotes — o estimador do gate K6 (D-14): imune a um lote
 * poluído por ruído isolado, sem "repetir até passar".
 * @param batches - um vetor de amostras por lote.
 * @returns a mediana dos p95.
 */
export function medianOfBatchP95(batches: readonly (readonly number[])[]): number {
  return median(batches.map(batch => percentile(batch, 95)))
}

/**
 * Mediana dos p95 de um campo dos lotes (açúcar para os testes).
 * @param batches - um vetor de amostras por lote.
 * @param pick - extrai o valor de interesse de cada amostra.
 * @returns a mediana dos p95.
 */
export function medianOfBatchP95Of<T>(batches: readonly (readonly T[])[], pick: (sample: T) => number): number {
  return medianOfBatchP95(batches.map(batch => batch.map(pick)))
}

/**
 * Descarta as `count` primeiras amostras (aquecimento de JIT/caches).
 * @param xs - amostras na ordem de execução.
 * @param count - quantas descartar (padrão 30).
 * @returns as amostras válidas.
 */
export function discardWarmup<T>(xs: readonly T[], count = 30): T[] {
  return xs.slice(count)
}

/** Um ponto para a regressão linear. */
export interface Point {
  /** Abscissa (ex.: índice da pergunta). */
  readonly x: number
  /** Ordenada (ex.: heap em bytes). */
  readonly y: number
}

/**
 * Inclinação de mínimos quadrados (`y` por unidade de `x`).
 *
 * @param points - pontos `(x, y)`.
 * @returns a inclinação; `0` quando há menos de dois pontos ou `x` constante.
 */
export function slope(points: readonly Point[]): number {
  const n = points.length
  if (n < 2) return 0
  let sumX = 0
  let sumY = 0
  let sumXY = 0
  let sumXX = 0
  for (const point of points) {
    sumX += point.x
    sumY += point.y
    sumXY += point.x * point.y
    sumXX += point.x * point.x
  }
  const denominator = n * sumXX - sumX * sumX
  if (denominator === 0) return 0
  return (n * sumXY - sumX * sumY) / denominator
}

/**
 * Formata um resumo em uma linha de tabela (ms com 3 casas).
 * @param summary - o resumo.
 * @returns a linha textual.
 */
export function formatSummary(summary: Summary): string {
  return `n=${summary.n} min=${summary.min.toFixed(3)} p50=${summary.p50.toFixed(3)} p95=${summary.p95.toFixed(3)} p99=${summary.p99.toFixed(3)} max=${summary.max.toFixed(3)} mean=${summary.mean.toFixed(3)} ms`
}

/**
 * Formata bytes em MiB com 3 casas.
 * @param bytes - valor em bytes.
 * @returns o texto em MiB.
 */
export function mib(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(3)} MiB`
}

/**
 * Versão em MiB de um valor em bytes.
 * @param bytes - valor em bytes.
 * @returns o valor em MiB.
 */
export function toMiB(bytes: number): number {
  return bytes / (1024 * 1024)
}
