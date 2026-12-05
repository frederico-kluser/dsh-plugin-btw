#!/usr/bin/env node
/**
 * Camada E do desempenho (ROADMAP F5-05, PASSO 5): **latência de transporte** —
 * o ACK do `/btw` visto pelo cliente na instância de desenvolvimento.
 *
 * Roda contra o `dsh web` efêmero e isolado do `scripts/e2e/with-server.sh`
 * (LLM falso `e2e-mock`; nunca `:3080`, nunca `~/.dsh`):
 *
 *   DSH_CHECKOUT=<checkout> E2E_ROOT=<raiz> E2E_ALLOW_ANY_ROOT=1 \
 *     pnpm run test:perf:transport
 *
 * Fluxo: constrói um histórico **mid** (30 prompts de ~6 KB, ≈50K tokens) no
 * agente-pai pela UI; 3 lotes × 70 amostras de `/btw pergunta-<i>` + Enter
 * (10 de aquecimento descartadas por lote ⇒ 180 válidas); em cada amostra mede
 * com `performance.now()` da página o `t0` (keydown Enter), `tCleared` (rascunho
 * limpo e editável = ACK `accepted`, observado por MutationObserver),
 * `tStreaming`/`tDone` (`data-btw-state`) e o 1.º texto da resposta.
 *
 * A navegação reutiliza o driver da F2-08 (`scripts/e2e/lib/btw-page.mjs`:
 * `openApp`, `typeDraft`, `sendBtw`, `waitBtwState`, `sessionIdOf`, `parentIdle`)
 * e o `scripts/e2e/lib/btw-mock.mjs` (log do provider falso); só a
 * instrumentação de relógio é desta tarefa (`test/perf/_support/browser.mjs`).
 *
 * Gate K6-transporte (D-14): mediana dos p95 de `tCleared − t0` ≤ **150 ms**.
 * `tStreaming − t0` e `tFirstText − t0` incluem a latência do LLM falso
 * (~40 ms de deltas do mock) e são **informativos**. RSS do processo do DSH
 * (3 leituras estáveis após cada lote): `rss(lote 3) − rss(lote 1)` ≤ **64 MiB**
 * e `rss(lote 3) − rss(lote 2)` ≤ **10 MiB**.
 *
 * Nada de espera fixa: todas as esperas são por CONDIÇÃO (barreira
 * `data-btw-state`, log do mock, `waitForFunction`). O relatório JSON contém só
 * métricas (nunca a URL/token). Sem aleatoriedade global: os lotes são fixos.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadavg } from 'node:os'
import { execFileSync } from 'node:child_process'
import { newPage, start } from '../../scripts/e2e/ui-e2e.mjs'
import { openApp, sendBtw, sessionIdOf, waitBtwState } from '../../scripts/e2e/lib/btw-page.mjs'
import { lastParentRequest, parentRequests, readMockLog } from '../../scripts/e2e/lib/btw-mock.mjs'
import { snapshotEnvironment } from './_support/preflight.ts'
import { median, percentile, summarize } from './_support/stats.ts'
import {
  clearBtw,
  installInstrumentation,
  readRssKib,
  readSample,
  sanitize,
  sendParentPaste,
  waitSampleDone,
} from './_support/browser.mjs'

/** Limiar do K6-transporte: mediana dos p95 do ACK no cliente. */
const ACK_P95_LIMIT_MS = 150

/** Lotes e amostras por lote (70 − 10 de aquecimento = 60 válidas × 3 = 180). */
const BATCHES = 3
const SAMPLES_PER_BATCH = 70
const WARMUP_SAMPLES = 10

/** RSS: teto entre o fim do lote 3 e o lote 1, e entre os dois lotes finais (KiB). */
const RSS_FINAL_LIMIT_KIB = 64 * 1024
const RSS_BATCH_LIMIT_KIB = 10 * 1024

/** Histórico mid construído pela UI: 30 prompts de ~6 KB (≈50K tokens). */
const PARENT_PROMPTS = 30
const PARENT_PROMPT_CHARS = 6 * 1024

/** Erro com o formato do projeto (nunca vaza URL/token). */
function fail(what, solution, code = 1) {
  console.error(sanitize(`Erro: ${what} — Solução: ${solution}`))
  process.exit(code)
}

