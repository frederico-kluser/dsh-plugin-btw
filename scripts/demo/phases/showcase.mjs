/**
 * scripts/demo/phases/showcase.mjs — prints do README (escala 2×, 1440×900).
 *
 * Roda com o provedor falso em modo roteiro (`BTW_E2E_DEMO`, ver
 * `scripts/demo/scenario.json`): o agente-pai migra um serviço de pagamentos
 * enquanto o `/btw` responde ao lado. Grava em `<OUT_DIR>/demo/`:
 *
 * - `hero`       coluna da conversa: pai trabalhando + cartão com a resposta;
 * - `thread`     cartão com o follow-up (fio de 2 trocas);
 * - `light`      o mesmo cartão no tema claro;
 * - `clean`      coluna com o pai concluído e o cartão escondido: o transcript
 *                não tem nenhuma pergunta lateral;
 * - `promote`    cartão de uma pergunta que precisa de ferramentas;
 * - `promoted`   coluna com o resultado do sub-agente de volta ao fio principal;
 * - `expanded`   modo expandido encaixado na barra lateral direita, com um
 *                resumo da migração, na janela inteira (o cartão do dock, que
 *                repete a mesma troca, fica escondido).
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
import {
  PROMPT,
  QUESTIONS,
  askFollowUp,
  cardClip,
  columnClip,
  demoPage,
  hideCard,
  hold,
  reopenCard,
  scrollChatToEnd,
  scrollDownButton,
  snap,
} from '../lib/capture.mjs'
import { demoWorkspaceRoots, writeDemoWorkspace } from '../lib/workspace.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'showcase', budgetMs: 300000 }

/** `true` quando o DSH está pintando o tema escuro. */
async function darkTheme(page) {
  return page.evaluate(() => document.body?.hasAttribute('data-ds-dark-theme') === true)
}

/** `true` quando o corpo expandido está visível. */
async function expandedVisible(page) {
  const body = page.locator(SEL.expanded).first()
  return (await body.count()) > 0 && (await body.isVisible())
}

/**
 * Clica no botão redondo de "ir para o fim" do DSH, se ele estiver na tela.
 * @param {object} page - página da demo.
 * @param {{ x: number, width: number }} column - recorte da coluna.
 * @returns {Promise<void>} resolve com o clique assentado.
 */
async function settleChatEnd(page, column) {
  const down = await scrollDownButton(page, column)
  if (down === null) return
  await page.mouse.click(down.x, down.y)
  await hold(700)
}

/**
 * Estado observável do botão `btw-expand` e do corpo expandido (diagnóstico).
 * @param {object} page - página da demo.
 * @returns {Promise<object>} o retrato.
 */
async function expandedProbe(page) {
  return page.evaluate(() => {
    const button = document.querySelector('[data-testid="btw-expand"]')
    const body = document.querySelector('[data-btw-expanded]')
    return {
      ariaExpanded: button?.getAttribute('aria-expanded') ?? null,
      bodyInDom: body !== null,
      bodyRect: body === null ? null : (({ x, y, width, height }) => ({ x, y, width, height }))(body.getBoundingClientRect()),
      selectedTabs: [...document.querySelectorAll('[role="tab"][aria-selected="true"]')].map((node) => (node.textContent ?? '').trim().slice(0, 40)),
      dialogs: document.querySelectorAll('[role="dialog"]').length,
      approvals: [...document.querySelectorAll('button')].filter((node) => /^(Approve|Allow|Deny|Reject)/u.test((node.textContent ?? '').trim())).length,
    }
  })
}

/**
 * Abre o modo expandido com UM clique em `btw-expand` (o driver só recusa
 * com pendência na sessão ou com a sessão fora da coluna).
 * @param {object} page - página da demo.
 * @returns {Promise<{ ok: boolean, detail: string }>} se abriu e o diagnóstico.
 */
async function openExpanded(page) {
  await page.locator(SEL.tid('btw-expand')).first().click()
  if (await waitFor(() => expandedVisible(page), 8000, 100)) return { ok: true, detail: '1 clique' }
  return { ok: false, detail: JSON.stringify(await expandedProbe(page)) }
}

/**
 * Executa a fase `showcase`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os prints gravados.
 */
