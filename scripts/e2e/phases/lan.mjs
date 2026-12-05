/**
 * scripts/e2e/phases/lan.mjs — fase `lan` do E2E de browser (HTTP de LAN simulado).
 *
 * O `/btw` precisa funcionar em **HTTP simples de LAN**, onde `crypto.randomUUID`
 * não existe (só em contexto seguro). A simulação: `context.addInitScript` remove
 * `Crypto.prototype.randomUUID` ANTES de qualquer script da página; o loopback do
 * Chromium continua um contexto seguro para as demais APIs (a LAN real — IP
 * não-loopback — fica no checklist manual da F5-RC; este é o limite registrado).
 *
 * - **LN1** `typeof crypto.randomUUID === 'undefined'` na página (simulação
 *   ativa) e o app abre com o compositor operante — se o PRÓPRIO DSH não abrir
 *   sem `randomUUID`, é defeito do DSH em LAN (fora do escopo do plugin): a
 *   fase FALHA com o diagnóstico;
 * - **LN2** turno do pai e `/btw E2E_Q_LN1` ⇒ `done`, 0 `pageerror`;
 * - **LN3′** (contrato ADR-02 (b), não o literal de transporte (a) da spec): o
 *   `clientRequestId` na forma `btw-<uuid v4>` (o `newRequestId` da F2-07 por
 *   `getRandomValues`) viaja no **corpo HTTP da RPC unária `start`**
 *   (`{type:'client-request',payload:{…clientRequestId…}}`; o `start` é unário
 *   e o `watch` é o stream — `src/host/remote.ts:1-3`), e um 2º `/btw` gera um
 *   id DISTINTO; `collectWsFrames` segue provando que o transporte WS do mux
 *   carrega o `watch` por `exchangeId`;
 * - **LN4** R2: o JSONL do pai continua IDÊNTICO (`sha256`) e sem `E2E_Q_LN1`.
 *
 * @module phases/lan
 */

import { countSessions, resolveSessionLog, stableLog } from '../lib/btw-log.mjs'
import {
  collectWsFrames,
  composerEditable,
  installBtwTripwire,
  installStateTrail,
  openApp,
  parentIdle,
  sendBtw,
  sendParent,
  waitBtwState,
  waitChatContains,
} from '../lib/btw-page.mjs'
import { settled } from '../lib/btw-mock.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'lan', budgetMs: 90000 }

/** Perguntas únicas da fase (nunca podem aparecer no log do pai). */
const Q1 = 'E2E_Q_LN1'
const Q2 = 'E2E_Q_LN2'

/** Forma do `clientRequestId` gerado sem `crypto.randomUUID` (F2-07). */
const REQUEST_ID = /^btw-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u
/** Busca TODAS as ocorrências num frame de texto. */
const REQUEST_ID_ALL = /btw-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gu

