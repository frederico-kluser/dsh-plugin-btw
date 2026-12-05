/**
 * C3 — matriz determinística (ROADMAP F5-01, PASSO 3): **turno aberto** (R1/R5,
 * ADR-0008) sob replay (`hang`+`readyFile` e lote de ferramentas com portões).
 *
 * (1) `hang`: pai `running`; a lateral é aceita com `openTurn:true`, o sufixo
 *     contém o texto parcial do stream do pai (`partial`), o prompt do pai fica
 *     SÓ no prefixo; fingerprint idêntico; `cancel({kind:'user'})` fecha o turno
 *     com `turn/end.reason.kind === 'aborted'`; inbox `[0,0]` o tempo todo.
 * (2) lote A rápida / B bloqueada (cauda `[assistant{A,B}, tool(A)]`): o
 *     prefixo lateral não tem o lote nem o `tool` de A; o sufixo cita `tool_b`;
 *     `serializerRulesOk` aceita o prefixo; o pai termina no MESMO estado de um
 *     2.º mundo idêntico SEM `/btw` (oráculo diferencial de `eventSignature`).
 * (3) lote A bloqueada / B rápida (cauda `[assistant{A,B}]`): nenhum
 *     `tool/result` antes da lateral; sufixo cita `tool_a`; diferencial igual.
 * (4) uma chamada pendente (`c3-single-tool`): mesmos asserts de prefixo/sufixo.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { asAccepted, asDone, assertGrammar } from './support/grammar.ts'
import { eventSignature, serializerRulesOk } from './_support/oracles.ts'
import { createWorld, textSide, worldSkip } from './_support/replay-world.ts'
import type { SideScript, World, WorldOptions } from './_support/replay-world.ts'
import { waitFor } from './_support/waits.ts'
import type { Gate } from './_support/waits.ts'

const skip = worldSkip()

/** Texto concatenado dos blocos `text` de uma mensagem do pedido. */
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

/** `toolCallId` de um evento `tool/result` (ou `undefined`). */
function toolResultCallId(event: { readonly type: string; readonly data: Record<string, unknown> }): string | undefined {
  if (event.type !== 'tool/result') return undefined
  const message = event.data['message']
  if (typeof message !== 'object' || message === null) return undefined
  const id = (message as { readonly toolCallId?: unknown }).toolCallId
  return id === undefined ? undefined : String(id)
}

/** Texto do último `assistant` do histórico derivado do pai. */
function lastAssistantText(world: World): string {
  const messages = world.agent.session.deriveMessages()
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'assistant') continue
    return (message.content ?? []).filter(block => block.type === 'text').map(block => block.text ?? '').join('')
  }
  return ''
}

/** Prefixo lateral (todas as mensagens menos o sufixo de UMA pergunta). */
function lateralPrefix(world: World, index = 0): readonly { readonly role?: unknown; readonly content?: unknown }[] {
  const side = world.sideCalls[index]
  if (side === undefined) assert.fail(`a lateral #${index + 1} não chegou ao listener`)
  return side.messages.slice(0, -1) as readonly { readonly role?: unknown; readonly content?: unknown }[]
}

/** Sufixo lateral (a última mensagem = a pergunta enquadrada). */
function lateralSuffix(world: World, index = 0): string {
  const side = world.sideCalls[index]
  if (side === undefined) assert.fail(`a lateral #${index + 1} não chegou ao listener`)
  return textOfMessage(side.messages.at(-1) as { readonly content?: unknown })
}

/** Portão pelo nome (falha nomeando-o quando ainda não existe). */
function gateOf(world: World, name: string): Gate {
  const found = world.gates[name]
  if (found === undefined) assert.fail(`o portão ${name} não foi criado`)
  return found
}

/** Asserções comuns de um pedido lateral em turno aberto. */
function assertOpenTurnLateral(world: World, marker: string): void {
  assert.equal(world.sideCalls.length, 1)
  const prefix = lateralPrefix(world)
  const verdict = serializerRulesOk(prefix)
  assert.equal(verdict.ok, true, `serializerRulesOk(prefixo): ${verdict.ok ? '' : verdict.reason}`)
  const prefixJson = JSON.stringify(prefix)
  assert.equal(prefixJson.includes('call_a'), false, 'o prefixo NÃO contém o assistant do lote (call_a)')
  assert.equal(prefixJson.includes('call_b'), false, 'o prefixo NÃO contém o assistant do lote (call_b)')
  assert.equal(prefix.some(message => message.role === 'tool'), false, 'o prefixo NÃO contém `tool` algum')
  const suffix = lateralSuffix(world)
  assert.match(suffix, new RegExp(marker), `o sufixo cita ${marker}`)
  assert.deepEqual(world.violations, [])
}

