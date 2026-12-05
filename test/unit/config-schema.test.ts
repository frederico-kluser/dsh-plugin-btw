/**
 * Configuração como schema Cordis (ROADMAP F3-06, PASSO 5; §5.4; ADR-11/AD-14).
 *
 * Os 14 casos nomeados do PASSO 5: defaults do §5.4, paridade de chaves com
 * `DEFAULT_BTW_CONFIG`, faixas iguais às de `resolveConfig`, merge de parcial,
 * inválidos com caminho + mensagem acionável, chaves desconhecidas (o schema
 * deixa passar; `readConfig` rejeita), campos voláteis como referências,
 * serialização com defaults/descrições/marcador, todo campo folha documentado,
 * os avisos do `analyzeConfig`, `readConfig` plano × volátil, e o leitor
 * reativo (`createConfigReader`) + leitura por uso no `BtwCore`.
 *
 * Tudo offline e determinístico: sem DSH, sem rede, sem `sleep`.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Context } from '@deepseek-ai/cordis'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import {
  analyzeConfig,
  BtwConfigSchema,
  createConfigReader,
  readConfig,
} from '../../src/host/config.ts'
import { BtwCore } from '../../src/host/service.ts'
import type { BtwCoreDeps } from '../../src/host/service.ts'
import {
  BTW_CONFIG_RANGES,
  BtwConfigError,
  DEFAULT_BTW_CONFIG,
  resolveConfig,
} from '../../src/shared/config.ts'
import type { BtwConfig, DeepPartial } from '../../src/shared/config.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'

// ────────────────────────────────────────────────────────────────────────────
// Helpers de inspeção do schema (o grafo Schemastery é duck-typed)
// ────────────────────────────────────────────────────────────────────────────

/** Visão estrutural de um nó do schema (não depende do tipo do pacote). */
interface SchemaNode {
  readonly type?: string
  readonly dict?: Record<string, SchemaNode>
  readonly inner?: SchemaNode
  readonly list?: readonly SchemaNode[]
  readonly meta?: {
    readonly default?: unknown
    readonly description?: unknown
    readonly volatile?: boolean
    readonly required?: boolean
  }
}

/** Raiz do schema, vista estruturalmente. */
const ROOT = BtwConfigSchema as unknown as SchemaNode

/** Valida um valor cru contra o schema (a assinatura inferida é fechada demais para parciais de teste). */
const validate = BtwConfigSchema as unknown as (data?: unknown) => unknown

/** `true` para objeto simples. */
function isPlain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Caminhos de TODA chave de um objeto aninhado (objetos inclusive, folhas inclusive). */
function keyPaths(value: unknown, prefix = ''): string[] {
  if (!isPlain(value)) return []
  return Object.keys(value).flatMap((key) => {
    const path = prefix === '' ? key : `${prefix}.${key}`
    const child = value[key]
    return isPlain(child) ? [path, ...keyPaths(child, path)] : [path]
  })
}

/** Caminhos de chave do schema (só nós `object`/`dict` têm filhos). */
function schemaKeyPaths(node: SchemaNode, prefix = ''): string[] {
  if (node.dict === undefined) return []
  return Object.keys(node.dict).flatMap((key) => {
    const path = prefix === '' ? key : `${prefix}.${key}`
    const child = node.dict?.[key]
    if (child === undefined) return [path]
    return [path, ...schemaKeyPaths(child, path)]
  })
}

/** Monta `{a:{b:value}}` a partir de um caminho com pontos. */
function partialOf(path: string, value: unknown): Record<string, unknown> {
  const parts = path.split('.')
  const build = (keys: readonly string[], leaf: unknown): Record<string, unknown> => {
    const root: Record<string, unknown> = {}
    let cursor = root
    for (const key of keys.slice(0, -1)) {
      const next: Record<string, unknown> = {}
      cursor[key] = next
      cursor = next
    }
    cursor[keys.at(-1) as string] = leaf
    return root
  }
  return build(parts, value)
}

/** `true` quando o schema aceita o parcial (sem lançar). */
function schemaAccepts(partial: Record<string, unknown>): boolean {
  try {
    validate(partial)
    return true
  } catch {
    return false
  }
}

/** `true` quando `resolveConfig` aceita o parcial. */
function resolveAccepts(partial: Record<string, unknown>): boolean {
  try {
    resolveConfig(partial as DeepPartial<BtwConfig>)
    return true
  } catch {
    return false
  }
}

