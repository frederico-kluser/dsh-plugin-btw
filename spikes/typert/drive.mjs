#!/usr/bin/env node
/**
 * Driver de medição do spike F0-07 — roda NO MAC dentro de
 * `scripts/e2e/with-server.sh` (servidor `dsh web` efêmero com o e2e-mock).
 *
 *   E2E_ROOT=<raiz do plano> scripts/e2e/with-server.sh \
 *     node spikes/typert/drive.mjs --plan a --group core \
 *     --out /Volumes/Ext2TB/State/dsh-plugin-btw/spikes/typert/plan-a-core.json
 *
 * Grupos:
 *   core    = M1–M4 e M7–M10 (exit 0 exigido; tripwire de console ativo)
 *   disrupt = M5–M6 (provocam `connection lost`/`gap repair` POR CONSTRUÇÃO: o
 *             finish() sai 1 por bootWarnings esperados; vale o SUMMARY failed=[])
 *
 * n ≥ 10, p50/p95, descartando as 3 primeiras amostras; deltas Host×página usam
 * Date.now() dos dois lados (performance.now só dentro da página).
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { PHASES, check as uiCheck, crash, finish, shot, start } from '../../scripts/e2e/ui-e2e.mjs'
import { connectWorkspace, ensureLiveSession, sessionIdOf, waitForSpike } from './lib.mjs'

// --- argumentos --------------------------------------------------------------

function parseArgs(argv) {
  const args = { plan: '', group: '', out: '' }
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index]
    if (value === '--plan') args.plan = argv[++index] ?? ''
    else if (value === '--group') args.group = argv[++index] ?? ''
    else if (value === '--out') args.out = argv[++index] ?? ''
    else throw new Error(`Erro: argumento desconhecido: ${value} — Solução: use --plan a|b --group core|disrupt --out <json>`)
  }
  if (!['a', 'b'].includes(args.plan)) throw new Error('Erro: --plan inválido — Solução: use --plan a|b')
  if (!['core', 'disrupt'].includes(args.group)) throw new Error('Erro: --group inválido — Solução: use --group core|disrupt')
  if (args.out === '') throw new Error('Erro: --out ausente — Solução: passe o caminho do JSON de resultado')
  return args
}

const ARGS = parseArgs(process.argv.slice(2))
const PHASE = `typert-${ARGS.plan}-${ARGS.group}`
process.env.PHASE = PHASE
PHASES[PHASE] = async () => {}

const report = {
  plan: ARGS.plan,
  group: ARGS.group,
  phase: PHASE,
  startedAt: new Date().toISOString(),
  env: {
    node: process.version,
    dshCheckout: process.env.DSH_CHECKOUT ?? '',
    e2eRoot: process.env.E2E_ROOT ?? '',
    ws: process.env.E2E_WS ?? '',
  },
  measurements: {},
}

let page
let context

/** Checks do driver: espelha o do ui-e2e e guarda o nome dos que falharam no SUMMARY. */
const failedChecks = []
function check(name, ok, detail = '') {
  uiCheck(name, ok, detail)
  if (!ok) failedChecks.push(name)
}

// --- estatística -------------------------------------------------------------

/** Descarta as 3 primeiras amostras (aquecimento) e devolve n/p50/p95/max. */
function stats(values, discard = 3) {
  const kept = values.filter(value => typeof value === 'number' && Number.isFinite(value)).slice(discard)
  if (kept.length === 0) return { n: 0, p50: null, p95: null, max: null, min: null, kept }
  const sorted = [...kept].sort((left, right) => left - right)
  const at = p => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]
  return { n: kept.length, p50: at(50), p95: at(95), max: sorted[sorted.length - 1], min: sorted[0], kept }
}

function callIdNumber(call) {
  const match = /(\d+)$/.exec(String(call?.id ?? ''))
  return match === null ? 0 : Number(match[1])
}

function maxCallId(probe) {
  return probe.calls.reduce((max, call) => Math.max(max, callIdNumber(call)), 0)
}

// --- helpers de página -------------------------------------------------------

