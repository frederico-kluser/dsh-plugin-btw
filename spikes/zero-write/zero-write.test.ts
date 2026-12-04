/**
 * F0-08 — zero-write matrix assertions against the REAL Host composition.
 *
 * Run on the Mac mini (never on the Acer, G1), from the repository root:
 *
 *   DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness \
 *     node --test spikes/zero-write/zero-write.test.ts
 *
 * 12 measured cells (4 composições × 4 variantes, V2/V4 n/a em C1/C3), the
 * K1–K3 controls and the harness self-tests. Everything is offline: the only
 * network is 127.0.0.1 of `llm-mock-server`. The fictional API key
 * `mock-key-btw-spike` is the only key the mock accepts.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { DSH_LIBS, dshSkip, loadDsh, pluginOf, resolveCheckout } from './harness/dsh-loader.ts'
import { MOCK_API_KEY, composeReal } from './harness/composition.ts'
import {
  DEFAULT_ROUTE, PARENT_TOOLS, applyScenario, sessionBuilder,
} from './harness/session-builder.ts'
import {
  SIDE_MAX_TOKENS, balancedPrefixLength, requestHeaderAndMessages, runLoopLike, runSide,
} from './harness/side-call.ts'
import { assertWorldUnchanged, diffWorld, snapshotWorld } from './harness/diff-session.ts'
import { comparePrefix, wireFacts } from './harness/wire-diff.ts'

const SKIP = dshSkip()
/** Loaded checkout modules; only used by tests that are not skipped. */
const dsh = SKIP === false ? await loadDsh() : undefined

/** Composition shortcuts (PASSO 3). */
const COMPOSITIONS = {
  C0: { persistence: true, sessionLog: true, checkpoint: true },
  C1: { persistence: true, sessionLog: false, checkpoint: true },
  C2: { persistence: true, sessionLog: true, checkpoint: false },
  C3: { persistence: false, sessionLog: false, checkpoint: false },
}

/** Lateral variants (PASSO 3). */
const VARIANTS = {
  V1: { sessionId: 'parent', purpose: 'btw', exclusion: 'none' },
  V2: { sessionId: 'parent', purpose: 'btw', exclusion: 'btw' },
  V3: { sessionId: 'omit', purpose: 'btw', exclusion: 'none' },
  V4: { sessionId: 'parent', purpose: undefined, exclusion: 'btw' },
}

const CALLS_PER_CELL = 3

/** New event types between two snapshots, as "type×N". */
function eventTypesAdded(before, after) {
  const added = []
  for (const [type, count] of Object.entries(after.typeCounts)) {
    const delta = count - (before.typeCounts[type] ?? 0)
    if (delta > 0) added.push(`${type}×${delta}`)
  }
  return added
}

/**
 * Run the 3 consecutive lateral calls of one cell.
 * @param composition - composed Host
 * @param variant - cell variant
 * @param scenario - parent fixture
 * @returns builder, session and per-call records
 */
async function runCellCalls(composition, variant, scenario = 'idleConversation') {
  const builder = await composition.newParent({ scenario })
  const session = builder.session
  const calls = []
  let world = await snapshotWorld(composition, session, { flush: true })
  for (let index = 1; index <= CALLS_PER_CELL; index += 1) {
    const before = await snapshotWorld(composition, session, { flush: false })
    const flushBefore = composition.flushCount()
    const result = await runSide(dsh, composition, session, {
      sessionId: variant.sessionId,
      purpose: variant.purpose,
      question: `pergunta lateral ${index} do teste F0-08`,
    })
    const flushAfter = composition.flushCount()
    const after = await snapshotWorld(composition, session, { flush: true })
    calls.push({
      result,
      facts: wireFacts(result.record),
      deltaSeq: after.seq - before.seq,
      deltaFlush: flushAfter - flushBefore,
      addedTypes: eventTypesAdded(before, after),
      diff: diffWorld(before, after),
      changedFiles: after.files.filter((file) => {
        const previous = before.files.find(entry => entry.path === file.path)
        return previous !== undefined && previous.sha256 !== file.sha256
      }).map(file => file.path),
      newFiles: after.files.filter(file => !before.files.some(entry => entry.path === file.path)).map(file => file.path),
      before,
      after,
    })
    world = after
  }
  return { builder, session, calls, world }
}

