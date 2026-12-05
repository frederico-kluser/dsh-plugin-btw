/**
 * Configuração do `/btw` como **schema Cordis** (ROADMAP F3-06, PASSO 1/2;
 * §5.4; ADR-11/ADR-14; requisitos N1/N9) — o Plano A: `@deepseek-ai/schemastery`
 * (MIT, © Shigma) **empacotado** em `lib/index.js` para que o Loader do DSH
 * reconheça o schema por *duck-typing* (`Symbol.for('schemastery')` e
 * `Symbol.for('cosmokit.volatile.write')`) mesmo sendo uma 2.ª cópia do módulo.
 *
 * - {@link BtwConfigSchema} é o `static Config` da classe de serviço: defaults,
 *   faixas e enums vêm de `src/shared/config.ts` (F0-04) — **nenhum default nem
 *   limite é duplicado** aqui;
 * - os campos marcados `volatile` chegam ao construtor como `Volatile<T>` e o
 *   Loader os atualiza **sem remontar** o plugin; {@link createConfigReader} lê
 *   um snapshot por operação e revalida só quando alguma referência muda;
 * - a validação cruzada (`limits.maxActivePerSession <= maxActiveGlobal`) e a
 *   rejeição de **chave desconhecida** ficam onde sempre estiveram:
 *   `resolveConfig` (o schema deixa as chaves extras passarem de propósito).
 *
 * **Código vendorizado** (`vendor/schemastery` + `vendor/cosmokit`, MIT ©
 * Shigma): cópias VERBATIM do build do checkout, **commitadas** e importadas por
 * caminho relativo. Assim este módulo NÃO importa valor de `@deepseek-ai/*`
 * (ADR-11/R16 intactos) e o `build`/`check:lib` do CI rodam **sem** o checkout do
 * DSH; o bundle de `lib/index.js` continua embutindo o schema e o Loader o
 * reconhece pelos símbolos globais. A atribuição está em `vendor/README.md` e em
 * `THIRD_PARTY_NOTICES.md`.
 */

import z from '../../vendor/schemastery/index.mjs'
import type { Volatile } from '@deepseek-ai/cordis'
import {
  BTW_CONFIG_RANGES,
  BTW_FALLBACK_NAME_PATTERN,
  BTW_SIDE_EFFORT_PATTERN,
  DEFAULT_BTW_CONFIG,
  EXPANDED_MODES,
  PI_AI_SESSION_ID_POLICIES,
  PERSISTENCE_MODES,
  PROMOTION_DELIVERIES,
  ROUTE_FAMILIES,
  SESSION_ID_POLICIES,
  SUFFIX_FRAMINGS,
  resolveConfig,
  BtwConfigError,
  type BtwConfig,
  type BtwProviderPolicyConfig,
  type BtwPricingOverride,
  type DeepPartial,
  type ExpandedMode,
  type PersistenceMode,
  type PromotionDelivery,
  type SessionIdPolicy,
  type SuffixFraming,
} from '../shared/config.ts'

/**
 * Valores RECEBIDOS pelo construtor quando a config vem do Loader: os campos
 * `volatile` chegam como referências estáveis (`Volatile<T>`, `get()` devolve o
 * snapshot imutável atual); os demais são valores planos já validados. Um
 * construtor direto (testes) pode passar um `DeepPartial<BtwConfig>` plano.
 */
