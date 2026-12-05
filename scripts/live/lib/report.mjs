/**
 * Deterministic Markdown report + machine-readable summary block of the F1-10
 * live validation (ROADMAP F1-10 PASSO 2).
 *
 * `renderReport(results)` produces the human report (`docs/validation/f1-real.md`)
 * and `summaryBlock(results)` produces the JSON block delimited by
 * `<!-- f1-real:summary:start -->` / `<!-- f1-real:summary:end -->` that the
 * F1-GATE reads through `scripts/live/summary.mjs`. Both are pure: the caller
 * owns the clock, the git lookups and the file writes.
 *
 * The report is deterministic for a given `results` object: no locale, no
 * `Intl`, no floating-point formatting surprises (fixed decimals only).
 */

/** Markers of the machine-readable block (F1-GATE contract). */
export const SUMMARY_START = '<!-- f1-real:summary:start -->'
export const SUMMARY_END = '<!-- f1-real:summary:end -->'

/** Format a ratio as a percentage with two decimals (`null` ⇒ `n/a`). */
export function percent(value) {
  return value === null || value === undefined || !Number.isFinite(value) ? 'n/a' : `${(value * 100).toFixed(2)}%`
}

/** Format US$ with up to six decimals (`null` ⇒ `n/a`). */
export function usd(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'n/a'
  return `$${value.toFixed(6)}`
}

/** Format an integer token count (`null` ⇒ `n/a`). */
export function tokens(value) {
  return value === null || value === undefined || !Number.isFinite(value) ? 'n/a' : String(Math.round(value))
}

/** Median of a numeric list (`NaN` when empty), ignoring non-finite values. */
export function median(values) {
  const clean = (values ?? []).filter(value => typeof value === 'number' && Number.isFinite(value)).sort((a, b) => a - b)
  if (clean.length === 0) return Number.NaN
  const middle = Math.floor(clean.length / 2)
  return clean.length % 2 === 1 ? clean[middle] : (clean[middle - 1] + clean[middle]) / 2
}

/** Nearest-rank percentile (`p` in 0..100) of a numeric list (`NaN` when empty). */
export function percentile(values, p) {
  const clean = (values ?? []).filter(value => typeof value === 'number' && Number.isFinite(value)).sort((a, b) => a - b)
  if (clean.length === 0) return Number.NaN
  const rank = Math.min(clean.length - 1, Math.max(0, Math.ceil((p / 100) * clean.length) - 1))
  return clean[rank]
}

/**
 * Aggregate one scenario's measured attempts.
 * @param {object[]} attempts all attempts of the run (warmups included).
 * @param {string} scenario scenario id (`idle`/`open-turn`/`follow-up`).
 * @returns {object} counts, median/p10 hit-rate, median cost and K3 numbers.
 */
export function scenarioStats(attempts, scenario) {
  const all = (attempts ?? []).filter(attempt => attempt.scenario === scenario)
  const measured = all.filter(attempt => attempt.warmup !== true && (attempt.error === null || attempt.error === undefined))
  const hitRates = measured.map(attempt => attempt.hitRate).filter(value => typeof value === 'number' && Number.isFinite(value))
  return {
    scenario,
    attempts: all.length,
    measured: measured.length,
    warmups: all.filter(attempt => attempt.warmup === true).length,
    n: hitRates.length,
    median: median(hitRates),
    p10: percentile(hitRates, 10),
    min: hitRates.length === 0 ? Number.NaN : Math.min(...hitRates),
    max: hitRates.length === 0 ? Number.NaN : Math.max(...hitRates),
    medianCost: median(measured.map(attempt => attempt.costUsd)),
    medianCacheRead: median(measured.map(attempt => attempt.usage?.cacheReadTokens)),
    medianPreserved: median(measured.map(attempt => attempt.k3?.preserved)),
    medianBroken: median(measured.map(attempt => attempt.k3?.broken)),
  }
}

