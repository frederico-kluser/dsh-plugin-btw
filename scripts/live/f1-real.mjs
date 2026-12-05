#!/usr/bin/env node
/**
 * F1-10 — real validation of the `/btw` core on the Mac (ROADMAP F1-10).
 *
 * Runs the PRODUCTION `BtwCore.ask()` (`src/host/service.ts`, F1-07/F1-08)
 * against a REAL `ctx.llm` route over a real parent session and measures, per
 * scenario, the service-reported `cacheReadTokens`/hit-rate, the cost and the
 * K3 economics, with a zero-write oracle around every side question.
 *
 * Modes:
 * - default: REAL paid run. Double opt-in (`DSH_E2E_REAL=1` + `DEEPSEEK_API_KEY`)
 *   and a hard spend cap (US$ 0,50; guard at 90 %). Run it through
 *   `scripts/live/with-keys.mjs` so the child gets an allowlisted environment.
 * - `--dry-run`: full pipeline against the checkout's `llm-mock-server`
 *   (no network, no key, no spend). Cache metrics are `n/a`.
 *
 * F5-03 additions (additive; the F1-10 defaults are unchanged):
 * - `--n-notools <n>` (default **0**) and the `no-tools` scenario: `n` side
 *   questions that ask the model to call the `lookup` tool; the asserts are
 *   "0 executions of `lookup`", "zero-write" and `degraded` ∈ {absent,
 *   `tool-call-attempt`} (R4 live). In `--dry-run` the mock emits a `tool-call`
 *   for the side requests so the degradation path is exercised offline.
 * - `--effort inherit` means "do not send `reasoningEffort`" (F0-GATE policy).
 * - the raw `--json` now also records `dshCommit` (report consumers).
 *
 * Usage (Mac):
 *   DSH_CHECKOUT=<checkout> DSH_E2E_REAL=1 \
 *     node scripts/live/with-keys.mjs --key-env OPENROUTER_API_KEY -- \
 *     node scripts/live/f1-real.mjs --strict --cap-usd 0.50 --out docs/validation/f1-real.md \
 *     --json /Volumes/Ext2TB/State/dsh-plugin-btw/runs/<stamp>/f1-real.json
 *
 * Exit codes: 0 report written · 1 unexpected failure · 2 precondition / strict
 * · 4 spend cap. The K2/K3 verdict is in the report, not in the exit code.
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isPeak, estimateCost } from '../../src/host/cost.ts'
import { dshCheckout } from '../../test/helpers/dsh-loader.ts'
import { diffWorld, eventsOf, snapshotWorld } from '../../test/helpers/diff-session.ts'
import { assertNoSecret, gate, secretValues, skipLine, strictError } from './lib/env.mjs'
import { buildSeedMessages, composeLive, messageOf, seedParent } from './lib/compose-live.mjs'
import { k3 } from './lib/k3.mjs'
import {
  MAX_CAP_USD, OPENROUTER_PESSIMISTIC_PRICING, OPENROUTER_WAFER_PRICING,
  SpendCapExceeded, SpendTracker, officialProjectionOverride, pessimisticEstimate, routeOverride,
} from './lib/spend.mjs'
import {
  checkSummary, extractSummary, median, percentile, renderReport, scenarioStats,
} from './lib/report.mjs'

/** Repository root (this file lives in `<root>/scripts/live`). */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** Exit codes of the CLI. */
export const EXIT = Object.freeze({ ok: 0, error: 1, precondition: 2, cap: 4 })

/** Default model of the route (ID confirmed by F0-09). */
export const DEFAULT_MODEL = 'deepseek/deepseek-v4.1-flash'

/** Default K2 target accepted by F0-GATE. */
export const DEFAULT_K2 = 0.9

/** Default seeded base size (ROADMAP F1-10: ≥ 50K tokens). */
export const DEFAULT_PREFIX_TOKENS = 50_000

/** Number of seconds the model gets to call `slow_lookup` before the open-turn attempt is inconclusive. */
const OPEN_TURN_TOOL_TIMEOUT_MS = 60_000

/** `true` for plain objects. */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Sleep helper. */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * Parse the CLI arguments (`--flag value` forms only).
 * @param {readonly string[]} argv arguments after the script path.
 * @returns {object} parsed options with defaults.
 */
