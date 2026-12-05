/**
 * scripts/e2e/phases/cross-cancel.mjs — fase `cross-cancel` do E2E de browser.
 *
 * Prova, com TRÊS pais independentes (cada um numa sessão nova), que o
 * `/btw` e o turno do pai têm ciclos de cancelamento SEPARADOS (F2-06):
 *
 * - **CC1** `E2E_PARENT_SLEEP` em passo aberto (`tool/call` sem `tool/result`,
 *   "Stop generating" visível) + `/btw E2E_SLOW`: `btw-stop` aborta o lateral em
 *   ≤ 1000 ms (evento `aborted` do mock) e o PAI segue rodando e termina sozinho
 *   (`PARENT-FINISHED`, `turn/end` com `reason.kind !== 'aborted'`);
 * - **CC1b** pai rodando + nova pergunta lenta: clique DENTRO do cartão e `Esc`
 *   cancela o `/btw` e, ≤ 300 ms depois, UM `Esc` no compositor **não** para o
 *   pai (o `Esc` do cartão faz `preventDefault()` e reseta a sequência de parada
 *   de `stop-shortcut.ts`; um único `Esc` no compositor só arma a sequência);
 *   "Stop generating" continua visível e não há `turn/end` abortado;
 * - **CC2** pai rodando + `/btw E2E_SLOW`: clicar em "Stop generating" do PAI
 *   aborta o turno (`turn/end` com `reason.kind === 'aborted'`) e o `/btw`
 *   aceito continua em `streaming` (texto cresce, SEM `aborted` no mock para o
 *   lateral) até o `btw-stop`.
 *
 * Medições de tempo: relógio do teste em volta do gesto; o oráculo de mundo do
 * aborto é o evento `aborted` do `e2e-mock`. Nenhuma espera fixa: todo `wait`
 * é condição com timeout (o "~1 s" do CC1b é uma janela de observação
 * implementada como condição de relógio dentro de `waitFor`).
 *
 * @module phases/cross-cancel
 */

import { readEvents, resolveSessionLog } from '../lib/btw-log.mjs'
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
  waitFor,
} from '../lib/btw-page.mjs'
import { abortedOf, lastUserTextHas, settled, sideRequests } from '../lib/btw-mock.mjs'
import { SEL } from '../lib/btw-sel.mjs'
import { waitLog } from '../lib/btw-log.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'cross-cancel', budgetMs: 120000 }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_CC1'
const Q2 = 'E2E_Q_CC2'
const Q3 = 'E2E_Q_CC3'

/** Botão de parada do turno do PAI (o do /btw é `btw-stop`, com o texto "Stop"). */
const STOP = '[aria-label="Stop generating"]'

/** Texto de `btw-answer` (vazio se o cartão não está montado). */
async function answerText(page) {
  return page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
}

/**
 * Número do pedido lateral cujo último user message contém `token`.
 * @param {object} h - handle da fase.
 * @param {string} token - pergunta (`E2E_Q_…`).
 * @returns {number | null} o `n` do pedido lateral, ou `null`.
 */
function sideNOf(h, token) {
  const sides = sideRequests(h.readMockLog())
  for (let index = sides.length - 1; index >= 0; index -= 1) {
    if (lastUserTextHas(sides[index], token)) return sides[index].n
  }
  return null
}

/**
 * Espera o `aborted` do mock para um pedido lateral.
 * @param {object} h - handle da fase.
 * @param {number} n - número do pedido lateral.
 * @param {number} ms - teto.
 * @returns {Promise<boolean>} `true` quando o aborto apareceu.
 */
async function waitAbort(h, n, ms) {
  return Boolean(await waitFor(() => Boolean(abortedOf(h.readMockLog(), n, 'btw')), ms, 50))
}

/**
 * Espera o passo aberto do pai: `tool/call` sem `tool/result` no JSONL e
 * "Stop generating" visível.
 * @param {object} h - handle da fase.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {number} [ms] - teto.
 * @returns {Promise<object>} a entrada do log da sessão.
 */
async function waitParentToolOpen(h, page, ms = 30000) {
  const sid = await sessionIdOf(page)
  const entry = await waitFor(() => resolveSessionLog(h.env.E2E_SESSIONS_DIR, sid), ms, 100)
  if (entry === false) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH e o relatório da fase')
  await waitLog(h.env.E2E_SESSIONS_DIR, entry.id, (events) => {
    const calls = events.filter((event) => event.type === 'tool/call').length
    const results = events.filter((event) => event.type === 'tool/result').length
    return calls > results
  }, ms)
  const stopVisible = (await page.locator(STOP).count()) > 0
  return { entry, stopVisible }
}

