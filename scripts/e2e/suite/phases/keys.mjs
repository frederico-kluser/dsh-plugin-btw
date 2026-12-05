/**
 * scripts/e2e/suite/phases/keys.mjs — fase `keys` da suíte F5 (lane B).
 *
 * Prova os atalhos LOCAIS e a fidelidade do Markdown (N6/R7) no DOM real:
 *
 * - **ky1** `/btw E2E_SIDE_MD E2E_Q_KY1` ⇒ `done`; clique em `btw-answer` (foco
 *   no cartão) + `c` ⇒ `navigator.clipboard.readText()` contém o Markdown BRUTO
 *   `**BOLD_MD**` enquanto o DOM de `btw-answer` tem `<strong>BOLD_MD</strong>`
 *   e nenhum `**`; `btw-live` anuncia a cópia (`btw.copy.done`);
 * - **ky2** `x` com 1 troca ⇒ limpa na hora (cartão oculto/`idle`, 0 linhas);
 *   `/btw` vazio reabre o cartão VAZIO sem pedido novo ao mock;
 * - **ky3** duas trocas; `x` ⇒ `btw-live` anuncia a confirmação e as 2 linhas
 *   continuam; um 2º `x` ⇒ limpas;
 * - **ky4** N6: com o foco no COMPOSITOR, digitar `xc` insere o texto no
 *   rascunho e NÃO aciona o cartão (as trocas permanecem), o cartão NÃO contém
 *   o compositor e não há `role=dialog`/`aria-modal`;
 * - **ky5** `Escape` com o cartão ocioso ⇒ cartão ausente e o
 *   `document.activeElement` é o compositor (`[data-composer-input]`); `/btw`
 *   vazio reabre o cartão com o MESMO texto;
 * - **r2** JSONL do pai idêntico ao `S0`, 0 `E2E_Q_*`, 0 `command/*`.
 *
 * @module suite/phases/keys
 */

import { countSessions, resolveSessionLog, stableLog } from '../../lib/btw-log.mjs'
import { englishText } from '../../lib/btw-locale.mjs'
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
import { settled } from '../../lib/btw-mock.mjs'
import { answerText, btwModalCount, cardContainsComposer, composerDraft, composerFocused, focusCard, liveText, pressInCard, reopenEmpty } from '../../lib/suite-page.mjs'
import { SEL } from '../../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'keys', budgetMs: 90000, covers: ['R7', 'N6', 'R2'] }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_KY1'
const Q2 = 'E2E_Q_KY2'
const Q3 = 'E2E_Q_KY3'
const Q4 = 'E2E_Q_KY4'
const ALL_Q = [Q1, Q2, Q3, Q4]

/** Texto BRUTO que o mock devolve para `E2E_SIDE_MD`. */
const RAW_MD = 'MD-ANSWER **BOLD_MD** `code_MD`'

