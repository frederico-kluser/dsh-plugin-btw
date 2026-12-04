/**
 * Self-tests of `test/helpers/dsh-loader.ts` (F1-06).
 *
 * Covers: `DSH_CHECKOUT` resolution, skip messages (with and without the
 * variable, and for a checkout whose `lib/` was never built), memoization,
 * `pluginOf` DRIFT detection per library, and the singleton guarantee that makes
 * `instanceof` work (`LlmAdapter` comes from the checkout, never from a second
 * copy).
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  DSH_LIBS, type DshLib, dshCheckout, dshSkip, loadDsh, missingLibs, pluginOf,
} from '../../helpers/dsh-loader.ts'
import { createScriptedAdapter } from '../../helpers/scripted-adapter.ts'

const ROOT = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))))
const skip = dshSkip()
const EMPTY_ENV: NodeJS.ProcessEnv = {}

/** A directory that looks like a checkout root but was never built. */
function notBuiltCheckout(): string {
  const directory = mkdtempSync(join(tmpdir(), 'btw-loader-not-built-'))
  writeFileSync(join(directory, 'package.json'), '{}\n')
  return directory
}

/** Libraries whose module default export is the service class (DEFAULT shape). */
const DEFAULT_EXPORT_LIBS: readonly DshLib[] = [
  'llm', 'session', 'sessionProjection', 'tools', 'systemPrompt', 'agent', 'agentLoop',
  'deepseekAuth', 'deepseekExtensions',
]

/** Libraries mounted as `{ name, apply, inject? }` namespaces (NAMESPACE shape). */
const NAMESPACE_LIBS: readonly DshLib[] = [
  'llmDeepseekApiKey', 'sessionLogDeepseek', 'sessionCheckpointPolicy',
  'sessionPersistenceJsonl', 'toolRegistryNative',
]