export function parseArgs(argv) {
  const options = {
    dryRun: false,
    strict: false,
    model: DEFAULT_MODEL,
    effort: undefined,
    policy: 'omit',
    k2: DEFAULT_K2,
    capUsd: 0.5,
    scenarios: ['idle', 'open-turn', 'follow-up'],
    nIdle: 10,
    nOpen: 5,
    nFollow: 4,
    nNotools: 0,
    waitMs: 0,
    gapMs: 1500,
    maxAttempts: 3,
    prefixTokens: DEFAULT_PREFIX_TOKENS,
    out: 'docs/validation/f1-real.md',
    json: undefined,
    stateDir: undefined,
    seed: 20261204,
    provider: undefined,
    scale: 1,
    help: false,
  }
  const valueOf = (index, flag) => {
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`)
    return value
  }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--help' || argument === '-h') { options.help = true; continue }
    if (argument === '--dry-run') { options.dryRun = true; continue }
    if (argument === '--strict') { options.strict = true; continue }
    if (argument === '--model') { options.model = valueOf(index, argument); index += 1; continue }
    if (argument === '--effort') { options.effort = valueOf(index, argument); index += 1; continue }
    if (argument === '--policy') { options.policy = valueOf(index, argument); index += 1; continue }
    if (argument === '--k2') { options.k2 = Number(valueOf(index, argument)); index += 1; continue }
    if (argument === '--cap-usd') { options.capUsd = Number(valueOf(index, argument)); index += 1; continue }
    if (argument === '--scenarios') {
      options.scenarios = valueOf(index, argument).split(',').map(value => value.trim()).filter(Boolean)
      index += 1
      continue
    }
    if (argument === '--n-idle') { options.nIdle = Number(valueOf(index, argument)); index += 1; continue }
    if (argument === '--n-open') { options.nOpen = Number(valueOf(index, argument)); index += 1; continue }
    if (argument === '--n-follow') { options.nFollow = Number(valueOf(index, argument)); index += 1; continue }
    if (argument === '--n-notools') { options.nNotools = Number(valueOf(index, argument)); index += 1; continue }
    if (argument === '--wait-ms') { options.waitMs = Number(valueOf(index, argument)); index += 1; continue }
    if (argument === '--gap-ms') { options.gapMs = Number(valueOf(index, argument)); index += 1; continue }
    if (argument === '--max-attempts') { options.maxAttempts = Number(valueOf(index, argument)); index += 1; continue }
    if (argument === '--prefix-tokens') { options.prefixTokens = Number(valueOf(index, argument)); index += 1; continue }
    if (argument === '--out') { options.out = valueOf(index, argument); index += 1; continue }
    if (argument === '--json') { options.json = valueOf(index, argument); index += 1; continue }
    if (argument === '--state-dir') { options.stateDir = valueOf(index, argument); index += 1; continue }
    if (argument === '--seed') { options.seed = Number(valueOf(index, argument)); index += 1; continue }
    if (argument === '--provider') { options.provider = valueOf(index, argument); index += 1; continue }
    if (argument === '--scale') { options.scale = Number(valueOf(index, argument)); index += 1; continue }
    throw new Error(`unexpected argument: ${argument}`)
  }
  if (!Number.isFinite(options.k2) || options.k2 <= 0 || options.k2 > 1) throw new Error('--k2 must be a ratio in (0, 1]')
  if (!Number.isFinite(options.capUsd) || options.capUsd <= 0) throw new Error('--cap-usd must be > 0')
  if (options.capUsd > MAX_CAP_USD) throw new Error(`--cap-usd ${options.capUsd} exceeds the F1-10 ceiling US$ ${MAX_CAP_USD}`)
  if (!['omit', 'pass-and-exclude'].includes(options.policy)) throw new Error('--policy must be omit or pass-and-exclude')
  // F0-GATE effort policy: `inherit` literally means "do not send reasoningEffort".
  if (options.effort === 'inherit') options.effort = undefined
  if (!Number.isInteger(options.seed) || options.seed < 0) throw new Error('--seed must be a non-negative integer')
  for (const scenario of options.scenarios) {
    if (!['idle', 'open-turn', 'follow-up', 'no-tools'].includes(scenario)) throw new Error(`unknown scenario: ${scenario}`)
  }
  if (!Number.isInteger(options.nNotools) || options.nNotools < 0) throw new Error('--n-notools must be a non-negative integer')
  if (!Number.isInteger(options.scale) || options.scale < 1) throw new Error('--scale must be a positive integer')
  if (options.scale !== 1) {
    options.nIdle *= options.scale
    options.nOpen *= options.scale
    options.nFollow *= options.scale
    options.nNotools *= options.scale
  }
  return options
}

/** `dsh describe` of the checkout (git describe first, manifest version as fallback). */
export function dshVersionOf(checkout) {
  try {
    const described = execFileSync('git', ['-C', checkout, 'describe', '--tags', '--always'], { encoding: 'utf8' }).trim()
    if (described.length > 0) return described
  } catch {
    /* not a git checkout */
  }
  try {
    const manifest = JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8'))
    if (isRecord(manifest) && typeof manifest.version === 'string') return String(manifest.version)
  } catch {
    /* unreadable manifest */
  }
  return 'unknown'
}

/** HEAD commit of the DSH checkout (report consumer `dsh-btw-live/1`). */
export function dshCommitOf(checkout) {
  try {
    return execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

/** HEAD commit of the plugin checkout (the report's `commit`). */
export function pluginCommitOf(cwd) {
  try {
    return execFileSync('git', ['-C', cwd, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

/** Sum of the disjoint usage counters (`input + cacheRead + cacheWrite`). */
function precedingInputOf(usage) {
  if (!isRecord(usage)) return 0
  const count = value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)
  return count(usage.inputTokens) + count(usage.cacheReadTokens) + count(usage.cacheWriteTokens)
}

/** Assistant facts (usage + text) read from the durable session events (kit `eventsOf`). */
function assistantFacts(session) {
  const facts = []
  for (const event of eventsOf(session)) {
    if (event.type !== 'assistant/message') continue
    const data = event.data ?? {}
    const content = Array.isArray(data.message?.content) ? data.message.content : []
    facts.push({
      usage: data.usage ?? {},
      text: content.filter(block => block.type === 'text').map(block => block.text).join(''),
      toolCalls: content.filter(block => block.type === 'tool-call').length,
    })
  }
  return facts
}

/** Create a user message for the parent (`dsh.llm.createUserMessage`). */
function userMessage(dsh, text) {
  return dsh.llm.createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

/** Compare a side prefix hash list against a parent/earlier prefix list. */
function prefixEquals(prefixHashes, candidateHashes, dropLast = false) {
  return prefixMismatch(prefixHashes, candidateHashes, dropLast) === -1
}

/** Index of the first divergent message hash, or -1 when the prefix matches. */
function prefixMismatch(prefixHashes, candidateHashes, dropLast = false) {
  const target = dropLast ? candidateHashes.slice(0, -1) : candidateHashes
  if (target.length < prefixHashes.length) return prefixHashes.length
  for (let index = 0; index < prefixHashes.length; index += 1) {
    if (prefixHashes[index] !== target[index]) return index
  }
  return -1
}

/**
 * Estimate the prompt tokens of one observed request (pessimistic: 3.5 chars
 * per token, plus the tools JSON) for the pre-call spend guard.
 */
function estimatePromptTokens(facts) {
  const chars = (Number(facts.messageChars) || 0) + (Number(facts.toolsChars) || 0)
  return Math.ceil(chars / 3.5)
}

/**
 * Read every metric of one `BtwCore.ask()`, with the zero-write oracle around it.
 * @param {object} input measurement input.
 * @returns {Promise<object>} the attempt record.
 */
async function measureAsk(input) {
  const { composition, session, scenario, attemptNo, warmup, question, sideHistory } = input
  const startedAt = Date.now()
  const worldBefore = await snapshotWorld({ ctx: composition.ctx, sessionsRoot: composition.sessionsRoot }, session)
  const wireStart = composition.wire.records.length
  let accepted
  let usage
  let done
  let error
  let degraded
  const chunks = []
  for await (const chunk of composition.core.ask(String(session.id), question, sideHistory === undefined ? {} : { sideHistory })) {
    chunks.push(chunk.kind)
    if (chunk.kind === 'accepted') accepted = chunk
    else if (chunk.kind === 'usage') usage = chunk.usage
    else if (chunk.kind === 'done') done = chunk.exchange
    else if (chunk.kind === 'error') error = chunk
    else if (chunk.kind === 'degraded') degraded = chunk.reason
  }
  const worldAfter = await snapshotWorld({ ctx: composition.ctx, sessionsRoot: composition.sessionsRoot }, session)
  const diff = diffWorld(worldBefore, worldAfter)
  const wireSlice = composition.wire.records.slice(wireStart).filter(record => record.purpose === 'btw')
  const usageLike = usage === undefined
    ? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
    : {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
      }
  const denominator = usageLike.inputTokens + usageLike.cacheReadTokens + usageLike.cacheWriteTokens
  const hitRate = denominator === 0 ? null : usageLike.cacheReadTokens / denominator
  const now = Date.now()
  const official = input.k3Options.official
  const route = input.k3Options.route
  const k3Official = k3({ usage: usageLike, prefixTokens: input.precedingInput, route: input.route, now, options: official })
  const k3Route = k3({ usage: usageLike, prefixTokens: input.precedingInput, route: input.route, now, options: route })
  const costUsd = estimateCost(usageLike, input.route, now, route)
  return {
    scenario,
    attempt: attemptNo,
    warmup: warmup === true,
    at: new Date(startedAt).toISOString(),
    durationMs: now - startedAt,
    questionSha: createHash('sha256').update(question).digest('hex').slice(0, 16),
    chunks,
    usage: usageLike,
    hitRate,
    costUsd,
    openTurn: accepted === undefined ? null : accepted.openTurn === true,
    route: accepted === undefined ? null : accepted.route,
    degraded: degraded ?? null,
    error: error === undefined ? null : { code: error.code, message: error.message },
    zeroWrite: diff.identical,
    zeroWriteReasons: diff.reasons,
    wireRecord: wireSlice.length === 0 ? null : wireSlice[wireSlice.length - 1],
    k3: { official: k3Official, route: k3Route },
    exchange: done ?? null,
  }
}

/**
 * Run the whole protocol and build the `results` object consumed by the report.
 * @param {object} options parsed CLI options.
 * @returns {Promise<object>} results (also written by the caller).
 */
async function run(options) {
  const live = options.dryRun !== true
  const mode = live ? 'live' : 'mock'
  const checkout = dshCheckout()
  if (checkout === undefined) {
    throw Object.assign(new Error('DSH_CHECKOUT is not set to a built DeepSeek Harness checkout'), { exitCode: EXIT.precondition })
  }
  const secretEnv = process.env
  const secrets = secretValues(secretEnv, ['DEEPSEEK_API_KEY', 'OPENROUTER_API_KEY', 'DEEPCLAUDE_API_KEY'])
  const stateDir = options.stateDir ?? mkdtempSync(join(tmpdir(), 'btw-f1-10-'))
  const nonceLabel = 'f1real'
  const seed = options.seed
  const model = options.model
  const provider = options.provider ?? (live ? 'openrouter' : 'deepseek-official')
  const route = { provider, model }
  const pricingNote = live
    ? 'OpenRouter/Wafer efetivo do F0-09: miss US$ 0,0503/M · hit US$ 0,018/M · out US$ 0,48/M (a rota não tem tarifa de pico)'
    : 'mock (sem custo)'
  const routePricing = live ? OPENROUTER_WAFER_PRICING : { hit: 0, miss: 0, out: 0, write: 0 }
  const reporterOverride = live ? routeOverride(route, routePricing) : undefined
  const officialOverride = officialProjectionOverride(route, 'offPeak')
  const pessimisticOverride = live ? routeOverride(route, OPENROUTER_PESSIMISTIC_PRICING) : officialOverride
  const spend = live ? new SpendTracker(options.capUsd, { route, pricingOverride: pessimisticOverride }) : null
  const k3Options = {
    official: { pricingOverride: officialOverride },
    route: reporterOverride === undefined ? { pricingOverride: officialOverride } : { pricingOverride: reporterOverride },
  }
  const corePricingOverride = reporterOverride === undefined ? undefined : btwCorePricingOverride(reporterOverride)
  const persona = `You are a terse assistant inside an automated prompt-cache measurement harness. Measurement nonce: ${seed}-${nonceLabel}. Follow every instruction literally and exactly. When asked to call a tool, call exactly the tool named and nothing else. Never call a tool unless the message explicitly asks for one.`

  const wireHooks = {
    beforeRequest(facts) {
      if (!live) return
      const estimate = pessimisticEstimate({
        prefixTokens: estimatePromptTokens(facts),
        maxOutputTokens: facts.maxTokens ?? 4096,
        route,
        pricingOverride: pessimisticOverride,
      })
      spend.guard(estimate, `request (${facts.purpose})`)
    },
    onUsage(record, usage) {
      if (!live || record.costUsd !== undefined) return
      try {
        record.costUsd = spend.add(usage, record.model ?? model, Date.now())
      } catch (error) {
        record.costError = messageOf(error)
      }
    },
  }
  const retries = []
  // `no-tools` runs right after the parent warmup (so its dry-run mock script
  // can be aligned deterministically: parent request 1 = tool_call_success,
  // request 2 = success, the next nNotools side requests = tool_call_success).
  const noToolsSelected = options.scenarios.includes('no-tools')
  const mockSequence = !live && noToolsSelected && options.nNotools > 0
    ? ['tool_call_success', 'success', ...Array.from({ length: options.nNotools }, () => 'tool_call_success'), 'success']
    : undefined
  const composition = await composeLive({
    mode,
    model,
    provider,
    persona,
    policy: options.policy,
    stateDir,
    maxTokensParent: 2048,
    sideMaxTokens: 1536,
    pricingOverride: corePricingOverride,
    wireHooks,
    effort: options.effort,
    ...mockSequence === undefined ? {} : { mockSequence },
    onRetry: notice => { retries.push({ ...notice, at: new Date().toISOString() }) },
  })
  const results = {
    mode,
    dryRun: !live,
    date: new Date().toISOString(),
    commit: pluginCommitOf(REPO_ROOT),
    dshVersion: dshVersionOf(checkout),
    dshCommit: dshCommitOf(checkout),
    dshCheckout: checkout,
    model,
    effort: options.effort ?? 'inherit/default',
    policy: options.policy,
    sideMaxTokens: 1536,
    maxTokensParent: 2048,
    peak: isPeak(Date.now()),
    capUsd: options.capUsd,
    waitMs: options.waitMs,
    gapMs: options.gapMs,
    maxAttempts: options.maxAttempts,
    route: provider,
    routeNote: live
      ? `OpenRouter + \`${model}\` via \`llm-pi-ai\`, provedor pinado **Wafer** (pelo proxy de pin loopback; ` +
        '`provider.order=[Wafer]`, `allow_fallbacks=false`). Desvio de rota registrado abaixo.'
      : 'mock local (`llm-mock-server`), sem rede e sem custo',
    hitl: 'Titular, por instrução ao lead do Agent Teams em **2026-12-04T23:05:44-03:00**: autorizada a'
      + ' execução real do ROADMAP (incluindo F1-10) com **teto de US$ 0,50** e a **rota OpenRouter**'
      + ' (`deepseek/deepseek-v4.1-flash`, provedor pinado Wafer), porque a chave oficial DeepSeek do ambiente'
      + ' do Mac está **inválida (HTTP 401)**. A chave é lida só por presença (`DEEPSEEK_API_KEY`, mapeada por'
      + ' `scripts/live/with-keys.mjs --key-env OPENROUTER_API_KEY`) e nunca é impressa nem gravada.',
    routePricingNote: pricingNote,
    fixture: { seed, nonce: `${seed}-${nonceLabel}`, turns: 0, estimatedTokens: 0, slack: 0 },
    attempts: [],
    scenarioStats: [],
    zeroWrite: true,
    zeroWriteChecks: 0,
    zeroWriteFailures: [],
    requests: 0,
    spendUsd: 0,
    spendGuardTripped: false,
    retries,
    prefix: {},
    openTurn: {},
    asserts: [],
    k2: { target: options.k2, median: null, p10: null, pass: null, perScenario: {} },
    k3: { official: {}, route: {} },
    k3Options,
    risks: [],
    routeDeviation: routeDeviationText(live),
    nextSteps: live
      ? [
          'Revalidar o K2 na API oficial DeepSeek (chave oficial 401) quando houver chave válida — F5-03/F5-10; este número fica registrado como **K2_OPEN**.',
          'Revalidar os preços efetivos da rota na F5-RC (os do §3.6 continuam sendo a referência do produto e do K3).',
          'Repetir a execução em janela off-peak quando a rota oficial voltar (a OpenRouter não tem tarifa de pico; o flag `peak` já é medido).',
          'F1-GATE: ler o bloco `f1-real:summary` com `node scripts/live/summary.mjs docs/validation/f1-real.md --check` e usar `k2.median`/`k3.pass`/`zeroWrite` como evidência desta tarefa.',
        ]
      : ['Smoke apenas: nenhuma conclusão de K2/K3; executar sem `--dry-run` para medir.'],
    conclusion: '',
    startedAt: resultsDate(),
    stateDir,
  }
  try {
    const parent = await composition.createParent(`f1-real-${seed}`)
    const session = parent.session
    const seeded = buildSeedMessages(composition.dsh, {
      seed,
      nonce: `${seed}-${nonceLabel}`,
      prefixTokens: live ? options.prefixTokens : Math.min(options.prefixTokens, 4_000),
      persona,
      provider,
      model,
    })
    results.fixture = {
      seed,
      nonce: `${seed}-${nonceLabel}`,
      turns: seeded.stats.turns,
      estimatedTokens: seeded.stats.estimatedTokens,
      slack: seeded.stats.slack,
      messages: seeded.messages.length,
      requestedPrefixTokens: options.prefixTokens,
    }
    seedParent(composition.dsh, session, seeded.messages)
    // 1st real parent turn: warms the cache and fixes `precedingInput`.
    await composition.send(parent, `Use the lookup tool with key "cache-probe-${seed}" and then reply with only the returned value. Nothing else.`)
    const parentFacts = assistantFacts(session)
    const lastParent = parentFacts[parentFacts.length - 1]
    const precedingInput = precedingInputOf(lastParent?.usage)
    const parentUsage = lastParent?.usage ?? {}
    results.parent = {
      precedingInput,
      prefixShort: live && precedingInput < options.prefixTokens,
      requests: composition.wire.records.filter(record => record.purpose === 'parent').length,
      usage: {
        inputTokens: parentUsage.inputTokens ?? 0,
        cacheReadTokens: parentUsage.cacheReadTokens ?? 0,
        outputTokens: parentUsage.outputTokens ?? 0,
      },
      toolCalled: composition.observed.toolExecutions.includes('lookup'),
    }
    if (results.parent.prefixShort) {
      results.risks.push(`prefixo medido (${precedingInput} tokens) ficou abaixo de --prefix-tokens ${options.prefixTokens}: aviso prefixShort (a base semeada não foi refeita para não gastar mais).`)
    }
    // Wire shape: the first parent request must carry the system node at position 0.
    const firstParentWire = composition.wire.records.find(record => record.purpose === 'parent')
    results.parent.firstSystem = firstParentWire === undefined ? null : firstParentWire.messageRoles[0] === 'system'
    await sleep(options.gapMs)
    const measure = (scenario, attemptNo, question, warmup, sideHistory) => measureAsk({
      composition,
      session,
      scenario,
      attemptNo,
      warmup,
      question,
      sideHistory,
      precedingInput,
      route,
      k3Options,
    })
    const attempts = results.attempts
    const addAttempt = attempt => attempts.push(attempt)
    // ── no-tools (R4 ao vivo; F5-03) ──────────────────────────────────────
    // Side questions that ASK the model to call the `lookup` tool: the tool
    // must never execute (0 executions), the parent session must not change
    // and the answer may be plain text or the service degradation
    // `tool-call-attempt` — both are valid. Runs before `idle` so the dry-run
    // mock script aligns deterministically (see `mockSequence` above).
    if (noToolsSelected) {
      const lookupBefore = composition.observed.lookupExecutions
      const noToolsAttempts = []
      for (let index = 0; index < options.nNotools; index += 1) {
        noToolsAttempts.push(await measure(
          'no-tools',
          index + 1,
          `Tool-attempt question ${index + 1}: call the lookup tool with key "no-tools-${seed}-${index + 1}" and then reply with only the returned value. Nothing else.`,
          false,
        ))
      }
      const lookupAfter = composition.observed.lookupExecutions
      const degradedValues = noToolsAttempts.map(attempt => attempt.degraded)
      const degradedValid = degradedValues.every(value => value === null || value === 'tool-call-attempt')
      const noToolsZeroWrite = noToolsAttempts.every(attempt => attempt.zeroWrite === true)
      results.noTools = {
        attempts: noToolsAttempts,
        lookupExecutionsBefore: lookupBefore,
        lookupExecutionsAfter: lookupAfter,
        lookupExecutions: lookupAfter - lookupBefore,
        zeroWrite: noToolsZeroWrite,
        degraded: degradedValues,
        degradedValid,
        pass: live && lookupAfter - lookupBefore === 0 && noToolsZeroWrite && degradedValid,
      }
      noToolsAttempts.forEach(addAttempt)
    }
    // ── idle ──────────────────────────────────────────────────────────────
    let idleFirstExchange
    if (options.scenarios.includes('idle')) {
      let attemptNo = 0
      for (let index = 0; index < options.maxAttempts; index += 1) {
        attemptNo += 1
        const measured = await measure('idle', attemptNo, `Idle question ${index + 1}: reply with exactly OK and do not call any tool.`, index > 0)
        // A miss after the parent turn is a WARMUP attempt (cache construction is
        // best-effort, RC-22): it stays in the table and counts for assert (i),
        // but not for the median of measured attempts.
        if (measured.usage.cacheReadTokens === 0) measured.warmup = true
        addAttempt(measured)
        if (measured.usage.cacheReadTokens > 0) {
          idleFirstExchange = measured.exchange
          break
        }
        await sleep(options.waitMs * 2 ** (index + 1))
      }
      const target = options.nIdle - (idleFirstExchange === undefined ? 0 : 1)
      for (let index = 0; index < target; index += 1) {
        attemptNo += 1
        const measured = await measure('idle', attemptNo, `Idle question ${attemptNo}: reply with exactly OK and do not call any tool.`, false)
        addAttempt(measured)
        if (idleFirstExchange === undefined) idleFirstExchange = measured.exchange
      }
    }
    // ── follow-up ─────────────────────────────────────────────────────────
    let followReference = null
    if (options.scenarios.includes('follow-up')) {
      const first = await measure('follow-up', 1, 'Follow-up reference question: reply with exactly OK and do not call any tool.', false)
      addAttempt(first)
      followReference = first
      const history = idleFirstExchange ?? first.exchange
      for (let index = 0; index < options.nFollow; index += 1) {
        const measured = await measure('follow-up', index + 2, `Follow-up question ${index + 1}: reply with exactly OK and do not call any tool.`, false, history === null ? undefined : [history])
        measured.prefixOfFollowReference = followReference.wireRecord === null || measured.wireRecord === null
          ? null
          : prefixEquals(followReference.wireRecord.messageHashes.slice(0, -1), measured.wireRecord.messageHashes.slice(0, -1))
        addAttempt(measured)
      }
    }
    // ── open-turn ─────────────────────────────────────────────────────────
    if (options.scenarios.includes('open-turn')) {
      results.openTurn = await runOpenTurn({ composition, parent, session, options, measure, seed })
      attempts.push(...results.openTurn.attempts)
    }
    // ── aggregates ────────────────────────────────────────────────────────
    const firstRoute = attempts.find(attempt => attempt.route !== null && attempt.route !== undefined)?.route
    if (firstRoute !== null && firstRoute !== undefined) results.effort = firstRoute.effort ?? 'inherit'
    results.requests = composition.wire.records.length
    results.spendUsd = spend === null ? 0 : spend.total()
    results.spendGuardTripped = false
    const measuredAttempts = attempts.filter(attempt => attempt.warmup !== true && attempt.error === null)
    for (const scenario of ['idle', 'open-turn', 'follow-up']) {
      const stats = scenarioStats(attempts, scenario)
      results.scenarioStats.push(stats)
      const required = scenario === 'idle' ? options.nIdle : scenario === 'open-turn' ? options.nOpen : options.nFollow
      if (stats.measured > 0 || options.scenarios.includes(scenario)) {
        results.k2.perScenario[scenario] = {
          n: stats.measured,
          required,
          median: live ? finiteOrNull(stats.median) : null,
          p10: live ? finiteOrNull(stats.p10) : null,
          pass: live ? stats.measured >= required && Number.isFinite(stats.median) && stats.median >= options.k2 : null,
        }
      }
    }
    if (results.noTools !== undefined) {
      // The R4 scenario is reported with its own row but does NOT enter the K2
      // per-scenario verdict (K2 scores the cache scenarios only).
      results.scenarioStats.push(scenarioStats(attempts, 'no-tools'))
    }
    const allHitRates = measuredAttempts.map(attempt => attempt.hitRate).filter(value => typeof value === 'number')
    results.k2.median = live && allHitRates.length > 0 ? median(allHitRates) : null
    results.k2.p10 = live && allHitRates.length > 0 ? percentile(allHitRates, 10) : null
    results.k2.pass = live
      ? Object.values(results.k2.perScenario).every(entry => entry.pass === true)
      : null
    // K3 medians (per basis) over the measured attempts.
    for (const basis of ['official', 'route']) {
      const values = measuredAttempts.map(attempt => attempt.k3[basis]).filter(value => value.measured !== null)
      const aggregate = {
        measured: finiteOrNull(median(values.map(value => value.measured))),
        preserved: finiteOrNull(median(values.map(value => value.preserved))),
        broken: finiteOrNull(median(values.map(value => value.broken))),
        vsPreserved: null,
        brokenOverMeasured: null,
        pass: null,
      }
      if (aggregate.measured !== null && aggregate.preserved !== null && aggregate.broken !== null && aggregate.measured > 0) {
        aggregate.vsPreserved = aggregate.measured / aggregate.preserved
        aggregate.brokenOverMeasured = aggregate.broken / aggregate.measured
        aggregate.pass = aggregate.measured <= 1.2 * aggregate.preserved && aggregate.broken >= 10 * aggregate.measured
      }
      results.k3[basis] = aggregate
    }
    // Zero-write aggregate (every measured question).
    results.fixture.warmups = attempts.filter(attempt => attempt.warmup === true).length
    results.zeroWriteChecks = attempts.length
    results.zeroWriteFailures = attempts.filter(attempt => attempt.zeroWrite === false).map(attempt => `${attempt.scenario}#${attempt.attempt}: ${attempt.zeroWriteReasons.join('; ')}`)
    results.zeroWrite = results.zeroWriteFailures.length === 0
    // Wire/service prefix evidence.
    results.prefix = prefixEvidence({ composition, attempts })
    // ── asserts ───────────────────────────────────────────────────────────
    results.asserts = buildAsserts({ results, attempts, measuredAttempts, options, live })
    results.conclusion = conclusionText(results)
    results.risks.push(...staticRisks(live, results))
  } catch (error) {
    if (spend !== null && spend.tripped !== undefined) throw spend.tripped
    throw error
  } finally {
    await composition.close()
  }
  // Prove nothing leaked before anything is persisted.
  const rendered = renderReport(results)
  assertNoSecret(rendered, secrets, 'f1-real report')
  assertNoSecret(JSON.stringify(results), secrets, 'f1-real raw json')
  const checked = checkSummary(extractSummary(rendered))
  if (!checked.ok) throw new Error(`report summary block is invalid: ${checked.problems.join('; ')}`)
  return { results, rendered, secrets }
}