/** Pré-voo: variáveis do contrato, carga ≤ limiar e nenhum build concorrente. */
function assertEnvironment() {
  for (const name of ['DSH_URL', 'E2E_SERVER_PID', 'OUT_DIR', 'DSH_CHECKOUT']) {
    if (process.env[name] === undefined || process.env[name] === '') {
      fail(`variável de ambiente ausente: ${name}`, 'rode via bash scripts/e2e/with-server.sh node test/perf/transport-latency.mjs')
    }
  }
  const allowBusy = process.env['DSH_PERF_ALLOW_BUSY'] === '1'
  const maxLoad = Number(process.env['DSH_PERF_MAX_LOAD'] ?? 2)
  const environment = snapshotEnvironment({ maxLoad, allowBusy })
  console.log(`PERF-ENV ${JSON.stringify(environment)}`)
  if (!allowBusy) {
    const load = loadavg()[0] ?? 0
    if (load > maxLoad) {
      fail(`máquina ocupada (loadavg 1 min = ${load.toFixed(2)} > ${maxLoad.toFixed(2)})`, 'aguarde a máquina ficar ociosa e rode de novo; a medição oficial do K6 não pode ser feita sob carga')
    }
    let listing = ''
    try {
      listing = execFileSync('ps', ['-axo', 'command='], { encoding: 'utf8' })
    } catch {
      listing = ''
    }
    const competing = listing.split('\n').filter(line => line.trim() !== '' && !line.includes('test/perf/transport-latency')
      // `pgrep -f '...playwright...'` (monitoramento) se auto-casaria no argumento.
      && !line.includes('pgrep')
      && /[t]sc|[t]sdown|[v]itest/.test(line))
    if (competing.length > 0) {
      fail(`processo concorrente invalida a medição (${competing.length} linha(s) de tsc/tsdown/vitest)`, 'encerre o build/teste concorrente e rode de novo')
    }
  }
  return environment
}

/** Prompt determinístico de ~6 KB (sem sentinelas `E2E_*`). */
function parentPrompt(index) {
  const head = `Contexto ${index} do histórico mid: `
  const body = 'A quick brown fox jumps over the lazy dog while the cache prefix stays stable. '
  let text = head
  while (text.length < PARENT_PROMPT_CHARS) text += body
  return text.slice(0, PARENT_PROMPT_CHARS)
}

/** Lê o RSS 3× e devolve a última leitura de uma janela estável (KiB). */
async function stableRss(pid) {
  const readings = []
  for (let attempt = 0; attempt < 8; attempt += 1) {
    readings.push(readRssKib(pid))
    if (readings.length >= 3) {
      const last3 = readings.slice(-3)
      if (Math.max(...last3) - Math.min(...last3) <= 1024) return last3[2]
    }
    await new Promise((resolve) => { setImmediate(resolve) })
  }
  return readings[readings.length - 1]
}

/** Delta de uma amostra (ms), ou `null` quando o marco faltou. */
function deltaOf(sample, key) {
  const end = sample[key]
  if (end === null || end === undefined) return null
  return end - sample.t0
}

/** Resumo do ACK (tCleared − t0) de um lote. */
function ackStats(batch) {
  const values = batch.map(sample => deltaOf(sample, 'tCleared')).filter(value => value !== null)
  return summarize(values)
}

/** Estatísticas informativas de um marco do lote. */
function infoStats(batch, key) {
  const values = batch.map(sample => deltaOf(sample, key)).filter(value => value !== null)
  return values.length === 0 ? null : summarize(values)
}

/** Escreve o relatório JSON SÓ com métricas (sem token/URL). */
function writeReport(outDir, report) {
  mkdirSync(outDir, { recursive: true })
  const file = join(outDir, 'transport-latency.json')
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  return file
}

