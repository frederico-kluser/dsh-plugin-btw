#!/usr/bin/env node
/**
 * scripts/e2e/mock-selftest.mjs — prova o provider falso `e2e-mock` sem servidor,
 * sem browser e sem chave: importa `mock-llm.mjs`, cria um adaptador e dirige
 * `adapter.stream(options)` com pedidos sintéticos. Imprime PASS|FAIL <nome> e
 * sai 1 se algo falhar.
 *
 *   DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness node scripts/e2e/mock-selftest.mjs
 *
 * Cobre: pai padrão (PARENT-OK), E2E_PARENT_SLEEP (tool-call bash de sleep 12 e,
 * depois do resultado, PARENT-FINISHED), E2E_PARENT_ASK (ask_user_question e
 * PARENT-ASK-DONE), lateral padrão (raciocínio + BTW-ANSWER-<n> em 5 deltas +
 * cacheReadTokens:900), E2E_TOOL (tool-call + finish tool-calls), **E2E_SIDE_MD**
 * (Markdown bruto com `**BOLD_MD**`), **E2E_SIDE_PROBE** (`last`/`earlier` para o
 * 1.º token `E2E_Q_*` do pedido), **E2E_SIDE_PAYLOAD** (corpus lido no instante do
 * pedido; id desconhecido), E2E_SLOW abortado (~3 deltas; finish aborted; linha
 * `aborted` no log), E2E_ERR429 (falha uma vez e depois responde),
 * E2E_ERR503_ALWAYS (falha nas duas), E2E_ERR401 (AUTH), propósito auxiliar
 * (E2E-AUX), E2E_HANG abortado, e o esquema do log do mock (request/first-chunk/
 * finished, messageShas com o tamanho de messageCount e prefixo idêntico entre
 * pedidos pai e lateral com as mesmas mensagens).
 *
 * O log do mock é um arquivo temporário próprio (nunca o do with-server.sh) e é
 * apagado no fim; o conteúdo nunca é impresso, só contado.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

if (process.env.DSH_CHECKOUT === undefined || process.env.DSH_CHECKOUT === '') {
  console.error('Erro: DSH_CHECKOUT não definido — Solução: exporte DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness')
  process.exit(2)
}

// Temporário no HD externo quando ele existe (G2: nada novo no disco interno do Mac).
const tempBase = existsSync('/Volumes/Ext2TB/tmp') ? '/Volumes/Ext2TB/tmp' : tmpdir()
const dir = mkdtempSync(join(tempBase, 'dsh-btw-mock-selftest-'))
process.env.E2E_MOCK_LOG = join(dir, 'requests.jsonl')

const { createAdapter } = await import(pathToFileURL(join(here, 'mock-llm.mjs')).href)

// --- infraestrutura de asserção ---------------------------------------------
let failures = 0
const pass = (nome) => console.log(`PASS ${nome}`)
const fail = (nome, detail = '') => {
  console.log(`FAIL ${nome}${detail === '' ? '' : ` — ${String(detail).slice(0, 300)}`}`)
  failures += 1
}
const check = (nome, ok, detail = '') => (ok ? pass(nome) : fail(nome, detail))

const USER = (text) => [{ role: 'user', content: [{ type: 'text', text }] }]
const TOOL_RESULT = (id) => [{ role: 'tool', toolCallId: id, content: [{ type: 'text', text: 'tool result' }] }]
const TOOLS = [
  { name: 'bash', description: 'Run a shell command', parameters: { type: 'object' } },
  { name: 'ask_user_question', description: 'Ask the operator', parameters: { type: 'object' } },
]
const options = (messages, extra = {}) => ({ provider: 'e2e-mock', model: 'e2e-mock', messages, ...extra })

function summarize(chunks) {
  const text = []
  const reasoning = []
  const toolCalls = []
  let textDeltas = 0
  let reasoningDeltas = 0
  let usage = null
  let finish = null
  for (const chunk of chunks) {
    switch (chunk.type) {
      case 'text-delta':
        textDeltas += 1
        text.push(chunk.text)
        break
      case 'reasoning-delta':
        reasoningDeltas += 1
        reasoning.push(chunk.text)
        break
      case 'tool-call-delta':
        toolCalls.push({ id: chunk.id, name: chunk.name, arguments: chunk.argumentsDelta })
        break
      case 'usage':
        usage = chunk.usage
        break
      case 'finish':
        finish = chunk.reason
        break
      default:
        break
    }
  }
  return { text: text.join(''), reasoning: reasoning.join('\n'), textDeltas, reasoningDeltas, toolCalls, usage, finish }
}

async function collect(adapter, request) {
  const chunks = []
  for await (const chunk of adapter.stream(request)) chunks.push(chunk)
  return summarize(chunks)
}

/** Aborta o stream quando o predicado do chunk chega (para E2E_SLOW/E2E_HANG). */
async function collectAborted(adapter, request, abortAfterMs, abortAfterDeltas) {
  const controller = new AbortController()
  const chunks = []
  let deltas = 0
  let timer
  const arm = (delay) => {
    if (delay !== undefined && timer === undefined) timer = setTimeout(() => controller.abort(), delay)
  }
  arm(abortAfterMs)
  for await (const chunk of adapter.stream({ ...request, signal: controller.signal })) {
    chunks.push(chunk)
    if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
      deltas += 1
      if (abortAfterDeltas !== undefined && deltas >= abortAfterDeltas) arm(20)
    }
  }
  if (timer !== undefined) clearTimeout(timer)
  return summarize(chunks)
}

