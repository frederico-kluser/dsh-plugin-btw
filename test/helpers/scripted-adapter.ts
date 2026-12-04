/**
 * Scripted `LlmAdapter` for the test kit: a real subclass of the CHECKOUT's
 * `LlmAdapter` (the DSH one is not exported from the package, RC-17) created by
 * a factory after {@link loadDsh}.
 *
 * API (fixed by ROADMAP F1-06):
 *   ScriptedBlock / ScriptedTurn / ScriptedAdapterOptions / ScriptedAdapterHandle
 *   createScriptedAdapter(dsh, o?) -> ScriptedAdapterHandle
 *   chunksOf(turn, signal?)       -> AsyncGenerator<StreamChunk>
 *
 * The handle records the requests the LlmRuntime ALREADY projected (`options`
 * arrives frozen/derived from `GenerateOptions`), so a test can assert the exact
 * shapes the loop sends without re-implementing the projection.
 *
 * `hang` + abort is the F1-08/F1-09 watchdog fixture: the adapter emits its
 * blocks, resolves `hangReady(call)`, waits for the caller's `signal` and then
 * throws `LlmError('ABORTED')`; the LlmRuntime turns that into a terminal
 * `finish` chunk `{ kind: 'aborted' }`.
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  FinishReason, GenerateOptions, LlmAdapter, LlmResolvedModelInfo, StreamChunk, TokenUsage,
} from '@deepseek-ai/dsh-llm'
import type { Dsh } from './dsh-loader.ts'

/** One scripted content block. `deltas` splits `text` into that many deltas (default 1). */
export type ScriptedBlock =
  | { type: 'text' | 'reasoning'; text: string; deltas?: number }
  | { type: 'tool-call'; id: string; name: string; arguments?: string }

/** One scripted model response. */
export interface ScriptedTurn {
  /** Content blocks (default: one text block "ok"). */
  blocks?: readonly ScriptedBlock[]
  /** Usage chunk emitted before the terminal finish. */
  usage?: TokenUsage
  /** Terminal reason (default `stop`, or `tool-calls` when the turn has a tool call). */
  finish?: FinishReason
  /** Wait for `until` after the first `afterChunks` chunks (serialization barrier). */
  gate?: { afterChunks: number; until: Promise<void> }
  /** Emit the blocks, then wait for the caller's abort and fail as `ABORTED`. */
  hang?: true
  /** Emit `chunks` chunks, then throw `LlmError(code, { status, providerRetryAfterMs })`. */
  throwAfterChunks?: { chunks: number; code: string; message?: string; status?: number; providerRetryAfterMs?: number }
}

/** Adapter factory options. */
export interface ScriptedAdapterOptions {
  /** Ordered turns; the default is one turn of text `ok`. */
  script?: readonly ScriptedTurn[]
  /** Reuse the last turn after the script is exhausted instead of failing. */
  repeatLast?: boolean
  /** Merged into `resolveModel`'s result (e.g. `{ toolUpdate: 'addition-only' }`). */
  modelInfo?: Partial<LlmResolvedModelInfo>
  /** Provider retry policy exposed through `PreparedLlmCall.retryPolicy`. */
  retryPolicy?: { maxRetries: number; retryableCodes?: string[]; initialDelayMs?: number; maxDelayMs?: number; jitterRatio?: number }
  /** Called with the running resolve count (1-based). */
  onResolve?: (n: number) => void | Promise<void>
}

/** What the test drives; every field is a live view over the adapter state. */
export interface ScriptedAdapterHandle {
  /** The real checkout `LlmAdapter` subclass instance. */
  readonly adapter: LlmAdapter
  /** Every `GenerateOptions` the adapter received, in dispatch order (projected by the LlmRuntime). */
  readonly calls: readonly GenerateOptions[]
  /** The most recent request, if any. */
  readonly lastOptions?: GenerateOptions
  /** Number of `resolveModel` calls. */
  readonly resolveCalls: number
  /** Number of aborted `hang` streams. */
  readonly aborted: number
  /** Streams currently running (0 after the consumer drains them). */
  readonly inFlight: number
  /** Resolve once call `n` (1-based) reached its `hang`. */
  hangReady(n: number): Promise<void>
  /** Replace the remaining script. */
  setScript(turns: readonly ScriptedTurn[], options?: { repeatLast?: boolean }): void
  /** Register the adapter on `ctx.llm` for `providers`; returns the disposer. */
  register(ctx: Context, providers: readonly string[]): () => void
}

