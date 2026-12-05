/**
 * F3-04 — T4 `promote-errors` (casos e, h, j + `status().promotion`): erros
 * REAIS do DSH mapeados para `btw/*`, recusas antes do DSH, sessão de
 * subagente, `exchange-not-found`, disponibilidade no `status` e a garantia de
 * que uma falha do filho NÃO vira `unhandledRejection` (1 `warn`).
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

/** Falha de fio do DSH (discriminada ESTRUTURALMENTE, nunca por instanceof). */
interface RemoteFailure {
  readonly isDSHRemoteError?: unknown
  readonly code: string
  readonly message: string
  readonly details?: { readonly retryable?: unknown, readonly reason?: unknown }
}

/** Executa a promessa e devolve a falha (falha o teste se ela resolver). */
async function rejectionOf(promise: Promise<unknown>): Promise<RemoteFailure> {
  let failure: unknown
  try {
    await promise
  } catch (error) {
    failure = error
  }
  assert.notEqual(failure, undefined, 'a promoção devia ter sido recusada')
  const record = failure as RemoteFailure
  assert.equal(record.isDSHRemoteError, true, `esperado RemoteError, veio ${String(failure)}`)
  assert.equal(typeof record.code, 'string')
  return record
}

/** `true` quando o erro é `btw/<código>` com o `reason`/`retryable` esperados. */
function isRefusal(error: RemoteFailure, code: string, reason: string, retryable = false): boolean {
  assert.equal(error.code, code)
  assert.equal(error.details?.reason, reason)
  assert.equal(error.details?.retryable, retryable)
  return true
}

/** Dá uma volta no event loop (barreira para ausência de efeitos). */
function tick(): Promise<void> {
  return new Promise<void>((resolve) => { setImmediate(resolve) })
}

