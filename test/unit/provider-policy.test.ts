/**
 * Testes unitários da política por provedor do pedido lateral (ROADMAP F4-02;
 * N7/P1; ADR-03/04/05; Q3/Q4/Q5 da F0-09).
 *
 * Puro e offline: `node --test` direto no fonte, sem checkout do DSH, sem
 * rede, sem `sleep`. Cobre a tabela de `resolveRoute` (7 rotas + override), as
 * capacidades, o `planSideCall` (padrão, tetos, `sideEffort`, matriz
 * `sessionId`, matriz `tool_choice`), a pureza do `configure`, o
 * `installToolChoiceExtension` (`off`/`active`/`unavailable`, duplicata) e uma
 * propriedade de 200 casos com PRNG seedado (seed no diagnóstico do teste).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { LlmCallControls, LlmResolvedModelInfo, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import {
  DEFAULT_PROVIDER_POLICY,
  PROVISIONAL_MAX_TOKENS_BY_FAMILY,
  deriveProviderPolicy,
  installToolChoiceExtension,
  planSideCall,
  providerPolicyInfo,
  resolveRoute,
} from '../../src/host/provider-policy.ts'
import type {
  ExtensionsLike,
  ProviderPolicyConfig,
  ToolChoiceExtensionDeps,
} from '../../src/host/provider-policy.ts'
import {
  DEFAULT_BTW_CONFIG,
  ROUTE_FAMILIES,
  resolveConfig,
} from '../../src/shared/config.ts'
import type { RouteFamily } from '../../src/shared/config.ts'
import { createPrng, seedFromEnv } from '../helpers/prng.ts'

// ────────────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────────────

/** Política efetiva com os padrões da config e overrides pontuais. */
function policyWith(overrides: Partial<ProviderPolicyConfig> = {}): ProviderPolicyConfig {
  return {
    toolChoiceNone: false,
    sideEffort: 'inherit',
    maxTokens: 1536,
    maxTokensByFamily: {},
    sessionIdPolicy: 'omit',
    piAiSessionId: 'inherit',
    families: {},
    ...overrides,
  }
}

/** `LlmResolvedModelInfo` com (ou sem) esforços de raciocínio. */
function modelWith(efforts: readonly string[] = [], defaultEffort?: string): LlmResolvedModelInfo {
  const base = { provider: 'deepseek-official', id: 'deepseek-flash', name: 'DeepSeek Flash' }
  if (efforts.length === 0) return base as LlmResolvedModelInfo
  return {
    ...base,
    reasoning: {
      efforts: efforts.map(id => ({ id: id as ReasoningEffortId, name: id })),
      ...defaultEffort === undefined ? {} : { defaultEffort: defaultEffort as ReasoningEffortId },
    },
  } as LlmResolvedModelInfo
}

/** Controles congelados como o `prepareCall` entrega ao `configure`. */
function frozenControls(controls: LlmCallControls): Readonly<LlmCallControls> {
  return Object.freeze(controls)
}

/** Registro de extensões falso com as chamadas gravadas. */
interface FakeExtensionRegistry {
  readonly extensions: ExtensionsLike
  readonly fields: string[]
  readonly providers: { prepare(request: { body: unknown; signal: AbortSignal; sessionId?: unknown; purpose?: unknown }): unknown }[]
  readonly disposers: number
}

/** Cria o registro falso; `register` lança quando `duplicate` é verdadeiro. */
function fakeRegistry(options: { readonly duplicate?: boolean } = {}): FakeExtensionRegistry {
  const fields: string[] = []
  const providers: FakeExtensionRegistry['providers'] = []
  const state = { disposers: 0 }
  const extensions: ExtensionsLike = {
    register(field, provider): () => unknown {
      if (options.duplicate === true) throw new Error('field "tool_choice" is already registered')
      fields.push(field)
      providers.push(provider as FakeExtensionRegistry['providers'][number])
      return () => { state.disposers += 1 }
    },
  }
  return {
    extensions,
    fields,
    providers,
    get disposers() { return state.disposers },
  } as FakeExtensionRegistry
}

/** Deps do instalador com registro/efeito/logger observáveis. */
function installDeps(options: {
  readonly getExtensions?: () => ExtensionsLike | undefined
  readonly effectThrows?: boolean
} = {}): {
  readonly deps: ToolChoiceExtensionDeps
  readonly warns: string[]
  readonly effects: number
  readonly labels: string[]
} {
  const warns: string[] = []
  const labels: string[] = []
  const state = { effects: 0 }
  const deps: ToolChoiceExtensionDeps = {
    getExtensions: options.getExtensions ?? (() => undefined),
    effect(body, label): void {
      state.effects += 1
      if (options.effectThrows === true) throw new Error('INACTIVE_EFFECT')
      if (label !== undefined) labels.push(label)
      body()
    },
    logger: { warn: (message: string) => { warns.push(message) } },
  }
  return {
    deps,
    warns,
    get effects() { return state.effects },
    labels,
  } as { deps: ToolChoiceExtensionDeps; warns: string[]; readonly effects: number; labels: string[] }
}

