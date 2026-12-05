/**
 * scripts/demo/phases/showcase.mjs — prints do README (escala 2×, 1440×900).
 *
 * Roda com o provedor falso em modo roteiro (`BTW_E2E_DEMO`, ver
 * `scripts/demo/scenario.json`): o agente-pai migra um serviço de pagamentos
 * enquanto o `/btw` responde ao lado. Grava em `<OUT_DIR>/demo/`:
 *
 * - `hero`       janela inteira: pai trabalhando + cartão com a resposta;
 * - `thread`     cartão com o follow-up (fio de 2 trocas);
 * - `expanded`   janela inteira com o modo expandido aberto na barra lateral;
 * - `clean`      janela inteira com o pai concluído: o transcript não tem
 *                nenhuma pergunta lateral;
 * - `light`      cartão no tema claro;
 * - `promote`    cartão de uma pergunta que precisa de ferramentas;
 * - `promoted`   janela inteira depois do `Continue in a sub-agent`.
 *
 * Não é teste do produto (a suíte E2E cobre o comportamento): os checks só
 * garantem que cada print mostra o estado pretendido.
 *
 * @module demo/phases/showcase
 */
import {
  btwState,
  installBtwTripwire,
  installStateTrail,
  openApp,
  parentIdle,
  sendBtw,
  sendParent,
  waitBtwState,
  waitChatContains,
  waitFor,
} from '../../e2e/lib/btw-page.mjs'
import { SEL } from '../../e2e/lib/btw-sel.mjs'
import { PROMPT, QUESTIONS, askFollowUp, cardClip, demoPage, hold, snap } from '../lib/capture.mjs'
import { writeDemoWorkspace } from '../lib/workspace.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'showcase', budgetMs: 300000 }

/** `true` quando o DSH está pintando o tema escuro. */
async function darkTheme(page) {
  return page.evaluate(() => document.body?.hasAttribute('data-ds-dark-theme') === true)
}

/**
 * Executa a fase `showcase`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os prints gravados.
 */
export default async function run(h) {
  writeDemoWorkspace(h.env.E2E_WS)
  const { page } = await demoPage(h, { scale: 2 })
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- o pai começa a tarefa longa ----------------------------------------
  const parent = await sendParent(page, PROMPT)
  const working = await waitChatContains(page, 'green baseline', 30000)
  h.check('showcase: o pai começou a tarefa', parent.ok && working, `attempts=${parent.attempts}`)

  // --- pergunta lateral enquanto o pai trabalha ---------------------------
  await sendBtw(page, `/btw ${QUESTIONS[0]}`)
  const first = await waitBtwState(page, 'done', 30000)
  h.check('showcase: 1.ª pergunta respondida', first === 'done', `estado=${first}`)
  await hold(500)
  await snap(h, page, 'hero')

  // --- follow-up: o fio passa a ter 2 trocas ------------------------------
  await askFollowUp(page, QUESTIONS[1])
  const threaded = await waitFor(async () => {
    const rows = await page.locator(SEL.tid('btw-thread-row')).count()
    return rows >= 2 && (await btwState(page)) === 'done'
  }, 30000, 100)
  h.check('showcase: follow-up respondido', threaded !== false)
  await hold(400)
  await snap(h, page, 'thread', await cardClip(page, { margin: 24 }))

  // --- modo expandido na barra lateral ------------------------------------
  await page.locator(SEL.tid('btw-expand')).first().click()
  const expanded = await waitFor(async () => {
    const body = page.locator(SEL.expanded).first()
    return (await body.count()) > 0 && (await body.isVisible())
  }, 15000, 100)
  h.check('showcase: modo expandido aberto', expanded !== false)
  await hold(600)
  await snap(h, page, 'expanded')
  await page.locator(SEL.tid('btw-expanded-close')).first().click().catch(() => {})
  await waitFor(async () => (await page.locator(SEL.expanded).count()) === 0 || !(await page.locator(SEL.expanded).first().isVisible()), 10000, 100)

  // --- o pai termina sem nenhum rastro da conversa lateral ----------------
  const finished = await waitChatContains(page, 'exactly as before', 90000)
  await parentIdle(page)
  h.check('showcase: o pai concluiu a tarefa', finished)
  await hold(600)
  await snap(h, page, 'clean')

  // --- tema claro ---------------------------------------------------------
  await page.emulateMedia({ colorScheme: 'light' })
  const light = await waitFor(async () => !(await darkTheme(page)), 5000, 100)
  h.check('showcase: tema claro aplicado', light !== false)
  await hold(700)
  await snap(h, page, 'light', await cardClip(page, { margin: 24 }))
  await page.emulateMedia({ colorScheme: 'dark' })
  await waitFor(() => darkTheme(page), 5000, 100)
  await hold(500)

  // --- pergunta que precisa de ferramentas: promoção ----------------------
  await askFollowUp(page, QUESTIONS[2])
  const degraded = await waitBtwState(page, 'degraded', 30000)
  h.check('showcase: pergunta com ferramenta vira degraded', degraded === 'degraded', `estado=${degraded}`)
  await hold(500)
  await snap(h, page, 'promote', await cardClip(page, { margin: 24 }))

  await page.locator(SEL.tid('btw-promote')).first().click()
  const promoted = await waitFor(async () => (await page.locator('[data-btw-card][data-btw-promote="done"]').count()) > 0, 30000, 100)
  h.check('showcase: sub-agente criado', promoted !== false)
  const woke = await waitChatContains(page, 'follow-up commit', 120000)
  await parentIdle(page)
  h.check('showcase: o resultado do sub-agente voltou ao pai', woke)
  await hold(800)
  await snap(h, page, 'promoted')

  h.check('showcase: tripwire limpo', tripwire.ok(), tripwire.detail())
}
