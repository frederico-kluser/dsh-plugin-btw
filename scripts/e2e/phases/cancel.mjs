/**
 * scripts/e2e/phases/cancel.mjs — fase `cancel` do E2E de browser do `/btw`.
 *
 * Prova o cancelamento ponta a ponta (F2-06) na janela real do alpha.3:
 *
 * - (A) `/btw E2E_SLOW …`: o ACK libera o compositor em ≤ 3 s com o cartão em
 *   `streaming`, o texto cresce em ≥ 3 leituras, o clique em `btw-stop` faz o
 *   mock registrar `aborted` (purpose `btw`) em ≤ 1000 ms, o cartão fica
 *   `idle`/visível com o texto parcial preservado e estável por 1 s, sem
 *   `btw-stop`, e o JSONL do pai continua IDÊNTICO (R2);
 * - (B) nova pergunta lenta, clique DENTRO do cartão + `Esc`: mesmos oráculos;
 *   o 2.º `Esc` esconde o cartão; um listener `window` de teste (addInitScript)
 *   conta os `Esc` com `defaultPrevented === true` (o cartão não alimenta a
 *   sequência Esc-Esc de parada do turno — RC-36);
 * - (D) pergunta lenta em `streaming` + "New session": a política de saída de
 *   tela (F2-06) aborta o lateral em ≤ 3000 ms.
 *
 * Medições de tempo: relógio do teste em volta do gesto (`Date.now()`), com o
 * evento `aborted` do mock como oráculo de mundo.
 *
 * @module phases/cancel
 */

