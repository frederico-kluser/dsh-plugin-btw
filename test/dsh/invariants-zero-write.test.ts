/**
 * (B) Zero escrita REAL na sessão-pai — R2 (ROADMAP F1-09, PASSO 3; ADR-04;
 * §7.3 R2; RC-07).
 *
 * `composeReal` com `session-log-deepseek` + `session-checkpoint-policy` +
 * `session-persistence-jsonl` MONTADOS. Para CADA `sessionIdPolicy`:
 * `snapshotWorld` (com `flush`) antes/depois do `ask()` ⇒ `assertZeroWrite`
 * (seq, hash dos eventos, tipos, `ctx.sessions.list()`, arquivos/sha256) e a
 * prova de que o corpo lateral NÃO leva `dsh_session_log` enquanto o do pai
 * leva (a extensão está ativa de verdade).
 *
 * Controles negativos (NÃO emitem linha K4):
 * - **B-NEG1 (RC-07)**: reenvia o último `GenerateOptions` do pai com
 *   `sessionId` do pai e `purpose: 'btw'` SEM exclusão ⇒ `delivery-accepted`
 *   novo + arquivo alterado + `dsh_session_log` no corpo;
 * - **B-NEG2**: o mesmo com `registerBtwExclusion(ctx, 'btw')` (F1-01) ativo ⇒
 *   mundo idêntico e corpo sem o campo.
 *
 * `sequence` do mock (ordem de chegada): pai passo 1 `tool_call_success`, pai
 * passo 2 `success`, lateral `success` (NEG: pai ×2 + reenvio `success`).
 */

import { describe, it } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { SESSION_ID_POLICIES } from '../../src/shared/config.ts'
import type { SessionIdPolicy } from '../../src/shared/config.ts'
import { registerBtwExclusion } from '../../src/host/dsh-compat.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { composeReal } from '../helpers/composition.ts'
import type { MockLlmBehavior, RealComposition, ToolFixtureOptions } from '../helpers/composition.ts'
import { diffWorld, eventsOf, snapshotWorld } from '../helpers/diff-session.ts'
import { wireBody } from '../helpers/wire-diff.ts'
import { asDone, assertGrammar, collect } from './support/grammar.ts'
import {
  assertZeroWrite, installStreamRecorder, mountCore, retryFixtureFlake, sessionIds, typesWithPrefix,
  waitForRequestCount, type StreamRecorder,
} from './support/world.ts'

const skipWorld = dshSkip()

/** Ferramenta usada no turno do pai (gera `delivery-accepted` e arquivo persistido). */
function lookupTool(): ToolFixtureOptions {
  return {
    name: 'lookup',
    description: 'Look up one stored value by key.',
    parameters: { key: { type: 'string', description: 'The key to look up.' } },
    async execute(args) {
      return [{ type: 'text', text: `value(${String(args['key'])}) = azul` }]
    },
  }
}

/** Rota real do adaptador montado pelo `composeReal`. */
const MOCK_OPTIONS = {
  toolName: 'lookup',
  toolArguments: '{"key":"deploy-color"}',
} as const

/** Corpo capturado da requisição `index` (falha nomeando o índice). */
function bodyAt(composition: RealComposition, index: number): Record<string, unknown> {
  const body = wireBody(composition.server, index) as Record<string, unknown>
  assert.notEqual(body, undefined, `corpo ${index} ausente`)
  return body
}

/**
 * Reenvia um `GenerateOptions` do pai como chamada lateral crua (RC-07):
 * substitui o `signal` (o do turno do pai já terminou) e força `sessionId` do
 * pai + `purpose: 'btw'`, SEM nenhuma exclusão registrada pelo teste.
 */
async function replayAsSideCall(
  composition: RealComposition,
  parentOptions: GenerateOptions,
  sessionId: string,
): Promise<void> {
  type LlmStreamer = { llm: { stream(request: GenerateOptions): AsyncIterable<StreamChunk> } }
  const llm = (composition.ctx as unknown as LlmStreamer).llm
  const controller = new AbortController()
  const request = {
    ...parentOptions,
    signal: controller.signal,
    sessionId: sessionId as never,
    purpose: 'btw' as never,
  } as GenerateOptions
  for await (const _chunk of llm.stream(request)) {
    /* drena até o fim, como o adaptador faria */
  }
}

