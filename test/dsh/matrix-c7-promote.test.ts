/**
 * C7 — matriz determinística (ROADMAP F5-01, PASSO 3): **promoção `f`** (R8,
 * ADR-0010) com a composição de delegação da F3-04 (subagentes reais, provider
 * `fork`, aprovação composta) sob o `World` (replay do fio principal + listener
 * `childResponder` para o filho, interceptado ANTES do replay).
 *
 * - happy path (delivery `parent`): pai ocioso, `ask` deixa o pai idêntico
 *   (reexecução do oráculo do C1), `promote(exchangeId)` devolve
 *   `{childId,name}`; o filho tem `header.origin==='subagent'`,
 *   `delegationDepth===1`, `cwd` do pai e o evento
 *   `approval/policy {policy:'never',source:'delegation'}`; o delta do log do pai
 *   é EXATAMENTE `subagent/catalog` + o aviso de conclusão (ADR-0010), com 0
 *   `command/*` e 0 `tool/call`.
 * - `delivery:'caller'`: o pai recebe SÓ `subagent/catalog` (nenhum aviso).
 * - id inexistente/de outra sessão ⇒ `btw/invalid-request` e NENHUM filho.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { asDone, assertGrammar } from './support/grammar.ts'
import { subagentsSkip } from './_support/compose-subagents.ts'
import { childText, createWorld, textChunks, textSide, worldSkip } from './_support/replay-world.ts'
import type { ReplayEntry, World } from './_support/replay-world.ts'
import { waitFor } from './_support/waits.ts'

const skip = (() => {
  const base = worldSkip()
  return base === false ? subagentsSkip() : base
})()

/** Código de erro de um `BtwError`/`RemoteError` (por `unknown`). */
function errorCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { readonly code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/** Tipo de um evento de sessão. */
function typesOf(events: readonly { readonly type: string }[]): string[] {
  return events.map(event => event.type)
}

/** Evento `user/message` com `source.kind === 'subagent-settled'`. */
function settledNoticeIndex(events: readonly { readonly type: string; readonly data: Record<string, unknown> }[]): number {
  return events.findIndex(event => {
    if (event.type !== 'user/message') return false
    const source = event.data['source']
    if (typeof source !== 'object' || source === null) return false
    return (source as { readonly kind?: unknown }).kind === 'subagent-settled'
  })
}

/** Fixture inline do pai com 2 turnos (o 2.º é a retomada após o filho assentar). */
function twoTurnParent(): ReplayEntry[] {
  return [
    { kind: 'chunks', chunks: textChunks('PARENT_1') },
    { kind: 'chunks', chunks: textChunks('PARENT_AFTER_CHILD') },
  ]
}

/** Cria o mundo com a pilha de delegação e o pai ocioso. */
async function createPromoteWorld(options: {
  readonly delivery?: 'parent' | 'caller'
  readonly parent?: string | ReplayEntry[]
} = {}): Promise<{ readonly world: World; readonly childCalls: GenerateOptions[] }> {
  const child = childText('CHILD_DONE')
  const world = await createWorld({
    parent: options.parent ?? twoTurnParent(),
    subagents: true,
    side: [textSide('SIDE_FOR_PROMOTION')],
    childResponder: child.respond,
    ...options.delivery === undefined ? {} : { btw: { promotion: { delivery: options.delivery } } },
  })
  return { world, childCalls: child.calls }
}

/** Espera o filho assentar e o pai voltar a idle. */
async function settleChild(world: World, childId: string): Promise<void> {
  await world.waitForChildSettled(childId)
  await waitFor(() => world.agent.status === 'idle', 'o pai voltar a idle depois do filho', { deadlineMs: 20_000 })
}

describe('C7 — promoção f com a composição de delegação da F3-04', { skip }, () => {
  it('C7(1) promote parent: filho subagent/cwd/approval e delta do pai da ADR-0010', { skip }, async (t) => {
    const { world, childCalls } = await createPromoteWorld({ parent: twoTurnParent() })
    try {
      await world.runParent('primeira pergunta do pai')
      // Reexecução do oráculo do C1: a lateral deixou o pai idêntico.
      const beforeAsk = await world.fingerprint()
      const result = await world.ask('pergunta a ser promovida')
      const afterAsk = await world.fingerprint()
      assertGrammar(result.chunks)
      const done = asDone(result.chunks)
      assert.equal(done.exchange.question, 'pergunta a ser promovida')
      assert.deepEqual(afterAsk, beforeAsk, 'C1: a lateral não altera o pai antes da promoção')

      const baseline = world.events.length
      const sessionsBefore = (world.ctx as unknown as { sessions: { list(): readonly unknown[] } }).sessions.list().length
      const receipt = await world.promote(world.parentId, done.exchange.id)
      assert.equal(typeof receipt.childId, 'string')
      assert.equal(typeof receipt.name, 'string', 'recibo devolve {childId, name}')
      await settleChild(world, receipt.childId)

      // Filho: header e cwd herdado.
      const child = world.sessionOf(receipt.childId)
      assert.ok(child !== undefined, 'sessão do filho capturada no session/event')
      assert.equal(child.header.origin, 'subagent')
      assert.equal(child.header.delegationDepth, 1)
      assert.equal(child.header.cwd, world.agent.session.header.cwd, 'cwd do filho = cwd do pai')
      assert.equal(world.agent.session.header.cwd, world.workspace)

      // approval composto: o filho recebe o pino 'never' da delegação.
      const childEvents = world.eventsOf(receipt.childId)
      const approval = childEvents.find(event => event.type === 'approval/policy')
      assert.ok(approval !== undefined, 'evento approval/policy no log do filho')
      assert.equal(approval.data['policy'], 'never')
      assert.equal(approval.data['source'], 'delegation')
      assert.ok(childCalls.length >= 1, 'o filho chamou o modelo (childResponder)')

      // Delta do log do pai: catalog + aviso de conclusão (ADR-0010).
      const delta = world.events.slice(baseline)
      const deltaTypes = typesOf(delta)
      assert.equal(deltaTypes.filter(type => type === 'subagent/catalog').length, 1, '1 subagent/catalog')
      const settledAt = settledNoticeIndex(delta)
      assert.ok(settledAt >= 0, 'aviso user/message{subagent-settled} (delivery parent)')
      assert.equal(delta[0]?.type, 'subagent/catalog', 'o 1.º evento do delta é o catalog')
      assert.equal(
        delta.filter(event => event.type === 'user/message' && settledNoticeIndex([event]) >= 0).length,
        1,
        'exatamente UM aviso de conclusão',
      )
      assert.equal(delta.some(event => event.type === 'tool/call'), false, '0 tool/call')
      assert.equal(delta.some(event => event.type.startsWith('command/')), false, '0 command/*')
      // Fora os escritos do PLUGIN (catalog) e o aviso de conclusão, o resto do
      // delta é o TURNO do pai acordado pelo aviso (vocabulário normal do loop).
      const wakeTurnVocabulary = new Set([
        'agent/inbox/spliced', 'turn/start', 'step/start', 'request/header',
        'assistant/message', 'step/end', 'turn/end',
      ])
      for (const event of delta) {
        if (event.type === 'subagent/catalog' || (event.type === 'user/message' && settledNoticeIndex([event]) >= 0)) continue
        assert.ok(
          wakeTurnVocabulary.has(event.type),
          `evento inesperado no delta do pai: ${event.type}`,
        )
      }
      assert.equal(
        typesOf(world.events.slice(0, baseline)).includes('subagent/catalog'),
        false,
        'a lateral em si não catalogou nada',
      )
      t.diagnostic(
        `C7(1) child=${receipt.childId} delta=${deltaTypes.length}`
        + ` settledAt=${settledAt} childCalls=${childCalls.length}`,
      )
    } finally {
      await world.close()
    }
  })

  it('C7(2) delivery caller: o pai NÃO recebe o aviso de conclusão', { skip }, async (t) => {
    const { world } = await createPromoteWorld({
      delivery: 'caller',
      parent: 'c1-idle',
    })
    try {
      await world.runParent('pergunta do pai')
      const result = await world.ask('promover em silêncio')
      const done = asDone(result.chunks)
      const baseline = world.events.length
      const receipt = await world.promote(world.parentId, done.exchange.id)
      await settleChild(world, receipt.childId)
      // Dá uma volta no event loop para o DSH entregar o `result` do filho.
      await waitFor(() => world.agent.status === 'idle', 'o pai idle no delivery caller', { deadlineMs: 20_000 })
      const delta = world.events.slice(baseline)
      assert.deepEqual(typesOf(delta), ['subagent/catalog'], 'delivery caller: SÓ subagent/catalog no pai')
      assert.equal(settledNoticeIndex(delta), -1, 'nenhum aviso de conclusão no pai (caller)')
      assert.deepEqual(world.sideCalls.length, 1)
      t.diagnostic(`C7(2) delivery=caller delta=${typesOf(delta).join(',')}`)
    } finally {
      await world.close()
    }
  })

  it('C7(3) exchangeId inexistente/de outra sessão ⇒ btw/invalid-request e nenhum filho', { skip }, async (t) => {
    const { world } = await createPromoteWorld({ parent: 'c1-idle' })
    try {
      await world.runParent('pergunta do pai')
      const result = await world.ask('troca que não será promovida')
      asDone(result.chunks)
      const sessionsBefore = (world.ctx as unknown as { sessions: { list(): readonly unknown[] } }).sessions.list().length
      const catalogBefore = world.events.filter(event => event.type === 'subagent/catalog').length
      await assert.rejects(
        () => world.promote(world.parentId, 'bx_de_outra_sessao'),
        (error: unknown) => {
          assert.equal(errorCodeOf(error), 'btw/invalid-request')
          return true
        },
      )
      const sessionsAfter = (world.ctx as unknown as { sessions: { list(): readonly unknown[] } }).sessions.list().length
      assert.equal(sessionsAfter, sessionsBefore, 'nenhum filho criado')
      assert.equal(
        world.events.filter(event => event.type === 'subagent/catalog').length,
        catalogBefore,
        'nenhum subagent/catalog',
      )
      t.diagnostic(`C7(3) code=btw/invalid-request sessions=${sessionsAfter}`)
    } finally {
      await world.close()
    }
  })
})
