/**
 * scripts/e2e/lib/btw-mock.mjs — leitura dos eventos do LLM falso `e2e-mock`.
 *
 * {@link readMockLog} lê o `$E2E_MOCK_LOG` (o runner da F0-06 reexporta este
 * mesmo leitor). As demais funções são PURAS (sem estado global e sem I/O)
 * sobre o array de linhas (esquema em `docs/ENVIRONMENT.md` §8.5): filtram por
 * `purpose`, provam o prefixo byte-a-byte entre o pedido do pai e o lateral
 * (R3/G6), acham abortos e verificam que todo pedido terminou (`settled`).
 *
 * A leitura vive AQUI (e não no `ui-e2e.mjs`) porque o runner importa a lib no
 * carregador de fases: uma importação de volta criaria um ciclo com o
 * top-level await do CLI (medido: exit 13 "unsettled top-level await"). Nenhuma
 * fase lê o log do servidor nem o `?token=`.
 *
 * @module btw-mock
 */

import { readFileSync } from 'node:fs'

/**
 * Linhas JSON válidas do log do provider falso (`$E2E_MOCK_LOG`).
 *
 * Ausente/ilegível ⇒ lista vazia (o log é evidência acessória); linha parcial
 * (append em andamento) é ignorada. O token NUNCA está neste arquivo.
 * @returns {{ event: string, [key: string]: unknown }[]} os eventos.
 */
export function readMockLog() {
  const path = process.env.E2E_MOCK_LOG
  if (path === undefined || path === '') return []
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return []
  }
  /** @type {{ event: string, [key: string]: unknown }[]} */
  const events = []
  for (const line of raw.split('\n')) {
    if (line === '') continue
    try {
      const event = JSON.parse(line)
      if (event !== null && typeof event === 'object' && typeof event.event === 'string') events.push(event)
    } catch {
      /* linha parcial: ignorada */
    }
  }
  return events
}

/**
 * `true` quando a linha é um evento do log do mock (tem `event`).
 * @param {unknown} line - linha decodificada.
 * @returns {line is { event: string, [key: string]: unknown }} o tipo estreitado.
 */
function isEvent(line) {
  return typeof line === 'object' && line !== null && typeof (/** @type {any} */ (line).event) === 'string'
}

/**
 * Eventos de um tipo (ou de todos, sem `event`).
 * @param {unknown[]} log - linhas do `$E2E_MOCK_LOG`.
 * @param {string} event - `request|first-chunk|aborted|finished`.
 * @returns {{ event: string, [key: string]: unknown }[]} os eventos.
 */
function eventsOf(log, event) {
  return log.filter((line) => isEvent(line) && /** @type {any} */ (line).event === event)
}

/**
 * `purpose` normalizado: o mock grava `null` no pai (o tipo antigo também
 * aceitava ausente).
 * @param {{ [key: string]: unknown }} event - evento `request`.
 * @returns {string | null} o propósito.
 */
function purposeOf(event) {
  return typeof event.purpose === 'string' && event.purpose !== '' ? event.purpose : null
}

/**
 * Pedidos do agente-pai (`purpose === null`).
 * @param {unknown[]} log - linhas do log do mock.
 * @returns {{ event: 'request', n: number, [key: string]: unknown }[]} os pedidos.
 */
export function parentRequests(log) {
  return /** @type {any[]} */ (eventsOf(log, 'request')).filter((event) => purposeOf(event) === null)
}

/**
 * Pedidos laterais do `/btw` (`purpose === 'btw'`).
 * @param {unknown[]} log - linhas do log do mock.
 * @returns {{ event: 'request', n: number, [key: string]: unknown }[]} os pedidos.
 */
export function sideRequests(log) {
  return /** @type {any[]} */ (eventsOf(log, 'request')).filter((event) => purposeOf(event) === 'btw')
}

/**
 * Pedidos auxiliares (título, compactação, qualquer propósito que não é o pai
 * nem `btw`).
 * @param {unknown[]} log - linhas do log do mock.
 * @returns {{ event: 'request', n: number, [key: string]: unknown }[]} os pedidos.
 */
export function auxRequests(log) {
  return /** @type {any[]} */ (eventsOf(log, 'request')).filter((event) => {
    const purpose = purposeOf(event)
    return purpose !== null && purpose !== 'btw'
  })
}

/**
 * Evento `aborted` de um pedido (`options.signal` abortou no mock).
 * @param {unknown[]} log - linhas do log do mock.
 * @param {number} [n] - número do pedido; sem ele, qualquer `aborted` vale.
 * @param {string | null} [purpose] - restringe o propósito (`null` = pai).
 * @returns {{ event: 'aborted', n: number, [key: string]: unknown } | null}
 *   o evento, ou `null`.
 */
