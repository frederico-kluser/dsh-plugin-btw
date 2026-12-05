/**
 * scripts/e2e/suite/phases/reload-reopen.mjs — fase `reload-reopen` da suíte F5.
 *
 * Prova o ciclo de vida do `/btw` através de um `reload` da PÁGINA (R6/R7/R2):
 *
 * - **rr1** turno do pai + `/btw E2E_Q_RR1` ⇒ `done` (texto `T1`);
 * - **rr2** `page.reload()` + `acknowledgeReload()` ⇒ o cartão NÃO está montado
 *   (sem fantasma) e o compositor volta operante — o estado do cliente morre com
 *   a origem, mas o fio do Host sobrevive;
 * - **rr3** `/btw` VAZIO ⇒ o cartão reabre com o MESMO `T1` (hidratação
 *   assíncrona do `status`+`list` do Host), com 1 linha e 0 pedidos novos no
 *   mock; o `data-btw-state` observado fica registrado;
 * - **rr4** `/btw E2E_Q_RR2` depois do reload ⇒ `done` com 2 linhas;
 * - **r2** JSONL do pai idêntico ao `S0`, 0 `E2E_Q_*` e 0 `command/*`.
 *
 * O tripwire tolera SÓ `connection lost` depois do reload intencional (mesma
 * política da fase `reload` da F2-09).
 *
 * @module suite/phases/reload-reopen
 */

import { countSessions, resolveSessionLog, stableLog } from '../../lib/btw-log.mjs'
import { settled, sideRequests } from '../../lib/btw-mock.mjs'
import {
  composerEditable,
  dismissBootNotice,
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
} from '../../lib/btw-page.mjs'
import { answerText, reopenEmpty } from '../../lib/suite-page.mjs'
import { saveNote } from '../../lib/suite-state.mjs'
import { SEL } from '../../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'reload-reopen', budgetMs: 90000, covers: ['R6', 'R7', 'R2'] }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_RR1'
const Q2 = 'E2E_Q_RR2'

/**
 * Espera a shell e o compositor voltarem DEPOIS de um reload já disparado.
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
  await dismissBootNotice(page, 15000).catch(() => {})
  return Boolean(await waitFor(() => composerEditable(page), ms, 250))
}

/**
 * Executa a fase `reload-reopen`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- rr1: turno do pai + /btw done -----------------------------------
  h.trace('reload-reopen:rr1')
  const parent = await sendParent(page, 'E2E: turno do pai (reload-reopen)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('reload-reopen/rr1: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)
  await h.waitForMock((log) => settled(log), 20000)
  const entry = await waitFor(() => resolveSessionLog(env.E2E_SESSIONS_DIR, sessionIdOf(page) ?? ''), 15000, 100)
  if (entry === false) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)
  await sendBtw(page, `/btw ${Q1}`)
  const done1 = await waitBtwState(page, 'done', 20000)
  const t1 = (await answerText(page)).trim()
  const sides0 = sideRequests(h.readMockLog()).length
  h.check(
    'reload-reopen/rr2: /btw inicial termina em done (T1)',
    done1 === 'done' && t1.includes('BTW-ANSWER-'),
    `estado=${done1} T1=${JSON.stringify(t1.slice(0, 40))}`,
  )

  // --- rr2: reload ⇒ sem cartão fantasma, compositor operante ----------
  h.trace('reload-reopen:rr3 reload')
  tripwire.acknowledgeReload()
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
  const afterReload = await waitAfterReload(page)
  const cardAbsent = Boolean(await waitFor(async () => (await page.locator(SEL.card).count()) === 0, 10000, 100))
  h.check(
    'reload-reopen/rr3: reload sem cartão fantasma e compositor operante',
    afterReload && cardAbsent,
    `shellCompositor=${afterReload} cartãoAusente=${cardAbsent}`,
  )

  // --- rr3: /btw vazio reabre a MESMA troca (hidratação do Host) -------
  h.trace('reload-reopen:rr4 /btw vazio')
  const reopened = await reopenEmpty(page)
  const hydrated = Boolean(await waitFor(async () => {
    const current = (await answerText(page)).trim()
    return current === t1 && t1 !== ''
  }, 12000, 100))
  const rows = await page.locator(SEL.tid('btw-thread-row')).count()
  await h.waitForMock((log) => settled(log), 20000)
  const sidesAfterReopen = sideRequests(h.readMockLog()).length
  h.check(
    'reload-reopen/rr4: /btw vazio reabre o MESMO texto (T1), 1 linha e 0 pedidos novos',
    reopened.count === 1 && hydrated && rows === 1 && sidesAfterReopen === sides0,
    `visível=${reopened.count === 1} mesmoTexto=${hydrated} estado=${reopened.state} linhas=${rows} laterais=${sides0}→${sidesAfterReopen}`,
  )
  saveNote(env, 'reloadReopenState', String(reopened.state))

  // --- rr4: /btw novo depois do reload ---------------------------------
  h.trace('reload-reopen:rr5 /btw novo')
  // Um reload pode voltar ao hero; garante histórico do pai na sessão em tela.
  const parent2 = await sendParent(page, 'E2E: turno depois do reload')
  await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  await h.waitForMock((log) => settled(log), 20000)
  await sendBtw(page, `/btw ${Q2}`)
  const done2 = await waitBtwState(page, 'done', 20000)
  const rows2 = await page.locator(SEL.tid('btw-thread-row')).count()
  const answer2 = (await answerText(page)).trim()
  h.check(
    'reload-reopen/rr5: /btw novo depois do reload termina em done com 2 linhas',
    parent2.ok && done2 === 'done' && rows2 === 2 && answer2 !== t1 && answer2.includes('BTW-ANSWER-'),
    `estado=${done2} linhas=${rows2} respostaNova=${answer2 !== t1}`,
  )

  // --- r2 ---------------------------------------------------------------
  h.trace('reload-reopen:r2')
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const occurrences = [Q1, Q2].reduce((total, token) => total + s1.text.split(token).length - 1, 0)
  const commandEvents = s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  const startsWithS0 = s1.text.startsWith(s0.text)
  h.check(
    'reload-reopen/r2: JSONL do pai começa por S0, 0 E2E_Q_* e 0 command/*',
    startsWithS0 && occurrences === 0 && commandEvents === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `startsWithS0=${startsWithS0} Q=${occurrences} command=${commandEvents} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )

  await h.shot('01-reload-reopen')
  h.check('reload-reopen/tripwire: sem pageErrors/bootWarnings (só connection lost pós-reload)', tripwire.ok(), tripwire.detail())
}