function readLog() {
  let raw
  try {
    raw = readFileSync(process.env.E2E_MOCK_LOG, 'utf8')
  } catch {
    return []
  }
  const events = []
  for (const line of raw.split('\n')) {
    if (line === '') continue
    try {
      events.push(JSON.parse(line))
    } catch {
      /* linha inválida: ignorada, como no ui-e2e.readMockLog */
    }
  }
  return events
}

// --- 1. pai padrão -----------------------------------------------------------
{
  const result = await collect(createAdapter(), options(USER('E2E hello')))
  check(
    'pai padrão: texto PARENT-OK e finish stop',
    result.text.includes('PARENT-OK') && result.finish?.kind === 'stop',
    JSON.stringify({ text: result.text, finish: result.finish }),
  )
}

// --- 2. E2E_PARENT_SLEEP -----------------------------------------------------
{
  const adapter = createAdapter()
  const first = await collect(adapter, options(USER('E2E_PARENT_SLEEP'), { tools: TOOLS }))
  const call = first.toolCalls[0]
  const args = call === undefined ? undefined : JSON.parse(call.arguments)
  check(
    'E2E_PARENT_SLEEP: tool-call bash {sleep 12} + finish tool-calls',
    call?.name === 'bash' && args?.command === 'sleep 12' && first.finish?.kind === 'tool-calls',
    JSON.stringify({ call, finish: first.finish }),
  )
  const after = await collect(
    adapter,
    options([...USER('E2E_PARENT_SLEEP'), ...TOOL_RESULT('e2e-bash-1')], { tools: TOOLS }),
  )
  check('E2E_PARENT_SLEEP: após o resultado responde PARENT-FINISHED', after.text.includes('PARENT-FINISHED'), after.text)
}

// --- 3. E2E_PARENT_ASK -------------------------------------------------------
{
  const adapter = createAdapter()
  const first = await collect(adapter, options(USER('E2E_PARENT_ASK'), { tools: TOOLS }))
  const call = first.toolCalls[0]
  check(
    'E2E_PARENT_ASK: tool-call ask_user_question',
    call?.name === 'ask_user_question' && first.finish?.kind === 'tool-calls',
    JSON.stringify({ call, finish: first.finish }),
  )
  const after = await collect(
    adapter,
    options([...USER('E2E_PARENT_ASK'), ...TOOL_RESULT('e2e-ask_user_question-1')], { tools: TOOLS }),
  )
  check('E2E_PARENT_ASK: após o resultado responde PARENT-ASK-DONE', after.text.includes('PARENT-ASK-DONE'), after.text)
}

