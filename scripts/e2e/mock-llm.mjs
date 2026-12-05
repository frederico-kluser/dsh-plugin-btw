/**
 * scripts/e2e/mock-llm.mjs — o provider falso `e2e-mock` do E2E do dsh-plugin-btw.
 *
 * Plugin Host do DSH carregado por caminho (`name: '<abs>/scripts/e2e/mock-llm.mjs'`
 * no cordis.patch.yml do perfil descartável): keyless, determinístico e roteirizável
 * por sentinelas `E2E_*` no último user message. Não fala com nenhum provedor, não
 * lê chave de API e serve aos testes offline (G8).
 *
 * Este arquivo NÃO é executado sozinho: o DSH o importa como plugin
 * (`name` + `inject` + `apply`) e `scripts/e2e/mock-selftest.mjs` o importa para
 * exercitar o adaptador sem servidor nem browser.
 *
 * Raiz do DSH: `process.env.DSH_CHECKOUT`, senão deduzida de `process.argv[1]`
 * quando termina em `/apps/cli/lib/bin.js`; senão Erro. `LlmAdapter`,
 * `ReasoningEffortId` e `ToolCallId` vêm do CHECKOUT (o mesmo módulo do harness):
 * nunca instale @deepseek-ai/* neste repo.
 *
 * Sentinelas (tabela BEHAVIORS = { parent, side, common } de geradores
 * `async function* (ctx)`; as tarefas vizinhas acrescentam chaves sem editar a lógica):
 *   parent (purpose ausente)
 *     padrão .................. texto PARENT-OK
 *     E2E_PARENT_SLEEP ........ tool-call bash {sleep 12}; após resultado: PARENT-FINISHED
 *     E2E_PARENT_ASK .......... tool-call ask_user_question; após resultado: PARENT-ASK-DONE
 *     E2E_PARENT_EDIT ......... tool-call write {e2e-note.txt, E2E-EDIT-OK} com 30
 *                               tool-call-delta a 300 ms (passo ABERTO longo; após o
 *                               resultado: PARENT-FINISHED) — fase `parent-edit` F2-09
 *     (ferramenta ausente de options.tools ⇒ texto E2E-NO-TOOL:<nome>)
 *   side (purpose === 'btw')
 *     padrão .................. bloco reasoning (3 deltas) + BTW-ANSWER-<n> em 5 deltas
 *                               a 40 ms + usage {inputTokens:40, cacheReadTokens:900,
 *                               cacheWriteTokens:0, outputTokens:60} + finish stop
 *     E2E_SLOW ................ 60 deltas a 250 ms, abortável
 *     E2E_TOOL ................ tool-call bash {touch BTW_TOOL_RAN.marker} + finish tool-calls
 *     E2E_SIDE_MD ............. raciocínio BTW-REASONING-1 + texto
 *                               `MD-ANSWER **BOLD_MD** `code_MD`` (F5-02: o Markdown
 *                               bruto difere do texto renderizado — oráculo da cópia)
 *     E2E_SIDE_PROBE .......... texto `PROBE last=<bool> earlier=<bool>` para o 1.º
 *                               token `E2E_Q_[A-Z0-9_]+` que aparece em ALGUMA
 *                               mensagem do pedido (F5-02/R7: a troca anterior só
 *                               pode existir no SUFIXO, nunca no prefixo)
 *     E2E_SIDE_PAYLOAD <id> ... lê `BTW_E2E_PAYLOADS` NO MOMENTO DO PEDIDO e devolve
 *                               o `md` do payload `<id>` como raciocínio E como texto
 *                               (id desconhecido ⇒ texto `E2E-NO-PAYLOAD:<id>`);
 *                               é o corpus XSS de `test/fixtures/security/`,
 *                               mesclado pelo runner da suíte (F5-02/N5)
 *   comuns (qualquer propósito)
 *     E2E_HANG ................ abre um bloco de texto e espera o abort
 *     E2E_ERR429/E2E_ERR503 ... falham UMA vez por (propósito + sentinela + sha do texto)
 *                               e depois respondem normal
 *     E2E_ERR503_ALWAYS ....... falha sempre (SERVER 503)
 *     E2E_ERR401 .............. falha sempre (AUTH 401)
 *   propósito auxiliar (título etc.) ⇒ texto E2E-AUX
 *
 * Roteiro de demonstração (prints e GIF do README, `scripts/demo/`): com
 * `BTW_E2E_DEMO=<arquivo.json>` — lido NO MOMENTO do pedido, como
 * `BTW_E2E_PAYLOADS` — um pedido SEM sentinela conhecida é respondido pelo
 * roteiro, casado pelo TEXTO da mensagem (a tela não mostra sentinela nenhuma).
 * Sem a variável, ou com arquivo ausente/inválido, nada muda; uma sentinela
 * `E2E_*` conhecida sempre vence o roteiro. Formato:
 *   { modelName?, aux?, pace?: { chunkChars, chunkMs, reasoningMs },
 *     parent?: [{ match, steps: [{ reasoning?, text?, tool?: { name, arguments }, usage? }] }],
 *     side?: [{ match, reasoning?, answer?, tool?: { name, arguments }, usage? }] }
 *   - `match` é uma regex casada sem caixa; vale a PRIMEIRA entrada que casa;
 *   - pai: casa com a última mensagem REAL do usuário (sem `<system-reminder>`);
 *     o passo é o nº de resultados de ferramenta depois dela e, acabados os
 *     passos, o último texto se repete sem ferramenta;
 *   - lateral: casa só com o conteúdo de `<side-question>…</side-question>` (o
 *     follow-up leva as trocas anteriores no sufixo); `tool` vira a tentativa de
 *     ferramenta que o cartão mostra como "precisa de ferramentas";
 *   - `aux` responde todo pedido auxiliar (título da sessão); `modelName` é o
 *     nome do modelo no seletor.
 *
 * Log de pedidos (só quando `E2E_MOCK_LOG` está setado; 1 linha JSON por evento via
 * appendFileSync; SEMPRE `event` e `at`): `request` (campos abaixo), `first-chunk`,
 * `aborted` (quando options.signal aborta) e `finished` (em finally) com
 * finish stop|tool-calls|error|aborted. O `request` carrega `messageShas` (12 hex de
 * sha256 de cada JSON.stringify(message)) — é a prova byte-a-byte de prefixo entre o
 * pedido pai e o pedido lateral.
 *
 * Formato dos chunks: `StreamChunk` de packages/llm/llm/src/types.ts — block-start/
 * text-delta/reasoning-delta/tool-call-delta/block-end/usage/finish, e o término leva
 * `reason` ({kind:'stop'} | {kind:'tool-calls'} | {kind:'error'|'aborted', failure}).
 */
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Erro do mock: formato obrigatório do projeto e exit 3 (ambiente). */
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
    'exporte DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness (ou rode via scripts/e2e/setup-isolated-home.sh)',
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

