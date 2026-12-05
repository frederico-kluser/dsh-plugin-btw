/**
 * scripts/e2e/phases/parent-running.mjs — fase `parent-running` do E2E de browser.
 *
 * Prova o requisito R1 (a pergunta lateral não espera nem interrompe o agente em
 * um passo aberto) e a invariante R2 durante um turno EM ANDAMENTO:
 *
 * 1. CONTROLE (sessão de boot): `E2E_PARENT_SLEEP` sem `/btw` ⇒ o log do pai dá
 *    `controlTypes` (tipos do ciclo `tool/call → tool/result → assistant →
 *    turn/end`) e `controlParentRequests`;
 * 2. EXPERIMENTO (sessão nova criada por "New session", os `n` do mock separam
 *    os pedidos): `E2E_PARENT_SLEEP`, espera de `tool/call` SEM `tool/result`;
 *    `S0 = stableLog` (o instante do passo aberto);
 * 3. `/btw E2E_Q_PR1` ⇒ compositor livre ≤ 3 s e `done` ≤ 10 s, com "Stop
 *    generating" ainda visível, `turn/end` do log igual a `turnEnds0` e
 *    `[data-queue-dock]` ausente (R1: nada entrou no inbox/fila);
 * 4. R2: `stableLog` depois com `sha256` IDÊNTICO ao `S0` e 0 ocorrências de
 *    `Q`; R3/R5 no fio: `toolsSha` do pai, `prefixOk` e `messageCount ===
 *    pai.messageCount + 1` (corte antes do assistant pendente);
 * 5. o pai termina sozinho: o log final COMEÇA por `S0` (`startsWith`), um
 *    `turn/end` novo com `reason.kind !== 'aborted'` e os tipos dos eventos
 *    novos iguais aos do controle;
 * 6. o experimento fez o mesmo número de pedidos do pai que o controle.
 *
 * @module phases/parent-running
 */

import { countSessions, findSessionLog, readEvents, resolveSessionLog, stableLog, waitLog } from '../lib/btw-log.mjs'
import {
  clickNewSession,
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
} from '../lib/btw-page.mjs'
import { parentRequests, prefixOk, settled, sideRequests } from '../lib/btw-mock.mjs'
import { SEL } from '../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'parent-running', budgetMs: 90000 }

/** Pergunta única da fase (nunca pode aparecer no log do pai). */
const Q = 'E2E_Q_PR1'
/** Padrão de tipos de evento da sessão (o mesmo filtro do critério p4). */
const SESSION_EVENT = /^(tool|assistant|turn|step|user|request)\//
/** Botão de parada do turno do pai. */
const STOP = '[aria-label="Stop generating"]'

/**
 * Tipos filtrados de uma lista de eventos.
 * @param {{ type: string }[]} events - eventos do log.
 * @returns {string[]} os tipos (na ordem).
 */
function filteredTypes(events) {
  return events.map((event) => event.type).filter((type) => typeof type === 'string' && SESSION_EVENT.test(type))
}

/**
 * Tipos do "ciclo de fechamento" do turno: do ÚLTIMO `tool/call` até o fim.
 * É o trecho que o controle e o experimento percorrem identicamente (o
 * experimento é fotografado no meio desse ciclo pelo `S0`).
 * @param {{ type: string }[]} events - eventos do log do controle.
 * @returns {string[]} os tipos filtrados.
 */
function closureTypes(events) {
  let lastCall = -1
  events.forEach((event, index) => {
    if (event.type === 'tool/call') lastCall = index
  })
  if (lastCall < 0) return filteredTypes(events)
  return filteredTypes(events.slice(lastCall + 1))
}