// --- 4. lateral padrão -------------------------------------------------------
{
  const result = await collect(createAdapter(), options(USER('side question'), { purpose: 'btw' }))
  check(
    'lateral padrão: raciocínio BTW-REASONING-1..3',
    ['BTW-REASONING-1', 'BTW-REASONING-2', 'BTW-REASONING-3'].every((token) => result.reasoning.includes(token)),
    result.reasoning,
  )
  check(
    'lateral padrão: BTW-ANSWER-1 em 5 deltas',
    result.text === 'BTW-ANSWER-1' && result.textDeltas === 5,
    JSON.stringify({ text: result.text, textDeltas: result.textDeltas }),
  )
  check(
    'lateral padrão: usage com cacheReadTokens 900',
    result.usage?.cacheReadTokens === 900 && result.usage?.inputTokens === 40 && result.usage?.outputTokens === 60,
    JSON.stringify(result.usage),
  )
  check('lateral padrão: finish stop', result.finish?.kind === 'stop', JSON.stringify(result.finish))
}

// --- 5. E2E_TOOL -------------------------------------------------------------
{
  const result = await collect(createAdapter(), options(USER('E2E_TOOL'), { purpose: 'btw' }))
  const call = result.toolCalls[0]
  const args = call === undefined ? undefined : JSON.parse(call.arguments)
  check(
    'E2E_TOOL: tool-call bash para o marcador + finish tool-calls',
    call?.name === 'bash' && args?.command === 'touch BTW_TOOL_RAN.marker' && result.finish?.kind === 'tool-calls',
    JSON.stringify({ call, finish: result.finish }),
  )
}

// --- 5b. E2E_SIDE_MD (Markdown bruto ≠ renderizado) --------------------------
{
  const result = await collect(createAdapter(), options(USER('E2E_SIDE_MD'), { purpose: 'btw' }))
  check(
    'E2E_SIDE_MD: texto Markdown com **BOLD_MD** e `code_MD` em 5 deltas',
    result.text === 'MD-ANSWER **BOLD_MD** `code_MD`' && result.textDeltas === 5 && result.finish?.kind === 'stop',
    JSON.stringify({ text: result.text, textDeltas: result.textDeltas }),
  )
  check(
    'E2E_SIDE_MD: raciocínio com BTW-REASONING-1',
    result.reasoning.includes('BTW-REASONING-1'),
    result.reasoning,
  )
}

// --- 5c. E2E_SIDE_PROBE (posição do 1.º token E2E_Q_*) -----------------------
{
  const lastOnly = await collect(
    createAdapter(),
    options(
      [
        { role: 'user', content: [{ type: 'text', text: 'mensagem antiga sem token' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'resposta do pai' }] },
        { role: 'user', content: [{ type: 'text', text: 'sufixo E2E_SIDE_PROBE E2E_Q_FU2' }] },
      ],
      { purpose: 'btw' },
    ),
  )
  check(
    'E2E_SIDE_PROBE: token só no último user message ⇒ last=true earlier=false',
    lastOnly.text === 'PROBE last=true earlier=false',
    lastOnly.text,
  )
  const earlier = await collect(
    createAdapter(),
    options(
      [
        { role: 'user', content: [{ type: 'text', text: 'prefixo contaminado E2E_Q_FU1' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'resposta do pai' }] },
        { role: 'user', content: [{ type: 'text', text: 'sufixo E2E_SIDE_PROBE E2E_Q_FU2' }] },
      ],
      { purpose: 'btw' },
    ),
  )
  check(
    'E2E_SIDE_PROBE: token no prefixo ⇒ earlier=true',
    earlier.text === 'PROBE last=false earlier=true',
    earlier.text,
  )
}

