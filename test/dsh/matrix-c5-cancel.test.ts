/**
 * C5 — matriz determinística (ROADMAP F5-01, PASSO 3): **cancelamento** (R1/R2,
 * F2-06) sob replay.
 *
 * (1) side `hang`: abortar o chamador termina o gerador SEM `done` (terminal
 *     `btw/aborted`), o `finally` do script roda, o slot/buffers são liberados
 *     (`status().busy === false`, `list` vazia), o pai fica inalterado e uma
 *     nova pergunta funciona.
 * (2) parar o PAI não cancela a lateral já aceita (decisão F2-06).
 * (3) abortar a lateral não afeta o pai: o turno termina no MESMO estado de um
 *     2.º mundo idêntico sem `/btw` (oráculo diferencial `eventSignature`).
 * (4) `signal` já abortado ⇒ terminal imediato e NENHUMA chamada lateral.
 */

import { existsSync, writeFileSync } from 'node:fs'
import { getEventListeners } from 'node:events'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { asDone, assertGrammar } from './support/grammar.ts'
import { eventSignature } from './_support/oracles.ts'
import { createWorld, textSide, worldSkip } from './_support/replay-world.ts'
import type { World, WorldOptions } from './_support/replay-world.ts'
import type { Gate } from './_support/waits.ts'
import { waitFor } from './_support/waits.ts'

const skip = worldSkip()

/** Portão pelo nome (falha nomeando-o quando ainda não existe). */
function gateOf(world: World, name: string): Gate {
  const found = world.gates[name]
  if (found === undefined) assert.fail(`o portão ${name} não foi criado`)
  return found
}

/** Script lateral que só termina quando o sinal aborta (com `finally` observável). */
function hangScript(observe: { finallyRan: boolean; aborted: boolean; ready: () => void }): (options: GenerateOptions) => AsyncIterable<StreamChunk> {
  return options => (async function* (): AsyncGenerator<StreamChunk> {
    try {
      observe.ready()
      await new Promise<void>((resolve) => {
        if (options.signal?.aborted === true) { resolve(); return }
        options.signal?.addEventListener('abort', () => { resolve() }, { once: true })
      })
      assert.equal(options.signal?.aborted, true, 'o script acorda com o sinal abortado')
    } finally {
      observe.finallyRan = true
      observe.aborted = options.signal?.aborted === true
    }
  })()
}

/** Side script que emite 1 texto e fica pendente até o abort (C5(3)). */
function steppedUntilAbort(text: string): (options: GenerateOptions) => AsyncIterable<StreamChunk> {
  return options => (async function* (): AsyncGenerator<StreamChunk> {
    yield { type: 'text-delta', index: 0, text }
    await new Promise<void>((resolve) => {
      if (options.signal?.aborted === true) { resolve(); return }
      options.signal?.addEventListener('abort', () => { resolve() }, { once: true })
    })
  })()
}