/**
 * Executa a fase `parent-running`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- CONTROLE: um turno E2E_PARENT_SLEEP sem /btw ----------------------
  h.trace('parent-running: controle')
  const controlSend = await sendParent(page, 'E2E_PARENT_SLEEP')
  const controlFinished = await waitChatContains(page, 'PARENT-FINISHED', 40000)
  await parentIdle(page, 60000)
  h.check(
    'parent-running: controle entregue e concluído (PARENT-FINISHED)',
    controlSend.ok && controlFinished,
    `attempts=${controlSend.attempts} sentinel=${controlSend.sentinel} PARENT-FINISHED=${controlFinished}`,
  )
  await h.waitForMock((log) => settled(log), 20000)
  const controlEntry = resolveSessionLog(env.E2E_SESSIONS_DIR, await sessionIdOf(page))
  if (controlEntry === undefined) throw new Error('Erro: log do controle não apareceu — Solução: confira a persistência do DSH')
  const controlLog = await stableLog(env.E2E_SESSIONS_DIR, controlEntry.id)
  const controlTypes = closureTypes(controlLog.events)
  const controlAllTypes = filteredTypes(controlLog.events)
  const controlParentRequests = parentRequests(h.readMockLog()).length
  const controlParents = parentRequests(h.readMockLog())
  const controlLastN = controlParents[controlParents.length - 1]?.n ?? 0
  h.check(
    'parent-running: controle gravou o ciclo tool/call→tool/result→turn/end',
    controlAllTypes.includes('tool/call') && controlAllTypes.includes('tool/result') && controlAllTypes.includes('turn/end'),
    controlAllTypes.join('→').slice(0, 240),
  )

  // --- EXPERIMENTO: sessão nova, mesmo turno lento -----------------------
  h.trace('parent-running: experimento')
  const experimentSessionId = await clickNewSession(page, { expectChange: true })
  if (experimentSessionId === null) throw new Error('Erro: "New session" não criou sessão — Solução: confira o relatório da fase')
  const experimentSend = await sendParent(page, 'E2E_PARENT_SLEEP')
  if (!experimentSend.ok) {
    h.check('parent-running: experimento entregue (sentinel)', false, `attempts=${experimentSend.attempts}`)
    throw new Error('Erro: E2E_PARENT_SLEEP não chegou ao experimento — Solução: veja o log do mock no relatório')
  }
  const experimentEntry = resolveSessionLog(env.E2E_SESSIONS_DIR, experimentSessionId)
  if (experimentEntry === undefined) throw new Error('Erro: log do experimento não apareceu — Solução: confira a persistência do DSH')
  await waitLog(
    env.E2E_SESSIONS_DIR,
    experimentEntry.id,
    (events) => events.filter((event) => event.type === 'tool/call').length > events.filter((event) => event.type === 'tool/result').length,
    30000,
  )
  const stopVisible = (await page.locator(STOP).count()) > 0
  h.check('parent-running: experimento em passo aberto (tool/call sem result)', stopVisible, `Stop visível=${stopVisible}`)

  // S0: log estável NO PASSO ABERTO.
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, experimentEntry.id)
  const turnEnds0 = s0.types.filter((type) => type === 'turn/end').length
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)

  // --- /btw com o pai rodando --------------------------------------------
  h.trace('parent-running:/btw')
  const btwStarted = Date.now()
  await sendBtw(page, `/btw ${Q}`)
  const clearMs = await waitDraftCleared(page, 3000)
  const done = await waitBtwState(page, 'done', 12000)
  const btwMs = Date.now() - btwStarted

  // p1 (R1): no instante do `done` o pai segue rodando, sem turn/end novo e
  // sem fila/inbox; o ACK liberou o compositor.
  const stopAtDone = (await page.locator(STOP).count()) > 0
  const eventsAtDone = readEvents(experimentEntry.file)
  const turnEndsAtDone = eventsAtDone.filter((event) => event.type === 'turn/end').length
  const queueDock = await page.locator(SEL.queueDock).count()
  h.check(
    'parent-running: p1 /btw conclui em ≤ 10 s com o pai ainda rodando',
    clearMs !== null && done === 'done' && btwMs <= 10000 && stopAtDone,
    `limpoEm=${clearMs} estado=${done} total=${btwMs}ms stop=${stopAtDone}`,
  )
  h.check(
    'parent-running: p1 R1 sem turn/end novo e sem fila',
    turnEndsAtDone === turnEnds0 && queueDock === 0,
    `turn/end=${turnEnds0}→${turnEndsAtDone} queueDock=${queueDock}`,
  )

  // p2 (R2): o JSONL do pai não mudou durante o /btw.
  await h.waitForMock((log) => settled(log), 20000)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, experimentEntry.id)
  const occurrences = s1.text.split(Q).length - 1
  h.check(
    'parent-running: p2 R2 JSONL do pai idêntico (passo aberto)',
    s1.sha256 === s0.sha256 && occurrences === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences}`,
  )

  // p3 (R3/R5 no fio): toolsSha do pai, prefixo byte-a-byte e +1 mensagem.
  const mockLog = h.readMockLog()
  const sides = sideRequests(mockLog)
  const side = sides[sides.length - 1]
  const parents = parentRequests(mockLog)
  const lastParent = parents[parents.length - 1]
  const wireOk = sides.length === 1 && side !== undefined && lastParent !== undefined
    && side.toolsSha === lastParent.toolsSha
    && prefixOk(lastParent, side)
    && side.messageCount === lastParent.messageCount + 1
  h.check(
    'parent-running: p3 R3/R5 no fio (tools/prefixo/+1)',
    wireOk,
    `laterais=${sides.length} toolsIgual=${side?.toolsSha === lastParent?.toolsSha} msgs=${lastParent?.messageCount}→${side?.messageCount}`,
  )

  // p4: o pai termina sozinho; o log final começa por S0 e um turn/end novo
  // não-aborted; os tipos dos eventos novos são os do controle.
  const finished = await waitChatContains(page, 'PARENT-FINISHED', 45000)
  await parentIdle(page, 60000)
  await h.waitForMock((log) => settled(log), 20000)
  const s2 = await stableLog(env.E2E_SESSIONS_DIR, experimentEntry.id)
  const startsWithS0 = s2.text.startsWith(s0.text)
  const newEvents = s2.events.slice(s0.events.length)
  const newTurnEnds = newEvents.filter((event) => event.type === 'turn/end')
  const lastTurnEnd = newTurnEnds[newTurnEnds.length - 1]
  // O `reason` do `turn/end` vive em `event.data.reason` (types.ts do DSH).
  const turnEndData = lastTurnEnd !== undefined && typeof lastTurnEnd.data === 'object' && lastTurnEnd.data !== null
    ? /** @type {{ reason?: { kind?: string } }} */ (lastTurnEnd.data)
    : undefined
  const lastReason = turnEndData?.reason?.kind
  h.check(
    'parent-running: p4 pai termina sozinho e log começa por S0',
    finished && startsWithS0 && newTurnEnds.length >= 1 && lastReason !== 'aborted',
    `PARENT-FINISHED=${finished} startsWithS0=${startsWithS0} turn/end novos=${newTurnEnds.length} reason=${String(lastReason)}`,
  )
  const newTypes = filteredTypes(newEvents)
  h.check(
    'parent-running: p4 tipos dos eventos novos = controle',
    JSON.stringify(newTypes) === JSON.stringify(controlTypes),
    `novos=[${newTypes.join(',')}] controle=[${controlTypes.join(',')}]`,
  )

  // p5: o experimento fez o mesmo número de pedidos do pai que o controle.
  const experimentParents = parentRequests(h.readMockLog()).filter((request) => request.n > controlLastN)
  h.check(
    'parent-running: p5 nº de requests do pai = controle',
    experimentParents.length === controlParentRequests,
    `experimento=${experimentParents.length} controle=${controlParentRequests}`,
  )

  await h.shot('01-done')
  h.check('parent-running: tripwire limpo', tripwire.ok(), tripwire.detail())
}