/** Config efetiva com o override dado (via `resolveConfig`). */
function configWith(partial: DeepPartial<BtwConfig>): BtwConfig {
  return resolveConfig(partial)
}

/** Símbolo de escrita das referências voláteis (protocolo do `cosmokit`). */
const VOLATILE_WRITE = Symbol.for('cosmokit.volatile.write')

/**
 * Referência volátil falsa com escrita para os testes do leitor. O símbolo do
 * protocolo é acrescentado em runtime (`defineProperty`), como o `cosmokit`
 * faz; o tipo expõe `write()` porque `Symbol.for(...)` não é `unique symbol`.
 */
function fakeRef<T>(initial: T): { get(): T; write(next: T): void } {
  let value = initial
  const ref = {
    get: (): T => value,
    write: (next: T): void => { value = next },
  }
  Object.defineProperty(ref, VOLATILE_WRITE, { value: ref.write })
  return ref
}

// ────────────────────────────────────────────────────────────────────────────
// PASSO 5 — config-schema (14 casos nomeados)
// ────────────────────────────────────────────────────────────────────────────

test('schema defaults resolve to DEFAULT_BTW_CONFIG (the ROADMAP 5.4 table)', () => {
  const validated = validate({})
  assert.deepEqual(readConfig(validated), DEFAULT_BTW_CONFIG)
})

test('schema keys, nested keys included, equal the keys of DEFAULT_BTW_CONFIG', () => {
  const fromSchema = schemaKeyPaths(ROOT).filter(path => path !== 'cost.pricingOverride')
  // `cost.pricingOverride` é o único extra DOCUMENTADO (opcional no §5.4: o
  // default é `{}`, omitido por `readConfig` para casar com DEFAULT_BTW_CONFIG).
  assert.ok(schemaKeyPaths(ROOT).includes('cost.pricingOverride'))
  assert.deepEqual(fromSchema.sort(), keyPaths(DEFAULT_BTW_CONFIG).sort())
})

test('schema ranges match resolveConfig at min, max and one step outside', () => {
  for (const [path, [min, max]] of Object.entries(BTW_CONFIG_RANGES)) {
    const withLimits = (value: number): Record<string, unknown> => {
      const partial = partialOf(path, value)
      // `maxActivePerSession` é validado contra o global por `resolveConfig`:
      // no teto 16 ele exige o global no teto 64 (ambos dentro da tabela).
      if (path === 'limits.maxActivePerSession') {
        const limits = partial['limits'] as Record<string, unknown>
        limits['maxActiveGlobal'] = 64
      }
      return partial
    }
    assert.equal(schemaAccepts(withLimits(min)), true, `${path} aceita o mínimo ${min}`)
    assert.equal(schemaAccepts(withLimits(max)), true, `${path} aceita o máximo ${max}`)
    assert.equal(schemaAccepts(withLimits(min - 1)), false, `${path} rejeita ${min - 1}`)
    assert.equal(schemaAccepts(withLimits(max + 1)), false, `${path} rejeita ${max + 1}`)
    assert.equal(resolveAccepts(withLimits(min)), true, `${path}: resolveConfig aceita ${min}`)
    assert.equal(resolveAccepts(withLimits(max)), true, `${path}: resolveConfig aceita ${max}`)
    assert.equal(resolveAccepts(withLimits(min - 1)), false, `${path}: resolveConfig rejeita ${min - 1}`)
    assert.equal(resolveAccepts(withLimits(max + 1)), false, `${path}: resolveConfig rejeita ${max + 1}`)
  }
})

test('a partial override keeps the other nested defaults', () => {
  const validated = validate({
    limits: { watchdogMs: 60000 },
    history: { maxExchanges: 5 },
    persistence: 'none',
  })
  const config = readConfig(validated)
  assert.equal(config.limits.watchdogMs, 60000)
  assert.equal(config.history.maxExchanges, 5)
  assert.equal(config.persistence, 'none')
  assert.equal(config.limits.maxQuestionChars, DEFAULT_BTW_CONFIG.limits.maxQuestionChars)
  assert.equal(config.limits.maxAnswerBytes, DEFAULT_BTW_CONFIG.limits.maxAnswerBytes)
  assert.equal(config.model.maxTokens, DEFAULT_BTW_CONFIG.model.maxTokens)
  assert.deepEqual(config.promotion, DEFAULT_BTW_CONFIG.promotion)
})

