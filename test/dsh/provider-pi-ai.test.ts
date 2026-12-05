/**
 * F4-02 — P1–P3: rota pi-ai (Anthropic/OpenAI).
 *
 * P1 = contratos de FONTE do DSH/pi-ai (≥ 8 fatos por `assert.match` em arquivos
 * do `DSH_CHECKOUT`; a lib pi-ai 1.3.0 é localizada em
 * `node_modules/.pnpm/@earendil-works+pi-ai@*` e o teste PULA com motivo quando
 * ela não existe). P2 = `ScriptedAdapter` registrado como `anthropic` (família
 * pi-ai): `stop` do pai não chega ao adaptador, `tools`/`toolHistory` por
 * referência e `sessionId` omitido por padrão/presente com `piAiSessionId:'pass'`.
 * P3 = rota `e2e-mock` (`unknown`): pedido-espelho e `sideEffort` ignorado com
 * aviso.
 *
 * O fio REAL pi-ai (Anthropic/OpenAI) NÃO é exercitado offline — risco aceito e
 * coberto por P1 (registrado no relatório da F4-02).
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Session } from '@deepseek-ai/dsh-session'
import { composeLight } from '../helpers/composition.ts'
import type { LightComposition } from '../helpers/composition.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { mountCore } from './support/world.ts'
import { asAccepted, asDone, assertGrammar, collect } from './support/grammar.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'

/** Checkout do DSH (somente leitura) — mesmo nome do ROADMAP §6.2. */
const CHECKOUT = process.env['DSH_CHECKOUT']

/** Skip dos cenários P2/P3 (precisam do checkout buildado). */
const SKIP = dshSkip()

// ────────────────────────────────────────────────────────────────────────────
// P1 — contratos de fonte (DSH + lib pi-ai 1.3.0)
// ────────────────────────────────────────────────────────────────────────────

/** Um fato de fonte: arquivo + regex + nome do *seam*. */
interface SourceFact {
  /** Identificador estável do fato (vai na mensagem de falha). */
  readonly id: string
  /** Caminho absoluto do arquivo verificado. */
  readonly file: string
  /** `RegExp` (ou função de asserção negativa) do fato. */
  readonly match: RegExp
  /** Nome legível do *seam* que o fato protege. */
  readonly seam: string
}

/** Localiza o diretório `dist/api` da lib pi-ai 1.3.0 no checkout. */
function locatePiAiApi(): { readonly dir?: string; readonly reason?: string } {
  if (CHECKOUT === undefined) return { reason: 'DSH_CHECKOUT não definido' }
  const pnpm = join(CHECKOUT, 'node_modules', '.pnpm')
  if (!existsSync(pnpm)) return { reason: `node_modules/.pnpm ausente em ${CHECKOUT}` }
  const candidates = readdirSync(pnpm)
    .filter(name => name.startsWith('@earendil-works+pi-ai@'))
    .sort()
  for (const candidate of candidates) {
    const api = join(pnpm, candidate, 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'api')
    if (existsSync(join(api, 'anthropic-messages.js'))) return { dir: api }
  }
  return {
    reason: `lib @earendil-works/pi-ai ausente em ${pnpm} `
      + `(entradas: ${candidates.join(', ') || 'nenhuma'}) — rode "pnpm install" no checkout do DSH`,
  }
}

/** Leitura estrita de um arquivo de fonte (falha nomeando o seam). */
function readFactFile(fact: SourceFact): string {
  assert.ok(existsSync(fact.file), `${fact.id} (${fact.seam}): arquivo ausente ${fact.file}`)
  return readFileSync(fact.file, 'utf8')
}