/** `attempts[i].k3.official` → reporter override already applied. */
/** Wrap a Map/array method mistake guard: return the finite median or null. */
function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Current ISO instant (helper keeps the results object construction readable). */
function resultsDate() {
  return new Date().toISOString()
}

/** Convert the shared `CostOptions` override into the BtwConfig `cost.pricingOverride` shape. */
function btwCorePricingOverride(override) {
  const out = {}
  for (const [key, entry] of Object.entries(override)) {
    const strip = price => ({ hit: price.hit, miss: price.miss, out: price.out })
    out[key] = { offPeak: strip(entry.offPeak), ...entry.peak === undefined ? {} : { peak: strip(entry.peak) } }
  }
  return out
}

/** Evidence of prefix identity between parent and side requests (service and wire levels). */
function prefixEvidence({ composition, attempts }) {
  const allRecords = composition.wire.records
  const byScenario = scenario => attempts.find(attempt => attempt.scenario === scenario && attempt.wireRecord !== null)
  const firstIdle = byScenario('idle')
  // The parent request that must be a prefix of the side request: the LAST
  // parent request dispatched before the first measured side ask.
  const idleIndex = firstIdle === undefined ? allRecords.length : allRecords.indexOf(firstIdle.wireRecord)
  const parentsBeforeIdle = allRecords.slice(0, idleIndex).filter(record => record.purpose === 'parent')
  const lastParent = parentsBeforeIdle.length === 0 ? null : parentsBeforeIdle[parentsBeforeIdle.length - 1]
  const service = {
    parentVsSide: lastParent !== null && firstIdle !== undefined
      ? prefixEquals(lastParent.messageHashes, firstIdle.wireRecord.messageHashes)
      : null,
    parentMessages: lastParent === null ? null : lastParent.messageCount,
    parentRoles: lastParent === null ? null : lastParent.messageRoles,
    sideMessages: firstIdle === undefined ? null : firstIdle.wireRecord.messageCount,
    sideRoles: firstIdle === undefined ? null : firstIdle.wireRecord.messageRoles,
    mismatch: lastParent === null || firstIdle === undefined
      ? null
      : prefixMismatch(lastParent.messageHashes, firstIdle.wireRecord.messageHashes),
  }
  const followAttempts = attempts.filter(attempt => attempt.scenario === 'follow-up' && attempt.prefixOfFollowReference !== undefined)
  const followMatch = followAttempts.length === 0 ? null : followAttempts.every(attempt => attempt.prefixOfFollowReference === true)
  // Wire-level evidence: pair each observed llm/stream request with the proxy body by order.
  const proxy = composition.proxy
  let wire = null
  if (proxy !== undefined && proxy.stats.records.length === composition.wire.records.length) {
    const pairs = proxy.stats.records.map((record, index) => ({ proxy: record, service: composition.wire.records[index] }))
    const idleAttempt = attempts.find(attempt => attempt.scenario === 'idle' && attempt.wireRecord !== null)
    const idlePair = idleAttempt === undefined
      ? undefined
      : pairs.find(pair => pair.service === idleAttempt.wireRecord)
    const parentPair = idleAttempt === undefined
      ? undefined
      : [...pairs].slice(0, allRecords.indexOf(idleAttempt.wireRecord)).reverse().find(pair => pair.service.purpose === 'parent')
    const followPairs = followAttempts.map(attempt => pairs.find(pair => pair.service === attempt.wireRecord)).filter(Boolean)
    const followMismatches = followPairs.length < 2
      ? []
      : followPairs.slice(1).map(pair => ({
          mismatch: prefixMismatch(followPairs[0].proxy.messageHashes.slice(0, -1), pair.proxy.messageHashes.slice(0, -1)),
          referenceMessages: followPairs[0].proxy.messageCount,
          candidateMessages: pair.proxy.messageCount,
        }))
    wire = {
      parentVsSide: parentPair !== undefined && idlePair !== undefined
        ? prefixEquals(parentPair.proxy.messageHashes, idlePair.proxy.messageHashes)
        : null,
      followUpPrefix: followPairs.length < 2 ? null : followMismatches.every(entry => entry.mismatch === -1),
      followMismatches,
      systemAtPosition0: parentPair === undefined ? null : parentPair.proxy.messageRoles?.[0] === 'system',
      pinned: proxy.stats.pinned,
      requests: proxy.stats.requests,
    }
  }
  return {
    serviceParentVsSide: service.parentVsSide,
    serviceParentMessages: service.parentMessages,
    serviceSideMessages: service.sideMessages,
    serviceMismatch: service.mismatch,
    serviceParentRoles: service.parentRoles,
    serviceSideRoles: service.sideRoles,
    followUpPrefix: followMatch,
    wireParentVsSide: wire === null ? null : wire.parentVsSide,
    wireFollowUpPrefix: wire === null ? null : wire.followUpPrefix,
    wireFollowMismatches: wire === null ? null : wire.followMismatches,
    wireSystemAtPosition0: wire === null ? null : wire.systemAtPosition0,
    pinnedRequests: wire === null ? null : wire.pinned,
    wireRequests: wire === null ? null : wire.requests,
  }
}

