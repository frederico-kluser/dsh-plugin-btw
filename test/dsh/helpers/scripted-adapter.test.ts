/**
 * Self-tests of `test/helpers/scripted-adapter.ts` (F1-06): exact chunk
 * sequences, recorded projected requests, `repeatLast`, `gate`, `hang` + abort
 * (`finish aborted` / `ABORTED`) and `throwAfterChunks` (`finish error` with
 * `code`/`status`/`providerRetryAfterMs` preserved), plus the retry policy and
 * model metadata visible on `PreparedLlmCall`.
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { dshSkip, loadDsh } from '../../helpers/dsh-loader.ts'
import { chunksOf, type ScriptedTurn } from '../../helpers/scripted-adapter.ts'
import { createRecordingAdapter } from '../../helpers/recording-adapter.ts'
import { composeLight, type LightComposition } from '../../helpers/composition.ts'

const skip = dshSkip()

/** A request valid for the light composition's scripted route. */
const MESSAGES = [{ role: 'user', content: [{ type: 'text', text: 'olá' }] }]

/** One `GenerateOptions` for the scripted route. */
function request(extra: Record<string, unknown> = {}): GenerateOptions {
  return { provider: 'scripted', model: 'scripted-model', messages: MESSAGES as never, ...extra } as GenerateOptions
}

/** Drain one chunk stream. */
async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

/** Run one light composition and close it in the `finally`. */
async function withLight<T>(
  options: Parameters<typeof composeLight>[0],
  run: (composition: LightComposition) => Promise<T>,
): Promise<T> {
  const composition = await composeLight(options)
  try {
    return await run(composition)
  } finally {
    await composition.close()
  }
}

describe('scripted-adapter: chunksOf', () => {
  it('texto produz block-start + text-delta + block-end + finish stop', async () => {
    const chunks = await collect(chunksOf({ blocks: [{ type: 'text', text: 'abc' }] }))
    assert.deepEqual(chunks, [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'abc' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'abc' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ])
  })

  it('deltas divide o texto em N chunks de text-delta', async () => {
    const chunks = await collect(chunksOf({ blocks: [{ type: 'text', text: 'abcdef', deltas: 3 }] }))
    assert.equal(chunks.filter(chunk => chunk.type === 'text-delta').length, 3)
    assert.deepEqual(
      chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => (chunk as { text: string }).text),
      ['ab', 'cd', 'ef'],
    )
    assert.deepEqual(chunks.at(-2), { type: 'block-end', index: 0, block: { type: 'text', text: 'abcdef' } })
  })

  it('raciocínio emite reasoning-delta e block-end reasoning', async () => {
    const chunks = await collect(chunksOf({ blocks: [{ type: 'reasoning', text: 'pensa', deltas: 2 }] }))
    assert.deepEqual(chunks[0], { type: 'block-start', index: 0, blockType: 'reasoning' })
    assert.equal(chunks.filter(chunk => chunk.type === 'reasoning-delta').length, 2)
    assert.deepEqual(chunks.at(-2), { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'pensa' } })
    assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'stop' } })
  })

  it('tool-call emite block-start + tool-call-delta + block-end e finish tool-calls', async () => {
    const turn: ScriptedTurn = {
      blocks: [{ type: 'tool-call', id: 'call-1', name: 'lookup', arguments: '{"key":"a"}' }],
    }
    const chunks = await collect(chunksOf(turn))
    assert.deepEqual(chunks, [
      { type: 'block-start', index: 0, blockType: 'tool-call' },
      { type: 'tool-call-delta', index: 0, id: 'call-1', name: 'lookup', argumentsDelta: '{"key":"a"}' },
      { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'call-1', name: 'lookup', arguments: '{"key":"a"}' } },
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ])
  })

  it('usage vem antes do finish', async () => {
    const chunks = await collect(chunksOf({ blocks: [{ type: 'text', text: 'ok' }], usage: { inputTokens: 3, outputTokens: 2 } }))
    assert.deepEqual(chunks.at(-2), { type: 'usage', usage: { inputTokens: 3, outputTokens: 2 } })
    assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'stop' } })
  })

  it('turno sem blocks usa o texto padrão "ok"', async () => {
    const chunks = await collect(chunksOf({}))
    assert.deepEqual(chunks[1], { type: 'text-delta', index: 0, text: 'ok' })
  })
})