/** Reasoning effort único do modelo falso (o DSH exige um ladder no catálogo do GUI). */
const OFF = ReasoningEffortId('off')

// --- utilidades --------------------------------------------------------------
const now = () => Date.now()

const sha12 = (value) => createHash('sha256').update(value).digest('hex').slice(0, 12)

const collapse = (text) => String(text).replace(/\s+/g, ' ').trim()

/** Log de pedidos em JSONL: só quando E2E_MOCK_LOG está setado, nunca derruba o modelo. */
function logEvent(event) {
  const path = process.env.E2E_MOCK_LOG
  if (path === undefined || path === '') return
  try {
    appendFileSync(path, JSON.stringify(event) + '\n')
  } catch {
    /* o log é evidência acessória: um disco cheio não pode derrubar o teste */
  }
}

/** Textos de um content (string ou array de blocos) — nunca lança. */
function blockTexts(content) {
  if (typeof content === 'string') return [content]
  if (!Array.isArray(content)) return []
  const texts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') texts.push(block.text)
  }
  return texts
}

/** Texto concatenado de todas as mensagens de um papel. */
function roleTexts(messages, role) {
  const texts = []
  for (const message of messages) {
    if (message !== null && typeof message === 'object' && message.role === role) texts.push(...blockTexts(message.content))
  }
  return texts.join('\n')
}

