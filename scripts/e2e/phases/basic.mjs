/**
 * scripts/e2e/phases/basic.mjs — fase `basic` do E2E de browser do `/btw`.
 *
 * Prova o caminho feliz no browser REAL do alpha.3, com o LLM falso:
 *
 * - b1 o compositor libera em ≤ 3 s depois do Enter (o ACK não espera o stream);
 * - b2 a trilha de `data-btw-state` (MutationObserver, barreira própria) vira
 *   `streaming` e termina em `done`, sem `error`/`degraded`;
 * - b3 `btw-answer` com `BTW-ANSWER-`, raciocínio recolhido por padrão
 *   (`aria-expanded="false"`) e `btw-usage` com o cache hit de 900/(40+900);
 * - b4 **R2**: `sha256` do JSONL do pai IDÊNTICO ao `S0`, 0 ocorrências de `Q`,
 *   0 eventos `command/*` e o mesmo número de sessões;
 * - b5 **R3 no fio**: exatamente 1 pedido lateral, `toolsSha` do pai,
 *   `prefixOk` (prefixo byte-a-byte), `+1` mensagem, mesma rota e
 *   `hasSessionId === false` (ADR-04/D1);
 * - b6 **N2**: nenhuma requisição própria fora de `/api/` durante o `/btw`;
 * - b7 screenshot do estado final + tripwire de console no fim.
 *
 * Ordem: `settled(log)` do mock ANTES de qualquer `S0` (um auxiliar tardio —
 * título — não pode virar falso R2) e `stableLog` (3 leituras iguais) para a
 * corrida da persistência. Nenhuma espera fixa.
 *
 * @module phases/basic
 */

import { countSessions, resolveSessionLog, stableLog } from '../lib/btw-log.mjs'
import {
  installBtwTripwire,
  installStateTrail,
  openApp,
  parentIdle,
  sendBtw,
  sendParent,
  stateTrail,
  sessionIdOf,
  waitBtwState,
  waitChatContains,
  waitDraftCleared,
} from '../lib/btw-page.mjs'
import { sideRequests, parentRequests, settled, prefixOk } from '../lib/btw-mock.mjs'
import { SEL } from '../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'basic', budgetMs: 90000 }

/** Pergunta única da fase: NUNCA pode aparecer no log do pai. */
const Q = 'E2E_Q_B1'

/**
 * Procura uma requisição HTTP "própria" (fora de `/api/`): caminho com `btw`
 * (sem caixa) ou método diferente de GET.
 * @param {{ method: string, path: string }} request - a requisição observada.
 * @returns {boolean} `true` quando viola o N2.
 */
function isOwnRoute(request) {
  if (request.path.startsWith('/api/')) return false
  return request.path.toLowerCase().includes('btw') || request.method !== 'GET'
}

