/**
 * (A) Paridade de prefixo byte-a-byte no fio real — R3 (ROADMAP F1-09,
 * PASSO 2; ADR-03/04/06; §7.3 R3).
 *
 * Matriz: `model` × `sessionIdPolicy` × ferramenta adicionada no meio ×
 * `suffixFraming` (16 células, um `it` por célula) + 4 testes de MUTAÇÃO que
 * provam que `assertPrefixParity` não é vacuoso (remove `tools`, injeta
 * `system`, altera 1 byte do 1.º `user` e troca a ordem das 2 primeiras
 * mensagens — cada mutação tem de lançar nomeando o motivo).
 *
 * Cenário único (documentado): pai real com turno 1 usando `lookup`, opcional
 * `registerTool(late_tool)` no meio, turno 2 com raciocínio e, por fim,
 * `ask('Why?')` dentro de `assertZeroWrite`.
 *
 * `sequence` do mock (consumo por ORDEM DE CHEGADA): `tool_call_success`
 * (pai passo 1) → `success` (pai passo 2) → `reasoning_success` (pai turno 2) →
 * `success` (lateral). `server.requests[2]` é o último pedido do pai e
 * `server.requests[3]` o lateral.
 */

import { describe, it } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { SESSION_ID_POLICIES, SUFFIX_FRAMINGS } from '../../src/shared/config.ts'
import type { SessionIdPolicy, SuffixFraming } from '../../src/shared/config.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { composeReal } from '../helpers/composition.ts'
import type { CompositionAgent, RealComposition, ToolFixtureOptions } from '../helpers/composition.ts'
import { eventsOf, snapshotWorld } from '../helpers/diff-session.ts'
import { assertPrefixParity, compareOptionsPrefix, wireBody } from '../helpers/wire-diff.ts'
import type { WireBody } from '../helpers/wire-diff.ts'
import {
  asAccepted, asDone, assertGrammar, collect,
} from './support/grammar.ts'
import {
  assertZeroWrite, installStreamRecorder, lastWireText, mountCore, retryFixtureFlake,
  waitForRequestCount, type StreamRecorder,
} from './support/world.ts'

const skipWorld = dshSkip()

/** Modelos da matriz: um sem catálogo (`mock-model`) e o `deepseek-flash`. */
const MODELS = ['mock-model', 'deepseek-flash'] as const
type Model = (typeof MODELS)[number]

/** `sequence` do mock do cenário (por ordem de chegada). */
const SEQUENCE = ['tool_call_success', 'success', 'reasoning_success', 'success'] as const

/** Teto de saída do lateral (ADR-03/F0-GATE). */
const SIDE_MAX_TOKENS = 1536

/** Ferramenta declarada antes do 1.º turno do pai. */
function lookupTool(): ToolFixtureOptions {
  return {
    name: 'lookup',
    description: 'Look up one stored value by key.',
    parameters: { key: { type: 'string', description: 'The key to look up.' } },
    async execute(args) {
      return [{ type: 'text', text: `value(${String(args['key'])}) = azul` }]
    },
  }
}

/** Ferramenta registrada NO MEIO da sessão (dimensão `toolAdded`). */
function lateTool(): ToolFixtureOptions {
  return {
    name: 'late_tool',
    description: 'Registered mid-session.',
    parameters: { note: { type: 'string', description: 'A note.' } },
    async execute() {
      return [{ type: 'text', text: 'late' }]
    },
  }
}

/** Uma célula da matriz. */
interface ParityCell {
  readonly model: Model
  readonly policy: SessionIdPolicy
  readonly toolAdded: boolean
  readonly framing: SuffixFraming
}

/** Dados de uma execução de célula. */
interface ParityRun {
  readonly composition: RealComposition
  readonly parent: CompositionAgent
  readonly chunks: BtwChunk[]
  readonly recorder: StreamRecorder
}

/**
 * Executa o cenário completo de uma célula e devolve os artefatos para o
 * oráculo (a composição é fechada pelo `it`).
 */