test('providerPolicy passes the schema and readConfig keeps only the opt-in switches', () => {
  const validated = validate({
    providerPolicy: {
      toolChoiceNone: true,
      piAiSessionId: 'pass',
      families: { 'acme-gateway': 'pi-ai' },
      maxTokensByFamily: { 'pi-ai': 2048 },
    },
  })
  const config = readConfig(validated)
  assert.equal(config.providerPolicy.toolChoiceNone, true)
  assert.equal(config.providerPolicy.piAiSessionId, 'pass')
  assert.deepEqual(config.providerPolicy.families, { 'acme-gateway': 'pi-ai' })
  assert.deepEqual(config.providerPolicy.maxTokensByFamily, { 'pi-ai': 2048 })
  // O resto do bloco segue o padrão (tudo desligado).
  assert.equal(readConfig(validate({})).providerPolicy.toolChoiceNone, false)
})

test('invalid values fail through readConfig with a path and the message format Erro … — Solução …', () => {
  const cases: Array<[DeepPartial<BtwConfig>, string]> = [
    [{ persistence: 'disk' as never }, 'persistence'],
    [{ history: { maxExchanges: 0 } }, 'history.maxExchanges'],
    [{ limits: { maxQuestionChars: -1 } }, 'limits.maxQuestionChars'],
    [{ promotion: { delivery: 'both' as never } }, 'promotion.delivery'],
    [{ limits: { maxActivePerSession: 5, maxActiveGlobal: 2 } }, 'limits.maxActivePerSession'],
    [{ providerPolicy: { piAiSessionId: 'side' as never } }, 'providerPolicy.piAiSessionId'],
    [{ providerPolicy: { families: { 'acme-gateway': 'mainframe' as never } } }, 'providerPolicy.families.acme-gateway'],
    [{ providerPolicy: { maxTokensByFamily: { deepseek: 8 } } }, 'providerPolicy.maxTokensByFamily.deepseek'],
  ]
  for (const [partial, path] of cases) {
    assert.throws(
      () => readConfig(partial),
      (error: unknown) => {
        assert.ok(error instanceof BtwConfigError, `${path}: deve lançar BtwConfigError`)
        assert.ok(error.problems.some(problem => problem.path === path), `${path}: caminho do problema`)
        assert.match(error.message, /^Erro: .+ — Solução: .+/m)
        return true
      },
    )
  }
})

test('unknown keys pass the schema and are rejected by readConfig, listing the valid ones', () => {
  const validated = validate({ limitz: {}, limits: { watchdog: {} } })
  assert.throws(
    () => readConfig(validated),
    (error: unknown) => {
      assert.ok(error instanceof BtwConfigError)
      const paths = error.problems.map(problem => problem.path)
      assert.ok(paths.includes('limitz'), 'chave de topo desconhecida listada')
      assert.ok(paths.includes('limits.watchdog'), 'chave aninhada desconhecida listada')
      assert.match(error.message, /válidas:/)
      assert.match(error.message, /limitz/)
      return true
    },
  )
})

test('volatile fields are references read with get() and the others are plain', () => {
  const validated = validate({}) as Record<string, unknown>
  const volatile = [
    'enabled', 'history', 'limits', 'model', 'suffixFraming',
    'expanded', 'promotion', 'allowSubagentSessions', 'cost',
  ] as const
  const plain = ['persistence', 'privateJsonl', 'sessionIdPolicy', 'fallbackCommand'] as const
  for (const key of volatile) {
    const value = validated[key] as { get?: unknown } | undefined
    assert.equal(typeof value?.get, 'function', `${key} deve ser referência volátil`)
    assert.ok(value !== null && typeof value === 'object' && VOLATILE_WRITE in value, `${key}: protocolo volátil`)
  }
  for (const key of plain) {
    const value = validated[key] as { get?: unknown } | undefined
    assert.notEqual(typeof value?.get, 'function', `${key} não é referência volátil`)
  }
})

