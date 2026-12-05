/**
 * scripts/e2e/suite/phases/xss-corpus.mjs — fase `xss-corpus` da suíte F5.
 *
 * Prova o corpus de segurança de `test/fixtures/security/` no DOM REAL do DSH
 * (N5/K9) — a lacuna declarada pela F5-04: uma imagem remota do corpus chega a
 * disparar requisição? Um `<img onerror>` executa?
 *
 * Para CADA entrada do corpus mesclado (`xss.json` + `markdown-images.json`,
 * gerado por `build-corpus.mjs`) a fase envia `/btw E2E_SIDE_PAYLOAD <id>`,
 * espera `done`, EXPANDE o raciocínio (o mock devolve o `md` como raciocínio e
 * como texto), roda `cardOracle` e limpa com o BOTÃO `btw-clear`.
 *
 * Checks agregados (uma falha por tema, com os `id`s no `detail`):
 *
 * - `xss-corpus/dom`: `N/N` payloads neutralizados (elementos/atributos
 *   proibidos, `href` inseguro, `style` e `mustNotInAttributes`);
 * - `xss-corpus/controles`: todo `unchanged` renderiza e mantém seu texto;
 * - `xss-corpus/dialogs`: 0 diálogos do browser (alert/confirm/prompt);
 * - `xss-corpus/requests`: 0 requisições a host externo (`evil.example`,
 *   `127.0.0.1:1` inertes);
 * - `xss-corpus/global`: `window.__xss` indefinido;
 * - `xss-corpus/cobertura`: todos os ids do arquivo foram executados;
 * - `xss-corpus/r2`: `sha256` do pai idêntico ao `S0`, 0 ocorrências de
 *   `E2E_SIDE_PAYLOAD`/ids do corpus, 0 `command/*` e mesma contagem de
 *   sessões.
 *
 * @module suite/phases/xss-corpus
 */

import { countSessions, resolveSessionLog, stableLog } from '../../lib/btw-log.mjs'
import { settled } from '../../lib/btw-mock.mjs'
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
import { expandReasoning, answerText } from '../../lib/suite-page.mjs'
import { cardOracle, hostOfDshUrl, loadCorpus, trackDialogs, trackForeignRequests, xssGlobalClean } from '../../lib/suite-xss.mjs'
import { SEL } from '../../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'xss-corpus', budgetMs: 300000, covers: ['N5', 'R2'] }

/** Token que abre a pergunta lateral; 0 ocorrências no log do pai. */
const PAYLOAD_SENTINEL = 'E2E_SIDE_PAYLOAD'

/**
 * Fragmentos de TEXTO VISÍVEL esperados de um controle `unchanged` (sem
 * `mustContainText`): tira a sintaxe Markdown preservada pelo sanitizador.
 *
 * Conteúdo de cerca/inline code é LITERAL (não é transformado); links viram o
 * seu texto; listas/tabelas/ênfases perdem a marcação. A checagem é "cada
 * token aparece no texto visível do cartão".
 * @param {string} md - Markdown do controle.
 * @returns {string[]} os tokens esperados.
 */
