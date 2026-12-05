/**
 * scripts/e2e/suite/phases/restart-b.mjs — fase `restart-b` da suíte F5.
 *
 * Segunda metade do teste de REINÍCIO do servidor (R6/R2): o processo do DSH
 * foi morto e recriado sobre o MESMO `E2E_ROOT` (a origem/porta muda, então o
 * `localStorage` do cliente NÃO sobrevive e a página nasce de fábrica):
 *
 * - **rb1** abre o app, relê o estado de `restart-a` e REABRE a sessão-pai pelo
 *   painel lateral — o seletor ESTÁVEL é `[data-row-key="session:<id>"]` (role
 *   `treeitem`; a linha de workspace colapsada é expandida antes). Espera
 *   `sessionIdOf(page) === parentId` em ≤ 15 s; sem seletor estável a fase
 *   FALHA com diagnóstico (nunca seletor por classe);
 * - **rb2** `/btw` vazio ⇒ cartão VAZIO: `T1` NÃO aparece e `btw-thread-row` = 0
 *   (a memória do Host morreu com o processo);
 * - **rb3** o log do pai COMEÇA por `S0` (`sha256` do prefixo), 0 ocorrências de
 *   `E2E_Q_RA1`/`E2E_Q_RB1` e 0 `command/*`;
 * - **rb4** `/btw E2E_Q_RB1` na sessão retomada: `done` (retomada a frio
 *   funciona) OU erro localizado do Host (Q14, ex.: `btw/no-header`) — o ramo
 *   fica registrado; em ambos, 0 eventos novos no log do pai;
 * - **r2** JSONL do pai com prefixo intacto e 0 `E2E_Q_*`.
 *
 * @module suite/phases/restart-b
 */

import { createHash } from 'node:crypto'
import { countSessions, resolveSessionLog, stableLog } from '../../lib/btw-log.mjs'
import { settled } from '../../lib/btw-mock.mjs'
import {
  clickWhenStable,
  installBtwTripwire,
  installStateTrail,
  openApp,
  sendBtw,
  sessionIdOf,
  waitBtwState,
  waitFor,
} from '../../lib/btw-page.mjs'
import { loadState, saveNote } from '../../lib/suite-state.mjs'
import { answerText, questionText, reopenEmpty } from '../../lib/suite-page.mjs'
import { SEL } from '../../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'restart-b', budgetMs: 90000, covers: ['R6', 'R2'] }

/** Pergunta única desta fase (nunca pode aparecer no log do pai). */
const Q1 = 'E2E_Q_RB1'

/**
 * Seletores ESTÁVEIS do painel lateral (medidos em `packages/client/ui-workspace`:
 * `data-row-key` com `session:<SessionId>`/`workspace:<chave>`; `aria-expanded`
 * na linha de workspace). Nada de classe CSS.
 * @param {string} sessionId - sessão-pai a reabrir.
 * @returns {{ session: string, workspace: string, collapsedWorkspace: string }} os seletores.
 */
function rowSelectors(sessionId) {
  return {
    session: `[data-row-key="session:${sessionId}"]`,
    workspace: '[data-row-key^="workspace:"]',
    collapsedWorkspace: '[data-row-key^="workspace:"][aria-expanded="false"]',
  }
}

/**
 * Reabre a sessão-pai pelo painel lateral, expandindo as linhas de workspace
 * colapsadas (a linha da sessão só renderiza com o grupo expandido).
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {string} parentId - sessão-pai.
 * @param {{ session: string, collapsedWorkspace: string }} selectors - seletores.
 * @param {number} [ms] - teto total.
 * @returns {Promise<{ ok: boolean, via: string }>} o resultado.
 */
async function reopenSession(page, parentId, selectors, ms = 20000) {
  const target = () => page.locator(selectors.session).count()
  const appeared = await waitFor(async () => (await target()) > 0, 5000, 100)
  let via = 'sidebar-direto'
  if (!appeared) {
    const deadline = Date.now() + ms
    while (Date.now() < deadline && (await target()) === 0) {
      const collapsed = page.locator(selectors.collapsedWorkspace)
      if ((await collapsed.count()) === 0) break
      await clickWhenStable(page, selectors.collapsedWorkspace)
      await waitFor(async () => (await target()) > 0, 3000, 100)
    }
    via = 'sidebar-expandindo-workspace'
  }
  if ((await target()) === 0) return { ok: false, via }
  await clickWhenStable(page, selectors.session)
  const matched = await waitFor(async () => (await sessionIdOf(page)) === parentId, 15000, 100)
  return { ok: Boolean(matched), via }
}