/** Fatos da lib pi-ai 1.3.0 (cache/telemetria). */
function libraryFacts(apiDir: string): readonly SourceFact[] {
  return [
    {
      id: 'pi-ai.anthropic.cache-control',
      file: join(apiDir, 'anthropic-messages.js'),
      match: /cache_control/,
      seam: 'a lib marca o prefixo com cache_control (nosso sufixo incluído)',
    },
    {
      id: 'pi-ai.anthropic.ephemeral',
      file: join(apiDir, 'anthropic-messages.js'),
      match: /type:\s*"ephemeral"/,
      seam: 'cache_control {type:"ephemeral"} criado pela lib',
    },
    {
      id: 'pi-ai.anthropic.default-retention-short',
      file: join(apiDir, 'anthropic-messages.js'),
      match: /return "short"/,
      seam: 'retenção de cache padrão "short" (PI_CACHE_RETENTION)',
    },
    {
      id: 'pi-ai.anthropic.last-block',
      file: join(apiDir, 'anthropic-messages.js'),
      match: /lastBlock\.cache_control|last user or system message/,
      seam: 'marcador no ÚLTIMO bloco da última mensagem (o nosso sufixo)',
    },
    {
      id: 'pi-ai.openai.prompt-cache-key',
      file: join(apiDir, 'openai-responses.js'),
      match: /prompt_cache_key/,
      seam: 'sessionId vira prompt_cache_key na OpenAI (hipótese não medida)',
    },
    {
      id: 'pi-ai.simple-options.adjust-max-tokens',
      file: join(apiDir, 'simple-options.js'),
      match: /adjustMaxTokensForThinking/,
      seam: 'orçamento de thinking SOMADO ao maxTokens (semântica answer-plus-thinking-budget)',
    },
    {
      id: 'pi-ai.simple-options.min-answer-tokens',
      file: join(apiDir, 'simple-options.js'),
      match: /MIN_ANSWER_TOKENS\s*=\s*1024/,
      seam: 'piso de 1024 tokens de resposta no cálculo do teto',
    },
  ]
}

/** Fatos do adaptador `dsh-llm-pi-ai` e do binding de thinking (fonte). */
function dshFacts(): readonly SourceFact[] {
  assert.ok(CHECKOUT !== undefined)
  const adapter = join(CHECKOUT, 'packages', 'llm', 'llm-pi-ai', 'src', 'adapter.ts')
  const prefix = join(CHECKOUT, 'packages', 'llm', 'llm-pi-ai', 'src', 'prefix-binding.ts')
  return [
    {
      id: 'dsh.pi-ai.stop-unsupported',
      file: adapter,
      match: /UNSUPPORTED_OPTION/,
      seam: 'GenerateOptions.stop é recusado pelo adaptador pi-ai (por isso o configure o remove)',
    },
    {
      id: 'dsh.pi-ai.stop-message',
      file: adapter,
      match: /does not support GenerateOptions\.stop/,
      seam: 'mensagem exata da recusa de stop (llm-pi-ai/src/adapter.ts:412-414)',
    },
    {
      id: 'dsh.pi-ai.cache-retention-profile',
      file: adapter,
      match: /cacheRetention:\s*profile\.cacheRetention/,
      seam: 'cacheRetention vem do PERFIL (llm-pi-ai/src/adapter.ts:160)',
    },
    {
      id: 'dsh.pi-ai.max-retries-zero',
      file: adapter,
      match: /maxRetries:\s*0/,
      seam: 'maxRetries 0: o retry pertence ao DSH (adapter.ts:165)',
    },
    {
      id: 'dsh.pi-ai.session-id',
      file: adapter,
      match: /sessionId:\s*String\(options\.sessionId\)/,
      seam: 'sessionId repassado ao SDK (adapter.ts:477)',
    },
    {
      id: 'dsh.pi-ai.prefix-binding',
      file: prefix,
      match: /prefixDigests\.get\(message\) !== digest/,
      seam: 'thinking assinado é omitido quando o prefixo muda (prefix-binding.ts:82-110)',
    },
  ]
}

/** Fatos verificados no arquivo sintético (contagem do critério P1 ≥ 8). */
function assertFacts(facts: readonly SourceFact[]): number {
  for (const fact of facts) {
    const source = readFactFile(fact)
    assert.match(source, fact.match, `${fact.id}: seam "${fact.seam}" mudou em ${fact.file}`)
  }
  return facts.length
}

const PI_AI = locatePiAiApi()

