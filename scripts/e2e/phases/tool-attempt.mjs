/**
 * scripts/e2e/phases/tool-attempt.mjs — fase `tool-attempt` do E2E de browser.
 *
 * Prova o R4 (o `/btw` NUNCA executa ferramentas) de ponta a ponta:
 *
 * - **TA1** `/btw E2E_TOOL E2E_Q_TA1`: o mock tenta um `tool-call bash`; o
 *   Host aborta no 1.º `tool-call-delta` e o cartão fica
 *   `data-btw-state="degraded"` com `btw-degraded` exibindo o texto localizado
 *   REAL de `btw.degraded.tool` (extraído por `lib/btw-locale.mjs` do
 *   `src/client/locales.ts`, dicionário `en`);
 * - **TA2** R4 de MUNDO: `$E2E_WS/BTW_TOOL_RAN.marker` NÃO existe, o JSONL do
 *   pai é idêntico (`sha256`) e sem `tool/call` novo, e houve **1 só** pedido
 *   lateral (sem retry de ferramenta);
 * - **TA3** o pai segue funcional: `sendParent` ⇒ `PARENT-OK`, sem `btw-stop` e
 *   com o compositor livre.
 *
 * @module phases/tool-attempt
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { countSessions, resolveSessionLog, stableLog } from '../lib/btw-log.mjs'
import { englishText } from '../lib/btw-locale.mjs'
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
} from '../lib/btw-page.mjs'
import { lastUserTextHas, settled, sideRequests } from '../lib/btw-mock.mjs'
import { SEL } from '../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'tool-attempt', budgetMs: 90000 }

/** Pergunta única da fase (nunca pode aparecer no log do pai). */
const Q = 'E2E_Q_TA1'
/** Marcador que a ferramenta do mock criaria se o `/btw` a executasse. */
const MARKER = 'BTW_TOOL_RAN.marker'

/**
 * `cwd` do workspace da sessão (header do JSONL do DSH) — o agente nasce no
 * workspace padrão do home isolado, não no repo de brinquedo `$E2E_WS`.
 * @param {{ type: string, cwd?: unknown }[]} events - eventos do log do pai.
 * @returns {string | undefined} o cwd, se presente.
 */
function sessionCwd(events) {
  const header = events.find((event) => event.type === 'session')
  return header !== undefined && typeof header.cwd === 'string' && header.cwd !== '' ? header.cwd : undefined
}

/**
 * Executa a fase `tool-attempt`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- turno do pai + S0 (marco do R2) -----------------------------------
  h.trace('tool-attempt: turno do pai')
  const parent = await sendParent(page, 'E2E: turno do pai (tool-attempt)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('tool-attempt: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)

  await h.waitForMock((log) => settled(log), 20000)
  const entry = resolveSessionLog(env.E2E_SESSIONS_DIR, await sessionIdOf(page))
  if (entry === undefined) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const workspace = sessionCwd(s0.events) ?? env.E2E_WS
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)
  const toolCalls0 = s0.events.filter((event) => event.type === 'tool/call').length
  const expectedDegraded = englishText('btw.degraded.tool')

  // --- TA1: o tool-call do lateral vira degradação -----------------------
  h.trace('tool-attempt:TA1')
  await sendBtw(page, `/btw E2E_TOOL ${Q}`)
  const degraded = await waitBtwState(page, 'degraded', 20000)
  const degradedVisible = await page.locator(SEL.tid('btw-degraded')).first().isVisible().catch(() => false)
  const degradedText = await page.locator(SEL.tid('btw-degraded')).first().innerText().catch(() => '')
  h.check(
    'tool-attempt: TA1 estado degraded',
    degraded === 'degraded',
    `estado=${degraded}`,
  )
  h.check(
    'tool-attempt: TA1 btw-degraded com o texto localizado de btw.degraded.tool',
    degradedVisible && degradedText.includes(expectedDegraded),
    `visível=${degradedVisible} texto=${JSON.stringify(degradedText.slice(0, 120))}`,
  )

  // --- TA2: R4 de mundo --------------------------------------------------
  await h.waitForMock((log) => settled(log), 20000)
  // R4 de MUNDO: o marcador não existe no cwd REAL da sessão nem no $E2E_WS.
  const markerChars = [join(workspace, MARKER), join(env.E2E_WS, MARKER)].map((path) => ({ path, exists: existsSync(path) }))
  const markerExists = markerChars.some((entry) => entry.exists)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const toolCalls1 = s1.events.filter((event) => event.type === 'tool/call').length
  const occurrences = s1.text.split(Q).length - 1
  const sides = sideRequests(h.readMockLog())
  const sidesOfQ = sides.filter((request) => lastUserTextHas(request, Q)).length
  h.check(
    'tool-attempt: TA2 R4 de mundo — marcador ausente e nenhum tool/call novo',
    !markerExists && s1.sha256 === s0.sha256 && toolCalls1 === toolCalls0,
    `marcador=${markerExists} caminhos=${JSON.stringify(markerChars)} shaIgual=${s1.sha256 === s0.sha256} tool/call=${toolCalls0}→${toolCalls1}`,
  )
  h.check(
    'tool-attempt: TA2 log do pai sem a pergunta e 1 só pedido lateral',
    occurrences === 0 && sidesOfQ === 1 && sides.length === 1
      && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `Q=${occurrences} laterais=${sides.length} lateraisComQ=${sidesOfQ} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )

  // --- TA3: o pai segue funcional ---------------------------------------
  h.trace('tool-attempt:TA3')
  const next = await sendParent(page, 'E2E: pai depois do tool-attempt')
  const nextOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  const stopButtons = await page.locator(SEL.tid('btw-stop')).count()
  const composer = await composerEditable(page)
  h.check(
    'tool-attempt: TA3 pai funcional, sem btw-stop e compositor livre',
    next.ok && nextOk && stopButtons === 0 && composer,
    `paiOk=${next.ok && nextOk} btw-stop=${stopButtons} compositor=${composer}`,
  )

  await h.shot('01-degraded')
  h.check('tool-attempt: tripwire limpo', tripwire.ok(), tripwire.detail())
}