export interface BtwPluginConfig {
  readonly enabled: Volatile<boolean>
  readonly persistence: PersistenceMode
  readonly privateJsonl: {
    readonly ttlDays: number
    readonly maxRecords: number
  }
  readonly history: Volatile<{
    readonly maxExchanges: number
  }>
  readonly limits: Volatile<{
    readonly maxQuestionChars: number
    readonly maxAnswerBytes: number
    readonly maxActivePerSession: number
    readonly maxActiveGlobal: number
    readonly watchdogMs: number
  }>
  readonly resilience: Volatile<{
    readonly stalledNoticeMs: number
    readonly stalledRepeatMs: number
    readonly firstChunkTimeoutMs: number
  }>
  readonly model: Volatile<{
    readonly sideEffort: string
    readonly maxTokens: number
  }>
  readonly providerPolicy: BtwProviderPolicyConfig
  readonly sessionIdPolicy: SessionIdPolicy
  readonly suffixFraming: Volatile<SuffixFraming>
  readonly expanded: Volatile<ExpandedMode>
  readonly promotion: Volatile<{
    readonly enabled: boolean
    readonly delivery: PromotionDelivery
  }>
  readonly fallbackCommand: {
    readonly enabled: boolean
    readonly name: string
    readonly maxResultChars: number
    readonly showUsage: boolean
  }
  readonly allowSubagentSessions: Volatile<boolean>
  readonly cost: Volatile<{
    readonly show: boolean
    readonly pricingOverride?: BtwPricingOverride
  }>
}

/** Faixa `[min, max]` da tabela §5.4 (mesma usada por `resolveConfig`). */
function range(path: string): readonly [number, number] {
  const bounds = BTW_CONFIG_RANGES[path]
  if (bounds === undefined) throw new Error(`dsh-btw-sidecar: faixa ausente para ${path} em BTW_CONFIG_RANGES`)
  return bounds
}

/** Inteiro com a faixa da tabela §5.4 e `step(1)` (rejeita fração no schema). */
function integer(path: string) {
  const [min, max] = range(path)
  return z.number().min(min).max(max).step(1)
}

/** União fechada de constantes (mesmo formato do DSH: `z.union([z.const(…)])`). */
function choice<T extends string>(values: readonly T[], fallback: T) {
  return z.union(values.map(value => z.const(value))).default(fallback)
}

/** Preço de uma rota em US$ por 1M de tokens (`hit`, `miss`, `out` ≥ 0). */
const priceSchema = z.object({
  hit: z.number().min(0).description('USD per 1M cached input tokens.'),
  miss: z.number().min(0).description('USD per 1M uncached input tokens.'),
  out: z.number().min(0).description('USD per 1M output tokens.'),
})

/** Preço de uma rota: `offPeak` obrigatório, `peak` opcional (omitido = off-peak). */
const pricingSchema = z.object({
  offPeak: priceSchema.required().description('Price charged outside peak hours.'),
  // `.extra('default', undefined)` desliga o `{}` implícito do `z.object`: sem
  // isso o `peak` ausente validaria o default e exigiria as 3 chaves do preço.
  peak: priceSchema.extra('default', undefined).description('Optional price charged during peak hours; omitted means the off-peak price.'),
})

/**
 * Schema Cordis da configuração (`static Config` do serviço). Ordem dos
 * modificadores: tipo → faixas → `.default()` (sempre da tabela §5.4) →
 * `.description()` (inglês: aparece nos formulários) → `.volatile()`.
 *
 * Voláteis: `enabled`, `history`, `limits`, `resilience`, `model`,
 * `suffixFraming`, `expanded`, `promotion`, `allowSubagentSessions`, `cost` —
 * são lidos a cada operação. Ordinários (`persistence`, `privateJsonl`,
 * `sessionIdPolicy`, `fallbackCommand`) exigem remontagem e são registrados no
 * construtor.
 */
