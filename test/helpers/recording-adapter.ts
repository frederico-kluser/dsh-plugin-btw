/**
 * Recording adapter: the scripted adapter with ONE repeatable text turn, the
 * shape `harness-dev-context.spec.ts:40-63` uses to capture every request the
 * agent loop sends.
 *
 * API (fixed by ROADMAP F1-06):
 *   createRecordingAdapter(dsh, { reply?, modelInfo? })
 *     -> ScriptedAdapterHandle & { requests: readonly GenerateOptions[] }
 *
 * `requests` is a live view of the handle's `calls` (same array — no copy, so an
 * assertion sees every dispatch, including retries).
 */

import type { LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm'
import type { Dsh } from './dsh-loader.ts'
import { createScriptedAdapter, type ScriptedAdapterHandle } from './scripted-adapter.ts'

/** Options for {@link createRecordingAdapter}. */
export interface RecordingAdapterOptions {
  /** Assistant text of every reply (default `ok`). */
  reply?: string
  /** Merged into `resolveModel`'s result. */
  modelInfo?: Partial<LlmResolvedModelInfo>
}

/**
 * Create a scripted adapter that answers every request with one text turn and
 * records the requests.
 * @param dsh - loaded DSH modules.
 * @param options - reply text and model metadata.
 * @returns the handle plus the live `requests` view.
 */
export function createRecordingAdapter(
  dsh: Dsh,
  options: RecordingAdapterOptions = {},
): ScriptedAdapterHandle & { readonly requests: readonly import('@deepseek-ai/dsh-llm').GenerateOptions[] } {
  const handle = createScriptedAdapter(dsh, {
    script: [{ blocks: [{ type: 'text', text: options.reply ?? 'ok' }] }],
    repeatLast: true,
    ...options.modelInfo === undefined ? {} : { modelInfo: options.modelInfo },
  })
  Object.defineProperty(handle, 'requests', {
    configurable: false,
    enumerable: true,
    get: () => handle.calls,
  })
  return handle as ScriptedAdapterHandle & { readonly requests: readonly import('@deepseek-ai/dsh-llm').GenerateOptions[] }
}
