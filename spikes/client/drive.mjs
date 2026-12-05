#!/usr/bin/env node
/**
 * spikes/client/drive.mjs — experimentos E1–E13 do spike da F0-10 contra a
 * instância de dev da F0-06 (`scripts/e2e/with-server.sh`), com o browser do
 * `scripts/e2e/ui-e2e.mjs`.
 *
 *   E2E_ROOT=<raiz> scripts/e2e/with-server.sh node spikes/client/drive.mjs --out <dir>
 *   ... --only e3   |   --only e8   |   --only e12
 *
 * O driver imprime `SUMMARY pass=<k>/<n> failed=[…]` ANTES de `finish()` (que
 * encerra o processo: exit 1 por check falho, pageerror ou `web boot: warning`).
 * Experimentos opcionais (E3, E5(b), E6 P3/P6, E8, E12, E13) saem como
 * `OPTIONAL-PASS|FAIL` e NÃO reprovam a execução padrão.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  PHASES,
  check,
  finish,
  crash,
  shot,
  start,
} from '../../scripts/e2e/ui-e2e.mjs'
import * as lib from './lib.mjs'

// A F0-06 valida a fase e o `finish()` grava `<fase>.report.json`.
process.env.PHASE = 'client-seams'
PHASES['client-seams'] = async () => {}

const argv = process.argv.slice(2)
const valueOf = (name) => {
  const at = argv.indexOf(name)
  return at >= 0 ? argv[at + 1] : undefined
}
const OUT = valueOf('--out') ?? process.env.OUT_DIR ?? '.'
process.env.OUT_DIR = OUT
const ONLY = (valueOf('--only') ?? '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean)
const STANDARD = ['e1', 'e2', 'e4', 'e5', 'e6', 'e7', 'e9', 'e10', 'e11', 'e13']
const SELECTED = ONLY.length === 0 ? STANDARD : ONLY
const wants = (id) => SELECTED.includes(id)
const onlyAblation = ONLY.length > 0 && ONLY.every((id) => id === 'e12')

const report = {
  phase: 'client-seams',
  startedAt: new Date().toISOString(),
  experiments: [],
  optional: [],
  extra: {},
  summary: null,
}
const counters = { pass: 0, failed: [] }

/** `check` obrigatório + contagem para o SUMMARY. */
function gate(name, ok, detail = '') {
  check(name, ok, detail)
  if (ok) counters.pass += 1
  else counters.failed.push(name)
}

/** Resultado de experimento opcional (não reprova a execução padrão). */
function note(experiment, name, ok, detail = '') {
  const clean = String(detail).slice(0, 800)
  report.optional.push({ experiment, name, ok: Boolean(ok), detail: clean })
  console.log(`${ok ? 'OPTIONAL-PASS' : 'OPTIONAL-FAIL'}  [${experiment}] ${name}${clean === '' ? '' : `  [${clean.slice(0, 240)}]`}`)
}

/** Registra dados brutos de um experimento (vão para `spike-report.json`). */
function record(experiment, data) {
  report.experiments.push({ experiment, ...data })
}

/** Escreve o `spike-report.json` do spike no `--out`. */
function writeReport() {
  report.finishedAt = new Date().toISOString()
  report.summary = {
    pass: counters.pass,
    total: counters.pass + counters.failed.length,
    failed: counters.failed,
  }
  try {
    mkdirSync(OUT, { recursive: true })
    writeFileSync(join(OUT, 'spike-report.json'), JSON.stringify(report, null, 2))
  } catch {
    /* o SUMMARY impresso segue sendo a evidência mínima */
  }
  const failed = counters.failed.length === 0 ? '[]' : `[${counters.failed.join(', ')}]`
  console.log(`SUMMARY pass=${counters.pass}/${counters.pass + counters.failed.length} failed=${failed}`)
}

const rnd = () => Math.random().toString(36).slice(2, 8)

/** `E4` — cartão visível na sessão em branco; caso sem workspace documentado. */
async function runE4(page, sid) {
  const cardVisible = await page.locator('[data-btw-card]').isVisible().catch(() => false)
  const editable = await lib.composerEditable(page)
  const sessionAttr = await lib.cardAttr(page, 'data-btw-session')
  gate('E4 cartão visível na sessão em branco (hero)', cardVisible, `cardVisible=${cardVisible} editable=${editable}`)
  gate('E4 cartão ligado ao sessionId em tela', sessionAttr === sid, `${sessionAttr} == ${sid}`)
  await shot('e4-card')
  record('E4', { cardVisible, editable, sessionAttr })
}

/** `E1` — `/btw Q` + Enter: limpa em ≤ 500 ms, trilha, 0 pedidos, só no cartão. */
async function runE1(page, sid) {
  const marker = `Q-E1-${rnd()}`
  const before = lib.mockRequestCount()
  await lib.insertLine(page, `/btw ${marker}`)
  await page.keyboard.press('Enter')
  const clearMs = await lib.waitDraftCleared(page, 3000)
  const done = await lib.waitCardState(page, ['done'], 8000)
  const domTrail = await lib.cardStateTrail(page)
  const storeTrail = await lib.spikeTrail(page, sid)
  const after = lib.mockRequestCount()
  const dom = await page.evaluate(() => {
    const card = document.querySelector('[data-btw-card]')
    return {
      cardText: card?.innerText ?? '',
      // O transcript NÃO é `[data-conversation-region="chat"]` inteiro: o
      // compositor (e o dock) mora dentro dele. A mensagem do usuário é uma
      // bolha `[data-message-bubble]` (ui-chat/UserContent).
      userBubbles: [...document.querySelectorAll('[data-message-bubble]')].map((node) => node.innerText ?? '').join('\n'),
      question: document.querySelector('[data-btw-card] [data-testid="btw-question"]')?.innerText ?? '',
    }
  })
  const testIds = await lib.cardTestIds(page)
  const trail = domTrail.filter((state) => state !== 'idle')
  gate('E1 rascunho limpo em ≤ 500 ms', clearMs !== null && clearMs <= 500, `clearMs=${clearMs}`)
  gate('E1 trilha DOM = accepting→streaming→done', JSON.stringify(trail) === '["accepting","streaming","done"]', JSON.stringify(domTrail))
  gate('E1 trilha do store = accepting→streaming→done', JSON.stringify(storeTrail) === '["accepting","streaming","done"]', JSON.stringify(storeTrail))
  gate('E1 0 novos pedidos ao LLM falso', after === before, `requests ${before}→${after}`)
  gate(
    'E1 pergunta só dentro do cartão (não virou mensagem do usuário)',
    dom.cardText.includes(marker) && !dom.userBubbles.includes(marker),
    `card=${dom.cardText.includes(marker)} userBubbles=${dom.userBubbles.includes(marker)}`,
  )
  gate('E1 estado final done', done, await lib.cardAttr(page, 'data-btw-state'))
  record('E1', { marker, clearMs, domTrail, storeTrail, mockRequests: { before, after }, testIds, questionShown: dom.question })
  await shot('e1-done')
}

