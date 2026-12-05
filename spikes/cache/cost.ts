/**
 * Modelo de custo do spike F0-09 (ROADMAP §3.6/§7.9).
 *
 * Reutiliza a tabela de preços e as funções PURAS já aceites em `src/host/cost.ts`
 * (F1-05) — este módulo acrescenta o que o spike precisa: `costUsd(usage, model, at)`
 * (US$/chamada, nunca `null` para rota conhecida), o pior caso pré-chamada do
 * `ledger.guard` e o hit-rate da métrica de cache.
 *
 * `hit-rate = cacheRead / (input + cacheRead + cacheWrite)`; denominador 0 ⇒ `null`.
 * Contagens do `TokenUsage` do DSH são DISJUNTAS (RC-04).
 */

import { estimateCost, hitRatio, isPeak, priceFor } from '../../src/host/cost.ts'
import type { UsageLike } from '../../src/host/cost.ts'

export { hitRatio, isPeak, priceFor }

/** Modelo principal do spike (Q11 confirma o ID aceite; §6.5). */
export const DEFAULT_MODEL = 'deepseek-flash'

/**
 * Custo em US$ de um `usage` real na rota e no instante dados.
 * Rota desconhecida é erro de programação (nunca preço inventado).
 */
export function costUsd(usage: UsageLike, model: string, at: Date | number): number {
  const value = estimateCost(usage, { model }, at)
  if (value === null) throw new Error(`cost: no price for model "${model}"`)
  return value
}

/**
 * Pior caso de UMA chamada antes do despacho (para o `guard` do ledger):
 * todo o prefixo como `cache miss` de PICO + `maxTokens` de saída de PICO.
 * É deliberadamente conservador: o teto nunca é excedido por subestimação.
 * @param prefixTokens tokens que o pedido leva antes do sufixo
 * @param maxTokens teto de saída do pedido
 */
export function worstCaseUsd(prefixTokens: number, maxTokens: number, model: string): number {
  const entry = priceFor({ model })
  if (entry === null) throw new Error(`cost: no price for model "${model}"`)
  return (prefixTokens * entry.peak.miss + maxTokens * entry.peak.out) / 1_000_000
}

/**
 * Custo nominal (pior caso, sem cache) de um pedido de `inTokens` de entrada e
 * `outTokens` de saída na tarifa indicada.
 */
export function nominalUsd(inTokens: number, outTokens: number, model: string, peak: boolean): number {
  const entry = priceFor({ model })
  if (entry === null) throw new Error(`cost: no price for model "${model}"`)
  const price = peak ? entry.peak : entry.offPeak
  return (inTokens * price.miss + outTokens * price.out) / 1_000_000
}

/** Preço unitário (US$ por 1M) da rota na tarifa indicada. */
export function unitPrice(model: string, peak: boolean): { hit: number; miss: number; out: number } {
  const entry = priceFor({ model })
  if (entry === null) throw new Error(`cost: no price for model "${model}"`)
  const price = peak ? entry.peak : entry.offPeak
  return { hit: price.hit, miss: price.miss, out: price.out }
}