export const BtwConfigSchema = z.object({
  enabled: z.boolean()
    .default(DEFAULT_BTW_CONFIG.enabled)
    .description('Enable or disable the /btw side-question service without uninstalling the plugin.')
    .volatile(),
  persistence: choice(PERSISTENCE_MODES, DEFAULT_BTW_CONFIG.persistence)
    .description('Where side-thread exchanges live: memory (default), none, or private-jsonl (opt-in disk copy).'),
  privateJsonl: z.object({
    ttlDays: integer('privateJsonl.ttlDays')
      .default(DEFAULT_BTW_CONFIG.privateJsonl.ttlDays)
      .description('Retention in days for the opt-in private-jsonl store.'),
    maxRecords: integer('privateJsonl.maxRecords')
      .default(DEFAULT_BTW_CONFIG.privateJsonl.maxRecords)
      .description('Maximum records kept in the opt-in private-jsonl store.'),
  }).description('Settings used only when persistence is private-jsonl.'),
  history: z.object({
    maxExchanges: integer('history.maxExchanges')
      .default(DEFAULT_BTW_CONFIG.history.maxExchanges)
      .description('How many side exchanges the per-session ring keeps for follow-ups.'),
  }).description('Side-thread history window kept per session.').volatile(),
  limits: z.object({
    maxQuestionChars: integer('limits.maxQuestionChars')
      .default(DEFAULT_BTW_CONFIG.limits.maxQuestionChars)
      .description('Maximum characters accepted in one side question.'),
    maxAnswerBytes: integer('limits.maxAnswerBytes')
      .default(DEFAULT_BTW_CONFIG.limits.maxAnswerBytes)
      .description('Maximum UTF-8 bytes of a streamed side answer before it is cut.'),
    maxActivePerSession: integer('limits.maxActivePerSession')
      .default(DEFAULT_BTW_CONFIG.limits.maxActivePerSession)
      .description('Maximum side questions in flight per parent session (immediate btw/busy, no queue).'),
    maxActiveGlobal: integer('limits.maxActiveGlobal')
      .default(DEFAULT_BTW_CONFIG.limits.maxActiveGlobal)
      .description('Maximum side questions in flight across all sessions.'),
    watchdogMs: integer('limits.watchdogMs')
      .default(DEFAULT_BTW_CONFIG.limits.watchdogMs)
      .description('Total time budget of one side question in milliseconds.'),
  }).description('Admission, concurrency and answer-size limits.').volatile(),
  resilience: z.object({
    stalledNoticeMs: integer('resilience.stalledNoticeMs')
      .default(DEFAULT_BTW_CONFIG.resilience.stalledNoticeMs)
      .description('First "waiting for the provider" notice after this many milliseconds of silence (>= 1000).'),
    stalledRepeatMs: integer('resilience.stalledRepeatMs')
      .default(DEFAULT_BTW_CONFIG.resilience.stalledRepeatMs)
      .description('Repeat the "waiting for the provider" notice every this many milliseconds (>= 1000).'),
    firstChunkTimeoutMs: integer('resilience.firstChunkTimeoutMs')
      .default(DEFAULT_BTW_CONFIG.resilience.firstChunkTimeoutMs)
      .description('Silence ceiling before the first content chunk, in milliseconds: 0 disables it, otherwise >= 5000 and <= limits.watchdogMs; the timeout is reported and never retried automatically.'),
  }).description('Provider-silence clock: waiting notices and the first-chunk timeout (the provider line idle timeout and limits.watchdogMs still apply).').volatile(),
  model: z.object({
    sideEffort: z.string()
      .pattern(BTW_SIDE_EFFORT_PATTERN)
      .default(DEFAULT_BTW_CONFIG.model.sideEffort)
      .description('Reasoning effort for the side request; "inherit" keeps the parent route (overriding it risks the KV cache).'),
    maxTokens: integer('model.maxTokens')
      .default(DEFAULT_BTW_CONFIG.model.maxTokens)
      .description('Output token ceiling of one side answer.'),
  }).description('Side request model controls; the route always comes from the parent.').volatile(),
  providerPolicy: z.object({
    toolChoiceNone: z.boolean()
      .default(DEFAULT_BTW_CONFIG.providerPolicy.toolChoiceNone)
      .description('EXPERIMENTAL opt-in: send the opt-in tool-choice "none" on DeepSeek official routes through the body-extension registry (Q4 measured the cache hit falling to 50%).'),
    piAiSessionId: choice(PI_AI_SESSION_ID_POLICIES, DEFAULT_BTW_CONFIG.providerPolicy.piAiSessionId)
      .description('Session id policy on pi-ai routes: inherit follows sessionIdPolicy, omit sends none, pass sends the parent id (OpenAI prompt_cache_key; unmeasured).'),
    families: z.dict(choice(ROUTE_FAMILIES, 'unknown')
      .description('Route family of one provider id: deepseek, pi-ai or unknown.'))
      .description('Explicit provider-id to route-family overrides (deepseek | pi-ai | unknown); explicit wins over the built-in heuristic.'),
    maxTokensByFamily: z.dict(z.number()
      .min(range('model.maxTokens')[0])
      .max(range('model.maxTokens')[1])
      .step(1)
      .description('Output-token ceiling of one route family.'))
      .description('Optional output-token ceiling per route family; the effective ceiling is min(family ceiling, parent maxTokens).'),
  }).description('Per-route provider policy of the side request (all opt-in switches are off by default).'),
  sessionIdPolicy: choice(SESSION_ID_POLICIES, DEFAULT_BTW_CONFIG.sessionIdPolicy)
    .description('Whether the side LLM call carries the parent session id (pass-and-exclude) or omits it.'),
  suffixFraming: choice(SUFFIX_FRAMINGS, DEFAULT_BTW_CONFIG.suffixFraming)
    .description('How the side suffix is attached to the parent prefix: append, or cut back to the last assistant message.')
    .volatile(),
  expanded: choice(EXPANDED_MODES, DEFAULT_BTW_CONFIG.expanded)
    .description('Reserved for the expanded card view; v0.1 only implements auto.')
    .volatile(),
  promotion: z.object({
    enabled: z.boolean()
      .default(DEFAULT_BTW_CONFIG.promotion.enabled)
      .description('Allow promoting a side exchange to a sub-agent with f.'),
    delivery: choice(PROMOTION_DELIVERIES, DEFAULT_BTW_CONFIG.promotion.delivery)
      .description('Where a promoted sub-agent delivers its result: the parent thread or the caller.'),
  }).description('Promotion of a side exchange to a sub-agent.').volatile(),
  fallbackCommand: z.object({
    enabled: z.boolean()
      .default(DEFAULT_BTW_CONFIG.fallbackCommand.enabled)
      .description('Register the opt-in Host fallback command for TUI/CLI (writes command lifecycle events to the session).'),
    name: z.string()
      .pattern(BTW_FALLBACK_NAME_PATTERN)
      .default(DEFAULT_BTW_CONFIG.fallbackCommand.name)
      .description('Command name registered by the fallback, without the leading slash (the DSH command registry pattern).'),
    maxResultChars: integer('fallbackCommand.maxResultChars')
      .default(DEFAULT_BTW_CONFIG.fallbackCommand.maxResultChars)
      .description('Maximum characters of one fallback command result before it is truncated with a marker.'),
    showUsage: z.boolean()
      .default(DEFAULT_BTW_CONFIG.fallbackCommand.showUsage)
      .description('Append a token/cache/cost usage line to the fallback command result.'),
  }).description('Opt-in Host command fallback (off by default: it writes to the parent session log).'),
  allowSubagentSessions: z.boolean()
    .default(DEFAULT_BTW_CONFIG.allowSubagentSessions)
    .description('Allow side questions inside sub-agent sessions (refused by default).')
    .volatile(),
  cost: z.object({
    show: z.boolean()
      .default(DEFAULT_BTW_CONFIG.cost.show)
      .description('Show the estimated cost in the side-question card footer.'),
    pricingOverride: z.dict(pricingSchema)
      .description('Price overrides per provider/model route, in USD per 1M tokens; off-peak is required, peak is optional.'),
  }).description('Cost display and price overrides (verified price table is the default).').volatile(),
})

