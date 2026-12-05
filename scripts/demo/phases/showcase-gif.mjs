/**
 * scripts/demo/phases/showcase-gif.mjs — gravação do GIF do README.
 *
 * Viewport 1440×780 em escala 1×, tema escuro, provedor falso em modo roteiro
 * (`BTW_E2E_DEMO`). Roteiro (~18 s): o agente-pai já está migrando o serviço de
 * pagamentos; o usuário digita `/btw …` no compositor, a resposta chega no
 * cartão enquanto o pai continua, vem um follow-up no campo do cartão, o pai
 * termina e o cartão se esconde: o transcript não tem rastro da conversa lateral.
 * Um cursor desenhado (`installCursor`) desliza até cada clique.
 *
 * Grava os quadros em `<OUT_DIR>/demo/gif/` (`frames.ffconcat` com as durações
 * reais) e o recorte da coluna da conversa em `<OUT_DIR>/demo/gif.json`; o
 * `scripts/demo/make-media.mjs` converte em GIF.
 *
 * @module demo/phases/showcase-gif
 */
import {
  btwState,
  installBtwTripwire,
  installStateTrail,
  openApp,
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
  columnClip,
  demoPage,
  glideTo,
  hideCard,
  hold,
  installCursor,
  scrollChatToEnd,
  scrollDownButton,
  startRecording,
  writeLayout,
} from '../lib/capture.mjs'
import { demoWorkspaceRoots, writeDemoWorkspace } from '../lib/workspace.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'showcase-gif', budgetMs: 300000 }

/** Viewport da gravação (o recorte final fica só com a coluna da conversa). */
const VIEWPORT = { width: 1440, height: 780 }

/**
 * Executa a fase `showcase-gif`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os quadros gravados.
 */
export default async function run(h) {
  const { page } = await demoPage(h, { ...VIEWPORT, scale: 1 })
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)
  for (const root of demoWorkspaceRoots(h.env)) writeDemoWorkspace(root)

  const parent = await sendParent(page, PROMPT)
  const working = await waitChatContains(page, 'green baseline', 30000)
  h.check('showcase-gif: o pai começou a tarefa', parent.ok && working, `attempts=${parent.attempts}`)

  const composer = page.locator(SEL.composer).first()
  const composerBox = await composer.boundingBox()
  if (composerBox === null) throw new Error('Erro: compositor sem caixa — Solução: confira o openApp da fase')
  await installCursor(page, { x: composerBox.x + composerBox.width / 2 + 150, y: composerBox.y - 170 })

  const recorder = await startRecording(h, page, 'gif')
  await hold(1100)

  // /btw digitado no compositor, em ritmo de gente.
  await glideTo(page, composer)
  await composer.click()
  await page.keyboard.type(`/btw ${QUESTIONS[0]}`, { delay: 38 })
  await hold(350)
  await page.keyboard.press('Enter')
  const first = await waitBtwState(page, 'done', 30000)
  h.check('showcase-gif: 1.ª pergunta respondida', first === 'done', `estado=${first}`)

  // Recorte: a coluna da conversa abaixo das abas (cartão e compositor alinhados nela).
  const column = await columnClip(page)
  writeLayout(h, 'gif', { viewport: VIEWPORT, crop: column })
  await hold(1700)

  // Follow-up no campo do próprio cartão.
  await glideTo(page, page.locator(SEL.tid('btw-followup')).first())
  await askFollowUp(page, QUESTIONS[1], 45)
  const threaded = await waitFor(async () => {
    const rows = await page.locator(SEL.tid('btw-thread-row')).count()
    return rows >= 2 && (await btwState(page)) === 'done'
  }, 30000, 100)
  h.check('showcase-gif: follow-up respondido', threaded !== false)
  await hold(1200)

  // O pai termina; escondido o cartão, o transcript não tem rastro lateral.
  const finished = await waitChatContains(page, 'exactly as before', 90000)
  h.check('showcase-gif: o pai concluiu a tarefa', finished)
  await hold(1500)
  await glideTo(page, page.locator(SEL.tid('btw-hide')).first())
  await hold(250)
  h.check('showcase-gif: cartão escondido no fim', await hideCard(page))
  await glideTo(page, { x: column.x + column.width / 2, y: column.y + 160 })
  await scrollChatToEnd(page, column)
  // Sem o cartão a conversa muda de altura e o DSH pode mostrar o botão de "ir
  // para o fim": o cursor clica nele, como alguém faria.
  const down = await scrollDownButton(page, column)
  if (down !== null) {
    await hold(300)
    await glideTo(page, down)
    await hold(200)
    await page.mouse.click(down.x, down.y)
    await hold(700)
    await glideTo(page, { x: column.x + column.width * 0.62, y: column.y + 220 })
  }
  await hold(1300)

  const result = await recorder.stop(2200)
  h.check('showcase-gif: quadros gravados', result.count > 30, `quadros=${result.count} duração=${result.seconds}s`)
  h.check('showcase-gif: tripwire limpo', tripwire.ok(), tripwire.detail())
}
