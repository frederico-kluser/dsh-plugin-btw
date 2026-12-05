/**
 * scripts/e2e/phases/approval.mjs — fase `approval` do E2E de browser do `/btw`.
 *
 * Prova a CESSÃO do cartão a uma pergunta pendente do `ask_user_question`
 * (mesmo caminho das aprovações, ADR-07/F2-05):
 *
 * - a1 turno do pai, `/btw E2E_Q_A1` ⇒ `done`; marca o NÓ do cartão em
 *   `window.__btwNode` e guarda o texto `T1`;
 * - a2 `E2E_PARENT_ASK` ⇒ `[data-question-key]` visível: o cartão continua
 *   MONTADO e INVISÍVEL (count 1, `isVisible() === false`, ancestral
 *   `[data-chain-overlay-fallback]` com `display:none`), `data-btw-state` ainda
 *   `done`, MESMO nó conectado, texto inalterado e o foco fora do cartão;
 * - a3 clique em **Skip** ⇒ a pergunta some, o pai conclui `PARENT-ASK-DONE` e o
 *   cartão volta VISÍVEL com `T1` e o mesmo nó, com o compositor editável;
 * - a4 o log do pai tem `tool/call` de `ask_user_question` + `tool/result`,
 *   0 ocorrências de `E2E_Q_A1` e 0 pedidos laterais extras.
 *
 * @module phases/approval
 */