/** Executa um cenário com portão e devolve as assinaturas de eventos do pai. */
interface ScenarioOptions {
  /** `true` no mundo em que a lateral é disparada pelo teste. */
  readonly withBtw: boolean
  /** Nome do portão da ferramenta que o cenário bloqueia. */
  readonly gate: string
  /** Ferramentas do cenário (os mesmos nomes/portões nos dois mundos). */
  readonly tools: WorldOptions['tools']
  /** Scripts laterais (só no mundo com `/btw`). */
  readonly side?: readonly SideScript[]
  /** Observa o mundo no ponto em que o portão está fechado (antes de liberar). */
  readonly observe?: (world: World) => Promise<void>
}

/**
 * Roda o lote de ferramentas: espera o portão fechar, opcionalmente dispara a
 * lateral, libera o portão e espera o pai terminar. Devolve as assinaturas
 * estáveis dos eventos do pai (o oráculo diferencial do C3).
 */
async function runGatedScenario(options: ScenarioOptions): Promise<string[]> {
  const world = await createWorld({
    parent: 'c3-batch-ab',
    tools: options.tools,
    ...options.side === undefined ? {} : { side: options.side },
  })
  try {
    const running = world.runParent('lote paralelo A/B')
    await waitFor(
      () => world.gates[options.gate]?.isEntered === true,
      `o portão ${options.gate} fechar (ferramenta bloqueada)`,
      { deadlineMs: 15_000, diagnose: () => `toolRuns=${JSON.stringify(world.toolRuns)}` },
    )
    await options.observe?.(world)
    gateOf(world, options.gate).release()
    await running
    return world.events.map(eventSignature)
  } finally {
    await world.close()
  }
}