describe('promote-errors: mapeamento real de falhas e recusas', { skip }, () => {
  it('(e) no-delegation, depth-exceeded e persistence-unavailable', async () => {
    // Sem provider `fork` registrado.
    const noFork = await createPromoteComposition({
      script: [text('parent reply'), text('side answer')],
      repeatLast: true,
      fork: false,
    })
    try {
      const parent = await noFork.createParent('errors-no-fork')
      await noFork.send(parent, 'primeira pergunta')
      const exchange = await noFork.ask(String(parent.id), 'promova')
      const failure = await rejectionOf(noFork.promote(String(parent.id), exchange.id))
      assert.equal(isRefusal(failure, 'btw/disabled', 'no-delegation'), true)
      assert.equal((await noFork.status(String(parent.id))).promotion, 'unavailable')
    } finally {
      await noFork.close()
    }

    // `maxDepth: 0` ⇒ o DSH recusa a primeira delegação com DEPTH_EXCEEDED.
    const shallow = await createPromoteComposition({
      script: [text('parent reply'), text('side answer')],
      repeatLast: true,
      maxDepth: 0,
    })
    try {
      const parent = await shallow.createParent('errors-depth')
      await shallow.send(parent, 'primeira pergunta')
      const exchange = await shallow.ask(String(parent.id), 'promova fundo demais')
      const failure = await rejectionOf(shallow.promote(String(parent.id), exchange.id))
      assert.equal(isRefusal(failure, 'btw/disabled', 'depth-exceeded', false), true)
    } finally {
      await shallow.close()
    }

    // Sem persistência e com `delivery: 'parent'` (padrão) ⇒ PERSISTENCE_UNAVAILABLE.
    const noPersistence = await createPromoteComposition({
      script: [text('parent reply'), text('side answer')],
      repeatLast: true,
      persistence: false,
    })
    try {
      const parent = await noPersistence.createParent('errors-persistence')
      await noPersistence.send(parent, 'primeira pergunta')
      const exchange = await noPersistence.ask(String(parent.id), 'promova sem persistência')
      const failure = await rejectionOf(noPersistence.promote(String(parent.id), exchange.id))
      assert.equal(isRefusal(failure, 'btw/disabled', 'persistence-unavailable'), true)
    } finally {
      await noPersistence.close()
    }
  })

  it('(e) capacity-reached é retryable (2 promotes com 1 slot e filho pendurado)', async () => {
    const composition = await createPromoteComposition({
      script: [
        text('parent reply'),
        text('first side answer'),
        text('second side answer'),
        { blocks: [{ type: 'text', text: 'child hanging' }], hang: true },
      ],
      maxActiveSubagents: 1,
      config: { promotion: { delivery: 'caller' } },
    })
    try {
      const parent = await composition.createParent('errors-capacity')
      await composition.send(parent, 'primeira pergunta')
      const first = await composition.ask(String(parent.id), 'primeira promoção')
      const second = await composition.ask(String(parent.id), 'segunda promoção')
      const receipt = await composition.promote(String(parent.id), first.id)
      assert.notEqual(composition.agentOf(receipt.childId), undefined)
      const failure = await rejectionOf(composition.promote(String(parent.id), second.id))
      assert.equal(isRefusal(failure, 'btw/busy', 'capacity-reached', true), true)
    } finally {
      await composition.close()
    }
  })

  it('(h) subagent-session, exchange-not-found e status().promotion', async () => {
    // O filho fica PENDURADO de propósito: um filho local é descartado quando a
    // ativação assenta, e a sessão de subagente precisa estar viva para o teste.
    const composition = await createPromoteComposition({
      script: [
        text('parent reply'),
        text('side answer'),
        { blocks: [{ type: 'text', text: 'child hanging' }], hang: true },
      ],
      config: { promotion: { delivery: 'caller' } },
    })
    try {
      const parent = await composition.createParent('errors-parent')
      await composition.send(parent, 'primeira pergunta')
      const exchange = await composition.ask(String(parent.id), 'promova')
      assert.equal((await composition.status(String(parent.id))).promotion, 'available')
      // Troca inexistente NESTA sessão.
      const missing = await rejectionOf(composition.promote(String(parent.id), 'exchange-that-does-not-exist'))
      assert.equal(isRefusal(missing, 'btw/invalid-request', 'exchange-not-found'), true)
      // Sessão de subagente como `sessionId` (filho vivo).
      const receipt = await composition.promote(String(parent.id), exchange.id)
      assert.notEqual(composition.agentOf(receipt.childId), undefined, 'o filho pendurado segue vivo')
      assert.equal((await composition.status(receipt.childId)).promotion, 'unavailable')
      const subagentSession = await rejectionOf(composition.promote(receipt.childId, exchange.id))
      assert.equal(isRefusal(subagentSession, 'btw/subagent-unsupported', 'subagent-session'), true)
    } finally {
      await composition.close()
    }
  })

  it('(j) filho que falha: nenhum unhandledRejection e 1 linha de conclusão', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    const composition = await createPromoteComposition({
      script: [
        text('parent reply'),
        text('side answer'),
        { throwAfterChunks: { chunks: 1, code: 'AUTH', message: 'child model failure' } },
      ],
      repeatLast: true,
      config: { promotion: { delivery: 'caller' } },
    })
    try {
      const parent = await composition.createParent('errors-failing-child')
      await composition.send(parent, 'primeira pergunta')
      const exchange = await composition.ask(String(parent.id), 'o filho vai falhar')
      const receipt = await composition.promote(String(parent.id), exchange.id)
      const ended = await composition.waitForSubagentEnd(receipt.childId)
      assert.equal(ended['stopReason'], 'error', 'o turno do filho termina em erro')
      // Neste DSH a falha do TURNO é capturada como `stopReason: 'error'` (o
      // `activation.result` RESOLVE); o handler de rejeição → warn só dispara
      // em falha de captura/teardown e está coberto no unit test com uma
      // ativação que rejeita. Aqui a prova é: NENHUM unhandledRejection e UMA
      // linha de conclusão do promoter, com o stopReason e sem conteúdo.
      const line = await composition.waitForLog(
        value => value.startsWith('[dsh-btw]') && value.includes('promotion child'),
        30_000,
      )
      assert.equal(line.includes(`promotion child ${receipt.childId} finished: error`), true, line)
      assert.equal(line.includes('child model failure'), false, 'a linha não pode vazar conteúdo do filho')
      await tick()
      assert.deepEqual(unhandled, [], 'falha do filho não pode virar unhandledRejection')
      const promoterLines = composition.logs.filter(value => value.startsWith('[dsh-btw]') && value.includes('promotion child'))
      assert.equal(promoterLines.length, 1, promoterLines.join('\n'))
      const warns = composition.logs.filter(value => value.startsWith('[dsh-btw]') && value.includes('failed'))
      assert.deepEqual(warns, [], 'captura que RESOLVE não produz warn (só a rejeição)')
    } finally {
      await composition.close()
      process.off('unhandledRejection', onUnhandled)
    }
  })
})