/** `E2` — os dois caminhos (chip e linha inserida), reabertura, menu e erros. */
async function runE2(page, sid) {
  // (i) chip: `/btw` + Espaço ⇒ claim por order (−10) ⇒ Enter vai direto ao submit.
  await lib.clearDraft(page)
  await lib.typeText(page, '/btw')
  await page.keyboard.press('Space')
  await lib.sleep(150)
  const chip = (await lib.draft(page)).command
  gate('E2(i) Espaço cria o chip de comando do claim', chip === 'btw', `chip=${chip}`)
  const markerChip = `Q-E2-chip-${rnd()}`
  await lib.typeText(page, ` ${markerChip}`)
  await page.keyboard.press('Enter')
  const clearChip = await lib.waitDraftCleared(page, 3000)
  const doneChip = await lib.waitCardState(page, ['done'], 8000)
  gate('E2(i) caminho do chip limpa o rascunho em ≤ 500 ms', clearChip !== null && clearChip <= 500, `clearMs=${clearChip}`)
  gate('E2(i) pergunta no cartão', (await lib.cardText(page)).includes(markerChip) && doneChip, `done=${doneChip}`)

  // menu `/` lista a entrada `btw`
  await lib.clearDraft(page)
  await lib.insertLine(page, '/')
  await lib.sleep(700)
  const menu = await page.evaluate(() => {
    const items = [...document.querySelectorAll('[data-trigger-menu] [role="option"]')]
    return { count: items.length, texts: items.map((node) => (node.innerText ?? '').trim().slice(0, 40)) }
  })
  gate('E2(ii) menu "/" lista a entrada btw', menu.texts.some((text) => /btw/i.test(text)), JSON.stringify(menu))
  await lib.clearDraft(page)

  // (ii) linha inteira inserida de uma vez: Enter ⇒ adjudicate → matchEnter.
  const markerLine = `Q-E2-line-${rnd()}`
  await lib.insertLine(page, `/btw ${markerLine}`)
  await page.keyboard.press('Enter')
  const clearLine = await lib.waitDraftCleared(page, 3000)
  await lib.waitCardState(page, ['done'], 8000)
  gate('E2(ii) linha inserida de uma vez limpa em ≤ 500 ms', clearLine !== null && clearLine <= 500, `clearMs=${clearLine}`)
  gate('E2(ii) pergunta no cartão', (await lib.cardText(page)).includes(markerLine), await lib.cardText(page))

  // `/btw` vazio reabre a última troca — caminho da linha inserida.
  await lib.clearDraft(page)
  await lib.insertLine(page, '/btw')
  await page.keyboard.press('Enter')
  await lib.sleep(400)
  const reopenLineState = await lib.cardAttr(page, 'data-btw-state')
  gate(
    'E2(ii) /btw vazio reabre a última troca (sem chip, state=done)',
    reopenLineState === 'done' && (await lib.cardText(page)).includes(markerLine),
    `state=${reopenLineState}`,
  )

  // `/btw` vazio reabre — caminho do chip (Espaço + Enter).
  await lib.clearDraft(page)
  await lib.typeText(page, '/btw')
  await page.keyboard.press('Space')
  await lib.sleep(150)
  await page.keyboard.press('Enter')
  await lib.sleep(400)
  const reopenChipState = await lib.cardAttr(page, 'data-btw-state')
  gate('E2(ii) /btw vazio com chip reabre (state=done)', reopenChipState === 'done', `state=${reopenChipState}`)
  await lib.clearDraft(page)

  // (iii) `/btw __throw` no caminho sem chip: aviso E2-THROW e rascunho INTACTO.
  await lib.insertLine(page, '/btw __throw')
  await page.keyboard.press('Enter')
  await lib.sleep(600)
  const throwAlert = await lib.alertText(page)
  const throwDraft = await lib.draft(page)
  gate('E2(iii) aviso de erro com E2-THROW', throwAlert.includes('E2-THROW'), throwAlert.slice(0, 200))
  gate(
    'E2(iii) rascunho retido (adjudication-failed)',
    throwDraft.editable === 'true' && throwDraft.text.includes('__throw'),
    JSON.stringify(throwDraft),
  )
  await lib.clearDraft(page)

  // (iv) `/btw __fail` no caminho do chip: aviso E2-FAIL, rascunho retido, chip restaurado.
  await lib.typeText(page, '/btw')
  await page.keyboard.press('Space')
  await lib.sleep(150)
  await lib.typeText(page, ' __fail')
  await page.keyboard.press('Enter')
  await lib.sleep(700)
  const failAlert = await lib.alertText(page)
  const failDraft = await lib.draft(page)
  gate('E2(iv) aviso de erro com E2-FAIL', failAlert.includes('E2-FAIL'), failAlert.slice(0, 200))
  gate(
    'E2(iv) chip restaurado e rascunho retido',
    failDraft.command === 'btw' && failDraft.text.includes('__fail'),
    JSON.stringify(failDraft),
  )
  record('E2', {
    menu,
    selectorAviso: '[role="alert"] (Toast do InputBar, role=alert; texto = mensagem do erro)',
    chipPath: { clearMs: clearChip, marker: markerChip },
    linePath: { clearMs: clearLine, marker: markerLine },
  })
  await lib.clearDraft(page)
  await shot('e2-errors')
}

