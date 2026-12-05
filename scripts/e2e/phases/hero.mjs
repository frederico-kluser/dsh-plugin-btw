/**
 * scripts/e2e/phases/hero.mjs — fase `hero` do E2E de browser do `/btw`.
 *
 * Prova o N6 na sessão em BRANCO (hero, sem nenhum pedido ao modelo ainda):
 *
 * - h1 `/btw E2E_Q_H1` + Enter ⇒ recusa CLARA e SEM cair no modelo: o texto
 *   localizado de `btw.error.noHeader` (extraído por regex de
 *   `src/client/locales.ts`, dicionário `en`) aparece no aviso do compositor
 *   (`[role="alert"]`, o toast que vive ~4 s) — se o produto mostrar a recusa no
 *   cartão (`data-btw-state="error"`), a fase aceita e registra o caminho. O
 *   rascunho é RETIDO (contém `E2E_Q_H1`), o cartão não abre, 0 pedidos com o
 *   token no log do mock, a fase de conteúdo continua `hero` e o número de
 *   sessões não muda;
 * - h2 limpa o rascunho e envia o turno do pai ⇒ `PARENT-OK`;
 * - h3 `/btw E2E_Q_H2` ⇒ `done` com os oráculos R2/R3: o JSONL do pai continua
 *   idêntico (sha256, 0 ocorrências de Q) e o pedido lateral tem o `toolsSha`
 *   do pai, prefixo byte-a-byte e `+1` mensagem.
 *
 * @module phases/hero
 */

import { readFileSync } from 'node:fs'
import { countSessions, resolveSessionLog, stableLog } from '../lib/btw-log.mjs'
import {
  btwState,
  contentPhase,
  draftOf,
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
export const meta = { name: 'hero', budgetMs: 90000 }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_H1'
const Q2 = 'E2E_Q_H2'

/**
 * Extrai o texto inglês de `btw.error.noHeader` do código-fonte do plugin (a
 * fase NÃO herda o dicionário: o texto é o que o produto exibe).
 * @returns {string} o texto localizado.
 */
function noHeaderText() {
  const source = readFileSync(new URL('../../../src/client/locales.ts', import.meta.url), 'utf8')
  const match = /'btw\.error\.noHeader':\s*'((?:[^'\\]|\\.)*)'/u.exec(source)
  if (match === null) throw new Error('Erro: chave btw.error.noHeader ausente em src/client/locales.ts — Solução: confira o locales.ts')
  return match[1].replace(/\\'/gu, "'")
}

/** Pedidos do mock cujo texto contém `token` (nenhum é aceitável na recusa). */
function requestsWith(h, token) {
  return h.readMockLog().filter((event) => event && event.event === 'request' && JSON.stringify(event).includes(token))
}

