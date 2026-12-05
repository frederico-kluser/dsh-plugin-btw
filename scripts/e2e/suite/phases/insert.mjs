/**
 * scripts/e2e/suite/phases/insert.mjs — fase `insert` da suíte F5 (lane B).
 *
 * Prova "Inserir no rascunho" SEM enviar (N6/R7/R2):
 *
 * - **in1** turno do pai + `/btw E2E_Q_IN1` ⇒ `done`;
 * - **in2** rascunho `abc ` digitado no compositor + clique em `btw-insert` ⇒
 *   o rascunho contém `abc` e `BTW-ANSWER-`, o compositor segue editável e o
 *   `btw-live` anuncia a inserção (`btw.insert.done`);
 * - **in3** ZERO mensagens novas: nenhum pedido novo do pai no mock (nem lateral
 *   novo) e o JSONL do pai continua idêntico ao `S0` — o rascunho limpo no fim
 *   também não envia;
 * - **r2** JSONL do pai idêntico, 0 `E2E_Q_*` e 0 `command/*`.
 *
 * @module suite/phases/insert
 */

import { countSessions, resolveSessionLog, stableLog } from '../../lib/btw-log.mjs'
import { englishText } from '../../lib/btw-locale.mjs'
import { parentRequests, settled, sideRequests } from '../../lib/btw-mock.mjs'
import {
  clearDraft,
  clickWhenStable,
  composerEditable,
  installBtwTripwire,
  installStateTrail,
  openApp,
  parentIdle,
  sendBtw,
  sendParent,
  sessionIdOf,
  typeDraft,
  waitBtwState,
  waitChatContains,
  waitFor,
} from '../../lib/btw-page.mjs'
import { composerDraft, liveText } from '../../lib/suite-page.mjs'
import { SEL } from '../../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'insert', budgetMs: 60000, covers: ['R7', 'N6', 'R2'] }

/** Pergunta única da fase (nunca pode aparecer no log do pai). */
const Q1 = 'E2E_Q_IN1'

/**
 * Executa a fase `insert`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- in1: turno do pai + /btw ----------------------------------------
  h.trace('insert:in1')
  const parent = await sendParent(page, 'E2E: turno do pai (insert)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  await sendBtw(page, `/btw ${Q1}`)
  const done = await waitBtwState(page, 'done', 20000)
  h.check('insert/in1: turno do pai e /btw em done', parent.ok && parentOk && done === 'done', `pai=${parent.ok && parentOk} estado=${done}`)
  await h.waitForMock((log) => settled(log), 20000)
  const entry = await waitFor(() => resolveSessionLog(env.E2E_SESSIONS_DIR, sessionIdOf(page) ?? ''), 15000, 100)
  if (entry === false) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)
  const parents0 = parentRequests(h.readMockLog()).length
  const sides0 = sideRequests(h.readMockLog()).length

  // --- in2: inserir no rascunho sem enviar -----------------------------
  h.trace('insert:in2')
  await typeDraft(page, 'abc ')
  const draftBefore = await composerDraft(page)
  await clickWhenStable(page, SEL.tid('btw-insert'))
  const liveInsert = await waitFor(async () => {
    const live = await liveText(page)
    return live.includes(englishText('btw.insert.done')) ? live : false
  }, 10000, 100)
  const draftAfter = await waitFor(async () => {
    const draft = await composerDraft(page)
    return draft.text.includes('abc') && draft.text.includes('BTW-ANSWER-') ? draft : false
  }, 10000, 100)
  const editable = await composerEditable(page)
  h.check(
    'insert/in2: btw-insert põe a resposta no rascunho (abc + BTW-ANSWER-) e o compositor segue editável',
    draftAfter !== false && editable && liveInsert !== false,
    `rascunhoAntes=${JSON.stringify(draftBefore.text.slice(0, 24))}`
      + ` rascunhoDepois=${JSON.stringify(String(draftAfter && draftAfter.text).slice(0, 80))}`
      + ` editável=${editable} anúncio=${liveInsert !== false}`,
  )

  // --- in3: zero mensagens novas ---------------------------------------
  h.trace('insert:in3')
  await h.waitForMock((log) => settled(log), 20000)
  const parents1 = parentRequests(h.readMockLog()).length
  const sides1 = sideRequests(h.readMockLog()).length
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  h.check(
    'insert/in3: 0 pedidos novos (pai e lateral) e JSONL do pai idêntico ao S0',
    parents1 === parents0 && sides1 === sides0 && s1.sha256 === s0.sha256,
    `pais=${parents0}→${parents1} laterais=${sides0}→${sides1} shaIgual=${s1.sha256 === s0.sha256}`,
  )
  await clearDraft(page)
  const occurrences = s1.text.split(Q1).length - 1
  h.check(
    'insert/in4: limpar o rascunho também não envia nada',
    (await composerDraft(page)).text.trim() === '',
    `rascunhoLimpo=${(await composerDraft(page)).text.trim() === ''}`,
  )

  // --- r2 ---------------------------------------------------------------
  h.trace('insert:r2')
  await h.waitForMock((log) => settled(log), 20000)
  const s2 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const commandEvents = s2.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  h.check(
    'insert/r2: JSONL do pai idêntico ao S0, 0 E2E_Q_* e 0 command/*',
    s2.sha256 === s0.sha256 && occurrences === 0 && commandEvents === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s2.sha256 === s0.sha256} Q=${occurrences} command=${commandEvents} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )

  await h.shot('01-insert')
  h.check('insert/tripwire: sem pageErrors nem bootWarnings', tripwire.ok(), tripwire.detail())
}
