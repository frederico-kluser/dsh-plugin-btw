/**
 * F3-01 — follow-up SÓ no sufixo (R7/G6): pai ocioso com 1 turno e 1 ferramenta
 * real (AgentLoop + adaptador DeepSeek + `llm-mock-server`), 2 `ask()` seguidos.
 *
 * Oráculo BYTE-LEVEL:
 * - `tools`/`system` do corpo de fio idênticos nas duas chamadas e ao último
 *   pedido do pai;
 * - o **primeiro byte divergente** entre os corpos 1 e 2 fica DEPOIS de
 *   `indexOf('<side-question-context>')` (o prefixo do pai é o mesmo);
 * - o corpo 2 contém `<previous-side-exchanges>` com `<exchange n="1">` e o
 *   corpo 1 não contém o bloco.
 *
 * G7 é provado no fim: `session.seq`/hash dos eventos do pai idênticos, 0
 * eventos `command/*` e 0 sessões novas (`snapshotWorld`/`assertWorldUnchanged`).
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Session } from '@deepseek-ai/dsh-session'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { BtwCore } from '../../src/host/service.ts'
import { createThreadStore } from '../../src/host/store.ts'
import type { BtwThreadStore } from '../../src/host/store.ts'
import { resolveConfig } from '../../src/shared/config.ts'
import { composeReal } from '../helpers/composition.ts'
import type { CompositionAgent, RealComposition, ToolFixtureOptions } from '../helpers/composition.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { assertPrefixParity, wireBody } from '../helpers/wire-diff.ts'
import type { WireBody } from '../helpers/wire-diff.ts'
import { assertWorldUnchanged, eventsOf, snapshotWorld } from '../helpers/diff-session.ts'

/** Motivo de skip sem checkout buildado do DSH. */
const skip = dshSkip()

/** Partial de config aceito por `resolveConfig`. */
type ConfigPartial = Parameters<typeof resolveConfig>[0]

/** Ferramenta determinística do pai (uma execução real no turno). */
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

/** Mundo do teste: composição real, pai com 1 turno/1 ferramenta e o fio. */
interface World {
  readonly composition: RealComposition
  readonly parent: CompositionAgent
  readonly core: BtwCore
  readonly store: BtwThreadStore
  readonly sessionId: string
}

/**
 * Monta o mundo REAL e roda o caso, fechando a composição no `finally`.
 * @param partial - config do `/btw` (default: `DEFAULT_BTW_CONFIG`).
 * @param run - corpo do caso.
 */
async function withWorld<T>(partial: ConfigPartial, run: (world: World) => Promise<T>): Promise<T> {
  const composition = await composeReal({
    mock: {
      sequence: ['tool_call_success', 'success'],
      repeatLast: true,
      toolName: 'lookup',
      toolArguments: '{"key":"deploy"}',
      chunkDelayMs: 0,
      chunkSize: 512,
    },
    model: 'deepseek-flash',
    tools: [lookupTool()],
  })
  try {
    const parent = await composition.createParent('parent-followup-suffix')
    await composition.send(parent, 'use a ferramenta lookup para a chave deploy')
    const resolved = resolveConfig(partial)
    const store = createThreadStore({ getConfig: () => resolved })
    const core = new BtwCore(composition.ctx, partial, {
      thread: store,
      onExchangeDone: (sessionId, exchange) => { store.commit(sessionId, exchange) },
    })
    const sessionId = String(parent.session.id)
    return await run({ composition, parent, core, store, sessionId })
  } finally {
    await composition.close()
  }
}