/**
 * Executa a fase `hero`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // Sessão em branco: a fase de conteúdo é `hero` (se o boot já não estiver
  // nela, "New session" leva para lá).
  if ((await contentPhase(page)) !== 'hero') {
    await clickNewSessionHero(page)
  }
  const phase0 = await contentPhase(page)
  h.check('hero: sessão em branco (data-content-phase="hero")', phase0 === 'hero', `fase=${phase0}`)

  const expected = noHeaderText()
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)
  const parentRequests0 = parentRequests(h.readMockLog()).length

  // --- h1: recusa clara e SEM modelo -------------------------------------
  h.trace('hero:/btw sem histórico')
  await sendBtw(page, `/btw ${Q1}`)
  const outcome = await waitFor(async () => {
    const alerts = await page.locator('[role="alert"]').allInnerTexts().catch(() => [])
    const text = alerts.join(' | ')
    if (text.includes(expected)) return { path: 'toast', text }
    if ((await btwState(page)) === 'error') {
      const cardError = await page.locator(SEL.tid('btw-error')).innerText().catch(() => '')
      return { path: 'card', text: cardError }
    }
    return false
  }, 5000, 100)
  const refusal = outcome === false ? { path: 'none', text: '' } : /** @type {{ path: string, text: string }} */ (outcome)
  const draft = await draftOf(page)
  const cardCount = await page.locator(SEL.card).count()
  const afterH1 = {
    requestsComQ: requestsWith(h, Q1).length,
    parentRequests: parentRequests(h.readMockLog()).length,
    phase: await contentPhase(page),
    sessions: countSessions(env.E2E_SESSIONS_DIR),
  }
  h.check(
    'hero: h1 recusa localizada sem cair no modelo',
    refusal.path !== 'none' && refusal.text.includes(expected),
    `caminho=${refusal.path} texto=${JSON.stringify(refusal.text.slice(0, 120))}`,
  )
  h.check(
    'hero: h1 rascunho retido e cartão não aberto',
    draft.text.includes(Q1) && draft.editable === 'true' && (refusal.path === 'card' || cardCount === 0),
    `rascunho=${JSON.stringify(draft.text.slice(0, 80))} editável=${draft.editable} cartões=${cardCount}`,
  )
  h.check(
    'hero: h1 sem pedido ao modelo, fase hero e mesma contagem de sessões',
    afterH1.requestsComQ === 0 && afterH1.parentRequests === parentRequests0
      && afterH1.phase === 'hero' && afterH1.sessions === sessions0,
    `requestsComQ=${afterH1.requestsComQ} pais=${parentRequests0}→${afterH1.parentRequests} fase=${afterH1.phase} sessões=${sessions0}→${afterH1.sessions}`,
  )

  // --- h2: turno do pai ---------------------------------------------------
  h.trace('hero: turno do pai')
  const parent = await sendParent(page, 'E2E: turno do pai (hero)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('hero: h2 turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts} parentOk=${parentOk}`)

  // --- h3: /btw funciona na sessão nascida em branco ----------------------
  await h.waitForMock((log) => settled(log), 20000)
  const entry = resolveSessionLog(env.E2E_SESSIONS_DIR, await sessionIdOf(page))
  if (entry === undefined) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const sessionsBeforeBtw = countSessions(env.E2E_SESSIONS_DIR)
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)

  h.trace('hero:/btw depois do turno')
  await sendBtw(page, `/btw ${Q2}`)
  const clearMs = await waitDraftCleared(page, 3000)
  const done = await waitBtwState(page, 'done', 20000)
  const answer = await page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
  h.check(
    'hero: h3 /btw em done depois do turno do pai',
    clearMs !== null && done === 'done' && answer.includes('BTW-ANSWER-'),
    `limpoEm=${clearMs} estado=${done}`,
  )

  await h.waitForMock((log) => settled(log), 20000)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const occurrences = s1.text.split(Q2).length - 1
  const commands = s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  h.check(
    'hero: h3 R2 JSONL do pai idêntico',
    s1.sha256 === s0.sha256 && occurrences === 0 && commands === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessionsBeforeBtw,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences} command=${commands}`,
  )

  const log = h.readMockLog()
  const sides = sideRequests(log)
  const parents = parentRequests(log)
  const lastParent = parents[parents.length - 1]
  const side = sides[sides.length - 1]
  h.check(
    'hero: h3 R3 no fio (tools/prefixo/+1)',
    sides.length === 1 && side !== undefined && lastParent !== undefined
      && side.toolsSha === lastParent.toolsSha
      && prefixOk(lastParent, side)
      && side.messageCount > lastParent.messageCount
      && typeof side.lastUserText === 'string' && side.lastUserText.includes(Q2),
    `laterais=${sides.length} toolsIgual=${side?.toolsSha === lastParent?.toolsSha} msgs=${lastParent?.messageCount}→${side?.messageCount}`,
  )

  await h.shot('01-done')
  h.check('hero: tripwire limpo', tripwire.ok(), tripwire.detail())
}

/**
 * Leva a interface para a fase `hero` quando o boot não está nela.
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<void>} resolve na fase hero.
 */
async function clickNewSessionHero(page) {
  await page.getByRole('button', { name: 'New session', exact: true }).last().click({ timeout: 15000 })
  const hero = await waitFor(async () => (await contentPhase(page)) === 'hero', 15000, 100)
  if (!hero) throw new Error('Erro: "New session" não chegou à fase hero — Solução: veja o relatório da fase')
  const editable = await waitFor(async () => (await page.locator(SEL.composer).first().getAttribute('contenteditable')) === 'true', 15000, 100)
  if (!editable) throw new Error('Erro: compositor não ficou editável na fase hero — Solução: veja o relatório da fase')
}
