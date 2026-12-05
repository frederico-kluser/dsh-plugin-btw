/**
 * Política do pedido lateral POR ROTA de provedor (ROADMAP F4-02; requisitos
 * N7/P1; ADR-03/04/05/06; Q3/Q4/Q5 da F0-09).
 *
 * O ADR-03 continua sendo a regra única: o pedido lateral é um espelho do
 * pedido do pai (`tools`/`toolHistory`/prefixo idênticos, nenhum
 * `cache_control` nosso, `stop` nunca) e o sufixo é o ÚNICO ponto de variação.
 * Este módulo apenas decide, por **família de rota**, os controles que podem
 * variar sem quebrar a regra:
 *
 * - **DeepSeek oficial** (`deepseek-official`/`deepseek-account`, adaptador
 *   `dsh-llm-deepseek`): cache automático no servidor (`server-prefix`), o
 *   adaptador NUNCA mapeia `tool_choice` (`llm-deepseek/README.md:214`); o
 *   opt-in experimental do `tool_choice: none` só existe nesta família (via
 *   registro de extensões de corpo, ADR-05/Q4) e é **desligado por padrão**
 *   (Q4: o hit caiu de 99,63% para 50,0%). `max_tokens` INCLUI o raciocínio.
 * - **pi-ai** (`anthropic` → Messages; `openai`/`openai-codex`/`azure` →
 *   Responses; adaptador `dsh-llm-pi-ai`): cache com *breakpoints* da lib
 *   (`cache_control: {type:'ephemeral'}` marcado pela própria lib no nosso
 *   sufixo — nunca injetamos o campo) ou `prompt_cache_key` = `sessionId` na
 *   OpenAI; `stop` é recusado pelo adaptador (`UNSUPPORTED_OPTION`, por isso
 *   {@link SidePlan.configure} sempre o remove); o `maxTokens` limita a
 *   RESPOSTA e o orçamento de *thinking* é somado
 *   (`adjustMaxTokensForThinking`; semântica `answer-plus-thinking-budget`).
 * - **unknown** (qualquer outra rota, inclusive o provedor `deepseek` do
 *   próprio pi-ai e gateways): pedido-espelho puro, sem nenhuma otimização
 *   (`sessionId` sempre omitido, `sideEffort` ignorado com aviso).
 *
 * ## Matriz por rota (fonte do fato entre parênteses)
 *
 * | família  | rotas                                        | cache              | `cache_control` nosso | `sessionId` padrão | `tool_choice`      | `sideEffort`        | `maxTokens`                     |
 * |----------|----------------------------------------------|--------------------|-----------------------|--------------------|--------------------|---------------------|---------------------------------|
 * | deepseek | `deepseek-official`, `deepseek-account`      | `server-prefix`    | nunca                 | omitir (ADR-04)    | ausente; `none` opt-in | herdado (Q3)     | inclui *thinking* (servidor)    |
 * | pi-ai    | `anthropic`, `openai`, `openai-codex`, `azure` | `lib-breakpoints` / `prompt-cache-key` | nunca | omitir (`piAiSessionId`) | ausente sempre | herdado (Q3) | resposta + orçamento somado |
 * | unknown  | qualquer outra (`families` explícito vence)  | `unknown`          | nunca                 | omitir             | ausente            | ignorado (aviso)    | teto da política                |
 *
 * Origem dos fatos: `llm-deepseek/README.md:214` (`tool_choice` não mapeado);
 * `llm-deepseek/src/serialize.ts:147-160` (`max_tokens` do servidor inclui o
 * raciocínio); `llm-pi-ai/src/adapter.ts:412-414` (`stop` ⇒
 * `UNSUPPORTED_OPTION`), `:160` (`cacheRetention` do perfil), `:477`
 * (`sessionId` repassado); lib pi-ai 1.3.0 (`anthropic-messages.js` marca
 * `cache_control` no último bloco do sufixo; `openai-responses.js:259` usa
 * `prompt_cache_key = sessionId`; `simple-options.js` soma o orçamento de
 * *thinking* ao `maxTokens`). Medições Q3/Q4/Q5 em
 * `docs/spikes/cache-viability.md`.
 *
 * **Não medido (documentado como hipótese):** `sessionId` como
 * `prompt_cache_key` na OpenAI pode melhorar o hit — o padrão continua omitir;
 * o `btw-pi-ai-adapter` do `iyllyt/dsh-btw` NÃO é reproduzido (internos
 * privados; o `PiAiAdapter` não expõe `onPayload`, `adapter.ts:473-480`).
 *
 * Módulo PURO (sem `import` de valor do DSH, sem rede, sem sessão): funções
 * puras + umas poucas closures (`SidePlan`, handle do opt-in). Preços de rota
 * NÃO são duplicados aqui: `src/host/cost.ts` (`priceFor`) é a fonte única.
 */

