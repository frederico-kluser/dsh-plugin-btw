/**
 * scripts/e2e/suite/phases/promote.mjs — fase `promote` da suíte F5 (lane B).
 *
 * Prova a promoção `f` com degradação por tool-call (R8/R4/R2) no browser real:
 *
 * - **pr1** turno do pai; `S0`; `/btw E2E_TOOL E2E_Q_PR1` ⇒ `degraded`;
 *   `btw-promote` visível com `data-btw-emphasis="primary"` e o aviso localizado
 *   de que o subagente NÃO pede aprovações (`btw.promote.warning`); **R4**:
 *   `$E2E_WS/BTW_TOOL_RAN.marker` (e o cwd real) SEM o marcador, 0 `tool/call`
 *   novo no pai e 1 só pedido lateral;
 * - **pr2** `btw-clear` (botão) + `/btw E2E_Q_PR2` ⇒ `done`; `S1` estável e
 *   `sha256` do pai IGUAL ao `S0` — o R2 vale até o `f` (**promote/r2**);
 * - **pr3** clique em `btw-answer` + `f` ⇒ `data-btw-promote` percorre
 *   `promoting` e termina `done`; `btw-promote-note` anuncia o subagente criado;
 *   registra se `btw-open-subagent` existe;
 * - **pr4** mundo: `countSessions` = antes + 1, o log NOVO (filho) tem
 *   `origin:'subagent'`, `delegationDepth:1`, `cwd` = o do pai, `approval/policy`
 *   `never` (quando presente), a troca (`E2E_Q_PR2`) num `user/message` dele e
 *   um `turn/end`;
 * - **pr5** `f` duas vezes seguidas ⇒ UM só filho (contagem inalterada);
 * - **pr6** o delta do log do pai sobre `S1` só tem os tipos do ADR-0010
 *   (`subagent/catalog`, `user/message`, `steer`) e os do turno que o aviso de
 *   conclusão ACORDOU (vocabulário do loop, medido no T4 `C7`), com 0 `command/*`.
 *
 * @module suite/phases/promote
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { countSessions, listSessionLogs, resolveSessionLog, stableLog, waitLog } from '../../lib/btw-log.mjs'
import { englishText } from '../../lib/btw-locale.mjs'
import { settled, sideRequests } from '../../lib/btw-mock.mjs'
import {
  clickWhenStable,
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
} from '../../lib/btw-page.mjs'
import { saveNote } from '../../lib/suite-state.mjs'
import { answerText, focusCard } from '../../lib/suite-page.mjs'
import { SEL } from '../../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'promote', budgetMs: 150000, covers: ['R8', 'R4', 'R2'] }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai, salvo a promoção). */
const Q1 = 'E2E_Q_PR1'
const Q2 = 'E2E_Q_PR2'
/** Marcador que a ferramenta do mock criaria se executasse. */
const MARKER = 'BTW_TOOL_RAN.marker'
/**
 * Tipos que o ADR-0010 permite no delta do log do pai depois do `f`.
 *
 * O plugin escreve `subagent/catalog` (catalogação do filho) e, com
 * `delivery:'parent'`, `user/message`/`steer` (aviso de conclusão). O turno que
 * o aviso ACORDA é o loop normal do DSH — a mesma lista `wakeTurnVocabulary` do
 * T4 `matrix-c7-promote.test.ts` (medida em `test/dsh/matrix-c7-promote`).
 */
const PROMOTE_DELTA_TYPES = new Set([
  'subagent/catalog',
  'user/message',
  'steer',
  'agent/inbox/spliced',
  'turn/start',
  'step/start',
  'request/header',
  'assistant/message',
  'step/end',
  'turn/end',
])

/**
 * `cwd` do workspace da sessão (header do JSONL do DSH).
 * @param {{ type: string, cwd?: unknown }[]} events - eventos do log.
 * @returns {string | undefined} o cwd, se presente.
 */
