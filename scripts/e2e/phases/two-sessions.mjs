/**
 * scripts/e2e/phases/two-sessions.mjs — fase `two-sessions` do E2E de browser.
 *
 * Prova o ISOLAMENTO ENTRE SESSÕES (A2/R7) com DUAS páginas do MESMO servidor,
 * cada uma na sua sessão e em contexto próprio:
 *
 * - **TW1** página A: turno do pai com `hello A`; página B: "New session" e turno
 *   do pai com `hello B`; `sessionIdOf(A) !== sessionIdOf(B)`;
 * - **TW2** em PARALELO (`Promise.all`) `/btw E2E_SLOW E2E_Q_TS1` em A e
 *   `/btw E2E_SLOW E2E_Q_TS2` em B: as DUAS páginas chegam a `streaming` ao
 *   mesmo tempo e o mock mostra 2 pedidos laterais SEM `finished`
 *   (concorrência real do Host); cada `btw-question` mostra só o SEU token,
 *   `data-btw-session` é o id da própria página e o `prefixOk` casa cada lateral
 *   com o pai da SUA sessão e NÃO com o da outra;
 * - **TW3** `btw-stop` em A ⇒ `aborted` só do lateral de `E2E_Q_TS1` em ≤ 1000 ms;
 *   B segue crescendo e termina em `done` (≤ 25 s), sem `aborted`;
 * - **TW4** R2 nas DUAS sessões: `sha256` de cada JSONL de pai idêntico ao de
 *   antes, 0 ocorrências de `E2E_Q_TS1`/`E2E_Q_TS2` nos dois e a contagem de
 *   sessões não muda.
 *
 * @module phases/two-sessions
 */

import { countSessions, resolveSessionLog, stableLog } from '../lib/btw-log.mjs'
import {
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
import { abortedOf, lastUserTextHas, parentRequests, prefixOk, settled, sideRequests, terminalOf } from '../lib/btw-mock.mjs'
import { SEL } from '../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'two-sessions', budgetMs: 120000 }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_TS1'
const Q2 = 'E2E_Q_TS2'
/** Textos dos turnos do pai que identificam cada sessão no log do mock. */
const HELLO_A = 'hello A'
const HELLO_B = 'hello B'

/**
 * Sobe uma página própria no mesmo servidor.
 * @param {object} h - handle da fase.
 * @returns {Promise<{ page: import('playwright-core').Page, tripwire: object }>}
 *   a página e o tripwire dela.
 */
async function bootPage(h) {
  const { page } = await h.newPage()
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)
  return { page, tripwire }
}