/**
 * Monta um pai real com UM turno de ferramenta (2 pedidos) e devolve a
 * composição + o recorder (que captura o último pedido do pai).
 */
async function worldWithParentTurn(mockSequence: readonly MockLlmBehavior[], options: {
  readonly sessionLog?: boolean
  readonly persistence?: boolean
} = {}): Promise<{ composition: RealComposition; recorder: StreamRecorder; sessionId: string; parentSession: Session }> {
  const composition = await composeReal({
    mock: { sequence: [...mockSequence], ...MOCK_OPTIONS },
    model: 'mock-model',
    tools: [lookupTool()],
    sessionLog: options.sessionLog ?? true,
    persistence: options.persistence ?? true,
  })
  try {
    const recorder = installStreamRecorder(composition.ctx)
    const parent = await composition.createParent('b-parent')
    await composition.send(parent, 'use a ferramenta lookup para a cor de deploy')
    await waitForRequestCount(composition, 2, 'turno de ferramenta do pai', {
      diagnose: () => {
        const events = eventsOf(parent.session)
        const last = events.at(-1) as { type?: string; data?: { reason?: unknown } } | undefined
        return `llm/stream=${recorder.options.length}`
          + ` lastEvent=${String(last?.type ?? '-')}/${JSON.stringify(last?.data?.reason ?? '').slice(0, 160)}`
      },
    })
    return { composition, recorder, sessionId: String(parent.session.id), parentSession: parent.session }
  } catch (error) {
    await composition.close().catch(() => {})
    throw error
  }
}

// ────────────────────────────────────────────────────────────────────────────
// B: zero escrita nas DUAS políticas
// ────────────────────────────────────────────────────────────────────────────

for (const policy of SESSION_ID_POLICIES) {
  it(
    `B zero-write real · sessionIdPolicy=${policy}: mundo idêntico e sem dsh_session_log no lateral`,
    { skip: skipWorld },
    async (t: TestContext) => {
      const { composition, sessionId, parentSession } = await retryFixtureFlake(
        () => worldWithParentTurn(['tool_call_success', 'success', 'success']),
        { onRetry: (error, attempt) => t.diagnostic(`B retry=${attempt} motivo=${error.message.slice(0, 240)}`) },
      )
      try {
        const requestsBeforeAsk = composition.server.requests.length
        assert.equal(requestsBeforeAsk, 2, 'o turno do pai com ferramenta faz 2 pedidos')
        assert.notEqual(bodyAt(composition, 0)['dsh_session_log'], undefined, 'controle: a extensão está ativa no pai')

        const before = await snapshotWorld(composition, parentSession)
        const core = await mountCore(composition, { sessionIdPolicy: policy })
        const chunks = await collect(core.ask(sessionId, 'qual é a cor de deploy?'))
        const after = await snapshotWorld(composition, parentSession)

        assertGrammar(chunks)
        const done = asDone(chunks)
        assert.equal(done.exchange.openTurn, false)

        // (1) o oráculo de mundo: seq, hash dos eventos, tipos, sessões, arquivos
        assertZeroWrite(t, before, after, `B-zero-write-${policy}`)
        assert.equal(Number((parentSession as unknown as { seq: number }).seq), before.seq)

        // (2) nenhum delivery-accepted novo, nenhum command/*, nenhuma sessão nova
        assert.equal(
          after.typeCounts['session-log-deepseek/delivery-accepted'] ?? 0,
          before.typeCounts['session-log-deepseek/delivery-accepted'] ?? 0,
          'nenhum delivery-accepted novo no pai',
        )
        assert.deepEqual(typesWithPrefix(after, 'command/'), typesWithPrefix(before, 'command/'))
        assert.deepEqual(typesWithPrefix(after, 'command/'), [], 'zero eventos command/run|done')
        assert.deepEqual(after.sessionIds, before.sessionIds, 'ctx.sessions.list() inalterado')
        assert.deepEqual(sessionIds(composition.ctx), before.sessionIds)
        assert.deepEqual(after.files.map(file => file.path), before.files.map(file => file.path))

        // (3) corpo do lateral sem o upload; corpo do pai com (controle)
        const lateralBody = bodyAt(composition, composition.server.requests.length - 1)
        assert.equal('dsh_session_log' in lateralBody, false, 'lateral sem dsh_session_log')
        assert.notEqual(bodyAt(composition, 0)['dsh_session_log'], undefined, 'pai COM dsh_session_log')

        // (4) cabeçalho de sessão por política (ADR-04)
        const lateralRecord = composition.server.requests[composition.server.requests.length - 1]
        const header = lateralRecord?.headers['x-deepseek-harness-session-id']
        if (policy === 'omit') assert.equal(header, undefined, "omit: sem x-deepseek-harness-session-id")
        else assert.equal(String(header), sessionId, 'pass-and-exclude: header do pai')
        t.diagnostic(
          `B policy=${policy} flushes=${composition.observed.flushes}`
          + ` delivery-accepted=${String(before.typeCounts['session-log-deepseek/delivery-accepted'] ?? 0)}`,
        )
      } finally {
        await composition.close()
      }
    },
  )
}

