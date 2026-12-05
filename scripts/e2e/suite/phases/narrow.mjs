/**
 * scripts/e2e/suite/phases/narrow.mjs — fase `narrow` da suíte F5 (lane B).
 *
 * Prova o viewport ESTREITO (N6/R2) em duas larguras:
 *
 * - **na2** 390×844: `/btw E2E_Q_NA1` ⇒ `done`; a página NÃO rola na
 *   horizontal (`scrollWidth ≤ innerWidth + 1`), o cartão cabe no viewport e o
 *   compositor segue visível e editável; screenshot;
 * - **na3** ADR-07 ramo A: se `btw-expand` existir, o expandido em largura
 *   estreita cabe no viewport, mostra o MESMO texto, é fechável por
 *   `btw-expanded-close` e não vira camada modal (`role=dialog`/`aria-modal`);
 *   sem `btw-expand`, o check registra `N/A` e passa (regra do ROADMAP);
 * - **na4** 1280×800: mesma verificação de layout e compositor; screenshot;
 * - **r2** JSONL do pai idêntico ao `S0`, 0 `E2E_Q_*`, 0 `command/*`.
 *
 * @module suite/phases/narrow
 */

import { countSessions, resolveSessionLog, stableLog } from '../../lib/btw-log.mjs'
import { settled } from '../../lib/btw-mock.mjs'
import {
  clickWhenStable,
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
  waitFor,
} from '../../lib/btw-page.mjs'
import { answerText, btwModalCount, cardShape, shellDialogCount } from '../../lib/suite-page.mjs'
import { SEL } from '../../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'narrow', budgetMs: 60000, covers: ['N6', 'R2'] }

/** Pergunta única da fase (nunca pode aparecer no log do pai). */
const Q1 = 'E2E_Q_NA1'
/** Viewport estreito do ROADMAP (390×844) e a largura de controle. */
const NARROW = { width: 390, height: 844 }
const WIDE = { width: 1280, height: 800 }

/**
 * Mede o layout: rolagem horizontal, caixa do cartão, compositor.
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<{ innerWidth: number, scrollWidth: number, card: object | null,
 *   composerVisible: boolean, composerEditable: boolean }>} o retrato.
 */
async function layoutOf(page) {
  return page.evaluate(() => {
    const card = document.querySelector('[data-btw-card]')
    const composer = document.querySelector('[data-composer-input]')
    const box = card === null ? null : card.getBoundingClientRect()
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      card: box === null ? null : { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom },
      composerVisible: composer !== null && composer.getBoundingClientRect().height > 0,
      composerEditable: composer !== null && composer.getAttribute('contenteditable') === 'true',
    }
  })
}

/**
 * `true` quando a caixa cabe no viewport (tolerância de 1 px).
 * @param {{ x: number, y: number, right: number, bottom: number } | null} box - a caixa.
 * @param {number} width - largura do viewport.
 * @param {number} height - altura do viewport.
 * @returns {boolean} a condição.
 */
function boxFits(box, width, height) {
  if (box === null) return false
  return box.x >= -1 && box.y >= -1 && box.right <= width + 1 && box.bottom <= height + 1 && box.width > 0 && box.height > 0
}

