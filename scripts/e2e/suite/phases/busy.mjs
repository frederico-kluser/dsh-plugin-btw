/**
 * scripts/e2e/suite/phases/busy.mjs — fase `busy` da suíte F5 (lane B).
 *
 * Prova a recusa `btw/busy` com o agente lateral EM VOO (R1/N8/R2):
 *
 * - **bu1** `/btw E2E_SLOW E2E_Q_BU1` ⇒ `streaming` e o compositor fica LIVRE
 *   (rascunho limpo) em ≤ 3 s — o ACK libera o editor;
 * - **bu2** um 2º `/btw E2E_Q_BU2` + Enter enquanto o 1º streama ⇒ recusa
 *   localizada `btw.error.busy` (toast `[role="alert"]`), o rascunho é RETIDO,
 *   **0** pedidos laterais com `E2E_Q_BU2` e o BU1 continua `streaming`;
 * - **bu3** o BU1 termina em `done` (≤ 30 s) **sem** `aborted`;
 * - **bu4** reenviar `E2E_Q_BU2` depois do `done` ⇒ `done` e o fio com 2 linhas;
 * - **r2** JSONL do pai idêntico ao `S0`, 0 `E2E_Q_*`, 0 `command/*`.
 *
 * @module suite/phases/busy
 */

import { countSessions, resolveSessionLog, stableLog } from '../../lib/btw-log.mjs'
import { englishText } from '../../lib/btw-locale.mjs'
import { abortedOf, lastUserTextHas, settled, sideRequests } from '../../lib/btw-mock.mjs'
import {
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
  waitDraftCleared,
  waitFor,
} from '../../lib/btw-page.mjs'
import { composerDraft } from '../../lib/suite-page.mjs'
import { SEL } from '../../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'busy', budgetMs: 60000, covers: ['R1', 'N8', 'R2'] }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_BU1'
const Q2 = 'E2E_Q_BU2'

/**
 * Pedidos laterais cujo último user message contém o token.
 * @param {object} h - handle da fase.
 * @param {string} token - token único.
 * @returns {{ n: number, [key: string]: unknown }[]} os pedidos.
 */
function sidesWith(h, token) {
  return sideRequests(h.readMockLog()).filter((request) => lastUserTextHas(request, token))
}

/**
 * Executa a fase `busy`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- preparo: turno do pai + S0 ---------------------------------------
  h.trace('busy:preparo')
  const parent = await sendParent(page, 'E2E: turno do pai (busy)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('busy/bu0: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)
  await h.waitForMock((log) => settled(log), 20000)
  const entry = await waitFor(() => resolveSessionLog(env.E2E_SESSIONS_DIR, sessionIdOf(page) ?? ''), 15000, 100)
  if (entry === false) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)

  // --- bu1: stream longo com o compositor livre ------------------------
  h.trace('busy:bu1 streaming')
  await sendBtw(page, `/btw E2E_SLOW ${Q1}`)
  const streaming = await waitBtwState(page, 'streaming', 10000)
  const clearedMs = await waitDraftCleared(page, 3000)
  const editable = await composerEditable(page)
  h.check(
    'busy/bu1: E2E_SLOW entra em streaming e o ACK libera o compositor em ≤ 3 s',
    streaming === 'streaming' && clearedMs !== null && editable,
    `estado=${streaming} compositorLivreEm=${clearedMs}ms editável=${editable}`,
  )

  // --- bu2: 2ª pergunta durante o stream ⇒ btw/busy --------------------
  h.trace('busy:bu2 recusa busy')
  const sidesBefore = h.readMockLog().filter((event) => event.event === 'request' && event.purpose === 'btw').length
  await sendBtw(page, `/btw ${Q2}`)
  const busyText = englishText('btw.error.busy')
  const refusal = await waitFor(async () => {
    const alerts = page.getByRole('alert')
    const count = await alerts.count()
    for (let index = 0; index < count; index += 1) {
      const node = alerts.nth(index)
      if (!(await node.isVisible().catch(() => false))) continue
      const text = await node.innerText().catch(() => '')
      if (text.includes(busyText)) return text
    }
    return false
  }, 10000, 100)
  const draft = await composerDraft(page)
  const draftRetained = `${draft.text} ${draft.command ?? ''}`.includes('E2E_Q_BU2')
  const stateAfterRefusal = await page.locator(SEL.card).first().getAttribute('data-btw-state').catch(() => null)
  const bu2Sides = sidesWith(h, Q2)
  const sidesAfter = h.readMockLog().filter((event) => event.event === 'request' && event.purpose === 'btw').length
  h.check(
    'busy/bu2: 2º /btw é recusado com a mensagem localizada de btw/busy e o rascunho é retido',
    refusal !== false && draftRetained,
    `recusa=${refusal !== false} rascunho=${JSON.stringify(draft.text.slice(0, 60))} chip=${String(draft.command)} retido=${draftRetained}`,
  )
  h.check(
    'busy/bu3: 0 pedidos laterais com E2E_Q_BU2 e o BU1 segue streaming',
    bu2Sides.length === 0 && sidesAfter === sidesBefore && stateAfterRefusal === 'streaming',
    `lateraisQ2=${bu2Sides.length} laterais=${sidesBefore}→${sidesAfter} estado=${stateAfterRefusal}`,
  )

  // --- bu3: o BU1 termina sozinho, sem aborted -------------------------
  h.trace('busy:bu4 conclusão do BU1')
  const done = await waitBtwState(page, 'done', 30000)
  await h.waitForMock((log) => settled(log), 20000)
  const bu1 = sidesWith(h, Q1)[0]
  const bu1Aborted = bu1 === undefined ? true : abortedOf(h.readMockLog(), bu1.n, 'btw') !== null
  h.check(
    'busy/bu4: BU1 termina em done (≤ 30 s) sem aborted',
    done === 'done' && bu1 !== undefined && !bu1Aborted,
    `estado=${done} lateraisQ1=${bu1 === undefined ? 0 : 1} aborted=${bu1Aborted}`,
  )

  // --- bu4: reenviar BU2 depois do done --------------------------------
  h.trace('busy:bu5 reenvio')
  await sendBtw(page, `/btw ${Q2}`)
  const done2 = await waitBtwState(page, 'done', 20000)
  const rows = await page.locator(SEL.tid('btw-thread-row')).count()
  const sidesQ2 = sidesWith(h, Q2).length
  h.check(
    'busy/bu5: E2E_Q_BU2 reenviada depois do done termina em done com 2 linhas no fio',
    done2 === 'done' && rows === 2 && sidesQ2 === 1,
    `estado=${done2} linhas=${rows} lateraisQ2=${sidesQ2}`,
  )

  // --- r2 ---------------------------------------------------------------
  h.trace('busy:r2')
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const occurrences = [Q1, Q2].reduce((total, token) => total + s1.text.split(token).length - 1, 0)
  const commandEvents = s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  h.check(
    'busy/r2: JSONL do pai idêntico ao S0, 0 E2E_Q_* e 0 command/*',
    s1.sha256 === s0.sha256 && occurrences === 0 && commandEvents === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences} command=${commandEvents} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )

  await h.shot('01-busy')
  h.check('busy/tripwire: sem pageErrors nem bootWarnings', tripwire.ok(), tripwire.detail())
}