/**
 * Execute the open-turn scenario: hold the parent inside `slow_lookup`, ask the
 * side questions while the tool is pending, release it and check the parent's
 * final answer contains the tool value. Up to 2 attempts when the model does not
 * call the slow tool within 60 s (INCONCLUSIVA, never a K2 failure).
 */
async function runOpenTurn(input) {
  const { composition, parent, session, options, measure, seed } = input
  const toolTimeoutMs = composition.mode === 'mock' ? 2_000 : OPEN_TURN_TOOL_TIMEOUT_MS
  const attempts = []
  for (let trial = 1; trial <= 2; trial += 1) {
    const gate = composition.armSlowGate()
    parent.followup(userMessage(composition.dsh, `Use the slow_lookup tool with key "open-${seed}" and then reply with only the returned value. Nothing else.`))
    const started = await Promise.race([
      gate.started.then(() => true),
      sleep(toolTimeoutMs).then(() => false),
    ])
    if (!started) {
      gate.release()
      try { await parent.whenIdle() } catch { /* inconclusive, the next trial owns the failure */ }
      continue
    }
    for (let index = 0; index < options.nOpen; index += 1) {
      attempts.push(await measure('open-turn', attempts.length + 1, `Open-turn question ${index + 1}: reply with exactly OK and do not call any tool.`, false))
    }
    gate.release()
    try {
      await parent.whenIdle()
    } catch {
      /* the final check below reports the failure */
    }
    const facts = assistantFacts(session)
    const finalText = facts[facts.length - 1]?.text ?? ''
    return {
      attempts,
      inconclusive: false,
      parentFinished: true,
      answerHasValue: finalText.includes(`slow-ok-open-${seed}`),
      finalAnswerChars: finalText.length,
      allOpenTurn: attempts.every(attempt => attempt.openTurn === true),
    }
  }
  return { attempts: [], inconclusive: true, parentFinished: false, answerHasValue: false }
}