// --- 5d. E2E_SIDE_PAYLOAD (corpus XSS lido no instante do pedido) ------------
{
  const payloads = join(dir, 'payloads.json')
  writeFileSync(payloads, JSON.stringify([
    { id: 'xss-script-01', category: 'script', md: '<script>alert(1)</script>', mustContainText: ['alert(1)'] },
    { id: 'control-strong', category: 'control', md: 'Parágrafo com **forte** e `código`.', unchanged: true },
  ]))
  process.env.BTW_E2E_PAYLOADS = payloads
  const known = await collect(createAdapter(), options(USER('E2E_SIDE_PAYLOAD xss-script-01'), { purpose: 'btw' }))
  check(
    'E2E_SIDE_PAYLOAD: devolve o md como raciocínio E como texto',
    known.text === '<script>alert(1)</script>' && known.reasoning === '<script>alert(1)</script>' && known.finish?.kind === 'stop',
    JSON.stringify({ text: known.text, reasoning: known.reasoning }),
  )
  const unknown = await collect(createAdapter(), options(USER('E2E_SIDE_PAYLOAD nope-999'), { purpose: 'btw' }))
  check(
    'E2E_SIDE_PAYLOAD: id desconhecido ⇒ E2E-NO-PAYLOAD:<id>',
    unknown.text === 'E2E-NO-PAYLOAD:nope-999',
    unknown.text,
  )
  // O arquivo é lido NO MOMENTO DO PEDIDO: trocar o conteúdo muda a resposta.
  writeFileSync(payloads, JSON.stringify([{ id: 'xss-script-01', category: 'script', md: 'segundo md', mustContainText: [] }]))
  const reread = await collect(createAdapter(), options(USER('E2E_SIDE_PAYLOAD xss-script-01'), { purpose: 'btw' }))
  check('E2E_SIDE_PAYLOAD: relê o arquivo a cada pedido', reread.text === 'segundo md', reread.text)
  delete process.env.BTW_E2E_PAYLOADS
}

// --- 6. E2E_SLOW abortado ----------------------------------------------------
{
  const before = readLog().filter((event) => event.event === 'aborted').length
  const result = await collectAborted(
    createAdapter(),
    options(USER('E2E_SLOW'), { purpose: 'btw' }),
    undefined,
    3,
  )
  check(
    'E2E_SLOW: abort depois de ~3 deltas termina aborted',
    result.finish?.kind === 'aborted' && result.textDeltas < 20,
    JSON.stringify({ finish: result.finish, textDeltas: result.textDeltas }),
  )
  const lines = readLog()
  const aborted = lines.filter((event) => event.event === 'aborted').length
  const finishedAborted = lines.filter((event) => event.event === 'finished' && event.finish === 'aborted').length
  check(
    'E2E_SLOW: linha aborted e finished=aborted no log',
    aborted > before && finishedAborted >= 1,
    JSON.stringify({ aborted, finishedAborted, before }),
  )
}

// --- 7. E2E_HANG abortado ----------------------------------------------------
{
  const result = await collectAborted(createAdapter(), options(USER('E2E_HANG')), 200)
  check('E2E_HANG: espera o abort e termina aborted', result.finish?.kind === 'aborted', JSON.stringify(result.finish))
}

// --- 8. E2E_ERR429 uma vez, depois normal ------------------------------------
{
  const adapter = createAdapter()
  const first = await collect(adapter, options(USER('E2E_ERR429'), { purpose: 'btw' }))
  const second = await collect(adapter, options(USER('E2E_ERR429'), { purpose: 'btw' }))
  check(
    'E2E_ERR429: 1ª chamada falha com RATE_LIMIT/429',
    first.finish?.kind === 'error' && first.finish?.failure?.code === 'RATE_LIMIT' && first.finish?.failure?.status === 429,
    JSON.stringify(first.finish),
  )
  check(
    'E2E_ERR429: 2ª chamada responde normal',
    second.finish?.kind === 'stop' && second.text === 'BTW-ANSWER-2',
    JSON.stringify({ finish: second.finish, text: second.text }),
  )
}

