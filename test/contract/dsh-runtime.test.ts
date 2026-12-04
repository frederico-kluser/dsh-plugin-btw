import { before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'

/** Checkout padrão do Mac mini (buildado). */
const MAC_DEFAULT = '/Volumes/Ext2TB/Projects/deepseek-harness'
/** `DSH_CONTRACT_REQUIRED=1` transforma checkout ausente/sem build em FALHA. */
const REQUIRED = process.env.DSH_CONTRACT_REQUIRED === '1'

/** Artefatos de runtime necessários para o T4 (importados por caminho de arquivo). */
const LIB_FILES = [
  'vendor/cordis/lib/index.js',
  'packages/llm/llm/lib/index.js',
  'packages/core/session/lib/index.js',
]

/** Resolução: `DSH_CONTRACT_CHECKOUT` > `DSH_CHECKOUT` > checkout padrão do Mac. */
function resolveCheckout(): string | undefined {
  const explicit = process.env.DSH_CONTRACT_CHECKOUT
  if (explicit !== undefined) return existsSync(join(explicit, 'package.json')) ? explicit : undefined
  const fromEnvironment = process.env.DSH_CHECKOUT
  if (fromEnvironment !== undefined) return existsSync(join(fromEnvironment, 'package.json')) ? fromEnvironment : undefined
  return existsSync(join(MAC_DEFAULT, 'package.json')) ? MAC_DEFAULT : undefined
}

const checkout = resolveCheckout()
const hasRuntime = checkout !== undefined && LIB_FILES.every((relative) => existsSync(join(checkout, relative)))
const MISSING_RUNTIME = 'Erro: checkout do DSH ausente ou sem build (lib/) — Solução: exporte DSH_CHECKOUT=<checkout buildado>'

/** Sem checkout buildado e sem `DSH_CONTRACT_REQUIRED`, o arquivo pula com mensagem. */
const describeT4 = hasRuntime || REQUIRED ? describe : describe.skip

/** Um `input` de request: usuário sem identidade durável (`RequestUserInput`). */
const INPUT = { role: 'user' as const, content: [{ type: 'text' as const, text: 'pergunta lateral' }] }

/** Consome o stream e devolve o `finish.reason` terminal. */
async function collectFinish(stream: AsyncIterable<unknown>): Promise<unknown> {
  let finish: unknown
  for await (const chunk of stream) {
    const typed = chunk as { type?: string, reason?: unknown }
    if (typed.type === 'finish') finish = typed.reason
  }
  return finish
}

describeT4('T4 — runtime real do DSH (lib/ do checkout)', () => {
  it('o checkout do DSH está buildado (lib/)', () => {
    if (!hasRuntime) assert.fail(MISSING_RUNTIME)
  })

  describe('runtime', { skip: hasRuntime ? false : 'checkout do DSH sem lib/' }, () => {
    // Resultados de import() ficam `any` de propósito: o T4 não importa TIPOS do DSH.
    let Context: any
    let llm: any
    let sessionModule: any

    before(async () => {
      const base = checkout as string
      const cordis = await import(pathToFileURL(join(base, 'vendor/cordis/lib/index.js')).href)
      Context = cordis.Context
      llm = await import(pathToFileURL(join(base, 'packages/llm/llm/lib/index.js')).href)
      sessionModule = await import(pathToFileURL(join(base, 'packages/core/session/lib/index.js')).href)
    })

    /** Adaptador roteirizado: guarda cada `GenerateOptions` recebido. */
    function createScriptedAdapter(): any {
      const base = llm.LlmAdapter as new (...args: any[]) => any
      class Scripted extends base {
        seen: any[] = []
        async * stream(options: any): AsyncIterable<unknown> {
          this.seen.push(options)
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: 'ok' }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } }
          yield { type: 'usage', usage: { inputTokens: 3, outputTokens: 1 } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      }
      return new Scripted()
    }

    /** Context Cordis limpo + LlmRuntime + adaptador `scripted`. */
    async function makeContext(): Promise<{ ctx: any, adapter: any }> {
      const ctx = new Context()
      await ctx.plugin(llm.default)
      const adapter = createScriptedAdapter()
      ctx.llm.registerAdapter(['scripted'], adapter)
      return { ctx, adapter }
    }

    it('prepareCall: config congelada e retryPolicy normal com os códigos esperados (RC-05)', async () => {
      const { ctx } = await makeContext()
      const prepared = await ctx.llm.prepareCall({ provider: 'scripted', model: 'm' })
      assert.equal(Object.isFrozen(prepared.config), true)
      assert.equal(prepared.retryPolicy.mode, 'normal')
      for (const code of ['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT']) {
        assert.ok(prepared.retryPolicy.retryableCodes.includes(code), `retryableCodes sem ${code}`)
      }
      assert.equal(prepared.retryPolicy.retryableCodes.includes('INVALID_REQUEST'), false)
    })

    it('prepared.stream: config divergente lança INVALID_PREPARED_CALL de forma síncrona', async () => {
      const { ctx } = await makeContext()
      const prepared = await ctx.llm.prepareCall({ provider: 'scripted', model: 'm' })
      assert.throws(
        () => prepared.stream({ provider: 'scripted', model: 'm', messages: [], maxTokens: 123 }),
        (error: any) => error?.code === 'INVALID_PREPARED_CALL',
      )
    })

    it('prepared.stream: o spread de prepared.config completa com finish stop', async () => {
      const { ctx } = await makeContext()
      const prepared = await ctx.llm.prepareCall({ provider: 'scripted', model: 'm' })
      const finish = await collectFinish(prepared.stream({ ...prepared.config, messages: [INPUT] }))
      assert.deepEqual(finish, { kind: 'stop' })
    })

    it('prepared.stream: reutilizar a mesma prepared lança INVALID_PREPARED_CALL', async () => {
      const { ctx } = await makeContext()
      const prepared = await ctx.llm.prepareCall({ provider: 'scripted', model: 'm' })
      await collectFinish(prepared.stream({ ...prepared.config, messages: [INPUT] }))
      assert.throws(
        () => prepared.stream({ ...prepared.config, messages: [INPUT] }),
        (error: any) => error?.code === 'INVALID_PREPARED_CALL',
      )
    })

    it("ctx.llm.stream({purpose:'btw'}) chega ao adaptador sem sessionId e com as mensagens intactas", async () => {
      const { ctx, adapter } = await makeContext()
      const finish = await collectFinish(ctx.llm.stream({ provider: 'scripted', model: 'm', messages: [INPUT], purpose: 'btw' }))
      assert.deepEqual(finish, { kind: 'stop' })
      assert.equal(adapter.seen.length, 1)
      const options = adapter.seen[0]
      assert.equal(options.purpose, 'btw')
      assert.equal(options.sessionId, undefined)
      assert.deepEqual(options.messages, [INPUT])
    })

    it('BlockAssembler: sem chunk finish ⇒ {kind: "stop"} e usage preservado', () => {
      const assembler = new llm.BlockAssembler()
      const usage = { inputTokens: 3, outputTokens: 1 }
      assembler.push({ type: 'usage', usage })
      assert.deepEqual(assembler.finish, { kind: 'stop' })
      assert.deepEqual(assembler.usage, usage)
    })

    it('BlockAssembler: finish de erro ⇒ kind error', () => {
      const assembler = new llm.BlockAssembler()
      assembler.push({ type: 'finish', reason: { kind: 'error', failure: { code: 'SERVER', message: 'x' } } })
      assert.equal(assembler.finish.kind, 'error')
    })

    it('LlmError.fromFailure preserva code, status e providerRetryAfterMs', () => {
      const error = llm.LlmError.fromFailure({ code: 'SERVER', status: 503, message: 'x', providerRetryAfterMs: 1500 })
      assert.equal(error.code, 'SERVER')
      assert.equal(error.failure.status, 503)
      assert.equal(error.failure.providerRetryAfterMs, 1500)
    })

    it('Session: requestHeader() é undefined antes do 1º request/header', () => {
      const session = sessionModule.Session.create(randomUUID())
      assert.equal(session.requestHeader(), undefined)
    })

    it('Session: request/header fica congelado com config e tools certos', () => {
      const session = sessionModule.Session.create(randomUUID())
      const tools = [{ name: 't', description: 'd', parameters: { type: 'object' } }]
      session.append('request/header', { header: { config: { provider: 'scripted', model: 'm' }, tools }, reason: 'initial' })
      const header = session.requestHeader()
      assert.ok(header !== undefined)
      assert.equal(Object.isFrozen(header), true)
      assert.deepEqual(header.config, { provider: 'scripted', model: 'm' })
      assert.deepEqual(header.tools, tools)
    })

    it('Session: deriveMessages() devolve arrays NOVOS a cada chamada', () => {
      const session = sessionModule.Session.create(randomUUID())
      const first = session.deriveMessages()
      const second = session.deriveMessages()
      assert.deepEqual(first, [])
      assert.deepEqual(second, [])
      assert.notEqual(first, second)
    })

    it('Session: toolHistory() tem as chaves tools e updates', () => {
      const session = sessionModule.Session.create(randomUUID())
      const history = session.toolHistory()
      assert.ok('tools' in history)
      assert.ok('updates' in history)
    })

    it('Session: seq === 1 após um append', () => {
      const session = sessionModule.Session.create(randomUUID())
      session.append('request/header', { header: { config: { provider: 'scripted', model: 'm' } }, reason: 'initial' })
      assert.equal(session.seq, 1)
    })

    it('Session: headerEquals(canonicalHeader(clone)) é verdadeiro e falso se as tools mudam', () => {
      const session = sessionModule.Session.create(randomUUID())
      const tools = [{ name: 't', description: 'd', parameters: { type: 'object' } }]
      session.append('request/header', { header: { config: { provider: 'scripted', model: 'm' }, tools }, reason: 'initial' })
      const header = session.requestHeader()
      assert.ok(header !== undefined)
      const clone = sessionModule.canonicalHeader(structuredClone(header))
      assert.equal(sessionModule.headerEquals(header, clone), true)
      const changed = sessionModule.canonicalHeader({
        config: { provider: 'scripted', model: 'm' },
        tools: [{ name: 'outro', description: 'd', parameters: { type: 'object' } }],
      })
      assert.equal(sessionModule.headerEquals(header, changed), false)
    })
  })
})