/** One text block "ok" — the default turn. */
const DEFAULT_BLOCKS: readonly ScriptedBlock[] = Object.freeze([{ type: 'text', text: 'ok' }])

/** Split `text` into `count` roughly equal deltas (by Unicode code point). */
function splitDeltas(text: string, count: number): string[] {
  const safeCount = Number.isSafeInteger(count) && count > 0 ? count : 1
  const points = Array.from(text)
  if (safeCount === 1 || points.length === 0) return [text]
  const size = Math.ceil(points.length / safeCount)
  const deltas: string[] = []
  for (let index = 0; index < points.length; index += size) deltas.push(points.slice(index, index + size).join(''))
  return deltas
}

/** The terminal reason a turn defaults to. */
function defaultFinish(blocks: readonly ScriptedBlock[]): FinishReason {
  return blocks.some(block => block.type === 'tool-call') ? { kind: 'tool-calls' } : { kind: 'stop' }
}

/** Emit the turn's blocks only (no usage, no finish) — the `hang` prefix. */
async function* blockChunks(blocks: readonly ScriptedBlock[], signal?: AbortSignal): AsyncGenerator<StreamChunk> {
  let index = 0
  for (const block of blocks) {
    if (signal?.aborted === true) return
    if (block.type === 'tool-call') {
      const argumentsText = block.arguments ?? '{}'
      yield { type: 'block-start', index, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index, id: block.id as never, name: block.name, argumentsDelta: argumentsText }
      yield { type: 'block-end', index, block: { type: 'tool-call', id: block.id as never, name: block.name, arguments: argumentsText } }
    } else {
      yield { type: 'block-start', index, blockType: block.type }
      for (const delta of splitDeltas(block.text, block.deltas ?? 1)) {
        if (signal?.aborted === true) return
        yield block.type === 'text'
          ? { type: 'text-delta', index, text: delta }
          : { type: 'reasoning-delta', index, text: delta }
      }
      yield {
        type: 'block-end',
        index,
        block: block.type === 'text' ? { type: 'text', text: block.text } : { type: 'reasoning', text: block.text },
      }
    }
    index += 1
  }
}

/**
 * The exact chunk sequence a {@link ScriptedTurn} produces: for each block
 * `block-start` (+ deltas) + `block-end`, then `usage` (when present) and the
 * terminal `finish`.
 * @param turn - the scripted turn.
 * @param signal - stops yielding when already aborted.
 */
export async function* chunksOf(turn: ScriptedTurn, signal?: AbortSignal): AsyncGenerator<StreamChunk> {
  const blocks = turn.blocks ?? DEFAULT_BLOCKS
  yield* blockChunks(blocks, signal)
  if (turn.usage !== undefined) yield { type: 'usage', usage: turn.usage }
  yield { type: 'finish', reason: turn.finish ?? defaultFinish(blocks) }
}

/** Wait for abort (never resolves without a signal). */
function waitForAbort(signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) return Promise.reject(new Error('scripted-adapter: hang needs options.signal to be aborted'))
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => { resolve() }, { once: true })
  })
}

/**
 * Create a scripted adapter bound to the checkout's `LlmAdapter` class.
 * @param dsh - loaded DSH modules (uses `dsh.llm.LlmAdapter`/`LlmError`/`resolveRetryPolicy`).
 * @param options - script, retry policy and model metadata.
 * @returns the live handle.
 */
