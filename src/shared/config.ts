/**
 * Configuração do plugin (ROADMAP §5.4) — neutra: sem Node, sem DOM, sem
 * dependências. A F3-06 transforma isto num schema Cordis; F1-03/F1-07/F1-08
 * apenas LEEM `BtwConfig`. Chave desconhecida em qualquer nível é erro.
 */

/** Recursão de parcial profundo (sem funções/arrays na config). */
export type DeepPartial<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly unknown[]
    ? T
    : T extends object
      ? { readonly [K in keyof T]?: DeepPartial<T[K]> }
      : T

/** Preço em US$ por 1M de tokens. */
export interface BtwPrice {
  readonly hit: number
  readonly miss: number
  readonly out: number
}

/** Preços de uma rota `<provider>/<model>` (off-peak e, opcionalmente, peak). */
export interface BtwPricing {
  readonly offPeak: BtwPrice
  readonly peak?: BtwPrice
}

/** Overrides de preço por rota. */
export type BtwPricingOverride = Readonly<Record<string, BtwPricing>>

/** Modos de persistência do fio lateral (ADR-09). */
export const PERSISTENCE_MODES = ['memory', 'none', 'private-jsonl'] as const
/** Modo de persistência do fio lateral. */
export type PersistenceMode = (typeof PERSISTENCE_MODES)[number]

/** Política de `sessionId` na chamada lateral (ADR-04). */
export const SESSION_ID_POLICIES = ['omit', 'pass-and-exclude'] as const
/** Política de `sessionId` na chamada lateral. */
export type SessionIdPolicy = (typeof SESSION_ID_POLICIES)[number]

/**
 * Famílias de rota de provedor usadas pela política do pedido lateral
 * (F4-02/N7): `deepseek` = adaptador `dsh-llm-deepseek` (cache automático do
 * servidor); `pi-ai` = rotas Anthropic/OpenAI via `dsh-llm-pi-ai` (cache com
 * *breakpoints* da lib); `unknown` = pedido-espelho puro, sem otimizações.
 */
export const ROUTE_FAMILIES = ['deepseek', 'pi-ai', 'unknown'] as const
/** Família de rota de provedor (F4-02). */
export type RouteFamily = (typeof ROUTE_FAMILIES)[number]

/**
 * Política de `sessionId` nas rotas `pi-ai` (F4-02): `inherit` segue o mesmo
 * mapeamento de `sessionIdPolicy`; `omit`/`pass` são explícitos. `pass` na
 * OpenAI usa o id como `prompt_cache_key` (hipótese NÃO medida) e dispara o
 * `flush` *fail-closed* do `session-checkpoint-policy` (RC-07).
 */
export const PI_AI_SESSION_ID_POLICIES = ['inherit', 'omit', 'pass'] as const
/** Política de `sessionId` nas rotas `pi-ai` (F4-02). */
export type PiAiSessionIdPolicy = (typeof PI_AI_SESSION_ID_POLICIES)[number]

/**
 * Bloco `providerPolicy` da configuração (F4-02; N7/P1): tudo **desligado por
 * padrão** e aditivo — sem ele o pedido lateral continua o espelho do ADR-03.
 */
export interface BtwProviderPolicyConfig {
  /**
   * Opt-in EXPERIMENTAL do `tool_choice: none` via extensão de corpo DeepSeek.
   * Desligado por padrão: Q4 mediu o hit-rate cair de 99,63% para 50,0%.
   */
  readonly toolChoiceNone: boolean
  /** Política de `sessionId` nas rotas `pi-ai` (ver {@link PI_AI_SESSION_ID_POLICIES}). */
  readonly piAiSessionId: PiAiSessionIdPolicy
  /** Override explícito de família por id de provedor (vence a heurística). */
  readonly families: Readonly<Record<string, RouteFamily>>
  /** Teto de `maxTokens` por família (vence `model.maxTokens` naquela família). */
  readonly maxTokensByFamily: Readonly<Partial<Record<RouteFamily, number>>>
}