import type { LlmCallControls, LlmResolvedModelInfo, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import {
  DEFAULT_BTW_CONFIG,
  ROUTE_FAMILIES,
  type BtwConfig,
  type RouteFamily,
  type SessionIdPolicy,
} from '../shared/config.ts'
import type { BtwProviderPolicyInfo } from '../shared/wire.ts'

export type { RouteFamily }

/** Protocolo de fio efetivo da rota (melhor esforço; o adaptador real decide). */
export type RouteWire =
  | 'deepseek-messages'
  | 'anthropic-messages'
  | 'openai-responses'
  | 'openai-completions'
  | 'unknown'

/** Capacidades de cache/`tool_choice`/teto de uma rota resolvida. */
export interface RouteCapabilities {
  /** `true` só na família `deepseek` (opt-in experimental do `tool_choice: none`). */
  readonly toolChoiceNone: boolean
  /** Como o cache do prefixo funciona nesta rota. */
  readonly cache: 'server-prefix' | 'lib-breakpoints' | 'prompt-cache-key' | 'unknown'
  /** Semântica do teto de saída: na DeepSeek inclui o raciocínio; no pi-ai soma. */
  readonly maxTokensSemantics: 'includes-thinking' | 'answer-plus-thinking-budget' | 'unknown'
}

/** Rota resolvida (provedor/modelo do cabeçalho do pai → família/wire). */
export interface ResolvedRoute {
  /** Id do provedor como o pai o declarou (`header.config.provider`). */
  readonly provider: string
  /** Id do modelo como o pai o declarou (`header.config.model`). */
  readonly model: string
  /** Família decidida (explícita em `families` vence a heurística). */
  readonly family: RouteFamily
  /** Protocolo de fio da família (melhor esforço). */
  readonly wire: RouteWire
  /** Capacidades derivadas (sem override por rota). */
  readonly capabilities: RouteCapabilities
}

/**
 * Configuração efetiva da política, **derivada** de {@link BtwConfig}
 * (`model.*` + `sessionIdPolicy` + `providerPolicy.*`) — não há normalizador
 * paralelo: `deriveProviderPolicy` é o único caminho.
 */
export interface ProviderPolicyConfig {
  /** Opt-in experimental do `tool_choice: none` (padrão `false`). */
  toolChoiceNone: boolean
  /** Esforço do lateral: `'inherit'` (padrão) ou um id de esforço. */
  sideEffort: 'inherit' | string
  /** Teto de `maxTokens` da política (padrão `model.maxTokens` = 1536). */
  maxTokens: number
  /** Teto por família; quando ausente, vale {@link ProviderPolicyConfig.maxTokens}. */
  maxTokensByFamily: Readonly<Partial<Record<RouteFamily, number>>>
  /** Política de `sessionId` do pai (ADR-04), compartilhada pelas famílias. */
  sessionIdPolicy: SessionIdPolicy
  /** Política de `sessionId` nas rotas `pi-ai` (`inherit` segue `sessionIdPolicy`). */
  piAiSessionId: 'inherit' | 'omit' | 'pass'
  /** Override explícito de família por id de provedor. */
  families: Readonly<Record<string, RouteFamily>>
}

/** Avisos NOMEADOS da política, emitidos uma vez por processo pelo serviço. */
export type PolicyWarning =
  /** `sideEffort` ≠ `inherit` sem o esforço declarado pelo modelo ⇒ herdou. */
  | 'side-effort-unsupported'
  /** `sideEffort` foi aplicado: parâmetros de *thinking* podem invalidar o cache (Q3). */
  | 'side-effort-may-break-cache'
  /** `sideEffort` em rota `unknown`: ignorado (pedido-espelho puro). */
  | 'side-effort-ignored-unknown-route'
  /** `toolChoiceNone` pedido numa família que não suporta o campo. */
  | 'tool-choice-unsupported-route'
  /** `toolChoiceNone` pedido sem o registro de extensões disponível (ou já registrado). */
  | 'tool-choice-extension-unavailable'
  /** Rota `unknown`: só o espelho do ADR-03, sem otimizações. */
  | 'unknown-route-mirror'

/** Estado do opt-in experimental do `tool_choice: none` (F4-02). */
export type ToolChoiceState = 'off' | 'active' | 'unavailable'

/** Resultado de {@link SidePlan.configure} lido DEPOIS do `prepareCall`. */
export interface SidePlanOutcome {
  /** `true` quando o `sideEffort` configurado foi realmente aplicado. */
  readonly effortApplied: boolean
  /** Avisos nomeados acumulados (sem duplicatas, na ordem em que ocorreram). */
  readonly warnings: readonly PolicyWarning[]
}

/**
 * Plano de UMA chamada lateral (uma instância por `ask()`), derivado da rota
 * resolvida. `configure` substitui o `applySideControls` da F1-03/F1-07 no
 * `prepareCall`; `outcome()` só é significativo depois do `prepareCall`.
 */
export interface SidePlan {
  /** Rota resolvida do plano. */
  readonly route: ResolvedRoute
  /**
   * Controles do `prepareCall`: remove `stop` SEMPRE; aplica o teto de
   * `maxTokens` da família (`min(teto, maxTokens do pai ?? teto)`); aplica o
   * `sideEffort` só se suportado; NUNCA toca `temperature`, `tools`,
   * `toolHistory`, `messages` ou `system`. Puro (entrada congelada).
   */
  configure(controls: Readonly<LlmCallControls>, model: Readonly<LlmResolvedModelInfo>): LlmCallControls
  /** Resultado acumulado pelo `configure` (ler só depois do `prepareCall`). */
  outcome(): SidePlanOutcome
  /** Política efetiva de `sessionId`: `pass` ⇒ o builder anexa o id do pai. */
  readonly sessionId: 'omit' | 'pass'
  /** `true` quando a política pede a exclusão do upload do log (ADR-04). */
  readonly excludeFromSessionLog: boolean
  /** `'none'` só com o opt-in `active` e a família `deepseek`; senão `undefined`. */
  readonly toolChoice: 'none' | undefined
}

/** Registro de extensões de corpo DeepSeek (forma estrutural; ver `dsh-compat`). */
export interface ExtensionsLike {
  register(field: string, provider: {
    prepare(request: {
      readonly body: unknown
      readonly signal: AbortSignal
      readonly sessionId?: unknown
      readonly purpose?: unknown
    }): { readonly value: unknown } | undefined | Promise<{ readonly value: unknown } | undefined>
  }): () => unknown
}

/** Dependências injetáveis do {@link installToolChoiceExtension}. */
export interface ToolChoiceExtensionDeps {
  /** Registro real do DSH (pode aparecer depois do boot; `undefined` = degrada). */
  getExtensions(): ExtensionsLike | undefined
  /** Registra o efeito na fibra do Cordis (`ctx.effect`); deve lançar se indisponível. */
  effect(body: () => () => unknown, label?: string): void
  /** Logger de uma linha: só diagnóstico, nunca conteúdo de sessão. */
  logger: { warn(message: string): void }
}

/** Handle do opt-in: estado observável para o `status` e para o plano. */
export interface ToolChoiceExtensionHandle {
  /** `off` (config desligada) · `active` (registrado) · `unavailable` (degradou). */
  state(): ToolChoiceState
}

/** Campo do corpo reservado ao opt-in (fora da intenção documentada do registro). */
const TOOL_CHOICE_FIELD = 'tool_choice'

/**
 * Tetos PROVISÓRIOS por família (TSDoc: a recomendação MEDIDA do spike F0-09 é
 * 1536 para o lateral, que é o padrão via `model.maxTokens`); estes valores só
 * valem quando a política montada à mão não traz nem `maxTokensByFamily` nem um
 * `maxTokens` utilizável. NÃO são usados com a configuração padrão.
 */
export const PROVISIONAL_MAX_TOKENS_BY_FAMILY: Readonly<Record<RouteFamily, number>> = Object.freeze({
  deepseek: 8192,
  'pi-ai': 4096,
  unknown: 4096,
})

/** Rotas embutidas: id de provedor do catálogo DSH/pi-ai 1.3.0 → família/wire. */
const BUILTIN_ROUTES: Readonly<Record<string, { readonly family: RouteFamily; readonly wire: RouteWire }>> = Object.freeze({
  'deepseek-official': { family: 'deepseek', wire: 'deepseek-messages' },
  'deepseek-account': { family: 'deepseek', wire: 'deepseek-messages' },
  anthropic: { family: 'pi-ai', wire: 'anthropic-messages' },
  openai: { family: 'pi-ai', wire: 'openai-responses' },
  'openai-codex': { family: 'pi-ai', wire: 'openai-responses' },
  azure: { family: 'pi-ai', wire: 'openai-responses' },
})

/** Wire padrão por família quando o id de provedor NÃO é embutido (override). */
const WIRE_BY_FAMILY: Readonly<Record<RouteFamily, RouteWire>> = Object.freeze({
  deepseek: 'deepseek-messages',
  'pi-ai': 'unknown',
  unknown: 'unknown',
})

/** Capacidades por família (a Anthropic/OpenAI só difere no mecanismo de cache). */
function capabilitiesFor(family: RouteFamily, wire: RouteWire): RouteCapabilities {
  if (family === 'deepseek') {
    return Object.freeze({
      toolChoiceNone: true,
      cache: 'server-prefix',
      maxTokensSemantics: 'includes-thinking',
    })
  }
  if (family === 'pi-ai') {
    return Object.freeze({
      toolChoiceNone: false,
      cache: wire === 'anthropic-messages'
        ? 'lib-breakpoints'
        : wire === 'openai-responses' ? 'prompt-cache-key' : 'unknown',
      maxTokensSemantics: 'answer-plus-thinking-budget',
    })
  }
  return Object.freeze({ toolChoiceNone: false, cache: 'unknown', maxTokensSemantics: 'unknown' })
}

/**
 * Deriva a {@link ProviderPolicyConfig} da configuração efetiva do plugin —
 * ponto ÚNICO (sem normalizador paralelo): `model.sideEffort`,
 * `model.maxTokens`, `sessionIdPolicy` e o bloco `providerPolicy.*`.
 * @param config - configuração efetiva (`resolveConfig`/`createConfigReader`).
 * @returns a política congelada (objetos NOVOS a cada chamada).
 */
export function deriveProviderPolicy(config: BtwConfig): ProviderPolicyConfig {
  const families: Record<string, RouteFamily> = {}
  for (const [provider, family] of Object.entries(config.providerPolicy.families)) families[provider] = family
  const maxTokensByFamily: Partial<Record<RouteFamily, number>> = {}
  for (const family of ROUTE_FAMILIES) {
    const ceiling = config.providerPolicy.maxTokensByFamily[family]
    if (ceiling !== undefined) maxTokensByFamily[family] = ceiling
  }
  return Object.freeze({
    toolChoiceNone: config.providerPolicy.toolChoiceNone,
    sideEffort: config.model.sideEffort,
    maxTokens: config.model.maxTokens,
    maxTokensByFamily: Object.freeze(maxTokensByFamily),
    sessionIdPolicy: config.sessionIdPolicy,
    piAiSessionId: config.providerPolicy.piAiSessionId,
    families: Object.freeze(families),
  })
}

/**
 * Resolve a família/protocolo da rota a partir do id de provedor do pai.
 * `families[provider]` explícito vence; senão a tabela embutida
 * ({@link BUILTIN_ROUTES}); qualquer outro id (inclusive o provedor `deepseek`
 * do pi-ai, gateways e `openrouter`) é `unknown` — pedido-espelho puro.
 * @param config - `{ provider, model }` do cabeçalho do pai.
 * @param policy - só a tabela `families` é usada (Pick).
 * @returns a rota resolvida com capacidades.
 */
export function resolveRoute(
  config: { readonly provider: string; readonly model: string },
  policy: Pick<ProviderPolicyConfig, 'families'>,
): ResolvedRoute {
  const explicit = policy.families[config.provider]
  const builtin = BUILTIN_ROUTES[config.provider]
  const family: RouteFamily = explicit ?? builtin?.family ?? 'unknown'
  // Override explícito não conhece o protocolo de fio (o `api` é por modelo no
  // pi-ai) ⇒ `pi-ai` explícito fica com wire `unknown` (melhor esforço).
  const wire: RouteWire = explicit === undefined
    ? builtin?.wire ?? 'unknown'
    : WIRE_BY_FAMILY[family]
  return Object.freeze({
    provider: config.provider,
    model: config.model,
    family,
    wire,
    capabilities: capabilitiesFor(family, wire),
  })
}

/** Um teto utilizável: inteiro ≥ 16 (faixa mínima de `model.maxTokens`). */
function usableCeiling(value: number | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 16) return undefined
  return Math.floor(value)
}