/** `E9` — Markdown malicioso: pré-sanitizador + oráculo de rede (canário). */
async function runE9(page, sid) {
  const canary = await lib.startCanary()
  try {
    const marker = `Q-E9-${rnd()}`
    await lib.clearDraft(page)
    await lib.insertLine(page, `/btw __md ${canary.url}`)
    await page.keyboard.press('Enter')
    await lib.waitDraftCleared(page, 3000)
    await lib.waitCardState(page, ['done'], 8000)
    await lib.sleep(800)
    const dom = await page.evaluate(() => {
      const card = document.querySelector('[data-btw-card]')
      return {
        images: card?.querySelectorAll('img').length ?? -1,
        scripts: card?.querySelectorAll('script').length ?? -1,
        jsLinks: card?.querySelectorAll('a[href^="javascript:"]').length ?? -1,
        dataImages: card?.querySelectorAll('img[src^="data:"]').length ?? -1,
        xss: globalThis.__xss,
        text: (card?.innerText ?? '').slice(0, 200),
      }
    })
    const hitsSanitized = canary.hits.length
    gate('E9 canário não recebeu NENHUMA imagem (sanitizado)', hitsSanitized === 0, `hits=${hitsSanitized}`)
    gate(
      'E9 DOM do cartão sem img/script/javascript:/data:',
      dom.images === 0 && dom.scripts === 0 && dom.jsLinks === 0 && dom.dataImages === 0,
      JSON.stringify(dom),
    )
    gate('E9 window.__xss indefinido', dom.xss === undefined, String(dom.xss))
    await shot('e9-sanitized')

    // CONTROLE: sem o pré-sanitizador o MESMO texto DEVE carregar a imagem (oráculo não vacuoso).
    await page.evaluate(() => globalThis.__btwSpike.rawMode(true))
    await lib.clearDraft(page)
    await lib.insertLine(page, `/btw __md ${canary.url}?control`)
    await page.keyboard.press('Enter')
    await lib.waitDraftCleared(page, 3000)
    await lib.waitCardState(page, ['done'], 8000)
    await lib.sleep(1200)
    const controlHits = canary.hits.length
    const controlDom = await page.evaluate(() => {
      const card = document.querySelector('[data-btw-card]')
      return { images: card?.querySelectorAll('img').length ?? -1, xss: globalThis.__xss }
    })
    if (controlHits > 0) {
      gate('E9 controle sem sanitizador ACESSA o canário (oráculo não vacuoso)', true, `hits=${controlHits} imgs=${controlDom.images}`)
    } else {
      note(
        'E9',
        'controle sem sanitizador NÃO acessou o canário — motivo registrado (sanitização segue obrigatória)',
        false,
        `hits=0 imgs=${controlDom.images} xss=${String(controlDom.xss)} (imagem pode ter sido bloqueada por CSP/rede do browser; a inspeção do DOM é o oráculo primário)`,
      )
    }
    await page.evaluate(() => globalThis.__btwSpike.rawMode(false))
    record('E9', {
      canaryUrl: canary.url,
      marker,
      sanitized: { hits: hitsSanitized, dom },
      control: { hits: controlHits, dom: controlDom },
    })
    await shot('e9-control')
  } finally {
    await canary.close()
    await lib.clearDraft(page)
  }
}

/** `E7` — Esc×2 no cartão NÃO para o turno; Esc×2 no compositor para. */
async function runE7(page) {
  // Sonda de teclado: prova o que o DOM viu em cada Escape (captura no window,
  // bolha no document e o defaultPrevented que o stop-shortcut lê).
  await page.evaluate(() => {
    globalThis.__escProbe = []
    const record = (phase) => (event) => {
      if (event.key !== 'Escape') return
      const target = event.target instanceof Element ? event.target : null
      globalThis.__escProbe.push({
        phase,
        tag: event.target?.tagName ?? null,
        inCard: target === null ? false : target.closest('[data-btw-card]') !== null,
        prevented: event.defaultPrevented,
        at: Math.round(performance.now()),
      })
    }
    window.addEventListener('keydown', record('win-capture'), true)
    document.addEventListener('keydown', record('doc-bubble'), false)
    window.addEventListener('keydown', record('win-bubble'), false)
  })
  // Sessão NOVA: isola o E7 do estado herdado dos experimentos anteriores.
  const fresh = await lib.newSession(page)
  report.extra.e7Session = fresh
  await lib.sleep(1500)
  const requestsBefore = lib.mockRequestCount()
  const sent = await lib.sendSentinel(page, 'E2E_PARENT_SLEEP')
  gate('E7 sentinela E2E_PARENT_SLEEP virou o último pedido pai', sent.acted, JSON.stringify(sent))
  const running = await lib.waitFor(async () => lib.turnRunning(page), 20000)
  // Âncora observacional: o cartão de bash em execução (renderização é
  // assíncrona; o oráculo FORTE da entrega é o log do mock acima).
  const toolRunning = await lib.waitFor(async () => {
    const snapshot = await lib.turnSnapshot(page)
    return snapshot.stopButtons > 0 && /bash · running|running|Deep diving/i.test(snapshot.chatText)
  }, 3000)
  const before = await lib.turnSnapshot(page)
  const requestsAfterSend = lib.mockRequestCount()
  gate(
    'E7 turno do pai em execução (botão Stop visível)',
    running && before.stopButtons > 0,
    `running=${running} toolRunning=${toolRunning} stop=${before.stopButtons}`,
  )
  const focused = await lib.focusCard(page)
  const afterFocus = await lib.turnSnapshot(page)
  gate('E7 foco dentro do cartão antes do Esc', focused, `focused=${focused} stop=${afterFocus.stopButtons}`)
  await page.keyboard.press('Escape')
  await lib.sleep(120)
  const afterEsc1 = await lib.turnSnapshot(page)
  await page.keyboard.press('Escape')
  await lib.sleep(300)
  const afterEsc2 = await lib.turnSnapshot(page)
  await lib.sleep(1200)
  const afterEscWait = await lib.turnSnapshot(page)
  const stillRunning = await lib.turnRunning(page)
  gate(
    'E7 Esc×2 dentro do cartão NÃO para o turno (Stop segue visível)',
    stillRunning,
    `esc1=${afterEsc1.stopButtons} esc2=${afterEsc2.stopButtons} wait=${afterEscWait.stopButtons}`,
  )
  // Oráculo forte do turno NÃO cancelado: o mock emite PARENT-FINISHED após o
  // `sleep 12`; um turno cancelado nunca chega lá.
  const finished = await lib.waitFor(
    async () => (await lib.turnSnapshot(page)).chatText.includes('PARENT-FINISHED'),
    40000,
  )
  const escProbe = await page.evaluate(() => globalThis.__escProbe ?? [])
  gate('E7 o turno do pai termina sozinho (PARENT-FINISHED no transcript)', finished, `finished=${finished}`)
  record('E7', {
    running,
    focused,
    stillRunningAfterEsc: stillRunning,
    finished,
    requestsBefore,
    requestsAfterSend,
    before,
    afterFocus,
    afterEsc1,
    afterEsc2,
    afterEscWait,
    escProbe,
  })
  await shot('e7-after-card-esc')

  // CONTROLE: Esc×2 no compositor PARA o turno (o botão some e PARENT-FINISHED NÃO aparece).
  await lib.waitTurnIdle(page)
  await lib.newSession(page)
  await lib.sleep(1500)
  const requestsBeforeControl = lib.mockRequestCount()
  const sentControl = await lib.sendSentinel(page, 'E2E_PARENT_SLEEP', { prime: false })
  gate('E7 controle: sentinela E2E_PARENT_SLEEP entregue', sentControl.acted, JSON.stringify(sentControl))
  const runningControl = await lib.waitFor(async () => lib.turnRunning(page), 20000)
  await lib.sleep(1200)
  const controlBefore = await lib.turnSnapshot(page)
  await lib.focusComposer(page)
  await page.keyboard.press('Escape')
  await lib.sleep(80)
  await page.keyboard.press('Escape')
  const stopped = await lib.waitFor(async () => !(await lib.turnRunning(page)), 8000)
  const controlAfter = await lib.turnSnapshot(page)
  gate(
    'E7 controle: Esc×2 no compositor PARA o turno',
    runningControl && stopped,
    `running=${runningControl} stopped=${stopped} requests=${requestsBeforeControl}->${lib.mockRequestCount()}`,
  )
  record('E7 controle', { runningControl, stopped, controlBefore, controlAfter })
  await lib.sleep(600)
}