/**
 * Executa a fase `two-sessions`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  // --- TW1: duas páginas, duas sessões ---------------------------------
  h.trace('two-sessions: boot A')
  const a = await bootPage(h)
  h.trace('two-sessions: turno do pai em A')
  const parentA = await sendParent(a.page, `E2E: ${HELLO_A}`)
  const okA = await waitChatContains(a.page, 'PARENT-OK', 30000)
  await parentIdle(a.page)
  const sessionA = await sessionIdOf(a.page)

  h.trace('two-sessions: boot B')
  const b = await bootPage(h)
  // B pode abrir na MESMA sessão mais recente do servidor: força uma sessão
  // própria com "New session" e espera o id DIFERIR do de A (até 2 cliques).
  let sessionB = await sessionIdOf(b.page)
  for (let attempt = 1; attempt <= 2 && (sessionB === null || sessionB === sessionA); attempt += 1) {
    if ((await b.page.getByRole('button', { name: 'New session', exact: true }).count()) > 0) {
      await clickNewSession(b.page, { expectChange: false })
    }
    sessionB = await waitFor(async () => {
      const current = await sessionIdOf(b.page)
      return current !== null && current !== sessionA ? current : false
    }, 15000, 150)
    if (sessionB === false) sessionB = await sessionIdOf(b.page)
  }
  h.trace('two-sessions: turno do pai em B')
  const parentB = await sendParent(b.page, `E2E: ${HELLO_B}`)
  const okB = await waitChatContains(b.page, 'PARENT-OK', 30000)
  await parentIdle(b.page)
  sessionB = await sessionIdOf(b.page)
  h.check(
    'two-sessions: TW1 duas páginas, duas sessões distintas',
    parentA.ok && okA && parentB.ok && okB && sessionA !== null && sessionB !== null && sessionA !== sessionB,
    `A=${sessionA} B=${sessionB} distintos=${sessionA !== sessionB}`,
  )

  await h.waitForMock((log) => settled(log), 20000)
  const entryA = resolveSessionLog(h.env.E2E_SESSIONS_DIR, sessionA)
  const entryB = resolveSessionLog(h.env.E2E_SESSIONS_DIR, sessionB)
  if (entryA === undefined || entryB === undefined) {
    throw new Error('Erro: log de uma das sessões não apareceu — Solução: confira a persistência do DSH e o relatório')
  }
  const s0A = await stableLog(h.env.E2E_SESSIONS_DIR, entryA.id)
  const s0B = await stableLog(h.env.E2E_SESSIONS_DIR, entryB.id)
  const sessions0 = countSessions(h.env.E2E_SESSIONS_DIR)

  // --- TW2: dois /btw E2E_SLOW em paralelo ------------------------------
  h.trace('two-sessions:TW2 paralelo')
  await Promise.all([
    sendBtw(a.page, `/btw E2E_SLOW ${Q1}`),
    sendBtw(b.page, `/btw E2E_SLOW ${Q2}`),
  ])
  const [streamingA, streamingB] = await Promise.all([
    waitBtwState(a.page, 'streaming', 15000),
    waitBtwState(b.page, 'streaming', 15000),
  ])
  const log = h.readMockLog()
  const sidesAll = sideRequests(log)
  const sideA = sidesAll.filter((request) => lastUserTextHas(request, Q1)).pop()
  const sideB = sidesAll.filter((request) => lastUserTextHas(request, Q2)).pop()
  const concurrent = sideA !== undefined && sideB !== undefined
    && terminalOf(log, sideA.n) === null && terminalOf(log, sideB.n) === null
  h.check(
    'two-sessions: TW2 as duas páginas em streaming ao mesmo tempo',
    streamingA === 'streaming' && streamingB === 'streaming' && sideA !== undefined && sideB !== undefined,
    `A=${streamingA} B=${streamingB}`,
  )
  h.check(
    'two-sessions: TW2 mock com 2 laterais SEM finished (concorrência real)',
    concurrent && sidesAll.length === 2,
    `laterais=${sidesAll.length} terminais=${JSON.stringify(sidesAll.map((request) => terminalOf(log, request.n)?.event ?? null))}`,
  )

  const questionA = await a.page.locator(SEL.tid('btw-question')).innerText().catch(() => '')
  const questionB = await b.page.locator(SEL.tid('btw-question')).innerText().catch(() => '')
  const cardSessionA = await a.page.locator(SEL.card).getAttribute('data-btw-session').catch(() => null)
  const cardSessionB = await b.page.locator(SEL.card).getAttribute('data-btw-session').catch(() => null)
  h.check(
    'two-sessions: TW2 cada cartão mostra só a SUA pergunta e a SUA sessão',
    questionA.includes(Q1) && !questionA.includes(Q2) && questionB.includes(Q2) && !questionB.includes(Q1)
      && cardSessionA === sessionA && cardSessionB === sessionB,
    `A_question=${JSON.stringify(questionA.slice(0, 40))} B_question=${JSON.stringify(questionB.slice(0, 40))} cardSessionA=${cardSessionA === sessionA} cardSessionB=${cardSessionB === sessionB}`,
  )

  // O mock registra o pedido do pai com o `<system-reminder>` como último user
  // message (a 1.ª submissão engole o texto), então o dono NÃO se identifica
  // pelo texto: os DOIS pedidos do pai estão na ordem dos turnos (A antes do
  // boot de B) e o `prefixOk` é o oráculo byte-a-byte de dono.
  const parentsAll = parentRequests(log)
  const parentOfA = parentsAll[0]
  const parentOfB = parentsAll[parentsAll.length - 1]
  const matchesOwn = parentsAll.length === 2 && parentOfA !== undefined && parentOfB !== undefined
    && sideA !== undefined && sideB !== undefined
    && prefixOk(parentOfA, sideA) && prefixOk(parentOfB, sideB)
  const crossLeak = parentOfA !== undefined && parentOfB !== undefined && sideA !== undefined && sideB !== undefined
    && (prefixOk(parentOfA, sideB) || prefixOk(parentOfB, sideA))
  h.check(
    'two-sessions: TW2 prefixOk casa cada lateral com o pai da SUA sessão e não com o da outra',
    matchesOwn && !crossLeak,
    `pais=${parentsAll.length} casaPróprio=${matchesOwn} vazouCruzado=${crossLeak}`,
  )

  // --- TW3: Stop só em A ------------------------------------------------
  h.trace('two-sessions:TW3 Stop em A')
  const stopAt = Date.now()
  await clickWhenStable(a.page, SEL.tid('btw-stop'))
  const abortedA = Boolean(sideA !== undefined && await waitFor(
    () => Boolean(abortedOf(h.readMockLog(), sideA.n, 'btw')),
    5000,
    50,
  ))
  const abortMs = Date.now() - stopAt
  const abortedB = Boolean(sideB !== undefined && abortedOf(h.readMockLog(), sideB.n, 'btw'))
  const textB = await b.page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
  const grew = textB.includes('SLOW-') && textB.length > 0
  const doneB = await waitBtwState(b.page, 'done', 25000)
  const textBFinal = await b.page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
  h.check(
    'two-sessions: TW3 btw-stop em A aborta só o lateral de E2E_Q_TS1 em ≤ 1000 ms',
    abortedA && abortMs <= 1000 && !abortedB,
    `abortedA=${abortedA} ms=${abortMs} abortedB=${abortedB}`,
  )
  h.check(
    'two-sessions: TW3 B segue crescendo e termina em done sem aborted',
    grew && doneB === 'done' && textBFinal.includes('SLOW-') && textBFinal.length > textB.length,
    `cresceu=${grew} estadoB=${doneB} bytes=${textB.length}→${textBFinal.length}`,
  )

  // --- TW4: R2 nas duas sessões ----------------------------------------
  await h.waitForMock((log) => settled(log), 20000)
  const s1A = await stableLog(h.env.E2E_SESSIONS_DIR, entryA.id)
  const s1B = await stableLog(h.env.E2E_SESSIONS_DIR, entryB.id)
  const occurrences = (text) => text.split(Q1).length - 1 + (text.split(Q2).length - 1)
  h.check(
    'two-sessions: TW4 R2 nas DUAS sessões (sha256 idêntico, 0 Q, mesmas sessões)',
    s1A.sha256 === s0A.sha256 && s1B.sha256 === s0B.sha256
      && occurrences(s1A.text) === 0 && occurrences(s1B.text) === 0
      && countSessions(h.env.E2E_SESSIONS_DIR) === sessions0,
    `shaA=${s1A.sha256 === s0A.sha256} shaB=${s1B.sha256 === s0B.sha256} QA=${occurrences(s1A.text)} QB=${occurrences(s1B.text)} sessões=${sessions0}→${countSessions(h.env.E2E_SESSIONS_DIR)}`,
  )

  await h.shot('01-two-sessions')
  h.check(
    'two-sessions: tripwire limpo nas duas páginas',
    a.tripwire.ok() && b.tripwire.ok(),
    `A[${a.tripwire.detail()}] B[${b.tripwire.detail()}]`,
  )
}