describe('scripted-adapter: composição real do LlmRuntime', { skip }, () => {
  it('passa por ctx.llm.prepareCall().stream() e grava as options', async () => {
    await withLight({}, async (composition) => {
      const prepared = await composition.ctx.llm.prepareCall({ provider: 'scripted', model: 'scripted-model' })
      const chunks = await collect(prepared.stream({ ...prepared.config, messages: MESSAGES as never }))
      assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'stop' } })
      assert.equal(composition.adapter.calls.length, 1)
      assert.equal(composition.adapter.lastOptions?.provider, 'scripted')
      assert.equal(composition.adapter.inFlight, 0)
    })
  })

  it('o adapter é registrado nas rotas e resolve o modelo', async () => {
    await withLight({ routes: ['scripted'] }, async (composition) => {
      const prepared = await composition.ctx.llm.prepareCall({ provider: 'scripted', model: 'scripted-model' })
      assert.equal(prepared.config.provider, 'scripted')
      assert.equal(prepared.config.model, 'scripted-model')
      assert.equal(composition.adapter.resolveCalls, 1)
    })
  })

  it('onResolve recebe o contador de resoluções', async () => {
    const seen: number[] = []
    await withLight({ onResolve: (n) => { seen.push(n) } }, async (composition) => {
      await composition.ctx.llm.prepareCall({ provider: 'scripted', model: 'scripted-model' })
      await composition.ctx.llm.prepareCall({ provider: 'scripted', model: 'scripted-model' })
      assert.deepEqual(seen, [1, 2])
      assert.equal(composition.adapter.resolveCalls, 2)
    })
  })

  it('repeatLast repete o último turno', async () => {
    await withLight({ script: [{ blocks: [{ type: 'text', text: 'única' }] }], repeatLast: true }, async (composition) => {
      const first = await collect(composition.ctx.llm.stream(request()))
      const second = await collect(composition.ctx.llm.stream(request()))
      assert.deepEqual(first.at(-1), { type: 'finish', reason: { kind: 'stop' } })
      assert.deepEqual(second.at(-1), { type: 'finish', reason: { kind: 'stop' } })
      assert.equal(composition.adapter.calls.length, 2)
    })
  })

  it('script esgotado vira finish error nomeando o script', async () => {
    await withLight({ script: [{ blocks: [{ type: 'text', text: 'só uma' }] }] }, async (composition) => {
      await collect(composition.ctx.llm.stream(request()))
      const chunks = await collect(composition.ctx.llm.stream(request()))
      const finish = chunks.at(-1)
      assert.equal(finish?.type, 'finish')
      const reason = (finish as { reason: { kind: string; failure?: { message?: string } } }).reason
      assert.equal(reason.kind, 'error')
      assert.match(reason.failure?.message ?? '', /script exhausted/)
    })
  })

  it('setScript substitui o restante do script', async () => {
    await withLight({}, async (composition) => {
      composition.adapter.setScript([{ blocks: [{ type: 'text', text: 'trocado' }] }], { repeatLast: false })
      const chunks = await collect(composition.ctx.llm.stream(request()))
      const text = chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => (chunk as { text: string }).text)
      assert.deepEqual(text, ['trocado'])
    })
  })

  it('gate segura o stream até a promessa resolver', async () => {
    const { setImmediate: tick } = await import('node:timers/promises')
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    await withLight({ script: [{ blocks: [{ type: 'text', text: 'ok' }], gate: { afterChunks: 1, until: gate } }] }, async (composition) => {
      const iterator = composition.ctx.llm.stream(request())[Symbol.asyncIterator]()
      const first = await iterator.next()
      assert.deepEqual(first.value, { type: 'block-start', index: 0, blockType: 'text' })
      let settled = false
      const second = iterator.next().then((value) => { settled = true; return value })
      await tick()
      assert.equal(settled, false, 'o gate deveria segurar o segundo chunk')
      release()
      const result = await second
      assert.deepEqual(result.value, { type: 'text-delta', index: 0, text: 'ok' })
      await iterator.return?.()
    })
  })

  it('hang + abort produz finish aborted/ABORTED e conta aborted', async () => {
    await withLight({ script: [{ hang: true, blocks: [{ type: 'text', text: 'pendura' }] }] }, async (composition) => {
      const controller = new AbortController()
      const prepared = await composition.ctx.llm.prepareCall({ provider: 'scripted', model: 'scripted-model' })
      const consuming = collect(prepared.stream({ ...prepared.config, messages: MESSAGES as never, signal: controller.signal }))
      await composition.adapter.hangReady(1)
      assert.equal(composition.adapter.inFlight, 1)
      controller.abort()
      const chunks = await consuming
      const finish = chunks.at(-1) as { type: string; reason: { kind: string; failure: { code: string } } }
      assert.equal(finish.type, 'finish')
      assert.equal(finish.reason.kind, 'aborted')
      assert.equal(finish.reason.failure.code, 'ABORTED')
      assert.equal(composition.adapter.aborted, 1)
      assert.equal(composition.adapter.inFlight, 0)
    })
  })

  it('throwAfterChunks preserva code, status e providerRetryAfterMs no finish', async () => {
    await withLight({
      script: [{
        blocks: [{ type: 'text', text: 'abcdef' }],
        throwAfterChunks: { chunks: 1, code: 'RATE_LIMIT', message: 'limite do provedor', status: 429, providerRetryAfterMs: 1500 },
      }],
    }, async (composition) => {
      const chunks = await collect(composition.ctx.llm.stream(request()))
      assert.equal(chunks.length, 2, 'deveria emitir 1 chunk e o finish terminal')
      const finish = chunks.at(-1) as { type: string; reason: { kind: string; failure: { code: string; status?: number; providerRetryAfterMs?: number; message?: string } } }
      assert.equal(finish.type, 'finish')
      assert.equal(finish.reason.kind, 'error')
      assert.equal(finish.reason.failure.code, 'RATE_LIMIT')
      assert.equal(finish.reason.failure.status, 429)
      assert.equal(finish.reason.failure.providerRetryAfterMs, 1500)
      assert.match(finish.reason.failure.message ?? '', /limite do provedor/)
    })
  })

  it('retryPolicy do kit aparece em prepared.retryPolicy', async () => {
    await withLight({ retryPolicy: { maxRetries: 2, initialDelayMs: 7, maxDelayMs: 9, jitterRatio: 0 } }, async (composition) => {
      const prepared = await composition.ctx.llm.prepareCall({ provider: 'scripted', model: 'scripted-model' })
      const policy = prepared.retryPolicy as { mode: string; maxRetries: number; initialDelayMs: number; maxDelayMs: number; jitterRatio: number }
      assert.equal(policy.mode, 'normal')
      assert.equal(policy.maxRetries, 2)
      assert.equal(policy.initialDelayMs, 7)
      assert.equal(policy.maxDelayMs, 9)
      assert.equal(policy.jitterRatio, 0)
    })
  })

  it('modelInfo.toolUpdate do kit aparece em prepared.toolUpdate', async () => {
    await withLight({ modelInfo: { toolUpdate: 'addition-only' } }, async (composition) => {
      const prepared = await composition.ctx.llm.prepareCall({ provider: 'scripted', model: 'scripted-model' })
      assert.equal(prepared.toolUpdate, 'addition-only')
    })
  })

  it('adapter do kit é instanceof o LlmAdapter do checkout', async () => {
    const dsh = await loadDsh()
    await withLight({}, async (composition) => {
      assert.ok(composition.adapter.adapter instanceof dsh.llm.LlmAdapter)
    })
  })
})

