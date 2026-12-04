/**
 * Probe da rota OpenRouter (retomada F0-09): escolhe o provedor a pinar e
 * confirma cache, tools e tool_choice com chamadas reais mínimas.
 *
 * Uso (Mac, com OPENROUTER_API_KEY no ambiente; nunca imprime o valor):
 *   node spikes/cache/openrouter/probe.ts [--providers Baidu,Alibaba,...] [--tokens 8000]
 *
 * Cada provedor recebe 2 pedidos IDÊNTICOS espaçados de 8 s; o 2.º deve trazer
 * `cached_tokens > 0` se o provedor mantém cache. O custo real de cada resposta
 * vem de `usage.cost` e entra no ledger (teto global de US$ 2,00).
 */

import { setTimeout as sleepTimer } from 'node:timers/promises'

import { makeNonce, personaPrefix, pseudoText } from '../base.ts'
import { defaultStateDir, hasKey } from '../host.ts'
import { Ledger, ensureStateDir } from '../ledger.ts'
import {
  OPENROUTER_KEY_ENV, OPENROUTER_MODEL, chat, hasOpenRouterKey,
} from './http.ts'
import type { ChatMessage, ChatResult } from './http.ts'
import { fetchCatalog, pricingFor, saveCatalog } from './pricing.ts'

/** Provedores candidatos por omissão (têm cache_read e tools no catálogo). */
const DEFAULT_CANDIDATES = ['Baidu', 'Alibaba', 'DeepInfra', 'Fireworks', 'Together', 'Wafer', 'SiliconFlow']