/**
 * Executa a fase `keys`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)
  // A cópia da ky1 usa a Clipboard API (contexto seguro de loopback); a
  // permissão é concedida por origem, sem imprimir a URL com token.
  await h.context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(process.env.DSH_URL ?? 'http://127.0.0.1').origin,
  })

  // --- preparo: turno do pai + S0 ---------------------------------------
  h.trace('keys:preparo')
  const parent = await sendParent(page, 'E2E: turno do pai (keys)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('keys/ky0: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)
  await h.waitForMock((log) => settled(log), 20000)
  const entry = await waitFor(() => resolveSessionLog(env.E2E_SESSIONS_DIR, sessionIdOf(page) ?? ''), 15000, 100)
  if (entry === false) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)
  const sides0 = h.readMockLog().filter((event) => event.event === 'request' && event.purpose === 'btw').length

  // --- ky1: c copia o Markdown bruto -----------------------------------
  h.trace('keys:ky1 copy')
  await sendBtw(page, `/btw E2E_SIDE_MD ${Q1}`)
  const done1 = await waitBtwState(page, 'done', 20000)
  const domBefore = await answerText(page)
  const domShape = await page.evaluate(() => {
    const answer = document.querySelector('[data-testid="btw-answer"]')
    return {
      strong: answer === null ? null : answer.querySelector('strong')?.textContent ?? null,
      code: answer === null ? null : answer.querySelector('code')?.textContent ?? null,
      text: answer === null ? '' : answer.innerText ?? '',
    }
  })
  await clickWhenStable(page, SEL.tid('btw-answer'))
  await focusCard(page)
  await page.keyboard.press('c')
  const copyAnnounce = await waitFor(async () => {
    const live = await liveText(page)
    return live.includes(englishText('btw.copy.done')) ? live : false
  }, 10000, 100)
  const clipboard = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''))
  const rawCopied = clipboard.includes('**BOLD_MD**') && clipboard.includes('`code_MD`')
  const renderedDom = domShape.strong === 'BOLD_MD' && domShape.code === 'code_MD' && !domShape.text.includes('**') && !domShape.text.includes('`')
  h.check(
    'keys/ky1: c copia o Markdown bruto (**BOLD_MD**) com o DOM renderizado (strong/code, sem **)',
    done1 === 'done' && rawCopied && renderedDom,
    `estado=${done1} brutoCopiado=${rawCopied} strong=${String(domShape.strong)} code=${String(domShape.code)} semAsteriscos=${!domShape.text.includes('**')} mdBrutoIgual=${clipboard.trim() === RAW_MD}`,
  )
  h.check(
    'keys/ky1b: btw-live anuncia a cópia localizada',
    copyAnnounce !== false,
    `anúncio=${JSON.stringify(String(copyAnnounce).slice(0, 80))} dom=${JSON.stringify(domBefore.slice(0, 40))}`,
  )

  // --- ky2: x com 1 troca limpa na hora --------------------------------
  h.trace('keys:ky2 x com 1 troca')
  await pressInCard(page, 'x')
  const cleared1 = await waitFor(async () => {
    const count = await page.locator(SEL.card).count()
    const rows = await page.locator(SEL.tid('btw-thread-row')).count()
    const state = count === 0 ? 'idle' : await page.locator(SEL.card).first().getAttribute('data-btw-state')
    return rows === 0 && (count === 0 || state === 'idle') ? { count, state } : false
  }, 10000, 100)
  const emptyCard = await reopenEmpty(page)
  const sidesAfterEmpty = h.readMockLog().filter((event) => event.event === 'request' && event.purpose === 'btw').length
  const emptyText = englishText('btw.card.empty')
  h.check(
    'keys/ky2: x com 1 troca limpa na hora (0 linhas) e /btw vazio abre cartão vazio sem pedido',
    cleared1 !== false && emptyCard.count === 1 && emptyCard.rows === 0
      && emptyCard.question.includes(emptyText) && sidesAfterEmpty === sides0 + 1,
    `limpo=${JSON.stringify(cleared1)} cartãoVazio=${emptyCard.count === 1 && emptyCard.rows === 0}`
      + ` textoVazio=${emptyCard.question.includes(emptyText)} laterais=${sides0}→${sidesAfterEmpty}`,
  )

  // --- ky3: x com 2 trocas exige confirmação ---------------------------
  h.trace('keys:ky3 x com 2 trocas')
  await sendBtw(page, `/btw ${Q2}`)
  await waitBtwState(page, 'done', 20000)
  await sendBtw(page, `/btw ${Q3}`)
  const done3 = await waitBtwState(page, 'done', 20000)
  await pressInCard(page, 'x')
  const confirmLive = await waitFor(async () => {
    const live = await liveText(page)
    return live.includes(englishText('btw.confirm.clear').replace('{n}', '2')) ? live : false
  }, 10000, 100)
  const rowsAfterFirstX = await page.locator(SEL.tid('btw-thread-row')).count()
  await pressInCard(page, 'x')
  const cleared2 = await waitFor(async () => (await page.locator(SEL.tid('btw-thread-row')).count()) === 0, 10000, 100)
  h.check(
    'keys/ky3: x com 2 trocas arma a confirmação (btw-live) e o 2º x limpa',
    done3 === 'done' && confirmLive !== false && rowsAfterFirstX === 2 && Boolean(cleared2),
    `confirmação=${confirmLive !== false} linhasApós1ºx=${rowsAfterFirstX} limpo=${Boolean(cleared2)}`,
  )

  // --- ky4: atalhos inertes com o foco no COMPOSITOR -------------------
  h.trace('keys:ky4 foco no compositor')
  await sendBtw(page, `/btw ${Q4}`)
  await waitBtwState(page, 'done', 20000)
  const rowsBeforeType = await page.locator(SEL.tid('btw-thread-row')).count()
  const composer = page.locator(SEL.composer).first()
  await composer.focus()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('xc')
  const draft = await composerDraft(page)
  const containsComposer = await cardContainsComposer(page)
  const dialogs = await btwModalCount(page)
  const rowsAfterType = await page.locator(SEL.tid('btw-thread-row')).count()
  h.check(
    'keys/ky4: N6 com o foco no compositor, "xc" vira rascunho e não aciona o cartão (sem modal)',
    draft.text.includes('xc') && rowsBeforeType === 1 && rowsAfterType === rowsBeforeType
      && containsComposer === false && dialogs === 0,
    `rascunho=${JSON.stringify(draft.text.slice(0, 20))} linhas=${rowsBeforeType}→${rowsAfterType}`
      + ` cartãoContémCompositor=${containsComposer} dialogs=${dialogs}`,
  )

  // --- ky5: Escape devolve o foco e /btw vazio reabre o mesmo texto ----
  h.trace('keys:ky5 Escape')
  await focusCard(page)
  const answerBeforeHide = await answerText(page)
  await page.keyboard.press('Escape')
  const hidden = await waitFor(async () => (await page.locator(SEL.card).count()) === 0, 10000, 100)
  const focusBack = await waitFor(() => composerFocused(page), 5000, 100)
  const reopened = await reopenEmpty(page)
  const sameText = reopened.answer.trim() === answerBeforeHide.trim() && answerBeforeHide.trim() !== ''
  h.check(
    'keys/ky5: Esc com o cartão ocioso o esconde, devolve o foco ao compositor e /btw vazio reabre o MESMO texto',
    Boolean(hidden) && Boolean(focusBack) && reopened.count === 1 && reopened.rows === 1 && sameText,
    `escondido=${Boolean(hidden)} focoNoCompositor=${Boolean(focusBack)} linhas=${reopened.rows} mesmoTexto=${sameText}`,
  )

  // --- r2 ---------------------------------------------------------------
  h.trace('keys:r2')
  await h.waitForMock((log) => settled(log), 20000)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const occurrences = ALL_Q.reduce((total, token) => total + s1.text.split(token).length - 1, 0)
  const commandEvents = s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  h.check(
    'keys/r2: JSONL do pai idêntico ao S0, 0 E2E_Q_*, 0 command/*',
    s1.sha256 === s0.sha256 && occurrences === 0 && commandEvents === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences} command=${commandEvents}`,
  )

  await h.shot('01-keys')
  h.check('keys/tripwire: sem pageErrors nem bootWarnings', tripwire.ok(), tripwire.detail())
}
