/**
 * scripts/e2e/phases/reload.mjs — fase `reload` do E2E de browser.
 *
 * Prova o ciclo de vida do `/btw` ATRAVÉS de um reload da página:
 *
 * - **RL1** depois de um `/btw` `done`, `page.reload()` ⇒ o cartão NÃO está
 *   montado (sem estado fantasma), o compositor volta operante e `/btw` vazio
 *   produz um cartão OCIOSO (`btw.card.empty`) **ou** reabre a última troca se o
 *   Host guardar o fio (F3-01 integrada) — o ramo observado fica registrado;
 *   um `/btw` novo depois do reload termina em `done`;
 * - **RL2** `/btw E2E_SLOW` em `streaming` + `page.reload()` ⇒ o fechamento do
 *   WebSocket aborta os streams do mux no Host: o mock registra `aborted` do
 *   lateral em ≤ 5000 ms (senão FAIL com o risco registrado — stream preso até
 *   o watchdog), o JSONL do pai continua IDÊNTICO e o cartão não está montado.
 *
 * O tripwire tolera SÓ `connection lost` depois de cada reload intencional
 * (`acknowledgeReload()`); qualquer outro aviso reprova.
 *
 * @module phases/reload
 */

import { countSessions, resolveSessionLog, stableLog } from '../lib/btw-log.mjs'
import { englishText } from '../lib/btw-locale.mjs'
import {
  composerEditable,
  dismissBootNotice,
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
  waitFor,
} from '../lib/btw-page.mjs'
import { abortedOf, lastUserTextHas, settled, sideRequests, terminalOf } from '../lib/btw-mock.mjs'
import { SEL } from '../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'reload', budgetMs: 90000 }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_RL1'
const Q2 = 'E2E_Q_RL2'
const Q3 = 'E2E_Q_RL3'

/** Texto de `btw-answer` (vazio se o cartão não está montado). */
async function answerText(page) {
  return page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
}

/**
 * Recarrega a página e espera a shell + o compositor voltarem (com tolerância
 * documentada ao aviso `connection lost`).
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {object} tripwire - tripwire da fase.
 * @param {number} [ms] - teto.
 * @returns {Promise<boolean>} `true` quando o compositor está editável.
 */
async function reloadAndWait(page, tripwire, ms = 45000) {
  tripwire.acknowledgeReload()
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
  return waitAfterReload(page, ms)
}

/**
 * Espera a shell + o compositor voltarem DEPOIS de um reload já disparado.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {number} [ms] - teto.
 * @returns {Promise<boolean>} `true` quando o compositor está editável.
 */
async function waitAfterReload(page, ms = 45000) {
  const shell = await waitFor(
    async () => (await page.evaluate(() => (document.body?.innerText ?? '').length)) > 20,
    ms,
    250,
  )
  if (!shell) return false
  // O aviso de primeiro boot pode reaparecer no reload: dispensa por condição.
  await dismissBootNotice(page, 15000).catch(() => {})
  return Boolean(await waitFor(() => composerEditable(page), ms, 250))
}

/**
 * `/btw` vazio pelo caminho do CHIP (`/btw` + Espaço + Enter) e o resultado.
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<{ visible: boolean, state: string | null, answer: string, question: string }>}
 *   o retrato depois da tentativa.
 */
async function reopenEmpty(page) {
  const input = page.locator(SEL.composer).first()
  await waitFor(async () => (await input.getAttribute('contenteditable')) === 'true', 30000, 100)
  await input.focus()
  await page.keyboard.type('/btw')
  await page.keyboard.press('Space')
  await page.keyboard.press('Enter')
  const visible = Boolean(await waitFor(async () => (await page.locator(SEL.card).count()) === 1, 10000, 50))
  const state = await page.locator(SEL.card).getAttribute('data-btw-state').catch(() => null)
  const answer = await answerText(page)
  const question = await page.locator(SEL.tid('btw-question')).innerText().catch(() => '')
  const draft = await draftOf(page)
  return { visible, state, answer, question, draft }
}