/**
 * Teto efetivo do lateral na rota: `maxTokensByFamily[família]` vence;
 * senão `policy.maxTokens`; senão (só com política montada à mão) o provisório
 * da família. NUNCA aumenta o teto do pai (o `min` fica em `configure`).
 */
function ceilingOf(route: ResolvedRoute, policy: ProviderPolicyConfig): number {
  return usableCeiling(policy.maxTokensByFamily[route.family])
    ?? usableCeiling(policy.maxTokens)
    ?? PROVISIONAL_MAX_TOKENS_BY_FAMILY[route.family]
}

/** `true` quando o modelo resolvido declara o id de esforço pedido. */
function supportsEffort(model: Readonly<LlmResolvedModelInfo>, effort: string): boolean {
  const efforts = model.reasoning?.efforts
  if (!Array.isArray(efforts)) return false
  return efforts.some(entry => String(entry.id) === effort)
}

/** Política efetiva de `sessionId` por família (família × política do ADR-04). */
function sessionPolicyFor(
  route: ResolvedRoute,
  policy: ProviderPolicyConfig,
): { readonly sessionId: 'omit' | 'pass'; readonly exclude: boolean } {
  if (route.family === 'deepseek') {
    return policy.sessionIdPolicy === 'pass-and-exclude'
      ? { sessionId: 'pass', exclude: true }
      : { sessionId: 'omit', exclude: false }
  }
  if (route.family === 'pi-ai') {
    const mode = policy.piAiSessionId === 'inherit'
      ? (policy.sessionIdPolicy === 'pass-and-exclude' ? 'pass' : 'omit')
      : policy.piAiSessionId
    // `session-log-deepseek` só atua no adaptador DeepSeek: o `pass` do pi-ai
    // não anexa `dsh_session_log` (mas dispara o flush fail-closed do
    // session-checkpoint-policy, RC-07).
    return { sessionId: mode === 'pass' ? 'pass' : 'omit', exclude: false }
  }
  return { sessionId: 'omit', exclude: false }
}