/** Ids de requisição encontrados nos frames de texto enviados. */
function requestIdsOf(frames) {
  const ids = []
  for (const frame of frames) {
    const matches = frame.match(REQUEST_ID_ALL)
    if (matches === null) continue
    for (const id of matches) if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

/** Um corpo de RPC unário enviado pela página (POST) — o transporte do `start`. */
function collectRpcBodies(page) {
  const bodies = []
  page.on('request', (request) => {
    if (request.method() !== 'POST') return
    try {
      const body = request.postData()
      if (typeof body === 'string' && body !== '') bodies.push(body)
    } catch {
      /* sem corpo legível: ignora */
    }
  })
  return { bodies }
}

/** Ids de requisição `btw-<uuid v4>` nos corpos de RPC unário. */
function requestIdsInBodies(bodies) {
  const ids = []
  for (const body of bodies) {
    const matches = body.match(REQUEST_ID_ALL)
    if (matches === null) continue
    for (const id of matches) if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

/** Nome do método RPC (`start`) do primeiro corpo que contém o id. */
function rpcMethodOf(bodies, id) {
  for (const body of bodies) {
    if (!body.includes(id)) continue
    try {
      const parsed = JSON.parse(body)
      if (parsed !== null && typeof parsed === 'object' && typeof parsed.method === 'string') return parsed.method
    } catch {
      /* corpo não-JSON: sem método */
    }
  }
  return '?'
}

/** Frames `open` do mux que carregam o `watch` (endpoint + `exchangeId` `bx_…`). */
function watchFrames(frames) {
  const opens = []
  for (const frame of frames) {
    let parsed
    try {
      parsed = JSON.parse(frame)
    } catch {
      continue
    }
    if (parsed === null || typeof parsed !== 'object' || parsed.type !== 'open') continue
    const endpoint = typeof parsed.endpoint === 'string' ? parsed.endpoint : ''
    if (!/watch/u.test(endpoint)) continue
    const payload = JSON.stringify(parsed.payload ?? null)
    const exchange = /bx_[0-9a-f]{16}/u.exec(payload)
    opens.push({ endpoint, exchangeId: exchange === null ? null : exchange[0] })
  }
  return opens
}

/**
 * Executa a fase `lan`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { context, page } = await h.newPage()
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  // Simulação da LAN: o `e2e-mock` não usa o UUID nativo; o plugin tem de usar
  // `getRandomValues`. Pode rodar em qualquer página criada DEPOIS do script.
  await context.addInitScript(() => {
    try {
      delete Crypto.prototype.randomUUID
    } catch {
      /* prototype congelado: o check LN1 reprova com diagnóstico */
    }
  })
  // ANTES do goto: frames de TEXTO do mux (watch) e corpos de RPC unário (start).
  const websocket = collectWsFrames(page)
  const rpc = collectRpcBodies(page)
  await openApp(page)

  // --- LN1: a simulação está ativa e o app abre -------------------------
  const simulated = await page.evaluate(() => typeof crypto.randomUUID === 'undefined')
  const editable = await composerEditable(page)
  h.check(
    'lan: LN1 crypto.randomUUID removido e app abre com compositor operante',
    simulated && editable,
    `randomUUID=${simulated ? 'undefined' : 'presente'} compositor=${editable} — se o DSH não abre sem randomUUID, é defeito do DSH em LAN (fora do escopo)`,
  )

  // --- LN2: pai + /btw done sem pageerror -------------------------------
  h.trace('lan: turno do pai')
  const parent = await sendParent(page, 'E2E: turno do pai (lan)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('lan: LN2 turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)
  await h.waitForMock((log) => settled(log), 20000)
  const entry = resolveSessionLog(h.env.E2E_SESSIONS_DIR, await page.evaluate(
    () => document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') ?? null,
  ))
  if (entry === undefined) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(h.env.E2E_SESSIONS_DIR, entry.id)
  const sessions0 = countSessions(h.env.E2E_SESSIONS_DIR)

  h.trace('lan:/btw')
  await sendBtw(page, `/btw ${Q1}`)
  const done1 = await waitBtwState(page, 'done', 20000)
  const errors1 = tripwire.pageErrors.length
  h.check(
    'lan: LN2 /btw em done sem pageerror',
    done1 === 'done' && errors1 === 0,
    `estado=${done1} pageErrors=${errors1}`,
  )

  // --- LN3′: clientRequestId no corpo do `start` unário (ADR-02 (b)) -----
  const bodies = rpc.bodies
  const idsAfterFirst = requestIdsInBodies(bodies)
  const methods = [...new Set(idsAfterFirst.map((id) => rpcMethodOf(bodies, id)))]
  h.check(
    'lan: LN3′ clientRequestId btw-<uuid v4> no corpo do start unário (transporte (b))',
    idsAfterFirst.length >= 1 && idsAfterFirst.every((id) => REQUEST_ID.test(id)),
    `corposPOST=${bodies.length} ids=${JSON.stringify(idsAfterFirst)} métodos=${JSON.stringify(methods)}`,
  )
  h.trace('lan:2º /btw')
  await sendBtw(page, `/btw ${Q2}`)
  const done2 = await waitBtwState(page, 'done', 20000)
  await h.waitForMock((log) => settled(log), 20000)
  const idsAfterSecond = requestIdsInBodies(rpc.bodies)
  h.check(
    'lan: LN3′ o 2º /btw gera um clientRequestId DISTINTO',
    done2 === 'done' && idsAfterSecond.length >= 2 && new Set(idsAfterSecond).size === idsAfterSecond.length,
    `ids=${JSON.stringify(idsAfterSecond)}`,
  )
  // O WS do mux continua sendo o transporte do `watch` (por exchangeId).
  const watches = watchFrames(websocket.frames)
  // O mux também abre watches de outras partes do shell (terminal/account/…):
  // o oráculo é o endpoint do PRÓPRIO plugin (`btw/watch`) carregando o
  // `exchangeId` `bx_…` devolvido pelo `start` — o WS NÃO carrega o
  // `clientRequestId` (transporte (b): unário `start` + stream `watch`).
  const btwWatches = watches.filter((entry) => entry.endpoint.includes('btw'))
  h.check(
    'lan: LN3′ WS do mux carrega o watch do /btw por exchangeId (collectWsFrames)',
    websocket.frames.length > 0 && btwWatches.length >= 1
      && btwWatches.every((entry) => entry.exchangeId !== null),
    `frames=${websocket.frames.length} opensWatch=${watches.length} endpoints=${JSON.stringify([...new Set(watches.map((entry) => entry.endpoint))])} btwWatches=${JSON.stringify(btwWatches)}`,
  )

  // --- LN4: R2 ---------------------------------------------------------
  const s1 = await stableLog(h.env.E2E_SESSIONS_DIR, entry.id)
  const occurrences = s1.text.split(Q1).length - 1 + (s1.text.split(Q2).length - 1)
  h.check(
    'lan: LN4 R2 JSONL do pai idêntico e sem E2E_Q_*',
    s1.sha256 === s0.sha256 && occurrences === 0 && countSessions(h.env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences} sessões=${sessions0}→${countSessions(h.env.E2E_SESSIONS_DIR)}`,
  )

  await h.shot('01-lan')
  h.check('lan: tripwire limpo', tripwire.ok(), tripwire.detail())
}