/** Enquadramento do sufixo lateral (ADR-06). */
export const SUFFIX_FRAMINGS = ['append', 'cut-to-assistant'] as const
/** Enquadramento do sufixo lateral. */
export type SuffixFraming = (typeof SUFFIX_FRAMINGS)[number]

/** Modo expandido do cartão (ADR-07; a F0-10 decide). */
export const EXPANDED_MODES = ['auto', 'sidebar', 'overlay'] as const
/** Modo expandido do cartão. */
export type ExpandedMode = (typeof EXPANDED_MODES)[number]

/** `delivery` da promoção a subagente (ADR-10). */
export const PROMOTION_DELIVERIES = ['parent', 'caller'] as const
/** `delivery` da promoção a subagente. */
export type PromotionDelivery = (typeof PROMOTION_DELIVERIES)[number]

/** Configuração completa do plugin (tudo `readonly`). */
export interface BtwConfig {
  readonly enabled: boolean
  readonly persistence: PersistenceMode
  readonly privateJsonl: {
    readonly ttlDays: number
    readonly maxRecords: number
  }
  readonly history: {
    readonly maxExchanges: number
  }
  readonly limits: {
    readonly maxQuestionChars: number
    readonly maxAnswerBytes: number
    readonly maxActivePerSession: number
    readonly maxActiveGlobal: number
    readonly watchdogMs: number
  }
  /**
   * Relógio de resiliência do `/btw` (F4-03): aviso de silêncio do provedor e
   * teto do 1.º chunk. NÃO substitui o *idle timeout* do adaptador (DeepSeek
   * 300 s; `profile.streamIdleTimeoutMs` no pi-ai) — ele é da linha do provedor
   * e é ZERADO pelos comentários keep-alive do SSE; o watchdog global
   * (`limits.watchdogMs`, 10 min) continua o teto absoluto.
   */
  readonly resilience: {
    /** 1.º aviso de `waiting` quando o provedor fica em silêncio (ms, ≥ 1000). */
    readonly stalledNoticeMs: number
    /** Repetição do aviso de `waiting` (ms, ≥ 1000). */
    readonly stalledRepeatMs: number
    /** Teto do silêncio até o 1.º chunk de conteúdo (ms; `0` desliga; ≥ 5000). */
    readonly firstChunkTimeoutMs: number
  }
  readonly model: {
    readonly sideEffort: string
    readonly maxTokens: number
  }
  readonly providerPolicy: BtwProviderPolicyConfig
  readonly sessionIdPolicy: SessionIdPolicy
  readonly suffixFraming: SuffixFraming
  readonly expanded: ExpandedMode
  readonly promotion: {
    readonly enabled: boolean
    readonly delivery: PromotionDelivery
  }
  readonly fallbackCommand: {
    readonly enabled: boolean
    readonly name: string
    readonly maxResultChars: number
    readonly showUsage: boolean
  }
  readonly allowSubagentSessions: boolean
  readonly cost: {
    readonly show: boolean
    readonly pricingOverride?: BtwPricingOverride
  }
}

/** Um problema de configuração (caminho exato + explicação). */
export interface BtwConfigProblem {
  readonly path: string
  readonly message: string
}

/** Erro de configuração com TODOS os problemas acumulados. */
export class BtwConfigError extends Error {
  readonly problems: readonly BtwConfigProblem[]

  constructor(problems: readonly BtwConfigProblem[]) {
    super(
      problems
        .map(problem => `Erro: ${problem.path || 'config'} ${problem.message} — Solução: corrija o valor`)
        .join('\n'),
    )
    this.name = 'BtwConfigError'
    this.problems = problems
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key])
    Object.freeze(value)
  }
  return value
}

/**
 * Padrões do ROADMAP §5.4 (congelados em profundidade). `model.maxTokens` =
 * **1536** pelo ADR-03/F0-GATE (menor degrau 5/5 `stop` da F0-09 × 1,5).
 */
