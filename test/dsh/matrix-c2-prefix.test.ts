/**
 * C2 — matriz determinística (ROADMAP F5-01, PASSO 3): **paridade de prefixo**
 * (R3/G6) no nível de opções (replay) e no fio real (mock-server).
 *
 * (a) `c2-tool-turn` sob replay: `tools`/`toolHistory` do pedido lateral são
 *     deep-equal aos do último pedido do pai; `messages.slice(0, n_pai)` é o
 *     mesmo array; o sufixo são exatamente a resposta final do pai + a pergunta
 *     (`role:'user'`, ÚLTIMA mensagem); sem `system`/`toolChoice`; rota/effort
 *     iguais; `sessionId` omitido (ADR-0004 D1); `maxTokens` ≤ teto.
 * (b) follow-up (R7): a 2.ª lateral tem o MESMO prefixo da 1.ª; a 1.ª pergunta e
 *     a 1.ª resposta aparecem SÓ na última mensagem (sufixo).
 * (c) fio real (`llm-mock-server` + `composition.ts`, sem replay): `system`,
 *     `tools` e `messages.slice(0, n_pai)` byte-idênticos; sem `tool_choice`/
 *     `cache_control`/`dsh_session_log`; header de sessão conforme o ADR-0004.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { composeReal } from '../helpers/composition.ts'
import type { ToolFixtureOptions } from '../helpers/composition.ts'
import { assertPrefixParity, wireBody } from '../helpers/wire-diff.ts'
import { collect } from './support/grammar.ts'
import { mountCore, waitForRequestCount } from './support/world.ts'
import { createWorld, textSide, worldSkip } from './_support/replay-world.ts'
import type { World } from './_support/replay-world.ts'
import { waitFor } from './_support/waits.ts'

const skipWorld = worldSkip()
const skipAll = dshSkip()

/** Ferramenta `lookup` do cenário (mesma descrição das fixtures da F1-09). */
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

/** Texto concatenado dos blocos `text` de uma mensagem pré-serializadora. */
function textOfMessage(message: { readonly content?: unknown }): string {
  const content = Array.isArray(message.content) ? message.content : []
  return content
    .map(block => {
      if (typeof block !== 'object' || block === null) return ''
      const shape = block as { readonly type?: unknown; readonly text?: unknown }
      return shape.type === 'text' && typeof shape.text === 'string' ? shape.text : ''
    })
    .join('')
}

/** `true` quando um JSON contém a chave em qualquer profundidade (sem ordenar). */
function containsKey(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some(entry => containsKey(entry, key))
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return Object.hasOwn(record, key) || Object.values(record).some(entry => containsKey(entry, key))
}

/** Last `parentCalls` do mundo (com diagnóstico quando ausente). */
function lastParentCall(world: World): GenerateOptions {
  const call = world.parentCalls.at(-1)
  if (call === undefined) assert.fail('o pai não despachou nenhum pedido')
  return call
}

