/**
 * F3-04 — T4 `promote-header-parity` (RC-12): o filho fork herda o MESMO
 * prefixo de cabeçalho do pai (system/tools) depois do 1.º pedido — o antigo
 * aviso do #10753 vira teste. No log do filho, depois da semente:
 * 1.º `request/header` com `reason: 'resume'`; nenhum `request/header` com
 * `reason: 'change'`; nenhum `developer/message` de `tool-registry` com
 * `tool-addition`/`tool-removal` (é o que apareceria se as ferramentas do
 * filho diferissem das do pai).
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

describe('promote-header-parity: RC-12 — mesmo header do pai', { skip }, () => {
  it('o cabeçalho do filho é igual ao do pai após o 1.º pedido (sem change nem tool-registry)', async () => {
    const composition = await createPromoteComposition({
      script: [text('parent reply'), text('side answer'), text('child done')],
      repeatLast: true,
      tools: [{
        name: 'lookup',
        description: 'Look up one value by key.',
        parameters: { key: { type: 'string', description: 'The key to look up.' } },
        async execute(args) {
          return [{ type: 'text', text: `value(${String(args['key'])})` }]
        },
      }],
    })
    try {
      const parent = await composition.createParent('parity-parent')
      await composition.send(parent, 'primeira pergunta')
      const exchange = await composition.ask(String(parent.id), 'veja o estado')
      const receipt = await composition.promote(String(parent.id), exchange.id)
      await composition.waitForSubagentEnd(receipt.childId)
      const childSession = composition.sessionOf(receipt.childId)
      assert.notEqual(childSession, undefined)
      if (childSession === undefined) return

      // Paridade campo a campo (config + adapterDefaults + tools na ordem).
      const sessionModule = composition.dsh.session as unknown as {
        headerEquals(a: unknown, b: unknown): boolean
        canonicalHeader(header: unknown): unknown
      }
      const parentHeader = parent.session.requestHeader()
      const childHeader = (childSession as { requestHeader(): unknown }).requestHeader()
      assert.notEqual(parentHeader, undefined, 'o pai já fez um pedido')
      assert.notEqual(childHeader, undefined, 'o filho já fez o 1.º pedido')
      const equal = sessionModule.headerEquals(parentHeader, childHeader)
      if (!equal) {
        // Falha EXPLICATIVA: cole os dois cabeçalhos e não relaxe a asserção.
        assert.fail(
          `headerEquals(pai, filho) falso — ACHADO do RC-12.\n`
          + `pai:   ${JSON.stringify(sessionModule.canonicalHeader(parentHeader))}\n`
          + `filho: ${JSON.stringify(sessionModule.canonicalHeader(childHeader))}`,
        )
      }
      assert.equal(equal, true)

      // Eventos do filho DEPOIS da semente.
      const inherited = (childSession as { readonly inheritedEventCount?: unknown }).inheritedEventCount
      const seedLength = typeof inherited === 'number' ? inherited : 0
      const childOwn = composition.eventsOf(childSession).slice(seedLength)
      const headers = childOwn.filter(event => event.type === 'request/header')
      assert.equal(headers.length > 0, true, 'o filho precisa registrar request/header')
      assert.equal(dataOf(headers[0])['reason'], 'resume', 'a 1.ª requisição de um fork semeado é resume')
      const changed = headers.filter(event => dataOf(event)['reason'] === 'change')
      assert.equal(changed.length, 0, `nenhum request/header 'change': ${JSON.stringify(changed.map(dataOf))}`)
      const toolRegistry = childOwn.filter(event => {
        if (event.type !== 'developer/message') return false
        const message = dataOf(event)['message'] as {
          readonly source?: { readonly kind?: unknown },
          readonly content?: readonly { readonly type?: unknown }[],
        } | undefined
        if (message?.source?.kind !== 'tool-registry') return false
        return (message.content ?? []).some(block => block.type === 'tool-addition' || block.type === 'tool-removal')
      })
      assert.equal(toolRegistry.length, 0, 'o filho não pode ver diferença de ferramentas em relação ao pai')
    } finally {
      await composition.close()
    }
  })
})