test('serialized schema keeps defaults, descriptions and the volatile marker', () => {
  interface SerializedNode {
    readonly dict?: Record<string, number>
    readonly meta?: { readonly default?: unknown; readonly description?: unknown; readonly volatile?: boolean }
  }
  const json = JSON.parse(JSON.stringify(BtwConfigSchema)) as {
    readonly uid: number
    readonly refs: Record<string, SerializedNode>
  }
  const node = (uid: number | undefined): SerializedNode => {
    assert.equal(typeof uid, 'number')
    const found = json.refs[String(uid)]
    assert.ok(found !== undefined, `nó serializado ${String(uid)}`)
    return found
  }
  const root = node(json.uid)
  const enabled = node(root.dict?.['enabled'])
  assert.equal(enabled.meta?.default, true)
  assert.equal(typeof enabled.meta?.description, 'string')
  assert.equal(enabled.meta?.volatile, true)
  const persistence = node(root.dict?.['persistence'])
  assert.equal(persistence.meta?.volatile, undefined)
  assert.equal(persistence.meta?.default, DEFAULT_BTW_CONFIG.persistence)
  const limits = node(root.dict?.['limits'])
  assert.equal(limits.meta?.volatile, true)
  const questionChars = node(limits.dict?.['maxQuestionChars'])
  assert.equal(questionChars.meta?.default, DEFAULT_BTW_CONFIG.limits.maxQuestionChars)
  assert.equal(typeof questionChars.meta?.description, 'string')
})

test('every leaf has a description', () => {
  const missing: string[] = []
  const visit = (node: SchemaNode, path: string): void => {
    if (node.type === 'object' && node.dict !== undefined) {
      for (const [key, child] of Object.entries(node.dict)) visit(child, path === '' ? key : `${path}.${key}`)
      return
    }
    if (node.type === 'dict' && node.inner !== undefined) {
      visit(node.inner, path)
      return
    }
    if (typeof node.meta?.description !== 'string') missing.push(path)
  }
  visit(ROOT, '')
  assert.deepEqual(missing, [])
})

test('analyzeConfig reports each documented warning and nothing else', () => {
  assert.deepEqual(analyzeConfig(DEFAULT_BTW_CONFIG).warnings, [])
  const cases: Array<[DeepPartial<BtwConfig>, readonly string[]]> = [
    [{ fallbackCommand: { enabled: true } }, ['fallbackCommand.enabled']],
    [{ model: { sideEffort: 'high' } }, ['model.sideEffort']],
    [{ sessionIdPolicy: 'pass-and-exclude' }, ['sessionIdPolicy']],
    [{ allowSubagentSessions: true }, ['allowSubagentSessions']],
    [{ providerPolicy: { toolChoiceNone: true } }, ['providerPolicy.toolChoiceNone']],
    [{ persistence: 'private-jsonl' }, ["persistence='private-jsonl'"]],
    [
      { persistence: 'private-jsonl', privateJsonl: { maxRecords: 10 }, history: { maxExchanges: 20 } },
      ["persistence='private-jsonl'", 'privateJsonl.maxRecords'],
    ],
  ]
  for (const [partial, expected] of cases) {
    const { warnings } = analyzeConfig(configWith(partial))
    assert.equal(warnings.length, expected.length, `avisos de ${JSON.stringify(partial)}: ${warnings.join(' | ')}`)
    for (const [index, needle] of expected.entries()) {
      assert.match(warnings[index] as string, /^dsh-btw-sidecar: .+ — .+$/)
      assert.ok((warnings[index] as string).includes(needle), `${expected[index]}: ${warnings[index]}`)
    }
  }
})

test('readConfig accepts plain values and volatile references and returns a frozen BtwConfig without an empty pricingOverride', () => {
  const fromPlain = readConfig({ limits: { watchdogMs: 60000 } })
  assert.equal(fromPlain.limits.watchdogMs, 60000)
  const fromRefs = readConfig({
    enabled: fakeRef(false),
    history: fakeRef({ maxExchanges: 7 }),
    cost: fakeRef({ show: false }),
  })
  assert.equal(fromRefs.enabled, false)
  assert.equal(fromRefs.history.maxExchanges, 7)
  assert.equal(fromRefs.cost.show, false)
  assert.deepEqual(fromRefs.cost, { show: false })
  const fromSchema = readConfig(validate({ cost: { pricingOverride: {} } }))
  assert.equal(Object.hasOwn(fromSchema.cost, 'pricingOverride'), false)
  assert.deepEqual(fromSchema.cost, { show: true })
  assert.ok(Object.isFrozen(fromSchema))
  assert.ok(Object.isFrozen(fromSchema.limits))
  assert.ok(Object.isFrozen(fromSchema.cost))
})