/** Serialize the machine block for `results`. */
export function summaryBlock(results) {
  const summary = {
    date: results.date,
    commit: results.commit,
    dshVersion: results.dshVersion,
    model: results.model,
    effort: results.effort,
    policy: results.policy,
    peak: results.peak,
    k2: {
      target: results.k2.target,
      median: Number.isFinite(results.k2.median) ? round(results.k2.median, 6) : null,
      pass: results.k2.pass,
    },
    k3: {
      pass: results.k3.official.pass ?? null,
      basis: 'official-table-projection',
      routePass: results.k3.route.pass ?? null,
    },
    zeroWrite: results.zeroWrite,
    spendUsd: round(results.spendUsd, 6),
    requests: results.requests,
    mode: results.mode,
    route: results.route,
    ...results.parent === undefined ? {} : { precedingInput: results.parent.precedingInput },
    ...results.fixture === undefined ? {} : { warmups: results.fixture.warmups },
  }
  return `${SUMMARY_START}\n${JSON.stringify(summary, null, 2)}\n${SUMMARY_END}`
}

/** Round to `digits` decimals (plain arithmetic; no locale). */
export function round(value, digits) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/** Render the Markdown report of a real (or dry-run) execution. */
export function renderReport(results) {
  const lines = []
  const dry = results.mode === 'mock'
  lines.push('# F1-10 — Validação real do núcleo no Mac — cache pelo serviço, custo e K2')
  lines.push('')
  lines.push(`> Relatório ${dry ? '**de fumaça (`--dry-run`, mock, sem rede/cache real)**' : '**medido com a API real** (rota registrada abaixo)'}`
    + ` gerado por \`scripts/live/f1-real.mjs\` em **${results.date}**.`)
  lines.push('')
  lines.push('## Ambiente e configuração')
  lines.push('')
  lines.push('| Item | Valor |')
  lines.push('|---|---|')
  lines.push(`| Data (ISO-8601 UTC) | ${results.date} |`)
  lines.push(`| Commit do plugin | \`${results.commit}\` |`)
  lines.push(`| Versão do DSH | \`${results.dshVersion}\` |`)
  lines.push(`| Checkout | \`${results.dshCheckout}\` |`)
  lines.push(`| Modelo | \`${results.model}\` |`)
  lines.push(`| Effort | \`${results.effort}\` |`)
  lines.push(`| Política de \`sessionId\` | \`${results.policy}\` (ADR-04) |`)
  lines.push(`| Enquadramento do sufixo | \`append\` (D0, ADR-06) |`)
  lines.push(`| \`maxTokens\` do lateral / do pai | ${results.sideMaxTokens} / ${results.maxTokensParent} |`)
  lines.push(`| Janela de pico (§3.6) | ${results.peak ? '**pico**' : 'fora do pico'} (\`isPeak\`) |`)
  lines.push(`| Opt-in | \`DSH_E2E_REAL=1\` + chave presente (só presença) |`)
  lines.push(`| Teto de gasto | US$ ${results.capUsd.toFixed(2)} (guarda a 90 %) |`)
  lines.push(`| Protocolo de espera | \`--wait-ms ${results.waitMs}\` (F0-09) · \`--gap-ms ${results.gapMs}\` (medição) · até ${results.maxAttempts} tentativas |`)
  lines.push(`| Tolerância de cache | \`cacheSuffixTokens\` = 256 tokens |`)
  lines.push(`| Rota | ${results.route} — ${results.routeNote} |`)
  lines.push(`| Seed da fixture | \`${results.fixture.seed}\` nonce \`${results.fixture.nonce}\` |`)
  lines.push(`| Prefixo semeado | ${results.fixture.turns} turnos, ≈ ${results.fixture.estimatedTokens} tokens estimados (${results.fixture.slack.toFixed(2)}× o alvo) |`)
  if (results.parent !== undefined && results.parent !== null) {
    lines.push(`| Prefixo medido (\`precedingInput\`) | ${tokens(results.parent.precedingInput)} tokens (alvo ${results.fixture.requestedPrefixTokens ?? results.fixture.targetTokens ?? 'n/a'}); \`prefixShort\` = ${results.parent.prefixShort === true ? '**sim**' : 'não'} |`)
  }
  lines.push('')
  lines.push('## HITL (autorização de gasto)')
  lines.push('')
  lines.push(results.hitl ?? 'n/a')
  lines.push('')
  lines.push('## Método')
  lines.push('')
  lines.push('1. **Composição real** (sem mock): `mountAgentLoopTestDependencies` (LlmRuntime, SessionStore,')
  lines.push('   SessionProjection, SystemPrompt, ToolRuntime, NativeToolRegistry, AgentRegistry) +')
  lines.push('   `mountAgentLoopTestHarness` (AgentLoop real) + `session-log-deepseek` +')
  lines.push('   `session-persistence-jsonl` + `session-checkpoint-policy`, e o **`BtwCore` de produção**')
  lines.push('   (`src/host/service.ts`, F1-07/F1-08) montado num escopo de plugin. Ferramentas: só')
  lines.push('   `lookup` e `slow_lookup` (sem `bash`).')
  lines.push(`2. **Rota real**: ${results.routeNote}`)
  lines.push('3. **Base semeada** (sem chamadas ao modelo): pares `user`/`assistant` de texto pseudoaleatório')
  lines.push('   determinístico (PRNG com seed; cada mensagem começa pelo nonce) anexados à `Session` com')
  lines.push('   `seedMessages` do kit (turnos fechados, sem `request/header`); a lista começa pelo único nó')
  lines.push('   `system` (posição 0). Depois **1 turno real do pai** com a ferramenta `lookup`')
  lines.push('   (`maxTokens` do pai ' + results.maxTokensParent + '), que aquece o cache e fixa `precedingInput`.')
  lines.push('4. **Medições**: `idle` (após o último pedido do pai), `open-turn` (durante a ferramenta')
  lines.push('   `slow_lookup` retida) e `follow-up` (2.ª pergunta com `sideHistory`). Cada `ask` é envolvido')
  lines.push('   por `snapshotWorld` antes/depois (oráculo de zero-write) e tem a requisição observada pelo')
  lines.push('   waterfall passivo `llm/stream` (só hashes/tamanhos) e pelo proxy de pin (corpo real, só digests).')
  lines.push('5. **Métricas**: `hit-rate = cacheRead / (input + cacheRead + cacheWrite)`; mediana por cenário')
  lines.push('   (aquecimentos marcados são excluídos da mediana e contados à parte); custo pela tabela de')
  lines.push('   preços da rota; K3 pela fórmula do §3.6 (`scripts/live/lib/k3.mjs`).')
  lines.push('')
  lines.push('## Tabela por cenário')
  lines.push('')
  lines.push('| Cenário | tentativas | medidas | warmup | mediana hit | p10 | mín | máx | cacheRead mediano | custo mediano |')
  lines.push('|---|---|---|---|---|---|---|---|---|---|')
  for (const stats of results.scenarioStats) {
    lines.push(`| ${stats.scenario} | ${stats.attempts} | ${stats.measured} | ${stats.warmups} | ${percent(stats.median)} | ${percent(stats.p10)} | ${percent(stats.min)} | ${percent(stats.max)} | ${tokens(stats.medianCacheRead)} | ${usd(stats.medianCost)} |`)
  }
  lines.push('')
  lines.push('## Tentativas')
  lines.push('')
  lines.push('| Cenário | # | input | cacheRead | cacheWrite | output | hit-rate | custo US$ | preservado US$ | quebrado US$ | vs preservado | quebrado/medido | openTurn | warmup | zero-write |')
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const attempt of results.attempts) {
    lines.push([
      attempt.scenario,
      String(attempt.attempt),
      tokens(attempt.usage?.inputTokens),
      tokens(attempt.usage?.cacheReadTokens),
      tokens(attempt.usage?.cacheWriteTokens),
      tokens(attempt.usage?.outputTokens),
      percent(attempt.hitRate),
      usd(attempt.costUsd),
      usd(attempt.k3?.official?.preserved),
      usd(attempt.k3?.official?.broken),
      attempt.k3?.official?.vsPreserved === null || attempt.k3?.official?.vsPreserved === undefined ? 'n/a' : `${attempt.k3.official.vsPreserved.toFixed(3)}×`,
      attempt.k3?.official?.brokenOverMeasured === null || attempt.k3?.official?.brokenOverMeasured === undefined ? 'n/a' : `${attempt.k3.official.brokenOverMeasured.toFixed(2)}×`,
      attempt.openTurn === null || attempt.openTurn === undefined ? 'n/a' : String(attempt.openTurn),
      attempt.warmup === true ? 'sim' : '—',
      attempt.zeroWrite === true ? '✅' : attempt.zeroWrite === false ? '❌' : 'n/a',
    ].join(' | ').replace(/^/, '| ') + ' |')
  }
  lines.push('')
  lines.push('## Asserts (PASS/FAIL)')
  lines.push('')
  lines.push('| # | Asserção | Resultado | Evidência |')
  lines.push('|---|---|---|---|')
  for (const check of results.asserts) {
    lines.push(`| ${check.id} | ${check.label} | ${check.pass === null ? 'n/a' : check.pass ? 'PASS' : 'FAIL'} | ${check.evidence} |`)
  }
  lines.push('')
  lines.push('## Zero-write (R2/K4 ao vivo)')
  lines.push('')
  lines.push(`- Perguntas envolvidas por \`snapshotWorld\`: **${results.zeroWriteChecks}**; violações: **${results.zeroWriteFailures.length}**.`)
  lines.push(`- Resultado: ${results.zeroWrite ? '✅ nenhum evento novo, nenhum arquivo novo/alterado na sessão-pai (R2 mantido em 100 % das perguntas)' : `❌ ${results.zeroWriteFailures.join('; ')}`}.`)
  lines.push('')
  if (results.noTools !== undefined && results.noTools !== null) {
    const noTools = results.noTools
    const degraded = Array.isArray(noTools.degraded) ? noTools.degraded : []
    lines.push('## Cenário no-tools (R4 ao vivo)')
    lines.push('')
    lines.push(`- Perguntas que pedem a ferramenta \`lookup\`: **${Array.isArray(noTools.attempts) ? noTools.attempts.length : 0}**; `
      + `execuções de \`lookup\` durante o cenário: **${noTools.lookupExecutions ?? 0}** `
      + `(antes=${noTools.lookupExecutionsBefore ?? 0}, depois=${noTools.lookupExecutionsAfter ?? 0}).`)
    lines.push(`- Zero-write: ${noTools.zeroWrite === true ? '✅' : '❌'}; \`degraded\` por tentativa: `
      + `[${degraded.map(value => (value === null ? 'ausente' : value)).join(', ')}].`)
    lines.push(`- Veredito: ${noTools.pass === null || noTools.pass === undefined ? 'n/a (dry-run)' : noTools.pass ? 'PASS' : 'FAIL'}.`)
    lines.push('')
  }
  lines.push('## K3 (física econômica do §3.6)')
  lines.push('')
  lines.push('| Base de preço | mediana preservado | mediana quebrado | mediana medida | vs preservado | quebrado/medido | PASS |')
  lines.push('|---|---|---|---|---|---|---|')
  for (const [name, k3] of [['Tabela oficial §3.6 (projeção)', results.k3.official], ['Preço efetivo da rota', results.k3.route]]) {
    const ratio = value => (typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(3)}×` : 'n/a')
    const brokenRatio = value => (typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(2)}×` : 'n/a')
    lines.push(`| ${name} | ${usd(k3.preserved)} | ${usd(k3.broken)} | ${usd(k3.measured)} | ${ratio(k3.vsPreserved)} | ${brokenRatio(k3.brokenOverMeasured)} | ${k3.pass === true ? 'PASS' : k3.pass === false ? 'FAIL' : 'n/a'} |`)
  }
  lines.push('')
  lines.push('## Custo')
  lines.push('')
  lines.push('| Item | Valor |')
  lines.push('|---|---|')
  lines.push(`| Requisições medidas (pai + lateral) | **${results.requests}** |`)
  lines.push(`| Gasto estimado | **${usd(results.spendUsd)}** |`)
  lines.push(`| Teto | US$ ${results.capUsd.toFixed(2)} (guarda a 90 % = US$ ${(results.capUsd * 0.9).toFixed(2)}) |`)
  lines.push(`| Guarda disparou | ${results.spendGuardTripped ? 'SIM (execução interrompida com exit 4)' : 'não'} |`)
  lines.push(`| Fonte do custo | tabela de preços da rota (${results.routePricingNote}); o adaptador não expõe \`usage.cost\` |`)
  lines.push('')
  lines.push('## Desvio de rota (documentado)')
  lines.push('')
  lines.push(results.routeDeviation)
  lines.push('')
  lines.push('## Riscos e limitações')
  lines.push('')
  for (const risk of results.risks) lines.push(`- ${risk}`)
  lines.push('')
  lines.push('## Conclusão')
  lines.push('')
  lines.push(results.conclusion)
  lines.push('')
  lines.push('## Pendências e próximos passos')
  lines.push('')
  for (const item of results.nextSteps ?? []) lines.push(`- ${item}`)
  lines.push('')
  lines.push(summaryBlock(results))
  lines.push('')
  return `${lines.join('\n')}`
}

