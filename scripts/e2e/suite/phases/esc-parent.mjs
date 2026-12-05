/**
 * scripts/e2e/suite/phases/esc-parent.mjs — fase `esc-parent` da suíte F5.
 *
 * Prova a NÃO BLOQUEÂNCIA (R1) e o `Esc` local do cartão (N6/R2) com o pai
 * dentro de um passo de ferramenta longo:
 *
 * - **ep1** o pai roda `E2E_PARENT_SLEEP` (passo de ferramenta com 12 s de
 *   espera, Stop visível) e
 *   `/btw E2E_Q_EP1` termina em `done` em ≤ 6 s com o pai AINDA rodando: 0
 *   `turn/end` novo e nenhum evento novo filtrado (os 12 s do pai cobrem ep1+ep2;
 *   se o `done` passar de 6 s a fase FALHA com diagnóstico em vez de "passar
 *   por sorte");
 * - **ep2** clique em `btw-answer` + `Escape` ⇒ o cartão some e a sonda registra
 *   um `Escape` com `defaultPrevented === true`; ≤ 300 ms depois um `Escape` no
 *   compositor ⇒ após 1,5 s o Stop CONTINUA visível e nenhum `turn/end` novo
 *   saiu `aborted` (o `Esc` do cartão não alimenta a sequência de parada);
 * - **ep3** o pai termina (`PARENT-FINISHED` ≤ 30 s): o log final COMEÇA por
 *   `S0`, há um `turn/end` novo com `reason.kind === 'completed'` e a sequência
 *   de tipos novos (= `tool|assistant|turn|step|user|request/`) é IGUAL à de
 *   uma sessão-CONTROLE sem `/btw` (mesmo prompt, rodada antes);
 * - **ep4** R2: 0 ocorrências de `E2E_Q_EP1`, 0 `command/*` e mesma contagem de
 *   sessões (o `/btw` não tocou o fio do pai).
 *
 * @module suite/phases/esc-parent
 */

import { countSessions, readEvents, resolveSessionLog, stableLog, waitLog } from '../../lib/btw-log.mjs'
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
  waitFor,
  clickNewSession,
} from '../../lib/btw-page.mjs'
import { settled } from '../../lib/btw-mock.mjs'
import { escapeHandledCount, installEscapeProbe, readEscapeProbe } from '../../lib/suite-trail.mjs'
import { focusCard } from '../../lib/suite-page.mjs'
import { SEL } from '../../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'esc-parent', budgetMs: 120000, covers: ['R1', 'N6', 'R2'] }

/** Pergunta única da fase (nunca pode aparecer no log do pai). */
const Q = 'E2E_Q_EP1'
/** Botão de parada do turno do pai. */
const STOP = '[aria-label="Stop generating"]'
/** Filtro do contrato de "eventos do turno" (o mesmo do `parent-running`). */
const SESSION_EVENT = /^(tool|assistant|turn|step|user|request)\//

/**
 * Tipos filtrados de uma lista de eventos.
 * @param {{ type: string }[]} events - eventos do log.
 * @returns {string[]} os tipos.
 */
function filteredTypes(events) {
  return events.map((event) => event.type).filter((type) => typeof type === 'string' && SESSION_EVENT.test(type))
}

/**
 * Tipos do "ciclo de fechamento" do turno: do ÚLTIMO `tool/call` até o fim —
 * o trecho que o controle e o experimento percorrem igualmente.
 * @param {{ type: string }[]} events - eventos do log.
 * @returns {string[]} os tipos filtrados.
 */
function closureTypes(events) {
  let lastCall = -1
  events.forEach((event, index) => {
    if (event.type === 'tool/call') lastCall = index
  })
  return lastCall < 0 ? filteredTypes(events) : filteredTypes(events.slice(lastCall + 1))
}

/**
 * `true` quando o último `turn/end` do log traz `reason.kind === 'aborted'`.
 * @param {{ type: string, data?: unknown }[]} events - eventos do log.
 * @returns {boolean} a condição.
 */