// ────────────────────────────────────────────────────────────────────────────
// resolveRoute — 7 rotas + override
// ────────────────────────────────────────────────────────────────────────────

test('R1: tabela das 7 rotas embutidas e respectivas capacidades', () => {
  const policy = policyWith()
  const cases: ReadonlyArray<{
    readonly provider: string
    readonly family: RouteFamily
    readonly wire: ReturnType<typeof resolveRoute>['wire']
    readonly cache: ReturnType<typeof resolveRoute>['capabilities']['cache']
    readonly semantics: ReturnType<typeof resolveRoute>['capabilities']['maxTokensSemantics']
  }> = [
    { provider: 'deepseek-official', family: 'deepseek', wire: 'deepseek-messages', cache: 'server-prefix', semantics: 'includes-thinking' },
    { provider: 'deepseek-account', family: 'deepseek', wire: 'deepseek-messages', cache: 'server-prefix', semantics: 'includes-thinking' },
    { provider: 'anthropic', family: 'pi-ai', wire: 'anthropic-messages', cache: 'lib-breakpoints', semantics: 'answer-plus-thinking-budget' },
    { provider: 'openai', family: 'pi-ai', wire: 'openai-responses', cache: 'prompt-cache-key', semantics: 'answer-plus-thinking-budget' },
    { provider: 'openai-codex', family: 'pi-ai', wire: 'openai-responses', cache: 'prompt-cache-key', semantics: 'answer-plus-thinking-budget' },
    { provider: 'azure', family: 'pi-ai', wire: 'openai-responses', cache: 'prompt-cache-key', semantics: 'answer-plus-thinking-budget' },
    { provider: 'deepseek', family: 'unknown', wire: 'unknown', cache: 'unknown', semantics: 'unknown' },
  ]
  for (const expected of cases) {
    const route = resolveRoute({ provider: expected.provider, model: 'm' }, policy)
    assert.equal(route.provider, expected.provider)
    assert.equal(route.model, 'm')
    assert.equal(route.family, expected.family, `${expected.provider}: família`)
    assert.equal(route.wire, expected.wire, `${expected.provider}: wire`)
    assert.equal(route.capabilities.cache, expected.cache, `${expected.provider}: cache`)
    assert.equal(route.capabilities.maxTokensSemantics, expected.semantics, `${expected.provider}: semântica de maxTokens`)
  }
  // toolChoiceNone SÓ na família deepseek.
  assert.equal(resolveRoute({ provider: 'deepseek-official', model: 'm' }, policy).capabilities.toolChoiceNone, true)
  assert.equal(resolveRoute({ provider: 'openai', model: 'm' }, policy).capabilities.toolChoiceNone, false)
  assert.equal(resolveRoute({ provider: 'outro', model: 'm' }, policy).capabilities.toolChoiceNone, false)
})

test('R2: families explícito vence a heurística; pi-ai explícito fica wire unknown', () => {
  const policy = policyWith({ families: { 'acme-gateway': 'deepseek', anthropic: 'unknown', openai: 'pi-ai' } })
  const deepseekExplicit = resolveRoute({ provider: 'acme-gateway', model: 'x' }, policy)
  assert.equal(deepseekExplicit.family, 'deepseek')
  assert.equal(deepseekExplicit.wire, 'deepseek-messages')
  assert.equal(deepseekExplicit.capabilities.cache, 'server-prefix')
  // Override contra a tabela embutida: `anthropic` passa a desconhecida.
  const overridden = resolveRoute({ provider: 'anthropic', model: 'claude' }, policy)
  assert.equal(overridden.family, 'unknown')
  assert.equal(overridden.wire, 'unknown')
  assert.equal(overridden.capabilities.toolChoiceNone, false)
  // `pi-ai` explícito: a famosa é pi-ai mas o protocolo de fio é melhor esforço.
  const piAiExplicit = resolveRoute({ provider: 'openai', model: 'gpt' }, policy)
  assert.equal(piAiExplicit.family, 'pi-ai')
  assert.equal(piAiExplicit.wire, 'unknown')
  assert.equal(piAiExplicit.capabilities.cache, 'unknown')
  assert.equal(piAiExplicit.capabilities.maxTokensSemantics, 'answer-plus-thinking-budget')
})