export const DEFAULT_BTW_CONFIG: BtwConfig = deepFreeze({
  enabled: true,
  persistence: 'memory',
  privateJsonl: { ttlDays: 7, maxRecords: 500 },
  history: { maxExchanges: 20 },
  limits: {
    maxQuestionChars: 8000,
    maxAnswerBytes: 262144,
    maxActivePerSession: 1,
    maxActiveGlobal: 4,
    watchdogMs: 600000,
  },
  resilience: {
    stalledNoticeMs: 8000,
    stalledRepeatMs: 10000,
    firstChunkTimeoutMs: 180000,
  },
  model: { sideEffort: 'inherit', maxTokens: 1536 },
  providerPolicy: {
    toolChoiceNone: false,
    piAiSessionId: 'inherit',
    families: {},
    maxTokensByFamily: {},
  },
  sessionIdPolicy: 'omit',
  suffixFraming: 'append',
  expanded: 'auto',
  promotion: { enabled: true, delivery: 'parent' },
  fallbackCommand: { enabled: false, name: 'btw', maxResultChars: 4000, showUsage: false },
  allowSubagentSessions: false,
  cost: { show: true },
})

/**
 * Faixas dos inteiros da config (`ROADMAP` §5.4), indexadas pelo caminho com
 * pontos. É a fonte ÚNICA das faixas: `resolveConfig` valida por ela e o schema
 * Cordis (`src/host/config.ts`, F3-06) monta `.min()/.max()` da MESMA tabela —
 * nenhum limite é digitado duas vezes.
 */
export const BTW_CONFIG_RANGES: Readonly<Record<string, readonly [number, number]>> = {
  'privateJsonl.ttlDays': [1, 365],
  'privateJsonl.maxRecords': [1, 100000],
  'history.maxExchanges': [1, 100],
  'limits.maxQuestionChars': [1, 100000],
  'limits.maxAnswerBytes': [1024, 16777216],
  'limits.maxActivePerSession': [1, 16],
  'limits.maxActiveGlobal': [1, 64],
  'limits.watchdogMs': [1000, 3600000],
  'resilience.stalledNoticeMs': [1000, 600000],
  'resilience.stalledRepeatMs': [1000, 600000],
  // Faixa do schema: `0` desliga; o piso efetivo (≥ 5000) e o teto
  // (`limits.watchdogMs`; no máximo 10 min) são validação cruzada em
  // `validateConfig` (`BTW_CONFIG_RANGES` é a fonte única do schema Cordis,
  // que aceita 1..4999 e 0..600000).
  'resilience.firstChunkTimeoutMs': [0, 600000],
  'model.maxTokens': [16, 1000000],
  'fallbackCommand.maxResultChars': [200, 100000],
}

/**
 * `model.sideEffort`: `'inherit'` ou um identificador de esforço de raciocínio.
 * Fonte ÚNICA (usada por `resolveConfig` e pelo `pattern` do schema da F3-06).
 */
export const BTW_SIDE_EFFORT_PATTERN = /^[a-z][a-z0-9-]{0,31}$/

/**
 * `fallbackCommand.name`: o MESMO padrão que o `CommandRuntime` do DSH exige
 * (`/^[a-z][a-z0-9_-]*$/`). Fonte ÚNICA (usada por `resolveConfig` e pelo
 * `pattern` do schema Cordis da F3-06).
 */
export const BTW_FALLBACK_NAME_PATTERN = /^[a-z][a-z0-9_-]*$/

const ENUMS: Readonly<Record<string, readonly string[]>> = {
  persistence: PERSISTENCE_MODES,
  'providerPolicy.piAiSessionId': PI_AI_SESSION_ID_POLICIES,
  sessionIdPolicy: SESSION_ID_POLICIES,
  suffixFraming: SUFFIX_FRAMINGS,
  expanded: EXPANDED_MODES,
  'promotion.delivery': PROMOTION_DELIVERIES,
}