async function runParityCell(t: TestContext, cell: ParityCell): Promise<ParityRun> {
  const composition = await composeReal({
    mock: {
      sequence: [...SEQUENCE],
      toolName: 'lookup',
      toolArguments: '{"key":"deploy-color"}',
    },
    model: cell.model,
    systemPrompt: 'You are a test assistant.',
    tools: [lookupTool()],
    sessionLog: true,
    persistence: false,
  })
  try {
    const recorder = installStreamRecorder(composition.ctx)
    const parent = await composition.createParent(`a-${cell.model}-${cell.policy}-${String(cell.toolAdded)}-${cell.framing}`)
    const diagnose = (): string => {
      const events = eventsOf(parent.session)
      const last = events.at(-1) as { type?: string; data?: { reason?: unknown } } | undefined
      return `llm/stream=${recorder.options.length} requests=${composition.server.requests.length}`
        + ` lastEvent=${String(last?.type ?? '-')}/${JSON.stringify(last?.data?.reason ?? '').slice(0, 160)}`
    }
    await composition.send(parent, 'use a ferramenta lookup para a cor de deploy')
    await waitForRequestCount(composition, 2, 'turno 1 do pai (2 pedidos)', { diagnose })
    if (cell.toolAdded) composition.registerTool(lateTool())
    await composition.send(parent, 'e agora?')
    await waitForRequestCount(composition, 3, 'turno 2 do pai (3.º pedido)', { diagnose })
    const before = await snapshotWorld(composition, parent.session)
    const core = await mountCore(composition, {
      sessionIdPolicy: cell.policy,
      suffixFraming: cell.framing,
    })
    const chunks = await collect(core.ask(String(parent.session.id), 'Why?'))
    const after = await snapshotWorld(composition, parent.session)
    const label = `A-${cell.model}-${cell.policy}-tool${String(cell.toolAdded)}-${cell.framing}`
    assertZeroWrite(t, before, after, label)
    return { composition, parent, chunks, recorder }
  } catch (error) {
    await composition.close().catch(() => {})
    throw error
  }
}

/** Cabeçalho do registro de uma requisição capturada. */
type Headers = Readonly<Record<string, unknown>>

/** Lê um header como string (ou `undefined`). */
function headerOf(record: { readonly headers: Headers } | undefined, name: string): string | undefined {
  const value = record?.headers[name]
  return value === undefined ? undefined : String(value)
}

/**
 * Oraculo da célula: reporta a paridade no fio, as invariantes de controles e a
 * comparação pré-serializadora.
 */
function assertCellInvariants(
  t: TestContext,
  cell: ParityCell,
  run: ParityRun,
): void {
  const { composition, parent, chunks, recorder } = run
  const requests = composition.server.requests
  t.diagnostic(
    `A trace=${requests.map(request => request.behavior).join('→')}`
    + ` chunks=${chunks.map(chunk => chunk.kind).join(',')}`,
  )
  assert.equal(requests.length, 4, `esperava 4 pedidos (3 do pai + lateral), capturei ${requests.length}`)
  assertGrammar(chunks)
  const accepted = asAccepted(chunks)
  assert.equal(accepted.openTurn, false, 'pai ocioso nesta célula')
  assert.equal(accepted.route.provider, 'deepseek-official')
  assert.equal(accepted.route.model, cell.model)
  assert.equal(accepted.route.effort, 'high', 'esforço herdado do pai (ADR-05)')
  const done = asDone(chunks)
  assert.equal(done.exchange.openTurn, false)

  const parentBody = wireBody(composition.server, requests.length - 2)
  const lateralBody = wireBody(composition.server, requests.length - 1)

  // (1) paridade byte-a-byte no fio (system/tools/model/thinking/output_config+mensagens)
  const report = assertPrefixParity(parentBody, lateralBody, { mode: 'append' })
  assert.equal(report.fusedLast, false, 'turno fechado: nada funde na última mensagem do pai')
  assert.equal(report.systemEqual, true)
  assert.equal(report.toolsEqual, true)
  assert.equal(report.modelFieldsEqual, true)
  assert.deepEqual(
    report.extraKeysInLateral,
    [],
    `chaves fora da linha de base no corpo lateral: ${report.extraKeysInLateral.join(',')}`,
  )
  assert.equal('dsh_session_log' in lateralBody, false, 'o corpo lateral nunca leva o upload do log do pai')

  // (2) tools não vazias, iguais às do pai, sem `tool_choice`
  assert.ok(Array.isArray(lateralBody.tools) && lateralBody.tools.length > 0, 'o lateral mantém as tools do pai')
  assert.equal('tool_choice' in lateralBody, false)
  assert.equal('toolChoice' in lateralBody, false)
  assert.equal(JSON.stringify(lateralBody.tools), JSON.stringify(parentBody.tools))

  // (3) o ÚNICO controle que difere: max_tokens do lateral = min(pai, 1536)
  assert.equal(
    Number(lateralBody.max_tokens),
    Math.min(Number(parentBody.max_tokens), SIDE_MAX_TOKENS),
    'max_tokens do lateral limitado pelo teto do ADR-03',
  )

  // (4) sufixo único e terminando na pergunta
  assert.match(lastWireText(lateralBody), /Why\?/)

  // (5) headers por política (ADR-04) e atribuição
  const parentRecord = requests[requests.length - 2]
  const lateralRecord = requests[requests.length - 1]
  const parentUserId = headerOf(parentRecord, 'x-deepseek-harness-user-id')
  assert.equal(typeof parentUserId, 'string', 'x-deepseek-harness-user-id presente no pai')
  assert.equal(headerOf(lateralRecord, 'x-deepseek-harness-user-id'), parentUserId)
  assert.equal(headerOf(lateralRecord, 'x-deepseek-harness-compact'), undefined, 'lateral nunca é compaction')
  const lateralSessionId = headerOf(lateralRecord, 'x-deepseek-harness-session-id')
  if (cell.policy === 'omit') {
    assert.equal(lateralSessionId, undefined, "política 'omit': sem header de sessão no lateral")
  } else {
    assert.equal(lateralSessionId, String(parent.session.id), "política 'pass-and-exclude': header = id do pai")
    assert.equal(headerOf(parentRecord, 'x-deepseek-harness-session-id'), String(parent.session.id))
  }
  const parentBeta = headerOf(parentRecord, 'anthropic-beta')
  assert.equal(headerOf(lateralRecord, 'anthropic-beta'), parentBeta, 'anthropic-beta igual')
  if (cell.toolAdded && cell.model === 'deepseek-flash') {
    assert.equal(typeof parentBeta, 'string', 'tool-addition materializado ⇒ anthropic-beta presente')
  }

  // (6) nível pré-serializador: listener passivo de `llm/stream`
  assert.equal(recorder.options.length, 4, `llm/stream: ${recorder.options.length} despachos`)
  const parentOptions = recorder.options[2] as GenerateOptions
  const lateralOptions = recorder.options[3] as GenerateOptions
  const pre = compareOptionsPrefix(parentOptions, lateralOptions)
  assert.equal(pre.toolsEqual, true, 'tools iguais pré-serializador')
  assert.equal(pre.toolHistoryEqual, true, 'toolHistory igual pré-serializador')
  assert.equal(pre.systemAbsent, true, 'lateral sem `system` (o nó 0 vai no histórico)')
  assert.equal(
    pre.sharedMessages,
    pre.parentMessages,
    `pré-serializador: ${pre.sharedMessages}/${pre.parentMessages} mensagens compartilhadas`,
  )
  assert.equal(lateralOptions.purpose, 'btw')
  assert.equal('toolChoice' in lateralOptions, false)
  assert.equal(lateralOptions.sessionId === undefined, cell.policy === 'omit')

  // Diagnóstico do ADR-06 (Q2): fusão da última mensagem por cenário
  t.diagnostic(
    `A cell=${cell.model}/${cell.policy}/tool${String(cell.toolAdded)}/${cell.framing}`
    + ` fusedLast=${String(report.fusedLast)} shared=${report.sharedMessages}`
    + ` max_tokens=${String(parentBody.max_tokens)}→${String(lateralBody.max_tokens)}`
    + ` beta=${parentBeta ?? 'none'} turn=${String(done.exchange.openTurn)}`,
  )
}