/** Texto do ÚLTIMO user message (a fonte da sentinela). */
function lastUserTextOf(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message !== null && typeof message === 'object' && message.role === 'user') return blockTexts(message.content).join('\n')
  }
  return ''
}

/**
 * Texto de TODAS as mensagens, na ordem em que o pedido as carrega.
 * @param {{ role?: unknown, content?: unknown }[]} messages - mensagens do pedido.
 * @returns {string[]} um texto por mensagem (vazio quando não há texto).
 */
function allMessageTexts(messages) {
  return (Array.isArray(messages) ? messages : []).map((message) =>
    message !== null && typeof message === 'object' ? blockTexts(message.content).join('\n') : '')
}

/** Primeiro token `E2E_Q_<fase><n>` de TODAS as mensagens (head → cauda). */
function firstQuestionToken(messages) {
  const texts = allMessageTexts(messages)
  for (let index = 0; index < texts.length; index += 1) {
    const match = texts[index].match(/E2E_Q_[A-Z0-9_]+/)
    if (match !== null) return { token: match[0], index, lastIndex: texts.length - 1 }
  }
  return undefined
}

/**
 * Id do payload de `E2E_SIDE_PAYLOAD <id>` no último user message.
 * @param {string} text - último user message.
 * @returns {string | undefined} o id (`xss-script-01`, …), ou `undefined`.
 */
function payloadIdOf(text) {
  const match = String(text).match(/E2E_SIDE_PAYLOAD\s+([A-Za-z0-9._-]+)/)
  return match === null ? undefined : match[1]
}

/**
 * Lê o corpus mesclado de `BTW_E2E_PAYLOADS` no INSTANTE do pedido (o arquivo é
 * criado pelo runner antes do servidor subir; nunca na importação do módulo).
 * @param {string} id - id do payload.
 * @returns {string | undefined} o `md` da entrada, ou `undefined`.
 */
function payloadMarkdown(id) {
  const file = process.env.BTW_E2E_PAYLOADS
  if (id === undefined || file === undefined || file === '') return undefined
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    const entries = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.entries) ? parsed.entries : []
    const entry = entries.find((candidate) => candidate !== null && typeof candidate === 'object' && candidate.id === id)
    return entry !== undefined && typeof entry.md === 'string' ? entry.md : undefined
  } catch {
    return undefined
  }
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

/** Divide `text` em exatamente `count` pedaços não vazios (para os 5 deltas do lateral). */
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
const REASONING_1 = 'BTW-REASONING-1'
const REASONING_2 = 'BTW-REASONING-2'
const REASONING_3 = 'BTW-REASONING-3'

/** Fim de conversa normal com um texto de um bloco (bloco 0). */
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

/** Término abortado (o harness normaliza, mas o adaptador já entrega o motivo certo). */
async function* abortedFinish(ctx) {
  yield { type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'request aborted by the caller (e2e)' } } }
}

/** Chave da falha "uma vez por vez": propósito + sentinela + sha do texto. */
function onceKey(ctx) {
  return `${ctx.purpose ?? 'parent'}|${ctx.sentinel ?? 'none'}|${sha12(lastUserTextOf(ctx.options.messages ?? []))}`
}

/** Falha UMA vez por chave; depois não emite nada e o default do propósito responde. */
async function* errorOnce(ctx, code, status, message) {
  const key = onceKey(ctx)
  if (ctx.state.failedOnce.has(key)) return
  ctx.state.failedOnce.add(key)
  yield { type: 'finish', reason: { kind: 'error', failure: { code, status, message, providerRetryAfterMs: 50 } } }
}

/** Falha sempre (erro de provedor que não deve ser mascarado). */
async function* errorAlways(ctx, code, status, message) {
  yield { type: 'finish', reason: { kind: 'error', failure: { code, status, message, providerRetryAfterMs: 50 } } }
}

/** Default do pai: o texto que o E2E keyless espera. */
async function* parentDefault(ctx) {
  yield* say(ctx, 'PARENT-OK')
}