const BOOLEANS = [
  'enabled',
  'promotion.enabled',
  'fallbackCommand.enabled',
  'fallbackCommand.showUsage',
  'allowSubagentSessions',
  'cost.show',
  'providerPolicy.toolChoiceNone',
]

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Um nó da árvore de defaults, só para tipagem do merge. */
type ConfigNode = Record<string, unknown>

/**
 * Faz o merge profundo dos defaults com o parcial, acumulando unknown keys e
 * valores de tipo errado. `undefined` = ausente (mantém o default).
 */
function merge(
  defaults: ConfigNode,
  partial: Record<string, unknown>,
  path: string,
  problems: BtwConfigProblem[],
): ConfigNode {
  const output: ConfigNode = {}
  for (const key of Object.keys(defaults)) {
    const defaultValue = defaults[key]
    const value = partial[key]
    const childPath = path === '' ? key : `${path}.${key}`
    if (isPlainObject(defaultValue)) {
      if (value === undefined) {
        output[key] = merge(defaultValue, {}, childPath, problems)
      } else if (!isPlainObject(value)) {
        problems.push({ path: childPath, message: 'deve ser um objeto' })
        output[key] = merge(defaultValue, {}, childPath, problems)
      } else {
        output[key] = merge(defaultValue, value, childPath, problems)
      }
    } else {
      output[key] = value === undefined ? defaultValue : value
    }
  }
  for (const key of Object.keys(partial)) {
    if (!Object.hasOwn(defaults, key)) {
      const childPath = path === '' ? key : `${path}.${key}`
      const valid = Object.keys(defaults).sort().join(', ')
      problems.push({ path: childPath, message: `é chave desconhecida (válidas: ${valid})` })
    }
  }
  return output
}

function look(target: ConfigNode, path: string): unknown {
  let current: unknown = target
  for (const part of path.split('.')) {
    if (!isPlainObject(current)) return undefined
    current = current[part]
  }
  return current
}

function validatePrice(value: unknown, path: string, problems: BtwConfigProblem[]): void {
  if (!isPlainObject(value)) {
    problems.push({ path, message: 'deve ser um objeto { hit, miss, out }' })
    return
  }
  const valid = ['hit', 'miss', 'out']
  for (const key of valid) {
    const price = value[key]
    if (!isFiniteNumber(price) || price < 0) {
      problems.push({ path: `${path}.${key}`, message: 'deve ser um número finito >= 0 (US$ por 1M de tokens)' })
    }
  }
  for (const key of Object.keys(value)) {
    if (!valid.includes(key)) problems.push({ path: `${path}.${key}`, message: 'é chave desconhecida (válidas: hit, miss, out)' })
  }
}

function validatePricingOverride(value: unknown, problems: BtwConfigProblem[]): void {
  if (value === undefined) return
  const path = 'cost.pricingOverride'
  if (!isPlainObject(value)) {
    problems.push({ path, message: 'deve ser um objeto <provider>/<model> -> { offPeak, peak? }' })
    return
  }
  for (const route of Object.keys(value)) {
    const pricing = value[route]
    const routePath = `${path}.${route}`
    if (!isPlainObject(pricing)) {
      problems.push({ path: routePath, message: 'deve ser um objeto { offPeak, peak? }' })
      continue
    }
    if (pricing['offPeak'] === undefined) problems.push({ path: `${routePath}.offPeak`, message: 'é obrigatório' })
    else validatePrice(pricing['offPeak'], `${routePath}.offPeak`, problems)
    if (pricing['peak'] !== undefined) validatePrice(pricing['peak'], `${routePath}.peak`, problems)
    for (const key of Object.keys(pricing)) {
      if (!['offPeak', 'peak'].includes(key)) {
        problems.push({ path: `${routePath}.${key}`, message: 'é chave desconhecida (válidas: offPeak, peak)' })
      }
    }
  }
}