export default async function run(h) {
  const { page } = await demoPage(h, { scale: 2 })
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)
  for (const root of demoWorkspaceRoots(h.env)) writeDemoWorkspace(root)

  // --- o pai começa a tarefa longa ----------------------------------------
  const parent = await sendParent(page, PROMPT)
  const working = await waitChatContains(page, 'green baseline', 30000)
  h.check('showcase: o pai começou a tarefa', parent.ok && working, `attempts=${parent.attempts}`)

  // --- pergunta lateral enquanto o pai trabalha ---------------------------
  await sendBtw(page, `/btw ${QUESTIONS[0]}`)
  const first = await waitBtwState(page, 'done', 30000)
  h.check('showcase: 1.ª pergunta respondida', first === 'done', `estado=${first}`)
  const column = await columnClip(page)
  await hold(500)
  await snap(h, page, 'hero', column)

  // --- follow-up: o fio passa a ter 2 trocas ------------------------------
  await askFollowUp(page, QUESTIONS[1])
  const threaded = await waitFor(async () => {
    const rows = await page.locator(SEL.tid('btw-thread-row')).count()
    return rows >= 2 && (await btwState(page)) === 'done'
  }, 30000, 100)
  h.check('showcase: follow-up respondido', threaded !== false)
  await hold(400)
  await snap(h, page, 'thread', await cardClip(page, { margin: 24 }))

  // --- tema claro ---------------------------------------------------------
  await page.emulateMedia({ colorScheme: 'light' })
  const light = await waitFor(async () => !(await darkTheme(page)), 5000, 100)
  h.check('showcase: tema claro aplicado', light !== false)
  await hold(700)
  await snap(h, page, 'light', await cardClip(page, { margin: 24 }))
  await page.emulateMedia({ colorScheme: 'dark' })
  await waitFor(() => darkTheme(page), 5000, 100)
  await hold(500)

  // --- o pai termina; sem o cartão, o transcript não tem rastro lateral ---
  const finished = await waitChatContains(page, 'exactly as before', 90000)
  await parentIdle(page)
  h.check('showcase: o pai concluiu a tarefa', finished)
  h.check('showcase: cartão escondido para o print limpo', await hideCard(page))
  await scrollChatToEnd(page, column)
  await settleChatEnd(page, column)
  h.check('showcase: sem o botão de ir para o fim', (await scrollDownButton(page, column)) === null)
  await snap(h, page, 'clean', column)

  // --- `/btw` sem pergunta reabre o fio; pergunta que precisa de ferramentas
  h.check('showcase: /btw reabriu o fio', await reopenCard(page))
  await askFollowUp(page, QUESTIONS[2])
  const degraded = await waitBtwState(page, 'degraded', 30000)
  h.check('showcase: pergunta com ferramenta vira degraded', degraded === 'degraded', `estado=${degraded}`)
  await hold(500)
  await snap(h, page, 'promote', await cardClip(page, { margin: 24 }))

  // --- promoção: o resultado do sub-agente volta ao fio principal ---------
  await page.locator(SEL.tid('btw-promote')).first().click()
  const promoted = await waitFor(async () => (await page.locator('[data-btw-card][data-btw-promote="done"]').count()) > 0, 30000, 100)
  h.check('showcase: sub-agente criado', promoted !== false)
  const woke = await waitChatContains(page, 'follow-up commit', 120000)
  await parentIdle(page)
  h.check('showcase: o resultado do sub-agente voltou ao pai', woke)
  h.check('showcase: cartão escondido para o print promoted', await hideCard(page))
  await scrollChatToEnd(page, column)
  await settleChatEnd(page, column)
  h.check('showcase: sem o botão de ir para o fim', (await scrollDownButton(page, column)) === null)
  await hold(300)
  await snap(h, page, 'promoted', column)

  // --- modo expandido encaixado na barra lateral direita (por último: muda o layout)
  h.check('showcase: /btw reabriu o fio para o expandido', await reopenCard(page))
  await askFollowUp(page, QUESTIONS[3])
  const summary = await waitBtwState(page, 'done', 30000)
  h.check('showcase: resumo da migração respondido', summary === 'done', `estado=${summary}`)
  const expanded = await openExpanded(page)
  h.check('showcase: modo expandido aberto no 1.º clique', expanded.ok, expanded.detail)
  const dock = page.getByRole('button', { name: 'Send back to the sidebar' })
  if ((await dock.count()) > 0) {
    await dock.first().click()
    await waitFor(() => expandedVisible(page), 10000, 100)
  }
  // O cartão do dock repete a troca do painel: escondido (o expandido não
  // depende dele), o print mostra a conversa de um lado e o painel do outro.
  const docked = await columnClip(page)
  h.check('showcase: cartão do dock escondido com o expandido aberto', await hideCard(page))
  h.check('showcase: o expandido continua aberto sem o cartão', await expandedVisible(page))
  await settleChatEnd(page, docked)
  h.check('showcase: sem o botão de ir para o fim', (await scrollDownButton(page, docked)) === null)
  await hold(500)
  // Sem recorte = janela inteira (1440×900 a 2×): a conversa aparece por inteiro.
  await snap(h, page, 'expanded')

  h.check('showcase: tripwire limpo', tripwire.ok(), tripwire.detail())
}
