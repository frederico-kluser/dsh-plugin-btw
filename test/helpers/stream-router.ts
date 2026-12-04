/**
 * `llm/stream` router for the test kit: answers exactly one side of the stream
 * waterfall while the other keeps flowing to the real adapter.
 *
 * Uses the documented waterfall option `{ prepend: true }` (the same pattern as
 * `experimental/auto-review/tests/fixtures/headless-reviewer.ts:19-47`) so the
 * router sees the request before any checkpoint/upload middleware.
 *
 * API (fixed by ROADMAP F1-06):
 *   installStreamRouter(dsh, ctx, { serve, script, repeatLast? })
 *     -> { calls, remaining(), dispose() }
 *   serve: 'btw'      answer only `purpose === 'btw'`; every other request falls
 *                     through to `next()` (F5-01 replays the parent on the wire).
 *   serve: 'non-btw'  answer the parent by script and pass `purpose === 'btw'`
 *                     through `next()` (the real DeepSeek adapter + serializer).
 *
 * The mock/script is consumed in ARRIVAL order, so a test that mixes parent and
 * lateral requests documents the barrier with {@link StreamRouterHandle.calls}.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Dsh } from './dsh-loader.ts'
import { chunksOf, type ScriptedTurn } from './scripted-adapter.ts'

/** Which side of the conversation the script serves. */
export type StreamRouterSide = 'btw' | 'non-btw'

/** Options for {@link installStreamRouter}. */
export interface StreamRouterOptions {
  /** Side answered by the script; the other side keeps flowing. */
  serve: StreamRouterSide
  /** Ordered turns consumed one per served request. */
  script: readonly ScriptedTurn[]
  /** Reuse the last turn after the script is exhausted. */
  repeatLast?: boolean
}

/** Handle returned by {@link installStreamRouter}. */
export interface StreamRouterHandle {
  /** Requests the router answered, in arrival order. */
  readonly calls: readonly GenerateOptions[]
  /** Turns left before the script is exhausted (0 means only `repeatLast` can answer). */
  remaining(): number
  /** Remove the listener (idempotent). */
  dispose(): void
}

/** Minimal structural view of the Cordis event API used here. */
interface EventSource {
  on(name: string, listener: (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>, options?: { prepend?: boolean }): () => unknown
}

/** `purpose` as an untyped string: the plugin declares its own purpose keys. */
function purposeOf(options: GenerateOptions): string | undefined {
  const value = (options as { purpose?: unknown }).purpose
  return typeof value === 'string' ? value : undefined
}

/**
 * Install one `llm/stream` listener that serves `serve` from `script`.
 * @param dsh - loaded DSH modules (kept for parity with the kit API; the router
 *   only needs the checkout's `StreamChunk` runtime shape, which is data).
 * @param ctx - context whose `llm` service will dispatch the requests.
 * @param options - which side to serve and the script to consume.
 * @returns the handle (dispose it to restore the waterfall).
 */
export function installStreamRouter(dsh: Dsh, ctx: Context, options: StreamRouterOptions): StreamRouterHandle {
  if (options.script.length === 0) throw new Error('stream-router: the script must have at least one turn')
  const calls: GenerateOptions[] = []
  const script = [...options.script]
  let cursor = 0
  let disposed = false

  const take = (): ScriptedTurn => {
    if (cursor < script.length) {
      const turn = script[cursor] as ScriptedTurn
      cursor += 1
      return turn
    }
    if (options.repeatLast === true) return script[script.length - 1] as ScriptedTurn
    throw new Error('stream-router: script exhausted (pass repeatLast or more turns)')
  }

  const handler = (request: GenerateOptions, next: () => AsyncIterable<StreamChunk>): AsyncIterable<StreamChunk> => {
    const isBtw = purposeOf(request) === 'btw'
    const servesRequest = options.serve === 'btw' ? isBtw : !isBtw
    if (!servesRequest) return next()
    const turn = take()
    calls.push(request)
    return (async function* (): AsyncGenerator<StreamChunk> {
      yield* chunksOf(turn, request.signal)
    })()
  }

  const off = (ctx as unknown as EventSource).on('llm/stream', handler, { prepend: true })
  return {
    get calls() { return calls },
    remaining: () => (options.repeatLast === true ? Number.POSITIVE_INFINITY : Math.max(0, script.length - cursor)),
    dispose(): void {
      if (disposed) return
      disposed = true
      off()
    },
  }
}