/**
 * Executa a fase `reload`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- pré-requisito: turno do pai + /btw done --------------------------
  h.trace('reload: turno do pai')
  const parent = await sendParent(page, 'E2E: turno do pai (reload)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('reload: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)

  await h.waitForMock((log) => settled(log), 20000)
  const entry = resolveSessionLog(env.E2E_SESSIONS_DIR, await sessionIdOf(page))
  if (entry === undefined) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)
  h.trace('reload:/btw inicial')
  await sendBtw(page, `/btw ${Q1}`)
  const done = await waitBtwState(page, 'done', 20000)
  const answer1 = await answerText(page)
  h.check(
    'reload: RL1 /btw inicial em done',
    done === 'done' && answer1.includes('BTW-ANSWER-'),
    `estado=${done} resposta=${JSON.stringify(answer1.slice(0, 40))}`,
  )

  // --- RL1: reload ⇒ sem cartão, compositor operante --------------------
  h.trace('reload:RL1 reload')
  const sessionBefore = await sessionIdOf(page)
  const reloaded = await reloadAndWait(page, tripwire)
  const cardAfterReload = await waitFor(async () => (await page.locator(SEL.card).count()) === 0, 10000, 100)
  const composerReady = await composerEditable(page)
  h.check(
    'reload: RL1 reload sem cartão fantasma e compositor operante',
    reloaded && Boolean(cardAfterReload) && composerReady,
    `reload=${reloaded} cartãoAusente=${Boolean(cardAfterReload)} compositor=${composerReady}`,
  )

  // `/btw` vazio: cartão ocioso OU reabertura da última troca (F3-01).
  h.trace('reload:RL1 /btw vazio')
  const emptyText = englishText('btw.card.empty')
  const reopened = await reopenEmpty(page)
  // A hidratação do fio do Host (F3-01) é ASSÍNCRONA: o cartão fica visível
  // ocioso antes de `status`+`list` responderem. Espera o texto da troca
  // anterior chegar (se o Host guardar o fio) antes de decidir o ramo.
  const hydrated = Boolean(await waitFor(async () => {
    const current = await answerText(page)
    return current === answer1 && answer1.length > 0
  }, 8000, 100))
  const questionAfter = await page.locator(SEL.tid('btw-question')).innerText().catch(() => '')
  const answerAfter = await answerText(page)
  const outcome = reopened.visible
    ? (hydrated ? 'reopened' : (questionAfter.includes(emptyText) ? 'empty' : 'other'))
    : 'none'
  h.check(
    'reload: RL1 /btw vazio ⇒ cartão ocioso ou última troca reaberta (ramo registrado)',
    outcome === 'empty' || outcome === 'reopened',
    `ramo=${outcome} estado=${reopened.state} hidratado=${hydrated} resposta=${JSON.stringify(answerAfter.slice(0, 40))} pergunta=${JSON.stringify(questionAfter.slice(0, 80))}`,
  )

  // --- RL1b: /btw novo depois do reload ⇒ done --------------------------
  h.trace('reload:RL1b /btw novo')
  // Garante histórico do pai na sessão em tela (um reload pode voltar ao hero).
  const parent2 = await sendParent(page, 'E2E: turno depois do reload')
  await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  await h.waitForMock((log) => settled(log), 20000)
  await sendBtw(page, `/btw ${Q2}`)
  const done2 = await waitBtwState(page, 'done', 20000)
  const answer2 = await answerText(page)
  h.check(
    'reload: RL1b /btw novo depois do reload termina em done (sem estado fantasma)',
    parent2.ok && done2 === 'done' && answer2.includes('BTW-ANSWER-') && answer2 !== answer1,
    `estado=${done2} novaResposta=${answer2 !== answer1} sessãoAntes=${sessionBefore !== null}`,
  )
  await h.waitForMock((log) => settled(log), 20000)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)

  // --- RL2: reload durante streaming (contrato ADR-02 (b)) ---------------
  // A spec da F2-09 foi escrita para o transporte (a) ("o fechamento do
  // WebSocket aborta o stream"), mas o ADR-02 ACEITO é (b): `start` unário +
  // `watch` em stream + `cancel`. O `watch` é abortado pelo reload (fim do
  // WebSocket) e a TROCA continua no Host — o buffer é retomável e a parada
  // explícita é o unário `cancel` (src/host/remote.ts:24-31). Oráculo correto:
  // (a) cartão ausente, (b) troca NÃO abortada e termina sozinha sem prender o
  // slot até o watchdog, (c) resultado retomável por `/btw` vazio (hydrate do
  // fio do Host), (d) R2 preservado.
  h.trace('reload:RL2 streaming + reload')
  await sendBtw(page, `/btw E2E_SLOW ${Q3}`)
  const streaming = await waitBtwState(page, 'streaming', 10000)
  const sides = sideRequests(h.readMockLog())
  const side = sides.filter((request) => lastUserTextHas(request, Q3)).pop()
  if (streaming !== 'streaming' || side === undefined) {
    throw new Error(`Erro: pedido lateral de ${Q3} não entrou em streaming — Solução: confira o log do mock no relatório`)
  }
  tripwire.acknowledgeReload()
  const reloadAt = Date.now()
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
  const reloaded2 = await waitAfterReload(page)
  const cardAbsent = Boolean(await waitFor(async () => (await page.locator(SEL.card).count()) === 0, 10000, 100))
  const terminalFound = await waitFor(() => {
    const terminal = terminalOf(h.readMockLog(), side.n)
    return terminal !== null && terminal.event === 'finished' ? terminal : false
  }, 25000, 100)
  const terminalMs = Date.now() - reloadAt
  const terminal = terminalFound === false ? null : /** @type {{ event: string, finish?: string }} */ (terminalFound)
  const abortedSide = Boolean(abortedOf(h.readMockLog(), side.n, 'btw'))
  h.check(
    "reload: RL2′ reload NÃO cancela a troca: exchange termina sozinho no Host (ADR-02 (b))",
    reloaded2 && cardAbsent && terminal !== null && terminal.finish === 'stop' && !abortedSide,
    `reload=${reloaded2} cartãoAusente=${cardAbsent} finished=${String(terminal?.finish)} em≈${terminalMs} ms aborted=${abortedSide} — watch abortado pelo reload NÃO cancela a troca (src/host/remote.ts:24-31)`,
  )

  // (c) o resultado pode ser RETOMADO: `/btw` vazio reabre o fio hidratado do Host.
  h.trace('reload:RL2′ /btw vazio reabre o fio')
  const reopenedSlow = await reopenEmpty(page)
  const slowRestored = Boolean(await waitFor(async () => (await answerText(page)).includes('SLOW-'), 10000, 100))
  const questionSlow = await page.locator(SEL.tid('btw-question')).innerText().catch(() => '')
  h.check(
    "reload: RL2′ resultado retomável depois do reload (/btw vazio reabre o fio do Host)",
    reopenedSlow.visible && slowRestored && questionSlow.includes(Q3),
    `visível=${reopenedSlow.visible} estado=${reopenedSlow.state} perguntaContémQ=${questionSlow.includes(Q3)}`,
  )

  await h.waitForMock((log) => settled(log), 20000)
  const s2 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  h.check(
    "reload: RL2′ R2 JSONL do pai idêntico e sem cartão depois do reload",
    s2.sha256 === s1.sha256 && (s2.text.split(Q3).length - 1) === 0
      && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s2.sha256 === s1.sha256} Q=${s2.text.split(Q3).length - 1} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )

  await h.shot('01-reload')
  h.check('reload: tripwire limpo (só connection lost pós-reload tolerado)', tripwire.ok(), tripwire.detail())
}