describe('P1 — contratos de fonte do pi-ai/DSH (F4-02)', () => {
  it('P1a: lib pi-ai 1.3.0 localizada em node_modules/.pnpm (skip com motivo se ausente)', { skip: PI_AI.reason }, () => {
    assert.ok(PI_AI.dir !== undefined)
    assert.match(PI_AI.dir as string, /@earendil-works\+pi-ai@1\.3\.0_patch_hash=/)
    assert.ok(existsSync(join(PI_AI.dir as string, 'anthropic-messages.js')))
    assert.ok(existsSync(join(PI_AI.dir as string, 'openai-responses.js')))
    assert.ok(existsSync(join(PI_AI.dir as string, 'simple-options.js')))
  })

  it('P1b: ≥ 8 fatos de fonte (cache, retenção, prompt_cache_key, teto somado)', { skip: PI_AI.reason }, () => {
    assert.ok(PI_AI.dir !== undefined)
    const library = assertFacts(libraryFacts(PI_AI.dir as string))
    const adapter = assertFacts(dshFacts())
    assert.ok(library + adapter >= 8, `${library + adapter} fatos verificados (mínimo 8)`)
  })

  it('P1c: o adaptador pi-ai NÃO expõe onPayload (limitação declarada do opt-in)', { skip: SKIP }, () => {
    assert.ok(CHECKOUT !== undefined)
    const source = readFileSync(join(CHECKOUT, 'packages', 'llm', 'llm-pi-ai', 'src', 'adapter.ts'), 'utf8')
    assert.equal(/onPayload/.test(source), false, 'o PiAiAdapter não expõe onPayload: o btw-pi-ai-adapter do iyllyt não é reproduzido')
  })
})

// ────────────────────────────────────────────────────────────────────────────
// Helpers dos cenários com o ScriptedAdapter
// ────────────────────────────────────────────────────────────────────────────

/** Scripted turn fixo da resposta lateral. */
const TEXT_TURN = Object.freeze([{ blocks: [{ type: 'text' as const, text: 'lateral ok' }] }])

/** Cria a sessão-pai com um turno fechado e o header dado. */
function parentSession(comp: LightComposition, id: string, provider: string, model: string): {
  readonly sessionId: string
  readonly session: Session
} {
  const builder = comp.newSession({ id, route: { provider, model } })
  builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
  return { sessionId: String(builder.session.id), session: builder.session }
}

/** Acrescenta um `request/header` com `config` extra (ex.: `stop`) à sessão. */
function appendHeader(session: unknown, config: Record<string, unknown>): void {
  const sink = session as { append(type: string, data: unknown): unknown }
  sink.append('request/header', { header: { config }, reason: 'series' })
}

// ────────────────────────────────────────────────────────────────────────────
// P2 — ScriptedAdapter como rota pi-ai (anthropic)
// ────────────────────────────────────────────────────────────────────────────