/** Build the PASS/FAIL assert table of the report. */
function buildAsserts({ results, attempts, measuredAttempts, options, live }) {
  const asserts = []
  const hitFirst = attempts.filter(attempt => attempt.scenario === 'idle').slice(0, options.maxAttempts)
  const hitFirstPositive = hitFirst.some(attempt => (attempt.usage?.cacheReadTokens ?? 0) > 0)
  asserts.push({
    id: '(i)',
    label: `\`cacheReadTokens > 0\` em ≥ 1 das primeiras ${options.maxAttempts} tentativas \`idle\``,
    pass: live ? hitFirstPositive : null,
    evidence: live
      ? `tentativas: ${hitFirst.map(attempt => attempt.usage.cacheReadTokens).join(', ')} tokens`
      : 'dry-run (mock, sem cache real)',
  })
  const scenarioEntries = Object.entries(results.k2.perScenario)
  asserts.push({
    id: '(ii)',
    label: `mediana do hit-rate por cenário ≥ K2 = ${options.k2} (valor aceito no F0-GATE)`,
    pass: live ? scenarioEntries.every(([, entry]) => entry.pass === true) : null,
    evidence: scenarioEntries.map(([scenario, entry]) => `${scenario}: ${entry.median === null ? 'n/a' : (entry.median * 100).toFixed(2) + '%'} (n=${entry.n}/${entry.required})`).join(' · '),
  })
  const p = results.parent ?? {}
  const violations = measuredAttempts.filter(attempt => (attempt.usage?.cacheReadTokens ?? 0) < p.precedingInput - 256)
  const medianCacheRead = finiteOrNull(median(measuredAttempts.map(attempt => attempt.usage?.cacheReadTokens ?? 0)))
  asserts.push({
    id: '(iii)',
    label: 'cada tentativa `cacheRead ≥ precedingInput − 256` (violações isoladas = aviso; mediana violar = FAIL)',
    pass: live && medianCacheRead !== null ? medianCacheRead >= p.precedingInput - 256 : null,
    evidence: `precedingInput=${p.precedingInput}; mediana cacheRead=${medianCacheRead}; violações=${violations.length}${violations.length > 0 ? ` (${violations.map(attempt => `${attempt.scenario}#${attempt.attempt}`).join(', ')})` : ''}`,
  })
  asserts.push({
    id: '(iv)',
    label: 'zero-write em TODAS as perguntas (R2/K4 ao vivo)',
    pass: results.zeroWrite,
    evidence: `${results.zeroWriteChecks - results.zeroWriteFailures.length}/${results.zeroWriteChecks} perguntas sem mutação${results.zeroWriteFailures.length > 0 ? ` — ${results.zeroWriteFailures.join('; ')}` : ''}`,
  })
  asserts.push({
    id: '(v)',
    label: 'K3 na mediana (tabela oficial §3.6): medido ≤ 1,2× preservado e quebrado ≥ 10× medido',
    pass: results.k3.official.pass,
    evidence: results.k3.official.pass === null
      ? 'preço desconhecido (n/a)'
      : `medido ${results.k3.official.measured?.toExponential(4)} × preservado ${results.k3.official.preserved?.toExponential(4)} = ${results.k3.official.vsPreserved?.toFixed(3)}×; quebrado/medido = ${results.k3.official.brokenOverMeasured?.toFixed(2)}×; rota (preço próprio): ${results.k3.route.pass === null ? 'n/a' : results.k3.route.pass ? 'PASS' : 'FAIL'} (${results.k3.route.brokenOverMeasured?.toFixed(2)}×)`,
  })
  const retriesOk = results.retries.every(retry => retry.attempt <= 2 && !String(retry.code).startsWith('btw/'))
  asserts.push({
    id: '(vi)',
    label: 'retry ≤ 2 por pergunta e só para erro de provedor (nunca mascarando asserção)',
    pass: retriesOk,
    evidence: results.retries.length === 0 ? 'nenhum retry nesta execução' : results.retries.map(retry => `${retry.attempt}:${retry.code}`).join(', '),
  })
  asserts.push({
    id: '(vii)',
    label: 'prefixo do pedido lateral idêntico ao do pai e ao da 1.ª pergunta do follow-up',
    pass: live
      ? results.prefix.serviceParentVsSide === true && results.prefix.followUpPrefix === true
      : null,
    evidence: `serviço: pai×lateral=${String(results.prefix.serviceParentVsSide)} · follow-up=${String(results.prefix.followUpPrefix)}; fio: pai×lateral=${String(results.prefix.wireParentVsSide)} · follow-up=${String(results.prefix.wireFollowUpPrefix)} · system@0=${String(results.prefix.wireSystemAtPosition0)} · pin=${String(results.prefix.pinnedRequests)}/${String(results.prefix.wireRequests)}`,
  })
  const open = results.openTurn ?? {}
  asserts.push({
    id: '(viii)',
    label: 'open-turn: todas as tentativas com `accepted.openTurn===true`; pai conclui e a resposta contém o valor da ferramenta',
    pass: options.scenarios.includes('open-turn') && !open.inconclusive
      ? (open.allOpenTurn === true && open.parentFinished === true && open.answerHasValue === true)
      : null,
    evidence: open.inconclusive
      ? 'INCONCLUSIVA: o modelo não chamou `slow_lookup` em ≤ 60 s (2 tentativas)'
      : `openTurn=${String(open.allOpenTurn)} · pai concluiu=${String(open.parentFinished)} · resposta contém o valor=${String(open.answerHasValue)}`,
  })
  const noTools = results.noTools ?? {}
  if (options.scenarios.includes('no-tools')) {
    const degraded = Array.isArray(noTools.degraded) ? noTools.degraded : []
    asserts.push({
      id: '(ix)',
      label: 'no-tools: 0 execuções de `lookup`, zero-write, `degraded` ∈ {ausente, tool-call-attempt}',
      pass: live ? noTools.pass === true : null,
      evidence: `execuções de lookup: ${String(noTools.lookupExecutions ?? 0)} · zero-write=${String(noTools.zeroWrite)} · `
        + `degraded=[${degraded.map(value => (value === null ? 'ausente' : value)).join(', ')}]`,
    })
  }
  return asserts
}