/**
 * Executa a fase `basic`.
 * @param {object} h - handle da fase (`{ page, env, check, shot, trace, ... }`).
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)

  // --- turno do pai (sem sentinela) --------------------------------------
  h.trace('basic: turno do pai')
  const parent = await sendParent(page, 'E2E: turno do pai (basic)')
  if (!parent.ok) h.check('basic: turno do pai entregue', false, `attempts=${parent.attempts}`)
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('basic: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts} parentOk=${parentOk}`)

  // --- S0: log do pai ESTÁVEL (R2) ---------------------------------------
  await h.waitForMock((log) => settled(log), 20000)
  const logEntry = resolveSessionLog(env.E2E_SESSIONS_DIR, await sessionIdOf(page))
  if (logEntry === undefined) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH e o relatório da fase')
  h.trace('basic:s0')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, logEntry.id)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)

  // --- /btw real + observação da rede ------------------------------------
  /** @type {{ method: string, path: string }[]} */
  const http = []
  const onRequest = (request) => {
    try {
      const parsed = new URL(request.url())
      http.push({ method: request.method(), path: parsed.pathname })
    } catch {
      /* URL sintética: sem pathname */
    }
  }
  page.on('request', onRequest)

  h.trace('basic:/btw')
  await sendBtw(page, `/btw ${Q}`)

  // b1: o ACK libera o compositor em ≤ 3 s (não espera o fim do stream).
  const clearMs = await waitDraftCleared(page, 3000)
  h.check('basic: b1 compositor livre em ≤ 3 s', clearMs !== null, clearMs === null ? 'não limpou em 3 s' : `${clearMs} ms`)

  // b2: trilha de data-btw-state (streaming → done, sem error/degraded).
  const done = await waitBtwState(page, 'done', 20000)
  page.off('request', onRequest)
  const trail = await stateTrail(page)
  const sawStreaming = trail.includes('streaming')
  const endsDone = trail[trail.length - 1] === 'done'
  const bad = trail.filter((state) => state === 'error' || state === 'degraded')
  h.check('basic: b2 trilha streaming→done', done === 'done' && sawStreaming && endsDone && bad.length === 0, trail.join('→'))

  // b3: resposta, raciocínio recolhido e métricas de uso/cache.
  const answer = await page.locator(SEL.tid('btw-answer')).innerText().catch(() => '')
  const reasoningCount = await page.locator(SEL.tid('btw-reasoning')).count()
  const expanded = await page.locator(SEL.tid('btw-reasoning-toggle')).getAttribute('aria-expanded').catch(() => null)
  const usage = await page.locator(SEL.tid('btw-usage')).innerText().catch(() => '')
  const usageOk = /9[56](\.\d)?\s*%/u.test(usage)
  h.check(
    'basic: b3 resposta/raciocínio recolhido/uso',
    answer.includes('BTW-ANSWER-') && reasoningCount > 0 && expanded === 'false' && usageOk,
    `answer=${JSON.stringify(answer.slice(0, 40))} aria=${expanded} usage=${JSON.stringify(usage.slice(0, 60))}`,
  )
  await h.shot('01-done')

  // b4: R2 — o JSONL do pai não mudou (sha256), sem Q e sem command/*.
  await h.waitForMock((log) => settled(log), 20000)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, logEntry.id)
  const occurrences = s1.text.split(Q).length - 1
  const commands = s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  const sessions1 = countSessions(env.E2E_SESSIONS_DIR)
  h.check(
    'basic: b4 R2 JSONL do pai idêntico',
    s1.sha256 === s0.sha256 && occurrences === 0 && commands === 0 && sessions1 === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} Q=${occurrences} command=${commands} sessões=${sessions0}→${sessions1}`,
  )

  // b5: R3 no fio — 1 lateral, toolsSha do pai, prefixo byte-a-byte e +1.
  const log = h.readMockLog()
  const sides = sideRequests(log)
  const parents = parentRequests(log)
  const lastParent = parents[parents.length - 1]
  const side = sides[sides.length - 1]
  const routeOk = lastParent !== undefined && side !== undefined
    && side.provider === lastParent.provider
    && side.model === lastParent.model
    && side.reasoningEffort === lastParent.reasoningEffort
  const wireOk = sides.length === 1 && lastParent !== undefined && side !== undefined
    && side.toolsSha === lastParent.toolsSha
    && prefixOk(lastParent, side)
    && side.messageCount > lastParent.messageCount
    && routeOk
    && side.hasSessionId === false
    && (String(side.lastUserText ?? '').includes(Q) || String(side.lastUserTextTail ?? '').includes(Q))
  h.check(
    'basic: b5 R3 no fio (prefixo/tools/rota/+1)',
    wireOk,
    `laterais=${sides.length} toolsIgual=${side?.toolsSha === lastParent?.toolsSha} prefixo=${side !== undefined && lastParent !== undefined && prefixOk(lastParent, side)} msgs=${lastParent?.messageCount}→${side?.messageCount} rota=${routeOk} hasSessionId=${side?.hasSessionId}`,
  )

  // b6: N2 — nenhuma requisição própria fora de /api/ durante o /btw.
  const own = http.filter(isOwnRoute)
  h.check(
    'basic: b6 N2 sem requisições próprias fora de /api/',
    own.length === 0,
    `requisições=${http.length} próprias=${own.length}${own.length === 0 ? '' : ` [${own.map((item) => `${item.method} ${item.path}`).join(', ')}]`}`,
  )

  // b7: estado final + tripwire de console (zero pageerror/avisos).
  await h.shot('02-final')
  h.check('basic: tripwire limpo', tripwire.ok(), tripwire.detail())
}