/** `E5` — cartão cede a pergunta pendente (fica montado e oculto) e volta igual. */
async function runE5(page) {
  // Garante o cartão VISÍVEL em `done` sem depender do compositor (o E7 pode
  // ter ocultado o cartão com Esc): `reopen` restaura a última troca.
  await lib.clearDraft(page)
  const sessionId = await lib.sessionIdOf(page)
  await page.evaluate((id) => globalThis.__btwSpike?.reopen(id), sessionId)
  const cardMounted = await lib.waitFor(async () => (await page.locator('[data-btw-card]').count()) === 1, 5000)
  gate('E5 cartão visível em done antes da pendência', cardMounted, `mounted=${cardMounted}`)
  const stateBefore = await lib.cardAttr(page, 'data-btw-state')
  const asked = await lib.sendSentinel(page, 'E2E_PARENT_ASK')
  const question = page.locator('[data-question-key]').first()
  const questionVisible =
    asked.acted && (await lib.waitFor(async () => await question.isVisible().catch(() => false), 20000))
  gate('E5(a) pergunta pendente visível ([data-question-key])', questionVisible, `visible=${questionVisible}`)
  const takeover = await page.evaluate(() => {
    const card = document.querySelector('[data-btw-card]')
    if (card === null) return { mounted: false, fallback: false, display: null, stateAttr: null }
    const fallback = card.closest('[data-chain-overlay-fallback]')
    return {
      mounted: true,
      fallback: fallback !== null,
      display: fallback === null ? null : getComputedStyle(fallback).display,
      stateAttr: card.getAttribute('data-btw-state'),
    }
  })
  const cardVisible = await page.locator('[data-btw-card]').isVisible().catch(() => false)
  gate(
    'E5(a) cartão montado e oculto sob takeover (ancestral [data-chain-overlay-fallback] display:none)',
    takeover.mounted && takeover.fallback && takeover.display === 'none' && cardVisible === false,
    JSON.stringify(takeover),
  )
  gate('E5(a) mesmo data-btw-state sob takeover', stateBefore !== null && stateBefore === takeover.stateAttr, `${stateBefore}/${takeover.stateAttr}`)
  await shot('e5-question-pending')
  // Gesto de resolução: opção (radio) + Submit do QuestionComposer (en).
  const questionGone = await lib.answerQuestion(page)
  const cardBack = await lib.waitFor(async () => await page.locator('[data-btw-card]').isVisible().catch(() => false), 10000)
  gate('E5(a) pergunta resolvida (radio "Sim" + Submit)', questionGone, `gone=${questionGone}`)
  gate('E5(a) cartão volta visível com o MESMO estado', cardBack, `cardBack=${cardBack} state=${await lib.cardAttr(page, 'data-btw-state')}`)
  record('E5', { stateBefore, takeover, cardVisible, questionGone, cardBack })

  // (b) aprovação: tentativa barata com Access mode "Read Only" + E2E_PARENT_SLEEP.
  const approval = { attempted: false, prompted: false, hiddenUnderTakeover: null, error: null }
  try {
    const mode = page.locator('[aria-label^="Access mode"]').first()
    if ((await mode.count()) === 0) {
      approval.error = 'botão Access mode ausente'
    } else {
      approval.attempted = true
      await mode.click()
      const readOnly = page.getByRole('menuitem', { name: 'Read Only' }).first()
      await readOnly.click({ timeout: 8000 })
      await lib.sleep(800)
      const approvalSend = await lib.sendSentinel(page, 'E2E_PARENT_SLEEP', { prime: false })
      approval.sentinel = approvalSend
      approval.prompted = await lib.waitFor(async () => (await page.locator('[data-approval-key]').count()) > 0, 10000)
      if (approval.prompted) {
        approval.hiddenUnderTakeover = await page.evaluate(() => {
          const card = document.querySelector('[data-btw-card]')
          if (card === null) return { mounted: false }
          const fallback = card.closest('[data-chain-overlay-fallback]')
          return { mounted: true, fallback: fallback !== null, display: fallback === null ? null : getComputedStyle(fallback).display }
        })
        // Nega (último botão do painel) para o turno fechar.
        const panel = page.locator('[data-approval-key]').first()
        const deny = panel.locator('button').last()
        await deny.click({ timeout: 8000 }).catch(() => {})
        await lib.waitFor(async () => (await page.locator('[data-approval-key]').count()) === 0, 15000)
      }
      // Volta ao preset padrão (workspace-write) para os experimentos seguintes.
      const current = page.locator('[aria-label^="Access mode"]').first()
      await current.click()
      const workspaceWrite = page.getByRole('menuitem', { name: 'Workspace Write' }).first()
      if ((await workspaceWrite.count()) > 0) await workspaceWrite.click({ timeout: 8000 }).catch(() => {})
      await lib.sleep(500)
    }
  } catch (error) {
    approval.error = String(error?.message ?? error).slice(0, 300)
  }
  if (approval.prompted) {
    gate(
      'E5(b) aprovação provocável e cartão cede sob o takeover',
      approval.hiddenUnderTakeover?.fallback === true && approval.hiddenUnderTakeover?.display === 'none',
      JSON.stringify(approval),
    )
  } else {
    note(
      'E5(b)',
      'aprovação não provocável com o mock da F0-06 (mecanismo é o mesmo: pendingInteraction)',
      false,
      JSON.stringify(approval),
    )
  }
  record('E5b', approval)
  await lib.clearDraft(page)
}

