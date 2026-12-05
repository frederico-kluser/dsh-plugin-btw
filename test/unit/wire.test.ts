import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BTW_CHUNK_KINDS, BTW_ERROR_CODES, BTW_STATES } from '../../src/shared/wire.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'

test('BTW_ERROR_CODES na ordem do contrato', () => {
  assert.deepEqual(
    [...BTW_ERROR_CODES],
    [
      'btw/no-header',
      'btw/subagent-unsupported',
      'btw/busy',
      'btw/too-long',
      'btw/aborted',
      'btw/provider',
      'btw/invalid-request',
      'btw/compat',
      'btw/disabled',
      'btw/internal',
    ],
  )
})

test('BTW_STATES = data-btw-state', () => {
  assert.deepEqual([...BTW_STATES], ['idle', 'accepting', 'streaming', 'done', 'error', 'degraded'])
})

test('BTW_CHUNK_KINDS na ordem do stream', () => {
  assert.deepEqual(
    [...BTW_CHUNK_KINDS],
    ['accepted', 'status', 'reasoning-delta', 'text-delta', 'degraded', 'usage', 'done', 'error'],
  )
})

test('exaustividade de BtwChunk (checada pela compilação)', () => {
  const kinds: Record<BtwChunk['kind'], true> = {
    accepted: true,
    status: true,
    'reasoning-delta': true,
    'text-delta': true,
    degraded: true,
    usage: true,
    done: true,
    error: true,
  }
  assert.deepEqual(Object.keys(kinds).sort(), [...BTW_CHUNK_KINDS].sort())
})

test('todo BtwChunk é JSON-only (roundtrip idêntico)', () => {
  const samples: BtwChunk[] = [
    { kind: 'accepted', exchangeId: 'ex-1', openTurn: true, route: { provider: 'deepseek-official', model: 'deepseek-flash' } },
    { kind: 'status', state: 'retrying', attempt: 2, maxAttempts: 3, retryAfterMs: 1000, reason: 'rate-limit', httpStatus: 429 },
    { kind: 'status', state: 'queued', position: 1 },
    { kind: 'status', state: 'waiting', elapsedMs: 8000 },
    { kind: 'reasoning-delta', text: 'pensando' },
    { kind: 'text-delta', text: 'resposta' },
    { kind: 'degraded', reason: 'tool-call-attempt' },
    {
      kind: 'usage',
      usage: { inputTokens: 10, cacheReadTokens: 90, cacheWriteTokens: 0, outputTokens: 5, cacheHitRatio: 0.9, costUsd: 0.0001 },
    },
    {
      kind: 'done',
      exchange: { id: 'ex-1', question: 'q?', answer: 'a', at: '2026-12-04T00:00:00Z', openTurn: false },
    },
    { kind: 'error', code: 'btw/provider', message: 'falhou', retryable: true, reason: 'overloaded', httpStatus: 503, retryAfterMs: 250 },
  ]
  for (const sample of samples) assert.deepEqual(JSON.parse(JSON.stringify(sample)), sample)
})
