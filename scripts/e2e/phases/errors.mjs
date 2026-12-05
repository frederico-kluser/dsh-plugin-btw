/**
 * scripts/e2e/phases/errors.mjs — fase `errors` do E2E de browser.
 *
 * Prova a política de ERROS e RETRY do `/btw` (F1-08) no cliente real:
 *
 * - **ER0** turno do pai sem sentinela + `S0` estável (marco do R2);
 * - **ER1** `E2E_ERR401` (AUTH, definitivo): `data-btw-state="error"`,
 *   `btw-error` visível com `data-code="btw/provider"`, **exatamente 1** pedido
 *   lateral (AUTH não tem retry), texto do erro SEM a pergunta (`E2E_Q_…`) e sem
 *   stack;
 * - **ER2** `E2E_ERR503` (falha 1×): **≥ 2** pedidos laterais da MESMA pergunta
 *   (retry do `BtwCore`) e termina em `done`;
 * - **ER3** `E2E_ERR429` (falha 1×): idem;
 * - **ER4** `E2E_ERR503_ALWAYS`: termina em `error` (`btw-error` com
 *   `data-code="btw/provider"`) em ≤ 60 s e com ≥ 2 pedidos laterais (retries
 *   esgotados);
 * - **ER5** o erro não prende o cartão: um `/btw` normal depois ⇒ `done`, o
 *   JSONL do pai continua IDÊNTICO ao `S0` (R2) com 0 ocorrências de qualquer
 *   `Q`, e o pai segue funcional (`PARENT-OK`).
 *
 * @module phases/errors
 */