import { countSessions, resolveSessionLog, stableLog } from '../lib/btw-log.mjs'
import {
  btwState,
  clickNewSession,
  clickWhenStable,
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
import { abortedOf, lastUserTextHas, settled, sideRequests } from '../lib/btw-mock.mjs'
import { SEL } from '../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'cancel', budgetMs: 90000 }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_C1'
const Q2 = 'E2E_Q_C2'
const Q3 = 'E2E_Q_C3'

/**
 * Texto de `btw-answer` (vazio se o cartão não está montado).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<string>} o texto.
 */
async function answerText(page) {
  return page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
}

/**
 * Observa o texto do cartão até acumular `wanted` leituras CONSECUTIVAS
 * diferentes (o stream está realmente crescendo).
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {number} wanted - leituras diferentes necessárias (≥ 3).
 * @param {number} ms - teto.
 * @returns {Promise<number>} quantas leituras diferentes foram vistas.
 */
async function growingReadings(page, wanted, ms = 8000) {
  /** @type {string[]} */
  const readings = []
  await waitFor(async () => {
    const text = await answerText(page)
    if (readings[readings.length - 1] !== text) readings.push(text)
    return readings.length >= wanted
  }, ms, 100)
  return readings.length
}

/**
 * Espera um `aborted` do mock para o pedido lateral indicado.
 * @param {object} h - handle da fase.
 * @param {number} n - número do pedido lateral no log do mock.
 * @param {number} ms - teto.
 * @returns {Promise<boolean>} `true` quando o aborto apareceu.
 */
async function waitAbort(h, n, ms) {
  const started = Date.now()
  const found = await waitFor(() => Boolean(abortedOf(h.readMockLog(), n, 'btw')), ms, 100)
  return { ok: Boolean(found), waitedMs: Date.now() - started }
}

/** Número do pedido lateral cujo `lastUserText` contém `token`. */
function sideNOf(h, token) {
  const sides = sideRequests(h.readMockLog())
  for (let index = sides.length - 1; index >= 0; index -= 1) {
    if (lastUserTextHas(sides[index], token)) return sides[index].n
  }
  return null
}

/**
 * Executa a fase `cancel`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  // Sonda de teclado do item (B): listener `window` em fase de BOLHA (vê o
  // `defaultPrevented` já marcado pelo handler do cartão, que é local).
  await page.addInitScript(() => {
    window.__btwEsc = []
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') window.__btwEsc.push(event.defaultPrevented === true)
    })
  })
  await openApp(page)

  // Turno do pai + S0 estável (o /btw precisa de cabeçalho e o R2 de um marco).
  const parent = await sendParent(page, 'E2E: turno do pai (cancel)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('cancel: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)

  await h.waitForMock((log) => settled(log), 20000)
  const entry = resolveSessionLog(env.E2E_SESSIONS_DIR, await sessionIdOf(page))
  if (entry === undefined) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH e o relatório da fase')
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)

  // ------------------------------------------------------------------ (A)
  h.trace('cancel:A')
  await sendBtw(page, `/btw E2E_SLOW ${Q1}`)
  const clearMs = await waitDraftCleared(page, 3000)
  const streamingA = await waitBtwState(page, 'streaming', 10000)
  const cardVisibleA = (await page.locator(SEL.card).isVisible().catch(() => false))
  h.check(
    'cancel: A compositor livre ≤ 3 s com cartão em streaming',
    clearMs !== null && streamingA === 'streaming' && cardVisibleA,
    `limpoEm=${clearMs} estado=${streamingA} visível=${cardVisibleA}`,
  )
  const readingsA = await growingReadings(page, 3)
  h.check('cancel: A resposta cresce em ≥ 3 leituras', readingsA >= 3, `${readingsA} leituras diferentes`)
  const nA = sideNOf(h, Q1)
  if (nA === null) throw new Error(`Erro: pedido lateral de ${Q1} não apareceu no log do mock — Solução: confira o provider e2e-mock no perfil`)
  const stopClickA = Date.now()
  const stopClicked = await clickWhenStable(page, SEL.tid('btw-stop'))
  const stateAfterStop = await btwState(page)
  const abortedA = await waitAbort(h, nA, 5000)
  const abortMsA = Date.now() - stopClickA
  h.check(
    'cancel: A aborted do lateral em ≤ 1000 ms após Stop',
    abortedA.ok && abortMsA <= 1000,
    `${abortMsA} ms espera=${abortedA.waitedMs} clicou=${stopClicked} estadoDepois=${stateAfterStop} stopAinda=${(await page.locator(SEL.tid('btw-stop')).count()) > 0}`,
  )

  const idleA = await waitBtwState(page, 'idle', 5000)
  const textA = await answerText(page)
  const stopGoneA = (await page.locator(SEL.tid('btw-stop')).count()) === 0
  const stableSinceA = Date.now()
  const stableA = Boolean(await waitFor(async () => {
    if (Date.now() - stableSinceA < 1000) return false
    return (await answerText(page)) === textA
  }, 3000, 100))
  h.check(
    'cancel: A idle/parcial preservado/stop ausente',
    idleA === 'idle' && textA.length > 0 && textA.includes('SLOW-') && stableA && stopGoneA
      && (await page.locator(SEL.card).isVisible().catch(() => false)),
    `estado=${idleA} parcial=${textA.length}B estável=${stableA} stopAusente=${stopGoneA}`,
  )

  await h.waitForMock((log) => settled(log), 20000)
  const sA = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  h.check(
    'cancel: A R2 JSONL do pai idêntico',
    sA.sha256 === s0.sha256 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${sA.sha256 === s0.sha256} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )

  // ------------------------------------------------------------------ (B)
  h.trace('cancel:B')
  await sendBtw(page, `/btw E2E_SLOW ${Q2}`)
  const streamingB = await waitBtwState(page, 'streaming', 10000)
  const readingsB = await growingReadings(page, 3)
  const nB = sideNOf(h, Q2)
  if (nB === null) throw new Error(`Erro: pedido lateral de ${Q2} não apareceu no log do mock — Solução: confira o provider e2e-mock no perfil`)
  // Clique DENTRO do cartão (gesto real) + foco no cartão: o `Esc` só é local
  // se nascer dentro dele.
  await page.locator(SEL.tid('btw-answer')).click({ timeout: 5000 }).catch(() => {})
  const cardFocusedB = await page.evaluate(() => document.activeElement?.closest('[data-btw-card]') !== null)
  await page.locator(SEL.card).focus()
  const clickAtB = Date.now()
  await page.keyboard.press('Escape')
  const abortedB = (await waitAbort(h, nB, 5000)).ok
  const abortMsB = Date.now() - clickAtB
  const idleB = await waitBtwState(page, 'idle', 5000)
  const textB = await answerText(page)
  const stopGoneB = (await page.locator(SEL.tid('btw-stop')).count()) === 0
  h.check(
    'cancel: B Esc no cartão cancela em ≤ 1000 ms',
    streamingB === 'streaming' && readingsB >= 3 && cardFocusedB && abortedB && abortMsB <= 1000
      && idleB === 'idle' && textB.length > 0 && textB.includes('SLOW-') && stopGoneB,
    `streaming=${streamingB} leituras=${readingsB} foco=${cardFocusedB} abort=${abortMsB}ms estado=${idleB} parcial=${textB.length}B stopAusente=${stopGoneB}`,
  )

  // 2.º Esc esconde o cartão e a sonda registra defaultPrevented dos dois Esc.
  const cardVisibleBefore2 = await page.locator(SEL.card).isVisible().catch(() => false)
  await page.locator(SEL.card).focus()
  await page.keyboard.press('Escape')
  const hiddenB = await waitFor(async () => (await page.locator(SEL.card).count()) === 0, 5000, 50)
  const escapes = await page.evaluate(() => window.__btwEsc ?? [])
  const handled = escapes.filter((prevented) => prevented === true).length
  h.check(
    'cancel: B 2.º Esc esconde e os Esc do cartão têm defaultPrevented',
    cardVisibleBefore2 && Boolean(hiddenB) && handled >= 2,
    `escondido=${Boolean(hiddenB)} escapes=${JSON.stringify(escapes)}`,
  )

  await h.waitForMock((log) => settled(log), 20000)
  const sB = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  h.check(
    'cancel: B R2 JSONL do pai idêntico',
    sB.sha256 === s0.sha256 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${sB.sha256 === s0.sha256}`,
  )

  // ------------------------------------------------------------------ (D)
  h.trace('cancel:D')
  await sendBtw(page, `/btw E2E_SLOW ${Q3}`)
  const streamingD = await waitBtwState(page, 'streaming', 10000)
  const nD = sideNOf(h, Q3)
  if (nD === null) throw new Error(`Erro: pedido lateral de ${Q3} não apareceu no log do mock — Solução: confira o provider e2e-mock no perfil`)
  const newSessionAt = Date.now()
  const newSessionId = await clickNewSession(page, { expectChange: true })
  const abortedD = (await waitAbort(h, nD, 6000)).ok
  const abortMsD = Date.now() - newSessionAt
  h.check(
    'cancel: D "New session" aborta o lateral em ≤ 3000 ms',
    streamingD === 'streaming' && abortedD && abortMsD <= 3000 && newSessionId !== null,
    `streaming=${streamingD} abort=${abortMsD}ms novaSessão=${newSessionId !== null}`,
  )

  await h.shot('01-cancelled')
  h.check('cancel: tripwire limpo', tripwire.ok(), tripwire.detail())
}
