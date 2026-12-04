/**
 * Catálogo/preços do OpenRouter (público) para a rota real da F0-09.
 *
 * O modelo `deepseek/deepseek-v4.1-flash` é servido por muitos provedores
 * terceiros, com preços e cache diferentes. Guardamos os preços do provedor
 * escolhido (pin) para `--dry-run`/guard; o custo REAL vem sempre de
 * `usage.cost` de cada resposta (é esse que entra no ledger).
 *
 * Os preços são dados públicos (GET /models); não há segredos neste ficheiro.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { OPENROUTER_BASE_URL, fetchJson } from './http.ts'

/** Preço por token de um provedor (US$). */
export interface ProviderPricing {
  readonly prompt: number
  readonly completion: number
  readonly cacheRead: number
}

/** Preço de um modelo no catálogo base. */
export interface ModelPricing {
  readonly provider: string
  readonly model: string
  readonly contextLength: number
  readonly pricing: ProviderPricing
}

/** Catálogo reduzido ao que o spike usa. */
export interface Catalog {
  readonly fetchedAt: string
  readonly model: string
  readonly basePricing?: ProviderPricing
  readonly endpoints: readonly ModelPricing[]
}

/** Converte o preço em string por token do OpenRouter para número. */
function price(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? '0'))
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

/** Extrai preço do formato do catálogo. */
function pricingOf(raw: any): ProviderPricing {
  return {
    prompt: price(raw?.prompt),
    completion: price(raw?.completion),
    cacheRead: price(raw?.input_cache_read ?? raw?.input_cache_write ?? 0),
  }
}

/** Busca o catálogo (modelo + endpoints por provedor). */
export async function fetchCatalog(model: string): Promise<Catalog> {
  const models = await fetchJson(`${OPENROUTER_BASE_URL}/models`)
  const entry = Array.isArray(models?.data) ? models.data.find((candidate: any) => candidate?.id === model) : undefined
  const encodedModel = model.split('/').map(part => encodeURIComponent(part)).join('/')
  const endpoints = await fetchJson(`${OPENROUTER_BASE_URL}/models/${encodedModel}/endpoints`)
  const data = endpoints?.data ?? endpoints
  const list = Array.isArray(data?.endpoints) ? data.endpoints : []
  return {
    fetchedAt: new Date().toISOString(),
    model,
    ...entry === undefined ? {} : { basePricing: pricingOf(entry.pricing) },
    endpoints: list.map((endpoint: any) => ({
      provider: String(endpoint?.provider_name ?? 'unknown'),
      model: String(endpoint?.name ?? data?.id ?? model),
      contextLength: Number(endpoint?.context_length ?? 0),
      pricing: pricingOf(endpoint?.pricing),
    })),
  }
}

/** Persiste o catálogo em `results/openrouter-catalog.json` (público). */
export function saveCatalog(stateDir: string, catalog: Catalog): string {
  const file = join(stateDir, 'results', 'openrouter-catalog.json')
  writeFileSync(file, `${JSON.stringify(catalog, null, 2)}\n`, { mode: 0o600 })
  return file
}

/** Lê o catálogo persistido, se existir. */
export function readCatalog(stateDir: string): Catalog | undefined {
  const file = join(stateDir, 'results', 'openrouter-catalog.json')
  if (!existsSync(file)) return undefined
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined }
}

/** Provedores que servem `tools`/`tool_choice` e cobram cache à parte. */
export function toolCapableProviders(catalog: Catalog): string[] {
  // O catálogo reduzido não guarda `supported_parameters`; a lista vem do
  // probe (todos os endpoints do OpenRouter para este modelo suportam tools),
  // e o probe valida com uma chamada real. Devolvemos nomes únicos.
  return [...new Set(catalog.endpoints.map(endpoint => endpoint.provider))]
}

/** Preço de um provedor (ou o base do modelo se o provedor não aparecer). */
export function pricingFor(catalog: Catalog, provider: string | undefined): ProviderPricing {
  if (provider !== undefined) {
    const match = catalog.endpoints.find(endpoint => endpoint.provider === provider)
    if (match !== undefined) return match.pricing
  }
  return catalog.basePricing ?? { prompt: 0, completion: 0, cacheRead: 0 }
}