/**
 * Executa a fase `narrow`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- preparo ---------------------------------------------------------
  h.trace('narrow:preparo')
  const parent = await sendParent(page, 'E2E: turno do pai (narrow)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('narrow/na1: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)
  await h.waitForMock((log) => settled(log), 20000)
  const entry = await waitFor(() => resolveSessionLog(env.E2E_SESSIONS_DIR, sessionIdOf(page) ?? ''), 15000, 100)
  if (entry === false) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)

  // --- na2: 390×844 ----------------------------------------------------
  h.trace('narrow:na2 390x844')
  await page.setViewportSize(NARROW)
  await sendBtw(page, `/btw ${Q1}`)
  const done = await waitBtwState(page, 'done', 20000)
  const narrow = await layoutOf(page)
  const noHScrollNarrow = narrow.scrollWidth <= narrow.innerWidth + 1
  h.check(
    'narrow/na2: 390×844 sem rolagem horizontal, cartão cabe e compositor visível/editável',
    done === 'done' && noHScrollNarrow && boxFits(narrow.card, narrow.innerWidth, narrow.innerHeight)
      && narrow.composerVisible && narrow.composerEditable,
    `estado=${done} scroll=${narrow.scrollWidth}≤${narrow.innerWidth + 1} caixa=${JSON.stringify(narrow.card)}`
      + ` compositor=${narrow.composerVisible}/${narrow.composerEditable}`,
  )

  // --- na3: expandido em largura estreita (se existir) -----------------
  h.trace('narrow:na3 expandido')
  const expandCount = await page.locator(SEL.tid('btw-expand')).count()
  if (expandCount === 0) {
    h.check('narrow/na3: N/A — o cliente não oferece btw-expand (ADR-07 ramo "só o dock")', true, 'N/A')
  } else {
    const cardText = (await answerText(page)).trim()
    await clickWhenStable(page, SEL.tid('btw-expand'))
    const expandedVisible = await waitFor(async () => {
      const count = await page.locator(SEL.expanded).count()
      if (count === 0) return false
      return page.locator(SEL.expanded).first().isVisible().catch(() => false)
    }, 10000, 100)
    const expandedShape = await page.evaluate(() => {
      const node = document.querySelector('[data-btw-expanded]')
      if (node === null) return null
      const box = node.getBoundingClientRect()
      return {
        x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        text: (node.innerText ?? '').slice(0, 400),
      }
    })
    const closeCount = await page.locator(SEL.tid('btw-expanded-close')).count()
    const dialogs = await btwModalCount(page)
    const shellDialogs = await shellDialogCount(page)
    const fits = expandedShape !== null && boxFits(expandedShape, expandedShape.innerWidth, expandedShape.innerHeight)
    const sameText = expandedShape !== null && expandedShape.text.includes(cardText.slice(0, 40))
    let closed = false
    if (closeCount > 0) {
      await clickWhenStable(page, SEL.tid('btw-expanded-close'))
      closed = Boolean(await waitFor(async () => {
        const count = await page.locator(SEL.expanded).count()
        if (count === 0) return true
        return !(await page.locator(SEL.expanded).first().isVisible().catch(() => false))
      }, 10000, 100))
    }
    h.check(
      'narrow/na3: expandido em 390 px cabe no viewport, mesmo texto, sem modal e fecha por btw-expanded-close',
      Boolean(expandedVisible) && fits && sameText && dialogs === 0 && closed,
      `visível=${Boolean(expandedVisible)} caixa=${JSON.stringify(expandedShape && { w: expandedShape.width, h: expandedShape.height, iw: expandedShape.innerWidth, ih: expandedShape.innerHeight })}`
        + ` mesmoTexto=${sameText} btwModais=${dialogs} dialogsDoShell=${shellDialogs} fechado=${closed}`,
    )
    await h.shot('01-narrow-expanded')
  }

  // --- na4: 1280×800 ---------------------------------------------------
  h.trace('narrow:na4 1280x800')
  await page.setViewportSize(WIDE)
  const wide = await waitFor(async () => {
    const shape = await layoutOf(page)
    return shape.innerWidth === WIDE.width && shape.scrollWidth <= shape.innerWidth + 1 ? shape : false
  }, 10000, 100)
  const shape = wide === false ? await layoutOf(page) : wide
  const card = await cardShape(page)
  h.check(
    'narrow/na4: 1280×800 sem rolagem horizontal, cartão cabe e compositor visível/editável',
    wide !== false && boxFits(shape.card, shape.innerWidth, shape.innerHeight)
      && shape.composerVisible && shape.composerEditable && card.count === 1 && card.rows === 1,
    `scroll=${shape.scrollWidth}≤${shape.innerWidth + 1} caixa=${JSON.stringify(shape.card)} linhas=${card.rows}`
      + ` compositor=${shape.composerVisible}/${shape.composerEditable}`,
  )

  // --- screenshots das duas larguras -----------------------------------
  await page.setViewportSize(NARROW)
  await h.shot('02-narrow')
  await page.setViewportSize(WIDE)
  await h.shot('03-wide')

  // --- r2 ---------------------------------------------------------------
  h.trace('narrow:r2')
  await h.waitForMock((log) => settled(log), 20000)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const occurrences = s1.text.split(Q1).length - 1
  const commandEvents = s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  h.check(
    'narrow/r2: JSONL do pai idêntico ao S0, 0 E2E_Q_* e 0 command/*',
    s1.sha256 === s0.sha256 && occurrences === 0 && commandEvents === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences} command=${commandEvents}`,
  )

  h.check('narrow/tripwire: sem pageErrors nem bootWarnings', tripwire.ok(), tripwire.detail())
}
