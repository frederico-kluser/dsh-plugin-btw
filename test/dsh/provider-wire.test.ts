/**
 * F4-02 — W1–W5: comportamento do pedido lateral POR ROTA no fio REAL do
 * adaptador DeepSeek oficial (`dsh-llm-deepseek`) contra o `llm-mock-server`,
 * numa composição `composeReal` (modelo, `AgentLoop`, `session-log-deepseek` e
 * o registro de extensões reais).
 *
 * W1 padrão: corpo lateral sem chave que o pai não tenha, `tools`/`system`
 * idênticos, nenhum `cache_control`/`tool_choice` e sem o header de sessão.
 * W2 `pass-and-exclude`: header de sessão com o id do pai e SEM
 * `dsh_session_log`. W3 `toolChoiceNone:true`: `tool_choice = {type:'none'}`
 * SÓ no pedido lateral. W4 campo já registrado por outro plugin ⇒ `unavailable`
 * sem exceção e sem o campo. W5 `sideEffort:'low'`: o `prepared.config` do
 * lateral tem `low` e `messages/tools/system` seguem o pai (a representação de
 * fio do esforço NÃO é afirmada).
 *
 * Sem rede: o mock escuta em 127.0.0.1 e o teste só roda com `DSH_CHECKOUT`
 * (skip nomeado sem ele). Nenhuma chave real é usada.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { PreparedLlmCall } from '@deepseek-ai/dsh-llm'
import type { DeepPartial } from '../../src/shared/config.ts'
import type { BtwConfig } from '../../src/shared/config.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { BtwCore } from '../../src/host/service.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { composeReal } from '../helpers/composition.ts'
import type { CompositionAgent, MockLlmBehavior, RealComposition, ToolFixtureOptions } from '../helpers/composition.ts'
import { comparePrefix, wireBody } from '../helpers/wire-diff.ts'
import type { WireBody } from '../helpers/wire-diff.ts'
import { collect, asAccepted, asDone, assertGrammar } from './support/grammar.ts'
import { mountCore, waitForRequestCount } from './support/world.ts'

const SKIP = dshSkip()

/** Ferramenta declarada no pai (o prefixo inclui `tools` reais). */
function lookupTool(): ToolFixtureOptions {
  return {
    name: 'lookup',
    description: 'Look up one stored value by key.',
    parameters: { key: { type: 'string', description: 'The key to look up.' } },
    async execute(args) {
      return [{ type: 'text', text: `value(${String(args['key'])})` }]
    },
  }
}

/** Chaves de corpo que o pedido lateral NUNCA pode acrescentar (ADR-03). */
const FORBIDDEN_SIDE_KEYS = [
  'cache_control',
  'tool_choice',
  'toolChoice',
  'system_prompt',
  'dsh_session_log',
] as const

/**
 * Comportamentos do mock, por ordem de chegada: 1 pai + 1 lateral + 1 extra
 * (W5 faz a segunda pergunta para provar a deduplicação dos avisos).
 */
const MOCK_SEQUENCE: readonly MockLlmBehavior[] = ['success', 'success', 'success', 'success']

/** Sufixo determinístico dos ids de sessão das fixtures do arquivo. */
let parentCounter = 0

/** Resultado observável de um cenário de fio. */
interface WireRun {
  readonly composition: RealComposition
  readonly parent: CompositionAgent
  readonly core: BtwCore
  readonly chunks: BtwChunk[]
  readonly parentBody: WireBody
  readonly lateralBody: WireBody
  readonly prepares: readonly PreparedLlmCall[]
  readonly warns: readonly string[]
}

/** Opções de {@link startWire}. */
interface StartWireOptions {
  /** Config do núcleo montado (parcial de `BtwConfig`). */
  readonly config?: DeepPartial<BtwConfig>
  /** Gancho antes de montar o núcleo (ex.: pré-registrar uma extensão). */
  readonly beforeCore?: (composition: RealComposition) => void
  /** Modelo da rota (padrão `deepseek-flash`). */
  readonly model?: string
}

/**
 * Sobe a composição real, faz UM turno do pai (1 pedido) e a pergunta lateral
 * (2.º pedido); devolve os corpos capturados e os artefatos do núcleo.
 * @param options - config do núcleo, gancho e modelo.
 * @returns o cenário pronto para as asserções (a composição é fechada pelo teste).
 */
