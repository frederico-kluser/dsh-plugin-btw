/**
 * Self-tests of `test/helpers/diff-session.ts` (F1-06) — the zero-write ORACLE.
 *
 * The pure part pins `diffWorld`/`assertWorldUnchanged` naming. The composition
 * part proves the oracle is NOT vacuous (RC-07 control): a direct lateral-shaped
 * `ctx.llm.stream` carrying the parent's `sessionId` WITHOUT a registered
 * exclusion writes `session-log-deepseek/delivery-accepted` into the parent log
 * and adds `dsh_session_log` to the wire body — and the oracle reports both.
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { dshSkip, loadDsh } from '../../helpers/dsh-loader.ts'
import { composeReal, MOCK_API_KEY } from '../../helpers/composition.ts'
import {
  assertWorldUnchanged, diffWorld, eventsOf, normalizedTypes, snapshotWorld, type WorldSnapshot,
} from '../../helpers/diff-session.ts'
import { idleConversation } from '../../helpers/session-builder.ts'
import { wireBody } from '../../helpers/wire-diff.ts'

const skip = dshSkip()

/** Build one synthetic snapshot for the pure diff tests. */
function synthetic(overrides: Partial<WorldSnapshot> = {}): WorldSnapshot {
  return {
    seq: 10,
    eventsSha256: 'aaaa',
    typeCounts: { 'turn/start': 1 },
    sessionIds: ['parent'],
    files: [{ path: 'parent/session.v4.jsonl', bytes: 10, sha256: 'bbbb' }],
    ...overrides,
  }
}

describe('diff-session: diffWorld puro', () => {
  it('snapshots idênticos ⇒ identical e sem razões', () => {
    const report = diffWorld(synthetic(), synthetic())
    assert.equal(report.identical, true)
    assert.deepEqual(report.reasons, [])
  })

  it('nomeia seq, eventos novos, sessões e arquivos', () => {
    const report = diffWorld(synthetic(), synthetic({
      seq: 11,
      eventsSha256: 'cccc',
      typeCounts: { 'turn/start': 1, 'session-log-deepseek/delivery-accepted': 1 },
      sessionIds: ['outra', 'parent'],
      files: [
        { path: 'parent/session.v4.jsonl', bytes: 20, sha256: 'dddd' },
        { path: 'outra/session.v4.jsonl', bytes: 5, sha256: 'eeee' },
      ],
    }))
    assert.equal(report.identical, false)
    const joined = report.reasons.join('; ')
    assert.match(joined, /seq 10→11/)
    assert.match(joined, /novos eventos: session-log-deepseek\/delivery-accepted×1/)
    assert.match(joined, /novas sessões: outra/)
    assert.match(joined, /arquivo novo: outra\/session\.v4\.jsonl/)
    assert.match(joined, /arquivo alterado: parent\/session\.v4\.jsonl/)
  })

  it('assertWorldUnchanged lança com as razões', () => {
    assert.doesNotThrow(() => assertWorldUnchanged(synthetic(), synthetic()))
    assert.throws(
      () => assertWorldUnchanged(synthetic(), synthetic({ seq: 12 })),
      /zero-write: o mundo mudou.*seq 10→12/,
    )
  })
})

