/**
 * scripts/e2e/phases/expanded.mjs — fase `expanded` do E2E de browser.
 *
 * Prova o **modo expandido** da F2-05 sobre a superfície decidida pelo ADR-07
 * (✅ sidebar float; ramo A):
 *
 * - **EX1** `/btw E2E_Q_EX1` ⇒ `done`; `btw-expand` ⇒ `[data-btw-expanded]`
 *   visível, `data-btw-session` = id da conversa, `btw-answer` com o MESMO texto
 *   do cartão e **0** `[role="dialog"][aria-modal="true"]` (nunca camada modal);
 * - **EX2** `E2E_PARENT_ASK` ⇒ pergunta pendente: o expandido **cede** (ausente/
 *   invisível) e o foco NÃO está nele;
 * - **EX3** **Skip** ⇒ o expandido volta com o MESMO texto e o
 *   `document.activeElement` é o compositor (`data-composer-input`): o teclado
 *   voltou para quem escreve;
 * - **EX4** `Esc` dentro do expandido ocioso ⇒ fecha;
 * - **EX5** com `E2E_PARENT_SLEEP` rodando: `Esc` dentro do expandido (fecha) e,
 *   ≤ 300 ms depois, UM `Esc` no compositor ⇒ o pai NÃO é parado (o `Esc` do
 *   expandido é local, faz `preventDefault()` e não alimenta a sequência de
 *   parada) — a sonda de teclado registra os `Esc` com `defaultPrevented`.
 *
 * Se o client não oferecer o expandido (ADR-07 ramo "só o dock", `btw-expand`
 * ausente), a fase registra `N/A` em EX1–EX5 e PASSA (a regra do ROADMAP).
 *
 * @module phases/expanded
 */

import { readEvents, resolveSessionLog, waitLog } from '../lib/btw-log.mjs'
import {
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
  waitFor,
} from '../lib/btw-page.mjs'
import { settled } from '../lib/btw-mock.mjs'
import { SEL } from '../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'expanded', budgetMs: 120000 }

/** Pergunta única da fase (nunca pode aparecer no log do pai). */
const Q = 'E2E_Q_EX1'
/** Botão de parada do turno do pai. */
const STOP = '[aria-label="Stop generating"]'

/** Texto de `btw-answer` dentro de um escopo (cartão ou expandido). */
async function answerIn(page, scope) {
  return page.locator(`${scope} ${SEL.tid('btw-answer')}`).first().innerText().catch(() => '')
}

/** Retrato do expandido (montagem, visibilidade, atributos e texto). */
async function expandedShape(page) {
  const count = await page.locator(SEL.expanded).count()
  const visible = count === 0 ? false : await page.locator(SEL.expanded).first().isVisible().catch(() => false)
  const session = count === 0 ? null : await page.locator(SEL.expanded).first().getAttribute('data-btw-session').catch(() => null)
  const surface = count === 0 ? null : await page.locator(SEL.expanded).first().getAttribute('data-btw-surface').catch(() => null)
  const answer = count === 0 ? '' : await answerIn(page, SEL.expanded)
  const focusInside = await page.evaluate(() => {
    const active = document.activeElement
    return active instanceof Element && active.closest('[data-btw-expanded]') !== null
  })
  return { count, visible, session, surface, answer, focusInside }
}

/**
 * Clica em "Skip" da pergunta pendente (molde do `approval.mjs`).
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
 * Espera o expandido ficar visível.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {number} [ms] - teto.
 * @returns {Promise<boolean>} `true` quando visível.
 */
async function waitExpandedVisible(page, ms = 15000) {
  return Boolean(await waitFor(async () => {
    if ((await page.locator(SEL.expanded).count()) === 0) return false
    return await page.locator(SEL.expanded).first().isVisible().catch(() => false)
  }, ms, 100))
}

/**
 * Espera o expandido sair da tela (ausente OU invisível).
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {number} [ms] - teto.
 * @returns {Promise<boolean>} `true` quando não está visível.
 */
async function waitExpandedHidden(page, ms = 15000) {
  return Boolean(await waitFor(async () => {
    const count = await page.locator(SEL.expanded).count()
    if (count === 0) return true
    return !(await page.locator(SEL.expanded).first().isVisible().catch(() => false))
  }, ms, 100))
}