async function startWire(options: StartWireOptions = {}): Promise<WireRun> {
  const composition = await composeReal({
    mock: { sequence: MOCK_SEQUENCE, successText: 'ok' },
    model: options.model ?? 'deepseek-flash',
    systemPrompt: 'You are a test assistant.',
    tools: [lookupTool()],
    sessionLog: true,
    persistence: false,
  })
  try {
    parentCounter += 1
    const parent = await composition.createParent(`wire-${parentCounter}`)
    await composition.send(parent, 'pergunta do pai')
    await waitForRequestCount(composition, 1, 'turno do pai (1 pedido)')
    options.beforeCore?.(composition)
    const prepares: PreparedLlmCall[] = []
    const warns: string[] = []
    const core = await mountCore(composition, options.config ?? {}, {
      warn: line => { warns.push(line) },
      streamSide: (prepared, sideOptions) => {
        prepares.push(prepared)
        return prepared.stream(sideOptions)
      },
    })
    const chunks = await collect(core.ask(String(parent.session.id), 'Why?'))
    await waitForRequestCount(composition, 2, 'chamada lateral (2.º pedido)')
    assertGrammar(chunks)
    asAccepted(chunks)
    asDone(chunks)
    return {
      composition,
      parent,
      core,
      chunks,
      parentBody: wireBody(composition.server, 0),
      lateralBody: wireBody(composition.server, 1),
      prepares,
      warns,
    }
  } catch (error) {
    await composition.close().catch(() => {})
    throw error
  }
}

/** Header de uma requisição capturada (nome em minúsculas). */
function headerOf(composition: RealComposition, index: number, name: string): string | undefined {
  const value = composition.server.requests[index]?.headers[name]
  return value === undefined ? undefined : String(value)
}

/** Falha se o corpo tiver alguma chave proibida para o lateral. */
function assertNoForbiddenSideKeys(body: WireBody): void {
  const serialized = JSON.stringify(body)
  for (const key of FORBIDDEN_SIDE_KEYS) {
    assert.equal(serialized.includes(`"${key}"`), false, `corpo lateral não pode conter ${key}`)
  }
}