test('R3: provedor/modelo desconhecidos ⇒ unknown (inclui gateways e openrouter)', () => {
  for (const provider of ['openrouter', 'e2e-mock', 'scripted', 'my-gateway']) {
    const route = resolveRoute({ provider, model: 'm' }, policyWith())
    assert.equal(route.family, 'unknown', provider)
    assert.equal(route.wire, 'unknown', provider)
    assert.deepEqual(route.capabilities, {
      toolChoiceNone: false,
      cache: 'unknown',
      maxTokensSemantics: 'unknown',
    })
  }
  // `families` vazio = heurística pura; `families` de outro provedor não vaza.
  const rota = resolveRoute({ provider: 'deepseek-official', model: 'deepseek-flash' }, policyWith({ families: { outro: 'pi-ai' } }))
  assert.equal(rota.family, 'deepseek')
})

// ────────────────────────────────────────────────────────────────────────────
// deriveProviderPolicy
// ────────────────────────────────────────────────────────────────────────────

test('D1: deriveProviderPolicy deriva model.*, sessionIdPolicy e providerPolicy.*', () => {
  const config = resolveConfig({
    model: { sideEffort: 'low', maxTokens: 2048 },
    sessionIdPolicy: 'pass-and-exclude',
    providerPolicy: {
      toolChoiceNone: true,
      piAiSessionId: 'pass',
      families: { 'acme-gateway': 'pi-ai' },
      maxTokensByFamily: { deepseek: 4096 },
    },
  })
  const policy = deriveProviderPolicy(config)
  assert.equal(policy.toolChoiceNone, true)
  assert.equal(policy.sideEffort, 'low')
  assert.equal(policy.maxTokens, 2048)
  assert.deepEqual(policy.maxTokensByFamily, { deepseek: 4096 })
  assert.equal(policy.sessionIdPolicy, 'pass-and-exclude')
  assert.equal(policy.piAiSessionId, 'pass')
  assert.deepEqual(policy.families, { 'acme-gateway': 'pi-ai' })
  // Congelados e novos a cada chamada (sem normalizador paralelo).
  assert.ok(Object.isFrozen(policy))
  assert.ok(Object.isFrozen(policy.families))
  assert.ok(Object.isFrozen(policy.maxTokensByFamily))
  assert.notEqual(deriveProviderPolicy(config).families, policy.families)
})

test('D2: DEFAULT_PROVIDER_POLICY = padrões da config (tudo desligado)', () => {
  assert.deepEqual(DEFAULT_PROVIDER_POLICY, deriveProviderPolicy(DEFAULT_BTW_CONFIG))
  assert.equal(DEFAULT_PROVIDER_POLICY.toolChoiceNone, false)
  assert.equal(DEFAULT_PROVIDER_POLICY.sideEffort, 'inherit')
  assert.equal(DEFAULT_PROVIDER_POLICY.maxTokens, DEFAULT_BTW_CONFIG.model.maxTokens)
  assert.equal(DEFAULT_PROVIDER_POLICY.piAiSessionId, 'inherit')
  assert.equal(DEFAULT_PROVIDER_POLICY.sessionIdPolicy, 'omit')
  assert.deepEqual(DEFAULT_PROVIDER_POLICY.families, {})
  assert.deepEqual(DEFAULT_PROVIDER_POLICY.maxTokensByFamily, {})
})

// ────────────────────────────────────────────────────────────────────────────
// planSideCall — padrão
// ────────────────────────────────────────────────────────────────────────────

test('P1: plano padrão do DeepSeek: stop removido, teto=1536, esforço herdado, sessionId omit, sem toolChoice', () => {
  const route = resolveRoute({ provider: 'deepseek-official', model: 'deepseek-flash' }, policyWith())
  const plan = planSideCall(route, policyWith(), 'off')
  const parent = frozenControls({ reasoningEffort: 'high' as ReasoningEffortId, temperature: 0.2, maxTokens: 4096 })
  const configured = plan.configure(parent, modelWith(['low', 'high']))
  assert.deepEqual(configured, {
    reasoningEffort: 'high' as ReasoningEffortId,
    temperature: 0.2,
    maxTokens: 1536,
  })
  assert.equal('stop' in configured, false, 'stop nunca é enviado')
  assert.equal(plan.sessionId, 'omit')
  assert.equal(plan.excludeFromSessionLog, false)
  assert.equal(plan.toolChoice, undefined)
  assert.deepEqual(plan.outcome().warnings, [])
  assert.equal(plan.outcome().effortApplied, false)
})

test('P2: stop do pai é removido SEMPRE (herdar o resto)', () => {
  const route = resolveRoute({ provider: 'openai', model: 'gpt-5' }, policyWith())
  const plan = planSideCall(route, policyWith())
  const configured = plan.configure(
    frozenControls({ stop: ['STOP'], temperature: 1, reasoningEffort: 'low' as ReasoningEffortId }),
    modelWith(),
  )
  assert.equal('stop' in configured, false)
  assert.equal(configured.temperature, 1)
  assert.equal(configured.reasoningEffort, 'low')
})