describe('diff-session: oráculo sobre a composição real', { skip }, () => {
  it('o mundo é idêntico sem ação', async () => {
    const composition = await composeReal({ mock: { sequence: ['success'], repeatLast: true } })
    let parent: Awaited<ReturnType<typeof composition.createParent>> | undefined
    try {
      parent = await composition.createParent('oracle-idle')
      const before = await snapshotWorld(composition, parent.session)
      const after = await snapshotWorld(composition, parent.session)
      assert.equal(diffWorld(before, after).identical, true, diffWorld(before, after).reasons.join('; '))
    } finally {
      await composition.close()
    }
  })

  it('detecta um evento anexado ao log do pai', async () => {
    const composition = await composeReal({ mock: { sequence: ['success'], repeatLast: true } })
    try {
      const dsh = await loadDsh()
      const parent = await composition.createParent('oracle-appended')
      const before = await snapshotWorld(composition, parent.session)
      const session = parent.session as unknown as { append(type: string, data: unknown, options?: unknown): unknown }
      session.append('user/message', dsh.llm.createUserMessage({
        content: [{ type: 'text', text: 'evento anexado pelo teste' }],
        source: { kind: 'user' },
      }), { surfaceOp: 'append' })
      const after = await snapshotWorld(composition, parent.session)
      const report = diffWorld(before, after)
      assert.equal(report.identical, false)
      assert.match(report.reasons.join('; '), /novos eventos: user\/message×1/)
    } finally {
      await composition.close()
    }
  })

  it('detecta uma sessão nova no store', async () => {
    const composition = await composeReal({ mock: { sequence: ['success'], repeatLast: true } })
    try {
      const parent = await composition.createParent('oracle-new-session')
      const before = await snapshotWorld(composition, parent.session)
      composition.ctx.sessions.create('sessao-intrusa' as never)
      const after = await snapshotWorld(composition, parent.session)
      const report = diffWorld(before, after)
      assert.equal(report.identical, false)
      assert.match(report.reasons.join('; '), /novas sessões: sessao-intrusa/)
    } finally {
      await composition.close()
    }
  })

  it('detecta o arquivo persistido alterado por um turno real', async () => {
    const composition = await composeReal({ mock: { sequence: ['success'], repeatLast: true } })
    try {
      const parent = await composition.createParent('oracle-file')
      const before = await snapshotWorld(composition, parent.session)
      await composition.send(parent, 'grave este turno')
      const after = await snapshotWorld(composition, parent.session)
      const report = diffWorld(before, after)
      assert.equal(report.identical, false)
      assert.ok(report.reasons.some(reason => /arquivo (novo|alterado)/.test(reason)), report.reasons.join('; '))
      assert.ok(report.reasons.some(reason => /delivery-accepted/.test(reason)), report.reasons.join('; '))
    } finally {
      await composition.close()
    }
  })

  it('controle negativo RC-07: stream lateral sem exclusão é flagrado e sobe dsh_session_log', async () => {
    const composition = await composeReal({ mock: { sequence: ['success'], repeatLast: true } })
    try {
      const parent = await composition.createParent('rc07-parent')
      await composition.send(parent, 'pergunta do pai')
      const before = await snapshotWorld(composition, parent.session)
      const header = parent.session.requestHeader()
      assert.notEqual(header, undefined)
      const request = {
        ...(header as { config: object }).config,
        messages: parent.session.deriveMessages(),
        toolHistory: parent.session.toolHistory(),
        sessionId: parent.session.id,
        purpose: 'btw',
      } as unknown as GenerateOptions
      const chunks: { type: string }[] = []
      for await (const chunk of composition.ctx.llm.stream(request)) chunks.push(chunk as { type: string })
      assert.equal(chunks.at(-1)?.type, 'finish')
      const after = await snapshotWorld(composition, parent.session)
      const report = diffWorld(before, after)
      assert.equal(report.identical, false, 'o oráculo DEVE flagrar a escrita lateral (RC-07)')
      assert.match(report.reasons.join('; '), /delivery-accepted/)

      const lastIndex = composition.server.requests.length - 1
      const body = wireBody(composition.server, lastIndex)
      assert.notEqual(body['dsh_session_log'], undefined, 'o corpo lateral sem exclusão leva dsh_session_log')
      const record = composition.server.requests[lastIndex]
      const headers = record?.headers as Record<string, unknown>
      assert.equal(String(headers['x-deepseek-harness-session-id']), 'rc07-parent')
      assert.equal(String(headers['x-api-key']), MOCK_API_KEY)
    } finally {
      await composition.close()
    }
  })

  it('normalizedTypes canoniza o preâmbulo do passo na ordem do loop', async () => {
    const dsh = await loadDsh()
    const session: Session = idleConversation(dsh)
    const types = normalizedTypes(session)
    assert.deepEqual(types.slice(0, 8), [
      'turn/start', 'step/start', 'system/message', 'user/message',
      'request/header', 'assistant/message', 'step/end', 'turn/end',
    ])
    assert.deepEqual(types.slice(8), [
      'turn/start', 'step/start', 'user/message', 'assistant/message', 'step/end', 'turn/end',
    ])
    assert.deepEqual(eventsOf(session).map(event => String(event.type)).slice(0, 4), [
      'turn/start', 'system/message', 'user/message', 'step/start',
    ])
  })
})
