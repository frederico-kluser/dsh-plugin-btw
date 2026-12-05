/**
 * Prova de projeção contra o DSH real (ROADMAP F3-06, PASSO 5; `test/dsh/`):
 * o schema Cordis do `/btw` é reconhecido pelo `Loader`/projetor do checkout e
 * projeta o MESMO JSON Schema 2020-12 que `Config.listConfigs` e
 * `--dump-config-schema` mostram (`createConfigProjector`, `isNativeConfigSchema`
 * e `LOADER_EXPRESSION_SCHEMA` de `<DSH>/packages/boot/app-boot/lib/index.js`).
 *
 * Sem `DSH_CHECKOUT` (ou sem o `app-boot` buildado) os casos PULAM, como os
 * demais testes `test/dsh/`; no Mac do ROADMAP o env é sempre definido.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BtwConfigSchema } from '../../src/host/config.ts'
import { DEFAULT_BTW_CONFIG } from '../../src/shared/config.ts'

/** Checkout do DSH (somente leitura) — mesmo nome do §6.2. */
const CHECKOUT = process.env['DSH_CHECKOUT']
const APP_BOOT = CHECKOUT === undefined
  ? undefined
  : join(CHECKOUT, 'packages', 'boot', 'app-boot', 'lib', 'index.js')

/** Motivo do skip (`false` = roda). */
const SKIP: string | false = APP_BOOT === undefined
  ? 'DSH_CHECKOUT não definido'
  : existsSync(APP_BOOT) ? false : `app-boot sem build em ${APP_BOOT}`

/** Nó de JSON Schema que este teste lê. */
interface JsonSchemaNode {
  readonly type?: string | readonly string[]
  readonly properties?: Record<string, JsonSchemaNode>
  readonly default?: unknown
  readonly description?: unknown
  readonly anyOf?: readonly JsonSchemaNode[]
  readonly 'x-cordis'?: Record<string, unknown>
}

/** Resultado de `project(root, prefix)` (mesmo do `Config.listConfigs`). */
interface Projection {
  readonly schema: JsonSchemaNode
  readonly definitions: Record<string, JsonSchemaNode>
  readonly acceptsMissing: boolean | 'unknown'
  readonly limitations: string[]
}

/** Subconjunto do `app-boot` que a prova usa. */
interface AppBootModule {
  isNativeConfigSchema(value: unknown): value is Record<string, unknown>
  createConfigProjector(): Promise<(root: unknown, prefix: string) => Projection>
  readonly LOADER_EXPRESSION_SCHEMA: Record<string, unknown>
}

/** Carga preguiçosa (uma vez) do módulo do checkout. */
let modulePromise: Promise<AppBootModule> | undefined
function loadAppBoot(): Promise<AppBootModule> {
  if (modulePromise === undefined) {
    assert.ok(APP_BOOT !== undefined)
    modulePromise = import(pathToFileURL(APP_BOOT).href) as Promise<AppBootModule>
  }
  return modulePromise
}

/** Projeta o schema do plugin UMA vez. */
let projectionPromise: Promise<Projection> | undefined
function projection(): Promise<Projection> {
  if (projectionPromise === undefined) {
    projectionPromise = (async () => {
      const { createConfigProjector } = await loadAppBoot()
      const project = await createConfigProjector()
      return project(BtwConfigSchema, 'config')
    })()
  }
  return projectionPromise
}

/** Campos VOLÁTEIS do schema (PASSO 2): lidos a cada operação, sem remontar. */
const VOLATILE_KEYS = [
  'enabled', 'history', 'limits', 'model', 'suffixFraming',
  'expanded', 'promotion', 'allowSubagentSessions', 'cost',
] as const
/** Campos ORDINÁRIOS: mudança remonta o plugin. */
const PLAIN_KEYS = ['persistence', 'privateJsonl', 'sessionIdPolicy', 'fallbackCommand'] as const

/**
 * O projetor envolve o nó RAIZ em `anyOf` (o `config` do Loader aceita um
 * `!!js` inerte no lugar do objeto; `docs/cordis-tutorial/05-config.md`):
 * `schema.anyOf[0].properties` é a forma usada pelo `Config.listConfigs`.
 * @param schema - nó raiz projetado.
 * @returns as propriedades do objeto de configuração.
 */
function rootProperties(schema: JsonSchemaNode): Record<string, JsonSchemaNode> {
  return schema.anyOf?.[0]?.properties ?? {}
}

test('Config is recognized as a native Schemastery schema', { skip: SKIP }, async () => {
  const { isNativeConfigSchema, LOADER_EXPRESSION_SCHEMA } = await loadAppBoot()
  assert.equal(isNativeConfigSchema(BtwConfigSchema), true, 'isNativeConfigSchema(BtwConfigSchema)')
  assert.equal(typeof LOADER_EXPRESSION_SCHEMA, 'object', '$defs.loaderExpression disponível')
})

test('projection lists every top-level key with default and description', { skip: SKIP }, async () => {
  const { schema } = await projection()
  const properties = rootProperties(schema)
  assert.deepEqual(Object.keys(properties).sort(), Object.keys(DEFAULT_BTW_CONFIG).sort())
  for (const key of Object.keys(properties)) {
    const node = properties[key] as JsonSchemaNode
    assert.notEqual(node.default, undefined, `${key}: default projetado`)
    assert.equal(typeof node.description, 'string', `${key}: description projetada`)
  }
})

test('volatile fields project x-cordis volatile and the others do not', { skip: SKIP }, async () => {
  const { schema } = await projection()
  const properties = rootProperties(schema)
  for (const key of VOLATILE_KEYS) {
    assert.equal(properties[key]?.['x-cordis']?.['volatile'], true, `${key}: x-cordis.volatile`)
  }
  for (const key of PLAIN_KEYS) {
    assert.notEqual(properties[key]?.['x-cordis']?.['volatile'], true, `${key}: não volátil`)
  }
})

test('acceptsMissing is true and the projection reports no limitations', { skip: SKIP }, async () => {
  const result = await projection()
  assert.equal(result.acceptsMissing, true)
  assert.deepEqual(result.limitations, [])
  assert.ok(result.schema.anyOf?.[0]?.properties !== undefined)
})