test('P3: teto = min(teto da família, maxTokens do pai ?? teto)', () => {
  const route = resolveRoute({ provider: 'deepseek-official', model: 'deepseek-flash' }, policyWith())
  const plan = planSideCall(route, policyWith({ maxTokens: 1536 }))
  const cases: ReadonlyArray<[number | undefined, number]> = [
    [4096, 1536],
    [100, 100],
    [1536, 1536],
    [undefined, 1536],
  ]
  for (const [parentMax, expected] of cases) {
    const configured = plan.configure(frozenControls({ ...parentMax === undefined ? {} : { maxTokens: parentMax } }), modelWith())
    assert.equal(configured.maxTokens, expected, `pai=${String(parentMax)}`)
  }
})

test('P4: maxTokensByFamily vence policy.maxTokens naquela família', () => {
  const policy = policyWith({ maxTokens: 1536, maxTokensByFamily: { deepseek: 2048, 'pi-ai': 1024 } })
  const deepseek = planSideCall(resolveRoute({ provider: 'deepseek-official', model: 'm' }, policy), policy)
  assert.equal(deepseek.configure(frozenControls({ maxTokens: 4096 }), modelWith()).maxTokens, 2048)
  const piAi = planSideCall(resolveRoute({ provider: 'anthropic', model: 'c' }, policy), policy)
  assert.equal(piAi.configure(frozenControls({ maxTokens: 4096 }), modelWith()).maxTokens, 1024)
  const unknown = planSideCall(resolveRoute({ provider: 'outro', model: 'm' }, policy), policy)
  assert.equal(unknown.configure(frozenControls({ maxTokens: 4096 }), modelWith()).maxTokens, 1536)
})

test('P5: tetos PROVISÓRIOS só entram com política montada à mão sem maxTokens utilizável', () => {
  assert.deepEqual(PROVISIONAL_MAX_TOKENS_BY_FAMILY, {
    deepseek: 8192,
    'pi-ai': 4096,
    unknown: 4096,
  })
  const broken = policyWith({ maxTokens: 0 })
  for (const [provider, expected] of [['deepseek-official', 8192], ['anthropic', 4096], ['outro', 4096]] as const) {
    const plan = planSideCall(resolveRoute({ provider, model: 'm' }, broken), broken)
    assert.equal(plan.configure(frozenControls({}), modelWith()).maxTokens, expected, provider)
  }
})

test('P6: configure é puro (entrada congelada, mesma saída, sem mutação)', () => {
  const route = resolveRoute({ provider: 'anthropic', model: 'claude' }, policyWith())
  const plan = planSideCall(route, policyWith())
  const input = frozenControls({ reasoningEffort: 'low' as ReasoningEffortId, temperature: 0.5, maxTokens: 8000 })
  const snapshot = JSON.stringify(input)
  const first = plan.configure(input, modelWith(['low']))
  const second = plan.configure(input, modelWith(['low']))
  assert.deepEqual(first, second)
  assert.notEqual(first, second, 'objeto NOVO por chamada')
  assert.equal(JSON.stringify(input), snapshot, 'entrada não mutada')
  assert.ok(Object.isFrozen(input))
  // Nenhuma chave proibida no resultado (LlmCallControls fechado).
  assert.deepEqual(Object.keys(first).sort(), ['maxTokens', 'reasoningEffort', 'temperature'])
})

test('P7: configure nunca toca temperature nem inventa reasoningEffort', () => {
  const route = resolveRoute({ provider: 'deepseek-official', model: 'm' }, policyWith())
  const plan = planSideCall(route, policyWith())
  const configured = plan.configure(frozenControls({ temperature: 0 }), modelWith(['low', 'high']))
  assert.equal(configured.temperature, 0)
  assert.equal('reasoningEffort' in configured, false)
})

// ────────────────────────────────────────────────────────────────────────────
// sideEffort (Q3)
// ────────────────────────────────────────────────────────────────────────────

test('E1: sideEffort=inherit nunca escreve a chave (mesmo com o modelo suportando)', () => {
  const route = resolveRoute({ provider: 'anthropic', model: 'claude' }, policyWith())
  const plan = planSideCall(route, policyWith({ sideEffort: 'inherit' }))
  const configured = plan.configure(frozenControls({}), modelWith(['low', 'high'], 'high'))
  assert.equal('reasoningEffort' in configured, false)
  assert.equal(plan.outcome().effortApplied, false)
  assert.deepEqual(plan.outcome().warnings, [])
})