/** Espera o passo aberto do pai (`tool/call` sem `tool/result`) e o Stop visível. */
async function waitParentToolOpen(h, page, ms = 30000) {
  const entry = await waitFor(
    async () => resolveSessionLog(h.env.E2E_SESSIONS_DIR, await sessionIdOf(page)),
    ms,
    100,
  )
  if (entry === false) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  await waitLog(h.env.E2E_SESSIONS_DIR, entry.id, (events) => {
    const calls = events.filter((event) => event.type === 'tool/call').length
    const results = events.filter((event) => event.type === 'tool/result').length
    return calls > results
  }, ms)
  return { entry, stopVisible: (await page.locator(STOP).count()) > 0 }
}

/** Motivos (`reason.kind`) dos `turn/end` (campo `event.data.reason.kind` do DSH). */
function turnEndReasons(events) {
  return events.filter((event) => event.type === 'turn/end').map((event) => {
    const data = event.data
    if (typeof data !== 'object' || data === null) return undefined
    return /** @type {{ reason?: { kind?: string } }} */ (data).reason?.kind
  })
}

/**
 * Executa a fase `expanded`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  // Sonda de teclado: registra cada Escape e se o handler local fez preventDefault.
  await page.addInitScript(() => {
    window.__btwEsc = []
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      const active = event.target
      window.__btwEsc.push({
        prevented: event.defaultPrevented === true,
        inExpanded: active instanceof Element && active.closest('[data-btw-expanded]') !== null,
      })
    })
  })
  await openApp(page)

  // --- pré-requisito: turno do pai + /btw done ---------------------------
  h.trace('expanded: turno do pai')
  const parent = await sendParent(page, 'E2E: turno do pai (expanded)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('expanded: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)

  await h.waitForMock((log) => settled(log), 20000)
  h.trace('expanded:/btw')
  await sendBtw(page, `/btw ${Q}`)
  const done = await waitBtwState(page, 'done', 20000)
  const cardAnswer = await answerIn(page, SEL.card)
  h.check(
    'expanded: /btw em done com o cartão montado',
    done === 'done' && cardAnswer.includes('BTW-ANSWER-'),
    `estado=${done} cartão=${JSON.stringify(cardAnswer.slice(0, 40))}`,
  )

  // ADR-07: ramo A (sidebar float) × ramo "só o dock" (sem `btw-expand`).
  const hasExpand = (await page.locator(SEL.tid('btw-expand')).count()) > 0
  if (!hasExpand) {
    h.check('expanded: ADR-07 ramo "só o dock" (btw-expand ausente)', true, 'N/A: EX1–EX5 não se aplicam')
    h.check('expanded: EX1 N/A', true, 'N/A (só o dock)')
    h.check('expanded: EX2 N/A', true, 'N/A (só o dock)')
    h.check('expanded: EX3 N/A', true, 'N/A (só o dock)')
    h.check('expanded: EX4 N/A', true, 'N/A (só o dock)')
    h.check('expanded: EX5 N/A', true, 'N/A (só o dock)')
    await h.shot('01-no-expanded')
    h.check('expanded: tripwire limpo', tripwire.ok(), tripwire.detail())
    return
  }

  // --- EX1: abre o float com o MESMO texto e sem camada modal -----------
  h.trace('expanded:EX1')
  const expandedClick = await clickWhenStable(page, SEL.tid('btw-expand'))
  const opened = await waitExpandedVisible(page, 15000)
  const shape1 = await expandedShape(page)
  const dialogs = await page.locator('[role="dialog"][aria-modal="true"]').count()
  const sessionId = await sessionIdOf(page)
  h.check(
    'expanded: EX1 btw-expand abre o float com o MESMO texto e a mesma sessão',
    expandedClick && opened && shape1.visible && shape1.session === sessionId
      && shape1.surface === 'sidebar-float' && shape1.answer === cardAnswer,
    `clicou=${expandedClick} visível=${shape1.visible} sessão=${shape1.session === sessionId} superfície=${shape1.surface} mesmoTexto=${shape1.answer === cardAnswer}`,
  )
  h.check('expanded: EX1 0 [role=dialog][aria-modal] na página', dialogs === 0, `dialogs=${dialogs}`)

  // --- EX2: pergunta pendente ⇒ o expandido cede ------------------------
  h.trace('expanded:EX2')
  const ask = await sendParent(page, 'E2E_PARENT_ASK')
  if (!ask.ok) throw new Error('Erro: E2E_PARENT_ASK não chegou ao pai — Solução: veja o relatório da fase')
  const questionShown = Boolean(await waitFor(async () => (await page.locator(SEL.question).count()) > 0, 20000, 100))
  const ceded = await waitExpandedHidden(page, 15000)
  const shape2 = await expandedShape(page)
  h.check(
    'expanded: EX2 pergunta pendente faz o expandido ceder e o foco sai dele',
    questionShown && ceded && shape2.visible === false && shape2.focusInside === false,
    `pergunta=${questionShown} cedido=${ceded} visível=${shape2.visible} focoDentro=${shape2.focusInside}`,
  )

  // --- EX3: Skip ⇒ o expandido volta com o MESMO texto e foco no compositor
  h.trace('expanded:EX3')
  const skipped = await clickSkip(page)
  const questionGone = Boolean(await waitFor(async () => (await page.locator(SEL.question).count()) === 0, 15000, 100))
  const askDone = await waitChatContains(page, 'PARENT-ASK-DONE', 30000)
  const back = await waitExpandedVisible(page, 15000)
  const shape3 = await expandedShape(page)
  const composerFocus = Boolean(await waitFor(
    () => page.evaluate(() => document.activeElement?.hasAttribute?.('data-composer-input') === true),
    10000,
    100,
  ))
  h.check(
    'expanded: EX3 Skip devolve o expandido com o MESMO texto',
    skipped && questionGone && askDone && back && shape3.visible && shape3.answer === cardAnswer,
    `clicou=${skipped} perguntaSumiu=${questionGone} PARENT-ASK-DONE=${askDone} visível=${shape3.visible} mesmoTexto=${shape3.answer === cardAnswer}`,
  )
  h.check(
    'expanded: EX3 o teclado voltou ao compositor',
    composerFocus,
    `activeElement é [data-composer-input]=${composerFocus}`,
  )

  // --- EX4: Esc dentro do expandido ocioso fecha ------------------------
  h.trace('expanded:EX4')
  await page.locator(SEL.expanded).first().focus()
  await page.keyboard.press('Escape')
  const closed = await waitExpandedHidden(page, 8000)
  h.check('expanded: EX4 Esc dentro do expandido fecha', closed, `fechado=${closed}`)

  // --- EX5: Esc do expandido não alimenta a sequência de parada ---------
  h.trace('expanded:EX5')
  const sleepSend = await sendParent(page, 'E2E_PARENT_SLEEP')
  if (!sleepSend.ok) throw new Error('Erro: E2E_PARENT_SLEEP não chegou ao pai — Solução: veja o relatório da fase')
  const openStep = await waitParentToolOpen(h, page)
  const reopen = await clickWhenStable(page, SEL.tid('btw-expand'))
  const reopened = await waitExpandedVisible(page, 15000)
  await page.locator(SEL.expanded).first().focus()
  const escAt = Date.now()
  await page.keyboard.press('Escape')
  const closed5 = await waitExpandedHidden(page, 8000)
  // ≤ 300 ms depois: UM Esc no compositor.
  await page.locator(SEL.composer).first().focus()
  await page.keyboard.press('Escape')
  const gapMs = Date.now() - escAt
  await waitFor(() => Date.now() - escAt >= 1000, 6000, 100)
  const stopAfter = (await page.locator(STOP).count()) > 0
  const reasons = turnEndReasons(readEvents(openStep.entry.file))
  const escapeProbe = await page.evaluate(() => window.__btwEsc ?? [])
  const expandedEscPrevented = escapeProbe.some((entry) => entry.inExpanded === true && entry.prevented === true)
  h.check(
    'expanded: EX5 Esc do expandido não para o pai',
    openStep.stopVisible && reopened && closed5 && gapMs <= 300 && stopAfter && !reasons.includes('aborted')
      && expandedEscPrevented,
    `Stop antes=${openStep.stopVisible} reabriu=${reopened} fechou=${closed5} intervalo=${gapMs}ms Stop depois=${stopAfter} turn/end=${JSON.stringify(reasons)} EscPrevented=${expandedEscPrevented}`,
  )
  // Limpeza determinística: Stop explícito do pai.
  await clickWhenStable(page, STOP)
  await parentIdle(page, 20000)

  await h.shot('01-expanded')
  h.check('expanded: tripwire limpo', tripwire.ok(), tripwire.detail())
}