test('createConfigReader memoizes by snapshot identity, keeps the last valid snapshot on an invalid update and reports it once', () => {
  const history = fakeRef({ maxExchanges: 5 })
  const invalid: BtwConfigError[] = []
  const getConfig = createConfigReader({ history }, { onInvalid: error => invalid.push(error) })
  const first = getConfig()
  assert.equal(first.history.maxExchanges, 5)
  assert.equal(getConfig(), first, 'mesmo snapshot ⇒ mesmo BtwConfig (memoizado)')
  history.write({ maxExchanges: 0 })
  assert.equal(getConfig(), first, 'atualização inválida devolve o último snapshot válido')
  assert.equal(invalid.length, 1)
  assert.equal(getConfig(), first)
  assert.equal(invalid.length, 1, 'onInvalid uma vez por mensagem distinta')
  history.write({ maxExchanges: 7 })
  const updated = getConfig()
  assert.notEqual(updated, first)
  assert.equal(updated.history.maxExchanges, 7)
})

test('createConfigReader calls onChange with the changed keys', () => {
  const history = fakeRef({ maxExchanges: 5 })
  const limits = fakeRef({ ...DEFAULT_BTW_CONFIG.limits })
  const changed: string[][] = []
  const getConfig = createConfigReader(
    { history, limits },
    { onChange: keys => changed.push([...keys]) },
  )
  getConfig()
  history.write({ maxExchanges: 6 })
  limits.write({ ...DEFAULT_BTW_CONFIG.limits, watchdogMs: 60000 })
  getConfig()
  assert.deepEqual(changed, [['history', 'limits']])
})

// ────────────────────────────────────────────────────────────────────────────
// BtwCore lê a config por uso (F3-06, PASSO 5)
// ────────────────────────────────────────────────────────────────────────────