/**
 * Executa a fase `restart-b`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const state = loadState(env)
  if (state === null || typeof state.parentId !== 'string' || typeof state.s0Sha !== 'string' || typeof state.s0Len !== 'number') {
    throw new Error('Erro: estado de restart-a ausente em $OUT_DIR/suite-state.json — Solução: rode o grupo g5 inteiro (restart-a antes de restart-b)')
  }
  const parentId = state.parentId
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- rb1: reabrir a sessão-pai numa origem NOVA ----------------------
  h.trace('restart-b:rb1 reabrir sessão')
  const selectors = rowSelectors(parentId)
  const sessionEntry = resolveSessionLog(env.E2E_SESSIONS_DIR, parentId)
  if (sessionEntry === undefined) throw new Error('Erro: o log da sessão-pai não sobreviveu ao reinício — Solução: confira $E2E_SESSIONS_DIR')
  const reopened = await reopenSession(page, parentId, selectors, 20000)
  saveNote(env, 'sessionPanelSelector', `${selectors.session} (role treeitem; expande ${selectors.collapsedWorkspace} antes) — via=${reopened.via}`)
  const cardBefore = await page.locator(SEL.card).count()
  h.check(
    'restart-b/rb1: a sessão-pai reabre pelo painel lateral ([data-row-key="session:<id>"]) com sessionId igual',
    reopened.ok,
    `reaberto=${reopened.ok} via=${reopened.via} cartãoMontadoAntesDoBtw=${cardBefore}`,
  )

  // --- rb2: /btw vazio ⇒ cartão vazio (memória descartada) -------------
  h.trace('restart-b:rb2 /btw vazio')
  const empty = await reopenEmpty(page)
  const answerEmpty = (await answerText(page)).trim()
  const questionEmpty = await questionText(page)
  const t1 = typeof state.t1 === 'string' ? state.t1 : ''
  const leaksT1 = t1 !== '' && (answerEmpty.includes(t1) || questionEmpty.includes(t1))
  h.check(
    'restart-b/rb2: /btw vazio abre cartão VAZIO — T1 não reaparece e 0 linhas',
    empty.count === 1 && empty.rows === 0 && !leaksT1 && answerEmpty === '',
    `cartão=${empty.count} estado=${empty.state} linhas=${empty.rows} T1Vazou=${leaksT1}`,
  )

  // --- rb3: o log do pai começa por S0 ---------------------------------
  h.trace('restart-b:rb3 prefixo do pai')
  await h.waitForMock((log) => settled(log), 20000)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, sessionEntry.id)
  const prefix = s1.text.slice(0, state.s0Len)
  const prefixIntact = createHash('sha256').update(prefix).digest('hex') === state.s0Sha
  const qOccurrences = (token) => s1.text.split(token).length - 1
  const ra1 = qOccurrences('E2E_Q_RA1')
  const rb1 = qOccurrences(Q1)
  const commandEvents = s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  // O boot de um cliente de fábrica pode materializar UMA sessão em branco; a
  // contagem de sessões NÃO é oráculo do R2 no reinício (o log do PAI é).
  const sessionsAfterBoot = countSessions(env.E2E_SESSIONS_DIR)
  h.check(
    'restart-b/rb3: log do pai COMEÇA por S0 (sha do prefixo), 0 E2E_Q_RA1/RB1 e 0 command/*',
    prefixIntact && ra1 === 0 && rb1 === 0 && commandEvents === 0,
    `prefixoIntacto=${prefixIntact} RA1=${ra1} RB1=${rb1} command=${commandEvents}`
      + ` sessões=${String(state.sessions)}→${sessionsAfterBoot}${sessionsAfterBoot > Number(state.sessions) ? ' (sessão em branco do boot)' : ''}`,
  )

  // --- rb4: /btw na sessão retomada a frio -----------------------------
  h.trace('restart-b:rb4 /btw retomado')
  await sendBtw(page, `/btw ${Q1}`)
  const outcome = await waitFor(async () => {
    const count = await page.locator(SEL.card).count()
    if (count === 0) return false
    const current = await page.locator(SEL.card).first().getAttribute('data-btw-state').catch(() => null)
    return current === 'done' || current === 'error' ? current : false
  }, 40000, 100)
  await h.waitForMock((log) => settled(log), 20000)
  let branch = 'sem-estado'
  let detail = ''
  if (outcome === 'done') {
    const answer = (await answerText(page)).trim()
    branch = answer.includes('BTW-ANSWER-') ? 'done' : 'done-sem-texto'
    detail = `resposta=${JSON.stringify(answer.slice(0, 40))}`
  } else if (outcome === 'error') {
    const text = await page.locator(SEL.tid('btw-error')).first().innerText().catch(() => '')
    const code = await page.locator(SEL.tid('btw-error')).first().getAttribute('data-code').catch(() => null)
    branch = text !== '' && !text.includes(Q1) ? 'error-localizado' : 'error-nao-localizado'
    detail = `code=${String(code)} texto=${JSON.stringify(text.slice(0, 120))}`
  }
  saveNote(env, 'q14Resume', `${branch} (${detail})`)
  const s2 = await stableLog(env.E2E_SESSIONS_DIR, sessionEntry.id)
  const rb1After = s2.text.split(Q1).length - 1
  h.check(
    'restart-b/rb4: retomada a frio registrada (done OU erro localizado do Host) sem evento novo no pai',
    (branch === 'done' || branch === 'done-sem-texto' || branch === 'error-localizado') && rb1After === 0,
    `ramo=${branch} ${detail} Q_RB1noPai=${rb1After}`,
  )

  // --- r2 ---------------------------------------------------------------
  h.trace('restart-b:r2')
  const prefix2 = s2.text.slice(0, state.s0Len)
  const prefixIntact2 = createHash('sha256').update(prefix2).digest('hex') === state.s0Sha
  h.check(
    'restart-b/r2: prefixo do pai intacto e 0 E2E_Q_* no log',
    prefixIntact2 && rb1After === 0,
    `prefixoIntacto=${prefixIntact2} Q=${rb1After} sessões=${String(state.sessions)}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )

  await h.shot('01-restart-b')
  h.check('restart-b/tripwire: sem pageErrors nem bootWarnings', tripwire.ok(), tripwire.detail())
}