describe('F4-02 W — fio real do adaptador DeepSeek', { skip: SKIP }, () => {
  it('W1 padrão: espelho do pai, sem cache_control/tool_choice e sem header de sessão', async () => {
    const run = await startWire()
    try {
      const report = comparePrefix(run.parentBody, run.lateralBody, { mode: 'append' })
      assert.equal(report.ok, true, `prefixo não é cache-safe: ${report.reasons.join('; ')}`)
      assert.equal(report.systemEqual, true)
      assert.equal(report.toolsEqual, true)
      assert.deepEqual(report.extraKeysInLateral, [], `chaves extras no lateral: ${report.extraKeysInLateral.join(',')}`)
      assertNoForbiddenSideKeys(run.lateralBody)
      assert.equal('dsh_session_log' in run.lateralBody, false, 'o upload do log nunca vai no lateral')
      // (A) o lateral pode não ter `dsh_session_log` (só existe com sessionId) e
      // NÃO pode ter chave que o pai não tenha.
      const parentKeys = new Set(Object.keys(run.parentBody))
      for (const key of Object.keys(run.lateralBody)) {
        assert.ok(parentKeys.has(key), `lateral acrescentou a chave ${key}`)
      }
      assert.equal(JSON.stringify(run.lateralBody).includes('cache_control'), false)
      assert.equal('tool_choice' in run.lateralBody, false)
      // (B) sessionId omitido (ADR-04/D1): sem header de sessão no lateral.
      assert.equal(headerOf(run.composition, 1, 'x-deepseek-harness-session-id'), undefined)
      assert.equal(typeof headerOf(run.composition, 0, 'x-deepseek-harness-session-id'), 'string', 'o pai manda o header')
      // (C) o teto do lateral é min(pai, 1536) e as tools continuam as do pai.
      assert.equal(
        Number(run.lateralBody.max_tokens),
        Math.min(Number(run.parentBody.max_tokens), 1536),
        'max_tokens = min(pai, 1536)',
      )
      assert.equal(JSON.stringify(run.lateralBody.tools), JSON.stringify(run.parentBody.tools))
      // (D) prepareCall real: sem stop no config resolvido.
      assert.equal(run.prepares.length, 1)
      assert.equal(run.prepares[0]?.config.stop, undefined, 'stop nunca no config do lateral')
    } finally {
      await run.composition.close()
    }
  })

  it('W2 pass-and-exclude: header de sessão com o id do pai e SEM dsh_session_log', async () => {
    const run = await startWire({ config: { sessionIdPolicy: 'pass-and-exclude' } })
    try {
      const parentSessionId = headerOf(run.composition, 0, 'x-deepseek-harness-session-id')
      const lateralSessionId = headerOf(run.composition, 1, 'x-deepseek-harness-session-id')
      assert.equal(typeof parentSessionId, 'string')
      assert.equal(lateralSessionId, parentSessionId, 'lateral envia o id da sessão-pai')
      assert.equal('dsh_session_log' in run.lateralBody, false, 'exclusão do upload registrada (ADR-04)')
      // O corpo continua o espelho do pai (só o header muda).
      const report = comparePrefix(run.parentBody, run.lateralBody, { mode: 'append' })
      assert.equal(report.ok, true, report.reasons.join('; '))
      assertNoForbiddenSideKeys(run.lateralBody)
    } finally {
      await run.composition.close()
    }
  })

  it('W3 toolChoiceNone:true ⇒ exatamente {"type":"none"} SÓ no pedido lateral', async () => {
    const run = await startWire({ config: { providerPolicy: { toolChoiceNone: true } } })
    try {
      assert.deepEqual(run.lateralBody['tool_choice'], { type: 'none' }, 'lateral com o opt-in')
      assert.equal('tool_choice' in run.parentBody, false, 'o pedido do pai (sem purpose) fica sem o campo')
      // `tools` idênticas: o opt-in não mexe no array.
      assert.equal(JSON.stringify(run.lateralBody.tools), JSON.stringify(run.parentBody.tools))
      // O espelho do resto do corpo continua igual.
      const report = comparePrefix(run.parentBody, run.lateralBody, { mode: 'append' })
      assert.equal(report.ok, true, report.reasons.join('; '))
      // Estado observável do opt-in.
      assert.deepEqual(run.core.providerPolicy(), { toolChoice: 'active' })
      assert.deepEqual(run.warns, [])
    } finally {
      await run.composition.close()
    }
  })

  it('W4 tool_choice já registrado por outro plugin ⇒ unavailable, sem exceção e sem o campo', async () => {
    const run = await startWire({
      config: { providerPolicy: { toolChoiceNone: true } },
      beforeCore: (composition) => {
        type Registry = { register(field: string, provider: unknown): () => unknown }
        const registry = (composition.ctx as unknown as { deepseekLlmApiExtensions: Registry }).deepseekLlmApiExtensions
        registry.register('tool_choice', { prepare: () => undefined })
      },
    })
    try {
      assert.equal('tool_choice' in run.lateralBody, false, 'sem o campo: o registro do outro plugin vence')
      assert.deepEqual(run.core.providerPolicy(), { toolChoice: 'unavailable' })
      assert.ok(
        run.warns.some(line => line.includes('tool-choice-extension-unavailable')),
        `avisos: ${run.warns.join(' | ')}`,
      )
      // O pedido continua sendo o espelho do pai.
      const report = comparePrefix(run.parentBody, run.lateralBody, { mode: 'append' })
      assert.equal(report.ok, true, report.reasons.join('; '))
    } finally {
      await run.composition.close()
    }
  })

  it('W5 sideEffort low: prepared.config com low e messages/tools/system do pai', async () => {
    const run = await startWire({ config: { model: { sideEffort: 'low' } } })
    try {
      assert.equal(run.prepares.length, 1)
      assert.equal(run.prepares[0]?.config.reasoningEffort, 'low', 'o esforço do lateral é opt-in e aplicado')
      // A representação de fio do esforço NÃO é afirmada; system/tools e o
      // prefixo de mensagens seguem idênticos ao pai.
      const report = comparePrefix(run.parentBody, run.lateralBody, { mode: 'append' })
      assert.equal(report.systemEqual, true)
      assert.equal(report.toolsEqual, true)
      // Só os campos do modelo podem divergir (o esforço muda `output_config`;
      // o `thinking` ligado/desligado é detalhe do adaptador).
      assert.ok(
        report.reasons.every(reason => reason.startsWith('campos do modelo diferentes')),
        `outras divergências: ${report.reasons.join('; ')}`,
      )
      assert.equal(JSON.stringify(run.lateralBody.messages?.slice(0, (run.parentBody.messages?.length ?? 1) - 1)),
        JSON.stringify(run.parentBody.messages?.slice(0, -1)), 'prefixo de mensagens idêntico ao pai')
      assert.match(JSON.stringify(run.lateralBody), /why\?/i, 'o sufixo com a pergunta está no corpo')
      // O aviso permanente do risco de cache (Q3) é emitido uma vez.
      assert.ok(
        run.warns.some(line => line.includes('side-effort-may-break-cache')),
        `avisos: ${run.warns.join(' | ')}`,
      )
      // A deduplicação por processo: uma segunda pergunta não repete a linha.
      const more = await collect(run.core.ask(String(run.parent.session.id), 'again?'))
      assertGrammar(more)
      const matching = run.warns.filter(line => line.includes('side-effort-may-break-cache'))
      assert.equal(matching.length, 1, `aviso deduplicado: ${run.warns.join(' | ')}`)
    } finally {
      await run.composition.close()
    }
  })
})