test('E2: sideEffort suportado é aplicado + aviso side-effort-may-break-cache (Q3)', () => {
  const route = resolveRoute({ provider: 'deepseek-official', model: 'deepseek-flash' }, policyWith())
  const plan = planSideCall(route, policyWith({ sideEffort: 'low' }))
  const configured = plan.configure(frozenControls({ reasoningEffort: 'high' as ReasoningEffortId }), modelWith(['off', 'low', 'high']))
  assert.equal(configured.reasoningEffort, 'low')
  assert.equal(plan.outcome().effortApplied, true)
  assert.deepEqual(plan.outcome().warnings, ['side-effort-may-break-cache'])
})

test('E3: sideEffort não suportado herda e avisa side-effort-unsupported', () => {
  const route = resolveRoute({ provider: 'deepseek-official', model: 'deepseek-flash' }, policyWith())
  const plan = planSideCall(route, policyWith({ sideEffort: 'turbo' }))
  const configured = plan.configure(frozenControls({ reasoningEffort: 'high' as ReasoningEffortId }), modelWith(['low', 'high']))
  assert.equal(configured.reasoningEffort, 'high', 'herdou o esforço do pai')
  assert.equal(plan.outcome().effortApplied, false)
  assert.deepEqual(plan.outcome().warnings, ['side-effort-unsupported'])
  // Modelo sem `reasoning` declarado também é "não suportado".
  const noReasoning = planSideCall(route, policyWith({ sideEffort: 'low' }))
  noReasoning.configure(frozenControls({}), modelWith())
  assert.deepEqual(noReasoning.outcome().warnings, ['side-effort-unsupported'])
})

test('E4: rota unknown ignora sideEffort e avisa unknown-route-mirror/side-effort-ignored-unknown-route', () => {
  const route = resolveRoute({ provider: 'gateway-x', model: 'm' }, policyWith())
  const plan = planSideCall(route, policyWith({ sideEffort: 'low' }))
  assert.deepEqual(plan.outcome().warnings, ['unknown-route-mirror'])
  const configured = plan.configure(frozenControls({}), modelWith(['low', 'high']))
  assert.equal('reasoningEffort' in configured, false)
  assert.deepEqual(plan.outcome().warnings, ['unknown-route-mirror', 'side-effort-ignored-unknown-route'])
  assert.equal(plan.outcome().effortApplied, false)
})

test('E5: aviso repetido no mesmo plano não duplica', () => {
  const route = resolveRoute({ provider: 'deepseek-official', model: 'm' }, policyWith())
  const plan = planSideCall(route, policyWith({ sideEffort: 'turbo' }))
  plan.configure(frozenControls({}), modelWith(['high']))
  plan.configure(frozenControls({}), modelWith(['high']))
  assert.deepEqual(plan.outcome().warnings, ['side-effort-unsupported'])
})

// ────────────────────────────────────────────────────────────────────────────
// sessionId (ADR-04/RC-07)
// ────────────────────────────────────────────────────────────────────────────

test('S1: matriz família × sessionIdPolicy × piAiSessionId', () => {
  const deepseek = (sessionIdPolicy: ProviderPolicyConfig['sessionIdPolicy']) =>
    planSideCall(resolveRoute({ provider: 'deepseek-official', model: 'm' }, policyWith({ sessionIdPolicy })), policyWith({ sessionIdPolicy }))
  assert.deepEqual([deepseek('omit').sessionId, deepseek('omit').excludeFromSessionLog], ['omit', false])
  assert.deepEqual([deepseek('pass-and-exclude').sessionId, deepseek('pass-and-exclude').excludeFromSessionLog], ['pass', true])

  const piAi = (sessionIdPolicy: ProviderPolicyConfig['sessionIdPolicy'], piAiSessionId: ProviderPolicyConfig['piAiSessionId']) => {
    const policy = policyWith({ sessionIdPolicy, piAiSessionId })
    return planSideCall(resolveRoute({ provider: 'anthropic', model: 'c' }, policy), policy)
  }
  // inherit segue sessionIdPolicy; pass/omit explícitos vencem.
  assert.equal(piAi('omit', 'inherit').sessionId, 'omit')
  assert.equal(piAi('pass-and-exclude', 'inherit').sessionId, 'pass')
  assert.equal(piAi('omit', 'pass').sessionId, 'pass')
  assert.equal(piAi('pass-and-exclude', 'omit').sessionId, 'omit')
  // pi-ai NUNCA exclui o upload (o session-log-deepseek só atua no adaptador DeepSeek).
  for (const mode of ['inherit', 'omit', 'pass'] as const) {
    const plan = piAi('pass-and-exclude', mode)
    assert.equal(plan.excludeFromSessionLog, false, `pi-ai/${mode}: sem exclusão`)
  }
})