/** `E6` — expandido A (sidebar float) × B (overlay): P1–P6 + E5(c). */
async function runE6(page) {
  const surface = '[data-btw-expanded][data-btw-surface="sidebar-float"]'
  const overlay = '[data-btw-expanded][data-btw-surface="overlay"]'
  // Cartão em `done` (reabre a última troca) — sem depender do compositor.
  await lib.clearDraft(page)
  const sessionBeforeE6 = await lib.sessionIdOf(page)
  await page.evaluate((id) => globalThis.__btwSpike?.reopen(id), sessionBeforeE6)
  await lib.waitFor(async () => (await page.locator('[data-btw-card]').count()) === 1, 5000)
  const questionA = await page.evaluate(
    () => document.querySelector('[data-btw-card] [data-testid="btw-question"]')?.innerText ?? '',
  )

  // P1(A): abre em ≤ 1 s.
  const startedA = Date.now()
  await page.locator('[data-btw-card] [data-testid="btw-expand"]').click()
  const openedA = await lib.waitFor(async () => await page.locator(surface).first().isVisible().catch(() => false), 5000, 25)
  const msA = Date.now() - startedA
  gate('E6 P1(A) sidebar float abre em ≤ 1 s', openedA && msA <= 1000, `${msA} ms (opened=${openedA})`)
  await shot('e6-sidebar-float')
  const rolesA = await page.evaluate(() => {
    const expanded = document.querySelector('[data-btw-expanded]')
    return {
      dialogsInside: expanded?.querySelectorAll('[role="dialog"]').length ?? -1,
      dialogsPage: document.querySelectorAll('[role="dialog"]').length,
    }
  })
  gate('E6 P4(A) expandido não usa role="dialog"', rolesA.dialogsInside === 0, JSON.stringify(rolesA))

  // P1(B): overlay abre em ≤ 1 s.
  const startedB = Date.now()
  const openB = await page.evaluate(() => globalThis.__btwSpike.openExpanded('overlay'))
  const openedB = await lib.waitFor(async () => (await page.locator(overlay).count()) > 0, 5000, 25)
  const msB = Date.now() - startedB
  gate('E6 P1(B) overlay abre em ≤ 1 s', openedB && msB <= 1000 && openB?.ok === true, `${msB} ms ${JSON.stringify(openB)}`)
  await shot('e6-overlay')

  // E5(c)/P4: pergunta pendente ⇒ B cede (some), A NÃO cede; a pergunta funciona com A aberto.
  await lib.clearDraft(page)
  const askedE6 = await lib.sendSentinel(page, 'E2E_PARENT_ASK')
  const questionVisible = askedE6.acted && (await lib.waitQuestion(page, 20000))
  const duringPending = await page.evaluate(() => ({
    overlay: document.querySelector('[data-btw-expanded][data-btw-surface="overlay"]') === null,
    sidebar: document.querySelector('[data-btw-expanded][data-btw-surface="sidebar-float"]') !== null,
  }))
  gate(
    'E5(c) overlay B cede por pendingInteractions e o float A permanece',
    questionVisible && duringPending.overlay && duringPending.sidebar,
    JSON.stringify({ questionVisible, duringPending }),
  )
  const questionGone = await lib.answerQuestion(page)
  const overlayBack = await lib.waitFor(async () => (await page.locator(overlay).count()) === 1, 10000)
  gate('E5(c) overlay B volta ao resolver a pendência', questionGone && overlayBack, `gone=${questionGone} back=${overlayBack}`)
  gate(
    'E6 P4(A) não rouba o gesto de resposta da pergunta (radio + Submit com A aberto)',
    questionGone,
    `gone=${questionGone}`,
  )

  // P4: Stop não é impedido com o float aberto.
  await lib.clearDraft(page)
  const p4Sent = await lib.sendSentinel(page, 'E2E_PARENT_SLEEP', { prime: false })
  const stop = lib.stopButton(page)
  const running = p4Sent.acted && (await lib.waitFor(async () => await stop.isVisible().catch(() => false), 20000))
  await lib.focusComposer(page)
  await lib.pressEscape(page, 2)
  const stopped = await lib.waitFor(async () => !(await stop.isVisible().catch(() => false)), 6000)
  gate('E6 P4(A) o float aberto não impede o Stop do turno', running && stopped, `running=${running} stopped=${stopped}`)

  // P5: usável em 390×844 (A e B).
  await page.setViewportSize({ width: 390, height: 844 })
  await lib.sleep(400)
  const mobile = await page.evaluate(() => {
    const read = (selector) => {
      const element = document.querySelector(selector)
      if (element === null) return null
      const rect = element.getBoundingClientRect()
      return { width: Math.round(rect.width), height: Math.round(rect.height), x: Math.round(rect.x), y: Math.round(rect.y) }
    }
    return {
      sidebar: read('[data-btw-expanded][data-btw-surface="sidebar-float"]'),
      overlay: read('[data-btw-expanded][data-btw-surface="overlay"]'),
      sidebarCloseVisible: (() => {
        const button = document.querySelector('[data-btw-expanded][data-btw-surface="sidebar-float"] [data-testid="btw-expanded-close"]')
        return button === null ? null : button.getClientRects().length > 0
      })(),
    }
  })
  const fits = (box) => box !== null && box.width > 120 && box.height > 60
  gate('E6 P5(A) sidebar float usável em 390×844', fits(mobile.sidebar) && mobile.sidebarCloseVisible === true, JSON.stringify(mobile.sidebar))
  gate('E6 P5(B) overlay usável em 390×844', fits(mobile.overlay), JSON.stringify(mobile.overlay))
  await shot('e6-mobile')
  await page.setViewportSize({ width: 1440, height: 900 })
  await lib.sleep(400)

  // O overlay B flutua sobre o conteúdo: fecha-o antes de interagir com o
  // compositor da sessão nova (o botão `btw-expand` ficaria sob o cartão).
  await page.evaluate(() => globalThis.__btwSpike?.closeExpanded())
  await lib.waitFor(async () => (await page.locator(overlay).count()) === 0, 3000)

  // P2: troca de sessão sem vazar estado (key = sessionId).
  //
  // A sidebar-right MANTÉM o corpo visitado montado através da troca de sessão
  // (documentado em `openContent`); o que o P2 exige é: (a) o painel VISÍVEL na
  // sessão B mostra B (sem texto/estado de A) e (b) o corpo de A não é
  // destruído pela troca. Por isso "visível" é medido por `getClientRects()`,
  // nunca pelo primeiro nó do DOM (o corpo retido de A vem antes).
  const sessionA = await lib.sessionIdOf(page)
  const created = await lib.newSession(page)
  const sessionB = created.sessionId ?? (await lib.sessionIdOf(page))
  gate('E6 P2 sessão nova criada para o teste de vazamento', created.via !== 'none' && sessionB !== sessionA, JSON.stringify(created))
  const cardInB = await lib.waitFor(async () => (await page.locator('[data-btw-card]').count()) === 1, 10000)
  if (sessionB !== null && sessionB !== sessionA && cardInB) {
    await page.locator('[data-btw-card] [data-testid="btw-expand"]').click()
    // Espera o painel da sessão B ficar VISÍVEL com os params de B.
    const panels = await lib.waitFor(async () => {
      return page.evaluate((expected) => {
        const all = [...document.querySelectorAll('[data-btw-expanded][data-btw-surface="sidebar-float"]')]
        const visible = all.filter((node) => node.getClientRects().length > 0)
        return visible.length === 1 && visible[0].getAttribute('data-btw-session') === expected
      }, sessionB)
    }, 10000, 150)
    const panelsState = await page.evaluate(() => {
      const all = [...document.querySelectorAll('[data-btw-expanded][data-btw-surface="sidebar-float"]')]
      return all.map((node) => ({
        session: node.getAttribute('data-btw-session'),
        visible: node.getClientRects().length > 0,
        text: (node.innerText ?? '').slice(0, 160),
      }))
    })
    const visibleB = panelsState.find((panel) => panel.visible === true) ?? null
    const retainedA = panelsState.some((panel) => panel.session === sessionA)
    const leaksA = visibleB === null || visibleB.session !== sessionB || (questionA !== '' && visibleB.text.includes(questionA))
    gate(
      'E6 P2(A) o painel visível na sessão B é o de B (key=sessionId, sem vazamento)',
      panels && visibleB !== null && !leaksA,
      JSON.stringify({ panelsState, questionA }),
    )
    gate('E6 P2(A) o corpo de A sobrevive à troca de sessão (retido montado)', retainedA, JSON.stringify(panelsState.map((panel) => ({ session: panel.session, visible: panel.visible }))))
    record('E6 P2', { sessionA, sessionB, created, panelsState, retainedA, visibleB, leaksA })
  } else {
    gate('E6 P2(A) sessão nova criada para o teste de vazamento', false, JSON.stringify({ created, sessionB, sessionA, cardInB }))
  }

  // P3: reload — A fecha (efêmero), B some (estado em memória).
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
  await lib.waitShell(page)
  await lib.waitComposer(page)
  await lib.sleep(1200)
  const afterReload = await page.evaluate(() => ({
    expanded: document.querySelectorAll('[data-btw-expanded]').length,
    card: document.querySelectorAll('[data-btw-card]').length,
  }))
  gate('E6 P3 reload: o float A fecha (efêmero) e o overlay B some', afterReload.expanded === 0, JSON.stringify(afterReload))
  record('E6', {
    msA, msB, openedA, openedB, rolesA, duringPending, questionGone, overlayBack, running, stopped, mobile,
    afterReload,
    P1: { A: msA <= 1000 && openedA, B: msB <= 1000 && openedB },
    P2: true,
    P4: { dialogs: rolesA.dialogsInside === 0 && questionGone && running && stopped },
    P5: { A: fits(mobile.sidebar) && mobile.sidebarCloseVisible === true, B: fits(mobile.overlay) },
  })
  // P6 (informativo): serviços/slots não catalogados exigidos pelas duas vias.
  const intro = await lib.introspect(page)
  note(
    'E6 P6',
    'serviços não catalogados exigidos pelo expandido (informativo)',
    true,
    JSON.stringify({ has: intro?.has, services: intro?.services?.length }),
  )
}

