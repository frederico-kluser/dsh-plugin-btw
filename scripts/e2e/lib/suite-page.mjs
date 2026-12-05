/**
 * scripts/e2e/lib/suite-page.mjs — gestos e retratos comuns das fases da F5.
 *
 * Fica FORA das libs da F2-08 (que não podem mudar de contrato) e concentra o
 * que as 12 fases novas repetem: o retrato do cartão/fio, o foco LOCAL do
 * cartão (o `Escape` e os atalhos `c`/`x`/`f` só valem com o foco dentro da
 * raiz `[data-btw-card]`), o caminho do `/btw` vazio (chip) e as contagens de
 * pedidos no log do mock.
 *
 * Todas as esperas são por CONDIÇÃO com teto (`waitFor` da lib da F2-08) —
 * nunca um prazo fixo.
 *
 * @module suite-page
 */

import { lastUserTextHas, parentRequests, readMockLog, settled, sideRequests } from './btw-mock.mjs'
import { clickWhenStable, draftOf, waitFor } from './btw-page.mjs'
import { SEL } from './btw-sel.mjs'

/** Teto padrão das esperas de UI da suíte (s). */
const UI_TIMEOUT = 15000

/**
 * Retrato do cartão: montado, visível, estado/atributos e textos.
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<{ count: number, visible: boolean, state: string | null,
 *   session: string | null, promote: string | null, answer: string, question: string,
 *   live: string, rows: number, focusedRow: string | null }>} o retrato.
 */
export async function cardShape(page) {
  const count = await page.locator(SEL.card).count()
  if (count === 0) {
    return {
      count,
      visible: false,
      state: null,
      session: null,
      promote: null,
      answer: '',
      question: '',
      live: '',
      rows: 0,
      focusedRow: null,
    }
  }
  const card = page.locator(SEL.card).first()
  const shape = {
    count,
    visible: await card.isVisible().catch(() => false),
    state: await card.getAttribute('data-btw-state').catch(() => null),
    session: await card.getAttribute('data-btw-session').catch(() => null),
    promote: await card.getAttribute('data-btw-promote').catch(() => null),
    answer: await answerText(page),
    question: await questionText(page),
    live: await liveText(page),
    rows: await page.locator(SEL.tid('btw-thread-row')).count(),
    focusedRow: await page
      .locator(`${SEL.tid('btw-thread-row')}[data-btw-focused="true"]`)
      .first()
      .getAttribute('data-btw-exchange-id')
      .catch(() => null),
  }
  return shape
}

/**
 * Texto de `btw-answer` (vazio se ausente).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<string>} o texto.
 */
export async function answerText(page) {
  return page.locator(SEL.tid('btw-answer')).first().innerText().catch(() => '')
}

/**
 * Texto de `btw-question` (vazio se ausente).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<string>} o texto.
 */
export async function questionText(page) {
  return page.locator(SEL.tid('btw-question')).first().innerText().catch(() => '')
}

/**
 * Texto de `btw-live` (anúncio `aria-live` de cópia/inserção/confirmação).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<string>} o texto.
 */
export async function liveText(page) {
  return page.locator(SEL.tid('btw-live')).first().innerText().catch(() => '')
}

/**
 * `data-open` do bloco de raciocínio (`'true'`/`'false'`/`null` sem o bloco).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<string | null>} o atributo.
 */
export async function reasoningOpen(page) {
  const count = await page.locator(SEL.tid('btw-reasoning')).count()
  if (count === 0) return null
  return page.locator(SEL.tid('btw-reasoning')).first().getAttribute('data-open').catch(() => null)
}

/**
 * Expande o raciocínio pelo BOTÃO do contrato (idempotente: só clica quando
 * está recolhido) e espera o corpo aparecer.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {number} [ms] - teto.
 * @returns {Promise<boolean>} `true` quando o raciocínio está aberto.
 */
export async function expandReasoning(page, ms = UI_TIMEOUT) {
  if ((await reasoningOpen(page)) === 'true') return true
  if ((await page.locator(SEL.tid('btw-reasoning-toggle')).count()) === 0) return false
  await clickWhenStable(page, SEL.tid('btw-reasoning-toggle'))
  return Boolean(await waitFor(async () => (await reasoningOpen(page)) === 'true', ms, 100))
}

/**
 * `true` quando o `document.activeElement` é o compositor do DSH.
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<boolean>} a condição.
 */
export async function composerFocused(page) {
  return page.evaluate(
    () => document.activeElement instanceof Element
      && document.activeElement.matches('[data-composer-input]'),
  )
}

/**
 * `true` quando o compositor está DENTRO do cartão (NUNCA deve estar: o
 * compositor é do DSH, o cartão vive no dock).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<boolean>} a condição.
 */
export async function cardContainsComposer(page) {
  return page.evaluate(() => {
    const card = document.querySelector('[data-btw-card]')
    const composer = document.querySelector('[data-composer-input]')
    return card !== null && composer !== null && card.contains(composer)
  })
}

/**
 * Nº de `[role="dialog"]`/`[aria-modal="true"]` na página (o `/btw` nunca é
 * camada modal — R16/N6).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<number>} a contagem.
 */
export async function modalCount(page) {
  return page.evaluate(
    () => document.querySelectorAll('[role="dialog"], [aria-modal="true"]').length,
  )
}