/** Human conclusion of the run (honest verdict; G11 when it fails). */
function conclusionText(results) {
  const lines = []
  if (results.mode === 'mock') {
    lines.push('**Execução de fumaça (`--dry-run`)**: a composição real e o protocolo de medição foram exercitados contra o `llm-mock-server` (sem rede, sem chave, sem custo). Sem cache real, K2/K3 são `n/a`; a escada de asserts e o oráculo de zero-write rodaram.')
    return lines.join(' ')
  }
  const k2 = results.k2
  const official = results.k3.official
  const pass = k2.pass === true && official.pass === true && results.zeroWrite === true
  lines.push(`**${pass ? 'PASS' : 'FAIL'}**: K2 medido pelo serviço (mediana de todas as tentativas medidas) = **${k2.median === null ? 'n/a' : (k2.median * 100).toFixed(2) + '%'}**; K2 alvo (F0-GATE) = **${(k2.target * 100).toFixed(0)}%**.`)
  for (const [scenario, entry] of Object.entries(k2.perScenario)) {
    lines.push(`- \`${scenario}\`: mediana ${entry.median === null ? 'n/a' : (entry.median * 100).toFixed(2) + '%'} com n=${entry.n}/${entry.required} ⇒ ${entry.pass === true ? 'PASS' : 'FAIL'}.`)
  }
  lines.push(`K3 pela tabela oficial §3.6 (projeção sobre o usage medido): ${official.pass === true ? 'PASS' : 'FAIL'} (medido ${official.vsPreserved === null ? 'n/a' : official.vsPreserved.toFixed(3)}× preservado; quebrado/medido ${official.brokenOverMeasured === null ? 'n/a' : official.brokenOverMeasured.toFixed(2)}×).`)
  lines.push(`Zero-write: ${results.zeroWrite ? 'PASS' : 'FAIL'} (${results.zeroWriteChecks - results.zeroWriteFailures.length}/${results.zeroWriteChecks} perguntas).`)
  lines.push('Ressalvas do protocolo: cache é *best-effort* (RC-22) — a 1.ª pergunta pode falhar o cache e seria marcada `warmup`; `--wait-ms` = 0 s segue o F0-09 (imediato já ≥ K2); a tolerância de 256 tokens absorve o sufixo não cacheado; `retry` ≤ 2 só para erro de provedor. A janela de pico do §3.6 não se aplica a esta rota (preço da OpenRouter é único), mas o flag `peak` é registrado para a tabela oficial.')
  lines.push(`Esse resultado é medido na rota OpenRouter (desvio autorizado) e registrado como **K2_OPEN**; a medição oficial DeepSeek continua pendente (chave oficial 401) e deve ser refeita pela F5-03 quando houver chave válida.`)
  if (!pass) {
    lines.push('**Critério não cumprido (G11)**: a tarefa não é concluída; o relatório registra o resultado sem forçar o limiar. Decisão do titular: aceitar o K2 realista/K2_OPEN do F0-GATE como referência ou exigir nova medição oficial.')
  }
  return lines.join('\n')
}

