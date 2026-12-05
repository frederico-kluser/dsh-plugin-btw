/**
 * scripts/e2e/phases/parent-edit.mjs — fase `parent-edit` do E2E de browser.
 *
 * Prova o R1/R2 com o pai num passo ABERTO LONGO de edição de arquivo
 * (`E2E_PARENT_EDIT`: `write` fragmentado em 30 `tool-call-delta` a 300 ms):
 *
 * - **PE1** o pai está em passo aberto (`first-chunk` do pai sem `finished` e
 *   "Stop generating" visível) e o `/btw E2E_Q_PE1` termina em `done` ANTES do
 *   fim do turno do pai (o Stop continua visível no `done` e não há `turn/end`
 *   novo no log naquele instante);
 * - **PE2** R2: o JSONL do pai é IDÊNTICO (`sha256`) antes/depois do `/btw` e
 *   não contém `E2E_Q_PE1` (o passo aberto não entra na sessão);
 * - **PE3** fio (R3/R5): `messageCount === pai.messageCount + 1` (só o sufixo) e
 *   `prefixOk` byte-a-byte;
 * - **PE4** estado final de MUNDO: `$E2E_WS/e2e-note.txt` contém
 *   `E2E-EDIT-OK` e o `turn/end` do pai não é `aborted` (a edição rodou de
 *   verdade e o `/btw` não a interrompeu).
 *
 * A janela do passo aberto é a duração do stream do pai (≈ 8,7 s); `S0`/`S1`
 * são `stableLog` (3 leituras iguais) capturados DENTRO dela. Toda espera é por
 * estado/arquivo com timeout.
 *
 * @module phases/parent-edit
 */

import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { countSessions, readEvents, resolveSessionLog, stableLog } from '../lib/btw-log.mjs'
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
  waitFor,
} from '../lib/btw-page.mjs'
import { lastUserTextHas, parentRequests, prefixOk, sideRequests, terminalOf } from '../lib/btw-mock.mjs'
import { SEL } from '../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'parent-edit', budgetMs: 90000 }

/** Pergunta única da fase (nunca pode aparecer no log do pai). */
const Q = 'E2E_Q_PE1'
/** Botão de parada do turno do pai. */
const STOP = '[aria-label="Stop generating"]'
/** Arquivo escrito pela ferramenta `write` do mock (cwd = `$E2E_WS`). */
const NOTE = 'e2e-note.txt'
/** Conteúdo esperado do arquivo (o mock manda `E2E-EDIT-OK\n`). */
const NOTE_TEXT = 'E2E-EDIT-OK'

/**
 * `cwd` do workspace da sessão (1.º evento `session` do JSONL do DSH).
 *
 * O agente do E2E nasce no workspace padrão do `$DSH_HOME` isolado
 * (`$E2E_ROOT/home/Documents/deepseek-harness/default-workspace`), não no repo
 * de brinquedo `$E2E_WS`: o oráculo de MUNDO tem de olhar o cwd REAL da sessão.
 * @param {{ type: string, cwd?: unknown }[]} events - eventos do log do pai.
 * @returns {string | undefined} o cwd, se o header estiver presente.
 */
function sessionCwd(events) {
  const header = events.find((event) => event.type === 'session')
  return header !== undefined && typeof header.cwd === 'string' && header.cwd !== '' ? header.cwd : undefined
}

/**
 * `turn/end` mais recente do log com o motivo (`event.data.reason.kind`).
 * @param {{ type: string, data?: unknown }[]} events - eventos do log.
 * @returns {string | undefined} o motivo do último `turn/end`, se houver.
 */
function lastTurnEndReason(events) {
  const ends = events.filter((event) => event.type === 'turn/end')
  const last = ends[ends.length - 1]
  if (last === undefined || typeof last.data !== 'object' || last.data === null) return undefined
  return /** @type {{ reason?: { kind?: string } }} */ (last.data).reason?.kind
}