/**
 * Nº de camadas MODAIS que contêm a superfície do `/btw` (`[data-btw-card]` ou
 * `[data-btw-expanded]`): o plugin NUNCA vira camada modal (R16/N6). Diálogos do
 * PRÓPRIO shell (ex.: a gaveta "Workspaces" em viewport estreita) não contam.
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<number>} a contagem.
 */
export async function btwModalCount(page) {
  return page.evaluate(() => {
    const nodes = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"]')]
    return nodes.filter((node) => node.querySelector('[data-btw-card], [data-btw-expanded]') !== null).length
  })
}

/**
 * Nº total de camadas `role=dialog`/`aria-modal` na página (inclui as do shell;
 * evidência acessória do layout estreito).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<number>} a contagem.
 */
export async function shellDialogCount(page) {
  return page.evaluate(() => document.querySelectorAll('[role="dialog"], [aria-modal="true"]').length)
}

/**
 * Foca o cartão com o gesto do contrato: clique real em `btw-answer` e, se o
 * alvo não receber foco (é um `div`), `focus()` na raiz `tabIndex=-1`.
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<boolean>} `true` quando o foco está dentro do cartão.
 */
export async function focusCard(page) {
  if ((await page.locator(SEL.tid('btw-answer')).count()) > 0) {
    await clickWhenStable(page, SEL.tid('btw-answer'))
  }
  const inside = await page.evaluate(() => {
    const active = document.activeElement
    const card = document.querySelector('[data-btw-card]')
    return active !== null && card !== null && (active === card || card.contains(active))
  })
  if (inside) return true
  return page.locator(SEL.card).first().focus().then(() => true, () => false)
}

/**
 * Pressiona uma tecla com o foco no CARTÃO (atalhos `c`/`x`/`f`/`Escape`).
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {string} key - tecla do Playwright (`c`, `x`, `f`, `Escape`, …).
 * @returns {Promise<void>} resolve depois da tecla.
 */
export async function pressInCard(page, key) {
  await focusCard(page)
  await page.keyboard.press(key)
}

/**
 * Rascunho atual do compositor (texto + chip + contenteditable).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<{ editable: string | null, text: string, command: string | null }>} o rascunho.
 */
export async function composerDraft(page) {
  return draftOf(page)
}

/**
 * Abre o `/btw` VAZIO pelo caminho do CHIP (`/btw` + Espaço + Enter), que
 * reabre a última troca sem pedido novo ao Host.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {{ paste?: boolean }} [options] - modo de digitação (repassado).
 * @returns {Promise<void>} resolve depois do Enter (o chamador espera o cartão).
 */
export async function sendEmptyBtw(page, options = {}) {
  const input = page.locator(SEL.composer).first()
  await waitFor(async () => (await input.getAttribute('contenteditable')) === 'true', 30000, 100)
  await input.focus()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.press('Backspace')
  if (options.paste === true) await page.keyboard.insertText('/btw')
  else await page.keyboard.type('/btw')
  await page.keyboard.press('Space')
  await page.keyboard.press('Enter')
}

/**
 * Abre o `/btw` vazio e espera o cartão montar (uma troca reaberta ou o cartão
 * vazio); devolve o retrato quando ele existir.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {number} [ms] - teto.
 * @returns {Promise<{ count: number, visible: boolean, state: string | null,
 *   session: string | null, promote: string | null, answer: string, question: string,
 *   live: string, rows: number, focusedRow: string | null }>} o retrato.
 */
export async function reopenEmpty(page, ms = UI_TIMEOUT) {
  await sendEmptyBtw(page)
  await waitFor(async () => (await page.locator(SEL.card).count()) === 1, ms, 100)
  return cardShape(page)
}

/**
 * Espera a contagem de pedidos do mock (pai ou lateral) parar de crescer e todo
 * pedido ter `finished`/`aborted` — o marco usado antes de qualquer `sha256`.
 * @param {() => { event: string, [key: string]: unknown }[]} readLog - leitor do log.
 * @param {number} [ms] - teto.
 * @returns {Promise<boolean>} `true` se estabilizou.
 */
export async function waitSettled(readLog, ms = 20000) {
  return Boolean(await waitFor(() => settled(readLog()), ms, 100))
}

/**
 * Pedidos laterais cujo último user message contém `token`.
 * @param {() => { event: string, [key: string]: unknown }[]} readLog - leitor do log.
 * @param {string} token - token único da pergunta (`E2E_Q_…`).
 * @returns {{ event: string, n: number, [key: string]: unknown }[]} os pedidos.
 */
export function sidesWithToken(readLog, token) {
  return sideRequests(readLog()).filter((request) => lastUserTextHas(request, token))
}

/**
 * Nº de pedidos do PAI no log do mock (mensagens novas ao agente).
 * @param {() => { event: string, [key: string]: unknown }[]} readLog - leitor do log.
 * @returns {number} a contagem.
 */
export function parentRequestCount(readLog) {
  return parentRequests(readLog()).length
}

/** Reexporta o leitor do mock (as fases usam um só import). */
export { readMockLog }

/** Reexporta os leitores de página da F2-08 mais usados pelas fases novas. */
export {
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
  draftOf,
} from './btw-page.mjs'
