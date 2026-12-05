/**
 * scripts/e2e/suite/phases/retry-ux.mjs — fase `retry-ux` da suíte F5.
 *
 * Prova a UX de RETRY/ESPERA da F4-03 no cliente real (N8/R2):
 *
 * - **ru1** `E2E_ERR429 E2E_Q_RU1` (falha 1×): a trilha de
 *   `data-btw-substate` contém `retrying` e o banner `btw-banner` mostra o texto
 *   LOCALIZADO de retry (`btw.status.retryingAfter`) com `data-btw-state`
 *   ainda `accepting`; termina `done` com ≥ 2 pedidos laterais da MESMA
 *   pergunta e o banner some;
 * - **ru2** `E2E_ERR401 E2E_Q_RU2` (AUTH, não-retentável por desenho —
 *   `classifyFailure` da F1-08/F4-03): `error` com **exatamente 1** pedido
 *   lateral e SEM `btw-retry`; o texto do erro não ecoa a pergunta. (O ROADMAP
 *   pedia `btw-retry` visível aqui; AUTH é `retryable:false` no produto, então o
 *   botão é provado no ru3 — divergência registrada no relatório, sem tocar em
 *   `src/`.)
 * - **ru3** `E2E_ERR503_ALWAYS E2E_Q_RU3`: `error` retentável com `btw-retry`
 *   visível e 4 pedidos (1 + 3 retries automáticos); clicar no botão UMA vez
 *   dispara UM ciclo exato de retry (total 8, não 12) e o botão some durante o
 *   voo (sem 2º clique possível);
 * - **r2** JSONL do pai idêntico ao `S0`, 0 `E2E_Q_*` e 0 `command/*`.
 *
 * @module suite/phases/retry-ux
 */

