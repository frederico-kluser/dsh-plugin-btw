/**
 * scripts/e2e/suite/phases/followup.mjs — fase `followup` da suíte F5 (lane B).
 *
 * Prova o **follow-up multi-turno** com o prefixo cache-safe intacto (R7/R3) e
 * zero escrita na sessão-pai (R2):
 *
 * - **fu1** turno do pai + `S0` estável (marco do R2);
 * - **fu2** `/btw E2E_Q_FU1` ⇒ `done`; no campo `btw-followup` (foco por clique
 *   + `fill`) `E2E_SIDE_PROBE E2E_Q_FU2` + Enter ⇒ a trilha de
 *   `data-btw-state` mostra `accepting < streaming < done` pela SEGUNDA vez;
 *   a resposta é `PROBE last=true earlier=false` — a troca anterior só existe
 *   no SUFIXO (nunca no prefixo cache-safe) —, o campo esvazia e fica editável;
 * - **fu3** `btw-thread` com 2 linhas, contador `2/<max>`, a linha nova em foco
 *   e `btw-older` ausente;
 * - **fu4** fio: exatamente 2 laterais; `prefixOk(pai, lat1/lat2)`; MESMO
 *   `messageCount` nas duas; o prefixo de `messageShas` é idêntico e o último
 *   difere; `toolsSha` das duas = o do pai; `hasSessionId` conforme o ADR-04;
 * - **fu5** R2: `sha256` do JSONL do pai idêntico ao `S0`, 0 ocorrências de
 *   QUALQUER token `E2E_Q_*` da fase, mesma contagem de sessões e 0 `command/*`;
 * - **fu7** ponteiro, com cliques SIMPLES (sem o `clickWhenStable`, que foca
 *   antes de clicar): o foco num botão não move o cartão e o 1.º clique vindo
 *   do compositor acerta o botão; a dica de teclas fica escondida no campo de
 *   follow-up e aparece com foco de teclado num botão; o limpar arma no 1.º
 *   clique e limpa as 2 trocas com o 2.º clique no MESMO ponto da tela.
 *
 * @module suite/phases/followup
 */

import { countSessions, resolveSessionLog, stableLog } from '../../lib/btw-log.mjs'
import { lastParentRequest, parentRequests, prefixOk, settled, sideRequests } from '../../lib/btw-mock.mjs'
import {
  clickWhenStable,
  installBtwTripwire,
  installStateTrail,
  openApp,
  parentIdle,
  sendBtw,
  sendParent,
  sessionIdOf,
  stateTrail,
  waitBtwState,
  waitChatContains,
  waitFor,
} from '../../lib/btw-page.mjs'
import { englishText } from '../../lib/btw-locale.mjs'
import { answerText, expandReasoning, liveText } from '../../lib/suite-page.mjs'
import { SEL } from '../../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'followup', budgetMs: 90000, covers: ['R7', 'R3', 'R2'] }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_FU1'
const Q2 = 'E2E_Q_FU2'