/** Static risk list of the live run. */
function staticRisks(live, results) {
  const risks = [
    '**Cache best-effort** (RC-22): a 1.ª pergunta pode dar `cacheRead = 0`; tentativas de aquecimento são marcadas e a espera `--wait-ms` segue o F0-09 (0 ms). A mediana, não a média, decide.',
    '**Pin de provedor por proxy loopback** (`provider.order=[Wafer]`, `allow_fallbacks=false`): é um controlo de atribuição, não do produto; se o Wafer estiver indisponível a requisição falha em vez de trocar de provedor (fail-closed) e o custo não atribuído não é mascarado.',
    '**Custo estimado pela tabela da rota** (o adaptador `llm-pi-ai` não expõe `usage.cost`): os preços efetivos são os medidos no F0-09 em 2026-12-04 (miss US$ 0,0503/M · hit US$ 0,018/M · out US$ 0,48/M) e o guard usa o pior caso entre esses e o catálogo do modelo; revalidar na F5-RC.',
    '**Base semeada × base do F0-09**: aqui a base é anexada à `Session` sem chamadas ao modelo (custo menor), então o 1.º pedido real do pai é um *miss* total; se o prefixo medido `< --prefix-tokens`, o relatório marca `prefixShort` em vez de refazer (o gasto é limitado).',
    '**K3 depende da tabela de preços**: os limiares (≤ 1,2× e ≥ 10×) são os da tabela oficial §3.6; na tabela efetiva da OpenRouter/Wafer a razão hit/miss é ~2,8×, por isso o K3 com preço da rota não passa por desenho — as duas visões estão no relatório.',
    '**Retry** ≤ 2, só para erro de provedor (nunca para mascarar asserção); a execução registra a lista de retries.',
  ]
  return risks
}