describe('C5 — cancelamento: lateral, pai e sinal já abortado (replay T5)', { skip }, () => {
  it('C5(1) abortar a lateral: sem done, finally roda, slot/buffers liberados e nova ask funciona', { skip }, async (t) => {
    const holder: { world?: World } = {}
    const observe = {
      finallyRan: false,
      aborted: false,
      ready: (): void => {
        const world = holder.world
        if (world === undefined) assert.fail('world ainda não criado')
        writeFileSync(world.readyFile('side-hang'), '')
      },
    }
    const world = await createWorld({
      parent: 'c1-idle',
      side: [hangScript(observe), textSide('DEPOIS_OK')],
    })
    holder.world = world
    try {
      await world.runParent('pergunta do pai')
      const before = await world.fingerprint()
      const controller = new AbortController()
      const asking = world.ask('pergunta que será cancelada', { signal: controller.signal })
      await waitFor(() => existsSync(world.readyFile('side-hang')), 'o script lateral entrar no hang', {
        deadlineMs: 15_000,
      })
      assert.equal(world.sideCalls.length, 1)
      controller.abort()
      const result = await asking

      assertGrammar(result.chunks)
      assert.equal(result.chunks.some(chunk => chunk.kind === 'done'), false, 'aborto: SEM chunk done')
      if (result.error !== undefined) {
        assert.equal(result.error.code, 'btw/aborted', 'terminal btw/aborted')
      }
      assert.equal(observe.finallyRan, true, 'o finally do script lateral rodou')
      assert.equal(observe.aborted, true, 'o script viu options.signal.aborted')
      assert.equal(world.service.status(world.parentId).busy, false, 'slot de concorrência liberado')
      assert.deepEqual(world.service.list(world.parentId), [], 'nenhuma troca confirmada')
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0, 'nenhum listener de abort vazado')
      const after = await world.fingerprint()
      assert.deepEqual(after, before, 'K4: abortar a lateral não toca no pai')

      // Uma NOVA pergunta no mesmo mundo funciona (o slot não ficou preso).
      const again = await world.ask('tente de novo')
      assertGrammar(again.chunks)
      const done = asDone(again.chunks)
      assert.equal(done.exchange.answer, 'DEPOIS_OK')
      t.diagnostic(
        `C5(1) terminal=${String(result.error?.code ?? 'fim-sem-terminal')} sideCalls=${world.sideCalls.length}`
        + ` busy=${String(world.service.status(world.parentId).busy)}`,
      )
    } finally {
      await world.close()
    }
  })

  it('C5(2) parar o pai NÃO cancela a lateral já aceita (F2-06)', { skip }, async (t) => {
    const world = await createWorld({
      parent: 'c3-hang-stream',
      side: [{ stepped: [{ type: 'text-delta', index: 0, text: 'LATERAL PARCIAL' }], gate: 'side' }],
    })
    try {
      world.startParent('pedido demorado do pai')
      await waitFor(() => existsSync(world.readyFile('parent')), 'o pai entrar no hang do replay')
      let cancelledParent = false
      const asking = world.ask('lateral que deve terminar', {
        onChunk: (chunk, index) => {
          if (chunk.kind === 'text-delta' && index > 0 && !cancelledParent) {
            cancelledParent = true
            // Cancela o pai no MEIO do stream lateral e só então libera o portão.
            void world.cancelParent().then(() => {
              gateOf(world, 'side').release()
            })
          }
        },
      })
      await waitFor(() => world.gates['side'] !== undefined, 'o portão do script lateral existir', { deadlineMs: 15_000 })
      const result = await asking
      assertGrammar(result.chunks)
      const done = asDone(result.chunks)
      assert.equal(done.exchange.answer, 'LATERAL PARCIAL', 'a lateral COMPLETA depois de o pai ser cancelado')
      await waitFor(() => world.agent.status === 'idle', 'o pai assentar após o cancel', { deadlineMs: 15_000 })
      const turnEnds = world.events.filter(event => event.type === 'turn/end')
      const reason = (turnEnds.at(-1)?.data['reason'] ?? {}) as { readonly kind?: unknown }
      assert.equal(reason.kind, 'aborted', 'o pai terminou abortado')
      assert.equal(cancelledParent, true)
      t.diagnostic(`C5(2) answer=${JSON.stringify(done.exchange.answer)} parentEnd=${String(reason.kind)}`)
    } finally {
      await world.close()
    }
  })

  it('C5(3) abortar a lateral não afeta o pai (diferencial eventSignature)', { skip }, async (t) => {
    const tools: WorldOptions['tools'] = [
      { name: 'tool_a', result: 'A_DONE' },
      { name: 'tool_b', gate: true, result: 'B_DONE' },
    ]
    const world = await createWorld({
      parent: 'c3-batch-ab',
      tools,
      side: [steppedUntilAbort('LATERAL ABORTADA')],
    })
    let signatures: string[] = []
    try {
      const running = world.runParent('lote paralelo A/B')
      await waitFor(
        () => world.events.some(event => {
          if (event.type !== 'tool/result') return false
          const message = event.data['message'] as { readonly toolCallId?: unknown } | undefined
          return String(message?.toolCallId) === 'call_a'
        }),
        'o tool/result de call_a',
        { deadlineMs: 15_000 },
      )
      await waitFor(() => world.gates['tool_b']?.isEntered === true, 'a ferramenta tool_b bloquear', {
        deadlineMs: 15_000,
      })
      const controller = new AbortController()
      let sawDelta = false
      const asking = world.ask('lateral abortada no meio', {
        signal: controller.signal,
        onChunk: (chunk) => {
          if (chunk.kind === 'text-delta') {
            sawDelta = true
            controller.abort()
          }
        },
      })
      const result = await asking
      assert.equal(sawDelta, true, 'a lateral começou a streamar antes do abort')
      assert.equal(result.chunks.some(chunk => chunk.kind === 'done'), false)
      gateOf(world, 'tool_b').release()
      await running
      assert.equal(world.agent.status, 'idle')
      signatures = world.events.map(eventSignature)
      t.diagnostic(`C5(3) events=${signatures.length} sideCalls=${world.sideCalls.length}`)
    } finally {
      await world.close()
    }
    // Controle: o MESMO cenário sem `/btw` termina no mesmo estado.
    const control = await createWorld({ parent: 'c3-batch-ab', tools })
    try {
      const running = control.runParent('lote paralelo A/B')
      await waitFor(() => control.gates['tool_b']?.isEntered === true, 'o controle bloquear tool_b', {
        deadlineMs: 15_000,
      })
      gateOf(control, 'tool_b').release()
      await running
      assert.deepEqual(signatures, control.events.map(eventSignature))
    } finally {
      await control.close()
    }
  })

  it('C5(4) signal já abortado: terminal imediato e sideCalls.length===0', { skip }, async (t) => {
    const world = await createWorld({ parent: 'c1-idle', side: [textSide('NÃO DEVE CHEGAR')] })
    try {
      await world.runParent('pergunta do pai')
      const before = await world.fingerprint()
      const controller = new AbortController()
      controller.abort()
      const result = await world.ask('nunca deveria começar', { signal: controller.signal })
      assertGrammar(result.chunks)
      assert.equal(result.chunks.some(chunk => chunk.kind === 'done'), false)
      assert.equal(result.error?.code, 'btw/aborted')
      assert.equal(world.sideCalls.length, 0, 'nenhuma chamada lateral chegou ao listener')
      const after = await world.fingerprint()
      assert.deepEqual(after, before, 'K4: pai inalterado')
      t.diagnostic(`C5(4) terminal=${String(result.error?.code)} chunks=${result.chunks.length}`)
    } finally {
      await world.close()
    }
  })
})