async function openApp() {
  const bound = await start()
  page = bound.page
  context = bound.context
  // ANTES do goto: espiona as WebSockets para a queda da portadora (M6/M10).
  await context.addInitScript(() => {
    const Original = window.WebSocket
    window.__wsSpy = []
    class Spy extends Original {
      constructor(...args) {
        super(...args)
        window.__wsSpy.push(this)
      }
    }
    window.WebSocket = Spy
    window.__wsSpyClose = () => {
      let closed = 0
      for (const socket of window.__wsSpy) {
        try {
          socket.close()
          closed += 1
        } catch {
          /* já fechado */
        }
      }
      return closed
    }
  })
  const response = await page.goto(process.env.DSH_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const status = response === null ? 0 : response.status()
  check('M0 a página responde (HTTP < 400)', status > 0 && status < 400, `HTTP ${status}`)
  await waitForSpike(page)
  check('M0 plugin do spike carregou (window.__btwSpike)', true)
  const route = await connectWorkspace(page, process.env.E2E_WS)
  report.workspace = route
  const sessionId = await ensureLiveSession(page, page.locator('[data-composer-input]'))
  report.sessionId = sessionId
  await page.evaluate(sid => { globalThis.__btwSession = sid }, sessionId)
  return sessionId
}

/** Reancora a página depois de um reload (a API remonta e a sessão é revalidada). */
async function reacquire() {
  await page.waitForLoadState('domcontentloaded').catch(() => {})
  await waitForSpike(page)
  await page.locator('[data-composer-input]').first().waitFor({ timeout: 30_000 }).catch(() => {})
  let sessionId = await sessionIdOf(page)
  if (sessionId === '') sessionId = await ensureLiveSession(page, page.locator('[data-composer-input]'))
  await page.evaluate(sid => { globalThis.__btwSession = sid }, sessionId)
  return sessionId
}

async function probe() {
  const result = await page.evaluate(async () => {
    const sessionId = globalThis.__btwSession
    return await globalThis.__btwSpike.probe(sessionId)
  })
  if (result === null || result === undefined) throw new Error('spike: probe devolveu vazio')
  if (result.calls === undefined) throw new Error(`spike: probe falhou: ${JSON.stringify(result).slice(0, 300)}`)
  return result
}

async function pageAsk(sessionId, question, options = {}) {
  return await page.evaluate(async ({ sid, q, opts }) => await globalThis.__btwSpike.ask(sid, q, opts), {
    sid: sessionId,
    q: question,
    opts: options,
  })
}

// --- medições ----------------------------------------------------------------

async function measureStrict(sessionId) {
  const current = await probe()
  report.measurements.strictRegistered = current.strictRegistered
  const all = current.strictRegistered.every(endpoint => endpoint.strict === true)
  const none = current.strictRegistered.every(endpoint => endpoint.strict === false)
  if (ARGS.plan === 'a') {
    check('M0 strictRegistered=true em TODOS os endpoints (Plano A)', all,
      current.strictRegistered.filter(endpoint => !endpoint.strict).map(endpoint => endpoint.endpoint).join(',') || 'todos')
  } else {
    check('M0 strictRegistered=false em todos os endpoints (Plano B)', none,
      current.strictRegistered.filter(endpoint => endpoint.strict).map(endpoint => endpoint.endpoint).join(',') || 'nenhum')
  }
}

async function measureM1(sessionId) {
  const samples = await page.evaluate(async ({ sid, n }) => {
    const api = globalThis.__btwSpike
    const out = []
    for (let index = 0; index < n; index += 1) {
      const result = await api.ask(sid, 'echo:1:0', { stateKey: 'm1' })
      out.push({
        first: result.firstChunkAt - result.startedAt,
        total: result.endedAt - result.startedAt,
        chunks: result.chunks.length,
        terminal: result.terminal.kind,
      })
    }
    return out
  }, { sid: sessionId, n: 30 })
  const first = stats(samples.map(sample => sample.first))
  report.measurements.m1 = { n: 30, discarded: 3, first, totals: stats(samples.map(sample => sample.total)), endings: samples.map(sample => sample.terminal) }
  check('M1 1º chunk echo:1:0 (n=30, 3 descartadas)', first.n >= 10 && samples.every(sample => sample.terminal === 'end'),
    `p50=${first.p50}ms p95=${first.p95}ms`)
}

async function measureM2(sessionId) {
  const result = await pageAsk(sessionId, 'echo:20:50', { stateKey: 'm2' })
  const kinds = result.chunks.map(chunk => chunk.kind)
  const expectedKinds = [
    'accepted',
    ...Array.from({ length: 20 }, (_, index) => index % 2 === 0 ? 'reasoning-delta' : 'text-delta'),
    'usage',
    'done',
  ]
  const deltas = result.chunks.filter(chunk => chunk.kind.endsWith('-delta')).map(chunk => chunk.text)
  const expectedDeltas = Array.from({ length: 20 }, (_, index) => index % 2 === 0 ? `r${index}` : `t${index}`)
  const kindsOk = JSON.stringify(kinds) === JSON.stringify(expectedKinds)
  const deltasOk = JSON.stringify(deltas) === JSON.stringify(expectedDeltas)
  report.measurements.m2 = { kinds, deltas, kindsOk, deltasOk, terminal: result.terminal }
  check('M2 integridade (20 deltas + usage + done, em ordem, sem lacunas)', kindsOk && deltasOk && result.terminal.kind === 'end',
    `chunks=${kinds.length} kindsOk=${kindsOk} deltasOk=${deltasOk}`)
}

async function measureM3(sessionId) {
  const before = await probe()
  const base = maxCallId(before)
  const result = await page.evaluate(async (sid) => {
    const api = globalThis.__btwSpike
    const out = []
    for (const via of ['dispose', 'abort']) {
      for (let index = 0; index < 10; index += 1) {
        const sample = await api.ask(sid, 'echo:20:10', { stateKey: `m3-${via}-${index}`, cancelAt: 5, via })
        out.push({
          via,
          startedAt: sample.startedAt,
          cancelAtWall: sample.cancelAtWall,
          terminal: sample.terminal.kind,
          code: sample.terminal.code ?? null,
          chunks: sample.chunks.length,
        })
      }
    }
    const deaf = await api.ask(sid, 'deaf:2000', { stateKey: 'm3-deaf', cancelAt: 1, via: 'abort' })
    return { out, deaf: { startedAt: deaf.startedAt, cancelAtWall: deaf.cancelAtWall, terminal: deaf.terminal.kind, code: deaf.terminal.code ?? null, endedAt: deaf.endedAt } }
  }, sessionId)
  // O caso `deaf` só termina ~2 s depois do cancel: espera o finally entrar no probe.
  await page.waitForTimeout(2600)
  const after = await probe()
  const fresh = after.calls.filter(call => callIdNumber(call) > base && call.method === 'ask').sort((left, right) => callIdNumber(left) - callIdNumber(right))
  const rows = result.out.map((sample, index) => {
    const call = fresh[index]
    return {
      via: sample.via,
      terminal: sample.terminal,
      code: sample.code,
      chunks: sample.chunks,
      finallyDelay: call !== undefined && call.finallyRanAt > 0 ? call.finallyRanAt - sample.cancelAtWall : null,
      signalAborted: call !== undefined && call.signalAbortedAt > 0,
    }
  })
  const dispose = stats(rows.filter(row => row.via === 'dispose').map(row => row.finallyDelay))
  const abort = stats(rows.filter(row => row.via === 'abort').map(row => row.finallyDelay))
  const deafCall = fresh[result.out.length]
  const deaf = {
    ...result.deaf,
    finallyDelay: deafCall !== undefined && deafCall.finallyRanAt > 0 ? deafCall.finallyRanAt - result.deaf.cancelAtWall : null,
  }
  report.measurements.m3 = { rows, dispose, abort, deaf }
  check('M3 p95 finally (dispose) <= 1000 ms', dispose.p95 !== null && dispose.p95 <= 1000, `p50=${dispose.p50} p95=${dispose.p95} max=${dispose.max}`)
  check('M3 p95 finally (abort) <= 1000 ms', abort.p95 !== null && abort.p95 <= 1000, `p50=${abort.p50} p95=${abort.p95} max=${abort.max}`)
  check('M3 caso deaf documentado (gerador que ignora o signal)', deaf.finallyDelay !== null && deaf.finallyDelay >= 1500,
    `finallyDelay=${deaf.finallyDelay}ms (esperado ~2000)`)
}

async function measureM4(sessionId) {
  const before = await probe()
  const base = maxCallId(before)
  const result = await page.evaluate(async (sid) => {
    const api = globalThis.__btwSpike
    const ask = await api.ask(sid, 'echo:1:0', { stateKey: 'm4-ask' })
    const started = await api.start(sid, 3, 10)
    let watch = null
    if (started.ok === true) watch = await api.watch(sid, started.value.exchangeId, { maxItems: 8, timeoutMs: 8000 })
    if (started.ok === true) await api.cancel(sid, started.value.exchangeId)
    const unary = await api.unaryCall(sid, 0)
    return {
      askTerminal: ask.terminal.kind,
      watchTerminal: watch?.terminal.kind ?? null,
      watchItems: watch?.items.length ?? 0,
      unaryOk: unary.ok === true,
    }
  }, sessionId)
  await page.waitForTimeout(1300)
  const after = await probe()
  const fresh = after.calls.filter(call => callIdNumber(call) > base).sort((left, right) => callIdNumber(left) - callIdNumber(right))
  const pick = method => fresh.find(call => call.method === method)
  const table = {
    ask: pick('ask')?.afterDone ?? null,
    spikeWatch: pick('spikeWatch')?.afterDone ?? null,
    spikeUnary: pick('spikeUnary')?.afterDone ?? null,
  }
  const filled = Object.values(table).every(sample => sample !== null)
  report.measurements.m4 = { table, calls: result }
  check('M4 tabela Q13 preenchida (+0/+100/+1000 após término normal)', filled, JSON.stringify(table))
}

async function measureM7(sessionId) {
  const cases = {}
  for (const mode of ['chunk-error', 'fail-before', 'fail-mid', 'plain-error']) {
    const result = await pageAsk(sessionId, mode, { stateKey: `m7-${mode}` })
    cases[mode] = {
      kinds: result.chunks.map(chunk => chunk.kind),
      count: result.chunks.length,
      terminal: result.terminal,
    }
  }
  report.measurements.m7 = cases
  const chunkError = cases['chunk-error']
  const failBefore = cases['fail-before']
  const failMid = cases['fail-mid']
  const plain = cases['plain-error']
  check('M7 chunk-error: chunk terminal, stream encerra normal', chunkError.kinds.at(-1) === 'error' && chunkError.terminal.kind === 'end',
    `kinds=${chunkError.kinds.join(',')}`)
  check('M7 fail-before: exceção ANTES do 1º chunk', failBefore.count === 0 && failBefore.terminal.kind === 'error',
    `code=${failBefore.terminal.code}`)
  // accepted + 3 deltas antes da exceção.
  check('M7 fail-mid: exceção depois de 3 chunks', failMid.count === 4 && failMid.terminal.kind === 'error',
    `count=${failMid.count} code=${failMid.terminal.code}`)
  const leaksStack = typeof plain.terminal.message === 'string' && /\n\s+at /.test(plain.terminal.message)
  check('M7 plain-error: erro do Host não vaza stack', plain.terminal.kind === 'error' && !leaksStack,
    `code=${plain.terminal.code} stack=${leaksStack}`)
}

async function measureM8(sessionId) {
  const cases = {}
  for (const kind of ['question-number', 'missing-client-request-id', 'extra-field']) {
    const result = await page.evaluate(async ({ sid, k }) => await globalThis.__btwSpike.invalid(sid, k), { sid: sessionId, k: kind })
    cases[kind] = { kinds: result.chunks?.map(chunk => chunk.kind) ?? [], terminal: result.terminal ?? result }
  }
  report.measurements.m8 = cases
  const describe = Object.fromEntries(Object.entries(cases).map(([kind, value]) => [
    kind,
    value.terminal?.code ?? `aceito(${value.kinds.join(',')})`,
  ]))
  if (ARGS.plan === 'a') {
    // O codec NORMAL de objeto do gerador ACEITA e DESCARTA campos extras
    // (`codec.create().parse` = z.object); só o strictCodec fecharia. Então o
    // descritor strict recusa tipo errado e campo obrigatório ausente, mas não
    // o campo extra — e o Host também precisa validar entrada (registro do M8).
    const rejected = cases['question-number'].terminal?.kind === 'error'
      && cases['missing-client-request-id'].terminal?.kind === 'error'
    check('M8 (Plano A) tipo errado e campo obrigatório ausente recusados no fio', rejected, JSON.stringify(describe))
    check('M8 (Plano A) campo extra: codec normal ACEITA e descarta (Host deve validar)', true, describe['extra-field'])
  } else {
    check('M8 (Plano B) sem codec no fio: registro do que passou (Host precisa validar)', true, JSON.stringify(describe))
  }
}

async function measureM9(sessionId) {
  const unknown = await pageAsk('sessao-inexistente-f0-07', 'echo:1:0', { stateKey: 'm9-unknown' })
  const live = await page.evaluate(async (sid) => {
    const api = globalThis.__btwSpike
    const status = await api.status(sid)
    const list = await api.list(sid)
    const promote = await api.promote(sid, 'ex-inexistente')
    return {
      statusOk: status.ok === true,
      status: status.value ?? null,
      listOk: list.ok === true,
      listSize: Array.isArray(list.value) ? list.value.length : null,
      promoteCode: promote.ok === true ? null : promote.error?.code ?? null,
    }
  }, sessionId)
  report.measurements.m9 = { unknownSessionTerminal: unknown.terminal, live }
  check('M9 sessão inexistente -> btw/invalid-request (não ressuscita agente)',
    unknown.terminal.kind === 'error' && unknown.terminal.code === 'btw/invalid-request', `code=${unknown.terminal.code}`)
  check('M9 sessão viva: status/list/promote respondem pelo Remote', live.statusOk && live.listOk && live.promoteCode === 'btw/invalid-request',
    JSON.stringify(live.status))
}

async function measureM10(sessionId, m1Samples) {
  // (a) ACK = 1º chunk do `ask`; (b) ACK = resposta unária do `spikeStart`.
  const ackA = stats(m1Samples.map(sample => sample.first), 3)
  const bSamples = await page.evaluate(async (sid) => {
    const api = globalThis.__btwSpike
    const out = []
    for (let index = 0; index < 20; index += 1) {
      const started = await api.start(sid, 3, 5)
      out.push(started.ms)
      if (started.ok === true) await api.cancel(sid, started.value.exchangeId)
    }
    return out
  }, sessionId)
  const ackB = stats(bSamples, 3)

  // Cancelamento explícito + liberação dos buffers do Host (probe: vivos = 0).
  const release = await page.evaluate(async (sid) => {
    const api = globalThis.__btwSpike
    const before = await api.probe(sid)
    for (const id of before.liveExchanges) await api.cancel(sid, id)
    const ids = []
    for (let index = 0; index < 5; index += 1) {
      const started = await api.start(sid, 20, 25)
      if (started.ok === true) ids.push(started.value.exchangeId)
    }
    const cancelledAt = Date.now()
    for (const id of ids) await api.cancel(sid, id)
    let lived = null
    let releasedAfterMs = null
    while (Date.now() - cancelledAt < 3000) {
      const snapshot = await api.probe(sid)
      lived = snapshot.liveExchanges.length
      if (lived === 0) {
        releasedAfterMs = Date.now() - cancelledAt
        break
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    return { started: ids.length, beforeLive: before.liveExchanges.length, lived, releasedAfterMs }
  }, sessionId)

  report.measurements.m10 = {
    ackA,
    ackB,
    release,
    carrierLoss: 'medido no grupo disrupt (M6): fechar a portadora dispara o tripwire de console por construção',
  }
  check('M10 ACK (a) do 1º chunk (n=20, 3 descartadas)', ackA.n >= 10, `p50=${ackA.p50}ms p95=${ackA.p95}ms`)
  check('M10 ACK (b) da resposta do spikeStart (n=20, 3 descartadas)', ackB.n >= 10, `p50=${ackB.p50}ms p95=${ackB.p95}ms`)
  check('M10 cancelamento explícito libera os buffers do Host <= 1 s',
    release.lived === 0 && release.releasedAfterMs !== null && release.releasedAfterMs <= 1000,
    `started=${release.started} lived=${release.lived} releasedAfterMs=${release.releasedAfterMs}`)
}

// --- grupo disrupt: M5 e M6 --------------------------------------------------

async function measureM5(sessionId) {
  const reloads = []
  for (let index = 0; index < 5; index += 1) {
    const beforeStart = await probe()
    const base = maxCallId(beforeStart)
    const opened = await page.evaluate(async (sid) => {
      const api = globalThis.__btwSpike
      const buffer = await api.start(sid, 200, 40)
      globalThis.__btwStates ??= {}
      globalThis.__btwStates['m5-ask'] = { chunks: 0 }
      void api.ask(sid, 'echo:200:40', { stateKey: 'm5-ask' })
      globalThis.__m5 = { watchItems: 0 }
      void api.watch(sid, buffer.value.exchangeId, { maxItems: 6, timeoutMs: 8000 }).then(result => {
        globalThis.__m5.watchItems = result.items.length
        globalThis.__m5.lastSeq = result.items.at(-1)?.seq ?? -1
      })
      return { exchangeId: buffer.value.exchangeId }
    }, sessionId)
    await page.waitForFunction(() => (globalThis.__btwStates?.['m5-ask']?.chunks ?? 0) >= 3, null, { timeout: 20_000 })
    await page.waitForFunction(() => (globalThis.__m5?.watchItems ?? 0) >= 3, null, { timeout: 10_000 }).catch(() => {})
    const snapshot = await page.evaluate(() => ({ lastSeq: globalThis.__m5?.lastSeq ?? -1 }))
    await page.evaluate(({ exchangeId, lastSeq }) => {
      sessionStorage.setItem('spike.m5', JSON.stringify({ exchangeId, lastSeq, reloadAt: Date.now() }))
    }, { exchangeId: opened.exchangeId, lastSeq: snapshot.lastSeq })
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.waitForTimeout(1200)
    sessionId = await reacquire()
    // O Host pode levar alguns instantes para ver o peer da página morrer.
    let aborted = []
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const after = await probe()
      aborted = after.calls
        .filter(call => callIdNumber(call) > base && call.method === 'ask')
        .filter(call => call.signalAbortedAt > 0)
      if (aborted.length > 0) break
      await page.waitForTimeout(250)
    }
    const marker = await page.evaluate(() => JSON.parse(sessionStorage.getItem('spike.m5') ?? '{}'))
    const resumed = await page.evaluate(async (sid) => {
      const api = globalThis.__btwSpike
      const stored = JSON.parse(sessionStorage.getItem('spike.m5') ?? '{}')
      const watch = await api.watch(sid, stored.exchangeId, { maxItems: 20, timeoutMs: 15_000 })
      const baseline = watch.items.find(item => item.kind === 'baseline')
      const live = watch.items.filter(item => item.kind === 'live').map(item => item.seq)
      const unique = new Set(live)
      return {
        baselineSeq: baseline?.seq ?? null,
        baselineCount: baseline?.count ?? 0,
        live,
        duplicateLiveSeqs: live.length - unique.size,
        terminal: watch.terminal.kind,
      }
    }, sessionId)
    await page.evaluate(async (sid) => {
      const marker = JSON.parse(sessionStorage.getItem('spike.m5') ?? '{}')
      await globalThis.__btwSpike.cancel(sid, marker.exchangeId)
    }, sessionId)
    reloads.push({
      aborted: aborted.length,
      finallyDelay: aborted.length > 0 ? aborted[0].finallyRanAt - marker.reloadAt : null,
      cancelToAbort: aborted.length > 0 ? aborted[0].signalAbortedAt - marker.reloadAt : null,
      baselineSeq: resumed.baselineSeq,
      lastSeqBefore: marker.lastSeq,
      gap: resumed.baselineSeq !== null ? resumed.baselineSeq - marker.lastSeq : null,
      duplicateLiveSeqs: resumed.duplicateLiveSeqs,
    })
  }
  const delays = stats(reloads.map(entry => entry.finallyDelay), 3)
  report.measurements.m5 = { reloads, finallyDelay: delays }
  check('M5 reload: Host aborta a chamada 5/5', reloads.every(entry => entry.aborted >= 1), JSON.stringify(reloads.map(entry => entry.aborted)))
  check('M5b watch retomado pela baseline após o reload, sem lacuna/duplicata',
    reloads.every(entry => entry.gap !== null && entry.gap >= 0 && entry.duplicateLiveSeqs === 0),
    JSON.stringify(reloads.map(entry => ({ gap: entry.gap, dup: entry.duplicateLiveSeqs }))))
  check('M5 atraso até o finally documentado', delays.n >= 2, `p50=${delays.p50}ms p95=${delays.p95}ms`)
}

async function measureM6(sessionId) {
  const techniques = ['ws-close', 'offline', 'reconnect', 'ws-close', 'offline']
  const rows = []
  for (const technique of techniques) {
    const opened = await page.evaluate(async (sid) => {
      const api = globalThis.__btwSpike
      const start = await api.start(sid, 400, 40)
      globalThis.__m6Exchange = start.value?.exchangeId ?? ''
      globalThis.__m6 = { result: null }
      globalThis.__m6Promise = api.wrapped(sid, start.value.exchangeId, { maxItems: 40, timeoutMs: 25_000 })
        .then(result => { globalThis.__m6.result = result })
        .catch(error => { globalThis.__m6.result = { error: String(error) } })
      globalThis.__btwStates ??= {}
      globalThis.__btwStates['m6-ask'] = { chunks: 0 }
      void api.ask(sid, 'echo:400:40', { stateKey: 'm6-ask' })
      return { exchangeId: start.value.exchangeId }
    }, sessionId)
    await page.waitForFunction(() => (globalThis.__btwStates?.['m6-ask']?.chunks ?? 0) >= 3, null, { timeout: 20_000 })
    await page.waitForTimeout(500)
    let closedCount = null
    if (technique === 'ws-close') closedCount = await page.evaluate(() => globalThis.__wsSpyClose())
    else if (technique === 'offline') {
      await context.setOffline(true)
      await page.waitForTimeout(3000)
      await context.setOffline(false)
    } else await page.evaluate(() => globalThis.__btwSpike.reconnect())
    await page.waitForTimeout(400)
    await page.evaluate(() => globalThis.__btwSpike.reconnect())
    await page.waitForFunction(
      () => Boolean(globalThis.__btwStates?.['m6-ask']?.terminal), null, { timeout: 25_000 },
    ).catch(() => {})
    const askState = await page.evaluate(() => globalThis.__btwStates?.['m6-ask'] ?? null)
    const result = await page.waitForFunction(
      () => globalThis.__m6?.result ?? null, null, { timeout: 25_000 },
    ).then(handle => handle.jsonValue()).catch(() => null)
    await page.evaluate(() => globalThis.__btwSpike.cancel(globalThis.__btwSession, globalThis.__m6Exchange).catch(() => {}))
    const items = Array.isArray(result?.items) ? result.items : []
    const live = items.filter(item => item.kind === 'live').map(item => item.seq)
    rows.push({
      technique,
      closed: closedCount,
      askTerminal: askState?.terminal ?? 'timeout',
      askCode: askState?.code ?? null,
      wrappedItems: items.length,
      generations: result?.generations ?? 0,
      duplicateLiveSeqs: live.length - new Set(live).size,
      wrappedTerminal: result?.terminal ?? null,
    })
    await page.waitForTimeout(800)
  }
  report.measurements.m6 = rows
  check('M6 queda: (a) ask termina em erro/cancelado 5/5', rows.every(row => row.askTerminal !== 'end' && row.askTerminal !== 'timeout'),
    JSON.stringify(rows.map(row => `${row.askTerminal}${row.askCode === null ? '' : `(${row.askCode})`}`)))
  check('M6 queda: (b)+$stream reabre geração e não duplica itens 5/5',
    rows.every(row => row.duplicateLiveSeqs === 0 && row.wrappedItems > 0),
    JSON.stringify(rows.map(row => ({ g: row.generations, items: row.wrappedItems, dup: row.duplicateLiveSeqs }))))
}

/**
 * M10 (transporte) no grupo disrupt: ACK (a)×(b), queda (erro em (a) + retomada
 * em (b)) e liberação de buffers; aplica a REGRA NUMÉRICA do PASSO 6 e grava a
 * decisão. A tabela completa combina este JSON com o ACK do grupo core.
 */
async function measureTransportDecision(sessionId) {
  const aSamples = await page.evaluate(async (sid) => {
    const api = globalThis.__btwSpike
    const out = []
    for (let index = 0; index < 20; index += 1) {
      const result = await api.ask(sid, 'echo:1:0', { stateKey: 'm10-ack-a' })
      out.push(result.firstChunkAt - result.startedAt)
    }
    return out
  }, sessionId)
  const ackA = stats(aSamples, 3)
  const bSamples = await page.evaluate(async (sid) => {
    const api = globalThis.__btwSpike
    const out = []
    for (let index = 0; index < 20; index += 1) {
      const started = await api.start(sid, 3, 5)
      out.push(started.ms)
      if (started.ok === true) await api.cancel(sid, started.value.exchangeId)
    }
    return out
  }, sessionId)
  const ackB = stats(bSamples, 3)
  const release = await page.evaluate(async (sid) => {
    const api = globalThis.__btwSpike
    const ids = []
    for (let index = 0; index < 5; index += 1) {
      const started = await api.start(sid, 20, 25)
      if (started.ok === true) ids.push(started.value.exchangeId)
    }
    const cancelledAt = Date.now()
    for (const id of ids) await api.cancel(sid, id)
    let lived = null
    let releasedAfterMs = null
    while (Date.now() - cancelledAt < 3000) {
      const snapshot = await api.probe(sid)
      lived = snapshot.liveExchanges.length
      if (lived === 0) {
        releasedAfterMs = Date.now() - cancelledAt
        break
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    return { lived, releasedAfterMs }
  }, sessionId)
  const rows = report.measurements.m6 ?? []
  const errorA = rows.length > 0 && rows.every(row => row.askTerminal === 'error')
  // Retomada: só as amostras em que a portadora foi de fato cortada (ws.close
  // forçado). `setOffline` NÃO afeta um WebSocket já aberto — o `generations`
  // fica 1 e a amostra é registrada como não-aplicável, conforme o ROADMAP.
  const effective = rows.filter(row => row.technique === 'ws-close')
  const notAffected = rows.filter(row => row.generations < 2).length
  const resumeB = effective.length > 0 && effective.every(row => row.generations >= 2 && row.duplicateLiveSeqs === 0)
  const releaseOk = release.lived === 0 && release.releasedAfterMs !== null && release.releasedAfterMs <= 1000
  const bAckOk = ackA.p95 !== null && ackB.p95 !== null && ackB.p95 <= ackA.p95 + 25
  const transport = bAckOk && resumeB && errorA && releaseOk ? 'b' : 'a'
  report.measurements.m10Transport = {
    ackA, ackB, release, rule: { bAckOk, errorA, resumeB, releaseOk, effectiveLossRows: effective.length, notAffected }, decision: transport,
  }
  check('M10 regra: ACK (b) p95 <= ACK (a) p95 + 25 ms', bAckOk, `a.p95=${ackA.p95} b.p95=${ackB.p95}`)
  check('M10 regra: (a) termina em erro após a queda (todas as amostras)', errorA,
    JSON.stringify(rows.map(row => row.askTerminal)))
  check('M10 regra: (b)+$stream retoma após queda efetiva (ws.close) sem duplicatas', resumeB,
    JSON.stringify(effective.map(row => ({ g: row.generations, dup: row.duplicateLiveSeqs })))
    + ` naoAfetadas=${notAffected}`)
  check('M10 regra: Host libera buffers <= 1 s', releaseOk, `lived=${release.lived} releasedAfterMs=${release.releasedAfterMs}`)
  check(`M10 decisão do transporte pela regra numérica: manter (${transport})`, true,
    `a.p95=${ackA.p95} b.p95=${ackB.p95} bAckOk=${bAckOk} errorA=${errorA} resumeB=${resumeB} releaseOk=${releaseOk}`)
}

// --- main --------------------------------------------------------------------

async function main() {
  const sessionId = await openApp()
  await measureStrict(sessionId)
  if (ARGS.group === 'core') {
    await measureM1(sessionId)
    await measureM2(sessionId)
    await measureM3(sessionId)
    await measureM4(sessionId)
    await measureM7(sessionId)
    await measureM8(sessionId)
    await measureM9(sessionId)
    const m1Samples = await page.evaluate(async (sid) => {
      const api = globalThis.__btwSpike
      const out = []
      for (let index = 0; index < 30; index += 1) {
        const result = await api.ask(sid, 'echo:1:0', { stateKey: 'm10-ack' })
        out.push({ first: result.firstChunkAt - result.startedAt })
      }
      return out
    }, sessionId)
    await measureM10(sessionId, m1Samples)
  } else {
    await measureM5(sessionId)
    await measureM6(sessionId)
    await measureTransportDecision(sessionId)
  }
  await shot(ARGS.group === 'core' ? 'core' : 'disrupt')
  report.finishedAt = new Date().toISOString()
  mkdirSync(dirname(ARGS.out), { recursive: true })
  writeFileSync(ARGS.out, `${JSON.stringify(report, null, 2)}\n`)
  console.log(`SUMMARY plan=${ARGS.plan} group=${ARGS.group} failed=${JSON.stringify(failedChecks)} out=${ARGS.out}`)
  await finish()
}

main().catch(async error => {
  await crash(error, `drive ${PHASE}`)
})