/** Snapshot imutável de uma referência volátil (protocolo do `cosmokit`). */
const VOLATILE_WRITE = Symbol.for('cosmokit.volatile.write')

/** `true` quando o valor é uma referência volátil (mesmo protocolo de `isVolatile`). */
function isVolatileRef(value: unknown): value is { get(): unknown } {
  return typeof value === 'object' && value !== null && VOLATILE_WRITE in value
}

/** `true` para objeto simples (não-array, protótipo `Object.prototype`/`null`). */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * Resolve as referências voláteis de um valor recebido (recursivo) devolvendo
 * apenas valores planos — o que `resolveConfig` sabe validar.
 * @param value - valor cru (schema validado ou parcial de teste).
 * @returns o mesmo dado, sem referências voláteis.
 */
function plainOf(value: unknown): unknown {
  if (isVolatileRef(value)) return plainOf(value.get())
  if (Array.isArray(value)) return value.map(item => plainOf(item))
  if (isPlainObject(value)) {
    const result: Record<string, unknown> = {}
    for (const key of Object.keys(value)) result[key] = plainOf(value[key])
    return result
  }
  return value
}

/**
 * Coleta as identidades dos snapshots voláteis (e dos valores planos) do valor
 * recebido. A comparação por identidade é o gatilho de recálculo do leitor: o
 * Loader troca o snapshot de cada referência alterada (`updateVolatile`) e
 * mantém a identidade das demais.
 * @param value - valor cru.
 * @param out - acumulador (recursivo).
 * @returns os snapshots na ordem de leitura.
 */