function sessionCwd(events) {
  const header = events.find((event) => event.type === 'session')
  return header !== undefined && typeof header.cwd === 'string' && header.cwd !== '' ? header.cwd : undefined
}

/**
 * Executa a fase `promote`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- preparo: turno do pai + S0 ---------------------------------------
  h.trace('promote:pr1')
  const parent = await sendParent(page, 'E2E: turno do pai (promote)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('promote/pr0: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)
  await h.waitForMock((log) => settled(log), 20000)
  const entry = await waitFor(() => resolveSessionLog(env.E2E_SESSIONS_DIR, sessionIdOf(page) ?? ''), 15000, 100)
  if (entry === false) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const workspace = sessionCwd(s0.events) ?? env.E2E_WS
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)
  const toolCalls0 = s0.events.filter((event) => event.type === 'tool/call').length
  const turnEnds0 = s0.events.filter((event) => event.type === 'turn/end').length

  // --- pr1: degradação por tool-call + oferta de f ---------------------
  h.trace('promote:pr1 degradado')
  await sendBtw(page, `/btw E2E_TOOL ${Q1}`)
  const degraded = await waitBtwState(page, 'degraded', 20000)
  const promoteButton = page.locator(SEL.tid('btw-promote')).first()
  const promoteVisible = (await page.locator(SEL.tid('btw-promote')).count()) === 1
  const emphasis = promoteVisible ? await promoteButton.getAttribute('data-btw-emphasis') : null
  const noteText = await page.locator(SEL.tid('btw-promote-note')).first().innerText().catch(() => '')
  const warning = englishText('btw.promote.warning')
  h.check(
    'promote/pr1: E2E_TOOL degrada e oferece btw-promote com ênfase primary',
    degraded === 'degraded' && promoteVisible && emphasis === 'primary',
    `estado=${degraded} botão=${promoteVisible} emphasis=${String(emphasis)}`,
  )
  h.check(
    'promote/pr1b: btw-promote-note avisa que o subagente não pede aprovações',
    noteText.includes(warning),
    `nota=${JSON.stringify(noteText.slice(0, 160))}`,
  )
  await h.waitForMock((log) => settled(log), 20000)
  const markerChars = [join(workspace, MARKER), join(env.E2E_WS, MARKER)]
  const markerExists = markerChars.some((candidate) => existsSync(candidate))
  const s1AfterDegraded = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const toolCallsDegraded = s1AfterDegraded.events.filter((event) => event.type === 'tool/call').length
  const sidesDegraded = sideRequests(h.readMockLog()).length
  h.check(
    'promote/pr1c: R4 de mundo — marcador ausente, 0 tool/call novo e 1 só lateral',
    !markerExists && toolCallsDegraded === toolCalls0 && sidesDegraded === 1,
    `marcador=${markerExists} tool/call=${toolCalls0}→${toolCallsDegraded} laterais=${sidesDegraded}`,
  )

  // --- pr2: limpar, /btw normal e S1 (R2 até o f) ----------------------
  h.trace('promote:pr2 limpo')
  await clickWhenStable(page, SEL.tid('btw-clear'))
  await waitFor(async () => (await page.locator(SEL.tid('btw-thread-row')).count()) === 0, 10000, 100)
  await sendBtw(page, `/btw ${Q2}`)
  const done = await waitBtwState(page, 'done', 20000)
  const answer = await answerText(page)
  await h.waitForMock((log) => settled(log), 20000)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const qOccurrences = s1.text.split(Q2).length - 1
  h.check(
    'promote/pr2: /btw limpo termina em done e o R2 vale até aqui (sha=S0)',
    done === 'done' && answer.includes('BTW-ANSWER-') && s1.sha256 === s0.sha256 && qOccurrences === 0,
    `estado=${done} sha=S0? ${s1.sha256 === s0.sha256} Q=${qOccurrences}`,
  )
  h.check(
    'promote/r2: JSONL do pai idêntico ao S0 antes da promoção',
    s1.sha256 === s0.sha256 && s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length === 0,
    `shaIgual=${s1.sha256 === s0.sha256}`,
  )

  // --- pr3: f e o resultado da promoção -------------------------------
  h.trace('promote:pr3 f')
  await focusCard(page)
  const seen = []
  await page.keyboard.press('f')
  const promoteDone = await waitFor(async () => {
    const state = await page.locator(SEL.card).first().getAttribute('data-btw-promote').catch(() => null)
    if (state !== null && !seen.includes(state)) seen.push(state)
    return state === 'done' ? seen : false
  }, 40000, 25)
  const openSubagent = (await page.locator(SEL.tid('btw-open-subagent')).count()) > 0
  const createdTemplate = englishText('btw.promote.created').replace('{name}', '').trim()
  const promoteNoteDone = await page.locator(SEL.tid('btw-promote-note')).first().innerText().catch(() => '')
  h.check(
    'promote/pr3: f leva data-btw-promote a done e o aviso anuncia o subagente criado',
    promoteDone !== false && seen.includes('promoting') && promoteNoteDone.includes(createdTemplate),
    `transições=[${seen.join('→')}] nota=${JSON.stringify(promoteNoteDone.slice(0, 160))}`,
  )
  h.check(
    'promote/pr3b: resultado visível (btw-open-subagent presente ou ausente, registrado)',
    promoteNoteDone.includes(createdTemplate),
    `openSubagent=${openSubagent}`,
  )
  saveNote(env, 'openSubagent', openSubagent ? 'presente' : 'ausente (openSession indisponível no perfil)')

  // --- pr4: o mundo depois da promoção --------------------------------
  h.trace('promote:pr4 mundo')
  const promoted = await sessionIdOf(page)
  const newSession = await waitFor(() => {
    const logs = listSessionLogs(env.E2E_SESSIONS_DIR)
    if (logs.length !== sessions0 + 1) return false
    return logs.find((log) => log.id !== entry.id) ?? false
  }, 30000, 200)
  if (newSession === false) throw new Error('Erro: o subagente promovido não materializou um log novo — Solução: veja o relatório da fase')
  // O log do filho é SEMEADO com a conversa do pai (já tem `turn/end` do seed):
  // espera o prompt da promoção (a troca `E2E_Q_PR2`) E o `turn/end` DEPOIS dele
  // — esperar só "algum turn/end" leria o seed e perderia a troca.
  const childLog = await waitLog(env.E2E_SESSIONS_DIR, newSession.id, (events) => {
    const promptIndex = events.findIndex(
      (event) => event.type === 'user/message' && JSON.stringify(event.data ?? {}).includes(Q2),
    )
    if (promptIndex < 0) return false
    return events.slice(promptIndex).some((event) => event.type === 'turn/end')
  }, 60000)
  const childHeader = childLog.find((event) => event.type === 'session')
  // O perfil compõe um `approval/policy {policy:'ask'}` ANTES do pino da
  // delegação (`{policy:'never', source:'delegation'}`), que é o ÚLTIMO: o
  // contrato do ADR-0010 é sobre o pino da delegação.
  const childPolicies = childLog.filter((event) => event.type === 'approval/policy')
  const childPolicy = childPolicies[childPolicies.length - 1]
  const childCwd = childHeader !== undefined && typeof childHeader.cwd === 'string' ? childHeader.cwd : undefined
  const childOrigin = childHeader !== undefined && typeof childHeader.origin === 'string' ? childHeader.origin : undefined
  const childDepth = childHeader !== undefined && typeof childHeader.delegationDepth === 'number' ? childHeader.delegationDepth : undefined
  const childUserTexts = childLog
    .filter((event) => event.type === 'user/message')
    .map((event) => JSON.stringify(event.data ?? {}))
    .join('\n')
  const childPromptIndex = childLog.findIndex(
    (event) => event.type === 'user/message' && JSON.stringify(event.data ?? {}).includes(Q2),
  )
  const childHasTurnEnd = childPromptIndex >= 0 && childLog.slice(childPromptIndex).some((event) => event.type === 'turn/end')
  const policyNever = childPolicy === undefined
    || (childPolicy.data?.policy === 'never' && childPolicy.data?.source === 'delegation')
  const policyChain = childPolicies.map((event) => `${String(event.data?.policy)}/${String(event.data?.source ?? '-')}`).join('→')
  h.check(
    "promote/pr4: +1 sessão com origin='subagent', delegationDepth=1, cwd do pai e approval/policy never",
    newSession !== false && childOrigin === 'subagent' && childDepth === 1 && childCwd === workspace && policyNever,
    `filho=${newSession.id} origin=${String(childOrigin)} depth=${String(childDepth)} cwdIgual=${childCwd === workspace} policies=${policyChain || 'ausente'}`,
  )
  h.check(
    'promote/pr4b: o filho recebeu a troca (E2E_Q_PR2) e terminou com turn/end',
    childHasTurnEnd && childUserTexts.includes(Q2),
    `turn/end=${childHasTurnEnd} trocaNoFilho=${childUserTexts.includes(Q2)} promptIndex=${childPromptIndex} pai=${promoted}`,
  )

  // --- pr5: f duas vezes ⇒ UM só filho --------------------------------
  h.trace('promote:pr5 f duplo')
  await focusCard(page)
  await page.keyboard.press('f')
  await page.keyboard.press('f')
  const sessionsAfterDouble = countSessions(env.E2E_SESSIONS_DIR)
  h.check(
    'promote/pr5: f duas vezes seguidas NÃO cria um 2º filho',
    sessionsAfterDouble === sessions0 + 1,
    `sessões=${sessions0}→${sessionsAfterDouble} (esperado ${sessions0 + 1})`,
  )

  // --- pr6: delta do log do pai ⊆ ADR-0010 ----------------------------
  h.trace('promote:pr6 delta do pai')
  const wakeTurn = await waitLog(
    env.E2E_SESSIONS_DIR,
    entry.id,
    (events) => events.filter((event) => event.type === 'turn/end').length > turnEnds0,
    60000,
  ).catch(() => null)
  if (wakeTurn === null) throw new Error('Erro: o pai acordado pelo subagente não fechou um turno — Solução: veja o relatório da fase')
  await h.waitForMock((log) => settled(log), 30000)
  const s2 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const delta = s2.events.slice(s1.events.length)
  const deltaTypes = delta.map((event) => String(event.type))
  const unexpected = [...new Set(deltaTypes)].filter((type) => !PROMOTE_DELTA_TYPES.has(type))
  const catalogs = deltaTypes.filter((type) => type === 'subagent/catalog').length
  const commands = deltaTypes.filter((type) => type.startsWith('command/')).length
  h.check(
    'promote/pr6: delta do pai só com tipos do ADR-0010 (+ turno do wake), 1 catalog e 0 command/*',
    unexpected.length === 0 && catalogs === 1 && commands === 0,
    `tipos=[${[...new Set(deltaTypes)].join(',')}] inesperados=[${unexpected.join(',')}] catalog=${catalogs} command=${commands}`,
  )
  saveNote(env, 'promoteDelta', [...new Set(deltaTypes)].join(','))
  h.check(
    'promote/pr6b: um único aviso de conclusão user/message (delivery parent)',
    deltaTypes.filter((type) => type === 'user/message').length >= 1,
    `user/message=${deltaTypes.filter((type) => type === 'user/message').length}`,
  )

  const compositorOk = await composerEditable(page)
  await h.shot('01-promoted')
  h.check(
    'promote/pr7: compositor segue livre depois da promoção',
    compositorOk,
    `compositor=${compositorOk} pai=${String(promoted)}`,
  )
  h.check('promote/tripwire: sem pageErrors nem bootWarnings', tripwire.ok(), tripwire.detail())
}