function lastTurnAborted(events) {
  const ends = events.filter((event) => event.type === 'turn/end')
  const last = ends[ends.length - 1]
  if (last === undefined || typeof last.data !== 'object' || last.data === null) return false
  /** @type {{ reason?: { kind?: string } }} */
  const data = last.data
  return data.reason?.kind === 'aborted'
}

/**
 * Executa a fase `esc-parent`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await installEscapeProbe(page)
  await openApp(page)

  // --- CONTROLE: um turno E2E_PARENT_SLEEP sem /btw --------------------
  h.trace('esc-parent:controle')
  const control = await sendParent(page, 'E2E_PARENT_SLEEP')
  const controlOk = await waitChatContains(page, 'PARENT-FINISHED', 45000)
  await parentIdle(page, 60000)
  await h.waitForMock((log) => settled(log), 20000)
  const controlEntry = resolveSessionLog(env.E2E_SESSIONS_DIR, await sessionIdOf(page))
  if (controlEntry === undefined) throw new Error('Erro: log do controle não apareceu — Solução: confira a persistência do DSH')
  const controlLog = await stableLog(env.E2E_SESSIONS_DIR, controlEntry.id)
  const controlTypes = closureTypes(controlLog.events)
  h.check(
    'esc-parent/ep0: controle E2E_PARENT_SLEEP concluído (PARENT-FINISHED)',
    control.ok && controlOk,
    `attempts=${control.attempts} PARENT-FINISHED=${controlOk} tipos=${controlTypes.join('→').slice(0, 160)}`,
  )

  // --- EXPERIMENTO: sessão nova, mesmo passo lento ---------------------
  h.trace('esc-parent:experimento')
  await clickNewSession(page, { expectChange: true })
  const experiment = await sendParent(page, 'E2E_PARENT_SLEEP')
  if (!experiment.ok) throw new Error('Erro: E2E_PARENT_SLEEP não chegou ao experimento — Solução: veja o log do mock no relatório')
  const experimentEntry = resolveSessionLog(env.E2E_SESSIONS_DIR, await sessionIdOf(page))
  if (experimentEntry === undefined) throw new Error('Erro: log do experimento não apareceu — Solução: confira a persistência do DSH')
  await waitLog(
    env.E2E_SESSIONS_DIR,
    experimentEntry.id,
    (events) => events.filter((event) => event.type === 'tool/call').length > events.filter((event) => event.type === 'tool/result').length,
    30000,
  )
  const stopVisible = (await page.locator(STOP).count()) > 0
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, experimentEntry.id)
  const turnEnds0 = s0.types.filter((type) => type === 'turn/end').length
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)

  // --- ep1: /btw responde ANTES do fim do pai -------------------------
  h.trace('esc-parent:ep1 /btw')
  const btwStarted = Date.now()
  await sendBtw(page, `/btw ${Q}`)
  const done = await waitBtwState(page, 'done', 12000)
  const btwMs = Date.now() - btwStarted
  const stopAtDone = (await page.locator(STOP).count()) > 0
  const eventsAtDone = readEvents(experimentEntry.file)
  const turnEndsAtDone = eventsAtDone.filter((event) => event.type === 'turn/end').length
  h.check(
    'esc-parent/ep1: /btw conclui em done ≤ 6 s com o pai ainda rodando',
    done === 'done' && btwMs <= 6000 && stopVisible && stopAtDone,
    `estado=${done} total=${btwMs}ms stopAntes=${stopVisible} stopNoDone=${stopAtDone}`,
  )
  h.check(
    'esc-parent/ep1b: R1 — nenhum turn/end novo no log do pai durante o /btw',
    turnEndsAtDone === turnEnds0,
    `turn/end=${turnEnds0}→${turnEndsAtDone}`,
  )

  // --- ep2: Esc do cartão com preventDefault, sem parar o pai ---------
  h.trace('esc-parent:ep2 Esc')
  await focusCard(page)
  const firstEscAt = Date.now()
  await page.keyboard.press('Escape')
  const hidden = await waitFor(async () => (await page.locator(SEL.card).count()) === 0, 10000, 100)
  const probeAfterCardEsc = await readEscapeProbe(page)
  const handled = escapeHandledCount(probeAfterCardEsc)
  const composer = page.locator(SEL.composer).first()
  await composer.focus()
  if (!(await composerEditable(page))) throw new Error('Erro: compositor não está editável para o 2º Escape — Solução: veja o relatório da fase')
  await page.keyboard.press('Escape')
  const gapMs = Date.now() - firstEscAt
  const secondEscAt = Date.now()
  const parentStillRunning = await waitFor(async () => {
    if (Date.now() - secondEscAt < 1500) return false
    const stop = (await page.locator(STOP).count()) > 0
    const events = readEvents(experimentEntry.file)
    return stop && !lastTurnAborted(events) ? true : false
  }, 10000, 100)
  h.check(
    'esc-parent/ep2: Esc com o foco no cartão o esconde e chega ao window com defaultPrevented',
    Boolean(hidden) && handled >= 1 && gapMs <= 300,
    `escondido=${Boolean(hidden)} escapesComPreventDefault=${handled} sonda=${JSON.stringify(probeAfterCardEsc.bubble)} intervalo=${gapMs}ms`,
  )
  h.check(
    'esc-parent/ep2b: o Esc do cartão não alimenta a sequência de parada (Stop segue visível, sem turn/end aborted)',
    Boolean(parentStillRunning),
    `stopVisivelApos1s5=${Boolean(parentStillRunning)}`,
  )

  // --- ep3: o pai termina e o log novo casa com o CONTROLE -------------
  h.trace('esc-parent:ep3 conclusão')
  const finished = await waitChatContains(page, 'PARENT-FINISHED', 45000)
  await parentIdle(page, 60000)
  await h.waitForMock((log) => settled(log), 20000)
  const s2 = await stableLog(env.E2E_SESSIONS_DIR, experimentEntry.id)
  const startsWithS0 = s2.text.startsWith(s0.text)
  const newEvents = s2.events.slice(s0.events.length)
  const newTurnEnds = newEvents.filter((event) => event.type === 'turn/end')
  const lastTurnEnd = newTurnEnds[newTurnEnds.length - 1]
  const turnEndData = lastTurnEnd !== undefined && typeof lastTurnEnd.data === 'object' && lastTurnEnd.data !== null
    ? /** @type {{ reason?: { kind?: string } }} */ (lastTurnEnd.data)
    : undefined
  const reason = turnEndData?.reason?.kind
  const newTypes = filteredTypes(newEvents)
  h.check(
    'esc-parent/ep3: pai termina sozinho, log começa por S0 e turn/end novo completed',
    finished && startsWithS0 && newTurnEnds.length >= 1 && reason === 'completed',
    `PARENT-FINISHED=${finished} startsWithS0=${startsWithS0} turn/end=${newTurnEnds.length} reason=${String(reason)}`,
  )
  h.check(
    'esc-parent/ep3b: sequência de eventos novos idêntica à sessão-CONTROLE sem /btw',
    JSON.stringify(newTypes) === JSON.stringify(controlTypes),
    `novos=[${newTypes.join(',')}] controle=[${controlTypes.join(',')}]`,
  )

  // --- ep4: R2 ----------------------------------------------------------
  h.trace('esc-parent:ep4 R2')
  const occurrences = s2.text.split(Q).length - 1
  const commandEvents = s2.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  h.check(
    'esc-parent/r2: 0 E2E_Q_EP1, 0 command/* e mesma contagem de sessões',
    occurrences === 0 && commandEvents === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0 && startsWithS0,
    `Q=${occurrences} command=${commandEvents} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)} startsWithS0=${startsWithS0}`,
  )

  await h.shot('01-esc-parent')
  h.check('esc-parent/tripwire: sem pageErrors nem bootWarnings', tripwire.ok(), tripwire.detail())
}