/** Lê `providerPolicy.families` do parcial (chaves dinâmicas, validadas aqui). */
function validateProviderFamilies(value: unknown, problems: BtwConfigProblem[]): void {
  const path = 'providerPolicy.families'
  if (value === undefined) return
  if (!isPlainObject(value)) {
    problems.push({ path, message: `deve ser um objeto <provider> -> um de ${ROUTE_FAMILIES.join(' | ')}` })
    return
  }
  for (const provider of Object.keys(value)) {
    if (provider.trim() === '' || provider.length > 128) {
      problems.push({ path, message: `o provedor ${JSON.stringify(provider)} deve ser um id não vazio de até 128 caracteres` })
      continue
    }
    const family = value[provider]
    if (typeof family !== 'string' || !(ROUTE_FAMILIES as readonly string[]).includes(family)) {
      problems.push({ path: `${path}.${provider}`, message: `deve ser um de ${ROUTE_FAMILIES.join(' | ')}` })
    }
  }
}

/** Lê `providerPolicy.maxTokensByFamily` do parcial (chaves = famílias fechadas). */
function validateMaxTokensByFamily(value: unknown, problems: BtwConfigProblem[]): void {
  const path = 'providerPolicy.maxTokensByFamily'
  if (value === undefined) return
  if (!isPlainObject(value)) {
    problems.push({ path, message: `deve ser um objeto <família> -> inteiro (famílias: ${ROUTE_FAMILIES.join(' | ')})` })
    return
  }
  const [min, max] = BTW_CONFIG_RANGES['model.maxTokens'] as readonly [number, number]
  for (const family of Object.keys(value)) {
    if (!(ROUTE_FAMILIES as readonly string[]).includes(family)) {
      problems.push({ path: `${path}.${family}`, message: `é família desconhecida (válidas: ${ROUTE_FAMILIES.join(', ')})` })
      continue
    }
    const limit = value[family]
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < min || limit > max) {
      problems.push({ path: `${path}.${family}`, message: `deve ser um inteiro entre ${min} e ${max}` })
    }
  }
}

/** Clona `providerPolicy.families` (vazio quando ausente) e o congela. */
function cloneProviderFamilies(value: unknown): Readonly<Record<string, RouteFamily>> {
  const clone: Record<string, RouteFamily> = {}
  if (isPlainObject(value)) {
    for (const provider of Object.keys(value)) clone[provider] = value[provider] as RouteFamily
  }
  return deepFreeze(clone)
}

/** Clona `providerPolicy.maxTokensByFamily` (vazio quando ausente) e o congela. */
function cloneMaxTokensByFamily(value: unknown): Readonly<Partial<Record<RouteFamily, number>>> {
  const clone: Partial<Record<RouteFamily, number>> = {}
  if (isPlainObject(value)) {
    for (const family of ROUTE_FAMILIES) {
      const limit = value[family]
      if (typeof limit === 'number') clone[family] = limit
    }
  }
  return deepFreeze(clone)
}

/**
 * Valida o objeto já mesclado (tipos, enums, faixas, cross-field e preços).
 * @param config - objeto mesclado com os defaults.
 * @param problems - acumulador de problemas.
 * @param explicit - quais campos o parcial DEFINIU (a checagem
 *   `resilience.firstChunkTimeoutMs <= limits.watchdogMs` só vale para um valor
 *   explícito: baixar só o watchdog não invalida o default de 180 s, que
 *   simplesmente cede ao watchdog menor em runtime).
 */
