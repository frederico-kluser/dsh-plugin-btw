#!/usr/bin/env node
/**
 * TEMPORARY connectivity probe for the F1-10 live route (deleted before the PR).
 * Spends a few tenths of a cent: one short parent turn + one short side ask.
 * Prints redacted facts only (no prompts, no key).
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { composeLive } from './lib/compose-live.mjs'
import { dshCheckout } from '../../test/helpers/dsh-loader.ts'

const checkout = dshCheckout()
if (checkout === undefined) {
  console.error('probe: DSH_CHECKOUT missing')
  process.exit(2)
}
const stateDir = mkdtempSync(join(tmpdir(), 'btw-f1-probe-'))
const model = process.env['BTW_PROBE_MODEL'] ?? 'deepseek/deepseek-v4.1-flash'
const composition = await composeLive({
  mode: 'live',
  model,
  provider: 'openrouter',
  persona: 'You are a terse assistant in a probe. Reply with exactly OK when asked.',
  policy: 'omit',
  stateDir,
  maxTokensParent: 256,
  sideMaxTokens: 128,
  wireHooks: {
    beforeRequest(facts) {
      console.log('wire.before', JSON.stringify({ purpose: facts.purpose, provider: facts.provider, model: facts.model, maxTokens: facts.maxTokens, messages: facts.messageCount, roles: facts.messageRoles }))
    },
    onUsage(record, usage) {
      console.log('wire.usage', JSON.stringify({ purpose: record.purpose, usage }))
    },
  },
})
try {
  const parent = await composition.createParent('probe-parent')
  console.log('parent.status', parent.status)
  await composition.send(parent, 'Reply with exactly OK.')
  console.log('parent.done', JSON.stringify(composition.observed.errors))
  const accepted = []
  let usage
  let done
  let error
  for await (const chunk of composition.core.ask(String(parent.session.id), 'Reply with exactly OK.')) {
    accepted.push(chunk.kind)
    if (chunk.kind === 'usage') usage = chunk.usage
    if (chunk.kind === 'done') done = chunk.exchange
    if (chunk.kind === 'error') error = { code: chunk.code, message: chunk.message }
  }
  console.log('side.chunks', JSON.stringify(accepted))
  console.log('side.usage', JSON.stringify(usage))
  console.log('side.done', JSON.stringify(done === undefined ? null : { answerChars: done.answer.length, openTurn: done.openTurn, degraded: done.degraded }))
  console.log('side.error', JSON.stringify(error ?? null))
  console.log('proxy.stats', JSON.stringify({ requests: composition.proxy.stats.requests, pinned: composition.proxy.stats.pinned, failed: composition.proxy.stats.failed, records: composition.proxy.stats.records.map(record => ({ status: record.status, model: record.model, pin: record.pinnedProvider, messages: record.messageCount, toolsSha: record.toolsSha, maxTokens: record.maxTokens, roles: record.messageRoles })) }))
  console.log('wire.records', JSON.stringify(composition.wire.records.map(record => ({ purpose: record.purpose, provider: record.provider, model: record.model, maxTokens: record.maxTokens, sessionId: record.hasSessionId, messages: record.messageCount, roles: record.messageRoles, ok: record.ok, error: record.error, usage: record.usage }))))
} finally {
  await composition.close()
}
console.log('probe: done')