test('S2: rota unknown SEMPRE omite o sessionId, qualquer que seja a política', () => {
  for (const sessionIdPolicy of ['omit', 'pass-and-exclude'] as const) {
    for (const piAiSessionId of ['inherit', 'omit', 'pass'] as const) {
      const policy = policyWith({ sessionIdPolicy, piAiSessionId })
      const plan = planSideCall(resolveRoute({ provider: 'outro', model: 'm' }, policy), policy)
      assert.equal(plan.sessionId, 'omit', `${sessionIdPolicy}/${piAiSessionId}`)
      assert.equal(plan.excludeFromSessionLog, false)
    }
  }
})

// ────────────────────────────────────────────────────────────────────────────
// tool_choice (ADR-05/Q4) — matriz
// ────────────────────────────────────────────────────────────────────────────

test('T1: toolChoiceNone=false ⇒ nenhum toolChoice e nenhum aviso', () => {
  const policy = policyWith({ toolChoiceNone: false })
  for (const provider of ['deepseek-official', 'anthropic', 'outro']) {
    const plan = planSideCall(resolveRoute({ provider, model: 'm' }, policy), policy, 'active')
    assert.equal(plan.toolChoice, undefined, provider)
    assert.deepEqual(plan.outcome().warnings, provider === 'outro' ? ['unknown-route-mirror'] : [])
  }
})

test('T2: toolChoiceNone=true + deepseek + active ⇒ toolChoice "none"', () => {
  const policy = policyWith({ toolChoiceNone: true })
  const plan = planSideCall(resolveRoute({ provider: 'deepseek-official', model: 'm' }, policy), policy, 'active')
  assert.equal(plan.toolChoice, 'none')
  assert.deepEqual(plan.outcome().warnings, [])
})

test('T3: toolChoiceNone=true sem registro ativo ⇒ unavailable + aviso, sem lançar', () => {
  const policy = policyWith({ toolChoiceNone: true })
  for (const state of ['off', 'unavailable'] as const) {
    const plan = planSideCall(resolveRoute({ provider: 'deepseek-official', model: 'm' }, policy), policy, state)
    assert.equal(plan.toolChoice, undefined, state)
    assert.deepEqual(plan.outcome().warnings, ['tool-choice-extension-unavailable'], state)
  }
  // Padrão do 3.º parâmetro é "indisponível": quem não instalou não pede o campo.
  const defaulted = planSideCall(resolveRoute({ provider: 'deepseek-official', model: 'm' }, policy), policy)
  assert.equal(defaulted.toolChoice, undefined)
  assert.deepEqual(defaulted.outcome().warnings, ['tool-choice-extension-unavailable'])
})

test('T4: toolChoiceNone=true fora da família deepseek ⇒ aviso de rota não suportada', () => {
  const policy = policyWith({ toolChoiceNone: true })
  for (const provider of ['anthropic', 'openai', 'outro']) {
    const plan = planSideCall(resolveRoute({ provider, model: 'm' }, policy), policy, 'active')
    assert.equal(plan.toolChoice, undefined, provider)
    const expected = provider === 'outro'
      ? ['unknown-route-mirror', 'tool-choice-unsupported-route']
      : ['tool-choice-unsupported-route']
    assert.deepEqual(plan.outcome().warnings, expected, provider)
  }
})

// ────────────────────────────────────────────────────────────────────────────
// installToolChoiceExtension — off/active/unavailable
// ────────────────────────────────────────────────────────────────────────────

test('I1: toolChoiceNone=false ⇒ estado off e NADA é registrado', () => {
  const registry = fakeRegistry()
  let reads = 0
  const observed = installDeps({ getExtensions: () => { reads += 1; return registry.extensions } })
  const handle = installToolChoiceExtension(observed.deps, { toolChoiceNone: false })
  assert.equal(handle.state(), 'off')
  assert.equal(reads, 0, 'nem lê o registro quando o opt-in está desligado')
  assert.equal(observed.effects, 0)
  assert.deepEqual(observed.warns, [])
  assert.deepEqual(registry.fields, [])
})

test('I2: opt-in ativo registra o campo e só injeta o valor em purpose="btw"', () => {
  const registry = fakeRegistry()
  const observed = installDeps({ getExtensions: () => registry.extensions })
  const handle = installToolChoiceExtension(observed.deps, { toolChoiceNone: true })
  assert.equal(handle.state(), 'active')
  assert.equal(observed.effects, 1)
  assert.deepEqual(registry.fields, ['tool_choice'])
  assert.equal(observed.labels.length, 1, 'efeito rotulado para o Cordis')
  const provider = registry.providers[0] as FakeExtensionRegistry['providers'][number]
  const signal = new AbortController().signal
  assert.deepEqual(provider.prepare({ body: {}, signal, purpose: 'btw' }), { value: { type: 'none' } })
  assert.equal(provider.prepare({ body: {}, signal }), undefined, 'pedido do pai (sem purpose) sem o campo')
  assert.equal(provider.prepare({ body: {}, signal, purpose: 'title' }), undefined, 'pedido auxiliar sem o campo')
  assert.deepEqual(observed.warns, [])
})