function snapshotsOf(value: unknown, out: unknown[] = []): unknown[] {
  if (isVolatileRef(value)) {
    out.push(value.get())
    return out
  }
  if (Array.isArray(value)) {
    for (const item of value) snapshotsOf(item, out)
    return out
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) snapshotsOf(value[key], out)
    return out
  }
  out.push(value)
  return out
}

/** Igualdade estrutural de valores JSON (config é JSON-only). */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every(key => Object.hasOwn(right, key) && sameJson(left[key], right[key]))
}

/** Chaves de TOPO cujo valor mudou entre dois snapshots válidos de `BtwConfig`. */
function changedTopKeys(previous: BtwConfig, next: BtwConfig): string[] {
  const keys: string[] = []
  for (const key of Object.keys(next) as Array<keyof BtwConfig>) {
    if (!sameJson(previous[key], next[key])) keys.push(key)
  }
  return keys
}

/**
 * Valida um valor recebido do Loader (ou de um teste) e devolve o `BtwConfig`
 * efetivo, congelado. Aceita valores planos **ou** referências voláteis (um
 * `.get()` por campo); o `cost.pricingOverride` vazio (`{}`, default do `dict`
 * do Schemastery) é OMITIDO para casar com `DEFAULT_BTW_CONFIG.cost`.
 * @param raw - config crua (já validada pelo schema ou um parcial plano).
 * @returns o `BtwConfig` resolvido por `resolveConfig`.
 * @throws {BtwConfigError} com todos os problemas (caminho + solução).
 */
export function readConfig(raw: unknown): BtwConfig {
  const plain = plainOf(raw)
  if (isPlainObject(plain)) {
    const cost = plain['cost']
    if (isPlainObject(cost)) {
      const override = cost['pricingOverride']
      if (isPlainObject(override) && Object.keys(override).length === 0) {
        delete cost['pricingOverride']
      }
    }
  }
  return resolveConfig(plain as DeepPartial<BtwConfig> | undefined)
}

/** Efeitos colaterais opcionais do leitor reativo. */
export interface ConfigReaderHooks {
  /** Atualização inválida (uma vez por mensagem distinta); o snapshot anterior segue valendo. */
  onInvalid?(error: BtwConfigError): void
  /** Atualização válida com mudança de valores; recebe as chaves de topo alteradas. */
  onChange?(keys: readonly string[]): void
}

/**
 * Cria o leitor reativo da config (`getConfig` do serviço): memoiza por
 * identidade dos snapshots de `.get()` e só revalida quando algum muda. Uma
 * atualização **inválida** devolve o último `BtwConfig` válido e chama
 * `onInvalid` uma vez por mensagem; sem snapshot válido anterior (1.ª leitura) o
 * erro SOBE (o plugin falha o *load* com mensagem acionável e o DSH continua).
 * @param raw - config recebida do Loader (mesma referência durante toda a vida).
 * @param hooks - `onInvalid`/`onChange` opcionais (log do Cordis).
 * @returns `getConfig(): BtwConfig`.
 */
