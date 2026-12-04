/**
 * Load the REAL DeepSeek Harness modules from a built checkout by file URL.
 *
 * F0-08 spike deliverable (`spikes/zero-write/harness/`), promoted by F1-06 to
 * `test/helpers/dsh-loader.ts`. The harness imports every runtime symbol from
 * `<DSH_CHECKOUT>/<pacote>/lib/index.js` with `pathToFileURL` so the composition runs
 * on the checkout's singletons (one `Context` class, one service registry) and
 * never on a second copy inside the plugin's `node_modules`.
 *
 * API (F1-06 names):
 *   DSH_LIBS        key -> checkout-relative package directory (all have lib/index.js)
 *   MAC_CHECKOUT    default checkout on the Mac mini (external disk)
 *   resolveCheckout()                     string | undefined
 *   missingLibs(libs?)                    string[]  (checkout-relative paths)
 *   dshSkip(libs?)                        string | false  (for `describe(name, { skip })`)
 *   loadDsh(libs?)                        Promise<{ [key]: module namespace }>, memoized
 *   pluginOf(dsh, key)                    module.default ?? module (what `ctx.plugin()` takes)
 *
 * Reads only: the checkout is never modified (G5).
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Default DSH checkout of the Mac mini (built at the commit the F0-05 lock names). */
export const MAC_CHECKOUT = '/Volumes/Ext2TB/Projects/deepseek-harness'

/**
 * Every runtime module the zero-write spike (and F0-09, which reuses this file
 * without editing it) may load. F1-06 keeps the same keys.
 */
export const DSH_LIBS = Object.freeze({
  cordis: 'vendor/cordis',
  llm: 'packages/llm/llm',
  session: 'packages/core/session',
  sessionProjection: 'packages/session/session-projection',
  agent: 'packages/core/agent',
  agentLoop: 'packages/core/agent-loop',
  tools: 'packages/core/tools',
  toolRegistryNative: 'packages/core/tool-registry-native',
  systemPrompt: 'packages/core/system-prompt',
  toolTestkit: 'packages/test-support/tool-testkit',
  agentLoopTestkit: 'packages/test-support/agent-loop-testkit',
  llmMockServer: 'packages/test-support/llm-mock-server',
  llmReplay: 'packages/test-support/llm-replay',
  deepseekAuth: 'packages/account/deepseek-auth',
  llmDeepseekApiKey: 'packages/llm/llm-deepseek-api-key',
  deepseekExtensions: 'packages/llm/deepseek-llm-api-extensions',
  sessionLogDeepseek: 'packages/session/session-log-deepseek',
  sessionCheckpointPolicy: 'packages/session/session-checkpoint-policy',
  sessionPersistenceJsonl: 'packages/session/session-persistence-jsonl',
  launchEnvironment: 'packages/util/launch-environment',
})

/**
 * Resolve the checkout to import: `DSH_CHECKOUT` wins; otherwise the Mac's
 * external-disk checkout when it exists. `undefined` means "not usable here".
 * @returns absolute checkout path or undefined
 */
export function resolveCheckout() {
  const fromEnvironment = process.env.DSH_CHECKOUT
  if (fromEnvironment !== undefined && fromEnvironment.length > 0) return fromEnvironment
  return existsSync(join(MAC_CHECKOUT, 'package.json')) ? MAC_CHECKOUT : undefined
}

/**
 * List the lib entries a checkout is missing.
 * @param libs - key -> checkout-relative package directory
 * @param checkout - checkout path, defaults to {@link resolveCheckout}
 * @returns checkout-relative `lib/index.js` paths that do not exist
 */
export function missingLibs(libs = DSH_LIBS, checkout = resolveCheckout()) {
  if (checkout === undefined) return Object.values(libs).map(path => `${path}/lib/index.js`)
  return Object.values(libs)
    .map(path => `${path}/lib/index.js`)
    .filter(relative => !existsSync(join(checkout, relative)))
}

/**
 * Skip reason for `describe(name, { skip: dshSkip() })`; `false` when usable.
 * @param libs - keys to require
 * @returns the actionable skip message or false
 */
export function dshSkip(libs = DSH_LIBS) {
  const checkout = resolveCheckout()
  const missing = missingLibs(libs, checkout)
  if (checkout !== undefined && missing.length === 0) return false
  return `set DSH_CHECKOUT to a built DeepSeek Harness checkout (missing: ${missing.join(', ') || 'checkout'})`
}

/** Memoized module loads, keyed by the exact key set. */
const loads = new Map()

/**
 * Import every requested checkout module by file URL (memoized per key set).
 * @param libs - key -> checkout-relative package directory
 * @returns object with one module namespace per key
 */
export function loadDsh(libs = DSH_LIBS) {
  const cacheKey = JSON.stringify(Object.entries(libs))
  const cached = loads.get(cacheKey)
  if (cached !== undefined) return cached
  const pending = (async () => {
    const checkout = resolveCheckout()
    if (checkout === undefined) throw new Error('dsh-loader: DSH_CHECKOUT is not set and the default checkout is absent')
    const missing = missingLibs(libs, checkout)
    if (missing.length > 0) {
      throw new Error(`dsh-loader: checkout "${checkout}" is missing built modules: ${missing.join(', ')}`)
    }
    const loaded = {}
    for (const [key, relative] of Object.entries(libs)) {
      const file = join(checkout, relative, 'lib/index.js')
      loaded[key] = await import(pathToFileURL(file).href)
    }
    return loaded
  })()
  loads.set(cacheKey, pending)
  return pending
}

/**
 * The value to pass to `ctx.plugin()`: a service class module uses `.default`;
 * an `{ apply, name }` plugin module is the namespace itself.
 * @param dsh - module namespace map
 * @param key - one {@link DSH_LIBS} key
 * @returns the plugin value
 */
export function pluginOf(dsh, key) {
  const module = dsh[key]
  if (module === undefined) throw new Error(`dsh-loader: module "${key}" was not loaded`)
  return module.default ?? module
}
