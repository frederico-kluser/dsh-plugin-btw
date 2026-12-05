/**
 * scripts/e2e/phases/reopen.mjs — fase `reopen` do E2E de browser do `/btw`.
 *
 * Prova, DEPOIS de um `/btw` `done`, que a troca não é refeita nem o pai é
 * tocado ao esconder/reabrir o cartão e que o caminho da LINHA COLADA
 * (`adjudicate`/`matchEnter`, em que a fonte `command` do DSH é consultada
 * antes da nossa) funciona no browser real (RC-26):
 *
 * - clique em `btw-answer` (foco no cartão) + `Esc` ⇒ cartão fora do DOM e
 *   0 pedidos novos no log do mock;
 * - `/btw` vazio + Enter ⇒ o cartão volta com o MESMO texto, `done`, compositor
 *   limpo e 0 pedidos novos; idem com `/btw   ` (só espaços);
 * - linha COLADA (`typeDraft(... { paste: true })` + Enter, sem chip) ⇒
 *   compositor limpo em ≤ 3 s, `done`, +1 pedido lateral com `Q2` e nenhum
 *   pedido novo do pai;
 * - o JSONL do pai continua com o MESMO `sha256` (R2).
 *
 * @module phases/reopen
 */

import { countSessions, resolveSessionLog, stableLog } from '../lib/btw-log.mjs'
import {
  draftOf,
  installBtwTripwire,
  installStateTrail,
  openApp,
  parentIdle,
  sendBtw,
  sendParent,
  sessionIdOf,
  waitBtwState,
  waitChatContains,
  waitDraftCleared,
  waitFor,
} from '../lib/btw-page.mjs'
import { parentRequests, settled, sideRequests } from '../lib/btw-mock.mjs'
import { SEL } from '../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'reopen', budgetMs: 90000 }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_R1'
const Q2 = 'E2E_Q_R2'

/** Total de eventos `request` do mock (qualquer propósito). */
function requestCount(h) {
  return h.readMockLog().filter((event) => event && event.event === 'request').length
}

/** Identifica (por id) o log da sessão em tela. */
async function currentLog(h) {
  const entry = resolveSessionLog(h.env.E2E_SESSIONS_DIR, await sessionIdOf(h.page))
  if (entry === undefined) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH e o relatório da fase')
  return entry
}

/** Foca o cartão (o `Esc` precisa nascer DENTRO dele — RC-36). */
async function focusCard(page) {
  await page.locator(SEL.card).focus()
  return page.evaluate(() => document.activeElement?.closest('[data-btw-card]') !== null)
}

/** Esconde o cartão com `Esc` (foco no cartão) e espera sair do DOM. */
async function hideWithEscape(page) {
  const focused = await focusCard(page)
  await page.keyboard.press('Escape')
  const gone = await waitFor(async () => (await page.locator(SEL.card).count()) === 0, 5000, 50)
  return { focused, gone: Boolean(gone) }
}

