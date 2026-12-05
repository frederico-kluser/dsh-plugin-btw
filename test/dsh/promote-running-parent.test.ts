/**
 * F3-04 — T4 `promote-running-parent` (caso d, D-06 do titular): promover com o
 * pai `running` é PERMITIDO.
 * - a semente do fork vai até o último `turn/end` e **não** inclui o turno em
 *   curso;
 * - o prompt leva `<main-turn-snapshot>` com o nome da ferramenta pendente;
 * - o pai termina o turno normalmente (R1);
 * - pai SEM turno concluído ⇒ o filho nasce **sem** semente (`isSeeded:false`).
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createPromoteComposition, promoteSkip, type PromoteSessionEvent, type PromoteToolSpec } from './promote-compose.ts'
import type { ScriptedTurn } from '../helpers/scripted-adapter.ts'

const skip = promoteSkip()

/** Turno de texto simples. */
function text(value: string): ScriptedTurn {
  return { blocks: [{ type: 'text', text: value }] }
}

/** Turno com UMA chamada de ferramenta. */
function toolCall(id: string, name: string, args: Record<string, unknown>): ScriptedTurn {
  return { blocks: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }] }
}

/** `data` de um evento (narrowing estrutural). */
function dataOf(event: PromoteSessionEvent | undefined): Record<string, unknown> {
  const data = event?.data
  return (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
}

/** Texto concatenado de TODOS os blocos `text` de um `user/message` (data = a mensagem). */
function userMessageText(event: PromoteSessionEvent): string {
  const content = dataOf(event)['content'] as readonly unknown[] | undefined
  return (content ?? [])
    .map(block => (typeof block === 'object' && block !== null ? (block as { readonly type?: unknown, readonly text?: unknown }) : {}))
    .filter(block => block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string)
    .join('\n')
}

/** Ferramenta LENTA: o `execute` só resolve quando o teste liberar. */
interface SlowTool {
  readonly spec: PromoteToolSpec
  readonly started: Promise<void>
  release(): void
}

/** Cria a ferramenta que mantém o pai no meio do turno (1 tool-call pendente). */
function slowTool(): SlowTool {
  let startedResolve: () => void = () => {}
  let releaseResolve: () => void = () => {}
  const started = new Promise<void>((resolve) => { startedResolve = resolve })
  const gate = new Promise<void>((resolve) => { releaseResolve = resolve })
  return {
    spec: {
      name: 'slow',
      description: 'A slow lookup that keeps the turn open.',
      parameters: {},
      async execute() {
        startedResolve()
        await gate
        return [{ type: 'text', text: 'slow ok' }]
      },
    },
    started,
    release(): void { releaseResolve() },
  }
}

describe('promote-running-parent: D-06 — pai running vira snapshot textual', { skip }, () => {
  it('semente sem o turno em curso, prompt com <main-turn-snapshot> e o pai conclui', async () => {
    const slow = slowTool()
    const composition = await createPromoteComposition({
      script: [
        text('parent first reply'),
        toolCall('call-slow', 'slow', {}),
        text('side answer'),
        text('child done'),
        text('parent finished reply'),
      ],
      tools: [slow.spec],
      // `caller`: o teste mede o turno do PAI (sem o despertar da conclusão).
      config: { promotion: { delivery: 'caller' } },
    })
    try {
      const parent = await composition.createParent('running-parent')
      await composition.send(parent, 'primeira pergunta')
      // Instante do "promote": o pai tem exatamente 1 turno concluído.
      const completedPrefix = composition.eventsOf(parent.session)
      assert.equal(String(completedPrefix.at(-1)?.type), 'turn/end')

      const sending = composition.send(parent, 'use a ferramenta lenta')
      await slow.started
      assert.equal(parent.status, 'running', 'o pai está no meio de um turno')
      const exchange = await composition.ask(String(parent.id), 'o que está acontecendo?')
      const receipt = await composition.promote(String(parent.id), exchange.id)
      // Espera a 1.ª requisição do filho (a semente já foi capturada).
      await composition.waitForSessionEvent(
        (sessionId, event) => sessionId === receipt.childId && event.type === 'request/header',
        60_000,
      )
      slow.release()
      await sending
      await composition.waitForSubagentEnd(receipt.childId)

      const childSession = composition.sessionOf(receipt.childId)
      assert.notEqual(childSession, undefined)
      if (childSession === undefined) return
      const childHeader = (childSession as { readonly header: { readonly isSeeded?: boolean } }).header
      assert.equal(childHeader.isSeeded, true)
      const inherited = (childSession as { readonly inheritedEventCount?: unknown }).inheritedEventCount
      assert.equal(inherited, completedPrefix.length, 'a semente vai só até o último turn/end')
      const childEvents = composition.eventsOf(childSession)
      const seed = childEvents.slice(0, completedPrefix.length)
      assert.equal(String(seed.at(-1)?.type), 'turn/end', 'a semente termina num turno concluído')
      const inProgressStart = composition.eventsOf(parent.session)
        .slice(completedPrefix.length)
        .find(event => event.type === 'turn/start')
      assert.notEqual(inProgressStart, undefined, 'o turno em curso tem de estar no log do pai')
      assert.equal(
        seed.some(event => event.seq === inProgressStart?.seq),
        false,
        'o turno em curso NÃO pode entrar na semente',
      )

      // O prompt (mensagem-tarefa do filho, depois da semente) tem o snapshot.
      const ownUserMessages = childEvents.slice(completedPrefix.length).filter(event => event.type === 'user/message')
      const promptText = ownUserMessages.map(userMessageText).join('\n')
      assert.equal(promptText.includes('<side-exchange>'), true, promptText)
      assert.equal(promptText.includes('<main-turn-snapshot>'), true, promptText)
      assert.equal(promptText.includes('tool call in progress: slow'), true, promptText)
      assert.equal(promptText.includes('o que está acontecendo?'), true, promptText)

      // R1: o pai termina o turno normalmente.
      assert.equal(parent.status, 'idle')
      const parentEvents = composition.eventsOf(parent.session)
      const last = parentEvents.at(-1)
      assert.equal(String(last?.type), 'turn/end')
      const reason = dataOf(last)['reason'] as { readonly kind?: unknown } | undefined
      assert.equal(reason?.kind, 'completed', JSON.stringify(reason))
    } finally {
      await composition.close()
    }
  })

  it('pai sem turno concluído ⇒ filho SEM semente (isSeeded false)', async () => {
    const slow = slowTool()
    const composition = await createPromoteComposition({
      script: [
        toolCall('call-slow-first', 'slow', {}),
        text('side answer'),
        text('child done'),
        text('parent finished first turn'),
      ],
      tools: [slow.spec],
      config: { promotion: { delivery: 'caller' } },
    })
    try {
      const parent = await composition.createParent('no-completed-turn')
      const sending = composition.send(parent, 'primeiro pedido')
      await slow.started
      assert.equal(parent.status, 'running')
      assert.equal(
        composition.eventsOf(parent.session).some(event => event.type === 'turn/end'),
        false,
        'nenhum turno concluído ainda',
      )
      const exchange = await composition.ask(String(parent.id), 'o que está acontecendo?')
      const receipt = await composition.promote(String(parent.id), exchange.id)
      await composition.waitForSessionEvent(
        (sessionId, event) => sessionId === receipt.childId && event.type === 'request/header',
        60_000,
      )
      slow.release()
      await sending
      await composition.waitForSubagentEnd(receipt.childId)

      const childSession = composition.sessionOf(receipt.childId)
      assert.notEqual(childSession, undefined)
      if (childSession === undefined) return
      const childHeader = (childSession as { readonly header: { readonly isSeeded?: boolean } }).header
      assert.equal(childHeader.isSeeded, false, 'sem turno concluído não há semente')
      const inherited = (childSession as { readonly inheritedEventCount?: unknown }).inheritedEventCount
      assert.equal(inherited, 0)
      const promptText = composition.eventsOf(childSession)
        .filter(event => event.type === 'user/message')
        .map(userMessageText)
        .join('\n')
      assert.equal(promptText.includes('<main-turn-snapshot>'), true, promptText)
      assert.equal(promptText.includes('tool call in progress: slow'), true, promptText)
      assert.equal(parent.status, 'idle', 'o pai conclui o turno normalmente')
    } finally {
      await composition.close()
    }
  })
})