describe('C2 — paridade de prefixo: opções (replay) e fio real (mock)', { skip: skipWorld }, () => {
  it('C2(a) tools/toolHistory idênticos, prefixo igual e sufixo = resposta do pai + pergunta', { skip: skipWorld }, async (t) => {
    const world = await createWorld({
      parent: 'c2-tool-turn',
      tools: [{ name: 'lookup' }],
      side: [textSide('SIDE_ANSWER')],
    })
    try {
      await world.runParent('use a ferramenta lookup para a cor de deploy')
      assert.equal(world.parentCalls.length, 2, 'turno com ferramenta = dois pedidos do pai')
      assert.equal(Object.values(world.toolRuns)[0], 1, 'a ferramenta do pai executou UMA vez')

      const result = await world.ask('por que azul?')
      assert.equal(result.answer, 'SIDE_ANSWER')
      assert.equal(world.sideCalls.length, 1)
      const side = world.sideCalls[0] as GenerateOptions
      const parent = lastParentCall(world)

      // G6/R3: mesmas referências/valores de tools e toolHistory.
      assert.deepStrictEqual(side.tools, parent.tools, 'tools do lateral = tools do pai')
      assert.deepStrictEqual(side.toolHistory, parent.toolHistory, 'toolHistory do lateral = do pai')
      assert.ok(Array.isArray(side.tools) && side.tools.length > 0, 'o lateral mantém as tools (G6/R4)')

      // Prefixo: o mesmo array de mensagens, sem realocação semântica.
      const parentMessages = parent.messages
      const sideMessages = side.messages
      assert.ok(sideMessages.length > parentMessages.length, 'o sufixo acrescenta mensagens')
      assert.deepStrictEqual(
        sideMessages.slice(0, parentMessages.length),
        parentMessages,
        'messages.slice(0, n_pai) === messages do pai',
      )
      const extra = sideMessages.slice(parentMessages.length)
      assert.equal(extra.length, 2, 'sufixo = resposta final do pai + pergunta do usuário')
      assert.equal(extra[0]?.role, 'assistant', 'o que sobra começa na resposta final do pai')
      assert.equal(textOfMessage(extra[0] as { readonly content?: unknown }), 'PARENT_FINAL')
      assert.equal(extra[1]?.role, 'user', 'a ÚLTIMA mensagem é a pergunta lateral')
      assert.equal(sideMessages.at(-1), extra[1], 'a pergunta é a última mensagem')
      assert.match(textOfMessage(extra[1] as { readonly content?: unknown }), /por que azul\?/)

      // Controles do pedido: sem system/toolChoice; rota/effort espelhados.
      assert.equal(side.system, undefined, 'lateral sem `system` (nó 0 vai no histórico)')
      assert.equal('toolChoice' in side, false, 'lateral sem `toolChoice`')
      assert.equal(side.provider, parent.provider)
      assert.equal(side.model, parent.model)
      assert.equal(side.reasoningEffort, parent.reasoningEffort, 'effort herdado (ADR-0005)')
      assert.equal(side.purpose, 'btw')
      assert.equal(side.sessionId, undefined, 'ADR-0004 D1: sessionId omitido')
      assert.ok(
        typeof side.maxTokens === 'number' && side.maxTokens <= 1536,
        `maxTokens do lateral ≤ teto (${String(side.maxTokens)})`,
      )
      assert.deepEqual(world.violations, [])
      t.diagnostic(
        `C2(a) prefix=${parentMessages.length} extras=${extra.length}`
        + ` maxTokens=${String(side.maxTokens)} effort=${String(side.reasoningEffort)}`,
      )
    } finally {
      await world.close()
    }
  })

  it('C2(b) follow-up: 2.ª lateral mantém o prefixo e põe as trocas anteriores SÓ no sufixo', { skip: skipWorld }, async (t) => {
    const world = await createWorld({
      parent: 'c1-idle',
      side: [textSide('SIDE_A1'), textSide('SIDE_A2')],
    })
    try {
      await world.runParent('pergunta do pai')
      const first = await world.ask('Q1_SENTINEL')
      const second = await world.ask('Q2_SENTINEL')
      assert.equal(first.answer, 'SIDE_A1')
      assert.equal(second.answer, 'SIDE_A2')
      assert.equal(world.sideCalls.length, 2)

      const firstCall = world.sideCalls[0] as GenerateOptions
      const secondCall = world.sideCalls[1] as GenerateOptions
      const shared = firstCall.messages.length - 1
      assert.deepStrictEqual(
        secondCall.messages.slice(0, shared),
        firstCall.messages.slice(0, shared),
        'o prefixo da 2.ª lateral é o MESMO da 1.ª',
      )
      const firstLast = textOfMessage(firstCall.messages.at(-1) as { readonly content?: unknown })
      const secondLast = textOfMessage(secondCall.messages.at(-1) as { readonly content?: unknown })
      assert.match(firstLast, /Q1_SENTINEL/, 'a 1.ª pergunta está no sufixo da 1.ª')
      assert.notEqual(firstLast, secondLast, 'o sufixo muda entre as laterais')
      // R7: a 1.ª troca viaja APENAS na última mensagem da 2.ª.
      assert.match(secondLast, /Q1_SENTINEL/, 'histórico lateral no sufixo da 2.ª')
      assert.match(secondLast, /SIDE_A1/, 'a 1.ª resposta vai no sufixo da 2.ª')
      const secondPrefixJson = JSON.stringify(secondCall.messages.slice(0, -1))
      assert.equal(secondPrefixJson.includes('Q1_SENTINEL'), false, 'prefixo da 2.ª sem a 1.ª pergunta')
      assert.equal(secondPrefixJson.includes('SIDE_A1'), false, 'prefixo da 2.ª sem a 1.ª resposta')
      assert.deepEqual(world.violations, [])
      t.diagnostic(`C2(b) sideCalls=${world.sideCalls.length} shared=${shared} lastLen=${String(secondLast.length)}`)
    } finally {
      await world.close()
    }
  })
})