/** Default do lateral: raciocínio + resposta + usage com cacheReadTokens (prova de uso). */
async function* sideDefault(ctx) {
  const answer = `BTW-ANSWER-${ctx.n}`
  yield { type: 'block-start', index: 0, blockType: 'reasoning' }
  for (const reason of [REASONING_1, REASONING_2, REASONING_3]) {
    if (ctx.signal?.aborted === true) return yield* abortedFinish(ctx)
    yield { type: 'reasoning-delta', index: 0, text: reason }
  }
  yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: `${REASONING_1}\n${REASONING_2}\n${REASONING_3}` } }
  yield { type: 'block-start', index: 1, blockType: 'text' }
  const pieces = splitEven(answer, 5)
  for (let index = 0; index < pieces.length; index += 1) {
    if (index > 0) await sleep(40, ctx.signal)
    if (ctx.signal?.aborted === true) return yield* abortedFinish(ctx)
    yield { type: 'text-delta', index: 1, text: pieces[index] }
  }
  yield { type: 'block-end', index: 1, block: { type: 'text', text: answer } }
  yield { type: 'usage', usage: { inputTokens: 40, cacheReadTokens: 900, cacheWriteTokens: 0, outputTokens: 60 } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

/** Default do propósito auxiliar (título de sessão etc.): não interferir. */
async function* auxDefault(ctx) {
  yield* say(ctx, 'E2E-AUX')
}

// --- tabela de comportamentos ------------------------------------------------
// Acrescentar uma sentinela = acrescentar uma chave aqui (as tarefas vizinhas fazem
// isso sem editar a lógica de stream/streamChunks).
export const BEHAVIORS = {
  parent: {
    'E2E_PARENT_SLEEP': async function* (ctx) {
      const messages = ctx.options.messages ?? []
      const last = messages[messages.length - 1]
      if (last !== null && typeof last === 'object' && last.role === 'tool') return yield* say(ctx, 'PARENT-FINISHED')
      const hasBash = (ctx.options.tools ?? []).some((tool) => tool.name === 'bash')
      if (!hasBash) return yield* say(ctx, 'E2E-NO-TOOL:bash')
      yield* callTool(ctx, 'bash', { command: 'sleep 12', description: 'E2E sleep' })
    },
    'E2E_PARENT_ASK': async function* (ctx) {
      const messages = ctx.options.messages ?? []
      const last = messages[messages.length - 1]
      if (last !== null && typeof last === 'object' && last.role === 'tool') return yield* say(ctx, 'PARENT-ASK-DONE')
      const hasAsk = (ctx.options.tools ?? []).some((tool) => tool.name === 'ask_user_question')
      if (!hasAsk) return yield* say(ctx, 'E2E-NO-TOOL:ask_user_question')
      yield* callTool(ctx, 'ask_user_question', {
        questions: [{ id: 'q1', question: 'E2E: continuar?', options: [{ label: 'Sim' }, { label: 'Não' }] }],
      })
    },
    /**
     * F2-09 (`parent-edit`): passo 1 do pai com uma chamada `write` FRAGMENTADA
     * em 30 `tool-call-delta` a 300 ms (≈ 8,7 s de passo aberto, a janela em que
     * o `/btw` tem de responder antes do fim do turno). A ferramenta executa
     * DEPOIS do stream (o DSH só executa com o bloco fechado) e grava
     * `e2e-note.txt` no `cwd` do servidor (`$E2E_WS`); após o `tool/result` a
     * fase espera `PARENT-FINISHED`.
     */
    'E2E_PARENT_EDIT': async function* (ctx) {
      const messages = ctx.options.messages ?? []
      const last = messages[messages.length - 1]
      if (last !== null && typeof last === 'object' && last.role === 'tool') return yield* say(ctx, 'PARENT-FINISHED')
      const hasWrite = (ctx.options.tools ?? []).some((tool) => tool.name === 'write')
      if (!hasWrite) return yield* say(ctx, 'E2E-NO-TOOL:write')
      const id = ToolCallId(`e2e-write-${ctx.n}`)
      const args = JSON.stringify({ file_path: 'e2e-note.txt', content: 'E2E-EDIT-OK\n' })
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      const pieces = splitEven(args, 30)
      for (let index = 0; index < pieces.length; index += 1) {
        if (index > 0) await sleep(300, ctx.signal)
        if (ctx.signal?.aborted === true) return yield* abortedFinish(ctx)
        yield {
          type: 'tool-call-delta',
          index: 0,
          id,
          ...(index === 0 ? { name: 'write' } : {}),
          argumentsDelta: pieces[index],
        }
      }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'write', arguments: args } }
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    },
  },
  side: {
    'E2E_SLOW': async function* (ctx) {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      let text = ''
      for (let index = 0; index < 60; index += 1) {
        if (index > 0) await sleep(250, ctx.signal)
        if (ctx.signal?.aborted === true) return yield* abortedFinish(ctx)
        const delta = `SLOW-${index} `
        text += delta
        yield { type: 'text-delta', index: 0, text: delta }
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 60 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
    'E2E_TOOL': async function* (ctx) {
      yield* callTool(ctx, 'bash', { command: 'touch BTW_TOOL_RAN.marker', description: 'E2E marker' })
    },
    /**
     * F5-02 (`keys`): Markdown que distingue o texto BRUTO (`**BOLD_MD**`) do
     * texto RENDERIZADO (`<strong>BOLD_MD</strong>`); a cópia (`c`) leva o
     * Markdown bruto e o DOM mostra o negrito.
     */
    'E2E_SIDE_MD': async function* (ctx) {
      const answer = 'MD-ANSWER **BOLD_MD** `code_MD`'
      yield { type: 'block-start', index: 0, blockType: 'reasoning' }
      yield { type: 'reasoning-delta', index: 0, text: REASONING_1 }
      yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: REASONING_1 } }
      yield { type: 'block-start', index: 1, blockType: 'text' }
      for (const piece of splitEven(answer, 5)) {
        if (ctx.signal?.aborted === true) return yield* abortedFinish(ctx)
        yield { type: 'text-delta', index: 1, text: piece }
        await sleep(40, ctx.signal)
      }
      yield { type: 'block-end', index: 1, block: { type: 'text', text: answer } }
      yield { type: 'usage', usage: { inputTokens: 40, cacheReadTokens: 900, cacheWriteTokens: 0, outputTokens: 60 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
    /**
     * F5-02 (`followup`): relata onde o 1.º token `E2E_Q_*` do pedido aparece —
     * `last=true earlier=false` prova que a troca anterior só entrou no SUFIXO
     * (nunca no prefixo cache-safe).
     */
    'E2E_SIDE_PROBE': async function* (ctx) {
      const found = firstQuestionToken(ctx.options.messages ?? [])
      const last = found !== undefined && found.index === found.lastIndex
      const earlier = found !== undefined && found.index < found.lastIndex
      yield* say(ctx, `PROBE last=${last} earlier=${earlier}`)
    },
    /** F5-02 (`xss-corpus`): devolve o `md` de um corpus mesclado no DOM real. */
    'E2E_SIDE_PAYLOAD': async function* (ctx) {
      const id = payloadIdOf(lastUserTextOf(ctx.options.messages ?? []))
      const md = payloadMarkdown(id)
      if (md === undefined) return yield* say(ctx, `E2E-NO-PAYLOAD:${id ?? '<none>'}`)
      yield { type: 'block-start', index: 0, blockType: 'reasoning' }
      yield { type: 'reasoning-delta', index: 0, text: md }
      yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: md } }
      yield { type: 'block-start', index: 1, blockType: 'text' }
      yield { type: 'text-delta', index: 1, text: md }
      yield { type: 'block-end', index: 1, block: { type: 'text', text: md } }
      yield { type: 'usage', usage: { inputTokens: 40, cacheReadTokens: 900, cacheWriteTokens: 0, outputTokens: 60 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  },
  common: {
    'E2E_HANG': async function* (ctx) {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'HANGING' }
      const deadline = now() + 120000
      while (ctx.signal?.aborted !== true && now() < deadline) await sleep(100, ctx.signal)
      yield* abortedFinish()
    },
    'E2E_ERR429': (ctx) => errorOnce(ctx, 'RATE_LIMIT', 429, 'rate limited (e2e)'),
    'E2E_ERR503': (ctx) => errorOnce(ctx, 'SERVER', 503, 'service unavailable (e2e)'),
    'E2E_ERR503_ALWAYS': (ctx) => errorAlways(ctx, 'SERVER', 503, 'service unavailable (e2e)'),
    'E2E_ERR401': (ctx) => errorAlways(ctx, 'AUTH', 401, 'unauthorized (e2e)'),
  },
}

/** Grupo de propósito: ausente = pai, 'btw' = lateral, qualquer outro = auxiliar. */
function purposeGroupOf(purpose) {
  if (purpose === null) return 'parent'
  if (purpose === 'btw') return 'side'
  return 'aux'
}

/** Últimas sentinelas conhecidas NAQUELE propósito (tabela específica + comuns). */
function sentinelOf(text, group) {
  const matches = text.match(/E2E_[A-Z0-9_]+/g)
  if (matches === null) return null
  const known = new Set(Object.keys(BEHAVIORS.common))
  if (group === 'parent' || group === 'side') for (const key of Object.keys(BEHAVIORS[group])) known.add(key)
  for (let index = matches.length - 1; index >= 0; index -= 1) if (known.has(matches[index])) return matches[index]
  return null
}

/** Escolhe a sentinela: específica do propósito primeiro, comuns depois. */
function selectBehavior(ctx) {
  if (ctx.group === 'parent' || ctx.group === 'side') {
    const specific = ctx.sentinel === null ? undefined : BEHAVIORS[ctx.group][ctx.sentinel]
    if (specific !== undefined) return specific
  }
  return ctx.sentinel === null ? undefined : BEHAVIORS.common[ctx.sentinel]
}

/** Executa a sentinela ou o default do propósito (sentinela que não emite ⇒ default). */
async function* runBehavior(ctx) {
  const behavior = selectBehavior(ctx)
  if (behavior !== undefined) {
    let yielded = false
    for await (const chunk of behavior(ctx)) {
      yielded = true
      yield chunk
    }
    if (yielded) return
  }
  if (ctx.group === 'parent') yield* parentDefault(ctx)
  else if (ctx.group === 'side') yield* sideDefault(ctx)
  else yield* auxDefault(ctx)
}

// --- roteiro de demonstração (README/GIF) ------------------------------------

/** Ritmo padrão do roteiro: ~4 caracteres por delta, como um modelo real. */
const DEMO_PACE = Object.freeze({ chunkChars: 4, chunkMs: 28, reasoningMs: 14 })

/**
 * Roteiro de `BTW_E2E_DEMO`, lido a cada pedido (o arquivo pode mudar entre
 * execuções sem reiniciar o servidor).
 * @returns {object | undefined} o roteiro, ou `undefined` sem variável/arquivo válido.
 */
function demoScript() {
  const file = process.env.BTW_E2E_DEMO
  if (file === undefined || file === '') return undefined
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Ritmo do roteiro com os padrões preenchidos (números positivos apenas). */
function demoPace(script) {
  const pace = script.pace !== null && typeof script.pace === 'object' ? script.pace : {}
  const pick = (key) => (Number.isFinite(pace[key]) && pace[key] > 0 ? pace[key] : DEMO_PACE[key])
  return { chunkChars: Math.max(1, Math.floor(pick('chunkChars'))), chunkMs: pick('chunkMs'), reasoningMs: pick('reasoningMs') }
}

/** Primeira entrada cujo `match` (regex sem caixa) casa com `text`. */
function firstDemoEntry(entries, text) {
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (entry === null || typeof entry !== 'object' || typeof entry.match !== 'string') continue
    try {
      if (new RegExp(entry.match, 'i').test(text)) return entry
    } catch {
      /* regex inválida no roteiro: a entrada não casa */
    }
  }
  return undefined
}

/** Texto de uma mensagem sem os blocos `<system-reminder>` que o DSH acrescenta. */
function withoutReminders(message) {
  return blockTexts(message.content).join('\n').replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
}

/** Índice da última mensagem REAL do usuário (com texto além dos lembretes do DSH). */
function realUserIndex(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message !== null && typeof message === 'object' && message.role === 'user' && withoutReminders(message) !== '') return index
  }
  return -1
}

