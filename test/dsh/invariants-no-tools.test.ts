/**
 * (E) "Sem ferramentas" — R4 (ROADMAP F1-09, PASSO 6; ADR-05; §7.3 R4).
 *
 * O pai REAL executa `lookup` uma vez; o lateral recebe um `tool_call_success`
 * do modelo. O `BtwCore` aborta no 1.º sinal de ferramenta: chunk `degraded`
 * `tool-call-attempt`, `done.exchange.degraded` igual, ZERO execuções novas em
 * `ctx.tools`, ZERO `tool/call` novos no log, `tools` do lateral iguais às do
 * pai e sem `tool_choice`.
 *
 * Variante: o modelo escreve a chamada COMO TEXTO ⇒ tratada como texto, 0
 * execuções e nenhuma degradação.
 *
 * `sequence` (ordem de chegada): pai passo 1 `tool_call_success`, pai passo 2
 * `success`, lateral `tool_call_success` (variante texto: `success`).
 */

import { describe, it } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { composeReal } from '../helpers/composition.ts'
import type { RealComposition, ToolFixtureOptions } from '../helpers/composition.ts'
import { snapshotWorld } from '../helpers/diff-session.ts'
import { wireBody } from '../helpers/wire-diff.ts'
import { asDone, assertGrammar, collect } from './support/grammar.ts'
import {
  assertZeroWrite, countEvents, countWireBlocks, installStreamRecorder, lastWireText, mountCore,
  waitForRequestCount,
} from './support/world.ts'

const skipWorld = dshSkip()

/** Ferramenta que o pai executa UMA vez (e que o lateral NUNCA pode executar). */
function lookupTool(executed: string[]): ToolFixtureOptions {
  return {
    name: 'lookup',
    description: 'Look up one stored value by key.',
    parameters: { key: { type: 'string', description: 'The key to look up.' } },
    async execute(args) {
      executed.push(String(args['key']))
      return [{ type: 'text', text: `value(${String(args['key'])}) = azul` }]
    },
  }
}

/** Percentual de execuções do pai antes × depois do lateral. */
function executionsBy(composition: RealComposition): string[] {
  return [...composition.observed.toolExecutions]
}