import { countSessions, resolveSessionLog, stableLog } from '../lib/btw-log.mjs'
import {
  btwState,
  composerEditable,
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
import { settled, sideRequests } from '../lib/btw-mock.mjs'
import { SEL } from '../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'approval', budgetMs: 90000 }

/** Pergunta única da fase (nunca pode aparecer no log do pai). */
const Q = 'E2E_Q_A1'

/**
 * Clica em "Skip" da pergunta pendente (molde de
 * `apps/web/tests/question-composer.e2e.ts:636`).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<boolean>} `true` quando clicou.
 */
async function clickSkip(page) {
  const inside = page.locator(SEL.question).getByRole('button', { name: 'Skip', exact: true })
  if ((await inside.count()) > 0) {
    await inside.first().click({ timeout: 8000 })
    return true
  }
  const global = page.getByRole('button', { name: 'Skip', exact: true })
  if ((await global.count()) > 0) {
    await global.first().click({ timeout: 8000 })
    return true
  }
  return false
}

/**
 * Retrato da cessão: cartão montado/visível, ancestral de takeover e texto.
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<{ count: number, visible: boolean, fallbackDisplay: string | null,
 *   state: string | null, answer: string, sameNode: boolean, focusInside: boolean }>}
 *   o retrato.
 */
async function yieldShape(page) {
  const data = await page.evaluate(() => {
    const card = document.querySelector('[data-btw-card]')
    if (card === null) return { count: 0, fallbackDisplay: null, state: null, answer: '', sameNode: false, focusInside: false }
    let node = card.parentElement
    let fallbackDisplay = null
    while (node !== null) {
      if (node.hasAttribute('data-chain-overlay-fallback')) {
        fallbackDisplay = getComputedStyle(node).display
        break
      }
      node = node.parentElement
    }
    return {
      count: document.querySelectorAll('[data-btw-card]').length,
      fallbackDisplay,
      state: card.getAttribute('data-btw-state'),
      answer: card.querySelector('[data-testid="btw-answer"]')?.innerText ?? '',
      sameNode: card === window.__btwNode && card.isConnected,
      focusInside: document.activeElement?.closest('[data-btw-card]') !== null,
    }
  })
  const visible = data.count === 0 ? false : await page.locator(SEL.card).first().isVisible().catch(() => false)
  return { ...data, visible }
}

/**
 * Executa a fase `approval`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- a1: turno do pai + /btw done, marcando o nó -----------------------
  h.trace('approval:a1')
  const parent = await sendParent(page, 'E2E: turno do pai (approval)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('approval: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)

  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)
  await sendBtw(page, `/btw ${Q}`)
  const clearMs = await waitDraftCleared(page, 3000)
  const done = await waitBtwState(page, 'done', 20000)
  const marked = await page.evaluate(() => {
    const card = document.querySelector('[data-btw-card]')
    if (card === null) return false
    window.__btwNode = card
    return true
  })
  const t1 = await page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
  h.check(
    'approval: a1 /btw em done com o cartão montado',
    clearMs !== null && done === 'done' && marked && t1.includes('BTW-ANSWER-'),
    `limpoEm=${clearMs} estado=${done} marcado=${marked}`,
  )

  // --- a2: pergunta pendente ⇒ o cartão cede -----------------------------
  h.trace('approval:a2')
  const ask = await sendParent(page, 'E2E_PARENT_ASK')
  if (!ask.ok) throw new Error('Erro: E2E_PARENT_ASK não chegou ao pai (log do mock sem a sentinela) — Solução: veja o relatório da fase')
  const questionShown = Boolean(await waitFor(async () => {
    const count = await page.locator(SEL.question).count()
    return count > 0 ? true : false
  }, 20000, 100))
  h.check('approval: a2 pergunta pendente visível', questionShown, `[data-question-key]=${await page.locator(SEL.question).count()}`)

  const yielded = await yieldShape(page)
  h.check(
    'approval: a2 cartão montado-invisível (takeover) com estado/texto',
    yielded.count === 1 && yielded.visible === false && yielded.fallbackDisplay === 'none'
      && yielded.state === 'done' && yielded.sameNode && yielded.answer === t1,
    `count=${yielded.count} visível=${yielded.visible} fallback=${yielded.fallbackDisplay} estado=${yielded.state} mesmoNó=${yielded.sameNode} textoIgual=${yielded.answer === t1}`,
  )
  h.check('approval: a2 foco fora do cartão', yielded.focusInside === false, `focoDentro=${yielded.focusInside}`)

  // --- a3: Skip ⇒ o cartão volta com o MESMO nó/texto --------------------
  h.trace('approval:a3')
  const skipped = await clickSkip(page)
  const questionGone = Boolean(await waitFor(async () => (await page.locator(SEL.question).count()) === 0, 15000, 100))
  const askDone = await waitChatContains(page, 'PARENT-ASK-DONE', 30000)
  const back = await waitFor(async () => {
    const visible = await page.locator(SEL.card).first().isVisible().catch(() => false)
    return visible ? true : false
  }, 15000, 100)
  const restored = await yieldShape(page)
  const composerReady = await composerEditable(page)
  h.check(
    'approval: a3 Skip resolve a pergunta e o pai conclui',
    skipped && questionGone && askDone && Boolean(back),
    `clicou=${skipped} perguntaSumiu=${questionGone} PARENT-ASK-DONE=${askDone} visível=${Boolean(back)}`,
  )
  h.check(
    'approval: a3 cartão volta com o mesmo nó/texto e compositor operável',
    restored.visible === true && restored.sameNode && restored.answer === t1 && restored.state === 'done' && composerReady,
    `visível=${restored.visible} mesmoNó=${restored.sameNode} textoIgual=${restored.answer === t1} estado=${restored.state} compositor=${composerReady}`,
  )

  // --- a4: oráculos de mundo no log do pai -------------------------------
  await h.waitForMock((log) => settled(log), 20000)
  await parentIdle(page, 60000)
  const entry = resolveSessionLog(env.E2E_SESSIONS_DIR, await sessionIdOf(page))
  if (entry === undefined) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const log = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const toolText = JSON.stringify(log.events.filter((event) => event.type === 'tool/call' || event.type === 'tool/result'))
  const hasAskCall = log.events.some((event) => event.type === 'tool/call' && toolText.includes('ask_user_question'))
  const hasToolResult = log.events.some((event) => event.type === 'tool/result')
  const occurrences = log.text.split(Q).length - 1
  const sides = sideRequests(h.readMockLog()).length
  const commands = log.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  h.check(
    'approval: a4 log do pai com ask_user_question e sem a pergunta lateral',
    hasAskCall && hasToolResult && occurrences === 0 && commands === 0 && sides === 1
      && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `ask=${hasAskCall} result=${hasToolResult} Q=${occurrences} command=${commands} laterais=${sides} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )

  await h.shot('01-restored')
  h.check('approval: tripwire limpo', tripwire.ok(), tripwire.detail())
}