/** Conteúdo do ÚLTIMO `<side-question>…</side-question>` do pedido lateral. */
function sideQuestionOf(text) {
  // A ÚLTIMA abertura: o preâmbulo cita `<side-question>` na regra 5, e um
  // casamento a partir dali engoliria as trocas anteriores até a pergunta.
  const source = String(text)
  const start = source.lastIndexOf('<side-question>')
  if (start === -1) return source
  const body = source.slice(start + '<side-question>'.length)
  const end = body.indexOf('</side-question>')
  return (end === -1 ? body : body.slice(0, end)).trim()
}

/**
 * Emite `text` como um bloco em deltas de `pace.chunkChars` pontos de código.
 * @returns {AsyncGenerator<object, boolean>} `false` quando o pedido foi abortado.
 */
async function* demoBlock(ctx, index, blockType, text, pace) {
  const points = Array.from(text)
  const delay = blockType === 'reasoning' ? pace.reasoningMs : pace.chunkMs
  yield { type: 'block-start', index, blockType }
  for (let start = 0; start < points.length; start += pace.chunkChars) {
    if (start > 0) await sleep(delay, ctx.signal)
    if (ctx.signal?.aborted === true) return false
    yield { type: blockType === 'reasoning' ? 'reasoning-delta' : 'text-delta', index, text: points.slice(start, start + pace.chunkChars).join('') }
  }
  yield { type: 'block-end', index, block: { type: blockType, text } }
  return true
}