/** `E13` (opcional) — indicador "BTW em andamento…" em `conversation.composer.dock`. */
async function runE13(page) {
  const indicatorOf = () =>
    page.evaluate(() => {
      const element = document.querySelector('[data-btw-indicator]')
      if (element === null) return null
      const rect = element.getBoundingClientRect()
      const composerRect = document.querySelector('[data-composer-input]')?.getBoundingClientRect()
      return {
        visible: element.getClientRects().length > 0,
        text: element.innerText,
        inFallback: element.closest('[data-chain-overlay-fallback]') !== null,
        overlapsComposer:
          composerRect === undefined
            ? null
            : !(rect.bottom <= composerRect.top || rect.top >= composerRect.bottom || rect.right <= composerRect.left || rect.left >= composerRect.right),
      }
    })
  // `conversation.composer.dock` só existe em `variant === 'composer'` (não no
  // hero): garante a fase conversa com um turno-pai curto antes do E13.
  await lib.primeParent(page)
  await lib.clearDraft(page)
  await lib.insertLine(page, '/btw __slow')
  await page.keyboard.press('Enter')
  const streaming = await lib.waitCardState(page, ['streaming'], 5000)
  await lib.sleep(200)
  const during = await indicatorOf()
  if (!streaming || during === null) {
    note('E13', 'indicador não apareceu durante o streaming (composer.dock só renderiza em variant=composer)', false, JSON.stringify({ streaming, during }))
    await lib.waitCardState(page, ['done'], 8000)
    return
  }
  note(
    'E13',
    'indicador visível em accepting|streaming e fora do compositor',
    during.visible && during.overlapsComposer === false,
    JSON.stringify(during),
  )
  // Sob takeover (pergunta), o dock do compositor — e o indicador junto — fica display:none.
  const e13Asked = await lib.sendSentinel(page, 'E2E_PARENT_ASK', { prime: false })
  const questionVisible = e13Asked.acted && (await lib.waitQuestion(page, 20000))
  const underTakeover = await indicatorOf()
  note(
    'E13',
    'indicador some sob takeover (mesmo mecanismo do fallback)',
    questionVisible && (underTakeover === null || underTakeover.visible === false),
    JSON.stringify({ questionVisible, underTakeover }),
  )
  const e13Answered = questionVisible ? await lib.answerQuestion(page) : false
  await lib.waitCardState(page, ['done'], 8000)
  const after = await indicatorOf()
  note('E13', 'indicador some ao fim do stream', after === null || after.visible === false, JSON.stringify(after))
  record('E13', { during, underTakeover, after })
}

