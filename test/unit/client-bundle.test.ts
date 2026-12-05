import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import vm from 'node:vm'
import { PLATFORM_MODULES } from '../../tsdown.config.ts'

const LIB_URL = new URL('../../lib/client.cjs', import.meta.url)
const MISSING = 'Erro: lib/client.cjs ausente — Solução: rode "pnpm run build" antes dos testes'
const BANNER = 'window.__ModuleLoader__.load({ id: "dsh-btw-sidecar", factory: (require) => {'
const INTRO = 'var module = { exports: {} }; var exports = module.exports;'
const FOOTER = 'return module.exports; } });'

/**
 * `document` mínimo do shell: o bundle resolve a condição `browser` e o
 * decodificador DOM de entidades (`decode-named-character-reference`) usa
 * `document.createElement('i')` no nível do módulo. O shell real sempre tem
 * `document`; o harness Node precisa do mínimo para avaliar os módulos.
 */
const DOCUMENT_STUB = { createElement: (): { innerHTML: string; textContent: string } => ({ innerHTML: '', textContent: '' }) }

before(() => {
  (globalThis as unknown as Record<string, unknown>)['document'] = DOCUMENT_STUB
})

after(() => {
  delete (globalThis as unknown as Record<string, unknown>)['document']
})

function bundleText(): string {
  assert.ok(existsSync(LIB_URL), MISSING)
  return readFileSync(LIB_URL, 'utf8')
}

interface LoadCall {
  readonly id: string
  readonly factory: (require: (specifier: string) => unknown) => Record<string, unknown>
}

/** `require` falso INERTE: um Proxy que devolve a si mesmo (PASSO 7). */
function inertRequire(): unknown {
  const target = function inertValue() {}
  const proxy: unknown = new Proxy(target, {
    get: () => proxy,
    apply: () => proxy,
    construct: () => proxy as object,
  })
  return proxy
}

function runBundle(): LoadCall[] {
  const calls: LoadCall[] = []
  const globalRecord = globalThis as unknown as Record<string, unknown>
  const previousWindow = globalRecord['window']
  globalRecord['window'] = {
    __ModuleLoader__: {
      load(options: LoadCall) {
        calls.push(options)
      },
    },
  }
  try {
    vm.runInThisContext(bundleText(), { filename: 'lib/client.cjs' })
  } finally {
    if (previousWindow === undefined) delete globalRecord['window']
    else globalRecord['window'] = previousWindow
  }
  return calls
}

test('banner, intro e footer exatos', () => {
  const text = bundleText()
  assert.ok(text.startsWith(BANNER), 'banner exato no início do bundle')
  assert.ok(text.includes(INTRO), 'intro exato presente')
  assert.ok(text.trimEnd().endsWith(FOOTER), 'footer exato no fim do bundle')
  assert.ok(!text.includes('sourceMappingURL'), 'sem sourcemap')
})

test('load chamado 1 vez com { id, factory }', () => {
  const calls = runBundle()
  assert.equal(calls.length, 1)
  assert.deepEqual(Object.keys(calls[0] ?? {}).sort(), ['factory', 'id'])
  assert.equal(calls[0]?.id, 'dsh-btw-sidecar')
  assert.equal(typeof calls[0]?.factory, 'function')
})

test('factory devolve exatamente { apply, inject }', () => {
  const calls = runBundle()
  const factory = calls[0]?.factory
  assert.equal(typeof factory, 'function')
  const exported = factory?.(() => inertRequire())
  assert.ok(exported !== undefined && exported !== null)
  assert.deepEqual(Object.keys(exported).sort(), ['apply', 'inject'])
  assert.deepEqual(Array.from(exported['inject'] as string[]), ['remote', 'slots', 'locale'])
})

test('todo require pedido e citado pertence a PLATFORM_MODULES (11 itens)', () => {
  assert.equal(PLATFORM_MODULES.length, 11)
  const requested = new Set<string>()
  const calls = runBundle()
  const factory = calls[0]?.factory
  factory?.((specifier: string) => {
    requested.add(specifier)
    return inertRequire()
  })
  const text = bundleText()
  for (const match of text.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) requested.add(match[1] ?? '')
  for (const specifier of requested) {
    assert.ok(
      (PLATFORM_MODULES as readonly string[]).includes(specifier),
      `require fora da tabela de módulos: ${specifier}`,
    )
  }
})

test('nenhuma string @deepseek-ai/ fora da tabela de módulos', () => {
  const text = bundleText()
  const found = new Set(text.match(/@deepseek-ai\/[A-Za-z0-9._-]+/g) ?? [])
  for (const specifier of found) {
    assert.ok((PLATFORM_MODULES as readonly string[]).includes(specifier), `baseline inesperada: ${specifier}`)
  }
})

test('apply() degrada sem tocar no shell quando o ctx é vazio', async () => {
  const calls = runBundle()
  const factory = calls[0]?.factory
  assert.equal(typeof factory, 'function')
  const exported = factory?.(() => inertRequire())
  const apply = exported?.['apply'] as (ctx: unknown) => Promise<unknown>
  assert.equal(typeof apply, 'function')
  const warnings: unknown[] = []
  const originalWarn = console.warn
  console.warn = (...args: unknown[]) => { warnings.push(args) }
  try {
    const dispose = await apply({})
    assert.equal(typeof dispose, 'function')
    await (dispose as () => Promise<void>)()
  } finally {
    console.warn = originalWarn
  }
  assert.equal(warnings.length, 1, 'exatamente 1 aviso de degradação')
  assert.match(String((warnings[0] as unknown[])[0]), /^\[dsh-btw\] /)
})