describe('C3 — turno aberto: hang, lote A/B e chamada pendente (replay T5)', { skip }, () => {
  it('C3(1) hang: lateral aceita com openTurn, sufixo com partial e cancel fecha aborted', { skip }, async (t) => {
    const world = await createWorld({ parent: 'c3-hang-stream', side: [textSide('SIDE_A1')] })
    try {
      world.startParent('pedido demorado do pai')
      await waitFor(() => world.agent.status === 'running', 'o pai entrar em running')
      await waitFor(
        () => world.core.inflightSummary(world.parentId)?.partialText.includes('partial') === true,
        'o tracker ver o texto parcial "partial" do stream do pai',
        { deadlineMs: 15_000 },
      )
      const before = await world.fingerprint()
      const result = await world.ask('o que está acontecendo?')
      const after = await world.fingerprint()

      assertGrammar(result.chunks)
      const accepted = asAccepted(result.chunks)
      const done = asDone(result.chunks)
      assert.equal(accepted.openTurn, true, 'R1: turno aberto no ACK')
      assert.equal(done.exchange.openTurn, true, 'openTurn do accepted × done')
      assert.equal(world.agent.status, 'running', 'o pai continua no turno')

      // Suíte: prompt do pai só no prefixo, texto parcial no sufixo.
      const prefix = lateralPrefix(world)
      assert.match(JSON.stringify(prefix), /pedido demorado do pai/, 'o prompt do pai está no prefixo')
      const suffix = lateralSuffix(world)
      assert.match(suffix, /partial/, 'o sufixo contém o texto parcial do pai')
      assert.equal(suffix.includes('pedido demorado do pai'), false, 'o prompt do pai NÃO entra no sufixo')
      const verdict = serializerRulesOk(prefix)
      assert.equal(verdict.ok, true, `serializerRulesOk(prefixo): ${verdict.ok ? '' : verdict.reason}`)
      assert.deepEqual(after, before, 'R1/K4: o pai (log/arquivo/inbox) não muda durante a lateral')
      assert.deepEqual(after.inbox, [0, 0], 'inbox do pai intocado')

      await world.cancelParent()
      const turnEnds = world.events.filter(event => event.type === 'turn/end')
      const lastEnd = turnEnds.at(-1)
      assert.ok(lastEnd !== undefined, 'o turno fechou')
      const reason = (lastEnd.data['reason'] ?? {}) as { readonly kind?: unknown }
      assert.equal(reason.kind, 'aborted', 'cancel({kind:"user"}) ⇒ turn/end aborted')
      t.diagnostic(
        `C3(1) openTurn=${String(done.exchange.openTurn)} suffixLen=${String(suffix.length)}`
        + ` events=${world.events.length} status=${world.agent.status}`,
      )
    } finally {
      await world.close()
    }
  })

  it('C3(2) lote A rápida/B bloqueada: prefixo sem o lote, sufixo cita tool_b e diferencial', { skip }, async (t) => {
    const tools: WorldOptions['tools'] = [
      { name: 'tool_a', result: 'A_DONE' },
      { name: 'tool_b', gate: true, result: 'B_DONE' },
    ]
    const world = await createWorld({
      parent: 'c3-batch-ab',
      tools,
      side: [textSide('SIDE_OPEN')],
    })
    let signatures: string[] = []
    try {
      const running = world.runParent('lote paralelo A/B')
      await waitFor(
        () => world.events.some(event => toolResultCallId(event) === 'call_a'),
        'o tool/result de call_a',
        { deadlineMs: 15_000 },
      )
      await waitFor(
        () => world.gates['tool_b']?.isEntered === true,
        'a ferramenta tool_b entrar (e bloquear)',
        { deadlineMs: 15_000, diagnose: () => `toolRuns=${JSON.stringify(world.toolRuns)}` },
      )
      assert.equal(world.events.some(event => toolResultCallId(event) === 'call_b'), false, 'B ainda sem resultado')

      const before = await world.fingerprint()
      const result = await world.ask('o que falta no lote?')
      const after = await world.fingerprint()
      assertGrammar(result.chunks)
      const done = asDone(result.chunks)
      assert.equal(done.exchange.openTurn, true)
      assertOpenTurnLateral(world, 'tool_b')
      assert.deepEqual(after, before, 'K4: lateral não altera o pai')

      gateOf(world, 'tool_b').release()
      await running
      assert.equal(lastAssistantText(world), 'PARENT_FINAL', 'depois do portão o pai conclui')
      signatures = world.events.map(eventSignature)
      t.diagnostic(`C3(2) prefix=${lateralPrefix(world).length} suffix=${lateralSuffix(world).length} events=${signatures.length}`)
    } finally {
      await world.close()
    }

    const control = await runGatedScenario({ withBtw: false, gate: 'tool_b', tools })
    assert.deepEqual(signatures, control, 'o turno do pai é IDÊNTICO com e sem /btw (eventSignature)')
  })

  it('C3(3) lote A bloqueada/B rápida: nenhum tool/result antes da lateral e diferencial', { skip }, async (t) => {
    const tools: WorldOptions['tools'] = [
      { name: 'tool_a', gate: true, result: 'A_DONE' },
      { name: 'tool_b', result: 'B_DONE' },
    ]
    const world = await createWorld({
      parent: 'c3-batch-ab',
      tools,
      side: [textSide('SIDE_OPEN')],
    })
    let signatures: string[] = []
    try {
      const running = world.runParent('lote paralelo A/B')
      await waitFor(
        () => world.gates['tool_a']?.isEntered === true,
        'a ferramenta tool_a entrar (e bloquear)',
        { deadlineMs: 15_000 },
      )
      await waitFor(() => (world.toolRuns['tool_b'] ?? 0) === 1, 'tool_b concluir rápido (fora de ordem do modelo)', {
        deadlineMs: 15_000,
      })
      assert.deepEqual(
        world.events.filter(event => event.type === 'tool/result').map(toolResultCallId),
        [],
        'resultados são comitados na ordem do modelo: nenhum tool/result ainda',
      )

      const before = await world.fingerprint()
      const result = await world.ask('o que falta no lote?')
      const after = await world.fingerprint()
      assertGrammar(result.chunks)
      const done = asDone(result.chunks)
      assert.equal(done.exchange.openTurn, true)
      assertOpenTurnLateral(world, 'tool_a')
      assert.deepEqual(after, before, 'K4: lateral não altera o pai')

      gateOf(world, 'tool_a').release()
      await running
      assert.equal(lastAssistantText(world), 'PARENT_FINAL')
      signatures = world.events.map(eventSignature)
      t.diagnostic(`C3(3) prefix=${lateralPrefix(world).length} toolRuns=${JSON.stringify(world.toolRuns)}`)
    } finally {
      await world.close()
    }

    const control = await runGatedScenario({ withBtw: false, gate: 'tool_a', tools })
    assert.deepEqual(signatures, control, 'o turno do pai é IDÊNTICO com e sem /btw (eventSignature)')
  })

  it('C3(4) uma chamada pendente: prefixo sem o assistant e sufixo cita a ferramenta', { skip }, async (t) => {
    const world = await createWorld({
      parent: 'c3-single-tool',
      tools: [{ name: 'tool_a', gate: true, result: 'A_DONE' }],
      side: [textSide('SIDE_OPEN')],
    })
    try {
      const running = world.runParent('uma ferramenta pendente')
      await waitFor(
        () => world.gates['tool_a']?.isEntered === true,
        'a ferramenta tool_a entrar (e bloquear)',
        { deadlineMs: 15_000 },
      )
      const before = await world.fingerprint()
      const result = await world.ask('e aí?')
      const after = await world.fingerprint()
      assertGrammar(result.chunks)
      const done = asDone(result.chunks)
      assert.equal(done.exchange.openTurn, true)
      assertOpenTurnLateral(world, 'tool_a')
      assert.deepEqual(after, before, 'K4: lateral não altera o pai')
      gateOf(world, 'tool_a').release()
      await running
      assert.equal(lastAssistantText(world), 'PARENT_FINAL')
      t.diagnostic(`C3(4) prefix=${lateralPrefix(world).length} suffix=${lateralSuffix(world).length}`)
    } finally {
      await world.close()
    }
  })
})