import { countSessions, resolveSessionLog, stableLog } from '../../lib/btw-log.mjs'
import { englishText } from '../../lib/btw-locale.mjs'
import { lastUserTextHas, settled, sideRequests } from '../../lib/btw-mock.mjs'
import {
  clickWhenStable,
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
import { installSubstateTrail, readSubstateTrail } from '../../lib/suite-trail.mjs'
import { saveNote } from '../../lib/suite-state.mjs'
import { SEL } from '../../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'retry-ux', budgetMs: 120000, covers: ['N8', 'R2'] }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_RU1'
const Q2 = 'E2E_Q_RU2'
const Q3 = 'E2E_Q_RU3'

/**
 * Regex a partir de um template localizado (`{n}`/`{max}`/`{seconds}` → `\d+`).
 * @param {string} template - texto EN do `locales.ts` (via `englishText`).
 * @returns {RegExp} o padrão ancorado.
 */
function localizedPattern(template) {
  const escaped = template.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const pattern = escaped
    .replace(/\\\{n\\\}/gu, '\\d+')
    .replace(/\\\{max\\\}/gu, '\\d+')
    .replace(/\\\{seconds\\\}/gu, '\\d+')
  return new RegExp(`^${pattern}$`, 'u')
}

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
 * Executa a fase `retry-ux`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await installSubstateTrail(page)
  await openApp(page)

  // --- preparo: turno do pai + S0 ---------------------------------------
  h.trace('retry-ux:preparo')
  const parent = await sendParent(page, 'E2E: turno do pai (retry-ux)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('retry-ux/ru0: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)
  await h.waitForMock((log) => settled(log), 20000)
  const entry = await waitFor(() => resolveSessionLog(env.E2E_SESSIONS_DIR, sessionIdOf(page) ?? ''), 15000, 100)
  if (entry === false) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)

  // --- ru1: retrying na trilha de subestados e banner localizado --------
  h.trace('retry-ux:ru1 retrying')
  await sendBtw(page, `/btw E2E_ERR429 ${Q1}`)
  const retryPattern = localizedPattern(englishText('btw.status.retryingAfter'))
  const retryingSeen = await waitFor(async () => {
    const banner = page.locator(SEL.tid('btw-banner'))
    if ((await banner.count()) === 0) return false
    if (!(await banner.first().isVisible().catch(() => false))) return false
    const substate = await banner.first().getAttribute('data-btw-substate').catch(() => null)
    const state = await page.locator(SEL.card).first().getAttribute('data-btw-state').catch(() => null)
    const text = await banner.first().innerText().catch(() => '')
    return substate === 'retrying' && state === 'accepting' ? { substate, state, text } : false
  }, 20000, 25)
  const done1 = await waitBtwState(page, 'done', 40000)
  await h.waitForMock((log) => settled(log), 20000)
  const trail = await readSubstateTrail(page)
  const sidesQ1 = sidesWith(h, Q1)
  const bannerAfter = await page.locator(SEL.tid('btw-banner')).count()
  const bannerText = retryingSeen === false ? '' : retryingSeen.text.trim()
  h.check(
    'retry-ux/ru1: trilha de data-btw-substate contém retrying e o estado fica accepting',
    retryingSeen !== false && trail.includes('retrying'),
    `trilha=[${trail.join('→')}] estado=${retryingSeen === false ? '<sem banner>' : retryingSeen.state}`,
  )
  h.check(
    'retry-ux/ru1b: banner localizado de retry (btw.status.retryingAfter) e 0 após o done',
    retryPattern.test(bannerText) && bannerAfter === 0,
    `texto=${JSON.stringify(bannerText.slice(0, 120))} bannersApósDone=${bannerAfter}`,
  )
  h.check(
    'retry-ux/ru1c: 429 passageiro retenta (≥ 2 pedidos da mesma pergunta) e termina done',
    done1 === 'done' && sidesQ1.length >= 2,
    `estado=${done1} lateraisQ1=${sidesQ1.length}`,
  )

  // --- ru2: AUTH 401 é terminal (1 pedido, sem botão de retry) ----------
  h.trace('retry-ux:ru2 AUTH')
  await sendBtw(page, `/btw E2E_ERR401 ${Q2}`)
  const errorState = await waitBtwState(page, 'error', 30000)
  await h.waitForMock((log) => settled(log), 20000)
  const sidesQ2 = sidesWith(h, Q2)
  const errorText = await page.locator(SEL.tid('btw-error')).first().innerText().catch(() => '')
  const retryButtons = await page.locator(SEL.tid('btw-retry')).count()
  h.check(
    'retry-ux/ru2: AUTH 401 termina error com exatamente 1 pedido, sem eco da pergunta e sem btw-retry (não-retentável)',
    errorState === 'error' && sidesQ2.length === 1 && !errorText.includes(Q2) && retryButtons === 0,
    `estado=${errorState} lateraisQ2=${sidesQ2.length} semEco=${!errorText.includes(Q2)} btw-retry=${retryButtons}`
      + ' (AUTH é retryable:false por desenho; o botão é provado no ru3)',
  )

  // --- ru3: retry manual do 503 SEMPRE (sem duplicar pedidos) -----------
  h.trace('retry-ux:ru3 btw-retry')
  await sendBtw(page, `/btw E2E_ERR503_ALWAYS ${Q3}`)
  const errorState3 = await waitBtwState(page, 'error', 60000)
  await h.waitForMock((log) => settled(log), 30000)
  const sidesQ3 = sidesWith(h, Q3)
  const retryVisible = (await page.locator(SEL.tid('btw-retry')).count()) === 1
  await clickWhenStable(page, SEL.tid('btw-retry'))
  const inflightGone = await waitFor(async () => {
    const state = await page.locator(SEL.card).first().getAttribute('data-btw-state').catch(() => null)
    const buttons = await page.locator(SEL.tid('btw-retry')).count()
    return state !== 'error' && buttons === 0 ? { state } : false
  }, 10000, 25)
  const errorAgain = await waitBtwState(page, 'error', 60000)
  await h.waitForMock((log) => settled(log), 30000)
  const sidesQ3After = sidesWith(h, Q3)
  h.check(
    'retry-ux/ru3: E2E_ERR503_ALWAYS termina error retentável com btw-retry visível (4 pedidos)',
    errorState3 === 'error' && retryVisible && sidesQ3.length === 4,
    `estado=${errorState3} botão=${retryVisible} lateraisQ3=${sidesQ3.length}`,
  )
  h.check(
    'retry-ux/ru3b: um clique = UM ciclo de retry (8, não 12) e o botão some durante o voo (sem duplicar)',
    inflightGone !== false && errorAgain === 'error' && sidesQ3After.length === 8,
    `duranteVoo=${inflightGone === false ? '<sem observação>' : inflightGone.state} depois=${errorAgain} laterais=${sidesQ3.length}→${sidesQ3After.length}`,
  )

  // --- r2 ---------------------------------------------------------------
  h.trace('retry-ux:r2')
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const occurrences = [Q1, Q2, Q3].reduce((total, token) => total + s1.text.split(token).length - 1, 0)
  const commandEvents = s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  h.check(
    'retry-ux/r2: JSONL do pai idêntico ao S0, 0 E2E_Q_* e 0 command/*',
    s1.sha256 === s0.sha256 && occurrences === 0 && commandEvents === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences} command=${commandEvents}`,
  )

  saveNote(env, 'retrySubstates', (await readSubstateTrail(page)).join(',') || 'retrying')
  await h.shot('01-retry')
  h.check('retry-ux/tripwire: sem pageErrors nem bootWarnings', tripwire.ok(), tripwire.detail())
}
