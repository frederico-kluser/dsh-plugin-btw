/**
 * scripts/e2e/suite/phases/restart-a.mjs — fase `restart-a` da suíte F5.
 *
 * Primeira metade do testes de REINÍCIO do servidor (R6/R2) — roda no MESMO
 * `E2E_ROOT` que `restart-b`, mas em outra invocação do `with-server.sh` (o
 * processo do servidor é morto e recriado):
 *
 * - **ra1** turno do pai com o prompt `E2E_RESTART_PARENT` (`PARENT-OK`);
 * - **ra2** `/btw E2E_Q_RA1` ⇒ `done` (texto `T1`);
 * - **ra3** grava `saveState({ parentId, s0Len, s0Sha, t1 })` em
 *   `$OUT_DIR/suite-state.json` (0600) e confere o round-trip;
 * - **ra4** o cartão declara `data-btw-session` = `parentId`;
 * - **r2** JSONL do pai idêntico ao `S0`, 0 `E2E_Q_RA1`, 0 `command/*`.
 *
 * @module suite/phases/restart-a
 */

import { countSessions, resolveSessionLog, stableLog } from '../../lib/btw-log.mjs'
import { settled } from '../../lib/btw-mock.mjs'
import {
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
import { loadState, saveState } from '../../lib/suite-state.mjs'
import { answerText } from '../../lib/suite-page.mjs'
import { SEL } from '../../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'restart-a', budgetMs: 90000, covers: ['R6', 'R2'] }

/** Pergunta única da fase (nunca pode aparecer no log do pai). */
const Q1 = 'E2E_Q_RA1'
/** Prompt do pai que a fase `b` retoma a frio. */
const PARENT_PROMPT = 'E2E_RESTART_PARENT'

/**
 * Executa a fase `restart-a`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- ra1: turno do pai -----------------------------------------------
  h.trace('restart-a:ra1')
  const parent = await sendParent(page, PARENT_PROMPT)
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('restart-a/ra1: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)
  await h.waitForMock((log) => settled(log), 20000)
  const parentId = await sessionIdOf(page)
  const entry = await waitFor(() => resolveSessionLog(env.E2E_SESSIONS_DIR, parentId ?? ''), 15000, 100)
  if (entry === false || parentId === null) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)

  // --- ra2: /btw done e T1 ---------------------------------------------
  h.trace('restart-a:ra2 /btw')
  await sendBtw(page, `/btw ${Q1}`)
  const done = await waitBtwState(page, 'done', 20000)
  const t1 = (await answerText(page)).trim()
  h.check(
    'restart-a/ra2: /btw termina em done com o texto T1',
    done === 'done' && t1.includes('BTW-ANSWER-'),
    `estado=${done} T1=${JSON.stringify(t1.slice(0, 40))}`,
  )

  // --- ra3: estado para a fase b ---------------------------------------
  h.trace('restart-a:ra3 estado')
  const savedPath = saveState(env, {
    parentId,
    s0Len: s0.text.length,
    s0Sha: s0.sha256,
    t1,
    sessions: sessions0,
    savedAt: new Date().toISOString(),
  })
  const roundTrip = loadState(env)
  h.check(
    'restart-a/ra3: estado gravado (parentId + s0Sha + T1) e relido com sucesso',
    roundTrip !== null && roundTrip.parentId === parentId && roundTrip.s0Sha === s0.sha256 && roundTrip.t1 === t1
      && typeof roundTrip.s0Len === 'number' && roundTrip.s0Len > 0,
    `arquivo=${savedPath} parentId=${String(parentId)} s0Len=${s0.text.length}`,
  )

  // --- ra4: o cartão pertence à sessão em tela -------------------------
  h.trace('restart-a:ra4 sessão do cartão')
  const card = await h.page.locator(SEL.card).first()
  const cardSession = await card.getAttribute('data-btw-session').catch(() => null)
  h.check(
    'restart-a/ra4: data-btw-session do cartão = sessionId do pai',
    cardSession === parentId,
    `cartão=${String(cardSession)} pai=${String(parentId)}`,
  )

  // --- r2 ---------------------------------------------------------------
  h.trace('restart-a:r2')
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const occurrences = s1.text.split(Q1).length - 1
  const commandEvents = s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  h.check(
    'restart-a/r2: JSONL do pai idêntico ao S0, 0 E2E_Q_RA1 e 0 command/*',
    s1.sha256 === s0.sha256 && occurrences === 0 && commandEvents === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences} command=${commandEvents}`,
  )

  await h.shot('01-restart-a')
  h.check('restart-a/tripwire: sem pageErrors nem bootWarnings', tripwire.ok(), tripwire.detail())
}
