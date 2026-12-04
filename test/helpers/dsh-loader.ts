/**
 * Load the REAL DeepSeek Harness modules from a built checkout by file URL.
 *
 * Promoted from the F0-08 spike (`spikes/zero-write/harness/dsh-loader.ts`) by
 * F1-06 with the fixed API this task defines. Every runtime symbol comes from
 * `<DSH_CHECKOUT>/<pacote>/lib/index.js` imported through `pathToFileURL`, so the
 * composition runs on the checkout's singletons (one `Context` class, one
 * `LlmAdapter` class) and never on a second copy inside the plugin's
 * `node_modules` (ADR-11/RC-33).
 *
 * Rules satisfied by this module:
 * - no VALUE import of `@deepseek-ai/*` (only `typeof import(...)` type queries,
 *   which are erased by Node's type stripping);
 * - the checkout is read-only (G5);
 * - `dshCheckout` looks ONLY at `$DSH_CHECKOUT` (the `/Volumes/Ext2TB` default
 *   the spike carried is deliberately gone: a skip without the variable is the
 *   contract F1-06's acceptance criteria pin).
 *
 * API (fixed by ROADMAP F1-06):
 *   DSH_LIBS            key -> checkout-relative package directory
 *   DshLib              keyof typeof DSH_LIBS
 *   Dsh                 { checkout, llm, session, cordis, agent, [key]: unknown }
 *   dshCheckout(env?)   string | undefined  (env.DSH_CHECKOUT if package.json is there)
 *   dshSkip(libs?, env?)  string | false  ("set DSH_CHECKOUT to ... (missing: ...)")
 *   loadDsh(libs?, env?)  Promise<Dsh>    (memoized by checkout + libs)
 *   pluginOf(dsh, key)  the value to pass to `ctx.plugin()`
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Every runtime module the test kit may load: one `lib/index.js` per entry.
 * All 20 paths were verified against the built checkout `0.2.3-alpha.3`.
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

/** One key of {@link DSH_LIBS}. */
export type DshLib = keyof typeof DSH_LIBS

/** Every {@link DSH_LIBS} key, in declaration order. */
export const ALL_DSH_LIBS: readonly DshLib[] = Object.freeze(Object.keys(DSH_LIBS) as DshLib[])

/**
 * The loaded checkout modules. `llm`/`session`/`cordis`/`agent` are typed with
 * `typeof import(...)` (an erasable type query, never a runtime import) so the
 * helpers get the real signatures; every other namespace stays `unknown` and is
 * narrowed by the helper that consumes it.
 */
export interface Dsh {
  /** Absolute path of the checkout the namespaces were imported from. */
  readonly checkout: string
  /** `@deepseek-ai/cordis` (default export is `Context`). */
  readonly cordis: typeof import('@deepseek-ai/cordis')
  /** `@deepseek-ai/dsh-llm` (default export is `LlmRuntime`). */
  readonly llm: typeof import('@deepseek-ai/dsh-llm')
  /** `@deepseek-ai/dsh-session` (default export is `SessionStore`). */
  readonly session: typeof import('@deepseek-ai/dsh-session')
  /** `@deepseek-ai/dsh-agent` (default export is `AgentRegistry`). */
  readonly agent: typeof import('@deepseek-ai/dsh-agent')
  /** One module namespace per requested {@link DSH_LIBS} key. */
  readonly [key: string]: unknown
}

/**
 * Resolve the checkout to import: only `$DSH_CHECKOUT`, and only when it looks
 * like a checkout (`package.json` at its root).
 * @param env - environment to read (defaults to `process.env`).
 * @returns the absolute checkout path, or `undefined`.
 */
export function dshCheckout(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const fromEnvironment = env['DSH_CHECKOUT']
  if (fromEnvironment === undefined || fromEnvironment.length === 0) return undefined
  return existsSync(join(fromEnvironment, 'package.json')) ? fromEnvironment : undefined
}

/** Checkout-relative `lib/index.js` paths of `libs`, in request order. */
function libPaths(libs: readonly DshLib[]): string[] {
  return libs.map(key => `${DSH_LIBS[key]}/lib/index.js`)
}