export function abortedOf(log, n, purpose) {
  for (const event of /** @type {any[]} */ (eventsOf(log, 'aborted'))) {
    if (n !== undefined && event.n !== n) continue
    if (purpose !== undefined && purposeOf(event) !== purpose) continue
    return event
  }
  return null
}

/**
 * Prova de prefixo byte-a-byte (R3/G6): os primeiros `parent.messageCount`
 * `messageShas` do pedido lateral são IGUAIS aos do pedido do pai, e o lateral
 * tem mais mensagens (o sufixo é o único ponto de variação).
 * @param {{ messageCount: number, messageShas: string[] }} parent - pedido do pai.
 * @param {{ messageCount: number, messageShas: string[] }} side - pedido lateral.
 * @returns {boolean} `true` quando o prefixo é idêntico e o sufixo existe.
 */
export function prefixOk(parent, side) {
  const parentShas = Array.isArray(parent.messageShas) ? parent.messageShas : []
  const sideShas = Array.isArray(side.messageShas) ? side.messageShas : []
  const count = typeof parent.messageCount === 'number' ? parent.messageCount : parentShas.length
  if (side.messageCount <= parent.messageCount) return false
  if (sideShas.length < count || parentShas.length < count) return false
  for (let index = 0; index < count; index += 1) {
    if (sideShas[index] !== parentShas[index]) return false
  }
  return true
}

/**
 * `finished`/`aborted` do pedido (o mock grava os dois no `finally`; um pedido
 * vivo não tem nenhum).
 * @param {unknown[]} log - linhas do log do mock.
 * @param {number} n - número do pedido.
 * @returns {{ event: 'finished' | 'aborted', [key: string]: unknown } | null} o evento.
 */
export function terminalOf(log, n) {
  for (const event of eventsOf(log, 'finished')) {
    if (/** @type {any} */ (event).n === n) return /** @type {any} */ (event)
  }
  return abortedOf(log, n)
}

/**
 * Todos os pedidos registrados terminaram (`finished`/`aborted`). Antes de
 * qualquer `S0` as fases esperam isto: um pedido auxiliar tardio (título) não
 * pode entrar depois do snapshot e virar falso R2.
 * @param {unknown[]} log - linhas do log do mock.
 * @returns {boolean} `true` quando nenhum pedido está vivo.
 */
export function settled(log) {
  for (const request of /** @type {any[]} */ (eventsOf(log, 'request'))) {
    if (terminalOf(log, request.n) === null) return false
  }
  return true
}

/**
 * Texto do último user message de um evento `request`, juntando HEAD e CAUDA.
 *
 * O sufixo do `/btw` começa com o framing fixo `<side-question-context>`
 * (Apêndice E.1), então a pergunta pode ficar depois dos primeiros 200 chars do
 * `lastUserText`; o mock grava também `lastUserTextTail` (cauda de 200 chars).
 * @param {{ [key: string]: unknown }} event - evento `request` do log do mock.
 * @returns {string} head + cauda (sem repetição grosseira).
 */
export function lastUserText(event) {
  const head = typeof event.lastUserText === 'string' ? event.lastUserText : ''
  const tail = typeof event.lastUserTextTail === 'string' ? event.lastUserTextTail : ''
  return tail === '' || tail === head ? head : `${head} ${tail}`
}

/**
 * `true` quando o texto do último user message (head ∪ cauda) contém `token`.
 * @param {{ [key: string]: unknown }} event - evento `request`.
 * @param {string} token - trecho procurado (`E2E_Q_…`).
 * @returns {boolean} o resultado.
 */
export function lastUserTextHas(event, token) {
  return lastUserText(event).includes(token)
}

/**
 * Último pedido do pai (o que fornece o cabeçalho usado pelo `/btw`).
 * @param {unknown[]} log - linhas do log do mock.
 * @returns {{ event: 'request', n: number, [key: string]: unknown } | null} o pedido.
 */
export function lastParentRequest(log) {
  const parents = parentRequests(log)
  return parents[parents.length - 1] ?? null
}

/**
 * Último pedido lateral.
 * @param {unknown[]} log - linhas do log do mock.
 * @returns {{ event: 'request', n: number, [key: string]: unknown } | null} o pedido.
 */
export function lastSideRequest(log) {
  const sides = sideRequests(log)
  return sides[sides.length - 1] ?? null
}

/**
 * Todos os tipos de evento registrados (evidência/diagnóstico).
 * @param {unknown[]} log - linhas do log do mock.
 * @returns {string[]} os nomes dos eventos na ordem em que apareceram.
 */
export function eventKinds(log) {
  return log.filter(isEvent).map((event) => event.event)
}
