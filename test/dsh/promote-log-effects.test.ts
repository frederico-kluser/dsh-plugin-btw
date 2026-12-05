/**
 * F3-04 — T4 `promote-log-effects` (caso g + i): efeitos EXATOS da promoção no
 * log do pai (ADR-10/R2/R8):
 * - o `/btw` (`ask`) não escreve NADA (`session.seq` do pai inalterado);
 * - com `delivery: 'caller'`, depois do `promote` os ÚNICOS eventos novos no
 *   pai são `['subagent/catalog']`;
 * - dois `promote` concorrentes da MESMA troca criam UM filho
 *   (`ctx.subagents.capacityOf(parent).running === 1`).
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createPromoteComposition, promoteSkip } from './promote-compose.ts'
import type { ScriptedTurn } from '../helpers/scripted-adapter.ts'

const skip = promoteSkip()

/** Turno de texto simples. */
function text(value: string): ScriptedTurn {
  return { blocks: [{ type: 'text', text: value }] }
}

describe('promote-log-effects: R2/R8 — o que a promoção escreve no pai', { skip }, () => {
  it('ask não escreve; promote (caller) só acrescenta subagent/catalog', async () => {
    const composition = await createPromoteComposition({
      script: [text('parent reply'), text('side answer'), text('child done')],
      repeatLast: true,
      config: { promotion: { delivery: 'caller' } },
    })
    try {
      const parent = await composition.createParent('log-effects-parent')
      await composition.send(parent, 'primeira pergunta')
      const seqBeforeAsk = Number(parent.session.seq)
      const exchange = await composition.ask(String(parent.id), 'só uma pergunta lateral')
      assert.equal(Number(parent.session.seq), seqBeforeAsk, '/btw não pode escrever na sessão-pai (R2)')
      assert.deepEqual(composition.eventsOf(parent.session).slice(seqBeforeAsk), [])

      const receipt = await composition.promote(String(parent.id), exchange.id)
      assert.notEqual(receipt.childId, undefined)
      await composition.waitForSubagentEnd(receipt.childId)
      const parentEvents = composition.eventsOf(parent.session)
      const newEvents = parentEvents.slice(seqBeforeAsk)
      assert.deepEqual(newEvents.map(event => String(event.type)), ['subagent/catalog'])
      assert.equal(Number(parent.session.seq), seqBeforeAsk + 1)
    } finally {
      await composition.close()
    }
  })

  it('dois promotes concorrentes da mesma troca ⇒ 1 filho (running === 1)', async () => {
    const composition = await createPromoteComposition({
      script: [
        text('parent reply'),
        text('side answer'),
        { blocks: [{ type: 'text', text: 'child working' }], hang: true },
      ],
      config: { promotion: { delivery: 'caller' } },
    })
    try {
      const parent = await composition.createParent('concurrent-parent')
      await composition.send(parent, 'primeira pergunta')
      const exchange = await composition.ask(String(parent.id), 'promova uma vez só')
      const first = composition.promote(String(parent.id), exchange.id)
      const second = composition.promote(String(parent.id), exchange.id)
      const [a, b] = await Promise.all([first, second])
      assert.deepEqual(a, b, 'as duas chamadas devolvem o MESMO recibo')
      assert.equal(composition.capacityOf(parent).running, 1, 'um único filho ocupa capacidade')
      const catalog = composition.eventsOf(parent.session).filter(event => event.type === 'subagent/catalog')
      assert.equal(catalog.length, 1, 'um único subagent/catalog no log do pai')
      assert.notEqual(composition.agentOf(a.childId), undefined)
    } finally {
      await composition.close()
    }
  })
})