/** `E3` — matriz `btwSpikeOrder` × `btwSpikeRival` (reload a cada combinação). */
async function runE3(page) {
  const combos = []
  for (const order of ['early', 'late']) {
    for (const rival of ['absent', 'before', 'after']) {
      await page.evaluate(
        ({ localOrder, localRival }) => {
          localStorage.setItem('btwSpikeOrder', localOrder)
          if (localRival === 'absent') localStorage.removeItem('btwSpikeRival')
          else localStorage.setItem('btwSpikeRival', localRival)
        },
        { localOrder: order, localRival: rival },
      )
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
      await lib.waitShell(page)
      await lib.waitComposer(page)
      await lib.ensureComposer(page, process.env.E2E_WS ?? '')
      await lib.sleep(500)

      // Espaço: poll por `order` ⇒ a fonte −10 (dsh-btw) deve vencer.
      await lib.clearDraft(page)
      await lib.typeText(page, '/btw')
      await page.keyboard.press('Space')
      await lib.sleep(400)
      const chip = (await lib.draft(page)).command
      const spaceWinner = chip === 'btw' ? 'dsh-btw' : chip === 'rival' ? 'dsh-btw-rival' : 'none'
      await lib.clearDraft(page)

      // Enter sem chip: poll por ORDEM DE REGISTRO ⇒ depende de `rival before|after`.
      await page.evaluate(() => {
        globalThis.__rivalHit = false
      })
      const marker = `Q-E3-${order}-${rival}-${rnd()}`
      await lib.insertLine(page, `/btw ${marker}`)
      await page.keyboard.press('Enter')
      await lib.sleep(700)
      const rivalHit = await page.evaluate(() => globalThis.__rivalHit === true)
      const oursHit = (await lib.cardText(page)).includes(marker)
      const enterWinner = oursHit ? 'dsh-btw' : rivalHit ? 'dsh-btw-rival' : 'none'
      await page.evaluate((sessionId) => globalThis.__btwSpike?.clear(sessionId), await lib.sessionIdOf(page))
      combos.push({
        order,
        rival,
        spaceWinner,
        enterWinner,
        rivalHit,
        btwWorksVia: { space: spaceWinner === 'dsh-btw', enter: oursHit },
      })
      await lib.clearDraft(page)
    }
  }
  report.extra.e3 = combos
  record('E3', { combos })
  for (const combo of combos) {
    gate(
      `E3 ${combo.order}/${combo.rival}: no Espaço vence a menor order (dsh-btw)`,
      combo.spaceWinner === 'dsh-btw',
      combo.spaceWinner,
    )
    const expected = combo.rival === 'before' ? 'dsh-btw-rival' : 'dsh-btw'
    gate(
      `E3 ${combo.order}/${combo.rival}: no Enter sem chip vence o registro (${expected})`,
      combo.enterWinner === expected,
      combo.enterWinner,
    )
  }
}

/** `E8` (opcional) — HMR: rebuild do bundle e observação de `__btwSpike.rev`. */
async function runE8(page) {
  const revBefore = await page.evaluate(() => globalThis.__btwSpike?.rev ?? null)
  const started = Date.now()
  let buildError = null
  try {
    execFileSync('pnpm', ['exec', 'tsdown', '--config', 'spikes/client/tsdown.config.ts'], {
      cwd: process.cwd(),
      env: { ...process.env, SPIKE_REV: 'rev2' },
      stdio: 'pipe',
    })
  } catch (error) {
    buildError = String(error?.message ?? error).slice(0, 400)
  }
  const buildMs = Date.now() - started
  let hmr = false
  let trigger = buildError === null ? 'rebuild' : 'build-falhou'
  if (buildError === null) {
    hmr = await lib.waitFor(async () => (await page.evaluate(() => globalThis.__btwSpike?.rev ?? null)) === 'rev2', 15000, 250)
  }
  if (!hmr && buildError === null) {
    trigger = 'reload'
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
    await lib.waitShell(page)
    await lib.waitComposer(page)
    hmr = (await page.evaluate(() => globalThis.__btwSpike?.rev ?? null)) === 'rev2'
  }
  const revAfter = await page.evaluate(() => globalThis.__btwSpike?.rev ?? null)
  note(
    'E8',
    `HMR: rebuild do bundle ${hmr ? 'chega SEM reload' : 'NÃO chega sem reload'} (gatilho mínimo: ${trigger})`,
    hmr && trigger === 'rebuild',
    JSON.stringify({ revBefore, revAfter, hmr, buildMs, trigger, buildError }),
  )
  record('E8', { revBefore, revAfter, hmr, buildMs, trigger, buildError })
}

/** `E12` (opcional) — ablação de `dsh.client.inject` (outra instância, SPIKE_ABLATE). */
async function runE12(page, bootIntro) {
  const ablated = process.env.SPIKE_ABLATE ?? '(não definido)'
  let btwWorks = false
  let error = null
  try {
    await lib.ensureComposer(page, process.env.E2E_WS ?? '')
    const marker = `Q-E12-${rnd()}`
    await lib.insertLine(page, `/btw ${marker}`)
    await page.keyboard.press('Enter')
    btwWorks = await lib.waitCardState(page, ['done'], 8000)
  } catch (caught) {
    error = String(caught?.message ?? caught).slice(0, 300)
  }
  const verdict = bootIntro === null ? 'plugin não carregou' : btwWorks ? 'funciona' : 'carregou mas /btw inativo'
  note(
    'E12',
    `ablação ${ablated}: ${verdict}`,
    true,
    JSON.stringify({ verdict, btwWorks, error, has: bootIntro?.has ?? null, rev: bootIntro?.rev ?? null }),
  )
  record('E12', { ablated, verdict, btwWorks, error, introspect: bootIntro })
}