/** Executa a medição inteira. */
async function run() {
  const environment = assertEnvironment()
  const startedAt = new Date().toISOString()
  const serverPid = Number(process.env['E2E_SERVER_PID'])
  const failures = []
  const { browser } = await start()
  const { context, page } = await newPage()
  try {
    await installInstrumentation(page)
    await openApp(page)
    console.log('PERF-E2E app aberto e compositor editável')

    // 1) Histórico mid pela UI (30 prompts de ~6 KB; o mock responde PARENT-OK).
    const historyStarted = performance.now()
    for (let index = 0; index < PARENT_PROMPTS; index += 1) {
      await sendParentPaste(page, parentPrompt(index))
      if ((index + 1) % 10 === 0) console.log(`PERF-E2E prompts entregues=${index + 1}`)
    }
    const historyMs = performance.now() - historyStarted
    const log = readMockLog()
    const parentCount = parentRequests(log).length
    const lastParent = lastParentRequest(log)
    if (parentCount < PARENT_PROMPTS) {
      fail(`histórico mid incompleto: ${parentCount} < ${PARENT_PROMPTS} pedidos do pai no log do mock`, 'o log do mock prova a entrega; veja o log do servidor (sem token)')
    }
    const sessionId = await sessionIdOf(page)
    if (sessionId === null) fail('sessão do pai sem [data-conversation-session]', 'confira a shell e o workspace do home isolado')
    console.log(`PERF-E2E histórico mid pronto: prompts=${parentCount} chars≈${PARENT_PROMPTS * PARENT_PROMPT_CHARS} messageCount=${String(lastParent?.messageCount ?? '?')} em ${(historyMs / 1000).toFixed(1)} s`)

    // 2) 3 lotes × 70 amostras `/btw` (10 de aquecimento descartadas por lote).
    const batches = []
    const rss = []
    for (let batchIndex = 0; batchIndex < BATCHES; batchIndex += 1) {
      const samples = []
      for (let sampleIndex = 0; sampleIndex < SAMPLES_PER_BATCH; sampleIndex += 1) {
        await sendBtw(page, `/btw pergunta-${batchIndex}-${sampleIndex}`)
        await waitBtwState(page, ['done', 'degraded', 'error'], 30_000)
        await waitSampleDone(page, 5_000)
        const sample = await readSample(page)
        if (sample === null) fail('amostra instrumentada ausente', 'o listener de keydown não viu o Enter no compositor')
        if (sample.tFirstText === null) {
          const error = await page.evaluate(() => document.querySelector('[data-btw-card] [data-testid="btw-error"]')?.textContent ?? null)
          fail(`a resposta não emitiu texto (state=${String(sample.states?.at?.(-1))} error=${String(error)})`, 'confira o provider falso e2e-mock no perfil web')
        }
        samples.push(sample)
        await clearBtw(page)
      }
      batches.push(samples)
      rss.push(await stableRss(serverPid))
      const stats = ackStats(samples.slice(WARMUP_SAMPLES))
      console.log(`PERF-BATCH layer=E batch=${batchIndex + 1} valid=${stats.n} ack-p50=${stats.p50.toFixed(3)} ack-p95=${stats.p95.toFixed(3)} ms`)
    }

    // 3) Oráculos: K6-transporte (ACK p95 ≤ 150 ms) e RSS.
    const validBatches = batches.map(batch => batch.slice(WARMUP_SAMPLES))
    const validSampleCount = validBatches.reduce((total, batch) => total + batch.length, 0)
    if (validSampleCount < 180) failures.push(`amostras válidas = ${validSampleCount} < 180`)
    const batchP95 = validBatches.map(batch => ackStats(batch).p95)
    const ackP95 = median(batchP95)
    const allAck = validBatches.flat().map(sample => deltaOf(sample, 'tCleared')).filter(value => value !== null)
    console.log(`PERF-TABLE layer=E metric=ack valid=${validSampleCount} p50=${percentile(allAck, 50).toFixed(3)} p95=${percentile(allAck, 95).toFixed(3)} p99=${percentile(allAck, 99).toFixed(3)} min=${Math.min(...allAck).toFixed(3)} max=${Math.max(...allAck).toFixed(3)} ms`)
    for (let index = 0; index < batchP95.length; index += 1) {
      console.log(`PERF-TABLE layer=E metric=ack batch=${index + 1} p95=${batchP95[index].toFixed(3)} ms`)
    }
    console.log(`PERF-CHECK layer=E ack-median-of-p95=${ackP95.toFixed(3)} ms limit=${ACK_P95_LIMIT_MS} ms`)
    if (ackP95 > ACK_P95_LIMIT_MS) {
      failures.push(`K6-transporte estourado: mediana dos p95 do ACK = ${ackP95.toFixed(3)} ms > ${ACK_P95_LIMIT_MS} ms`)
    }
    for (const key of ['tStreaming', 'tFirstText']) {
      const global = validBatches.flat().map(sample => deltaOf(sample, key)).filter(value => value !== null)
      const stats = summarize(global)
      console.log(`PERF-TABLE layer=E metric=${key} (informativo, inclui o LLM falso) p50=${stats.p50.toFixed(3)} p95=${stats.p95.toFixed(3)} ms`)
    }
    const rssDeltaFinal = rss[BATCHES - 1] - rss[0]
    const rssDeltaLast = rss[BATCHES - 1] - rss[BATCHES - 2]
    console.log(`PERF-RSS layer=E batch1=${(rss[0] / 1024).toFixed(1)} MiB batch2=${(rss[1] / 1024).toFixed(1)} MiB batch3=${(rss[2] / 1024).toFixed(1)} MiB`)
    console.log(`PERF-CHECK layer=E rss-final-delta=${(rssDeltaFinal / 1024).toFixed(1)} MiB limit=${(RSS_FINAL_LIMIT_KIB / 1024).toFixed(1)} MiB`)
    console.log(`PERF-CHECK layer=E rss-last-batch-delta=${(rssDeltaLast / 1024).toFixed(1)} MiB limit=${(RSS_BATCH_LIMIT_KIB / 1024).toFixed(1)} MiB`)
    if (rssDeltaFinal > RSS_FINAL_LIMIT_KIB) failures.push(`RSS final subiu ${(rssDeltaFinal / 1024).toFixed(1)} MiB > ${(RSS_FINAL_LIMIT_KIB / 1024).toFixed(1)} MiB desde o lote 1`)
    if (rssDeltaLast > RSS_BATCH_LIMIT_KIB) failures.push(`RSS subiu ${(rssDeltaLast / 1024).toFixed(1)} MiB > ${(RSS_BATCH_LIMIT_KIB / 1024).toFixed(1)} MiB entre os lotes 2 e 3`)

    const report = {
      generatedAt: new Date().toISOString(),
      startedAt,
      kind: 'f5-05-transport-latency',
      environment,
      k6: {
        metric: 'tCleared - t0 (ACK accepted no cliente, LLM falso)',
        limitMs: ACK_P95_LIMIT_MS,
        medianOfBatchP95Ms: ackP95,
        batchP95Ms: batchP95,
        validSamples: validSampleCount,
        pass: ackP95 <= ACK_P95_LIMIT_MS && validSampleCount >= 180,
      },
      informative: {
        tStreaming: infoStats(validBatches.flat(), 'tStreaming'),
        tFirstText: infoStats(validBatches.flat(), 'tFirstText'),
        note: 'tStreaming/tFirstText incluem a latência do LLM falso (e2e-mock: deltas de 40 ms); o gate é o ACK.',
      },
      history: {
        prompts: parentCount,
        charsPerPrompt: PARENT_PROMPT_CHARS,
        charsTyped: PARENT_PROMPTS * PARENT_PROMPT_CHARS,
        messageCount: lastParent?.messageCount ?? null,
        buildMs: historyMs,
        sessionId,
      },
      batches: batches.map((batch, index) => ({
        batch: index + 1,
        samples: batch.map(sample => ({
          states: sample.states,
          ack: deltaOf(sample, 'tCleared'),
          streaming: deltaOf(sample, 'tStreaming'),
          firstText: deltaOf(sample, 'tFirstText'),
          done: deltaOf(sample, 'tDone'),
        })),
        rssKib: rss[index],
      })),
      rss: { readingsKib: rss, finalDeltaKib: rssDeltaFinal, lastBatchDeltaKib: rssDeltaLast },
      thresholds: { ackP95Ms: ACK_P95_LIMIT_MS, rssFinalKib: RSS_FINAL_LIMIT_KIB, rssBatchKib: RSS_BATCH_LIMIT_KIB },
      failures,
      pass: failures.length === 0,
    }
    const file = writeReport(process.env['OUT_DIR'], report)
    console.log(`PERF-REPORT ${file} (só métricas; sem token)`)
    if (failures.length > 0) {
      for (const failure of failures) console.error(`FAIL ${failure}`)
      console.error('K6-TRANSPORT FAIL')
      process.exitCode = 1
      return
    }
    console.log('K6-TRANSPORT PASS')
  } finally {
    await context.close().catch(() => {})
    await browser.close().catch(() => {})
  }
}

try {
  await run()
} catch (error) {
  fail(sanitize(error?.message ?? error), 'veja o log do servidor redigido (nunca `cat` cru do server.log) e o relatório em OUT_DIR')
}