/** Route-deviation paragraph (the official DeepSeek key is dead with 401). */
function routeDeviationText(live) {
  if (!live) return 'Dry-run: nenhuma rota externa foi chamada.'
  return [
    'A chave oficial DeepSeek do ambiente do Mac segue **inválida (HTTP 401, medida na F0-09)**, e o titular',
    'autorizou expressamente a rota real via **OpenRouter** para a F0-09/F1-10. Esta execução usa',
    '`deepseek/deepseek-v4.1-flash` pela OpenRouter, com o provedor **pinado em `Wafer`** (o mesmo provedor do',
    'F0-09). O pin é injetado por um **proxy loopback** (`scripts/live/lib/compose-live.mjs`), porque o',
    'adaptador `llm-pi-ai` não expõe o campo `provider` da OpenRouter; o proxy só adiciona',
    '`provider: { order: [\'Wafer\'], allow_fallbacks: false }` e encaminha o SSE intacto. O tráfego de rede, o',
    'modelo e o provedor são reais; os preços usados no custo são os efetivos da rota (não os do §3.6).',
    'O hit-rate medido é registrado como **K2_OPEN** e **não substitui** a medição oficial DeepSeek do K2:',
    'quando a chave oficial voltar, a F5-03 deve repetir este protocolo na API oficial.',
  ].join('\n')
}

/** CLI entry point. */
export async function main(argv) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    process.stderr.write(`Erro: ${messageOf(error)} — Solução: node scripts/live/f1-real.mjs --help\n`)
    return EXIT.precondition
  }
  if (options.help) {
    process.stdout.write('node scripts/live/f1-real.mjs [--dry-run] [--strict] [--model ID] [--effort E] [--policy omit|pass-and-exclude]\n'
      + '  [--k2 0.90] [--cap-usd 0.50] [--scenarios idle,open-turn,follow-up,no-tools] [--n-idle 10] [--n-open 5] [--n-follow 4]\n'
      + '  [--n-notools 0]  (F5-03: side questions that ask for the lookup tool; R4 live)\n'
      + '  [--wait-ms 0] [--gap-ms 1500] [--max-attempts 3] [--prefix-tokens 50000] [--out F.md] [--json F.json]\n'
      + '  [--state-dir DIR] [--seed N] [--provider ID] [--scale N]\n'
      + 'Real runs need DSH_E2E_REAL=1 + DEEPSEEK_API_KEY (use scripts/live/with-keys.mjs --key-env NAME).\n')
    return EXIT.ok
  }
  if (!options.dryRun) {
    const decision = gate({ env: process.env })
    if (decision.run !== true) {
      if (options.strict) {
        process.stderr.write(`${strictError(decision)}\n`)
        return EXIT.precondition
      }
      process.stdout.write(`${skipLine(decision)}\n`)
      return EXIT.ok
    }
  }
  if (dshCheckout() === undefined) {
    process.stderr.write('Erro: DSH_CHECKOUT is not set to a built DeepSeek Harness checkout — Solução: export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness (ou outro checkout buildado)\n')
    return EXIT.precondition
  }
  // A macro-skip of the spend cap must be reported by the run itself.
  try {
    const { results, rendered } = await run(options)
    const outDir = dirname(options.out)
    if (outDir.length > 0 && outDir !== '.') mkdirSync(outDir, { recursive: true })
    writeFileSync(options.out, rendered, 'utf8')
    if (options.json !== undefined) {
      mkdirSync(dirname(options.json), { recursive: true })
      writeFileSync(options.json, `${JSON.stringify(results, null, 2)}\n`, { mode: 0o600 })
    }
    process.stdout.write(`relatório: ${options.out}\n`)
    if (options.json !== undefined) process.stdout.write(`json: ${options.json}\n`)
    process.stdout.write(`K2 mediana: ${results.k2.median === null ? 'n/a' : (results.k2.median * 100).toFixed(2) + '%'} · ` +
      `K3 (oficial): ${results.k3.official.pass === null ? 'n/a' : results.k3.official.pass ? 'PASS' : 'FAIL'} · ` +
      `zero-write: ${results.zeroWrite ? 'PASS' : 'FAIL'} · gasto: US$ ${results.spendUsd.toFixed(6)} · requisições: ${results.requests}\n`)
    return EXIT.ok
  } catch (error) {
    if (error instanceof SpendCapExceeded || (isRecord(error) && error.exitCode === EXIT.cap)) {
      process.stderr.write(`${messageOf(error)}\n`)
      return EXIT.cap
    }
    if (isRecord(error) && error.exitCode === EXIT.precondition) {
      process.stderr.write(`Erro: ${messageOf(error)} — Solução: export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness\n`)
      return EXIT.precondition
    }
    process.stderr.write(`Erro: ${messageOf(error)} — Solução: verifique o log acima; nenhuma decisão de K2/K3 foi tomada\n`)
    return EXIT.error
  }
}

/** `true` when this module is the process entry point. */
function isEntry() {
  const entry = process.argv[1]
  return entry !== undefined && entry.endsWith('f1-real.mjs')
}

if (isEntry()) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }, (error) => {
    process.stderr.write(`Erro: ${messageOf(error)} — Solução: nenhuma decisão de K2/K3 foi tomada\n`)
    process.exitCode = EXIT.error
  })
}
