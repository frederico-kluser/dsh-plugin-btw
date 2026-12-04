/**
 * Real Host composition for the zero-write spike: LlmRuntime + the REAL
 * DeepSeek adapter (`llm-deepseek-api-key`) + real `session-log-deepseek` /
 * `session-checkpoint-policy` / `session-persistence-jsonl`, against
 * `llm-mock-server` on 127.0.0.1 (no API key, no external network).
 *
 * F0-08 spike deliverable (`spikes/zero-write/harness/`). F1-06 promotes a
 * reduced version to `test/helpers/composition.ts` (it keeps `mock`,
 * `sessionLog` and `persistence`; the spike adds `checkpoint` and `exclusion`).
 *
 * API:
 *   MOCK_API_KEY, DEFAULT_ROUTE (from session-builder), spikeTmpBase()
 *   composeReal(o: {
 *     sessionLog: boolean, checkpoint: boolean, persistence: boolean,
 *     exclusion: 'none' | 'btw',
 *   }) => Promise<Composition>
 * Composition fields: dsh, ctx, server, root, sessionsRoot, options,
 *   flushCount(): number   (counts `session/flush` dispatches seen by the context)
 *   newParent(o?: { id?, scenario?, system?, tools?, route? }): Promise<SessionBuilder>
 *   close(): Promise<void>
 *
 * Rules satisfied: every DSH runtime import goes through `pathToFileURL` of the
 * checkout (`loadDsh`); a FICTIONAL API key is installed in `process.env` and in
 * the mock server and restored on `close()`; `DSH_HOME` is a throwaway
 * `mkdtempSync` under the external disk, so `.anonymous-user-id` never lands in
 * the real `~/.dsh`; checkpoint requires persistence (its inject list).
 */

import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadDsh, pluginOf } from './dsh-loader.ts'
import { DEFAULT_ROUTE, applyScenario, sessionBuilder } from './session-builder.ts'

/** Fictional key: the mock server rejects anything else with HTTP 401. */
export const MOCK_API_KEY = 'mock-key-btw-spike'

/** Temporary-directory root; prefers the Mac external disk (G2), env overrides. */
export function spikeTmpBase() {
  const explicit = process.env.BTW_SPIKE_TMP
  if (explicit !== undefined && explicit.length > 0) {
    mkdirSync(explicit, { recursive: true })
    return explicit
  }
  if (process.platform === 'darwin' && mkdirAllowed('/Volumes/Ext2TB/tmp')) return '/Volumes/Ext2TB/tmp'
  return tmpdir()
}

/** `mkdir -p` that reports whether the path is usable instead of throwing. */
function mkdirAllowed(path) {
  try {
    mkdirSync(path, { recursive: true })
    return true
  } catch {
    return false
  }
}

/**
 * Compose one real Host variation.
 * @param options - plugin set (`sessionLog`/`checkpoint`/`persistence`) and the
 *   `exclusion` rule registered at compose time
 * @returns the composition handle (must be `close()`d)
 */
export async function composeReal(options = {}) {
  const sessionLog = options.sessionLog ?? true
  const checkpoint = options.checkpoint ?? true
  const persistence = options.persistence ?? true
  const exclusion = options.exclusion ?? 'none'
  if (checkpoint && !persistence) {
    throw new Error("composition: checkpoint: true requires persistence: true (session-checkpoint-policy injects 'sessionPersistence')")
  }
  if (exclusion === 'btw' && !sessionLog) {
    throw new Error("composition: exclusion: 'btw' requires sessionLog: true (nothing to register the exclusion on)")
  }

  const dsh = await loadDsh()
  const root = mkdtempSync(join(spikeTmpBase(), 'btw-zero-write-'))
  const sessionsRoot = join(root, 'sessions')
  const previousHome = process.env.DSH_HOME
  const previousKey = process.env.DEEPSEEK_API_KEY
  process.env.DSH_HOME = root
  process.env.DEEPSEEK_API_KEY = MOCK_API_KEY

  let server
  let ctx
  let flushCount = 0
  try {
    server = await dsh.llmMockServer.startMockLlmServer({
      sequence: ['success'],
      repeatLast: true,
      apiKey: MOCK_API_KEY,
    })
    ctx = new dsh.cordis.Context()
    ctx.on('session/flush', () => { flushCount += 1 })

    await dsh.agentLoopTestkit.mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(pluginOf(dsh, 'deepseekExtensions'))
    if (sessionLog) await ctx.plugin(dsh.sessionLogDeepseek, {})
    if (persistence) await ctx.plugin(dsh.sessionPersistenceJsonl, { root: sessionsRoot, compression: 'none' })
    if (checkpoint) await ctx.plugin(dsh.sessionCheckpointPolicy)
    await ctx.plugin(pluginOf(dsh, 'deepseekAuth'))
    await ctx.plugin(dsh.llmDeepseekApiKey, { baseURL: server.baseURL })
    if (exclusion === 'btw') {
      ctx.sessionLogDeepSeek.registerExclusion(request => request.purpose === 'btw')
    }
  } catch (error) {
    if (ctx !== undefined) await ctx.fiber.dispose().catch(() => {})
    if (server !== undefined) await server.close().catch(() => {})
    restoreEnv(previousHome, previousKey)
    rmSync(root, { recursive: true, force: true })
    throw error
  }

  let parentCounter = 0
  let closed = false
  return {
    dsh,
    ctx,
    server,
    root,
    sessionsRoot,
    options: Object.freeze({ sessionLog, checkpoint, persistence, exclusion }),

    /** Number of `session/flush` dispatches the context observed so far. */
    flushCount() { return flushCount },

    /**
     * Create one parent fixture. With persistence the header is durably created
     * BEFORE the first event, exactly like the product host.
     * @param parentOptions - id, scenario, system, tools, route
     * @returns the fixture builder
     */
    async newParent(parentOptions = {}) {
      parentCounter += 1
      const builder = sessionBuilder(dsh, {
        id: parentOptions.id ?? `btw-spike-parent-${parentCounter}`,
        system: parentOptions.system,
        tools: parentOptions.tools,
        route: parentOptions.route ?? DEFAULT_ROUTE,
        store: ctx.sessions,
      })
      if (persistence) await ctx.sessionPersistence.create(builder.session.header)
      applyScenario(builder, parentOptions.scenario ?? 'idleConversation')
      return builder
    },

    /** Dispose the context, close the mock server, restore env and remove temp state. */
    async close() {
      if (closed) return
      closed = true
      const failures = []
      try { await ctx.fiber.dispose() } catch (error) { failures.push(error) }
      try { await server.close() } catch (error) { failures.push(error) }
      restoreEnv(previousHome, previousKey)
      rmSync(root, { recursive: true, force: true })
      if (failures.length === 1) throw failures[0]
      if (failures.length > 1) throw new AggregateError(failures, 'composition close failed')
    },
  }
}

/** Restore the two environment variables the composition overrides. */
function restoreEnv(previousHome, previousKey) {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY
  else process.env.DEEPSEEK_API_KEY = previousKey
}
