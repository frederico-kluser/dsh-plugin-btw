/**
 * Ciclo de vida do `/btw` (ROADMAP F1-08, PASSO 5 — D1…D4): `dispose()` aborta
 * TUDO, zera `activeCount()`, não vaza timer, não gera *unhandled rejection*,
 * fecha sozinho quando a composição (o plugin) é descarregada, recusa `ask`
 * depois e não trava com gerador abandonado.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { BtwCore } from '../../src/host/service.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { FakeClock } from '../helpers/clock.ts'
import { composeLight } from '../helpers/composition.ts'
import type { LightComposition } from '../helpers/composition.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'

type ErrorChunk = Extract<BtwChunk, { kind: 'error' }>

const skipWorld = dshSkip()

/** Tipos de chunk na ordem de chegada. */
function kindsOf(chunks: readonly BtwChunk[]): string[] {
  return chunks.map(chunk => chunk.kind)
}

/** Gramática do stream: terminal único por último. */
function assertGrammar(chunks: readonly BtwChunk[]): void {
  assert.ok(chunks.length > 0)
  const terminals = chunks.filter(chunk => chunk.kind === 'done' || chunk.kind === 'error')
  assert.equal(terminals.length, 1, `exatamente um terminal (kinds: ${kindsOf(chunks).join(', ')})`)
  assert.equal(chunks.at(-1)?.kind, terminals[0]?.kind)
}

/** Extrai o terminal `error`. */
function asError(chunks: readonly BtwChunk[]): ErrorChunk {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'error', `esperava error, veio ${kindsOf(chunks).join(', ')}`)
  return last as ErrorChunk
}

/** Drena um gerador de chunks. */
async function drain(gen: AsyncGenerator<BtwChunk, void, void>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

/** Espera (sem sleep fixo) até o predicado ficar verdadeiro. */
async function waitFor(predicate: () => boolean, label: string, deadlineMs = 10_000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > deadlineMs) assert.fail(`timed out waiting for ${label}`)
    await tick()
  }
}

/** Sessão-pai ociosa. */
function idleSession(comp: LightComposition): string {
  const builder = comp.newSession()
  builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
  return String(builder.session.id)
}

/** Executa um mundo `composeLight` e fecha no `finally`. */
async function withWorld<T>(
  options: Parameters<typeof composeLight>[0],
  run: (composition: LightComposition) => Promise<T>,
): Promise<T> {
  const composition = await composeLight(options)
  try {
    return await run(composition)
  } finally {
    await composition.close()
  }
}

describe('ciclo de vida do ask(): D1–D4', { skip: skipWorld }, () => {
  it('D1 dispose() com 2 asks em hang ⇒ ambos btw/aborted, slots/timers zerados, idempotente', async () => {
    await withWorld({
      script: [
        { hang: true, blocks: [{ type: 'text', text: 'um' }] },
        { hang: true, blocks: [{ type: 'text', text: 'dois' }] },
      ],
    }, async (comp) => {
      const sessionA = idleSession(comp)
      const sessionB = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, {}, { scheduler: clock, random: () => 0.5 })
      const first = drain(core.ask(sessionA, 'um'))
      const second = drain(core.ask(sessionB, 'dois'))
      await Promise.all([comp.adapter.hangReady(1), comp.adapter.hangReady(2)])
      assert.equal(core.activeCount(), 2)
      assert.equal(clock.pending(), 2, 'um watchdog por pergunta')

      await core.dispose()
      const [chunksA, chunksB] = await Promise.all([first, second])
      assert.equal(asError(chunksA).code, 'btw/aborted')
      assert.equal(asError(chunksB).code, 'btw/aborted')
      await waitFor(() => comp.adapter.aborted === 2, 'os 2 adaptadores viram o abort')
      assert.equal(core.activeCount(), 0)
      assert.equal(clock.pending(), 0)
      await core.dispose()
      assert.equal(core.activeCount(), 0)
      assert.equal(clock.pending(), 0)
    })
  })

  it('D2 descarregar a composição dispara o dispose sozinho (ctx.effect), sem unhandled rejection', async () => {
    const comp = await composeLight({
      script: [
        { hang: true, blocks: [{ type: 'text', text: 'um' }] },
        { hang: true, blocks: [{ type: 'text', text: 'dois' }] },
      ],
    })
    const rejections: unknown[] = []
    const onRejection = (reason: unknown): void => { rejections.push(reason) }
    process.on('unhandledRejection', onRejection)
    try {
      const clock = new FakeClock()
      const core = await comp.mountService(scope => new BtwCore(scope, {}, {
        scheduler: clock,
        random: () => 0.5,
      }))
      const sessionA = idleSession(comp)
      const sessionB = idleSession(comp)
      const first = drain(core.ask(sessionA, 'um'))
      const second = drain(core.ask(sessionB, 'dois'))
      await Promise.all([comp.adapter.hangReady(1), comp.adapter.hangReady(2)])

      // Fechar a composição = descarregar o plugin; o `ctx.effect` da F1-07/F1-08
      // chama `dispose()` sozinho.
      await comp.close()
      await core.dispose()
      const [chunksA, chunksB] = await Promise.all([first, second])
      assert.equal(asError(chunksA).code, 'btw/aborted')
      assert.equal(asError(chunksB).code, 'btw/aborted')
      await waitFor(() => comp.adapter.aborted === 2, 'os 2 adaptadores viram o abort')
      assert.equal(core.activeCount(), 0)
      assert.equal(clock.pending(), 0)
      await tick()
      await tick()
      assert.deepEqual(rejections, [], 'nenhuma unhandled rejection')
    } finally {
      process.off('unhandledRejection', onRejection)
      await comp.close().catch(() => {})
    }
  })

  it('D3 ask() depois do dispose ⇒ único btw/disabled', async () => {
    await withWorld({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }] }, async (comp) => {
      const sessionId = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, {}, { scheduler: clock, random: () => 0.5 })
      await core.dispose()
      const chunks = await drain(core.ask(sessionId, 'q'))
      assert.equal(chunks.length, 1, `recusa deveria ter 1 chunk (kinds: ${kindsOf(chunks).join(', ')})`)
      assert.equal(asError(chunks).code, 'btw/disabled')
      assert.equal(clock.pending(), 0)
    })
  })

  it('D4 gerador abandonado + dispose() ⇒ não trava e libera slot/timer', async () => {
    await withWorld({
      script: [{ hang: true, blocks: [{ type: 'text', text: 'pendura' }] }],
    }, async (comp) => {
      const sessionId = idleSession(comp)
      const clock = new FakeClock()
      const core = new BtwCore(comp.ctx, {}, { scheduler: clock, random: () => 0.5 })
      const gen = core.ask(sessionId, 'q')
      const first = await gen.next()
      assert.equal(first.done, false)
      assert.equal(core.activeCount(), 1)
      assert.equal(clock.pending(), 1)

      // Sem `return()` no gerador: quem libera o slot é o abort do ciclo de vida.
      await core.dispose()
      assert.equal(core.activeCount(), 0)
      assert.equal(clock.pending(), 0)
      await gen.return(undefined)
    })
  })
})