export function createScriptedAdapter(dsh: Dsh, options: ScriptedAdapterOptions = {}): ScriptedAdapterHandle {
  const AdapterBase = dsh.llm.LlmAdapter as unknown as new () => LlmAdapter
  const calls: GenerateOptions[] = []
  const hungCalls = new Set<number>()
  const hangPromises = new Map<number, { readonly promise: Promise<void>; readonly resolve: () => void }>()
  let script: ScriptedTurn[] = [...(options.script ?? [{ blocks: DEFAULT_BLOCKS }])]
  let repeatLast = options.repeatLast ?? false
  let cursor = 0
  let resolveCalls = 0
  let aborted = 0
  let inFlight = 0

  const take = (): ScriptedTurn => {
    if (cursor < script.length) {
      const turn = script[cursor] as ScriptedTurn
      cursor += 1
      return turn
    }
    if (repeatLast && script.length > 0) return script[script.length - 1] as ScriptedTurn
    throw new Error('scripted-adapter: script exhausted (pass repeatLast or call setScript)')
  }

  class ScriptedAdapter extends AdapterBase {
    override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
      resolveCalls += 1
      await options.onResolve?.(resolveCalls)
      return { provider, id: model, name: model, ...options.modelInfo }
    }

    override providerRetryPolicy(): ReturnType<typeof dsh.llm.resolveRetryPolicy> | undefined {
      if (options.retryPolicy === undefined) return undefined
      const { maxRetries, retryableCodes, initialDelayMs, maxDelayMs, jitterRatio } = options.retryPolicy
      // The DSH schema nests the delays under `backoff`; any other key throws.
      return dsh.llm.resolveRetryPolicy({
        mode: 'normal',
        maxRetries,
        ...retryableCodes === undefined ? {} : { retryableCodes: [...retryableCodes] },
        backoff: {
          ...initialDelayMs === undefined ? {} : { initialDelayMs },
          ...maxDelayMs === undefined ? {} : { maxDelayMs },
          ...jitterRatio === undefined ? {} : { jitterRatio },
        },
      }, 'scripted')
    }

    override async * stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
      calls.push(request)
      const callNumber = calls.length
      inFlight += 1
      try {
        const turn = take()
        if (turn.hang === true) {
          yield* blockChunks(turn.blocks ?? DEFAULT_BLOCKS, request.signal)
          hungCalls.add(callNumber)
          const waiter = hangPromises.get(callNumber)
          if (waiter !== undefined) {
            hangPromises.delete(callNumber)
            waiter.resolve()
          }
          await waitForAbort(request.signal)
          aborted += 1
          throw new dsh.llm.LlmError('scripted adapter aborted by the caller', 'ABORTED')
        }
        if (turn.throwAfterChunks !== undefined) {
          const { chunks, code, message, status, providerRetryAfterMs } = turn.throwAfterChunks
          let emitted = 0
          for await (const chunk of chunksOf(turn, request.signal)) {
            if (emitted >= chunks) break
            emitted += 1
            yield chunk
          }
          throw new dsh.llm.LlmError(
            message ?? `scripted adapter failure ${code}`,
            code as never,
            {
              ...status === undefined ? {} : { status },
              ...providerRetryAfterMs === undefined ? {} : { providerRetryAfterMs },
            },
          )
        }
        let emitted = 0
        for await (const chunk of chunksOf(turn, request.signal)) {
          yield chunk
          emitted += 1
          if (turn.gate !== undefined && emitted === turn.gate.afterChunks) await turn.gate.until
        }
      } finally {
        inFlight -= 1
      }
    }
  }

  const adapter = new ScriptedAdapter()

  return {
    adapter,
    get calls() { return calls },
    get lastOptions() { return calls[calls.length - 1] },
    get resolveCalls() { return resolveCalls },
    get aborted() { return aborted },
    get inFlight() { return inFlight },
    hangReady(n: number): Promise<void> {
      if (hungCalls.has(n)) return Promise.resolve()
      let entry = hangPromises.get(n)
      if (entry === undefined) {
        let resolve: () => void = () => {}
        const promise = new Promise<void>((settle) => { resolve = settle })
        entry = { promise, resolve }
        hangPromises.set(n, entry)
      }
      return entry.promise
    },
    setScript(turns: readonly ScriptedTurn[], next: { repeatLast?: boolean } = {}): void {
      script = [...turns]
      cursor = 0
      if (next.repeatLast !== undefined) repeatLast = next.repeatLast
    },
    register(ctx: Context, providers: readonly string[]): () => void {
      const handle = ctx.llm.registerAdapter([...providers], adapter)
      return () => { handle() }
    },
  }
}