// ────────────────────────────────────────────────────────────────────────────
// Matriz (A): 16 células
// ────────────────────────────────────────────────────────────────────────────

for (const model of MODELS) {
  for (const policy of SESSION_ID_POLICIES) {
    for (const toolAdded of [false, true]) {
      for (const framing of SUFFIX_FRAMINGS) {
        const cell: ParityCell = { model, policy, toolAdded, framing }
        it(
          `A ${model} · ${policy} · tool=${String(toolAdded)} · ${framing}: prefixo no fio é cache-safe`,
          { skip: skipWorld },
          async (t) => {
            const label = `A-${model}-${policy}-tool${String(toolAdded)}-${framing}`
            const run = await retryFixtureFlake(() => runParityCell(t, cell), {
              onRetry: (error, attempt) => t.diagnostic(`${label} retry=${attempt} motivo=${error.message.slice(0, 240)}`),
            })
            try {
              assertCellInvariants(t, cell, run)
            } finally {
              run.recorder.dispose()
              await run.composition.close()
            }
          },
        )
      }
    }
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Mutações: o oráculo detecta cada violação (não é vacuoso)
// ────────────────────────────────────────────────────────────────────────────

/**
 * Executa o cenário e injeta UMA mutação no pedido lateral via `deps.streamSide`;
 * exige `done` e devolve os corpos capturados.
 */
async function runMutation(
  mutation: {
    readonly model: Model
    readonly mutate: (options: GenerateOptions, parentId: string) => GenerateOptions
  },
): Promise<{ readonly parentBody: WireBody; readonly lateralBody: WireBody; readonly chunks: BtwChunk[] }> {
  const composition = await composeReal({
    mock: {
      sequence: [...SEQUENCE],
      toolName: 'lookup',
      toolArguments: '{"key":"deploy-color"}',
    },
    model: mutation.model,
    systemPrompt: 'You are a test assistant.',
    tools: [lookupTool()],
    sessionLog: true,
    persistence: false,
  })
  try {
    const parent = await composition.createParent('a-mutation')
    await composition.send(parent, 'use a ferramenta lookup para a cor de deploy')
    await waitForRequestCount(composition, 2, 'mutação: turno 1 do pai (2 pedidos)')
    await composition.send(parent, 'e agora?')
    await waitForRequestCount(composition, 3, 'mutação: turno 2 do pai (3.º pedido)')
    const core = await mountCore(composition, {}, {
      streamSide: (prepared, options) => prepared.stream(mutation.mutate(options, String(parent.session.id))),
    })
    const chunks = await collect(core.ask(String(parent.session.id), 'Why?'))
    assertGrammar(chunks)
    asDone(chunks)
    const n = composition.server.requests.length
    assert.equal(n, 4)
    return {
      parentBody: wireBody(composition.server, n - 2),
      lateralBody: wireBody(composition.server, n - 1),
      chunks,
    }
  } finally {
    await composition.close()
  }
}

/** `mutate` que remove as `tools` do pedido lateral. */
function removeTools(options: GenerateOptions): GenerateOptions {
  return { ...options, tools: undefined }
}

/** `mutate` que injeta um `system` no pedido lateral. */
function injectSystem(options: GenerateOptions): GenerateOptions {
  return { ...options, system: 'system injetado pela mutação' }
}

/** `mutate` que altera 1 caractere do 1.º `user` do prefixo. */
function changeFirstUser(options: GenerateOptions): GenerateOptions {
  let changed = false
  const messages = options.messages.map((message) => {
    if (changed || message.role !== 'user') return message
    changed = true
    const content = message.content.map(block => block.type === 'text'
      ? { ...block, text: `${block.text}~` }
      : block)
    return { ...message, content } as unknown as typeof message
  })
  assert.equal(changed, true, 'mutação precisava de um user no prefixo')
  return { ...options, messages } as GenerateOptions
}

/** `mutate` que troca a ordem das 2 primeiras mensagens (system × 1.º user). */
function swapFirstTwo(options: GenerateOptions): GenerateOptions {
  const messages = [...options.messages]
  assert.ok(messages.length >= 2, 'mutação precisa de 2 mensagens')
  const first = messages[0] as (typeof messages)[number]
  const second = messages[1] as (typeof messages)[number]
  assert.equal(first.role, 'system', 'a 1.ª mensagem é o nó 0 de sistema')
  assert.equal(second.role, 'user', 'a 2.ª mensagem é o 1.º user')
  messages[0] = second
  messages[1] = first
  return { ...options, messages } as GenerateOptions
}

describe('A mutações: assertPrefixParity detecta cada violação', { skip: skipWorld }, () => {
  it('remove tools ⇒ lança nomeando "tools"', async () => {
    const { parentBody, lateralBody } = await retryFixtureFlake(
      () => runMutation({ model: 'mock-model', mutate: removeTools }),
    )
    assert.throws(
      () => assertPrefixParity(parentBody, lateralBody),
      (error: unknown) => error instanceof Error && /tools/.test(error.message),
      'a mutação de tools TEM de ser detectada',
    )
  })

  it('injeta system ⇒ lança nomeando "system"', async () => {
    const { parentBody, lateralBody } = await retryFixtureFlake(
      () => runMutation({ model: 'mock-model', mutate: injectSystem }),
    )
    assert.throws(
      () => assertPrefixParity(parentBody, lateralBody),
      (error: unknown) => error instanceof Error && /system/.test(error.message),
      'a mutação de system TEM de ser detectada',
    )
  })

  it('altera 1 caractere do 1.º user ⇒ lança nomeando a mensagem 0', async () => {
    const { parentBody, lateralBody } = await retryFixtureFlake(
      () => runMutation({ model: 'mock-model', mutate: changeFirstUser }),
    )
    assert.throws(
      () => assertPrefixParity(parentBody, lateralBody),
      (error: unknown) => error instanceof Error && /mensagem 0 do prefixo diferente/.test(error.message),
      'a mutação de 1 byte TEM de ser detectada',
    )
  })

  it('troca a ordem das 2 primeiras mensagens ⇒ lança nomeando a mensagem 1', async () => {
    // `deepseek-flash` declara `systemPromptUpdate: 'in-history'`: a troca move a
    // atualização de sistema para DEPOIS do 1.º user no fio, mudando os bytes.
    // (Na rota sem catálogo o texto de sistema colapsa num único campo `system`,
    // então a mesma troca seria invisível no fio — fato do ADR-06/Q2.)
    const { parentBody, lateralBody } = await retryFixtureFlake(
      () => runMutation({ model: 'deepseek-flash', mutate: swapFirstTwo }),
    )
    assert.throws(
      () => assertPrefixParity(parentBody, lateralBody),
      (error: unknown) => error instanceof Error && /mensagem 1 do prefixo diferente/.test(error.message),
      'a mutação de ordem TEM de ser detectada',
    )
  })
})
