/**
 * examples/headless/mock-llm.mjs — LLM falso `e2e-mock` do harness headless da
 * F4-05 (ROADMAP §7.2 T9; G8: offline, sem chave).
 *
 * Este arquivo NÃO é executado sozinho: o DSH o importa como plugin-row Host
 * (`name: '<abs>/examples/headless/mock-llm.mjs'` num overlay `--patch`) e ele
 * registra o adaptador `e2e-mock`. `LlmAdapter`/`ReasoningEffortId`/`ToolCallId`
 * vêm do CHECKOUT (`process.env.DSH_CHECKOUT`) — nunca de uma 2.ª cópia de
 * `@deepseek-ai/*` no repo (ADR-11).
 *
 * A F0-06 já tem um mock para o E2E Web (`scripts/e2e/mock-llm.mjs`); ele NÃO
 * cobre o esquema de sentinelas desta tarefa (o passo 1 do pai precisa chamar a
 * ferramenta `btw_probe_ask`, e o lado `purpose:'btw'` precisa responder com
 * `E2E_BTW_ANSWER: <q>`/erro 429 exatos). Por isso este mock é PRÓPRIO, menor e
 * focado: reutiliza o molde (`name`/`inject`/`apply`, chunks `StreamChunk`,
 * `usage` antes do `finish`), não o arquivo da F0-06.
 *
 * Sentinela no ÚLTIMO user message do turno do pai:
 *   E2E_TURN …                  ⇒ responde `E2E_TURN_DONE` (turno de aquecimento);
 *   E2E_BTW_ASK <q>             ⇒ chama `btw_probe_ask { question: q, mode: 'ask' }`;
 *   E2E_BTW_ABORT <q>           ⇒ idem com `mode: 'abort'`;
 *   E2E_BTW_SKIP <q>            ⇒ idem com `mode: 'skip'` (controle do E4);
 *   E2E_BTW_429 <q>             ⇒ idem com `mode: 'ask'`; a pergunta contém
 *                                 `E2E_BTW_429` e a chamada lateral falha com
 *                                 RATE_LIMIT/429.
 * Após o resultado da ferramenta (última mensagem `role: 'tool'`), o passo 2
 * responde com o TEXTO do resultado — é o que faz o `E2E_BTW_REPORT {…}` chegar
 * ao evento `final` do `--json`.
 *
 * Chamadas laterais (`options.purpose === 'btw'`):
 *   - texto final contém `E2E_BTW_429` ⇒ `finish` de erro `{ code: 'RATE_LIMIT',
 *     status: 429, message: 'e2e rate limit' }`, sem conteúdo (sempre, para não
 *     "sarar" num retry do host);
 *   - senão responde `E2E_BTW_ANSWER: <q>` em 3 `text-delta` + `usage`
 *     `{ inputTokens: 40, cacheReadTokens: 160, cacheWriteTokens: 0,
 *     outputTokens: 6 }` (hit-ratio 0,8) + `finish stop`; no modo abort, 50 ms
 *     entre deltas respeitando `options.signal`.
 *
 * Qualquer outro propósito (título de sessão etc.) ⇒ `E2E-AUX` (não interfere).
 * Diagnóstico opcional em `E2E_MOCK_LOG` (JSONL; 1 linha por pedido), nunca em
 * stdout.
 */

import { appendFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Erro de ambiente no formato do projeto. */
function die(what, solution) {
  console.error(`Erro: ${what} — Solução: ${solution}`)
  process.exit(3)
}

/** Raiz do DSH deduzida de `node <checkout>/apps/cli/lib/bin.js …`. */
function rootFromArgv() {
  const suffix = '/apps/cli/lib/bin.js'
  const arg = process.argv[1]
  if (typeof arg === 'string' && arg.endsWith(suffix)) return arg.slice(0, -suffix.length)
  return undefined
}

const root = process.env.DSH_CHECKOUT ?? rootFromArgv()
if (root === undefined || root === '') {
  die(
    'mock-llm: DSH_CHECKOUT não definido e a raiz do DSH não pôde ser deduzida de process.argv[1]',
    'exporte DSH_CHECKOUT=<checkout buildado> (ou rode via scripts/e2e.mjs, que o exporta)',
  )
}

const requireFromCli = createRequire(join(root, 'apps', 'cli', 'package.json'))
let LlmAdapter
let ReasoningEffortId
let ToolCallId
try {
  const llm = await import(pathToFileURL(requireFromCli.resolve('@deepseek-ai/dsh-llm')).href)
  ;({ LlmAdapter, ReasoningEffortId, ToolCallId } = llm)
} catch (error) {
  die(
    `mock-llm: não foi possível importar @deepseek-ai/dsh-llm do checkout ${root} (${String(error)})`,
    'confira se o checkout do DSH está instalado/buildado (pnpm install && pnpm run build)',
  )
}

/** Reasoning effort único do modelo falso (o catálogo exige um ladder). */
const OFF = ReasoningEffortId('off')

/** Nome estável do provider/modelo falso (o overlay aponta para ele). */
const PROVIDER = 'e2e-mock'
const MODEL = 'e2e-mock'

/** Uso EXATO que o E3 exige: hit-ratio = 160 / (40+160+0) = 0,8. */
const SIDE_USAGE = Object.freeze({ inputTokens: 40, cacheReadTokens: 160, cacheWriteTokens: 0, outputTokens: 6 })

/** Sentinelas do turno do PAI (o modo enviado ao probe). */
const PARENT_SENTINELS = Object.freeze({
  E2E_BTW_ASK: 'ask',
  E2E_BTW_ABORT: 'abort',
  E2E_BTW_SKIP: 'skip',
  E2E_BTW_429: 'ask',
})

/** Prefixo da pergunta enquadrada pelo construtor do plugin (`E2E_Q: q`). */
const QUESTION_PREFIX = 'E2E_Q: '

const SENTINEL_RE = /E2E_BTW_(ASK|ABORT|SKIP|429)/

// --- utilidades --------------------------------------------------------------

/** Log opcional de pedidos (JSONL) quando `E2E_MOCK_LOG` está setado; nunca derruba. */
function logEvent(event) {
  const path = process.env.E2E_MOCK_LOG
  if (path === undefined || path === '') return
  try {
    appendFileSync(path, `${JSON.stringify(event)}\n`)
  } catch {
    /* evidência acessória: um disco cheio não pode derrubar o teste */
  }
}

/** Textos de um content (string ou array de blocos) — nunca lança. */
function blockTexts(content) {
  if (typeof content === 'string') return [content]
  if (!Array.isArray(content)) return []
  const texts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      texts.push(block.text)
    }
  }
  return texts
}

/** Última mensagem da lista (ou undefined). */
function lastMessageOf(messages) {
  return Array.isArray(messages) && messages.length > 0 ? messages[messages.length - 1] : undefined
}

/** Texto concatenado do último `user` (a fonte da sentinela). */
function lastUserTextOf(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message !== null && typeof message === 'object' && message.role === 'user') {
      return blockTexts(message.content).join('\n')
    }
  }
  return ''
}

/** Texto concatenado de TODOS os `user` (a história herdada inclui a sentinela do pai). */
function allUserTextOf(messages) {
  const texts = []
  for (const message of messages) {
    if (message !== null && typeof message === 'object' && message.role === 'user') {
      texts.push(...blockTexts(message.content))
    }
  }
  return texts.join('\n')
}

/** Remove tags de enquadramento (`<system-reminder>…`) e normaliza espaços. */
function cleanText(text) {
  return String(text)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Espera abortável: resolve no prazo ou quando o signal aborta. */
function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted === true) {
      resolve()
      return
    }
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    signal?.addEventListener('abort', done, { once: true })
  })
}

/** Divide `text` em exatamente `count` pedaços (possivelmente vazios). */
function splitEven(text, count) {
  const pieces = []
  let start = 0
  for (let index = 0; index < count; index += 1) {
    const size = Math.floor((text.length - start) / (count - index))
    pieces.push(text.slice(start, start + size))
    start += size
  }
  return pieces
}

// --- emissores de chunks -----------------------------------------------------

/** Texto normal: block-start/text-delta/block-end + usage + finish stop. */
async function* say(ctx, text, usage = { inputTokens: 10, outputTokens: 5 }) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'usage', usage }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

/** Uma chamada de ferramenta (bloco 0) e finish tool-calls. */
async function* callTool(ctx, name, args) {
  const id = ToolCallId(`e2e-${name}-${ctx.n}`)
  const json = JSON.stringify(args)
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: json }
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: json } }
  yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

/** Término de erro determinístico (nunca "sarado" por retry). */
async function* finishError(code, status, message) {
  yield { type: 'finish', reason: { kind: 'error', failure: { code, status, message } } }
}

/** Término abortado (o harness normaliza; o adaptador já entrega o motivo). */
async function* finishAborted() {
  yield { type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'request aborted by the caller (e2e)' } } }
}

// --- comportamentos ----------------------------------------------------------

/**
 * Passo 2 do turno do pai: a última mensagem é o resultado da ferramenta
 * `btw_probe_ask`; responde com o texto dele para o `final` carregar o relatório.
 */
async function* echoToolResult(ctx, toolText) {
  yield* say(ctx, toolText || 'E2E_BTW_REPORT {"missing":true}')
}