test('I3: registro ausente ⇒ unavailable com UMA linha de aviso (nunca lança)', () => {
  const observed = installDeps()
  let handle: ReturnType<typeof installToolChoiceExtension> | undefined
  assert.doesNotThrow(() => { handle = installToolChoiceExtension(observed.deps, { toolChoiceNone: true }) })
  assert.equal(handle?.state(), 'unavailable')
  assert.equal(observed.warns.length, 1)
  assert.match(observed.warns[0] as string, /^\[dsh-btw\] tool-choice-extension-unavailable — /)
})

test('I4: getExtensions lançando ⇒ unavailable (sem propagar a exceção)', () => {
  const observed = installDeps({ getExtensions: () => { throw new Error('boom') } })
  const handle = installToolChoiceExtension(observed.deps, { toolChoiceNone: true })
  assert.equal(handle.state(), 'unavailable')
  assert.equal(observed.warns.length, 1)
  assert.match(observed.warns[0] as string, /boom/)
})

test('I5: registro duplicado (register lança) ⇒ unavailable + aviso, nunca lança', () => {
  const registry = fakeRegistry({ duplicate: true })
  const observed = installDeps({ getExtensions: () => registry.extensions })
  let handle: ReturnType<typeof installToolChoiceExtension> | undefined
  assert.doesNotThrow(() => { handle = installToolChoiceExtension(observed.deps, { toolChoiceNone: true }) })
  assert.equal(handle?.state(), 'unavailable')
  assert.equal(observed.warns.length, 1)
  assert.match(observed.warns[0] as string, /já está registrado|already registered/)
})

test('I6: ctx.effect indisponível/lançando ⇒ unavailable (degradação segura)', () => {
  const registry = fakeRegistry()
  const observed = installDeps({ getExtensions: () => registry.extensions, effectThrows: true })
  const handle = installToolChoiceExtension(observed.deps, { toolChoiceNone: true })
  assert.equal(handle.state(), 'unavailable')
  assert.equal(observed.warns.length, 1)
  assert.match(observed.warns[0] as string, /INACTIVE_EFFECT/)
})

test('I7: logger que lança não derruba a instalação degradada', () => {
  const deps: ToolChoiceExtensionDeps = {
    getExtensions: () => undefined,
    effect: () => {},
    logger: { warn: () => { throw new Error('logger boom') } },
  }
  assert.doesNotThrow(() => { installToolChoiceExtension(deps, { toolChoiceNone: true }) })
})

test('I8: providerPolicyInfo mapeia o estado e é congelado', () => {
  assert.deepEqual(providerPolicyInfo('off'), { toolChoice: 'off' })
  assert.deepEqual(providerPolicyInfo('active'), { toolChoice: 'active' })
  assert.deepEqual(providerPolicyInfo('unavailable'), { toolChoice: 'unavailable' })
  assert.ok(Object.isFrozen(providerPolicyInfo('active')))
})

// ────────────────────────────────────────────────────────────────────────────
// Propriedade: 200 casos com PRNG seedado
// ────────────────────────────────────────────────────────────────────────────

/** Rotas da propriedade (mistura embutidas, desconhecidas e override). */
const PROPERTY_ROUTES = [
  { provider: 'deepseek-official', model: 'deepseek-flash' },
  { provider: 'deepseek-account', model: 'deepseek-v4-pro' },
  { provider: 'anthropic', model: 'claude-x' },
  { provider: 'openai', model: 'gpt-x' },
  { provider: 'azure', model: 'gpt-x' },
  { provider: 'gateway-x', model: 'm' },
  { provider: 'e2e-mock', model: 'm' },
] as const

/** Esforços que o modelo pode declarar na propriedade. */
const PROPERTY_EFFORTS = ['off', 'low', 'high', 'max', 'turbo'] as const

