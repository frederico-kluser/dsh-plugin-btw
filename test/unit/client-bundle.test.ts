import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import vm from 'node:vm'
import { PLATFORM_MODULES } from '../../tsdown.config.ts'

const LIB_URL = new URL('../../lib/client.cjs', import.meta.url)
const MISSING = 'Erro: lib/client.cjs ausente — Solução: rode "pnpm run build" antes dos testes'
const BANNER = 'window.__ModuleLoader__.load({ id: "dsh-btw-sidecar", factory: (require) => {'
const INTRO = 'var module = { exports: {} }; var exports = module.exports;'
const FOOTER = 'return module.exports; } });'

function bundleText(): string {
  assert.ok(existsSync(LIB_URL), MISSING)
  return readFileSync(LIB_URL, 'utf8')
}

interface LoadCall {
  readonly id: string
  readonly factory: (require: (specifier: string) => unknown) => Record<string, unknown>
}

function runBundle(logs: string[] = []): LoadCall[] {
  const calls: LoadCall[] = []
  const sandbox: Record<string, unknown> = {
    window: {
      __ModuleLoader__: {
        load(options: LoadCall) {
          calls.push(options)
        },
      },
    },
    console: {
      info: (...args: unknown[]) => logs.push(args.map(String).join(' ')),
      log: () => {},
      warn: () => {},
      error: () => {},
    },
  }
  sandbox['globalThis'] = sandbox
  vm.createContext(sandbox)
  vm.runInContext(bundleText(), sandbox)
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
  const exported = factory?.((specifier: string) => {
    throw new Error(`require inesperado: ${specifier}`)
  })
  assert.ok(exported !== undefined && exported !== null)
  assert.deepEqual(Object.keys(exported).sort(), ['apply', 'inject'])
  assert.ok(Array.isArray(exported['inject']))
})

test('todo require pedido e citado pertence a PLATFORM_MODULES (11 itens)', () => {
  assert.equal(PLATFORM_MODULES.length, 11)
  const requested = new Set<string>()
  const calls = runBundle()
  const factory = calls[0]?.factory
  factory?.((specifier: string) => {
    requested.add(specifier)
    return {}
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

test('STUB-ONLY (F2-02 remove): apply() não toca ctx e loga 1 linha [dsh-btw] ativo', () => {
  const logs: string[] = []
  const calls = runBundle(logs)
  const factory = calls[0]?.factory
  assert.equal(typeof factory, 'function')
  const exported = factory?.(() => ({}))
  const apply = exported?.['apply'] as (ctx: unknown) => unknown
  assert.equal(typeof apply, 'function')
  let touched = 0
  const ctx = new Proxy(
    {},
    {
      get() {
        touched += 1
        throw new Error('apply() não pode tocar no ctx neste estágio')
      },
    },
  )
  assert.equal(apply(ctx), undefined)
  assert.equal(touched, 0)
  assert.equal(logs.length, 1)
  assert.ok(logs[0]?.includes('[dsh-btw] ativo'))
})