/** Mensagem `user` mínima para o prefixo balanceado. */
function fakeUserMessage(text: string): unknown {
  return { id: 'fake-m-1', role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
}

/** Stream roteirizado mínimo. */
async function* chunksOf(script: readonly StreamChunk[]): AsyncGenerator<StreamChunk> {
  for (const chunk of script) yield chunk
}

/** Compat "ok" injetável (não depende do probe do DSH). */
function okCompat(): NonNullable<BtwCoreDeps['compat']> {
  return {
    degraded: false,
    problemSummary: '',
    compatError: () => undefined,
    reprobe: () => ({ ok: true, problems: [], warnings: [], features: {} as never }),
    dispose: () => {},
  }
}

/** Mundo falso mínimo do `ctx` (mesmo formato da F1-07, sem o checkout do DSH). */
function fakeWorld(script: readonly StreamChunk[]): { ctx: Context; dispatched: Array<Record<string, unknown>> } {
  const header = { config: { provider: 'fake', model: 'fake-model' } }
  const session = {
    id: 'fake-session',
    header: {},
    requestHeader: () => header,
    deriveMessages: () => [fakeUserMessage('pergunta do pai')],
    toolHistory: () => ({ tools: [], updates: [] }),
  }
  const agent = { id: 'fake-session', session, status: 'idle' }
  const dispatched: Array<Record<string, unknown>> = []
  const services = new Map<string, unknown>()
  services.set('agents', {
    get: (id: unknown) => (String(id) === 'fake-session' ? agent : undefined),
    list: () => [agent],
    turnBoundaryOf: () => ({ openTurnStartSeq: null, lastStepStartSeq: null, lastStepBoundary: null, lastTurn: 0 }),
  })
  services.set('llm', {
    async prepareCall(
      config: { provider: string, model: string } & Record<string, unknown>,
      _signal: AbortSignal | undefined,
      configure: ((controls: Record<string, unknown>, model: Record<string, unknown>) => Record<string, unknown>) | undefined,
    ): Promise<unknown> {
      const controls: Record<string, unknown> = {
        reasoningEffort: config['reasoningEffort'],
        temperature: config['temperature'],
        maxTokens: config['maxTokens'],
        stop: config['stop'],
      }
      const resolved = configure === undefined
        ? controls
        : configure(controls, { provider: config.provider, id: config.model, name: config.model })
      return {
        config: { provider: config.provider, model: config.model, ...resolved },
        retryPolicy: {},
        adapterDefaults: {},
        stream(options: Record<string, unknown>) {
          dispatched.push(options)
          return chunksOf(script)
        },
      }
    },
    stream() {
      throw new Error('fake llm stream should not be called directly')
    },
  })
  const ctx = {
    get: (name: string) => services.get(name),
    on: () => () => {},
    effect: (body: () => () => void) => body(),
    logger: { warn: () => {}, info: () => {}, error: () => {} },
  }
  return { ctx: ctx as unknown as Context, dispatched }
}

/** Drena um gerador de chunks. */
async function drain(gen: AsyncIterable<BtwChunk>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

/** Texto longo o bastante para estourar um `maxAnswerBytes` pequeno. */
const LONG_ANSWER = 'a'.repeat(2048)

test('BtwCore reads config per use: a volatile update changes the next ask but not the one in flight', async () => {
  const script: StreamChunk[] = [
    { type: 'text-delta', index: 0, text: LONG_ANSWER },
    { type: 'usage', usage: { inputTokens: 10, outputTokens: 20 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
  const world = fakeWorld(script)
  let current = resolveConfig()
  const core = new BtwCore(world.ctx, undefined, {
    compat: okCompat(),
    getConfig: () => current,
  })

  // 1.º pedido: SNAPSHOT de admissão (1536 tokens, resposta até 256 KiB).
  const inFlight = core.ask('fake-session', 'x'.repeat(10))[Symbol.asyncIterator]()
  const first = await inFlight.next()
  assert.equal(first.done, false)
  assert.equal((first.value as BtwChunk).kind, 'accepted')

  // Atualização volátil depois da admissão: o pedido EM VOO mantém o snapshot.
  current = resolveConfig({ model: { maxTokens: 32 }, limits: { maxAnswerBytes: 1024, maxQuestionChars: 5 } })
  const rest: BtwChunk[] = []
  for (;;) {
    const step = await inFlight.next()
    if (step.done === true) break
    rest.push(step.value)
  }
  assert.equal(world.dispatched[0]?.['maxTokens'], DEFAULT_BTW_CONFIG.model.maxTokens, 'em voo: maxTokens antigo')
  const done = rest.at(-1)
  assert.equal(done?.kind, 'done')
  if (done?.kind === 'done') {
    assert.equal(done.exchange.answer, LONG_ANSWER, 'em voo: orçamento de resposta antigo (sem truncar)')
  }
  assert.equal(rest.some(chunk => chunk.kind === 'degraded'), false)

  // Próximo pedido: a MESMA atualização já vale (inclusive 1→2 no LimitsGuard).
  const nextChunks = await drain(core.ask('fake-session', 'x'.repeat(10)))
  const tooLong = nextChunks.at(-1)
  assert.equal(tooLong?.kind, 'error')
  if (tooLong?.kind === 'error') assert.equal(tooLong.code, 'btw/too-long')

  current = resolveConfig({ model: { maxTokens: 32 }, limits: { maxQuestionChars: 100 } })
  const second = await drain(core.ask('fake-session', 'x'))
  assert.equal(second.at(-1)?.kind, 'done')
  assert.equal(world.dispatched[1]?.['maxTokens'], 32, 'novo pedido: maxTokens novo')

  // maxActivePerSession 1→2 via LimitsGuard: o 2.º pedido em voo é barrado...
  current = resolveConfig()
  const holder = core.ask('fake-session', 'primeira')[Symbol.asyncIterator]()
  await holder.next() // admission: 1 slot ocupado
  const busy = await drain(core.ask('fake-session', 'segunda'))
  const busyChunk = busy.at(-1)
  assert.equal(busyChunk?.kind, 'error')
  if (busyChunk?.kind === 'error') {
    assert.equal(busyChunk.code, 'btw/busy')
    assert.equal(busyChunk.retryable, true)
  }
  // ...e, com `maxActivePerSession` atualizado, um novo pedido é admitido.
  current = resolveConfig({ limits: { maxActivePerSession: 2 } })
  const admitted = await drain(core.ask('fake-session', 'terceira'))
  assert.equal(admitted.at(-1)?.kind, 'done')
  await core.dispose()
})