/**
 * Motivos (`reason.kind`) dos `turn/end` de um log — o dado vive em
 * `event.data.reason.kind` (forma medida no JSONL do DSH).
 * @param {{ type: string, data?: unknown }[]} events - eventos do log.
 * @returns {(string | undefined)[]} os motivos na ordem.
 */
function turnEndReasons(events) {
  return events
    .filter((event) => event.type === 'turn/end')
    .map((event) => {
      const data = event.data
      if (typeof data !== 'object' || data === null) return undefined
      const reason = /** @type {{ reason?: { kind?: string } }} */ (data).reason
      return reason?.kind
    })
}

/**
 * Executa a fase `cross-cancel`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // ---------------------------------------------------------------- CC1
  h.trace('cross-cancel:CC1')
  const cc1Send = await sendParent(page, 'E2E_PARENT_SLEEP')
  if (!cc1Send.ok) throw new Error('Erro: E2E_PARENT_SLEEP não chegou ao pai em CC1 — Solução: veja o log do mock no relatório')
  const cc1Open = await waitParentToolOpen(h, page)
  h.check(
    'cross-cancel: CC1 pai em passo aberto com Stop visível',
    cc1Open.stopVisible,
    `tool/call sem result; Stop visível=${cc1Open.stopVisible}`,
  )

  await sendBtw(page, `/btw E2E_SLOW ${Q1}`)
  const cc1Streaming = await waitBtwState(page, 'streaming', 10000)
  const cc1SideN = sideNOf(h, Q1)
  if (cc1SideN === null) throw new Error(`Erro: pedido lateral de ${Q1} não apareceu no log do mock — Solução: confira o provider e2e-mock no perfil`)
  const cc1StopAt = Date.now()
  const cc1Clicked = await clickWhenStable(page, SEL.tid('btw-stop'))
  const cc1Aborted = await waitAbort(h, cc1SideN, 5000)
  const cc1AbortMs = Date.now() - cc1StopAt
  const cc1Idle = await waitBtwState(page, 'idle', 5000)
  h.check(
    'cross-cancel: CC1 btw-stop aborta o lateral em ≤ 1000 ms',
    cc1Streaming === 'streaming' && cc1Clicked && cc1Aborted && cc1AbortMs <= 1000 && cc1Idle === 'idle',
    `streaming=${cc1Streaming} clicou=${cc1Clicked} aborted=${cc1Aborted} ms=${cc1AbortMs} estado=${cc1Idle}`,
  )
  const cc1Finished = await waitChatContains(page, 'PARENT-FINISHED', 45000)
  await parentIdle(page, 60000)
  await h.waitForMock((log) => settled(log), 30000)
  const cc1Reasons = turnEndReasons(readEvents(cc1Open.entry.file))
  const cc1LastReason = cc1Reasons[cc1Reasons.length - 1]
  h.check(
    'cross-cancel: CC1 pai termina sozinho e não-abortado',
    cc1Finished && cc1LastReason !== undefined && cc1LastReason !== 'aborted',
    `PARENT-FINISHED=${cc1Finished} turn/end reason=${String(cc1LastReason)}`,
  )

  // ---------------------------------------------------------------- CC1b
  h.trace('cross-cancel:CC1b')
  await clickNewSession(page, { expectChange: true })
  const cc1bSend = await sendParent(page, 'E2E_PARENT_SLEEP')
  if (!cc1bSend.ok) throw new Error('Erro: E2E_PARENT_SLEEP não chegou ao pai em CC1b — Solução: veja o log do mock no relatório')
  const cc1bOpen = await waitParentToolOpen(h, page)
  await sendBtw(page, `/btw E2E_SLOW ${Q2}`)
  const cc1bStreaming = await waitBtwState(page, 'streaming', 10000)
  const cc1bSideN = sideNOf(h, Q2)
  if (cc1bSideN === null) throw new Error(`Erro: pedido lateral de ${Q2} não apareceu no log do mock — Solução: confira o provider e2e-mock no perfil`)

  // Clique DENTRO do cartão + Esc (cancela o /btw com preventDefault).
  await page.locator(SEL.tid('btw-answer')).click({ timeout: 5000 }).catch(() => {})
  await page.locator(SEL.card).focus()
  const cardEscAt = Date.now()
  await page.keyboard.press('Escape')
  const cc1bIdle = await waitBtwState(page, 'idle', 5000)
  const cc1bAborted = await waitAbort(h, cc1bSideN, 5000)

  // ≤ 300 ms depois: UM Esc no COMPOSITOR (só arma a sequência de parada).
  await page.locator(SEL.composer).first().focus()
  await page.keyboard.press('Escape')
  const gapMs = Date.now() - cardEscAt
  h.check(
    'cross-cancel: CC1b Esc do cartão cancela o /btw',
    cc1bStreaming === 'streaming' && cc1bIdle === 'idle' && cc1bAborted,
    `streaming=${cc1bStreaming} estado=${cc1bIdle} aborted=${cc1bAborted}`,
  )
  h.check('cross-cancel: CC1b 2.º Esc no compositor em ≤ 300 ms', gapMs <= 300, `intervalo=${gapMs} ms`)

  // ~1 s de observação SEM parar o pai: Stop ainda visível e nenhum turn/end abortado.
  await waitFor(() => Date.now() - cardEscAt >= 1000, 6000, 100)
  const stopAfterEsc = (await page.locator(STOP).count()) > 0
  const cc1bReasons = turnEndReasons(readEvents(cc1bOpen.entry.file))
  const cc1bAbortedTurn = cc1bReasons.includes('aborted')
  // A 1.ª submissão de uma sessão nova pode ter rodado o turno default
  // (`<system-reminder>` engoliu a sentinela): o `sendParent` reenvia e o turno
  // E2E_PARENT_SLEEP é o de cima. O oráculo é NÃO ABORTAR, não "zero turn/end".
  h.check(
    'cross-cancel: CC1b o Esc do cartão não para o pai',
    cc1bOpen.stopVisible && stopAfterEsc && !cc1bAbortedTurn,
    `Stop antes=${cc1bOpen.stopVisible} depois=${stopAfterEsc} turn/end=${JSON.stringify(cc1bReasons)}`,
  )
  // Limpeza determinística do turno do pai (não é oráculo): Stop explícito.
  await clickWhenStable(page, STOP)
  await parentIdle(page, 20000)

  // ---------------------------------------------------------------- CC2
  h.trace('cross-cancel:CC2')
  await clickNewSession(page, { expectChange: true })
  const cc2Send = await sendParent(page, 'E2E_PARENT_SLEEP')
  if (!cc2Send.ok) throw new Error('Erro: E2E_PARENT_SLEEP não chegou ao pai em CC2 — Solução: veja o log do mock no relatório')
  const cc2Open = await waitParentToolOpen(h, page)
  await sendBtw(page, `/btw E2E_SLOW ${Q3}`)
  const cc2Streaming = await waitBtwState(page, 'streaming', 10000)
  const cc2SideN = sideNOf(h, Q3)
  if (cc2SideN === null) throw new Error(`Erro: pedido lateral de ${Q3} não apareceu no log do mock — Solução: confira o provider e2e-mock no perfil`)

  const cc2StopClicked = await clickWhenStable(page, STOP)
  // O pai é abortado no JSONL (turn/end aborted) — espera de mundo.
  let cc2AbortedTurn = false
  try {
    await waitLog(env.E2E_SESSIONS_DIR, cc2Open.entry.id, (events) => {
      const reasons = turnEndReasons(events)
      return reasons.length > 0 && reasons[reasons.length - 1] === 'aborted'
    }, 20000)
    cc2AbortedTurn = true
  } catch {
    cc2AbortedTurn = false
  }
  // O /btw aceito continua: estado streaming, texto cresce e o mock NÃO aborta o lateral.
  const cc2StillStreaming = (await btwState(page)) === 'streaming'
  const textBefore = await answerText(page)
  const grew = Boolean(await waitFor(async () => (await answerText(page)) !== textBefore, 5000, 100))
  const cc2SideAborted = Boolean(abortedOf(h.readMockLog(), cc2SideN, 'btw'))
  h.check(
    'cross-cancel: CC2 parar o pai aborta o turno dele (turn/end aborted)',
    cc2Open.stopVisible && cc2StopClicked && cc2AbortedTurn,
    `Stop visível=${cc2Open.stopVisible} clicou=${cc2StopClicked} turn/end aborted=${cc2AbortedTurn}`,
  )
  h.check(
    'cross-cancel: CC2 o /btw continua depois de parar o pai',
    cc2Streaming === 'streaming' && cc2StillStreaming && grew && !cc2SideAborted,
    `streaming=${cc2Streaming}→${cc2StillStreaming} textoCresceu=${grew} lateralAbortado=${cc2SideAborted}`,
  )
  const cc2StopAt = Date.now()
  await clickWhenStable(page, SEL.tid('btw-stop'))
  const cc2Abort = await waitAbort(h, cc2SideN, 5000)
  const cc2AbortMs = Date.now() - cc2StopAt
  h.check(
    'cross-cancel: CC2 btw-stop final aborta o lateral em ≤ 1000 ms',
    cc2Abort && cc2AbortMs <= 1000,
    `aborted=${cc2Abort} ms=${cc2AbortMs}`,
  )

  await h.shot('01-final')
  h.check('cross-cancel: tripwire limpo', tripwire.ok(), tripwire.detail())
}