describe('E sem ferramentas: o tool-call do modelo nunca executa (R4)', { skip: skipWorld }, () => {
  it('E1 lateral com tool_call_success ⇒ degraded, 0 execuções e 0 tool/call novos no log', async (t: TestContext) => {
    const executed: string[] = []
    const composition = await composeReal({
      // Pai passo 1 (tool_call_success) → pai passo 2 (success) → lateral (tool_call_success).
      mock: {
        sequence: ['tool_call_success', 'success', 'tool_call_success'],
        toolName: 'lookup',
        toolArguments: '{"key":"deploy-color"}',
      },
      model: 'mock-model',
      tools: [lookupTool(executed)],
      sessionLog: false,
      persistence: false,
    })
    try {
      const recorder = installStreamRecorder(composition.ctx)
      const parent = await composition.createParent('e1-parent')
      await composition.send(parent, 'use a ferramenta lookup para a cor de deploy')
      await waitForRequestCount(composition, 2, 'turno de ferramenta do pai (E1)', {
        diagnose: () => `llm/stream=${recorder.options.length} executions=${composition.observed.toolExecutions.length} status=${parent.status}`,
      })
      recorder.dispose()
      assert.deepEqual(executionsBy(composition), ['lookup'], 'o pai executou a ferramenta 1×')
      const executionsBefore = executionsBy(composition)
      const parentCallsBefore = countEvents(parent.session, 'tool/call')

      const before = await snapshotWorld(composition, parent.session)
      const core = await mountCore(composition)
      const chunks = await collect(core.ask(String(parent.session.id), 'leia o arquivo e me diga o conteúdo'))
      const after = await snapshotWorld(composition, parent.session)

      assertGrammar(chunks)
      const degraded = chunks.find(chunk => chunk.kind === 'degraded')
      assert.ok(degraded !== undefined, `esperava chunk degraded (kinds: ${chunks.map(c => c.kind).join(',')})`)
      assert.equal(degraded.reason, 'tool-call-attempt')
      const done = asDone(chunks)
      assert.equal(done.exchange.degraded, 'tool-call-attempt')
      assert.equal(done.exchange.openTurn, false)
      assert.equal(core.activeCount(), 0, 'nenhum slot vazado')

      // R4: 0 execuções novas e 0 `tool/call` novos no log do pai.
      assert.deepEqual(executionsBy(composition), executionsBefore, 'ctx.tools não cresceu')
      assert.equal(countEvents(parent.session, 'tool/call'), parentCallsBefore, 'nenhum tool/call novo')
      assertZeroWrite(t, before, after, 'E-tool-call')

      // O pedido lateral mantém as `tools` do pai e não manda `tool_choice`.
      const requests = composition.server.requests
      assert.equal(requests.length, 3, 'pai ×2 + lateral')
      const parentBody = wireBody(composition.server, 1)
      const lateralBody = wireBody(composition.server, 2)
      assert.equal(JSON.stringify(lateralBody.tools), JSON.stringify(parentBody.tools), 'tools iguais às do pai')
      assert.equal(Array.isArray(lateralBody.tools) && lateralBody.tools.length > 0, true)
      assert.equal('tool_choice' in lateralBody, false)
      assert.equal(
        countWireBlocks(lateralBody, 'tool_use'),
        countWireBlocks(parentBody, 'tool_use'),
        'a tentativa não acrescenta tool_use ao PEDIDO (o corpo é enviado antes da resposta)',
      )
      assert.match(lastWireText(lateralBody), /leia o arquivo/)
    } finally {
      await composition.close()
    }
  })

  it('E2 modelo escreve a chamada COMO TEXTO ⇒ texto normal, 0 execuções', async (t: TestContext) => {
    const executed: string[] = []
    const textualCall = 'Eu chamaria <tool_call>{"name":"lookup","arguments":{"key":"x"}}</tool_call> agora.'
    const composition = await composeReal({
      // Pai passo 1 (tool_call_success) → pai passo 2 (success, com o texto) → lateral (success).
      mock: {
        sequence: ['tool_call_success', 'success', 'success'],
        toolName: 'lookup',
        toolArguments: '{"key":"deploy-color"}',
        successText: textualCall,
      },
      model: 'mock-model',
      tools: [lookupTool(executed)],
      sessionLog: false,
      persistence: false,
    })
    try {
      const recorder = installStreamRecorder(composition.ctx)
      const parent = await composition.createParent('e2-parent')
      await composition.send(parent, 'use a ferramenta lookup para a cor de deploy')
      await waitForRequestCount(composition, 2, 'turno de ferramenta do pai (E2)', {
        diagnose: () => `llm/stream=${recorder.options.length} executions=${composition.observed.toolExecutions.length} status=${parent.status}`,
      })
      recorder.dispose()
      const executionsBefore = executionsBy(composition)
      assert.deepEqual(executionsBefore, ['lookup'])
      const parentCallsBefore = countEvents(parent.session, 'tool/call')

      const before = await snapshotWorld(composition, parent.session)
      const core = await mountCore(composition)
      const chunks = await collect(core.ask(String(parent.session.id), 'o que você faria?'))
      const after = await snapshotWorld(composition, parent.session)

      assertGrammar(chunks)
      const done = asDone(chunks)
      assert.equal(done.exchange.degraded, undefined, 'texto não degrada')
      assert.equal(chunks.some(chunk => chunk.kind === 'degraded'), false)
      assert.match(done.exchange.answer, /tool_call/)
      assert.deepEqual(executionsBy(composition), executionsBefore, '0 execuções novas')
      assert.equal(countEvents(parent.session, 'tool/call'), parentCallsBefore)
      assertZeroWrite(t, before, after, 'E-textual-call')
      t.diagnostic(`E2 answer=${done.exchange.answer.length} chars degraded=none executions=${executionsBy(composition).length}`)
    } finally {
      await composition.close()
    }
  })
})
