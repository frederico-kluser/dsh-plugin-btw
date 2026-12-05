/**
 * examples/headless/btw-probe.mjs — plugin-row que CONSOME `ctx.btw` de dentro
 * de um runtime `dsh --profile headless` (ROADMAP F4-05; N1; ADR-09).
 *
 * Por que um plugin de Host e não um cliente SDK: o cliente fala JSON-RPC com o
 * runtime e `run()` só roteia `/compact`, `/permission`, `/plan` e `/goal`
 * (`packages/sdk/server/README.md`); `ctx.btw` é um serviço Cordis que só
 * existe DENTRO do runtime. O SDK (perfil `sdk`) pode dirigir um runtime que
 * hospeda este probe, mas nunca chamar `ctx.btw` diretamente.
 *
 * O probe NÃO é uma ferramenta de produto: ele existe para o E2E keyless provar,
 * sem UI e sem chave, que a API pública responde (`ask`), expõe `usage` e
 * estado (`status`), e não escreve NADA no log da sessão-pai (R2). Por isso ele
 * só LÊ `session.id`/`session.seq` e chama os métodos públicos; nunca
 * `session.append`/`agent.inject`.
 *
 * Carregado por caminho absoluto no overlay `--patch`:
 *   - insert: [{ id: dsh-btw-headless-probe, name: '<abs>/examples/headless/btw-probe.mjs' }]
 *
 * `defineTool` vem do CHECKOUT (`process.env.DSH_CHECKOUT`), nunca de uma
 * segunda cópia de `@deepseek-ai/*` no repo (ADR-11): a ferramenta precisa da
 * MESMA identidade de módulo do host.
 *
 * Nenhuma escrita em stdout (stdout é o NDJSON do `--json`); diagnóstico
 * exclusivamente em stderr.
 */

import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Erro de ambiente no formato do projeto; o loader do DSH reporta o throw. */
function die(what, solution) {
  throw new Error(`Erro: ${what} — Solução: ${solution}`)
}

/** Raiz do DSH deduzida de `node <checkout>/apps/cli/lib/bin.js …` (argv[1]). */
function rootFromArgv() {
  const suffix = '/apps/cli/lib/bin.js'
  const arg = process.argv[1]
  if (typeof arg === 'string' && arg.endsWith(suffix)) return arg.slice(0, -suffix.length)
  return undefined
}

const root = process.env.DSH_CHECKOUT ?? rootFromArgv()
if (root === undefined || root === '') {
  die(
    'btw-probe: DSH_CHECKOUT não definido e a raiz do DSH não pôde ser deduzida de process.argv[1]',
    'exporte DSH_CHECKOUT=<checkout buildado> (ou rode via scripts/e2e.mjs, que o exporta)',
  )
}

/**
 * Importa `defineTool` do checkout: primeiro pelo nome do pacote (o CLI resolve
 * `@deepseek-ai/dsh-tools`), senão pelo `lib/` do monorepo (checkout sem
 * node_modules do app). Um erro com as duas rotas é diagnóstico de ambiente.
 */
async function loadDefineTool() {
  const requireFromCli = createRequire(join(root, 'apps', 'cli', 'package.json'))
  try {
    return (await import(pathToFileURL(requireFromCli.resolve('@deepseek-ai/dsh-tools')).href)).defineTool
  } catch (first) {
    const fallback = join(root, 'packages', 'core', 'tools', 'lib', 'index.js')
    if (!existsSync(fallback)) {
      die(
        `btw-probe: não foi possível importar @deepseek-ai/dsh-tools do checkout ${root} (${String(first)})`,
        'confira se o checkout está buildado (pnpm install && pnpm run build) e se DSH_CHECKOUT aponta para ele',
      )
    }
    return (await import(pathToFileURL(fallback).href)).defineTool
  }
}

const defineTool = await loadDefineTool()

/** Nome estável da ferramenta de prova (o mock do E2E referencia este nome). */
const TOOL_NAME = 'btw_probe_ask'

/** Prefixo do relatório devolvido ao modelo; o `--json` o ecoa no `final`. */
const REPORT_PREFIX = 'E2E_BTW_REPORT '

/**
 * Serializa o relatório numa única linha (o resultado da ferramenta vira texto
 * do `final`). Nunca lança: `undefined` em campos ausentes.
 * @param {Record<string, unknown>} report
 * @returns {string}
 */
function reportLine(report) {
  return REPORT_PREFIX + JSON.stringify(report)
}

/**
 * Executa o probe: `skip` devolve o controle; senão chama `ctx.btw.ask()`,
 * acumula chunks e mede `session.seq` antes/depois.
 * @param {import('@deepseek-ai/cordis').Context} ctx - contexto do plugin (com `ctx.btw`).
 * @param {{ question?: unknown, mode?: unknown }} args - argumentos da ferramenta.
 * @param {any} exec - contexto de execução (`agent`/`signal`).
 * @returns {Promise<string>} o relatório `E2E_BTW_REPORT {…}`.
 */