/**
 * List the built `lib/index.js` entries a checkout is missing. An explicit
 * `checkout` is used as given (`undefined` means "no checkout", never "read
 * process.env"), so a caller that resolved its own environment stays correct.
 * @param libs - keys to check (defaults to every {@link DSH_LIBS} key).
 * @param checkout - checkout path, or `undefined` for "no usable checkout".
 * @returns checkout-relative `lib/index.js` paths that do not exist.
 */
export function missingLibs(libs: readonly DshLib[] = ALL_DSH_LIBS, checkout?: string): string[] {
  const paths = libPaths(libs)
  if (checkout === undefined) return paths
  return paths.filter(relative => !existsSync(join(checkout, relative)))
}

/**
 * Skip reason for `describe(name, { skip: dshSkip() })`: `false` when the
 * checkout is usable, otherwise an actionable message naming `DSH_CHECKOUT`
 * and every missing `lib/index.js` path.
 * @param libs - keys the suite needs (defaults to every {@link DSH_LIBS} key).
 * @param env - environment to read (defaults to `process.env`).
 * @returns the skip message or `false`.
 */
export function dshSkip(libs: readonly DshLib[] = ALL_DSH_LIBS, env: NodeJS.ProcessEnv = process.env): string | false {
  const checkout = dshCheckout(env)
  const missing = checkout === undefined ? libPaths(libs) : missingLibs(libs, checkout)
  if (checkout !== undefined && missing.length === 0) return false
  return `set DSH_CHECKOUT to a built DeepSeek Harness checkout (missing: ${missing.join(', ') || 'checkout'})`
}

/** Memoized module loads, keyed by checkout + exact key set. */
const loads = new Map<string, Promise<Dsh>>()

/**
 * Import every requested checkout module by file URL. Memoized per
 * `(checkout, libs)`; the returned promise rejects with every missing path when
 * the checkout is absent or not built.
 * @param libs - keys to load (defaults to every {@link DSH_LIBS} key).
 * @param env - environment to read (defaults to `process.env`).
 * @returns the loaded module map, with `checkout` attached.
 */
export function loadDsh(
  libs: readonly DshLib[] = ALL_DSH_LIBS,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Dsh> {
  const checkout = dshCheckout(env)
  const cacheKey = `${checkout ?? '<none>'}\u0000${libs.join(',')}`
  const cached = loads.get(cacheKey)
  if (cached !== undefined) return cached
  const pending = (async (): Promise<Dsh> => {
    if (checkout === undefined) {
      throw new Error(
        'dsh-loader: DSH_CHECKOUT is not set to a DeepSeek Harness checkout (a directory with package.json)'
        + ` — missing: ${libPaths(libs).join(', ')}`,
      )
    }
    const missing = missingLibs(libs, checkout)
    if (missing.length > 0) {
      throw new Error(`dsh-loader: checkout "${checkout}" is missing built modules: ${missing.join(', ')}`)
    }
    const loaded: Record<string, unknown> = { checkout }
    for (const key of libs) {
      const file = join(checkout, DSH_LIBS[key], 'lib/index.js')
      loaded[key] = await import(pathToFileURL(file).href)
    }
    return loaded as unknown as Dsh
  })()
  loads.set(cacheKey, pending)
  return pending
}

/**
 * The value to pass to `ctx.plugin()`: a service-class module uses `.default`;
 * an `{ apply, name }` plugin module is the namespace itself.
 *
 * The two shapes are pinned in `test/dsh/helpers/loader.test.ts` one key at a
 * time, so a changed DSH export shape fails naming the key (`drift` detector).
 * @param dsh - loaded module map.
 * @param key - one {@link DSH_LIBS} key.
 * @returns the plugin value (`mod.default ?? mod`).
 * @throws when the key was not loaded or the resolved value is empty.
 */
export function pluginOf(dsh: Dsh, key: DshLib): unknown {
  const module = dsh[key]
  if (module === undefined) throw new Error(`dsh-loader: module "${key}" was not loaded`)
  const value = (module as { default?: unknown }).default ?? module
  if (value === undefined || value === null) {
    throw new Error(`dsh-loader: module "${key}" resolved to an empty plugin value (default and namespace are ${String(value)})`)
  }
  if (typeof value !== 'function' && typeof value !== 'object') {
    throw new Error(`dsh-loader: module "${key}" resolved to a ${typeof value}; expected a plugin function or namespace object`)
  }
  return value
}