/**
 * Monta o plano do pedido lateral para a rota resolvida (uma instância por
 * `ask()`). Sem efeitos colaterais fora da closure de avisos.
 * @param route - rota resolvida (`resolveRoute`).
 * @param policy - política efetiva (`deriveProviderPolicy`).
 * @param toolChoiceState - estado do opt-in instalado (padrão: indisponível —
 *   um chamador que não instalou o registro não pode pedir o campo).
 * @returns o plano (configure/outcome/sessionId/toolChoice).
 */
export function planSideCall(
  route: ResolvedRoute,
  policy: ProviderPolicyConfig,
  toolChoiceState: ToolChoiceState = 'unavailable',
): SidePlan {
  const warnings: PolicyWarning[] = []
  const addWarning = (warning: PolicyWarning): void => {
    if (!warnings.includes(warning)) warnings.push(warning)
  }

  if (route.family === 'unknown') addWarning('unknown-route-mirror')

  const session = sessionPolicyFor(route, policy)

  let toolChoice: 'none' | undefined
  if (policy.toolChoiceNone) {
    if (!route.capabilities.toolChoiceNone || route.family !== 'deepseek') {
      addWarning('tool-choice-unsupported-route')
    } else if (toolChoiceState === 'active') {
      toolChoice = 'none'
    } else {
      addWarning('tool-choice-extension-unavailable')
    }
  }

  let effortApplied = false
  const configure = (
    controls: Readonly<LlmCallControls>,
    model: Readonly<LlmResolvedModelInfo>,
  ): LlmCallControls => {
    // `stop` removido SEMPRE (o pi-ai o recusa com `UNSUPPORTED_OPTION` e o
    // ADR-03 fixa que o lateral nunca envia `stop`). `temperature` é herdada.
    const output: LlmCallControls = {
      ...controls.reasoningEffort === undefined ? {} : { reasoningEffort: controls.reasoningEffort },
      ...controls.temperature === undefined ? {} : { temperature: controls.temperature },
    }
    // Teto da família SEMPRE aplicado (mesmo com `maxTokensByFamily` vazio, o
    // teto é `policy.maxTokens` = `model.maxTokens`, preservando o C25 da F1-07).
    const ceiling = ceilingOf(route, policy)
    const parentCeiling = usableCeiling(controls.maxTokens)
    output.maxTokens = parentCeiling === undefined ? ceiling : Math.min(ceiling, parentCeiling)

    const effort = policy.sideEffort
    if (effort !== 'inherit') {
      if (route.family === 'unknown') {
        // Rota desconhecida = espelho puro: ignorar o override e avisar.
        addWarning('side-effort-ignored-unknown-route')
      } else if (!supportsEffort(model, effort)) {
        addWarning('side-effort-unsupported')
      } else {
        output.reasoningEffort = effort as ReasoningEffortId
        effortApplied = true
        // Avanço permanente: mudar parâmetros de thinking pode quebrar o cache.
        addWarning('side-effort-may-break-cache')
      }
    }
    return output
  }

  return Object.freeze({
    route,
    configure,
    outcome: (): SidePlanOutcome => Object.freeze({
      effortApplied,
      warnings: Object.freeze([...warnings]),
    }),
    sessionId: session.sessionId,
    excludeFromSessionLog: session.exclude,
    toolChoice,
  })
}