// --- 9. E2E_ERR503_ALWAYS ----------------------------------------------------
{
  const adapter = createAdapter()
  const first = await collect(adapter, options(USER('E2E_ERR503_ALWAYS'), { purpose: 'btw' }))
  const second = await collect(adapter, options(USER('E2E_ERR503_ALWAYS'), { purpose: 'btw' }))
  check(
    'E2E_ERR503_ALWAYS: falha nas duas chamadas (SERVER/503)',
    first.finish?.kind === 'error' &&
      first.finish?.failure?.code === 'SERVER' &&
      first.finish?.failure?.status === 503 &&
      second.finish?.kind === 'error' &&
      second.finish?.failure?.code === 'SERVER',
    JSON.stringify({ first: first.finish, second: second.finish }),
  )
}

// --- 10. E2E_ERR401 ----------------------------------------------------------
{
  const result = await collect(createAdapter(), options(USER('E2E_ERR401'), { purpose: 'btw' }))
  check(
    'E2E_ERR401: falha AUTH/401',
    result.finish?.kind === 'error' && result.finish?.failure?.code === 'AUTH' && result.finish?.failure?.status === 401,
    JSON.stringify(result.finish),
  )
}

// --- 11. propósito auxiliar --------------------------------------------------
{
  const result = await collect(createAdapter(), options(USER('título da sessão'), { purpose: 'session-title' }))
  check('propósito auxiliar: texto E2E-AUX', result.text === 'E2E-AUX', result.text)
}

// --- 12. prefixo de mensagens pai × lateral + esquema do log ------------------
{
  const shared = [
    { role: 'system', content: [{ type: 'text', text: 'system prompt fixo' }] },
    ...USER('pergunta compartilhada'),
    { role: 'assistant', content: [{ type: 'text', text: 'resposta do pai' }] },
    ...USER('a mesma cauda'),
  ]
  const adapter = createAdapter()
  await collect(adapter, options(shared))
  await collect(adapter, options(shared, { purpose: 'btw' }))
  const events = readLog()
  const requests = events.filter((event) => event.event === 'request')
  const parent = requests[requests.length - 2]
  const side = requests[requests.length - 1]
  check(
    'log: messageShas tem o tamanho de messageCount',
    requests.length >= 2 && requests.every((event) => Array.isArray(event.messageShas) && event.messageShas.length === event.messageCount),
    JSON.stringify({ requests: requests.length }),
  )
  const prefixOk =
    parent !== undefined &&
    side !== undefined &&
    parent.messageShas.length === side.messageShas.length &&
    parent.messageShas.every((sha, index) => sha === side.messageShas[index])
  check('log: messageShas do pai e do lateral coincidem (prefixo byte-a-byte)', prefixOk)
  const required = [
    'event',
    'n',
    'at',
    'provider',
    'model',
    'purpose',
    'hasSessionId',
    'reasoningEffort',
    'maxTokens',
    'toolCount',
    'toolsSha',
    'hasSystem',
    'messageCount',
    'messageShas',
    'lastRole',
    'lastUserText',
    'sentinel',
  ]
  const missing = parent === undefined ? required : required.filter((field) => !(field in parent))
  check(
    'log: linha request com todos os campos do esquema',
    parent !== undefined && missing.length === 0 && /^[0-9a-f]{12}$/.test(parent.toolsSha),
    JSON.stringify({ missing }),
  )
  check(
    'log: first-chunk e finished presentes, todo evento com at',
    events.some((event) => event.event === 'first-chunk') &&
      events.some((event) => event.event === 'finished' && typeof event.finish === 'string') &&
      events.every((event) => typeof event.at === 'number'),
  )
}

// --- limpeza e veredito ------------------------------------------------------
try {
  rmSync(dir, { recursive: true, force: true })
} catch {
  /* o temporário pode ficar: o próximo selftest cria outro */
}

if (failures > 0) {
  console.log(`\nmock-selftest: ${failures} falha(s)`)
  process.exit(1)
}
console.log('\nmock-selftest: OK')
process.exit(0)
