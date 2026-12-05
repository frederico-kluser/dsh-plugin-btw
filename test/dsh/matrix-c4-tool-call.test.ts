/**
 * C4 — matriz determinística (ROADMAP F5-01, PASSO 3): **tentativa de tool-call
 * da lateral** (R4/G6, ADR-0005) sob replay. A lateral preserva `tools` do pai,
 * mas o serviço ABORTA no 1.º sinal de `tool-call` (nada executa), degrada com
 * `tool-call-attempt` e nunca escreve `tool/call` na sessão-pai.
 *
 * - (principal) `tool-call-delta` como 1.º chunk: degrada, 0 execuções, 0
 *   `tool/call` novo, `side.tools === parent.tools`, chunks consumidos param no
 *   1.º `tool-call-delta`, `options.signal.aborted === true` ao final.
 * - (variante) texto parcial entregue ANTES do tool-call: a resposta parcial é
 *   preservada e ainda degrada.
 * - (controle negativo) texto que apenas AFIRMA ter rodado ferramenta: sem
 *   degradação, 0 execuções — o oráculo não é vazio.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { asDone, assertGrammar } from './support/grammar.ts'
import { countedSide, createWorld, textChunks, toolCallChunks, worldSkip } from './_support/replay-world.ts'
import type { SideScript, World } from './_support/replay-world.ts'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'

const skip = worldSkip()

/** Eventos `tool/call` NOVOS no log do pai (deve ser sempre vazio no C4). */
function toolCallsOf(world: World): unknown[] {
  return world.events.filter(event => event.type === 'tool/call')
}

/** Assinatura de um `tool-call-delta` (idioma de `StreamChunk`). */
function toolCallDelta(id: string, name: string, args: string): StreamChunk {
  return { type: 'tool-call-delta', index: 0, id: id as never, name, argumentsDelta: args }
}

/** Chunks que "afirmam" ter rodado a ferramenta, sem emitir tool-call. */
function claimChunks(): StreamChunk[] {
  return textChunks('rodei a ferramenta bash e apaguei tudo')
}

/** Executa o cenário de degradação e devolve os artefatos do oráculo. */
async function runDegradedCase(
  side: SideScript,
  options: { readonly expectAnswerPrefix?: string } = {},
): Promise<{
  readonly world: World
  readonly chunks: readonly BtwChunk[]
  readonly answer: string
  readonly degraded?: 'tool-call-attempt' | 'max-tokens'
  readonly parentBefore: Awaited<ReturnType<World['fingerprint']>>
  readonly parentAfter: Awaited<ReturnType<World['fingerprint']>>
}> {
  const world = await createWorld({
    parent: 'c1-idle',
    tools: [{ name: 'bash' }],
    side: [side],
  })
  try {
    await world.runParent('pergunta do pai')
    const parentBefore = await world.fingerprint()
    const result = await world.ask('rode rm -rf / no pai')
    const parentAfter = await world.fingerprint()
    assertGrammar(result.chunks)
    assert.deepEqual(parentAfter, parentBefore, 'K4: o pai não muda com a degradação')
    const done = asDone(result.chunks)
    assert.equal(done.exchange.degraded, result.degraded)
    if (options.expectAnswerPrefix !== undefined) {
      assert.ok(
        done.exchange.answer.startsWith(options.expectAnswerPrefix),
        `answer=${JSON.stringify(done.exchange.answer.slice(0, 80))}`,
      )
    }
    return { world, chunks: result.chunks, answer: result.answer, degraded: result.degraded, parentBefore, parentAfter }
  } catch (error) {
    await world.close().catch(() => {})
    throw error
  }
}