/** Resposta lateral normal: `E2E_BTW_ANSWER: <q>` em 3 deltas + usage exato. */
async function* sideAnswer(ctx, question, abortMode) {
  const answer = `E2E_BTW_ANSWER: ${question}`
  yield { type: 'block-start', index: 0, blockType: 'text' }
  const pieces = splitEven(answer, 3)
  for (let index = 0; index < pieces.length; index += 1) {
    if (abortMode && index > 0) await sleep(50, ctx.signal)
    if (ctx.signal?.aborted === true) return yield* finishAborted()
    yield { type: 'text-delta', index: 0, text: pieces[index] }
  }
  yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
  yield { type: 'usage', usage: { ...SIDE_USAGE } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

/** Escolhe o comportamento do pedido a partir do propósito e do texto. */
function behaviorFor(ctx) {
  if (ctx.purpose === null) {
    const last = lastMessageOf(ctx.options.messages ?? [])
    if (last !== undefined && typeof last === 'object' && last.role === 'tool') {
      // Passo 2: ecoa o resultado da ferramenta SEM normalizar (o relatório é JSON).
      return () => echoToolResult(ctx, blockTexts(last.content).join('\n'))
    }
    const lastUser = lastUserTextOf(ctx.options.messages ?? [])
    const match = lastUser.match(SENTINEL_RE)
    if (match === null) return () => say(ctx, 'E2E_TURN_DONE')
    const sentinel = match[0]
    const after = lastUser.slice((match.index ?? 0) + sentinel.length)
    const question = cleanText(after)
    const mode = PARENT_SENTINELS[sentinel] ?? 'ask'
    const hasTool = (ctx.options.tools ?? []).some((tool) => tool.name === 'btw_probe_ask')
    if (!hasTool) return () => say(ctx, 'E2E-NO-TOOL:btw_probe_ask')
    return () => callTool(ctx, 'btw_probe_ask', { question, mode })
  }
  if (ctx.purpose === 'btw') {
    const lastUser = lastUserTextOf(ctx.options.messages ?? [])
    const history = allUserTextOf(ctx.options.messages ?? [])
    if (lastUser.includes('E2E_BTW_429')) {
      return () => finishError('RATE_LIMIT', 429, 'e2e rate limit')
    }
    const question = (lastUser.match(/E2E_Q: ([^\n<]*)/)?.[1] ?? '').replace(/\s+/g, ' ').trim()
    const abortMode = history.includes('E2E_BTW_ABORT')
    return () => sideAnswer(ctx, question, abortMode)
  }
  return () => say(ctx, 'E2E-AUX')
}

/** Registra o pedido (evidência de propósito/rota; nunca chamado com segredo). */
function logRequest(ctx) {
  const messages = ctx.options.messages ?? []
  logEvent({
    event: 'request',
    n: ctx.n,
    at: Date.now(),
    provider: ctx.options.provider ?? null,
    model: ctx.options.model ?? null,
    purpose: ctx.purpose,
    hasSessionId: ctx.options.sessionId !== undefined,
    toolCount: Array.isArray(ctx.options.tools) ? ctx.options.tools.length : 0,
    toolNames: Array.isArray(ctx.options.tools) ? ctx.options.tools.map((tool) => tool.name) : [],
    lastRole: lastMessageOf(messages)?.role ?? null,
    lastUserText: cleanText(lastUserTextOf(messages)).slice(0, 240),
  })
}

/** O adaptador falso: mesmo `LlmAdapter` do harness, nenhum provedor real. */
class E2eAdapter extends LlmAdapter {
  constructor() {
    super()
    this.requests = 0
  }

  async listModels(provider) {
    return [{ provider, id: MODEL, name: 'E2E mock (F4-05)', inputModalities: ['text'] }]
  }

  async resolveModel(provider, model) {
    return {
      provider,
      id: model,
      name: model,
      context: { contextWindow: 200000 },
      reasoning: { efforts: [{ id: OFF, name: 'Off' }], defaultEffort: OFF },
    }
  }

  async *stream(options) {
    const n = (this.requests += 1)
    const purpose = typeof options.purpose === 'string' && options.purpose !== '' ? options.purpose : null
    const ctx = { n, purpose, options, signal: options.signal }
    logRequest(ctx)
    yield* behaviorFor(ctx)()
  }
}

/** Nome do plugin-row (aparece no `--dump-config`). */
export const name = 'dsh-btw-e2e-mock-llm'

/** O adaptador depende do serviço `llm` para registrar o provider falso. */
export const inject = ['llm']

/**
 * Registra `e2e-mock` no runtime do DSH (keyless: nenhuma chave é lida).
 * @param {import('@deepseek-ai/cordis').Context} ctx - contexto do plugin Host.
 */
export function apply(ctx) {
  ctx.llm.registerAdapter([PROVIDER], new E2eAdapter())
}