test('W1: propriedade (200 casos, PRNG seedado) — configure não muda referências nem cria chaves', (t) => {
  const seed = seedFromEnv()
  t.diagnostic(`seed=${seed}`)
  const prng = createPrng(seed)
  const sideEfforts = ['inherit', 'off', 'low', 'high', 'max', 'turbo'] as const
  for (let index = 0; index < 200; index += 1) {
    const families: Record<string, RouteFamily> = {}
    if (prng.bool(0.2)) families[prng.pick(PROPERTY_ROUTES).provider] = prng.pick(ROUTE_FAMILIES)
    const maxTokensByFamily: Partial<Record<RouteFamily, number>> = {}
    if (prng.bool(0.3)) maxTokensByFamily[prng.pick(ROUTE_FAMILIES)] = prng.pick([16, 100, 1024, 1536, 4096, 8192, 256000])
    const policy = policyWith({
      toolChoiceNone: prng.bool(),
      sideEffort: prng.pick(sideEfforts),
      maxTokens: prng.pick([16, 100, 1024, 1536, 4096, 8192, 256000]),
      maxTokensByFamily,
      sessionIdPolicy: prng.pick(['omit', 'pass-and-exclude'] as const),
      piAiSessionId: prng.pick(['inherit', 'omit', 'pass'] as const),
      families,
    })
    const route = resolveRoute(prng.pick(PROPERTY_ROUTES), policy)
    const plan = planSideCall(route, policy, prng.pick(['off', 'active', 'unavailable'] as const))
    const efforts = PROPERTY_EFFORTS.filter(() => prng.bool(0.5))
    const controls = frozenControls({
      ...prng.bool(0.5) ? { reasoningEffort: prng.pick(PROPERTY_EFFORTS) as ReasoningEffortId } : {},
      ...prng.bool(0.5) ? { temperature: prng.pick([0, 0.2, 1]) } : {},
      ...prng.bool(0.5) ? { maxTokens: prng.pick([16, 100, 1024, 2048, 4096, 8192, 256000]) } : {},
      ...prng.bool(0.3) ? { stop: prng.pick([['STOP'], ['a', 'b'], []]) } : {},
    })
    const snapshot = JSON.stringify(controls)
    const configured = plan.configure(controls, modelWith(efforts))
    // 1. O objeto de OPTIONS (messages/tools/toolHistory) nunca é tocado: o
    //    `configure` só devolve LlmCallControls; aqui provamos que espalhá-lo
    //    num GenerateOptions preserva as MESMAS referências.
    const messages = [{ role: 'user' as const, content: [] as never[] }]
    const tools = [{ name: 'lookup', description: 'd', parameters: {} }]
    const toolHistory = { tools: [], updates: [] }
    const options = { provider: route.provider, model: route.model, messages, tools, toolHistory, purpose: 'btw' as const }
    const applied = { ...options, ...configured }
    assert.equal(applied.messages, messages, `caso ${index}: messages por referência`)
    assert.equal(applied.tools, tools, `caso ${index}: tools por referência`)
    assert.equal(applied.toolHistory, toolHistory, `caso ${index}: toolHistory por referência`)
    // 2. Nenhuma chave proibida aparece (system/toolChoice/tool_choice).
    assert.equal('system' in configured, false, `caso ${index}: sem system`)
    assert.equal('toolChoice' in applied, false, `caso ${index}: sem toolChoice`)
    assert.equal('tool_choice' in applied, false, `caso ${index}: sem tool_choice`)
    // 3. `stop` removido e temperature herdada exatamente.
    assert.equal('stop' in configured, false, `caso ${index}: sem stop`)
    assert.equal(configured.temperature, controls.temperature, `caso ${index}: temperature herdada`)
    // 4. Inherit nunca escreve reasoningEffort; sempre herda o do pai quando não aplicado.
    if (policy.sideEffort === 'inherit' || configured.reasoningEffort !== undefined) {
      if (policy.sideEffort === 'inherit') {
        assert.equal(configured.reasoningEffort, controls.reasoningEffort, `caso ${index}: inherit`)
      }
    } else {
      assert.equal(configured.reasoningEffort, controls.reasoningEffort, `caso ${index}: herda quando não aplicado`)
    }
    // 5. Teto sempre positivo e nunca MAIOR que o do pai.
    assert.equal(typeof configured.maxTokens, 'number', `caso ${index}: teto presente`)
    assert.ok((configured.maxTokens as number) >= 16, `caso ${index}: teto >= 16`)
    if (controls.maxTokens !== undefined) {
      assert.ok((configured.maxTokens as number) <= controls.maxTokens, `caso ${index}: nunca aumenta o teto do pai`)
    }
    // 6. Entrada não mutada e ainda congelada.
    assert.equal(JSON.stringify(controls), snapshot, `caso ${index}: entrada intacta`)
    assert.ok(Object.isFrozen(controls), `caso ${index}: entrada ainda congelada`)
    // 7. Só chaves de LlmCallControls no resultado.
    for (const key of Object.keys(configured)) {
      assert.ok(['reasoningEffort', 'temperature', 'maxTokens'].includes(key), `caso ${index}: chave inesperada ${key}`)
    }
  }
})