describe('recording-adapter', { skip }, () => {
  it('grava cada request e responde sempre com o mesmo texto', async () => {
    const dsh = await loadDsh()
    await withLight({}, async (composition) => {
      const recording = createRecordingAdapter(dsh, { reply: 'gravado' })
      const dispose = recording.register(composition.ctx, ['rec'])
      try {
        const first = await collect(composition.ctx.llm.stream({ provider: 'rec', model: 'rec-model', messages: MESSAGES as never }))
        const second = await collect(composition.ctx.llm.stream({ provider: 'rec', model: 'rec-model', messages: MESSAGES as never }))
        const textOf = (chunks: StreamChunk[]): string => chunks
          .filter(chunk => chunk.type === 'text-delta')
          .map(chunk => (chunk as { text: string }).text)
          .join('')
        assert.equal(textOf(first), 'gravado')
        assert.equal(textOf(second), 'gravado', 'o turno é repetido (repeatLast)')
        assert.equal(recording.requests.length, 2)
        assert.equal(recording.requests[0]?.provider, 'rec')
        assert.equal(recording.calls.length, 2, 'requests é a view viva de calls')
      } finally {
        dispose()
      }
    })
  })

  it('modelInfo do recording-adapter chega ao prepared.toolUpdate', async () => {
    const dsh = await loadDsh()
    await withLight({}, async (composition) => {
      const recording = createRecordingAdapter(dsh, { modelInfo: { toolUpdate: 'addition-only' } })
      const dispose = recording.register(composition.ctx, ['rec'])
      try {
        const prepared = await composition.ctx.llm.prepareCall({ provider: 'rec', model: 'rec-model' })
        assert.equal(prepared.toolUpdate, 'addition-only')
      } finally {
        dispose()
      }
    })
  })
})