/**
 * Um passo do roteiro: raciocínio, texto e, opcionalmente, UMA chamada de
 * ferramenta (finish `tool-calls`); sem ferramenta termina em `stop`.
 */
async function* demoStep(ctx, step, pace, fallbackUsage) {
  const tool = step.tool !== null && typeof step.tool === 'object' && typeof step.tool.name === 'string' ? step.tool : undefined
  if (tool !== undefined && ctx.group === 'parent' && !(ctx.options.tools ?? []).some((candidate) => candidate.name === tool.name)) {
    return yield* say(ctx, `E2E-NO-TOOL:${tool.name}`)
  }
  let index = 0
  for (const [blockType, text] of [['reasoning', step.reasoning], ['text', step.text ?? step.answer]]) {
    if (typeof text !== 'string' || text === '') continue
    if (!(yield* demoBlock(ctx, index, blockType, text, pace))) return yield* abortedFinish(ctx)
    index += 1
  }
  const usage = step.usage !== null && typeof step.usage === 'object' ? step.usage : fallbackUsage
  if (tool !== undefined) {
    const id = ToolCallId(`demo-${tool.name}-${ctx.n}`)
    const json = JSON.stringify(tool.arguments ?? {})
    yield { type: 'block-start', index, blockType: 'tool-call' }
    yield { type: 'tool-call-delta', index, id, name: tool.name, argumentsDelta: json }
    yield { type: 'block-end', index, block: { type: 'tool-call', id, name: tool.name, arguments: json } }
    yield { type: 'usage', usage }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
    return
  }
  yield { type: 'usage', usage }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

/**
 * Resposta do roteiro para o pedido, ou nada quando ele não se aplica (então
 * vale o comportamento normal). Só roda sem sentinela conhecida.
 */
async function* demoBehavior(ctx, script) {
  const pace = demoPace(script)
  if (ctx.group === 'side') {
    const entry = firstDemoEntry(script.side, sideQuestionOf(ctx.text))
    if (entry === undefined) return
    yield* demoStep(ctx, entry, pace, { inputTokens: 420, cacheReadTokens: 21800, cacheWriteTokens: 0, outputTokens: 150 })
    return
  }
  if (ctx.group === 'parent') {
    const messages = ctx.options.messages ?? []
    const userIndex = realUserIndex(messages)
    if (userIndex < 0) return
    const entry = firstDemoEntry(script.parent, withoutReminders(messages[userIndex]))
    const steps = entry !== undefined && Array.isArray(entry.steps) ? entry.steps.filter((step) => step !== null && typeof step === 'object') : []
    if (steps.length === 0) return
    const done = messages.slice(userIndex + 1).filter((message) => message !== null && typeof message === 'object' && message.role === 'tool').length
    const usage = { inputTokens: 1450, cacheReadTokens: 21600, cacheWriteTokens: 0, outputTokens: 220 }
    if (done >= steps.length) {
      const last = steps[steps.length - 1]
      yield* demoStep(ctx, { reasoning: undefined, text: last.text ?? 'PARENT-OK', usage: last.usage }, pace, usage)
      return
    }
    yield* demoStep(ctx, steps[done], pace, usage)
    return
  }
  if (typeof script.aux === 'string' && script.aux !== '') yield* say(ctx, script.aux)
}

/** Roteiro de demonstração quando ligado e aplicável; senão o comportamento normal. */
async function* runWithDemo(ctx) {
  const script = ctx.sentinel === null ? demoScript() : undefined
  if (script !== undefined) {
    let yielded = false
    for await (const chunk of demoBehavior(ctx, script)) {
      yielded = true
      yield chunk
    }
    if (yielded) return
  }
  yield* runBehavior(ctx)
}

/** Customize `request` line: tudo o que o teste precisa provar sobre o pedido. */
function logRequest(n, options, purpose, group, sentinel, messages, lastUserText) {
  const tools = options.tools ?? []
  const last = messages[messages.length - 1]
  logEvent({
    event: 'request',
    n,
    at: now(),
    provider: options.provider ?? null,
    model: options.model ?? null,
    purpose,
    hasSessionId: options.sessionId !== undefined,
    reasoningEffort: options.reasoningEffort ?? null,
    maxTokens: options.maxTokens ?? null,
    toolCount: tools.length,
    toolsSha: sha12(JSON.stringify(tools)),
    hasSystem: typeof options.system === 'string' && options.system.length > 0,
    messageCount: messages.length,
    messageShas: messages.map((message) => sha12(JSON.stringify(message))),
    lastRole: last?.role ?? null,
    // Head e cauda do último user message (≤ 200 cada): o sufixo do `/btw`
    // começa com o framing fixo `<side-question-context>` (Apêndice E.1), então
    // a PERGUNTA do teste pode ficar fora dos primeiros 200 caracteres — o
    // oráculo do fio (b5) confere o token nas duas pontas.
    lastUserText: collapse(lastUserText).slice(0, 200),
    lastUserTextTail: collapse(lastUserText).slice(-200),
    sentinel,
  })
}

/** O adaptador falso: mesmo módulo `LlmAdapter` do harness, nenhum provedor real. */
class E2eAdapter extends LlmAdapter {
  constructor() {
    super()
    this.requests = 0
    this.state = { failedOnce: new Set() }
  }

  async listModels(provider) {
    const label = demoScript()?.modelName
    const name = typeof label === 'string' && label !== '' ? label : 'E2E mock'
    return [{ provider, id: 'e2e-mock', name, inputModalities: ['text'] }]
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
    const group = purposeGroupOf(purpose)
    const messages = options.messages ?? []
    const lastUserText = lastUserTextOf(messages)
    const sentinel = sentinelOf(lastUserText, group)
    logRequest(n, options, purpose, group, sentinel, messages, lastUserText)
    const ctx = {
      n,
      options,
      purpose,
      group,
      sentinel,
      signal: options.signal,
      state: this.state,
      text: lastUserText,
    }
    let first = true
    let finish = 'stop'
    try {
      for await (const chunk of runWithDemo(ctx)) {
        if (first) {
          first = false
          logEvent({ event: 'first-chunk', n, purpose, at: now() })
        }
        if (chunk.type === 'finish') {
          const kind = chunk.reason?.kind
          finish = kind === 'stop' || kind === 'tool-calls' || kind === 'error' || kind === 'aborted' ? kind : 'stop'
        }
        yield chunk
      }
    } finally {
      if (options.signal?.aborted === true) {
        finish = 'aborted'
        logEvent({ event: 'aborted', n, purpose, at: now() })
      }
      logEvent({ event: 'finished', n, purpose, finish, at: now() })
    }
  }
}

/** Instância nova com estado próprio (usada pelo mock-selftest.mjs). */
export function createAdapter() {
  return new E2eAdapter()
}

/** Nome estável da linha do plugin no perfil. */
export const name = 'dsh-btw-e2e-mock-llm'

/** O adaptador precisa do registro de LLM. */
export const inject = ['llm']

/** Registra a rota `e2e-mock` no harness em execução. */
export function apply(ctx) {
  ctx.llm.registerAdapter(['e2e-mock'], new E2eAdapter())
}
