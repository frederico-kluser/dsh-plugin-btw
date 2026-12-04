/**
 * Self-tests of `test/helpers/stream-router.ts` (F1-06): `serve: 'btw'` answers
 * only the lateral purpose and lets the parent reach the real (scripted)
 * adapter, `serve: 'non-btw'` is the inverse, `dispose()` restores the
 * waterfall, and `remaining()` tracks the script.
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { dshSkip, loadDsh } from '../../helpers/dsh-loader.ts'
import { composeLight, type LightComposition } from '../../helpers/composition.ts'
import { installStreamRouter } from '../../helpers/stream-router.ts'

const skip = dshSkip()

/** One request for the scripted route; `purpose` is the lateral marker. */
function request(purpose?: 'btw'): GenerateOptions {
  return {
    provider: 'scripted',
    model: 'scripted-model',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'olá' }] }],
    ...purpose === undefined ? {} : { purpose },
  } as unknown as GenerateOptions
}

/** Drain a chunk stream and return its terminal kind plus its text. */
async function finishOf(stream: AsyncIterable<unknown>): Promise<{ kind: string; text: string }> {
  let kind = 'none'
  let text = ''
  for await (const chunk of stream as AsyncIterable<{ type: string; reason?: { kind?: string }; text?: string }>) {
    if (chunk.type === 'text-delta' && chunk.text !== undefined) text += chunk.text
    if (chunk.type === 'finish') kind = chunk.reason?.kind ?? 'none'
  }
  return { kind, text }
}

/** Run one light composition and close it in the `finally`. */
async function withLight<T>(run: (composition: LightComposition) => Promise<T>): Promise<T> {
  const composition = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'do adaptador' }] }], repeatLast: true })
  try {
    return await run(composition)
  } finally {
    await composition.close()
  }
}

describe('stream-router', { skip }, () => {
  it("serve: 'btw' responde só purpose 'btw' e deixa o pai seguir", async () => {
    const dsh = await loadDsh()
    await withLight(async (composition) => {
      const router = installStreamRouter(dsh, composition.ctx, {
        serve: 'btw',
        script: [{ blocks: [{ type: 'text', text: 'da lateral' }] }],
        repeatLast: true,
      })
      try {
        const lateral = await finishOf(composition.ctx.llm.stream(request('btw')))
        assert.deepEqual(lateral, { kind: 'stop', text: 'da lateral' })
        assert.equal(router.calls.length, 1)
        assert.equal(composition.adapter.calls.length, 0)

        const parent = await finishOf(composition.ctx.llm.stream(request()))
        assert.deepEqual(parent, { kind: 'stop', text: 'do adaptador' })
        assert.equal(router.calls.length, 1, 'o parent não deveria ser servido pelo router')
        assert.equal(composition.adapter.calls.length, 1, 'o parent deveria chegar ao adaptador')
      } finally {
        router.dispose()
      }
    })
  })

  it("serve: 'non-btw' responde o pai por script e repassa o btw ao adaptador", async () => {
    const dsh = await loadDsh()
    await withLight(async (composition) => {
      const router = installStreamRouter(dsh, composition.ctx, {
        serve: 'non-btw',
        script: [{ blocks: [{ type: 'text', text: 'roteirizado' }] }],
        repeatLast: true,
      })
      try {
        const parent = await finishOf(composition.ctx.llm.stream(request()))
        assert.deepEqual(parent, { kind: 'stop', text: 'roteirizado' })
        assert.equal(composition.adapter.calls.length, 0)

        const lateral = await finishOf(composition.ctx.llm.stream(request('btw')))
        assert.deepEqual(lateral, { kind: 'stop', text: 'do adaptador' })
        assert.equal(router.calls.length, 1)
        assert.equal(composition.adapter.calls.length, 1)
      } finally {
        router.dispose()
      }
    })
  })

  it('dispose remove o listener (idempotente)', async () => {
    const dsh = await loadDsh()
    await withLight(async (composition) => {
      const router = installStreamRouter(dsh, composition.ctx, {
        serve: 'btw',
        script: [{ blocks: [{ type: 'text', text: 'da lateral' }] }],
        repeatLast: true,
      })
      router.dispose()
      router.dispose()
      const lateral = await finishOf(composition.ctx.llm.stream(request('btw')))
      assert.deepEqual(lateral, { kind: 'stop', text: 'do adaptador' })
      assert.equal(router.calls.length, 0)
      assert.equal(composition.adapter.calls.length, 1)
    })
  })

  it('remaining() conta os turnos restantes (infinito com repeatLast)', async () => {
    const dsh = await loadDsh()
    await withLight(async (composition) => {
      const finite = installStreamRouter(dsh, composition.ctx, {
        serve: 'btw',
        script: [{ blocks: [{ type: 'text', text: 'a' }] }, { blocks: [{ type: 'text', text: 'b' }] }],
      })
      try {
        assert.equal(finite.remaining(), 2)
        await finishOf(composition.ctx.llm.stream(request('btw')))
        assert.equal(finite.remaining(), 1)
      } finally {
        finite.dispose()
      }
      const infinite = installStreamRouter(dsh, composition.ctx, {
        serve: 'btw',
        script: [{ blocks: [{ type: 'text', text: 'a' }] }],
        repeatLast: true,
      })
      infinite.dispose()
      assert.equal(infinite.remaining(), Number.POSITIVE_INFINITY)
    })
  })

  it('script esgotado lança nomeando o script', async () => {
    const dsh = await loadDsh()
    await withLight(async (composition) => {
      const router = installStreamRouter(dsh, composition.ctx, {
        serve: 'btw',
        script: [{ blocks: [{ type: 'text', text: 'só uma' }] }],
      })
      try {
        await finishOf(composition.ctx.llm.stream(request('btw')))
        assert.throws(() => composition.ctx.llm.stream(request('btw')), /script exhausted/)
      } finally {
        router.dispose()
      }
    })
  })
})
