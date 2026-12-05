/**
 * F3-04 — T4 `promote-delivery` (caso f, D-06): mede o efeito do `delivery`.
 * - `'parent'` (padrão): ao concluir, o filho devolve o resultado ao fio
 *   principal — o pai OCIOSO acorda (`user/message` com
 *   `source.kind === 'subagent-settled'`) e o adaptador recebe **1** requisição
 *   extra;
 * - `'caller'`: nenhuma requisição extra e nenhum evento de conclusão no pai.
 * Os dois números vão no relatório (insumo da decisão D-06).
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createPromoteComposition, promoteSkip, type PromoteSessionEvent } from './promote-compose.ts'
import type { ScriptedTurn } from '../helpers/scripted-adapter.ts'

const skip = promoteSkip()

/** Turno de texto simples. */
function text(value: string): ScriptedTurn {
  return { blocks: [{ type: 'text', text: value }] }
}

/** `data` de um evento (narrowing estrutural). */
function dataOf(event: PromoteSessionEvent | undefined): Record<string, unknown> {
  const data = event?.data
  return (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
}

/** `source.kind` de um `user/message` do pai (`undefined` fora dele). */
function sourceKind(event: PromoteSessionEvent): unknown {
  const source = dataOf(event)['source']
  return typeof source === 'object' && source !== null ? (source as { readonly kind?: unknown }).kind : undefined
}

/** Nº de `request/header` da sessão — mede as requisições REAIS do pai. */
function headerCount(composition: Awaited<ReturnType<typeof createPromoteComposition>>, session: unknown): number {
  return composition.eventsOf(session).filter(event => event.type === 'request/header').length
}

/** Espera um `user/message` do pai com o `source.kind` pedido (determinístico). */
async function waitForParentSource(
  composition: Awaited<ReturnType<typeof createPromoteComposition>>,
  sessionId: string,
  kind: string,
): Promise<PromoteSessionEvent> {
  const agent = composition.agentOf(sessionId)
  const captured = agent === undefined
    ? undefined
    : composition.eventsOf(agent.session).find(event => event.type === 'user/message' && sourceKind(event) === kind)
  if (captured !== undefined) return captured
  const entry = await composition.waitForSessionEvent(
    (id, event) => id === sessionId && event.type === 'user/message' && sourceKind(event) === kind,
    60_000,
  )
  return entry.event
}

/** Dá uma volta no event loop (barreira para ausência de efeitos). */
function tick(): Promise<void> {
  return new Promise<void>((resolve) => { setImmediate(resolve) })
}

describe('promote-delivery: D-06 (parent × caller)', { skip }, () => {
  it("'parent' acorda o pai ocioso (1 requisição extra + subagent-settled)", async (t) => {
    const composition = await createPromoteComposition({
      script: [text('parent reply'), text('side answer'), text('child done'), text('parent woke reply')],
      repeatLast: true,
      config: { promotion: { delivery: 'parent' } },
    })
    try {
      const parent = await composition.createParent('delivery-parent')
      await composition.send(parent, 'primeira pergunta')
      assert.equal((await composition.status(String(parent.id))).promotionDelivery, 'parent')
      const exchange = await composition.ask(String(parent.id), 'resuma o estado')
      const before = headerCount(composition, parent.session)
      const beforeSeq = Number(parent.session.seq)
      const receipt = await composition.promote(String(parent.id), exchange.id)
      await composition.waitForSubagentEnd(receipt.childId)
      const settled = await waitForParentSource(composition, String(parent.id), 'subagent-settled')
      assert.equal(sourceKind(settled), 'subagent-settled')
      // O turno despertado PRECISA ter enviado o pedido antes da contagem.
      try {
        await composition.waitForSessionEvent(
          (sessionId, event) => sessionId === String(parent.id)
            && event.type === 'request/header' && Number(event.seq) >= beforeSeq,
          10_000,
        )
      } catch (error) {
        t.diagnostic(`DEBUG beforeSeq=${beforeSeq} total=${String(parent.session.seq)}`)
        t.diagnostic(`DEBUG parent events: ${JSON.stringify(composition.eventsOf(parent.session).map(event => ({ type: event.type, seq: event.seq })))}`)
        t.diagnostic(`DEBUG adapter calls: ${composition.adapter.calls.length}`)
        throw error
      }
      await (parent as unknown as { whenIdle(): Promise<void> }).whenIdle()
      await tick()
      const extra = headerCount(composition, parent.session) - before
      t.diagnostic(`delivery=parent requisições extras do pai = ${extra}`)
      assert.equal(extra, 1, `'parent' tem de acordar o pai exatamente 1 vez (extra=${extra})`)
      const parentEvents = composition.eventsOf(parent.session)
      assert.equal(
        parentEvents.some(event => event.type === 'user/message' && sourceKind(event) === 'subagent-settled'),
        true,
      )
    } finally {
      await composition.close()
    }
  })

  it("'caller' não gera requisição extra nem evento de conclusão no pai", async (t) => {
    const composition = await createPromoteComposition({
      script: [text('parent reply'), text('side answer'), text('child done')],
      repeatLast: true,
      config: { promotion: { delivery: 'caller' } },
    })
    try {
      const parent = await composition.createParent('delivery-caller-parent')
      await composition.send(parent, 'primeira pergunta')
      assert.equal((await composition.status(String(parent.id))).promotionDelivery, 'caller')
      const exchange = await composition.ask(String(parent.id), 'resuma o estado')
      const before = headerCount(composition, parent.session)
      const receipt = await composition.promote(String(parent.id), exchange.id)
      await composition.waitForSubagentEnd(receipt.childId)
      await (parent as unknown as { whenIdle(): Promise<void> }).whenIdle()
      await tick()
      const extra = headerCount(composition, parent.session) - before
      t.diagnostic(`delivery=caller requisições extras do pai = ${extra}`)
      assert.equal(extra, 0, `'caller' NÃO pode acordar o pai (extra=${extra})`)
      const parentEvents = composition.eventsOf(parent.session)
      assert.equal(
        parentEvents.some(event => event.type === 'user/message' && sourceKind(event) === 'subagent-settled'),
        false,
        'com caller o aviso de conclusão não entra no fio principal',
      )
      // O filho ainda é catalogado no log do pai (única escrita da promoção).
      const catalog = parentEvents.filter(event => event.type === 'subagent/catalog')
      assert.equal(catalog.length >= 1, true, 'o filho é catalogado no log do pai')
    } finally {
      await composition.close()
    }
  })
})