/**
 * Extract the JSON summary block of a report.
 * @param {string} markdown report content.
 * @returns {object | null} the parsed object, or `null` when absent/invalid.
 */
export function extractSummary(markdown) {
  const start = markdown.indexOf(SUMMARY_START)
  const end = markdown.indexOf(SUMMARY_END)
  if (start < 0 || end < 0 || end < start) return null
  const body = markdown.slice(start + SUMMARY_START.length, end).trim()
  try {
    const parsed = JSON.parse(body)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * Validate the summary block fields/types the F1-GATE consumes.
 * @param {unknown} summary parsed summary block.
 * @returns {{ ok: boolean, problems: string[] }} validation outcome.
 */
export function checkSummary(summary) {
  const problems = []
  if (typeof summary !== 'object' || summary === null || Array.isArray(summary)) {
    return { ok: false, problems: ['summary is not a JSON object'] }
  }
  const isIso = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value)
  if (!isIso(summary.date)) problems.push('date must be a full ISO-8601 UTC instant')
  if (typeof summary.commit !== 'string' || summary.commit.length === 0) problems.push('commit must be a non-empty string')
  if (typeof summary.dshVersion !== 'string' || summary.dshVersion.length === 0) problems.push('dshVersion must be a non-empty string')
  if (typeof summary.model !== 'string' || summary.model.length === 0) problems.push('model must be a non-empty string')
  if (typeof summary.effort !== 'string' || summary.effort.length === 0) problems.push('effort must be a non-empty string')
  if (summary.policy !== 'omit' && summary.policy !== 'pass-and-exclude') problems.push('policy must be "omit" or "pass-and-exclude"')
  if (typeof summary.peak !== 'boolean') problems.push('peak must be a boolean')
  const k2 = summary.k2
  if (typeof k2 !== 'object' || k2 === null) problems.push('k2 must be an object')
  else {
    if (typeof k2.target !== 'number') problems.push('k2.target must be a number')
    if (!(k2.median === null || typeof k2.median === 'number')) problems.push('k2.median must be a number or null')
    if (!(k2.pass === null || typeof k2.pass === 'boolean')) problems.push('k2.pass must be a boolean or null')
  }
  const k3 = summary.k3
  if (typeof k3 !== 'object' || k3 === null) problems.push('k3 must be an object')
  else if (typeof k3.pass !== 'boolean' && k3.pass !== null) problems.push('k3.pass must be a boolean or null')
  if (typeof summary.zeroWrite !== 'boolean') problems.push('zeroWrite must be a boolean')
  if (typeof summary.spendUsd !== 'number' || !Number.isFinite(summary.spendUsd)) problems.push('spendUsd must be a finite number')
  if (!Number.isInteger(summary.requests) || summary.requests < 0) problems.push('requests must be a non-negative integer')
  return { ok: problems.length === 0, problems }
}