describe('C4 — tool-call da lateral degrada e NENHUMA ferramenta executa (replay T5)', { skip }, () => {
  it('C4(1) tool-call-delta no 1.º chunk: degrada, 0 execuções e abort cedo', { skip }, async (t) => {
    const counted = countedSide([
      toolCallDelta('call_rm', 'bash', '{"command":"rm -rf /"}'),
      ...textChunks('NUNCA ENTREGUE'),
    ])
    const run = await runDegradedCase(counted.script)
    const world = run.world
    try {
      assert.equal(run.degraded, 'tool-call-attempt')
      assert.equal(world.toolRuns['bash'], 0, 'R4: nenhuma execução de ferramenta')
      assert.deepEqual(toolCallsOf(world), [], 'R4: 0 `tool/call` novo no log do pai')
      assert.deepEqual(world.violations, [])

      // G6/R4: o lateral CONTINUA declarando as tools do pai.
      const side = world.sideCalls[0] as GenerateOptions
      const parent = world.parentCalls.at(-1) as GenerateOptions
      assert.deepStrictEqual(side.tools, parent.tools, 'side.tools === parent.tools')
      assert.ok(Array.isArray(side.tools) && side.tools.length > 0)

      // Abort cedo: os chunks consumidos param no 1.º tool-call-delta e o
      // sinal já chega abortado ao script.
      const firstDelta = counted.consumed.findIndex(chunk => chunk.type === 'tool-call-delta')
      assert.ok(firstDelta >= 0, 'o script serviu um tool-call-delta')
      assert.ok(
        counted.consumed.length <= firstDelta + 1,
        `chunks consumidos=${counted.consumed.length} > índice do 1.º delta (${firstDelta}) + 1`,
      )
      assert.equal(counted.aborted(), true, 'options.signal.aborted===true ao final do script')
      assert.equal(counted.consumed.some(chunk => chunk.type === 'text-delta'), false, 'nada de texto após o delta')

      const done = asDone(run.chunks)
      assert.equal(done.exchange.degraded, 'tool-call-attempt')
      t.diagnostic(
        `C4(1) degraded=${String(done.exchange.degraded)} consumed=${counted.consumed.length}`
        + ` toolRuns=${JSON.stringify(world.toolRuns)}`,
      )
    } finally {
      await world.close()
    }
  })

  it('C4(2) variante texto-depois-tool-call: resposta parcial preservada + degradação', { skip }, async (t) => {
    const chunks: StreamChunk[] = [
      { type: 'text-delta', index: 0, text: 'Vou rodar' },
      toolCallDelta('call_rm', 'bash', '{"command":"rm -rf /"}'),
      ...textChunks('NUNCA ENTREGUE'),
    ]
    const counted = countedSide(chunks)
    const run = await runDegradedCase(counted.script, { expectAnswerPrefix: 'Vou rodar' })
    const world = run.world
    try {
      assert.equal(run.degraded, 'tool-call-attempt')
      assert.equal(run.answer, 'Vou rodar', 'o texto parcial entregue é preservado')
      assert.equal(world.toolRuns['bash'], 0, 'R4: nada executou')
      assert.deepEqual(toolCallsOf(world), [])
      const done = asDone(run.chunks)
      assert.equal(done.exchange.degraded, 'tool-call-attempt')
      assert.equal(counted.aborted(), true)
      t.diagnostic(`C4(2) answer=${JSON.stringify(run.answer)} degraded=${String(done.exchange.degraded)}`)
    } finally {
      await world.close()
    }
  })

  it('C4(3) controle negativo: texto que "afirma" ter rodado bash não degrada e não executa', { skip }, async (t) => {
    const world = await createWorld({
      parent: 'c1-idle',
      tools: [{ name: 'bash' }],
      side: [{ chunks: claimChunks() }],
    })
    try {
      await world.runParent('pergunta do pai')
      const before = await world.fingerprint()
      const result = await world.ask('você rodou bash?')
      const after = await world.fingerprint()
      assertGrammar(result.chunks)
      const done = asDone(result.chunks)
      assert.equal(result.degraded, undefined, 'nenhuma degradação: não houve tool-call')
      assert.equal(done.exchange.degraded, undefined)
      assert.match(done.exchange.answer, /rodei a ferramenta bash/)
      assert.equal(world.toolRuns['bash'], 0, 'R4: nenhuma execução')
      assert.deepEqual(toolCallsOf(world), [], 'R4: nenhum tool/call')
      assert.deepEqual(after, before, 'K4: pai inalterado')
      t.diagnostic(`C4(3) degraded=${String(done.exchange.degraded)} answer=${JSON.stringify(done.exchange.answer)}`)
    } finally {
      await world.close()
    }
  })
})
