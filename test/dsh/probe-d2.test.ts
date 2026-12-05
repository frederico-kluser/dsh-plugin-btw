/** TEMPORARY probe D2 (delete). */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Message } from '@deepseek-ai/dsh-llm'
import { BtwCore } from '../../src/host/service.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { composeReal } from '../helpers/composition.ts'
import { corruptHistory, genHistory, TAIL_KINDS } from '../helpers/gen-history.ts'
import type { TailKind } from '../helpers/gen-history.ts'
import { createPrng, seedFromEnv } from '../helpers/prng.ts'
import { wireBody } from '../helpers/wire-diff.ts'
import { mountCore, realRoute, sessionFromHistory } from './support/world.ts'

const skip = dshSkip()

function shape(messages: readonly Message[]): string {
  return messages.map(message => `${message.role}`).join(',')
}

function texts(messages: readonly Message[]): string[] {
  return messages.map(message => {
    const parts: string[] = []
    for (const block of message.content) {
      if (block.type === 'text') parts.push(block.text)
      if (block.type === 'tool-call') parts.push(`[call:${String(block.id)}]`)
    }
    return `${message.role}:${parts.join('|').slice(0, 80)}`
  })
}

describe('probe-d2', { skip }, () => {
  it('reproduz seed index', async (t) => {
    const seed = seedFromEnv()
    const targetIndex = 276
    const framing = 'append'
    const prng = createPrng(seed)
    let historySeed = 0
    let tailKind: TailKind = 'idle'
    let history = genHistory({ seed: 1 })
    let corrupted: ReturnType<typeof corruptHistory> | undefined
    for (let index = 0; index <= targetIndex; index += 1) {
      tailKind = TAIL_KINDS[index % TAIL_KINDS.length] as TailKind
      historySeed = prng.int(0x7fff_ffff)
      history = genHistory({ seed: historySeed, tailKind })
      corrupted = tailKind === 'idle' || tailKind === 'in-flight-request'
        ? corruptHistory(history, prng.int(0x7fff_ffff))
        : undefined
    }
    t.diagnostic(`seed=${seed} historySeed=${historySeed} tail=${tailKind} corrupted=${corrupted !== undefined}`)
    const messages = (corrupted?.messages ?? history.messages) as readonly Message[]
    t.diagnostic(`shape=${shape(messages)}`)
    t.diagnostic(`texts=${texts(messages).join(' || ')}`)
    const orphanIndex = messages.findIndex(message => message.role === 'tool'
      && String((message as { toolCallId?: unknown }).toolCallId ?? '').startsWith('orphan-call-'))
    t.diagnostic(`orphanIndex=${orphanIndex} len=${messages.length}`)
    const composition = await composeReal({
      mock: { sequence: ['success'], repeatLast: true, chunkDelayMs: 0 },
      agents: 'fake',
      model: 'deepseek-flash',
      sessionLog: false,
      persistence: false,
    })
    try {
      const fake = composition.fakeAgents
      assert.ok(fake !== undefined)
      const route = realRoute('deepseek-flash')
      const session = sessionFromHistory(composition.dsh, messages, { id: 'probe-d2', route, openTail: tailKind !== 'idle' })
      fake.registerSession(session)
      const core = await mountCore(composition, { suffixFraming: framing })
      const chunks: unknown[] = []
      for await (const chunk of core.ask('probe-d2', 'Why?')) chunks.push(chunk)
      t.diagnostic(`terminal=${JSON.stringify((chunks.at(-1) as { kind: string }).kind)}`)
      const body = wireBody(composition.server, 0)
      t.diagnostic(`wire=${JSON.stringify(body.messages).slice(0, 4000)}`)
      const wireJson = JSON.stringify(body.messages ?? [])
      let cursor = 0
      for (const message of messages.slice(0, orphanIndex < 0 ? messages.length : orphanIndex)) {
        if (message.role !== 'user' && message.role !== 'assistant') continue
        for (const block of message.content) {
          if (block.type !== 'text' || block.text.length === 0) continue
          const needle = JSON.stringify(block.text).slice(1, -1)
          const found = wireJson.indexOf(needle, cursor)
          t.diagnostic(`expected "${block.text}" found=${found} cursor=${cursor}`)
          if (found < 0) break
          cursor = found + needle.length
        }
      }
    } finally {
      await composition.close()
    }
  })
})