import { countSessions, resolveSessionLog, stableLog } from '../lib/btw-log.mjs'
import {
  btwState,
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
import { lastUserTextHas, settled, sideRequests } from '../lib/btw-mock.mjs'
import { SEL } from '../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'errors', budgetMs: 150000 }

/** Perguntas únicas (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_ER1'
const Q2 = 'E2E_Q_ER2'
const Q3 = 'E2E_Q_ER3'
const Q4 = 'E2E_Q_ER4'
const Q5 = 'E2E_Q_ER5'
const ALL_Q = [Q1, Q2, Q3, Q4, Q5]

/** Retrato do erro exibido: estado, visibilidade, código e texto. */
async function errorShape(page) {
  const state = await btwState(page)
  const locator = page.locator(SEL.tid('btw-error')).first()
  const count = await page.locator(SEL.tid('btw-error')).count()
  const visible = count === 0 ? false : await locator.isVisible().catch(() => false)
  const code = count === 0 ? null : await locator.getAttribute('data-code').catch(() => null)
  const text = count === 0 ? '' : await locator.innerText().catch(() => '')
  return { state, count, visible, code, text }
}

/** Pedidos laterais cujo último user message contém `token`. */
function sidesWithQ(h, token) {
  return sideRequests(h.readMockLog()).filter((request) => lastUserTextHas(request, token))
}

/**
 * Executa a fase `errors`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- ER0: turno do pai + S0 -------------------------------------------
  h.trace('errors:ER0')
  const parent = await sendParent(page, 'E2E: turno do pai (errors)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('errors: ER0 turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)
  await h.waitForMock((log) => settled(log), 20000)
  const entry = await waitFor(() => resolveSessionLog(env.E2E_SESSIONS_DIR, sessionIdOf(page) ?? ''), 15000, 100)
  if (entry === false) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)

  // --- ER1: AUTH 401 (definitivo, sem retry) ----------------------------
  h.trace('errors:ER1')
  await sendBtw(page, `/btw E2E_ERR401 ${Q1}`)
  const er1State = await waitBtwState(page, 'error', 30000)
  await h.waitForMock((log) => settled(log), 20000)
  const er1 = await errorShape(page)
  const er1Sides = sidesWithQ(h, Q1)
  const er1NoQuestion = !er1.text.includes(Q1)
  const er1NoStack = !/\n\s+at\s/u.test(er1.text) && !er1.text.includes('Error:')
  h.check(
    'errors: ER1 error com btw-error visível e data-code=btw/provider',
    er1State === 'error' && er1.visible && er1.code === 'btw/provider',
    `estado=${er1State} visível=${er1.visible} code=${er1.code} texto=${JSON.stringify(er1.text.slice(0, 120))}`,
  )
  h.check(
    'errors: ER1 texto sem a pergunta e sem stack',
    er1NoQuestion && er1NoStack,
    `contémQ=${!er1NoQuestion} stack=${!er1NoStack}`,
  )
  h.check(
    'errors: ER1 exatamente 1 pedido lateral (AUTH sem retry)',
    er1Sides.length === 1,
    `laterais=${er1Sides.length}`,
  )

  // --- ER2: 503 UMA vez ⇒ retry e done ---------------------------------
  h.trace('errors:ER2')
  await sendBtw(page, `/btw E2E_ERR503 ${Q2}`)
  const er2State = await waitBtwState(page, 'done', 40000)
  await h.waitForMock((log) => settled(log), 20000)
  const er2Sides = sidesWithQ(h, Q2)
  const er2ErrorVisible = await page.locator(SEL.tid('btw-error')).count()
  h.check(
    'errors: ER2 503 passageiro retenta e termina em done',
    er2State === 'done' && er2Sides.length >= 2 && er2ErrorVisible === 0,
    `estado=${er2State} laterais=${er2Sides.length} btw-error=${er2ErrorVisible}`,
  )

  // --- ER3: 429 UMA vez ⇒ retry e done ---------------------------------
  h.trace('errors:ER3')
  await sendBtw(page, `/btw E2E_ERR429 ${Q3}`)
  const er3State = await waitBtwState(page, 'done', 40000)
  await h.waitForMock((log) => settled(log), 20000)
  const er3Sides = sidesWithQ(h, Q3)
  h.check(
    'errors: ER3 429 passageiro retenta e termina em done',
    er3State === 'done' && er3Sides.length >= 2,
    `estado=${er3State} laterais=${er3Sides.length}`,
  )

  // --- ER4: 503 SEMPRE ⇒ retries esgotados e erro terminal -------------
  h.trace('errors:ER4')
  const er4Started = Date.now()
  await sendBtw(page, `/btw E2E_ERR503_ALWAYS ${Q4}`)
  const er4State = await waitBtwState(page, 'error', 60000)
  const er4Ms = Date.now() - er4Started
  await h.waitForMock((log) => settled(log), 30000)
  const er4 = await errorShape(page)
  const er4Sides = sidesWithQ(h, Q4)
  h.check(
    'errors: ER4 503 sempre termina em error ≤ 60 s com retries esgotados',
    er4State === 'error' && er4Ms <= 60000 && er4.visible && er4.code === 'btw/provider' && er4Sides.length >= 2,
    `estado=${er4State} ms=${er4Ms} visível=${er4.visible} code=${er4.code} laterais=${er4Sides.length}`,
  )

  // --- ER5: o erro não prende o cartão; R2 final -----------------------
  h.trace('errors:ER5')
  await sendBtw(page, `/btw ${Q5}`)
  const er5State = await waitBtwState(page, 'done', 30000)
  const er5Answer = await page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
  await h.waitForMock((log) => settled(log), 20000)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const occurrences = ALL_Q.reduce((total, token) => total + s1.text.split(token).length - 1, 0)
  h.check(
    'errors: ER5 /btw normal depois do erro termina em done',
    er5State === 'done' && er5Answer.includes('BTW-ANSWER-'),
    `estado=${er5State} resposta=${JSON.stringify(er5Answer.slice(0, 40))}`,
  )
  h.check(
    'errors: ER5 R2 JSONL do pai idêntico ao S0 e 0 ocorrências de Q',
    s1.sha256 === s0.sha256 && occurrences === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )
  const parentAfter = await sendParent(page, 'E2E: pai depois dos erros')
  const parentAfterOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check(
    'errors: ER5 pai funcional depois dos erros',
    parentAfter.ok && parentAfterOk,
    `paiOk=${parentAfter.ok && parentAfterOk}`,
  )

  await h.shot('01-errors')
  h.check('errors: tripwire limpo', tripwire.ok(), tripwire.detail())
}