describe('C2c — paridade no FIO real (mock-server, sem replay)', { skip: skipAll }, () => {
  it('C2(c) system/tools/prefixo byte-idênticos; sem tool_choice/cache_control/dsh_session_log', { skip: skipAll }, async (t) => {
    const composition = await composeReal({
      mock: {
        sequence: ['tool_call_success', 'success', 'success'],
        toolName: 'lookup',
        toolArguments: '{"key":"deploy-color"}',
      },
      model: 'mock-model',
      tools: [lookupTool()],
      sessionLog: true,
      persistence: false,
    })
    try {
      const parent = await composition.createParent('c2c-wire')
      await composition.send(parent, 'use a ferramenta lookup para a cor de deploy')
      await waitForRequestCount(composition, 2, 'o pai terminou o turno com ferramenta (2 pedidos)')
      await waitFor(() => composition.server.requests.length === 2, '2 pedidos do pai no mock')

      const core = await mountCore(composition)
      const chunks = await collect(core.ask(String(parent.session.id), 'Why?'))
      const done = chunks.at(-1)
      assert.equal(done?.kind, 'done', 'a lateral concluiu')
      await waitForRequestCount(composition, 3, 'o pedido lateral chegou ao mock')
      assert.equal(composition.server.requests.length, 3)

      const parentBody = wireBody(composition.server, 1)
      const lateralBody = wireBody(composition.server, 2)
      const parentMessages = parentBody.messages ?? []
      const lateralMessages = lateralBody.messages ?? []
      assert.ok(lateralMessages.length > parentMessages.length, 'sufixo presente no corpo lateral')

      // Byte-a-byte: system, tools e o prefixo de mensagens.
      assert.equal(JSON.stringify(lateralBody.system), JSON.stringify(parentBody.system), '`system` byte-idêntico')
      assert.equal(JSON.stringify(lateralBody.tools), JSON.stringify(parentBody.tools), '`tools` byte-idênticas')
      assert.equal(
        JSON.stringify(lateralMessages.slice(0, parentMessages.length)),
        JSON.stringify(parentMessages),
        '`messages.slice(0, n_pai)` byte-idênticas',
      )
      const report = assertPrefixParity(parentBody, lateralBody, { mode: 'append' })
      assert.equal(report.extraKeysInLateral.length, 0, `chaves extras: ${report.extraKeysInLateral.join(',')}`)

      // Controles ausentes no corpo lateral.
      assert.equal('tool_choice' in lateralBody, false, 'sem tool_choice')
      assert.equal(containsKey(lateralBody, 'cache_control'), false, 'sem cache_control')
      assert.equal('dsh_session_log' in lateralBody, false, 'a lateral nunca leva dsh_session_log')
      assert.equal('dsh_session_log' in parentBody, true, 'o PAI leva dsh_session_log (session-log montado)')

      // Header de sessão per ADR-0004 D1 (`omit`).
      const parentRecord = composition.server.requests[1]
      const lateralRecord = composition.server.requests[2]
      const headerOf = (record: { readonly headers: Readonly<Record<string, unknown>> } | undefined, name: string): unknown =>
        record === undefined ? undefined : record.headers[name]
      assert.equal(typeof headerOf(parentRecord, 'x-deepseek-harness-user-id'), 'string')
      assert.equal(
        headerOf(lateralRecord, 'x-deepseek-harness-session-id'),
        undefined,
        "ADR-0004 D1: 'omit' ⇒ sem header de sessão no lateral",
      )
      t.diagnostic(
        `C2(c) requests=${composition.server.requests.length} shared=${report.sharedMessages}`
        + ` fusedLast=${String(report.fusedLast)}`,
      )
    } finally {
      await composition.close()
    }
  })
})