/** Hash numérico estável de uma string (semente do PRNG). */
function seedOf(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/** Custo por chamada registado no ledger a partir do `usage` do OpenRouter. */
function recordCall(ledger: Ledger, provider: string, result: ChatResult): number {
  const usage = result.usage
  if (usage === undefined) {
    // Sem usage não há custo atribuível: registra 0 e marca a limitação.
    return 0
  }
  return ledger.record({
    phase: 'PROBE',
    scenario: provider,
    model: result.requestModel,
    usage: {
      inputTokens: Math.max(0, usage.promptTokens - usage.cachedTokens),
      outputTokens: usage.completionTokens,
      cacheReadTokens: usage.cachedTokens,
      cacheWriteTokens: 0,
    },
    usd: usage.costUsd,
    estimated: usage.costUsd === 0,
  })
}

/** Hit-rate do provedor. */
function hit(result: ChatResult): number | null {
  const usage = result.usage
  if (usage === undefined || usage.promptTokens === 0) return null
  return usage.cachedTokens / usage.promptTokens
}

/** Constrói a conversa de teste (~N tokens, nonce único no system e no user). */
function probeMessages(nonce: string, tokens: number): ChatMessage[] {
  const body = pseudoText(seedOf(nonce), Math.round(tokens * 4))
  return [
    { role: 'system', content: personaPrefix(nonce) },
    { role: 'user', content: `Probe note ${nonce}.\n${body}\n\nReply with exactly OK and nothing else. Do not call any tool.` },
  ]
}

/** CLI. */
async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  let model = OPENROUTER_MODEL
  let tokens = 8000
  let waitMs = 8000
  let candidates = DEFAULT_CANDIDATES
  let toolProbe = true
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--model') { model = argv[++index]; continue }
    if (arg === '--tokens') { tokens = Number(argv[++index]); continue }
    if (arg === '--wait-ms') { waitMs = Number(argv[++index]); continue }
    if (arg === '--providers') { candidates = String(argv[++index]).split(',').map(name => name.trim()).filter(Boolean); continue }
    if (arg === '--no-tool-probe') { toolProbe = false; continue }
    if (arg === '--help') {
      console.log('Uso: node spikes/cache/openrouter/probe.ts [--model ID] [--providers A,B] [--tokens N] [--wait-ms N] [--no-tool-probe]')
      return 0
    }
    console.error(`Erro: argumento "${arg}" desconhecido — Solução: use --help`)
    return 2
  }
  if (!hasOpenRouterKey()) {
    console.error(`Erro: chave ausente (${OPENROUTER_KEY_ENV} não definida/vazia) — Solução: exporte o NOME certo no ambiente do processo`)
    return 2
  }
  const stateDir = defaultStateDir()
  ensureStateDir(stateDir)
  const ledger = new Ledger({ dir: stateDir, capUsd: 2.0 })
  console.log(`probe: model=${model} tokens=${tokens} wait=${waitMs}ms cap=$${ledger.capUsd.toFixed(2)} spent=$${ledger.spentUsd.toFixed(4)}`)
  console.log(`chave: ${OPENROUTER_KEY_ENV}=set (valor nunca impresso)`)

  const catalog = await fetchCatalog(model)
  const catalogFile = saveCatalog(stateDir, catalog)
  console.log(`catálogo: ${catalog.endpoints.length} endpoints; base pricing=${JSON.stringify(catalog.basePricing)}; ficheiro=${catalogFile}`)

  const table: any[] = []
  const nonceBase = makeNonce(Date.now() ^ process.pid, 'probe')
  for (const provider of candidates) {
    const pricing = pricingFor(catalog, provider)
    const nonce = `${nonceBase}-${provider.replace(/[^a-z0-9]+/gi, '')}`
    const messages = probeMessages(nonce, tokens)
    const row: any = { provider, pricing }
    try {
      const first = await chat({ messages, model, maxTokens: 16, providerOrder: [provider], timeoutMs: 120_000 })
      recordCall(ledger, provider, first)
      await sleepTimer(waitMs)
      const second = await chat({ messages, model, maxTokens: 16, providerOrder: [provider], timeoutMs: 120_000 })
      recordCall(ledger, provider, second)
      Object.assign(row, {
        status: second.status,
        finish: second.finishReason,
        prompt1: first.usage?.promptTokens ?? null,
        cached1: first.usage?.cachedTokens ?? null,
        prompt2: second.usage?.promptTokens ?? null,
        cached2: second.usage?.cachedTokens ?? null,
        hit2: hit(second),
        costUsd: (first.usage?.costUsd ?? 0) + (second.usage?.costUsd ?? 0),
        costDetails: second.usage?.costDetails,
        ttfbMs: second.ttfbMs,
        totalMs: second.totalMs,
      })
      console.log(`  ${provider.padEnd(14)} hit2=${row.hit2 === null ? '—' : (row.hit2 * 100).toFixed(1) + '%'}`
        + ` prompt=${row.prompt2} cached=${row.cached2} cost=$${(row.costUsd ?? 0).toFixed(6)}`
        + ` ttfb=${Math.round(second.ttfbMs)}ms finish=${second.finishReason}`)
    } catch (error: any) {
      row.error = `${error?.code ?? ''} ${error?.message ?? String(error)}`.trim()
      console.log(`  ${provider.padEnd(14)} ERRO ${row.error}`)
    }
    table.push(row)
  }

  // Melhor provedor = maior hit2; empate ⇒ preço efetivo mais baixo.
  const ranked = [...table]
    .filter(row => row.error === undefined && typeof row.hit2 === 'number')
    .sort((a, b) => (b.hit2 - a.hit2) || ((a.pricing?.prompt ?? 0) - (b.pricing?.prompt ?? 0)))
  const chosen = ranked[0]?.provider

  // Prova de tools/tool_choice no provedor escolhido (chamadas mínimas).
  let toolFacts: any = { skipped: true }
  if (toolProbe && chosen !== undefined) {
    const tools = [{
      type: 'function',
      function: {
        name: 'lookup',
        description: 'Look up a stored value for a key.',
        parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
      },
    }]
    const baseMessages: ChatMessage[] = [
      { role: 'system', content: personaPrefix(`${nonceBase}-tools`) },
      { role: 'user', content: `Call the lookup tool with key "probe-${nonceBase}" and then reply with only the returned value.` },
    ]
    try {
      const auto = await chat({ messages: baseMessages, model, maxTokens: 64, tools, toolChoice: 'auto', providerOrder: [chosen], timeoutMs: 120_000 })
      recordCall(ledger, `tools-auto-${chosen}`, auto)
      await sleepTimer(300)
      const none = await chat({ messages: baseMessages, model, maxTokens: 64, tools, toolChoice: 'none', providerOrder: [chosen], timeoutMs: 120_000 })
      recordCall(ledger, `tools-none-${chosen}`, none)
      toolFacts = {
        chosen,
        auto: { toolCalls: auto.toolCalls.length, finish: auto.finishReason, cost: auto.usage?.costUsd },
        none: { toolCalls: none.toolCalls.length, finish: none.finishReason, cost: none.usage?.costUsd },
      }
      console.log(`  tools@${chosen}: auto tool_calls=${auto.toolCalls.length} (${auto.toolCalls.map(c => c.function.name).join(',') || '—'})`
        + ` · none tool_calls=${none.toolCalls.length} finish=${none.finishReason}`)
    } catch (error: any) {
      toolFacts = { chosen, error: `${error?.code ?? ''} ${error?.message ?? String(error)}`.trim() }
      console.log(`  tools@${chosen}: ERRO ${toolFacts.error}`)
    }
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    model,
    tokens,
    waitMs,
    chosenProvider: chosen,
    pricing: chosen === undefined ? undefined : pricingFor(catalog, chosen),
    providers: table,
    toolFacts,
    ledger: { capUsd: ledger.capUsd, spentUsd: ledger.spentUsd, calls: ledger.callCount },
  }
  const file = `${stateDir}/results/openrouter-probe.json`
  const { writeFileSync } = await import('node:fs')
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
  ledger.persist()
  console.log(`probe: escolhido=${chosen ?? '—'} custo=${ledger.spentUsd.toFixed(6)} chamadas=${ledger.callCount} ficheiro=${file}`)
  console.log(`EXIT=${chosen === undefined ? 6 : 0}`)
  return chosen === undefined ? 6 : 0
}

const code = await main()
process.exitCode = code