function validateConfig(
  config: ConfigNode,
  problems: BtwConfigProblem[],
  explicit: { readonly firstChunkTimeoutMs: boolean },
): void {
  for (const path of BOOLEANS) {
    if (typeof look(config, path) !== 'boolean') problems.push({ path, message: 'deve ser booleano' })
  }
  for (const [path, allowed] of Object.entries(ENUMS)) {
    const value = look(config, path)
    if (typeof value !== 'string' || !allowed.includes(value)) {
      problems.push({ path, message: `deve ser um de ${allowed.join(' | ')}` })
    }
  }
  for (const [path, [min, max]] of Object.entries(BTW_CONFIG_RANGES)) {
    const value = look(config, path)
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
      problems.push({ path, message: `deve ser um inteiro entre ${min} e ${max}` })
    }
  }
  const sideEffort = look(config, 'model.sideEffort')
  if (typeof sideEffort !== 'string' || !(sideEffort === 'inherit' || BTW_SIDE_EFFORT_PATTERN.test(sideEffort))) {
    problems.push({ path: 'model.sideEffort', message: "deve ser 'inherit' ou casar /^[a-z][a-z0-9-]{0,31}$/" })
  }
  const fallbackName = look(config, 'fallbackCommand.name')
  if (typeof fallbackName !== 'string' || !BTW_FALLBACK_NAME_PATTERN.test(fallbackName)) {
    problems.push({ path: 'fallbackCommand.name', message: 'deve casar /^[a-z][a-z0-9_-]*$/' })
  }
  const perSession = look(config, 'limits.maxActivePerSession')
  const global = look(config, 'limits.maxActiveGlobal')
  if (isFiniteNumber(perSession) && isFiniteNumber(global) && perSession > global) {
    problems.push({ path: 'limits.maxActivePerSession', message: 'deve ser <= limits.maxActiveGlobal' })
  }
  const firstChunkTimeoutMs = look(config, 'resilience.firstChunkTimeoutMs')
  const watchdogMs = look(config, 'limits.watchdogMs')
  if (isFiniteNumber(firstChunkTimeoutMs)) {
    if (firstChunkTimeoutMs !== 0 && firstChunkTimeoutMs < 5000) {
      problems.push({ path: 'resilience.firstChunkTimeoutMs', message: 'deve ser 0 (desligado) ou >= 5000' })
    } else if (explicit.firstChunkTimeoutMs && firstChunkTimeoutMs !== 0
      && isFiniteNumber(watchdogMs) && firstChunkTimeoutMs > watchdogMs) {
      problems.push({ path: 'resilience.firstChunkTimeoutMs', message: 'deve ser <= limits.watchdogMs' })
    }
  }
}

function clonePricingOverride(value: unknown): BtwPricingOverride | undefined {
  if (!isPlainObject(value)) return undefined
  const clone: Record<string, BtwPricing> = {}
  for (const route of Object.keys(value)) {
    const pricing = value[route] as Record<string, unknown>
    const offPeak = pricing['offPeak'] as Record<string, number>
    const entry: { offPeak: BtwPrice; peak?: BtwPrice } = {
      offPeak: { hit: offPeak['hit'] as number, miss: offPeak['miss'] as number, out: offPeak['out'] as number },
    }
    const peak = pricing['peak'] as Record<string, number> | undefined
    if (peak !== undefined) {
      entry.peak = { hit: peak['hit'] as number, miss: peak['miss'] as number, out: peak['out'] as number }
    }
    clone[route] = entry
  }
  return deepFreeze(clone)
}

/**
 * Resolve a configuração: merge profundo com `DEFAULT_BTW_CONFIG`, validação
 * estrita (sem chaves desconhecidas) e resultado NOVO e congelado em
 * profundidade. Lança `BtwConfigError` com todos os problemas.
 */