/**
 * Executa a fase `parent-edit`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // O arquivo é o oráculo de MUNDO. O cwd real da sessão é lido do header do
  // JSONL; antes de existir um log, o caminho padrão do home isolado é o palpite
  // (a fase só usa este caminho de verdade depois do turno do pai).
  let notePath = join(env.E2E_WS, NOTE)
  let notePreexisting = false
  try {
    readFileSync(notePath)
    notePreexisting = true
    rmSync(notePath, { force: true })
  } catch {
    /* ausente: o caso normal */
  }
  h.check('parent-edit: e2e-note.txt nasce ausente', !notePreexisting, `pré-existente=${notePreexisting}`)

  // --- pai em passo aberto ------------------------------------------------
  h.trace('parent-edit: turno do pai com write fragmentado')
  const send = await sendParent(page, 'E2E_PARENT_EDIT')
  if (!send.ok) throw new Error('Erro: E2E_PARENT_EDIT não chegou ao pai — Solução: veja o log do mock no relatório')

  // Passo aberto: o pedido do pai existe no mock e ainda NÃO tem `finished`.
  const firstChunk = Boolean(await h.waitForMock(
    (log) => log.some((event) => event.event === 'first-chunk' && event.purpose === null),
    20000,
  ))
  const stopVisible = (await page.locator(STOP).count()) > 0
  h.check(
    'parent-edit: PE1 pai em passo aberto (first-chunk sem finished, Stop visível)',
    firstChunk && stopVisible,
    `firstChunk=${firstChunk} Stop=${stopVisible}`,
  )

  // S0 estável DENTRO do passo aberto (o stream do write ainda está correndo).
  const entry = resolveSessionLog(env.E2E_SESSIONS_DIR, await sessionIdOf(page))
  if (entry === undefined) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const cwd = sessionCwd(s0.events)
  notePath = join(cwd ?? env.E2E_WS, NOTE)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)
  const turnEnds0 = s0.types.filter((type) => type === 'turn/end').length

  // --- /btw durante o passo aberto ---------------------------------------
  h.trace('parent-edit:/btw')
  const startedAt = Date.now()
  await sendBtw(page, `/btw ${Q}`)
  const done = await waitBtwState(page, 'done', 20000)
  const btwMs = Date.now() - startedAt
  const stopAtDone = (await page.locator(STOP).count()) > 0
  const turnEndsAtDone = readEvents(entry.file).filter((event) => event.type === 'turn/end').length
  const answer = await page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
  h.check(
    'parent-edit: PE1 /btw done antes do fim do turno do pai',
    done === 'done' && stopAtDone && turnEndsAtDone === turnEnds0 && answer.includes('BTW-ANSWER-'),
    `estado=${done} ms=${btwMs} StopNoDone=${stopAtDone} turn/end=${turnEndsAtDone}/${turnEnds0}`,
  )

  // PE2: R2 — o JSONL do pai não mudou durante o /btw. Aqui NÃO se espera
  // `settled(log)`: o pedido do PAI continua aberto (é o cenário). A barreira é
  // o pedido LATERAL terminar no mock; o `stableLog` cobre a persistência.
  await h.waitForMock((log) => {
    const found = sideRequests(log).find((request) => lastUserTextHas(request, Q))
    return found !== undefined && terminalOf(log, found.n) !== null ? found : false
  }, 15000)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const occurrences = s1.text.split(Q).length - 1
  h.check(
    'parent-edit: PE2 R2 JSONL do pai idêntico (passo aberto)',
    s1.sha256 === s0.sha256 && occurrences === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )

  // PE3: fio — +1 mensagem (só o sufixo) e prefixo byte-a-byte.
  const log = h.readMockLog()
  const sides = sideRequests(log)
  const side = sides[sides.length - 1]
  const parents = parentRequests(log)
  const lastParent = parents[parents.length - 1]
  const wireOk = sides.length === 1 && side !== undefined && lastParent !== undefined
    && side.toolsSha === lastParent.toolsSha
    && prefixOk(lastParent, side)
    && side.messageCount === lastParent.messageCount + 1
    && lastUserTextHas(side, Q)
  h.check(
    'parent-edit: PE3 fio com +1 mensagem e prefixo byte-a-byte',
    wireOk,
    `laterais=${sides.length} msgs=${lastParent?.messageCount}→${side?.messageCount} prefixo=${side !== undefined && lastParent !== undefined && prefixOk(lastParent, side)} toolsIgual=${side?.toolsSha === lastParent?.toolsSha}`,
  )

  // PE4: o turno termina (sem abort) e a ferramenta escreveu o arquivo.
  const finished = Boolean(await waitFor(async () => {
    const text = await page.evaluate(
      () => document.querySelector('[data-conversation-region="chat"]')?.innerText ?? '',
    )
    return text.includes('PARENT-FINISHED')
  }, 45000, 150))
  await parentIdle(page, 60000)
  const s2 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const reason = lastTurnEndReason(s2.events)
  let noteContent = ''
  try {
    noteContent = readFileSync(notePath, 'utf8')
  } catch {
    noteContent = ''
  }
  h.check(
    'parent-edit: PE4 mundo — e2e-note.txt escrito e turno não-abortado',
    finished && noteContent.includes(NOTE_TEXT) && reason !== undefined && reason !== 'aborted',
    `PARENT-FINISHED=${finished} arquivo=${JSON.stringify(noteContent.slice(0, 40))} reason=${String(reason)}`,
  )
  h.check(
    'parent-edit: R2 final sem E2E_Q_PE1 e mesmas sessões',
    s2.text.split(Q).length - 1 === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `Q=${s2.text.split(Q).length - 1} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )

  await h.shot('01-final')
  h.check('parent-edit: tripwire limpo', tripwire.ok(), tripwire.detail())
}