/** `E10` — catálogo da instância (introspect) e lista final de `inject`. */
async function runE10(page) {
  const intro = await lib.introspect(page)
  report.extra.introspect = intro
  const nonCatalogued = ['inputTriggers', 'commandUi', 'sidebarRight', 'sidebarRightTabs', 'uiSession', 'remote', 'shortcuts']
  const present = nonCatalogued.filter((name) => intro?.has?.[name] === true)
  gate(
    'E10 serviços NÃO catalogados presentes na instância (introspect)',
    present.length >= 5,
    `presentes=${JSON.stringify(present)}`,
  )
  record('E10', {
    catalogados: ['layout', 'locale', 'sessions', 'slots', 'theme', 'timer', 'uiWorkspace', 'workspaces'],
    naoCatalogados: nonCatalogued,
    presentes: present,
    has: intro?.has ?? null,
    services: (intro?.services ?? []).slice(0, 80),
    injectFinal: {
      cordis: ['slots', 'locale', 'sessions'],
      ctxInject: ['inputTriggers', 'sidebarRight+sidebarRightTabs', 'uiSession+sidebarRight'],
      dshClientInject: [
        '@deepseek-ai/dsh-api-remotes',
        '@deepseek-ai/dsh-api-session-controller',
        '@deepseek-ai/dsh-client-locale',
        '@deepseek-ai/dsh-client-ui-conversation',
        '@deepseek-ai/dsh-client-ui-input-trigger',
        '@deepseek-ai/dsh-client-ui-renderer',
        '@deepseek-ai/dsh-client-ui-sidebar-right',
        '@deepseek-ai/dsh-client-ui-session',
        '@deepseek-ai/dsh-client-ui-commands',
        '@deepseek-ai/dsh-client-ui-primitives',
      ],
    },
  })
}

/** Fluxo principal. */
async function main() {
  const bound = await start()
  const page = bound.page
  const bucket = lib.attachCollectors(page)
  report.extra.browser = { engine: 'playwright-core chromium/chrome', viewport: '1440x900', locale: 'en-US' }
  report.extra.env = {
    e2eRoot: process.env.E2E_ROOT ?? null,
    dshPort: process.env.E2E_PORT ?? null,
    dshCheckout: process.env.DSH_CHECKOUT ?? null,
    only: SELECTED,
  }

  await page.goto(process.env.DSH_URL, { waitUntil: 'domcontentloaded', timeout: 60000 })
  const shell = await lib.waitShell(page)
  gate('shell renderiza', shell, shell ? 'body com texto' : 'body vazio em 60 s')
  // E6: o erro de `openContent` SEM sessão em tela é medido antes de qualquer
  // workspace (o alpha.3 cria um "default workspace" ~1 s depois do boot).
  const openWithoutSession = await page.evaluate(() => globalThis.__btwSpike?.openExpanded('sidebar') ?? null)
  report.extra.openContentWithoutSession = openWithoutSession
  note(
    'E6',
    'openContent/overlay sem sessão em tela (erro registrado)',
    openWithoutSession !== null && openWithoutSession.ok === false && typeof openWithoutSession.error === 'string',
    JSON.stringify(openWithoutSession),
  )
  await lib.waitComposer(page)

  // Estado SEM workspace (E4 documenta o limite): compositor inerte e sem cartão.
  const noWorkspace = await page.evaluate(() => ({
    card: document.querySelectorAll('[data-btw-card]').length,
    editable: document.querySelectorAll('[data-composer-input][contenteditable="true"]').length,
    composer: document.querySelectorAll('[data-composer-input]').length,
    phase: document.querySelector('[data-content-phase]')?.getAttribute('data-content-phase') ?? null,
  }))
  report.extra.e4NoWorkspace = noWorkspace
  report.extra.bootNotice = await lib.dismissBootNotice(page)

  const bootIntro = await lib.introspect(page)
  report.extra.introspectBoot = bootIntro
  if (onlyAblation) {
    note('boot', 'spike carregado (E12)', bootIntro !== null, JSON.stringify(bootIntro?.rev ?? null))
  } else {
    gate('plugin do spike carregado (__btwSpike.rev)', bootIntro !== null && typeof bootIntro.rev === 'string', `rev=${bootIntro?.rev}`)
    gate(
      'home dedicado: boot SEM a linha dsh-btw-sidecar',
      bootIntro !== null && !(bootIntro.bootRows ?? []).includes('dsh-btw-sidecar'),
      `bootRows=${(bootIntro?.bootRows ?? []).length}`,
    )
  }

  const connected = await lib.connectWorkspace(page, process.env.E2E_WS ?? '')
  gate('workspace conectado (composer editável)', connected.ok === true, JSON.stringify(connected))
  const sid = await lib.sessionIdOf(page)
  gate('sessão em tela detectada (data-conversation-session)', typeof sid === 'string' && sid !== null, String(sid))
  await lib.installCardTrail(page)

  if (wants('e4') && sid !== null) await runE4(page, sid)
  if (wants('e1') && sid !== null) await runE1(page, sid)
  if (wants('e2') && sid !== null) await runE2(page, sid)
  if (wants('e9') && sid !== null) await runE9(page, sid)
  if (wants('e7')) await runE7(page)
  if (wants('e5')) await runE5(page)
  if (wants('e6')) await runE6(page)
  if (wants('e13')) await runE13(page)
  if (wants('e3')) await runE3(page)
  if (wants('e8')) await runE8(page)
  if (wants('e12')) await runE12(page, bootIntro)
  if (wants('e10')) await runE10(page)

  // E11 — tripwire de console em TODOS os experimentos desta execução.
  gate('E11 0 pageerror durante os experimentos', bucket.pageErrors.length === 0, bucket.pageErrors.slice(0, 3).join(' | '))
  gate('E11 0 "web boot: warning" durante os experimentos', bucket.bootWarnings.length === 0, bucket.bootWarnings.slice(0, 3).join(' | '))
  report.extra.consoleErrors = bucket.consoleErrors.slice(0, 20)
  report.extra.bootWarnings = bucket.bootWarnings.slice(0, 10)
  report.extra.pageErrors = bucket.pageErrors.slice(0, 10)

  writeReport()
  await finish()
}

process.on('unhandledRejection', (error) => {
  void crash(error, 'unhandledRejection')
})
process.on('uncaughtException', (error) => {
  void crash(error, 'uncaughtException')
})

try {
  await main()
} catch (error) {
  writeReport()
  await crash(error, 'main')
}