export function resolveConfig(partial?: DeepPartial<BtwConfig>): BtwConfig {
  const problems: BtwConfigProblem[] = []
  const defaults = DEFAULT_BTW_CONFIG as unknown as ConfigNode
  let merged: ConfigNode
  /** Chaves dinâmicas de `providerPolicy` extraídas antes do merge (como `pricingOverride`). */
  let providerFamiliesRaw: unknown
  let providerMaxTokensRaw: unknown
  if (partial === undefined) {
    merged = merge(defaults, {}, '', problems)
  } else if (!isPlainObject(partial)) {
    problems.push({ path: 'config', message: 'deve ser um objeto de configuração' })
    merged = merge(defaults, {}, '', problems)
  } else {
    const partialObject = { ...(partial as Record<string, unknown>) }
    let pricingOverrideRaw: unknown
    const costPartial = partialObject['cost']
    if (isPlainObject(costPartial)) {
      const costRest: Record<string, unknown> = {}
      for (const key of Object.keys(costPartial)) {
        if (key === 'show') {
          costRest[key] = costPartial[key]
        } else if (key === 'pricingOverride') {
          pricingOverrideRaw = costPartial[key]
        } else {
          problems.push({ path: `cost.${key}`, message: 'é chave desconhecida (válidas: show, pricingOverride)' })
        }
      }
      partialObject['cost'] = costRest
    }
    const providerPolicyPartial = partialObject['providerPolicy']
    if (isPlainObject(providerPolicyPartial)) {
      const providerRest: Record<string, unknown> = {}
      for (const key of Object.keys(providerPolicyPartial)) {
        if (key === 'toolChoiceNone' || key === 'piAiSessionId') {
          providerRest[key] = providerPolicyPartial[key]
        } else if (key === 'families') {
          providerFamiliesRaw = providerPolicyPartial[key]
        } else if (key === 'maxTokensByFamily') {
          providerMaxTokensRaw = providerPolicyPartial[key]
        } else {
          problems.push({
            path: `providerPolicy.${key}`,
            message: 'é chave desconhecida (válidas: toolChoiceNone, piAiSessionId, families, maxTokensByFamily)',
          })
        }
      }
      partialObject['providerPolicy'] = providerRest
    }
    merged = merge(defaults, partialObject, '', problems)
    validatePricingOverride(pricingOverrideRaw, problems)
  }
  const config = merged as unknown as BtwConfig
  // "Explícito" = diferente do default: um perfil que só BAIXA o watchdog
  // (mantendo o default de 180 s de `firstChunkTimeoutMs`) continua válido — o
  // watchdog é o teto absoluto em runtime e aborta antes. Já um valor
  // customizado precisa CABER no watchdog vigente.
  const resilienceNode = merged['resilience']
  const explicitFirstChunkTimeout = isPlainObject(resilienceNode)
    && resilienceNode['firstChunkTimeoutMs'] !== DEFAULT_BTW_CONFIG.resilience.firstChunkTimeoutMs
  validateConfig(merged, problems, { firstChunkTimeoutMs: explicitFirstChunkTimeout })
  validateProviderFamilies(providerFamiliesRaw, problems)
  validateMaxTokensByFamily(providerMaxTokensRaw, problems)
  if (problems.length > 0) throw new BtwConfigError(problems)

  const pricingOverride = clonePricingOverride(
    isPlainObject(partial) && isPlainObject((partial as Record<string, unknown>)['cost'])
      ? ((partial as Record<string, Record<string, unknown>>)['cost'] as Record<string, unknown>)['pricingOverride']
      : undefined,
  )
  const providerFamilies = cloneProviderFamilies(providerFamiliesRaw)
  const providerMaxTokensByFamily = cloneMaxTokensByFamily(providerMaxTokensRaw)
  const result: BtwConfig = {
    enabled: config.enabled,
    persistence: config.persistence,
    privateJsonl: { ...config.privateJsonl },
    history: { ...config.history },
    limits: { ...config.limits },
    resilience: { ...config.resilience },
    model: { ...config.model },
    providerPolicy: {
      toolChoiceNone: config.providerPolicy.toolChoiceNone,
      piAiSessionId: config.providerPolicy.piAiSessionId,
      families: providerFamilies,
      maxTokensByFamily: providerMaxTokensByFamily,
    },
    sessionIdPolicy: config.sessionIdPolicy,
    suffixFraming: config.suffixFraming,
    expanded: config.expanded,
    promotion: { ...config.promotion },
    fallbackCommand: { ...config.fallbackCommand },
    allowSubagentSessions: config.allowSubagentSessions,
    cost: pricingOverride === undefined ? { show: config.cost.show } : { show: config.cost.show, pricingOverride },
  }
  return deepFreeze(result)
}