/** Compose one cell, run it and hand the calls to the assertions, always closing. */
async function withCell(compositionKey, variantKey, assertions, scenario = 'idleConversation') {
  const composition = await composeReal({ ...COMPOSITIONS[compositionKey], exclusion: VARIANTS[variantKey].exclusion })
  try {
    const cell = await runCellCalls(composition, VARIANTS[variantKey], scenario)
    await assertions(cell, composition)
  } finally {
    await composition.close()
  }
}

/** Every lateral call must complete on the mock (HTTP 200 → finish stop, one request). */
function assertCompleted(call) {
  assert.equal(call.result.finishKind, 'stop', 'finishKind')
  assert.equal(call.result.requestDelta, 1, 'o mock recebeu exatamente 1 pedido')
  assert.equal(call.facts.behavior, 'success', 'comportamento do mock')
}

/** The R2 violation: one new accepted-watermark event written to the parent log. */
function assertAcceptedWrite(call) {
  assertCompleted(call)
  assert.equal(call.deltaSeq, 1, 'Δ session.seq deve ser 1')
  assert.deepEqual(call.addedTypes, ['session-log-deepseek/delivery-accepted×1'], 'evento novo')
  assert.equal(call.facts.hasDshSessionLog, true, 'dsh_session_log presente')
  assert.equal(call.diff.identical, false, 'o oráculo deve ver a escrita')
  assert.ok(call.diff.reasons.some(reason => reason.includes('delivery-accepted')), `motivos: ${call.diff.reasons.join('; ')}`)
  assert.equal(call.changedFiles.length, 1, 'o JSONL do pai tem bytes novos')
}

/** Zero-write: no event, no field, no file change. */
function assertZeroWrite(call) {
  assertCompleted(call)
  assert.equal(call.deltaSeq, 0, 'Δ session.seq deve ser 0')
  assert.equal(call.facts.hasDshSessionLog, false, 'sem dsh_session_log')
  assert.equal(call.diff.identical, true, `o mundo não pode mudar: ${call.diff.reasons.join('; ')}`)
  assert.deepEqual(call.addedTypes, [], 'nenhum evento novo')
  assert.deepEqual(call.newFiles, [], 'nenhum arquivo novo')
  assert.deepEqual(call.changedFiles, [], 'nenhum arquivo alterado')
}

/** Headers the adapter sends for a parent-addressed request (`-compact` never applies). */
function assertParentHeaders(call, session, withSessionId) {
  const headers = call.facts.headers
  assert.equal(typeof headers['x-deepseek-harness-user-id'], 'string')
  if (withSessionId) assert.equal(headers['x-deepseek-harness-session-id'], String(session.id))
  else assert.equal(headers['x-deepseek-harness-session-id'], undefined)
  assert.equal(headers['x-deepseek-harness-compact'], undefined)
}