/**
 * Executa a fase `followup`.
 * @param {object} h - handle da fase (contrato do `ui-e2e.mjs`).
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- fu1: turno do pai + S0 -------------------------------------------
  h.trace('followup:fu1')
  const parent = await sendParent(page, 'E2E: turno do pai (followup)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check(
    'followup/fu1: turno do pai concluído (PARENT-OK)',
    parent.ok && parentOk,
    `attempts=${parent.attempts} PARENT-OK=${parentOk}`,
  )
  await h.waitForMock((log) => settled(log), 20000)
  const entry = await waitFor(() => resolveSessionLog(env.E2E_SESSIONS_DIR, sessionIdOf(page) ?? ''), 15000, 100)
  if (entry === false) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)
  const parents0 = parentRequests(h.readMockLog()).length

  // --- fu2: /btw e follow-up pelo campo do cartão -----------------------
  h.trace('followup:fu2 /btw')
  await sendBtw(page, `/btw ${Q1}`)
  const done1 = await waitBtwState(page, 'done', 20000)
  const answer1 = await answerText(page)
  h.check(
    'followup/fu2: /btw inicial termina em done',
    done1 === 'done' && answer1.includes('BTW-ANSWER-'),
    `estado=${done1} resposta=${JSON.stringify(answer1.slice(0, 40))}`,
  )

  h.trace('followup:fu2 follow-up')
  const field = page.locator(SEL.tid('btw-followup')).first()
  await clickWhenStable(page, SEL.tid('btw-followup'))
  await field.fill(`E2E_SIDE_PROBE ${Q2}`)
  await page.keyboard.press('Enter')
  const secondRound = await waitFor(async () => {
    const trail = await stateTrail(page)
    const accepting = trail.filter((state) => state === 'accepting').length
    const streaming = trail.filter((state) => state === 'streaming').length
    const done = await page.locator(SEL.card).first().getAttribute('data-btw-state').catch(() => null)
    const answer = await answerText(page)
    return accepting >= 2 && streaming >= 2 && done === 'done' && answer.includes('PROBE') ? { trail, answer } : false
  }, 30000, 100)
  if (secondRound === false) {
    throw new Error('Erro: o follow-up não completou (2ª trilha accepting<streaming<done) — Solução: veja o relatório da fase')
  }
  const trail = await stateTrail(page)
  h.check(
    'followup/fu2: trilha de data-btw-state mostra accepting<streaming<done pela 2ª vez',
    trail.filter((state) => state === 'accepting').length >= 2
      && trail.filter((state) => state === 'streaming').length >= 2
      && trail.filter((state) => state === 'done').length >= 2,
    `trilha=${trail.join('→')}`,
  )
  h.check(
    'followup/fu3: PROBE last=true earlier=false (troca anterior só no sufixo)',
    secondRound.answer.trim() === 'PROBE last=true earlier=false',
    `resposta=${JSON.stringify(secondRound.answer.slice(0, 80))}`,
  )
  const fieldCleared = await waitFor(async () => {
    const value = await field.inputValue().catch(() => null)
    const disabled = await field.isDisabled().catch(() => true)
    return value === '' && disabled === false
  }, 15000, 100)
  h.check(
    'followup/fu4: campo de follow-up esvazia e volta a ser editável após o ACK',
    Boolean(fieldCleared),
    `vazioEditável=${Boolean(fieldCleared)}`,
  )

  // --- fu3: fio do cartão ----------------------------------------------
  h.trace('followup:fu5 thread')
  const rows = await page.locator(SEL.tid('btw-thread-row')).count()
  const counter = await page.locator(SEL.tid('btw-counter')).first().innerText().catch(() => '')
  const focused = await page
    .locator(`${SEL.tid('btw-thread-row')}[data-btw-focused="true"]`)
    .first()
    .getAttribute('data-btw-exchange-id')
    .catch(() => null)
  const focusedIsLast = await page.evaluate(() => {
    const rowsNow = [...document.querySelectorAll('[data-testid="btw-thread-row"]')]
    return rowsNow.length > 0 && rowsNow[rowsNow.length - 1].getAttribute('data-btw-focused') === 'true'
  })
  const older = await page.locator(SEL.tid('btw-older')).count()
  h.check(
    'followup/fu5: btw-thread com 2 linhas, contador 2/<max>, linha nova em foco e sem btw-older',
    rows === 2 && /^2\/\d+$/u.test(counter.trim()) && focused !== null && focusedIsLast && older === 0,
    `linhas=${rows} contador=${JSON.stringify(counter.trim())} focada=${focused} focoNaUltima=${focusedIsLast} older=${older}`,
  )

  // --- fu4: fio no mock e R3 no fio ------------------------------------
  h.trace('followup:fu6 fio')
  await h.waitForMock((log) => settled(log), 20000)
  const log = h.readMockLog()
  const sides = sideRequests(log)
  const lat1 = sides[0]
  const lat2 = sides[sides.length - 1]
  const lastParent = lastParentRequest(log)
  const parentCount = parentRequests(log).length
  const shaPrefixOk = lat1 !== undefined && lat2 !== undefined
    && lat2.messageCount === lat1.messageCount
    && JSON.stringify(lat2.messageShas.slice(0, -1)) === JSON.stringify(lat1.messageShas.slice(0, -1))
    && lat2.messageShas[lat2.messageShas.length - 1] !== lat1.messageShas[lat1.messageShas.length - 1]
  const wireOk = sides.length === 2 && lastParent !== null
    && prefixOk(lastParent, lat1) && prefixOk(lastParent, lat2)
    && lat1.toolsSha === lastParent.toolsSha && lat2.toolsSha === lastParent.toolsSha
    && shaPrefixOk
    && lat1.hasSessionId === false && lat2.hasSessionId === false
  h.check(
    'followup/fu6: 2 laterais com prefixo byte-a-byte do pai, mesmo messageCount e hasSessionId=false',
    wireOk && parentCount === parents0,
    `laterais=${sides.length} prefixo1=${lastParent !== null && prefixOk(lastParent, lat1)} prefixo2=${lastParent !== null && prefixOk(lastParent, lat2)}`
      + ` msgs=${lat1?.messageCount}/${lat2?.messageCount} prefixoShas=${shaPrefixOk} toolsSha=${lat1?.toolsSha === lastParent?.toolsSha}`
      + ` hasSessionId=${lat1?.hasSessionId}/${lat2?.hasSessionId} pais=${parentCount}`,
  )

  // --- fu5: R2 ----------------------------------------------------------
  h.trace('followup:r2')
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const occurrences = [Q1, Q2].reduce((total, token) => total + s1.text.split(token).length - 1, 0)
  const commandEvents = s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  h.check(
    'followup/r2: JSONL do pai idêntico ao S0, 0 E2E_Q_*, 0 command/* e mesma contagem de sessões',
    s1.sha256 === s0.sha256 && occurrences === 0 && commandEvents === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences} command=${commandEvents} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )

  await expandReasoning(page).catch(() => {})
  await h.shot('01-followup')

  // --- fu7: o cartão não muda de lugar sob o ponteiro -------------------
  // Encaixado sobre o compositor, o cartão cresce para CIMA: uma linha que
  // surgisse no foco movia os botões entre o mousedown e o mouseup.
  h.trace('followup:fu7 ponteiro')
  const composer = page.locator('[data-composer-input]').first()
  const cardBox = () => page.locator(SEL.card).first().boundingBox()
  const hintVisibility = () => page.evaluate(() => {
    const hint = document.querySelector('[data-testid="btw-keys-hint"]')
    return hint === null ? null : getComputedStyle(hint).visibility
  })
  const sameBox = (a, b) => a !== null && b !== null && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.height - b.height) < 0.5
  await composer.focus()
  const boxBefore = await cardBox()
  await page.locator(SEL.tid('btw-copy')).first().focus()
  const boxFocused = await cardBox()
  await composer.focus()
  const liveBefore = await liveText(page)
  await page.locator(SEL.tid('btw-copy')).first().click()
  const announced = await waitFor(async () => {
    const live = (await liveText(page)).trim()
    return live !== '' && live !== liveBefore.trim()
  }, 5000, 100)
  h.check(
    'followup/fu7a: foco num botão não move o cartão e o 1.º clique vindo do compositor acerta o botão',
    sameBox(boxBefore, boxFocused) && announced !== false,
    `antes=${JSON.stringify(boxBefore)} foco=${JSON.stringify(boxFocused)} cliqueAcertou=${announced !== false}`,
  )

  // Base nova: o aviso da cópia acima da barra já mudou a altura (esperado).
  const followField = page.locator(SEL.tid('btw-followup')).first()
  const boxBeforeField = await cardBox()
  await followField.click()
  const hintInField = await hintVisibility()
  const boxInField = await cardBox()
  await page.keyboard.press('Shift+Tab')
  const hintOnButton = await hintVisibility()
  const boxOnButton = await cardBox()
  const activeInCard = await page.evaluate(() => document.activeElement?.closest('[data-btw-card]') != null
    && document.activeElement?.tagName === 'BUTTON')
  h.check(
    'followup/fu7b: dica de teclas escondida no campo de follow-up e visível com foco de teclado num botão, sem mover o cartão',
    hintInField === 'hidden' && hintOnButton === 'visible' && activeInCard && sameBox(boxBeforeField, boxInField) && sameBox(boxBeforeField, boxOnButton),
    `campo=${hintInField} botão=${hintOnButton} focoNoCartão=${activeInCard} caixas=${JSON.stringify([boxBeforeField, boxInField, boxOnButton])}`,
  )

  await composer.focus()
  const clearBox = await page.locator(SEL.tid('btw-clear')).first().boundingBox()
  let armed = false
  let rowsWhenArmed = -1
  let cleared = false
  if (clearBox !== null) {
    const x = clearBox.x + clearBox.width / 2
    const y = clearBox.y + clearBox.height / 2
    const confirm = englishText('btw.confirm.clear').replace('{n}', '2')
    await page.mouse.click(x, y)
    armed = (await waitFor(async () => (await liveText(page)).includes(confirm), 5000, 100)) !== false
    rowsWhenArmed = await page.locator(SEL.tid('btw-thread-row')).count()
    await page.mouse.click(x, y)
    cleared = (await waitFor(async () => (await page.locator(SEL.tid('btw-thread-row')).count()) === 0, 8000, 100)) !== false
  }
  h.check(
    'followup/fu7c: limpar pelo mouse — o 1.º clique arma e o 2.º, no MESMO ponto, limpa as 2 trocas',
    armed && rowsWhenArmed === 2 && cleared,
    `armou=${armed} linhasArmado=${rowsWhenArmed} limpou=${cleared}`,
  )
  h.check('followup/tripwire: sem pageErrors nem bootWarnings', tripwire.ok(), tripwire.detail())
}