describe('P2 — rota anthropic (família pi-ai) com ScriptedAdapter', { skip: SKIP }, () => {
  it('P2a: stop do pai NÃO chega ao adaptador; tools/toolHistory por referência; sessionId omitido', async () => {
    const comp = await composeLight({ routes: ['anthropic'], script: [...TEXT_TURN], repeatLast: true })
    try {
      const parent = parentSession(comp, 'pi-session', 'anthropic', 'scripted-model')
      const header = parent.session.requestHeader()
      assert.ok(header !== undefined)
      appendHeader(parent.session, { provider: 'anthropic', model: 'scripted-model', stop: ['x'] })
      const updated = parent.session.requestHeader()
      assert.deepEqual(updated?.config.stop, ['x'], 'fixture: header do pai com stop')
      const toolHistory = parent.session.toolHistory()
      const core = await mountCore(comp, {})
      const chunks: BtwChunk[] = await collect(core.ask(parent.sessionId, 'Why?'))
      assertGrammar(chunks)
      asAccepted(chunks)
      asDone(chunks)
      const options = comp.adapter.lastOptions
      assert.ok(options !== undefined, 'o adaptador recebeu o pedido lateral')
      assert.equal(options.stop, undefined, 'stop removido antes do adaptador (o pi-ai o recusaria)')
      assert.equal(options.purpose, 'btw')
      assert.equal(options.provider, 'anthropic')
      assert.equal(options.model, 'scripted-model')
      // Sem `system` no pedido lateral (o nó 0 vai no histórico) e `tools`
      // pela MESMA referência do header; `toolHistory` pelo mesmo snapshot.
      assert.equal(options.system, undefined)
      assert.equal(options.tools, updated?.tools, 'tools pela mesma referência do pai')
      assert.equal(options.toolHistory, toolHistory, 'toolHistory pela mesma referência do pai')
      // piAiSessionId 'inherit' + sessionIdPolicy 'omit' ⇒ sem sessionId.
      assert.equal(options.sessionId, undefined)
      // Teto 1536 (config padrão) e sem cache_control injetado por NÓS.
      assert.equal(options.maxTokens, 1536)
      assert.equal(JSON.stringify(options).includes('cache_control'), false)
    } finally {
      await comp.close()
    }
  })

  it('P2b: piAiSessionId=pass ⇒ sessionId presente; omit/explícito não muda o resto', async () => {
    const comp = await composeLight({ routes: ['anthropic'], script: [...TEXT_TURN], repeatLast: true })
    try {
      const parent = parentSession(comp, 'pi-session-pass', 'anthropic', 'scripted-model')
      const core = await mountCore(comp, { providerPolicy: { piAiSessionId: 'pass' } })
      const chunks = await collect(core.ask(parent.sessionId, 'Why?'))
      assertGrammar(chunks)
      const options = comp.adapter.lastOptions
      assert.ok(options !== undefined)
      assert.equal(String(options.sessionId), parent.sessionId, 'pass ⇒ id da sessão-pai')
      assert.equal(options.stop, undefined)
      assert.equal(options.purpose, 'btw')
      // O resto do pedido é o espelho (tools pela mesma referência do header).
      assert.equal(options.tools, parent.session.requestHeader()?.tools)
      assert.equal(options.maxTokens, 1536)
    } finally {
      await comp.close()
    }
  })
})

// ────────────────────────────────────────────────────────────────────────────
// P3 — rota unknown (e2e-mock): espelho puro e sideEffort ignorado
// ────────────────────────────────────────────────────────────────────────────

describe('P3 — rota unknown (e2e-mock): pedido-espelho e sideEffort ignorado', { skip: SKIP }, () => {
  it('P3: sem reasoningEffort/stop extras e avisos nomeados uma vez', async () => {
    const comp = await composeLight({ routes: ['e2e-mock'], script: [...TEXT_TURN], repeatLast: true })
    try {
      const parent = parentSession(comp, 'unknown-session', 'e2e-mock', 'scripted-model')
      const warns: string[] = []
      const core = await mountCore(comp, { model: { sideEffort: 'low' } }, { warn: line => { warns.push(line) } })
      const chunks = await collect(core.ask(parent.sessionId, 'Why?'))
      assertGrammar(chunks)
      const accepted = asAccepted(chunks)
      assert.equal(accepted.route.provider, 'e2e-mock')
      const options = comp.adapter.lastOptions
      assert.ok(options !== undefined)
      assert.equal(options.purpose, 'btw')
      assert.equal('reasoningEffort' in options, false, 'sideEffort ignorado na rota unknown')
      assert.equal('stop' in options, false)
      assert.equal(options.maxTokens, 1536)
      assert.equal(options.tools, parent.session.requestHeader()?.tools)
      // Avisos: rota desconhecida + esforço ignorado, uma vez cada.
      assert.ok(warns.some(line => line.includes('unknown-route-mirror')), `avisos: ${warns.join(' | ')}`)
      assert.ok(warns.some(line => line.includes('side-effort-ignored-unknown-route')), `avisos: ${warns.join(' | ')}`)
      assert.equal(warns.some(line => line.includes('side-effort-may-break-cache')), false)
      // Segunda pergunta: os avisos NÃO se repetem (deduplicação por processo).
      const again = await collect(core.ask(parent.sessionId, 'again?'))
      assertGrammar(again)
      assert.equal(warns.filter(line => line.includes('unknown-route-mirror')).length, 1)
      assert.equal(warns.filter(line => line.includes('side-effort-ignored-unknown-route')).length, 1)
    } finally {
      await comp.close()
    }
  })
})