/** Drena um gerador de chunks. */
async function drain(iterable: AsyncIterable<BtwChunk>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

/** Índice do primeiro byte divergente entre duas strings (-1 = iguais). */
function firstDivergence(a: string, b: string): number {
  const limit = Math.min(a.length, b.length)
  for (let index = 0; index < limit; index += 1) {
    if (a[index] !== b[index]) return index
  }
  return a.length === b.length ? -1 : limit
}

/** `true` quando o corpo de fio é de uma pergunta lateral (sufixo presente). */
function isSideBody(body: WireBody): boolean {
  return JSON.stringify(body).includes('<side-question-context>')
}

/** Texto da ÚLTIMA mensagem do corpo (o sufixo lateral). */
function lastMessageText(body: WireBody): string {
  const last = (body.messages ?? []).at(-1) as { content?: readonly { type?: string; text?: string }[] } | undefined
  return (last?.content ?? [])
    .filter(block => block.type === 'text')
    .map(block => block.text ?? '')
    .join('')
}

/** Sessão do pai (tipada) a partir do agente da composição. */
function parentSession(parent: CompositionAgent): Session {
  return parent.session as Session
}

describe('followup-suffix (F3-01/R7/G6)', { skip }, () => {
  it('2ª pergunta reenvia a troca 1 SÓ no sufixo e mantém tools/system/prefixo', async () => {
    await withWorld({}, async ({ composition, parent, core, store, sessionId }) => {
      const session = parentSession(parent)
      const before = await snapshotWorld(composition, session)

      const first = await drain(core.ask(sessionId, 'primeira pergunta lateral'))
      const second = await drain(core.ask(sessionId, 'segunda pergunta lateral'))
      assert.equal(first.at(-1)?.kind, 'done')
      assert.equal(second.at(-1)?.kind, 'done')
      const firstDone = first.at(-1) as Extract<BtwChunk, { kind: 'done' }>
      const secondDone = second.at(-1) as Extract<BtwChunk, { kind: 'done' }>
      assert.notEqual(secondDone.exchange.id, firstDone.exchange.id)
      assert.deepEqual(
        store.list(sessionId).map(entry => entry.id),
        [firstDone.exchange.id, secondDone.exchange.id],
        'a troca 1 precisa estar no anel quando a 2 é enviada',
      )

      const bodies = composition.server.requests.map((_, index) => wireBody(composition.server, index))
      const sideBodies = bodies.filter(isSideBody)
      const parentBodies = bodies.filter(body => !isSideBody(body))
      assert.equal(sideBodies.length, 2, `corpos laterais: ${sideBodies.length}`)
      assert.ok(parentBodies.length >= 2, 'o turno do pai com ferramenta faz 2 pedidos')
      const parentBody = parentBodies.at(-1) as WireBody
      const [side1, side2] = sideBodies as [WireBody, WireBody]

      // tools/system idênticos às duas chamadas E ao último pedido do pai.
      assert.deepEqual(side1.tools, side2.tools)
      assert.deepEqual(side1.system, side2.system)
      assert.deepEqual(side1.tools, parentBody.tools, 'tools do lateral != último pedido do pai')
      assert.deepEqual(side1.system, parentBody.system, 'system do lateral != último pedido do pai')
      // Prefixo cache-safe do pai × lateral (R3) — D0 (append) aceita a fusão.
      const parity = assertPrefixParity(parentBody, side1)
      assert.equal(parity.systemEqual, true)
      assert.equal(parity.toolsEqual, true)
      assert.equal(parity.modelFieldsEqual, true)
      assert.deepEqual(parity.extraKeysInLateral, [], 'lateral não pode ter dsh_session_log')

      // Oráculo byte-level: divergência DEPOIS do marcador do sufixo.
      const text1 = JSON.stringify(side1)
      const text2 = JSON.stringify(side2)
      const markerOffset = text1.indexOf('<side-question-context>')
      assert.ok(markerOffset >= 0, 'sufixo sem <side-question-context>')
      const divergence = firstDivergence(text1, text2)
      console.log(
        `followup-suffix: firstDivergence=${divergence} markerOffset=${markerOffset} `
        + `(firstDivergence > markerOffset: ${divergence > markerOffset})`,
      )
      assert.ok(
        divergence > markerOffset,
        `primeiro byte divergente (${divergence}) deveria ficar depois do marcador (${markerOffset})`,
      )

      // Corpo 1: sem bloco de histórico. Corpo 2: histórico com a troca 1.
      const suffix1 = lastMessageText(side1)
      const suffix2 = lastMessageText(side2)
      console.log('DEBUG suffix1 idx=', suffix1.indexOf('<previous-side-exchanges>'))
      console.log('DEBUG suffix1 head=', JSON.stringify(suffix1.slice(0, 160)))
      console.log('DEBUG msgcounts=', side1.messages?.length, side2.messages?.length)
      console.log('DEBUG lastmsg1 roles=', JSON.stringify((side1.messages ?? []).map(m => m.role)))
      console.log('DEBUG store=', JSON.stringify(store.list(sessionId).map(e => ({ id: e.id, q: e.question }))))
      console.log('DEBUG totalRequests=', composition.server.requests.length)
      bodies.forEach((body, index) => {
        const text = JSON.stringify(body)
        console.log(
          `DEBUG body#${index} side=${isSideBody(body)} marker=${text.includes('<side-question-context>')}`
          + ` hist=${text.includes('<previous-side-exchanges>')} last=${(lastMessageText(body).slice(-90)).replaceAll('\n', '|')}`,
        )
      })
      const last2 = lastMessageText(side1)
      const at = last2.indexOf('<previous-side-exchanges>')
      console.log('DEBUG last2 around=', JSON.stringify(last2.slice(Math.max(0, at - 120), at + 160)))
      console.log('DEBUG all msgs2=', JSON.stringify(side1.messages).slice(0, 1200))
      console.log('DEBUG store-before-asks? length=', store.list(sessionId).length)
      assert.equal(suffix1.includes('<previous-side-exchanges>'), false)
      assert.match(suffix2, /<previous-side-exchanges>/)
      assert.match(suffix2, /<exchange n="1">/)
      assert.match(suffix2, /primeira pergunta lateral/)
      assert.match(suffix2, /segunda pergunta lateral/)
      assert.doesNotMatch(suffix2, /<exchange n="2">/, 'a troca em curso não entra no histórico')

      // R7: a resposta da troca 1 também viaja no sufixo 2.
      assert.ok(firstDone.exchange.answer.length > 0)
      assert.ok(suffix2.includes(firstDone.exchange.answer), 'resposta da troca 1 ausente do sufixo 2')

      // G7: zero escrita na sessão-pai, 0 `command/*` e 0 sessões novas.
      const after = await snapshotWorld(composition, session)
      assertWorldUnchanged(before, after)
      assert.deepEqual(
        eventsOf(session).filter(event => String(event.type).startsWith('command/')),
        [],
        'o caminho do /btw não pode gravar command/*',
      )
      assert.deepEqual(after.sessionIds, before.sessionIds, 'nenhuma sessão nova')
    })
  })
})