// ────────────────────────────────────────────────────────────────────────────
// B-NEG1 / B-NEG2: controles negativos do oráculo (RC-07; NÃO emitem K4)
// ────────────────────────────────────────────────────────────────────────────

describe('B controles negativos (RC-07)', { skip: skipWorld }, () => {
  it('B-NEG1 sessionId do pai SEM exclusão ⇒ delivery-accepted novo e dsh_session_log no corpo', async () => {
    const { composition, recorder, sessionId, parentSession } = await retryFixtureFlake(
      () => worldWithParentTurn(['tool_call_success', 'success', 'success']),
    )
    try {
      const parentOptions = recorder.options.at(-1) as GenerateOptions
      assert.ok(parentOptions !== undefined, 'o último pedido do pai foi capturado')
      const before = await snapshotWorld(composition, parentSession)
      await replayAsSideCall(composition, parentOptions, sessionId)
      const after = await snapshotWorld(composition, parentSession)
      const diff = diffWorld(before, after)
      assert.equal(diff.identical, false, 'SEM exclusão o mundo TEM de mudar')
      assert.ok(
        diff.reasons.some(reason => /delivery-accepted/.test(reason)),
        `o diff deveria citar delivery-accepted: ${diff.reasons.join('; ')}`,
      )
      const replayBody = bodyAt(composition, composition.server.requests.length - 1)
      assert.notEqual(replayBody['dsh_session_log'], undefined, 'o corpo reenviado TEM de levar dsh_session_log')
      assert.ok(
        (after.typeCounts['session-log-deepseek/delivery-accepted'] ?? 0)
          > (before.typeCounts['session-log-deepseek/delivery-accepted'] ?? 0),
        '+1 delivery-accepted no log do pai',
      )
    } finally {
      recorder.dispose()
      await composition.close()
    }
  })

  it('B-NEG2 o mesmo com registerBtwExclusion ⇒ mundo idêntico e sem dsh_session_log', async () => {
    const { composition, recorder, sessionId, parentSession } = await retryFixtureFlake(
      () => worldWithParentTurn(['tool_call_success', 'success', 'success']),
    )
    try {
      const parentOptions = recorder.options.at(-1) as GenerateOptions
      const exclusion = registerBtwExclusion(composition.ctx, 'btw')
      assert.equal(exclusion.registered, true, 'registerExclusion disponível no DSH montado')
      const before = await snapshotWorld(composition, parentSession)
      await replayAsSideCall(composition, parentOptions, sessionId)
      const after = await snapshotWorld(composition, parentSession)
      const diff = diffWorld(before, after)
      assert.equal(diff.identical, true, `COM exclusão o mundo TEM de ficar idêntico: ${diff.reasons.join('; ')}`)
      const replayBody = bodyAt(composition, composition.server.requests.length - 1)
      assert.equal('dsh_session_log' in replayBody, false, 'COM exclusão o corpo não leva o upload')
      exclusion.dispose()
    } finally {
      recorder.dispose()
      await composition.close()
    }
  })
})