async function runProbe(ctx, args, exec) {
  const question = typeof args?.question === 'string' ? args.question : ''
  const rawMode = args?.mode
  const mode = rawMode === 'abort' || rawMode === 'skip' ? rawMode : 'ask'
  // Controle do oráculo de mundo (E4): não toca em `ctx.btw` nem no log.
  if (mode === 'skip') return reportLine({ skipped: true })

  const agent = exec?.agent
  const sessionId = agent?.session?.id
  if (typeof sessionId !== 'string' || sessionId === '') {
    throw new Error('btw_probe_ask: exec.agent.session.id indisponível (a ferramenta não está num turno de agente)')
  }

  const seqBefore = Number(agent.session.seq)
  const listBefore = ctx.btw.list(sessionId).length

  // Cancelamento do CHAMADOR: controller próprio combinado com o sinal do
  // executor (o abort do turno/cancelamento da ferramenta também cancela).
  const controller = new AbortController()
  const signal = exec.signal === undefined
    ? controller.signal
    : AbortSignal.any([exec.signal, controller.signal])

  // Observa eventos do PRÓPRIO pai durante o `ask()`: o oráculo zero-write
  // espera uma lista VAZIA (R2). O listener é global (precedente:
  // packages/client/ui-session-status/src/index.ts) e filtra por sessão.
  /** @type {string[]} */
  const eventsDuringAsk = []
  let collecting = true
  const off = ctx.on('session/event', (session, event) => {
    if (!collecting) return
    if (session === undefined || session === null || session.id !== sessionId) return
    eventsDuringAsk.push(String(event?.type))
  })

  /** @type {string[]} */
  const kinds = []
  let answer = ''
  /** @type {unknown} */
  let usage
  /** @type {{ code: string, message: string, retryable: boolean } | undefined} */
  let error
  let aborted = false
  const startedAt = Date.now()
  let elapsedMs = 0
  try {
    for await (const chunk of ctx.btw.ask(sessionId, `E2E_Q: ${question}`, { signal })) {
      kinds.push(String(chunk.kind))
      if (chunk.kind === 'text-delta') {
        answer += chunk.text
        // E5: aborta no PRIMEIRO delta e mede o término (< 1 s).
        if (mode === 'abort' && !aborted) {
          aborted = true
          controller.abort()
        }
      } else if (chunk.kind === 'usage') {
        usage = chunk.usage
      } else if (chunk.kind === 'error') {
        error = { code: String(chunk.code), message: String(chunk.message), retryable: Boolean(chunk.retryable) }
      }
    }
  } finally {
    collecting = false
    off()
    elapsedMs = Date.now() - startedAt
  }

  const seqAfter = Number(agent.session.seq)
  const listAfter = ctx.btw.list(sessionId).length
  const status = ctx.btw.status(sessionId)
  // `clear` é síncrono na prática e não grava na sessão: prova a 4.ª operação
  // pública sem violar R2 (o fio é do STORE em memória).
  ctx.btw.clear(sessionId)
  const listAfterClear = ctx.btw.list(sessionId).length

  return reportLine({
    kinds,
    answer,
    usage,
    error,
    seqBefore,
    seqAfter,
    eventsDuringAsk,
    status,
    elapsedMs,
    listBefore,
    listAfter,
    listAfterClear,
    aborted,
  })
}

/** Nome do plugin-row (aparece no `--dump-config`). */
export const name = 'dsh-btw-headless-probe'

/**
 * Serviços injetados: `btw` é a API pública (F4-01); `tools` é o registro por
 * agente onde a ferramenta de prova é montada.
 */
export const inject = ['btw', 'tools']

/**
 * Monta a ferramenta `btw_probe_ask` em CADA agente criado (escopo do agente,
 * precedente de `apps/cli/tests/profiles/sdk/fixtures/dynamic-tool-cache.mjs`).
 * @param {import('@deepseek-ai/cordis').Context} ctx - contexto do plugin Host.
 */
export function apply(ctx) {
  ctx.on('agent/created', (payload) => {
    const agent = payload?.agent
    if (agent === undefined || agent === null || agent.ctx === undefined) return
    const scope = agent.ctx
    scope.effect(() => scope.tools.register(defineTool({
      name: TOOL_NAME,
      description:
        'Probe do E2E headless do dsh-btw-sidecar: chama a API pública ctx.btw e devolve um relatório E2E_BTW_REPORT.',
      parameters: {
        question: { type: 'string', required: true, description: 'Pergunta lateral de prova (texto).' },
        mode: { type: 'string', enum: ['ask', 'abort', 'skip'], description: 'Modo do probe: pergunta, aborta ou controle.' },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: String(value) }],
      },
      async execute(args, exec) {
        return await runProbe(ctx, args, exec)
      },
    })))
  })
}