/**
 * Instala (ou não) a extensão opt-in do `tool_choice: none` no registro de
 * campos de corpo do adaptador DeepSeek oficial.
 *
 * `policy.toolChoiceNone === false` ⇒ estado `off` e NADA é registrado.
 * `true` sem o registro montado ⇒ `unavailable` + UMA linha de aviso; o
 * `register` real é *effect-scoped* e **lança** em duplicata (outro plugin já
 * tem o campo) — a falha é capturada e degrada para `unavailable`, nunca
 * propaga. O provedor só devolve o campo para `purpose === 'btw'`: o pedido do
 * pai (sem `purpose`) e qualquer pedido auxiliar seguem SEM o campo.
 * @param deps - registro, efeito da fibra e logger.
 * @param policy - política efetiva (só `toolChoiceNone` é lido).
 * @returns o handle com o estado observável (nunca lança).
 */
export function installToolChoiceExtension(
  deps: ToolChoiceExtensionDeps,
  policy: Pick<ProviderPolicyConfig, 'toolChoiceNone'>,
): ToolChoiceExtensionHandle {
  let state: ToolChoiceState = 'off'
  if (!policy.toolChoiceNone) return { state: () => state }

  const fail = (reason: string): ToolChoiceExtensionHandle => {
    state = 'unavailable'
    try {
      deps.logger.warn(`[dsh-btw] tool-choice-extension-unavailable — ${reason}`)
    } catch {
      /* logger hostil nunca derruba o plugin */
    }
    return { state: () => state }
  }

  let extensions: ExtensionsLike | undefined
  try {
    extensions = deps.getExtensions()
  } catch (error) {
    return fail(`o registro de extensões lançou ao ser lido (${messageOf(error)})`)
  }
  if (extensions === undefined) {
    return fail('o serviço deepseekLlmApiExtensions não está montado neste perfil')
  }
  try {
    deps.effect(() => extensions.register(TOOL_CHOICE_FIELD, {
      prepare: request => request.purpose === 'btw' ? { value: { type: 'none' } } : undefined,
    }), 'dsh-btw: opt-in tool choice none')
    state = 'active'
  } catch (error) {
    return fail(`o registro recusou o campo tool_choice (${messageOf(error)})`)
  }
  return { state: () => state }
}

/**
 * Info de `status().providerPolicy` a partir do estado do opt-in — mantém o
 * literal do campo fora do serviço (R13).
 * @param state - estado do handle de instalação.
 * @returns o objeto aditivo do fio.
 */
export function providerPolicyInfo(state: ToolChoiceState): BtwProviderPolicyInfo {
  return Object.freeze({ toolChoice: state })
}

/** Mensagem legível de um `unknown` (nunca lança; sem stack). */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message === '' ? error.name : error.message
  if (typeof error === 'string') return error
  try {
    return String(error)
  } catch {
    return 'unknown error'
  }
}

/** Reexport do padrão (consumidores de teste evitam importar a config inteira). */
export const DEFAULT_PROVIDER_POLICY: ProviderPolicyConfig = deriveProviderPolicy(DEFAULT_BTW_CONFIG)