/**
 * Executa a fase `reopen`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // Turno do pai (sem sentinela) e S0 estável.
  const parent = await sendParent(page, 'E2E: turno do pai (reopen)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('reopen: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)

  await h.waitForMock((log) => settled(log), 20000)
  const entry = await currentLog(h)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)

  // Primeira troca: /btw real (chip) → done.
  await sendBtw(page, `/btw ${Q1}`)
  const done = await waitBtwState(page, 'done', 20000)
  const answer1 = await page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
  h.check('reopen: troca inicial em done', done === 'done' && answer1.includes('BTW-ANSWER-'), `estado=${done}`)

  // (a) clique dentro do cartão + Esc ⇒ cartão ausente e 0 pedidos novos.
  const requestsBefore = requestCount(h)
  await page.locator(SEL.tid('btw-answer')).click({ timeout: 5000 }).catch(() => {})
  const hidden = await hideWithEscape(page)
  const requestsAfterHide = requestCount(h)
  h.check(
    'reopen: Esc no cartão o esconde sem pedido novo',
    hidden.focused && hidden.gone && requestsAfterHide === requestsBefore,
    `foco=${hidden.focused} ausente=${hidden.gone} requests=${requestsBefore}→${requestsAfterHide}`,
  )

  // (b) /btw vazio + Enter (linha colada: matchEnter) ⇒ MESMO texto e done.
  await sendBtw(page, '/btw', { paste: true })
  const visibleAgain = await waitFor(async () => (await page.locator(SEL.card).count()) === 1, 10000, 50)
  const stateAfterReopen = await page.locator(SEL.card).getAttribute('data-btw-state').catch(() => null)
  const answerReopen = await page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
  const requestsAfterReopen = requestCount(h)
  h.check(
    'reopen: /btw vazio reabre a MESMA troca',
    Boolean(visibleAgain) && stateAfterReopen === 'done' && answerReopen === answer1 && requestsAfterReopen === requestsBefore,
    `visível=${Boolean(visibleAgain)} estado=${stateAfterReopen} mesmoTexto=${answerReopen === answer1} requests=${requestsAfterReopen}`,
  )

  // (c) idem com /btw (só espaços): esconde de novo e reabre.
  await hideWithEscape(page)
  await sendBtw(page, '/btw   ', { paste: true })
  const visibleSpaces = await waitFor(async () => (await page.locator(SEL.card).count()) === 1, 10000, 50)
  const answerSpaces = await page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
  const requestsAfterSpaces = requestCount(h)
  const composerSpaces = await draftOf(page)
  h.check(
    'reopen: /btw com espaços reabre a MESMA troca',
    Boolean(visibleSpaces) && answerSpaces === answer1 && requestsAfterSpaces === requestsBefore
      && composerSpaces.editable === 'true' && composerSpaces.text.trim() === '',
    `visível=${Boolean(visibleSpaces)} mesmoTexto=${answerSpaces === answer1} requests=${requestsAfterSpaces} rascunho=${JSON.stringify(composerSpaces.text)}`,
  )

  // (d) linha COLADA com pergunta: adjudicate/matchEnter ⇒ +1 lateral e done.
  const parentRequestsBefore = parentRequests(h.readMockLog()).length
  const sidesBefore = sideRequests(h.readMockLog()).length
  const requestsBeforeLine = requestCount(h)
  const pasteStarted = Date.now()
  await sendBtw(page, `/btw ${Q2}`, { paste: true })
  const clearMs = await waitDraftCleared(page, 3000)
  const doneLine = await waitBtwState(page, 'done', 60000)
  const elapsedMs = Date.now() - pasteStarted
  const logAfter = h.readMockLog()
  const sidesAfter = sideRequests(logAfter).length
  const parentRequestsAfter = parentRequests(logAfter).length
  const lineSide = sideRequests(logAfter)[sideRequests(logAfter).length - 1]
  h.check(
    'reopen: linha colada vira /btw (adjudicate/matchEnter)',
    clearMs !== null && doneLine === 'done' && sidesAfter === sidesBefore + 1
      && parentRequestsAfter === parentRequestsBefore
      && typeof lineSide?.lastUserText === 'string' && lineSide.lastUserText.includes(Q2),
    `limpoEm=${clearMs} estado=${doneLine} laterais=${sidesBefore}→${sidesAfter} pais=${parentRequestsBefore}→${parentRequestsAfter} total=${elapsedMs}ms`,
  )
  void requestsBeforeLine

  // (e) R2: o JSONL do pai não mudou (sha256), sem Q1/Q2 e sem command/*.
  await h.waitForMock((log) => settled(log), 20000)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const sessions1 = countSessions(env.E2E_SESSIONS_DIR)
  const occurrences = s1.text.split(Q1).length - 1 + (s1.text.split(Q2).length - 1)
  const commands = s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  h.check(
    'reopen: R2 JSONL do pai idêntico em todas as reaberturas',
    s1.sha256 === s0.sha256 && occurrences === 0 && commands === 0 && sessions1 === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences} command=${commands} sessões=${sessions0}→${sessions1}`,
  )

  await h.shot('01-done')
  h.check('reopen: tripwire limpo', tripwire.ok(), tripwire.detail())
}