export function createConfigReader(raw: unknown, hooks: ConfigReaderHooks = {}): () => BtwConfig {
  let lastValid: BtwConfig | undefined
  let snapshots: unknown[] = []
  let lastInvalidMessage: string | undefined
  return function getConfig(): BtwConfig {
    const nextSnapshots = snapshotsOf(raw)
    if (lastValid !== undefined && nextSnapshots.length === snapshots.length
      && nextSnapshots.every((snapshot, index) => Object.is(snapshot, snapshots[index]))) {
      return lastValid
    }
    snapshots = nextSnapshots
    let config: BtwConfig
    try {
      config = readConfig(raw)
    } catch (error) {
      if (!(error instanceof BtwConfigError) || lastValid === undefined) throw error
      const message = error.message
      if (message !== lastInvalidMessage) {
        lastInvalidMessage = message
        hooks.onInvalid?.(error)
      }
      return lastValid
    }
    const previous = lastValid
    lastValid = config
    lastInvalidMessage = undefined
    if (previous !== undefined) {
      const keys = changedTopKeys(previous, config)
      if (keys.length > 0) hooks.onChange?.(keys)
    }
    return config
  }
}

/**
 * Avisos de configuração (texto `dsh-btw-sidecar: <o quê> — <efeito>`), para o
 * `ctx.logger.warn` do *load*: cada chave marcada no ROADMAP §5.4 com um efeito
 * fora do padrão vira UMA linha, e nada mais é reportado.
 * @param config - configuração efetiva (`getConfig()`).
 * @returns as linhas de aviso (vazio no padrão).
 */
export function analyzeConfig(config: BtwConfig): { warnings: string[] } {
  const warnings: string[] = []
  if (config.fallbackCommand.enabled) {
    warnings.push(
      'dsh-btw-sidecar: fallbackCommand.enabled registra um comando Host — grava command/run e command/done na sessão-pai (viola R2)',
    )
  }
  if (config.model.sideEffort !== 'inherit') {
    warnings.push(
      `dsh-btw-sidecar: model.sideEffort=${JSON.stringify(config.model.sideEffort)} não herda o esforço do pai — risco de cache (Q3): o pedido lateral pode perder o prefixo em cache`,
    )
  }
  if (config.providerPolicy.toolChoiceNone) {
    warnings.push(
      'dsh-btw-sidecar: providerPolicy.toolChoiceNone=true envia o campo tool-choice={type:"none"} na rota DeepSeek oficial — opt-in EXPERIMENTAL (Q4: hit caiu de 99,63% para 50,0%)',
    )
  }
  if (config.sessionIdPolicy === 'pass-and-exclude') {
    warnings.push(
      "dsh-btw-sidecar: sessionIdPolicy='pass-and-exclude' exige o serviço session-log-deepseek montado — sem ele a política degrada para omitir o sessionId",
    )
  }
  if (config.allowSubagentSessions) {
    warnings.push(
      'dsh-btw-sidecar: allowSubagentSessions aceita perguntas laterais em sessões de subagente — não há UX dedicada para elas',
    )
  }
  if (config.persistence === 'private-jsonl') {
    warnings.push(
      "dsh-btw-sidecar: persistence='private-jsonl' grava pergunta e resposta do fio lateral em disco ($DSH_HOME/btw-sidecar) — use só de propósito",
    )
    if (config.privateJsonl.maxRecords < config.history.maxExchanges) {
      warnings.push(
        `dsh-btw-sidecar: privateJsonl.maxRecords (${config.privateJsonl.maxRecords}) < history.maxExchanges (${config.history.maxExchanges}) — o fio persistido será truncado`,
      )
    }
  }
  return { warnings }
}