describe('dsh-loader: resolução do checkout (sem DSH_CHECKOUT)', () => {
  it('dshCheckout devolve undefined sem a variável', () => {
    assert.equal(dshCheckout(EMPTY_ENV), undefined)
  })

  it('dshCheckout devolve o caminho quando há package.json lá', () => {
    assert.equal(dshCheckout({ DSH_CHECKOUT: ROOT }), ROOT)
  })

  it('dshCheckout recusa um diretório sem package.json', () => {
    const directory = mkdtempSync(join(tmpdir(), 'btw-loader-empty-'))
    try {
      assert.equal(dshCheckout({ DSH_CHECKOUT: directory }), undefined)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('dshSkip nomeia DSH_CHECKOUT e os caminhos ausentes', () => {
    const reason = dshSkip(['llm', 'cordis'], EMPTY_ENV)
    assert.equal(typeof reason, 'string')
    assert.match(reason as string, /DSH_CHECKOUT/)
    assert.match(reason as string, /packages\/llm\/llm\/lib\/index\.js/)
    assert.match(reason as string, /vendor\/cordis\/lib\/index\.js/)
  })

  it('missingLibs lista todos os caminhos de um checkout inexistente', () => {
    const missing = missingLibs(['llm', 'session'], '/nonexistent-btw-checkout')
    assert.deepEqual(missing, ['packages/llm/llm/lib/index.js', 'packages/core/session/lib/index.js'])
  })

  it('loadDsh rejeita sem checkout nomeando DSH_CHECKOUT', async () => {
    await assert.rejects(loadDsh(['cordis'], EMPTY_ENV), /DSH_CHECKOUT/)
  })

  it('checkout não buildado: skip e loadDsh nomeiam os caminhos lib/ ausentes', async () => {
    const checkout = notBuiltCheckout()
    try {
      const env = { DSH_CHECKOUT: checkout }
      assert.equal(dshCheckout(env), checkout)
      const reason = dshSkip(['llm', 'session'], env)
      assert.equal(typeof reason, 'string')
      assert.match(reason as string, /packages\/llm\/llm\/lib\/index\.js/)
      assert.match(reason as string, /packages\/core\/session\/lib\/index\.js/)
      await assert.rejects(loadDsh(['llm', 'session'], env), (error: Error) => {
        assert.match(error.message, /missing built modules/)
        assert.match(error.message, /packages\/llm\/llm\/lib\/index\.js/)
        assert.match(error.message, /packages\/core\/session\/lib\/index\.js/)
        return true
      })
      // A rejected load stays memoized per (checkout, libs): same promise object.
      const first = loadDsh(['llm'], env)
      const second = loadDsh(['llm'], env)
      assert.equal(first, second)
      await first.catch(() => {})
    } finally {
      rmSync(checkout, { recursive: true, force: true })
    }
  })

  it('memoização: mesma promessa para o mesmo checkout e o mesmo conjunto de libs', async () => {
    const first = loadDsh(['llm', 'session'], EMPTY_ENV)
    const second = loadDsh(['llm', 'session'], EMPTY_ENV)
    const reversed = loadDsh(['session', 'llm'], EMPTY_ENV)
    assert.equal(first, second)
    assert.notEqual(first, reversed)
    // Settle every rejected promise this test created (no unhandled rejection).
    await Promise.allSettled([first, reversed])
  })

  it('DSH_LIBS cobre as 20 chaves do kit e os caminhos lib/index.js', () => {
    assert.equal(Object.keys(DSH_LIBS).length, 20)
    for (const [key, relative] of Object.entries(DSH_LIBS)) {
      assert.equal(typeof relative, 'string', key)
      assert.ok(relative.length > 0, key)
    }
  })
})

describe('dsh-loader: checkout real', { skip }, () => {
  it('carrega o checkout buildado e expõe o caminho', async () => {
    const dsh = await loadDsh()
    assert.equal(dsh.checkout, dshCheckout() as string)
    assert.equal(typeof dsh.cordis.Context, 'function')
    assert.equal(typeof dsh.llm.LlmRuntime, 'function')
    assert.equal(typeof dsh.session.SessionStore, 'function')
    assert.equal(typeof dsh.session.Session, 'function')
  })

  it('o Context do checkout é um único singleton (instâncias funcionam)', async () => {
    const dsh = await loadDsh()
    const context = new dsh.cordis.Context()
    assert.ok(context instanceof dsh.cordis.Context)
    await context.fiber.dispose()
  })

  it('o adapter do kit é instanceof o LlmAdapter do checkout', async () => {
    const dsh = await loadDsh()
    const handle = createScriptedAdapter(dsh)
    assert.ok(handle.adapter instanceof dsh.llm.LlmAdapter)
    assert.equal(handle.adapter.constructor.name, 'ScriptedAdapter')
  })

  it('pluginOf: shape DEFAULT de cada lib de serviço', async () => {
    const dsh = await loadDsh()
    for (const key of DEFAULT_EXPORT_LIBS) {
      const plugin = pluginOf(dsh, key)
      assert.equal(typeof plugin, 'function', `pluginOf("${key}") deveria ser uma classe (default export)`)
      const namespace = dsh[key] as { default?: unknown }
      assert.equal(plugin, namespace.default, `pluginOf("${key}") deveria devolver mod.default`)
    }
  })

  it('pluginOf: shape NAMESPACE de cada plugin `{ name, apply }`', async () => {
    const dsh = await loadDsh()
    for (const key of NAMESPACE_LIBS) {
      const plugin = pluginOf(dsh, key) as { name?: unknown; apply?: unknown; default?: unknown }
      assert.equal(plugin.default, undefined, `"${key}" não deveria ter default no alpha.3`)
      assert.equal(typeof plugin.name, 'string', `"${key}" sem name`)
      assert.equal(typeof plugin.apply, 'function', `"${key}" sem apply`)
    }
  })

  it('pluginOf falha nomeando a chave ausente', async () => {
    const partial = await loadDsh(['cordis'])
    assert.throws(() => pluginOf(partial, 'llm'), (error: Error) => {
      assert.match(error.message, /"llm"/)
      return true
    })
  })

  it('loadDsh é memoizado entre chamadas do mesmo processo', async () => {
    const first = await loadDsh()
    const second = await loadDsh()
    assert.equal(first, second)
  })
})