describe('F0-08 zero-write — harness self-tests', { skip: SKIP }, () => {
  it('dsh-loader: carrega TODAS as 20 entradas de DSH_LIBS do checkout buildado', async () => {
    assert.equal(typeof resolveCheckout(), 'string')
    const keys = Object.keys(DSH_LIBS)
    assert.equal(keys.length, 20, 'DSH_LIBS deve listar as 20 chaves da F1-06')
    assert.equal(await loadDsh(), dsh, 'loadDsh é memoizado')
    for (const key of keys) {
      const module = dsh[key]
      assert.ok(module !== undefined && module !== null, `módulo ${key} não carregado`)
      assert.ok(Object.keys(module).length > 0, `${key} não exporta nada`)
      assert.ok('default' in module || 'apply' in module || typeof module.Context === 'function', `${key} não é plugin nem serviço`)
    }
  })

  it('dsh-loader: pluginOf escolhe .default para serviços e o namespace para { apply }', () => {
    assert.equal(typeof pluginOf(dsh, 'llm'), 'function')
    assert.equal(typeof pluginOf(dsh, 'deepseekAuth'), 'function')
    const logPlugin = pluginOf(dsh, 'sessionLogDeepseek')
    assert.equal(typeof logPlugin.apply, 'function')
    assert.equal(typeof pluginOf(dsh, 'sessionCheckpointPolicy').apply, 'function')
    assert.equal(typeof pluginOf(dsh, 'sessionPersistenceJsonl').apply, 'function')
  })

  it('dsh-loader: dshSkip devolve mensagem acionável quando o checkout/lib falta', () => {
    const missing = dshSkip({ invented: 'packages/does-not-exist' })
    assert.equal(typeof missing, 'string')
    assert.match(missing, /set DSH_CHECKOUT to a built DeepSeek Harness checkout \(missing: /)
    assert.equal(dshSkip(), false)
  })

  it('session-builder: idleConversation produz os 14 eventos na ordem do fixture de referência', () => {
    const builder = sessionBuilder(dsh, { id: 'self-idle' })
    applyScenario(builder, 'idleConversation')
    const types = builder.session.snapshotEvents().map(event => event.type)
    assert.deepEqual(types, [
      'turn/start', 'system/message', 'user/message', 'step/start', 'request/header',
      'assistant/message', 'step/end', 'turn/end',
      'turn/start', 'user/message', 'step/start',
      'assistant/message', 'step/end', 'turn/end',
    ])
    assert.equal(builder.seq, 14)
    const header = builder.session.requestHeader()
    assert.deepEqual(header?.config, DEFAULT_ROUTE)
    assert.deepEqual(header?.tools, PARENT_TOOLS)
    assert.deepEqual(builder.session.deriveMessages().map(message => message.role), [
      'system', 'user', 'assistant', 'user', 'assistant',
    ])
  })

  it('balancedPrefixLength: pai ocioso (cauda assistant fechada) fica inteiro', () => {
    const builder = sessionBuilder(dsh, { id: 'self-balanced-idle' })
    applyScenario(builder, 'idleConversation')
    const messages = builder.session.deriveMessages()
    assert.equal(balancedPrefixLength(messages), messages.length)
  })

  it('balancedPrefixLength: tool call pendente corta o assistant aberto', () => {
    const builder = sessionBuilder(dsh, { id: 'self-balanced-pending' })
    applyScenario(builder, 'pendingToolCall')
    const messages = builder.session.deriveMessages()
    assert.equal(messages.length, 5)
    const cut = balancedPrefixLength(messages)
    assert.equal(cut, 4, 'assistant com tool-call sem resultado é removido do prefixo')
    assert.equal(messages[cut].role, 'assistant')
    assert.ok(messages[cut].content.some(block => block.type === 'tool-call'))
  })

  it('balancedPrefixLength: lote paralelo parcial corta o assistant e o result parcial', () => {
    const builder = sessionBuilder(dsh, { id: 'self-balanced-partial' })
    applyScenario(builder, 'partialParallelBatch')
    const messages = builder.session.deriveMessages()
    assert.equal(messages.length, 6)
    assert.equal(messages.at(-1).role, 'tool')
    assert.equal(balancedPrefixLength(messages), 4, 'corte antes do assistant{A,B,C}')
  })

  it('balancedPrefixLength: lote de tools completo fica inteiro', () => {
    const builder = sessionBuilder(dsh, { id: 'self-balanced-complete' })
    applyScenario(builder, 'idleConversation')
    builder.user('leia a.ts')
      .assistantCalls([{ id: 'self-call-a', name: 'read', arguments: '{"path":"a.ts"}' }])
      .toolResult({ callId: 'self-call-a', text: 'conteúdo' })
      .endStep().endTurn()
    const messages = builder.session.deriveMessages()
    assert.equal(messages.at(-1).role, 'tool')
    assert.equal(balancedPrefixLength(messages), messages.length)
  })

  it('diff-session: snapshot estável é idêntico e um append é detectado', async () => {
    const composition = await composeReal(COMPOSITIONS.C3)
    try {
      const builder = await composition.newParent({ scenario: 'idleConversation' })
      const first = await snapshotWorld(composition, builder.session, { flush: true })
      const second = await snapshotWorld(composition, builder.session, { flush: true })
      assertWorldUnchanged(first, second)
      builder.user('evento de construção do harness')
      const third = await snapshotWorld(composition, builder.session, { flush: true })
      const diff = diffWorld(first, third)
      assert.equal(diff.identical, false)
      assert.ok(diff.reasons.some(reason => reason === `seq ${first.seq}→${third.seq}`), diff.reasons.join('; '))
    } finally {
      await composition.close()
    }
  })

  it('wire-diff: comparePrefix iguala o prefixo do pai (loop) com a lateral cache-safe', async () => {
    const composition = await composeReal({ ...COMPOSITIONS.C0, exclusion: 'none' })
    try {
      const builder = await composition.newParent({ scenario: 'idleConversation' })
      const loop = await runLoopLike(dsh, composition, builder.session)
      const lateral = await runSide(dsh, composition, builder.session, {
        sessionId: 'omit',
        purpose: 'btw',
        question: 'o prefixo é idêntico?',
      })
      const prefix = comparePrefix(loop.record, lateral.record)
      assert.equal(prefix.identical, true, `prefixo diferente: ${prefix.reasons.join('; ')}`)
      assert.equal(prefix.systemEqual, true)
      assert.equal(prefix.toolsEqual, true)
      assert.equal(prefix.firstMessageMismatch, undefined)
      assert.ok(prefix.lateralMessages >= prefix.parentMessages)
      // Furto deliberado do prefixo é detectado.
      const tampered = structuredClone(loop.record)
      tampered.body.tools = [{ name: 'outra', description: 'x', input_schema: { type: 'object' } }]
      assert.equal(comparePrefix(tampered, lateral.record).identical, false)
    } finally {
      await composition.close()
    }
  })

  it('side-call: o pedido lateral é cache-safe (sem system, sem tool_choice, tools do header, prefixo + 1 user)', async () => {
    const composition = await composeReal({ ...COMPOSITIONS.C0, exclusion: 'none' })
    try {
      const builder = await composition.newParent({ scenario: 'idleConversation' })
      const session = builder.session
      const reads = requestHeaderAndMessages(session)
      const cut = balancedPrefixLength(reads.messages)
      const result = await runSide(dsh, composition, session, {
        sessionId: 'omit',
        purpose: 'btw',
        question: 'pergunta cache-safe',
      })
      assert.equal(result.request.system, undefined, 'a lateral não monta system')
      assert.equal(Object.hasOwn(result.request, 'tool_choice'), false, 'a lateral não envia tool_choice')
      assert.equal(Object.hasOwn(result.request, 'tools'), true, 'a lateral mantém tools')
      assert.deepEqual(result.request.tools, reads.header.tools, 'tools = header.tools')
      assert.deepEqual(result.request.toolHistory, reads.toolHistory)
      assert.equal(result.request.messages.length, cut + 1, 'prefixo balanceado + 1 user')
      const tail = result.request.messages.at(-1)
      assert.equal(tail.role, 'user')
      assert.deepEqual(result.request.messages.slice(0, -1), reads.messages.slice(0, cut))
      assert.equal(result.request.purpose, 'btw')
      assert.equal(result.request.sessionId, undefined, "V3 não envia sessionId")
      assert.equal(result.request.maxTokens, SIDE_MAX_TOKENS)
      const facts = wireFacts(result.record)
      assert.equal(facts.hasSystem, true, 'o nó 0 vira o campo system do wire (igual ao pai)')
      assert.equal(facts.toolsCount, 1)
      assert.equal(facts.behavior, 'success')
      // A chave fictícia é a única aceita pelo mock; ela é a que o adaptador enviou.
      assert.equal(process.env.DEEPSEEK_API_KEY, MOCK_API_KEY)
      assert.equal(result.record.headers['x-api-key'], MOCK_API_KEY)
    } finally {
      await composition.close()
    }
  })

  it('llm-mock-server: rejeita qualquer chave diferente da fictícia com 401', async () => {
    const server = await dsh.llmMockServer.startMockLlmServer({
      sequence: ['success'],
      repeatLast: true,
      apiKey: MOCK_API_KEY,
    })
    try {
      const response = await fetch(`${server.baseURL}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': 'chave-real-que-nao-e-a-ficticia' },
        body: '{}',
      })
      assert.equal(response.status, 401)
      assert.equal(server.requests.length, 0, 'pedido não aceito não consome o script')
    } finally {
      await server.close()
    }
  })
})

describe('F0-08 zero-write — matriz C0 (persistence + SessionLog + Checkpoint)', { skip: SKIP }, () => {
  it('C0-V1 — sessionId sem exclusão ESCREVE delivery-accepted no log do pai (viola R2)', async () => {
    await withCell('C0', 'V1', async ({ session, calls }) => {
      for (const call of calls) assertAcceptedWrite(call)
      assert.deepEqual(calls.map(call => call.deltaFlush), [1, 1, 1])
      assert.equal(calls[0].facts.logEvents, 14, '1ª chamada envia os 14 eventos do pai')
      assert.deepEqual(calls.slice(1).map(call => call.facts.logEvents), [1, 1], 'chamadas 2-3 só o aceite anterior')
      assert.deepEqual(calls.map(call => call.facts.logHasAccepted), [false, true, true])
      assert.equal(calls[0].facts.logAfterSeq, -1)
      assert.ok(calls[1].facts.logAfterSeq < calls[1].facts.logThroughSeq)
      assert.ok(calls[0].facts.bodyBytes > calls[1].facts.bodyBytes, 'o campo encolhe após o aceite')
      assert.equal(calls[1].facts.bodyBytes, calls[2].facts.bodyBytes)
      for (const call of calls) {
        assertParentHeaders(call, session, true)
        assert.equal(call.changedFiles.length, 1)
        assert.match(call.changedFiles[0], /session\.v4\.jsonl$/)
      }
    })
  })

  it('C0-V2 — sessionId + exclusão: 0 eventos, sem campo, mas o flush do checkpoint acontece', async () => {
    await withCell('C0', 'V2', async ({ session, calls }) => {
      for (const call of calls) {
        assertZeroWrite(call)
        assert.equal(call.deltaFlush, 1, 'checkpoint faz flush antes do llm/stream')
        assertParentHeaders(call, session, true)
      }
      assert.equal(calls[0].facts.bodyBytes, calls[1].facts.bodyBytes)
    })
  })

  it('C0-V3 — sem sessionId: 0 eventos, sem campo, sem flush, sem header session-id', async () => {
    await withCell('C0', 'V3', async ({ session, calls }) => {
      for (const call of calls) {
        assertZeroWrite(call)
        assert.equal(call.deltaFlush, 0, 'sem sessionId o checkpoint não flusha')
        assertParentHeaders(call, session, false)
      }
    })
  })

  it('C0-V4 — exclusão registrada mas purpose ausente: ≈ V1 (controle negativo)', async () => {
    await withCell('C0', 'V4', async ({ session, calls }) => {
      for (const call of calls) {
        assertAcceptedWrite(call)
        assert.equal(call.deltaFlush, 1)
        assertParentHeaders(call, session, true)
      }
      assert.deepEqual(calls.map(call => call.facts.logEvents), [14, 1, 1])
    })
  })
})

describe('F0-08 zero-write — matriz C1 (persistence + Checkpoint, sem SessionLog)', { skip: SKIP }, () => {
  it('C1-V2 — n/a: sem SessionLog não há exclusão nem campo a medir', async () => {
    const composition = await composeReal(COMPOSITIONS.C1)
    try {
      assert.equal(composition.ctx.get('sessionLogDeepSeek'), undefined)
      assert.notEqual(composition.ctx.get('sessionPersistence'), undefined)
    } finally {
      await composition.close()
    }
  })

  it('C1-V1 — sessionId sem SessionLog: 0 eventos, sem campo, flush do checkpoint', async () => {
    await withCell('C1', 'V1', async ({ session, calls }) => {
      for (const call of calls) {
        assertZeroWrite(call)
        assert.equal(call.deltaFlush, 1)
        assertParentHeaders(call, session, true)
      }
    })
  })

  it('C1-V3 — sem sessionId: 0 eventos, sem campo, sem flush', async () => {
    await withCell('C1', 'V3', async ({ session, calls }) => {
      for (const call of calls) {
        assertZeroWrite(call)
        assert.equal(call.deltaFlush, 0)
        assertParentHeaders(call, session, false)
      }
    })
  })

  it('C1-V4 — n/a: sem SessionLog não há exclusão nem campo a medir', async () => {
    const composition = await composeReal(COMPOSITIONS.C1)
    try {
      assert.equal(composition.ctx.get('sessionLogDeepSeek'), undefined)
    } finally {
      await composition.close()
    }
  })
})

describe('F0-08 zero-write — matriz C2 (persistence + SessionLog, sem Checkpoint)', { skip: SKIP }, () => {
  it('C2-V1 — sessionId sem exclusão escreve delivery-accepted, sem flush', async () => {
    await withCell('C2', 'V1', async ({ session, calls }) => {
      for (const call of calls) {
        assertAcceptedWrite(call)
        assert.equal(call.deltaFlush, 0, 'sem checkpoint não há flush por pedido')
        assertParentHeaders(call, session, true)
      }
      assert.deepEqual(calls.map(call => call.facts.logEvents), [14, 1, 1])
    })
  })

  it('C2-V2 — sessionId + exclusão: 0 eventos e sem campo', async () => {
    await withCell('C2', 'V2', async ({ session, calls }) => {
      for (const call of calls) {
        assertZeroWrite(call)
        assert.equal(call.deltaFlush, 0)
        assertParentHeaders(call, session, true)
      }
    })
  })

  it('C2-V3 — sem sessionId: 0 eventos, sem campo, sem flush', async () => {
    await withCell('C2', 'V3', async ({ session, calls }) => {
      for (const call of calls) {
        assertZeroWrite(call)
        assert.equal(call.deltaFlush, 0)
        assertParentHeaders(call, session, false)
      }
    })
  })

  it('C2-V4 — exclusão registrada, purpose ausente: write igual a V1', async () => {
    await withCell('C2', 'V4', async ({ session, calls }) => {
      for (const call of calls) {
        assertAcceptedWrite(call)
        assert.equal(call.deltaFlush, 0)
        assertParentHeaders(call, session, true)
      }
    })
  })
})

describe('F0-08 zero-write — matriz C3 (nua: sem persistence/log/checkpoint)', { skip: SKIP }, () => {
  it('C3-V2 — n/a: sem SessionLog não há exclusão nem campo a medir', async () => {
    const composition = await composeReal(COMPOSITIONS.C3)
    try {
      assert.equal(composition.ctx.get('sessionLogDeepSeek'), undefined)
      assert.equal(composition.ctx.get('sessionPersistence'), undefined)
    } finally {
      await composition.close()
    }
  })

  it('C3-V1 — sessionId sem plugins de log/checkpoint: 0 eventos, sem campo, sem flush', async () => {
    await withCell('C3', 'V1', async ({ session, calls }) => {
      for (const call of calls) {
        assertZeroWrite(call)
        assert.equal(call.deltaFlush, 0)
        assertParentHeaders(call, session, true)
      }
    })
  })

  it('C3-V3 — sem sessionId: 0 eventos, sem campo, sem header session-id', async () => {
    await withCell('C3', 'V3', async ({ session, calls }) => {
      for (const call of calls) {
        assertZeroWrite(call)
        assert.equal(call.deltaFlush, 0)
        assertParentHeaders(call, session, false)
      }
    })
  })

  it('C3-V4 — n/a: sem SessionLog não há exclusão nem campo a medir', async () => {
    const composition = await composeReal(COMPOSITIONS.C3)
    try {
      assert.equal(composition.ctx.get('sessionLogDeepSeek'), undefined)
    } finally {
      await composition.close()
    }
  })
})

describe('F0-08 zero-write — controles K1–K3', { skip: SKIP }, () => {
  it('K1 — pedido "de loop" (sessionId, sem purpose) continua enviando dsh_session_log', async () => {
    const composition = await composeReal({ ...COMPOSITIONS.C0, exclusion: 'btw' })
    try {
      const builder = await composition.newParent({ scenario: 'idleConversation' })
      const session = builder.session
      const lateral = await runSide(dsh, composition, session, { sessionId: 'parent', purpose: 'btw', question: 'lateral V2' })
      assert.equal(wireFacts(lateral.record).hasDshSessionLog, false)
      const before = await snapshotWorld(composition, session, { flush: false })
      const loop = await runLoopLike(dsh, composition, session)
      const after = await snapshotWorld(composition, session, { flush: true })
      const facts = wireFacts(loop.record)
      assert.equal(loop.finishKind, 'stop')
      assert.equal(loop.requestDelta, 1)
      assert.equal(facts.hasDshSessionLog, true, 'a exclusão é por purpose e não afeta o pedido do pai')
      assert.equal(facts.logEvents, 14, 'o pedido de loop sobe o log do pai')
      assert.equal(facts.headers['x-deepseek-harness-session-id'], String(session.id))
      assert.equal(after.seq - before.seq, 1, 'o próprio pedido de loop aceito grava delivery-accepted')
    } finally {
      await composition.close()
    }
  })

  it('K2 — exclusão registrada DEPOIS da 1ª chamada V1 não desfaz o evento já escrito', async () => {
    const composition = await composeReal({ ...COMPOSITIONS.C0, exclusion: 'none' })
    try {
      const builder = await composition.newParent({ scenario: 'idleConversation' })
      const session = builder.session
      const first = await runSide(dsh, composition, session, { sessionId: 'parent', purpose: 'btw', question: 'lateral V1' })
      assert.equal(wireFacts(first.record).hasDshSessionLog, true)
      const afterFirst = await snapshotWorld(composition, session, { flush: true })
      assert.equal(afterFirst.typeCounts['session-log-deepseek/delivery-accepted'], 1)
      composition.ctx.sessionLogDeepSeek.registerExclusion(request => request.purpose === 'btw')
      const beforeSecond = await snapshotWorld(composition, session, { flush: false })
      const second = await runSide(dsh, composition, session, { sessionId: 'parent', purpose: 'btw', question: 'lateral V2' })
      const afterSecond = await snapshotWorld(composition, session, { flush: true })
      const secondFacts = wireFacts(second.record)
      assert.equal(secondFacts.hasDshSessionLog, false, 'a exclusão passa a valer daqui para frente')
      assert.equal(afterSecond.seq - beforeSecond.seq, 0, 'não houve novo accept')
      assert.equal(afterSecond.typeCounts['session-log-deepseek/delivery-accepted'], 1, 'o evento anterior continua no log')
      assert.equal(afterSecond.seq, afterFirst.seq, 'a exclusão não desfaz nem reescreve o log')
    } finally {
      await composition.close()
    }
  })

  it('K3 — pai pendingToolCall + corte balanceado: o serializador real aceita (HTTP 200)', async () => {
    await withCell('C0', 'V2', async ({ session, calls }) => {
      for (const call of calls) {
        assertZeroWrite(call)
        assert.equal(call.deltaFlush, 1)
        assert.equal(call.facts.behavior, 'success')
        assert.equal(call.result.request.messages.some(message => message.role === 'assistant'
          && message.content.some(block => block.type === 'tool-call')), false, 'a cauda aberta foi cortada do prefixo')
      }
    }, 'pendingToolCall')
  })

  it('K3b — pai partialParallelBatch + corte balanceado: o serializador real aceita (HTTP 200)', async () => {
    await withCell('C0', 'V2', async ({ session, calls }) => {
      for (const call of calls) {
        assertZeroWrite(call)
        assert.equal(call.deltaFlush, 1)
        assert.equal(call.facts.behavior, 'success')
      }
    }, 'partialParallelBatch')
  })
})