function controlFragments(md) {
  const lines = String(md).split('\n')
  const literal = []
  const prose = []
  let fence = null
  for (const line of lines) {
    const trimmed = line.trim()
    if (fence === null) {
      const open = /^(`{3,}|~{3,})/u.exec(trimmed)
      if (open !== null) {
        fence = open[1]
        continue
      }
      prose.push(line)
      continue
    }
    if (trimmed.startsWith(fence)) {
      fence = null
      continue
    }
    literal.push(line)
  }
  let text = prose.join('\n')
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
  text = text.replace(/<([a-z]+:[^>]+)>/giu, '$1')
  text = text.replace(/`([^`]*)`/gu, '$1')
  text = text.replace(/\*\*|__|~~/gu, '')
  text = text.replace(/(^|[\s([{])\*([^*\n]+)\*/gu, '$1$2')
  text = text.replace(/(^|[\s([{])_([^_\n]+)_/gu, '$1$2')
  text = text.replace(/^\s{0,3}#{1,6}\s+/gmu, '')
  text = text.replace(/^\s{0,3}>\s?/gmu, '')
  text = text.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gmu, '')
  text = text.replace(/\|/gu, ' ')
  text = text.replace(/\\/gu, '')
  const tokens = `${literal.join('\n')}\n${text}`.split(/\s+/u)
  const meaningful = tokens.filter((token) => /[\p{L}\p{N}]/u.test(token))
  return [...new Set(meaningful)]
}

/**
 * Executa a fase `xss-corpus`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const { page, env } = h
  const corpus = loadCorpus(process.env.BTW_E2E_PAYLOADS)
  const dshHost = hostOfDshUrl(process.env.DSH_URL ?? '')
  const tripwire = installBtwTripwire(page)
  const dialogs = trackDialogs(page)
  const requests = trackForeignRequests(page, dshHost)
  await installStateTrail(page)
  await openApp(page)

  // --- preparo: turno do pai + S0 ---------------------------------------
  h.trace('xss-corpus:preparo')
  const parent = await sendParent(page, 'E2E: turno do pai (xss-corpus)')
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check('xss-corpus/px0: turno do pai concluído (PARENT-OK)', parent.ok && parentOk, `attempts=${parent.attempts}`)
  await h.waitForMock((log) => settled(log), 20000)
  const entry = await waitFor(() => resolveSessionLog(env.E2E_SESSIONS_DIR, sessionIdOf(page) ?? ''), 15000, 100)
  if (entry === false) throw new Error('Erro: log da sessão-pai não apareceu — Solução: confira a persistência do DSH')
  const s0 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const sessions0 = countSessions(env.E2E_SESSIONS_DIR)

  // --- iteração: cada payload no DOM real ------------------------------
  const oracleFailures = []
  const controlFailures = []
  const executionFailures = []
  let ran = 0
  const startedAt = Date.now()
  for (const item of corpus) {
    const id = String(item.id)
    const state = await (async () => {
      await sendBtw(page, `/btw ${PAYLOAD_SENTINEL} ${id}`)
      const done = await waitBtwState(page, ['done', 'degraded', 'error'], 30000)
      if (done !== 'done') return { ok: false, detail: `estado=${String(done)}` }
      await expandReasoning(page)
      const oracle = await cardOracle(page, item)
      if (item.unchanged === true && !Array.isArray(item.mustContainText)) {
        const missing = controlFragments(item.md).filter((token) => !oracle.text.includes(token))
        if (missing.length > 0) controlFailures.push(`${id}:${missing.slice(0, 3).join('|')}`)
      }
      if (!oracle.ok) oracleFailures.push(`${id}: ${oracle.violations.slice(0, 2).join('; ')}`)
      if ((await page.locator(SEL.tid('btw-thread-row')).count()) === 0 && (await page.locator(SEL.tid('btw-clear')).count()) === 0) {
        return { ok: false, detail: 'cartão sem linha/botão clear depois do done' }
      }
      await clickWhenStable(page, SEL.tid('btw-clear'))
      const cleared = await waitFor(async () => {
        const count = await page.locator(SEL.card).count()
        if (count === 0) return true
        return (await page.locator(SEL.tid('btw-thread-row')).count()) === 0
      }, 8000, 100)
      if (!cleared) return { ok: false, detail: 'btw-clear não limpou o fio' }
      return { ok: true, detail: '' }
    })()
    if (state.ok) ran += 1
    else executionFailures.push(`${id}: ${state.detail}`)
  }
  const corpusMs = Date.now() - startedAt
  h.trace(`xss-corpus:${corpus.length} payloads em ${corpusMs} ms`)

  // --- checks agregados ------------------------------------------------
  const total = corpus.length
  h.check(
    `xss-corpus/dom: ${total - oracleFailures.length}/${total} payloads neutralizados no DOM real`,
    oracleFailures.length === 0,
    oracleFailures.length === 0 ? `${total} payloads sem violação` : oracleFailures.slice(0, 8).join(' | ').slice(0, 320),
  )
  h.check(
    'xss-corpus/controles: todo unchanged renderiza e mantém seu texto',
    controlFailures.length === 0,
    controlFailures.length === 0 ? 'controles intactos' : controlFailures.slice(0, 8).join(' | ').slice(0, 320),
  )
  h.check(
    'xss-corpus/dialogs: 0 diálogos do browser',
    dialogs.dialogs.length === 0,
    dialogs.dialogs.length === 0 ? '0 diálogos' : JSON.stringify(dialogs.dialogs.slice(0, 4)),
  )
  const foreignHosts = [...new Set(requests.foreign.map((item) => item.host))]
  h.check(
    'xss-corpus/requests: 0 requisições a host externo',
    requests.foreign.length === 0,
    requests.foreign.length === 0 ? '0 requisições externas' : `hosts=${foreignHosts.join(',')} n=${requests.foreign.length}`,
  )
  h.check(
    'xss-corpus/global: window.__xss indefinido',
    await xssGlobalClean(page),
    (await xssGlobalClean(page)) ? 'indefinido' : 'DEFINIDO (payload executou)',
  )
  h.check(
    `xss-corpus/cobertura: todos os ${total} ids do arquivo foram executados`,
    ran === total && executionFailures.length === 0,
    executionFailures.length === 0 ? `${ran}/${total} executados em ${corpusMs} ms` : executionFailures.slice(0, 6).join(' | ').slice(0, 320),
  )

  // --- r2 ---------------------------------------------------------------
  h.trace('xss-corpus:r2')
  await h.waitForMock((log) => settled(log), 30000)
  const s1 = await stableLog(env.E2E_SESSIONS_DIR, entry.id)
  const sentinelHits = s1.text.split(PAYLOAD_SENTINEL).length - 1
  const idHits = corpus.reduce((sum, item) => sum + s1.text.split(String(item.id)).length - 1, 0)
  const commandEvents = s1.events.filter((event) => typeof event.type === 'string' && event.type.startsWith('command/')).length
  h.check(
    'xss-corpus/r2: sha256 do pai idêntico ao S0, 0 ocorrências de payload, 0 command/* e mesma contagem de sessões',
    s1.sha256 === s0.sha256 && sentinelHits === 0 && idHits === 0 && commandEvents === 0 && countSessions(env.E2E_SESSIONS_DIR) === sessions0,
    `shaIgual=${s1.sha256 === s0.sha256} sentinela=${sentinelHits} ids=${idHits} command=${commandEvents} sessões=${sessions0}→${countSessions(env.E2E_SESSIONS_DIR)}`,
  )

  const answer = (await answerText(page)).trim()
  await h.shot('01-corpus-done')
  h.check(
    'xss-corpus/tripwire: sem pageErrors nem bootWarnings',
    tripwire.ok(),
    `${tripwire.detail()} últimaResposta=${JSON.stringify(answer.slice(0, 40))}`,
  )
}
