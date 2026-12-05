/**
 * Camada D do desempenho (ROADMAP F5-05, PASSO 4): concorrência entre sessões,
 * limites e impacto no turno do pai (R1).
 *
 * **Concorrência** (`composeReal`: `AgentLoop` real + agentes reais): 5 pais
 * segurados por *gate* numa ferramenta de fixture; 4 `/btw` em voo ⇒
 * `maxInFlight === 4`, cada resposta carrega o marcador da PRÓPRIA sessão (zero
 * *cross-talk*), nenhum `btw/busy` entre os 4; a 5.ª sessão e o `ask` duplo na
 * mesma sessão recebem `btw/busy` imediato; liberado o *gate*, os pais terminam
 * normalmente.
 *
 * **Impacto no pai** (R1): turno do pai com `AgentLoop` real (3 passos de
 * 100 ms no roteiro + 2 ferramentas de 50 ms ≈ 400 ms) medido 30× COM e 30× SEM
 * 2 `/btw` concorrentes (60 ms cada), interleavados pelo PRNG com semente
 * 0xBEEF e 5 de aquecimento: `median(com) ≤ median(sem) × 1,05 + 5 ms` e
 * `p95(com) ≤ p95(sem) × 1,15 + 10 ms`; a assinatura de eventos do pai
 * (sequência de tipos) é idêntica.
 */

import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import type { BtwChunk } from '../../src/shared/wire.ts'
import { BtwCore } from '../../src/host/service.ts'
import { percentile, summarize } from './_support/stats.ts'
import { preflight } from './_support/preflight.ts'
import { drain, modelDelay, PERF_SEED, until } from './_support/world.ts'
import { composeReal } from '../helpers/composition.ts'
import type { CompositionAgent, RealComposition, ToolFixtureOptions } from '../helpers/composition.ts'
import { eventsOf } from '../helpers/diff-session.ts'
import { chunksOf } from '../helpers/scripted-adapter.ts'
import type { ScriptedBlock } from '../helpers/scripted-adapter.ts'
import { createPrng } from '../helpers/prng.ts'

/** Forma estrutural do waterfall `llm/stream` do Cordis (prepend). */
interface LlmStreamSource {
  on(
    name: 'llm/stream',
    listener: (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>,
    options?: { prepend?: boolean },
  ): () => unknown
}

/** Instala um listener `llm/stream` prepend e devolve o desassinador. */
function onLlmStream(
  ctx: Context,
  listener: (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>,
): () => void {
  const off = (ctx as unknown as LlmStreamSource).on('llm/stream', listener, { prepend: true })
  return () => { off() }
}

/** `purpose` do pedido como string (o `/btw` usa `'btw'`; o pai omite). */
function purposeOf(options: GenerateOptions): string | undefined {
  const purpose = (options as { purpose?: unknown }).purpose
  return typeof purpose === 'string' ? purpose : undefined
}

/** Id da sessão do pedido do pai (`loop.request-shape` passa `sessionId`). */
function sessionIdOf(options: GenerateOptions): string | undefined {
  const sessionId = (options as { sessionId?: unknown }).sessionId
  return typeof sessionId === 'string' ? sessionId : undefined
}

/** Texto do último bloco `user` do pedido (o sufixo lateral). */
function lastUserText(options: GenerateOptions): string {
  const last = options.messages.at(-1) as { content?: readonly { type?: string; text?: string }[] } | undefined
  return (last?.content ?? []).map(block => (block.type === 'text' ? block.text ?? '' : '')).join('')
}

/** Passo do roteiro do pai: ferramenta ou texto, sempre com atraso-modelo. */
type ParentStep = { readonly kind: 'tool' } | { readonly kind: 'text' }

/** Texto final da resposta do pai no roteiro. */
const PARENT_FINAL_TEXT = 'PARENT-FINAL'

/** Gera um turno roteirizado do pai (tool-call ou texto) com id único. */
function parentTurn(step: ParentStep, sessionId: string, counter: number): readonly ScriptedBlock[] {
  if (step.kind === 'tool') {
    return [{ type: 'tool-call', id: `call-${sessionId}-${counter}`, name: 'slow', arguments: '{}' }]
  }
  return [{ type: 'text', text: PARENT_FINAL_TEXT }]
}

/** Gerador de chunks do turno do pai, com o atraso-modelo ANTES do 1.º chunk. */
async function* parentChunks(
  blocks: readonly ScriptedBlock[],
  delayMs: number,
  signal?: AbortSignal,
): AsyncGenerator<StreamChunk> {
  if (delayMs > 0) await modelDelay(delayMs)
  yield* chunksOf({ blocks: [...blocks] }, signal)
}

/** Roteiro do pai + atraso-modelo por passo. */
interface ParentScript {
  readonly steps: readonly ParentStep[]
  readonly delayMs: number
}

/** Instala o roteiro do pai (purpose ausente): passo por sessão, em ordem. */
function installParentScript(ctx: Context, script: ParentScript): () => void {
  const counters = new Map<string, number>()
  return onLlmStream(ctx, (options, next) => {
    if (purposeOf(options) !== undefined) return next()
    const sessionId = sessionIdOf(options) ?? 'unknown'
    const stepIndex = counters.get(sessionId) ?? 0
    counters.set(sessionId, stepIndex + 1)
    const step = script.steps[stepIndex % script.steps.length] as ParentStep
    const blocks = parentTurn(step, sessionId, stepIndex)
    return parentChunks(blocks, script.delayMs, options.signal)
  })
}

/** Opções do roteiro lateral. */
interface SideScriptOptions {
  /** Atraso-modelo antes do 1.º chunk (ms). */
  readonly delayMs: number
  /** Deriva a resposta do texto da pergunta (marcador de cross-talk). */
  readonly answerFrom?: (userText: string) => string | undefined
  /** Texto padrão. */
  readonly text?: string
}

/** Instala o roteiro lateral (`purpose === 'btw'`). */
function installSideScript(ctx: Context, options: SideScriptOptions): () => void {
  return onLlmStream(ctx, (request, next) => {
    if (purposeOf(request) !== 'btw') return next()
    const marker = options.answerFrom?.(lastUserText(request))
    const answer = marker ?? options.text ?? 'SIDE-OK'
    const blocks: readonly ScriptedBlock[] = [{ type: 'text', text: answer }]
    return parentChunks(blocks, options.delayMs, request.signal)
  })
}

/** Abre um gate já resolvível (substitui `sleep` na concorrência). */
function openGate(): { readonly until: Promise<void>; release(): void } {
  let release: () => void = () => {}
  const until = new Promise<void>((resolve) => { release = resolve })
  return { until, release }
}

/** Ferramenta de fixture que segura o pai até o gate abrir. */
function gateTool(onEnter: () => void, gate: { readonly until: Promise<void> }): ToolFixtureOptions {
  return {
    name: 'slow',
    description: 'Segura o turno do pai até o gate do teste abrir.',
    parameters: {},
    async execute() {
      onEnter()
      await gate.until
      return [{ type: 'text' as const, text: 'gate released' }]
    },
  }
}

/** Ferramenta de fixture com atraso-modelo (impacto no pai). */
function latencyTool(delayMs: number): ToolFixtureOptions {
  return {
    name: 'slow',
    description: 'Ferramenta com latência conhecida.',
    parameters: {},
    async execute() {
      await modelDelay(delayMs)
      return [{ type: 'text' as const, text: 'tool done' }]
    },
  }
}

/** Duração de um turno do pai (ms, relógio monotônico). */
async function measureTurn(composition: RealComposition, agent: CompositionAgent, text: string): Promise<number> {
  const started = performance.now()
  await composition.send(agent, text)
  return performance.now() - started
}

/** Assinatura de eventos (tipos) de um turno medido. */
function eventSignature(session: Session, before: number): string[] {
  return eventsOf(session).slice(before).map(event => event.type)
}

describe('F5-05 camada D — concorrência entre sessões', () => {
  before(() => {
    preflight()
    console.log(`PERF-SEED 0x${PERF_SEED.toString(16)}`)
  })

  it('5º pai e ask duplo: btw/busy imediato; maxInFlight=4; 0 cross-talk; pais terminam', async () => {
    const gate = openGate()
    let entered = 0
    const composition = await composeReal({
      mock: { sequence: ['success'], repeatLast: true },
      agents: 'real',
      tools: [gateTool(() => { entered += 1 }, gate)],
    })
    // Núcleo do `/btw` na MESMA composição real (agentes/LLM reais): é o
    // serviço de produção para limites/tracker; sem transporte.
    const core = new BtwCore(composition.ctx)
    const offs: (() => void)[] = []
    try {
      offs.push(installParentScript(composition.ctx, { steps: [{ kind: 'tool' }, { kind: 'text' }], delayMs: 0 }))
      offs.push(installSideScript(composition.ctx, {
        delayMs: 60,
        answerFrom: (userText) => {
          const match = /SESSAO_(\d+)/.exec(userText)
          return match === null ? undefined : `lateral-SESSAO_${match[1]}`
        },
      }))
      const PARENTS = 5
      const agents: CompositionAgent[] = []
      for (let index = 0; index < PARENTS; index += 1) {
        agents.push(await composition.createParent(`conc-parent-${index}`))
      }
      // Sobe o turno de cada pai; o 1.º pedido de cada um cai na ferramenta com gate.
      const turnPromises = agents.map((agent, index) => composition.send(agent, `turno-${index}`))
      await until(() => entered === PARENTS, 'os 5 pais entrarem na ferramenta com gate', 30_000)
      assert.equal(entered, PARENTS)

      // 4 perguntas laterais em voo, uma por sessão.
      const asks = agents.slice(0, 4).map((agent, index) => drain(core.ask(String(agent.id), `SESSAO_${index}`)))
      await until(
        () => core.activeCount() === 4,
        '4 perguntas laterais em voo',
        5_000,
      )
      let maxInFlight = 4
      // 5.ª sessão com 4 em voo ⇒ btw/busy imediato (limite global).
      const fifth = await drain(core.ask(String(agents[4]!.id), 'SESSAO_4'))
      const fifthTerminal = fifth.at(-1) as Extract<BtwChunk, { kind: 'error' }>
      assert.equal(fifthTerminal.kind, 'error', `5.ª sessão deveria recusar (kinds: ${fifth.map(chunk => chunk.kind).join(',')})`)
      assert.equal(fifthTerminal.code, 'btw/busy')
      assert.equal(core.activeCount(), 4)
      // 2.º ask na MESMA sessão ⇒ exatamente 1 btw/busy (limite por sessão).
      const duplicate = await drain(core.ask(String(agents[0]!.id), 'duplicada'))
      const duplicateErrors = duplicate.filter(chunk => chunk.kind === 'error') as Extract<BtwChunk, { kind: 'error' }>[]
      assert.equal(duplicateErrors.length, 1)
      assert.equal(duplicateErrors[0]?.code, 'btw/busy')
      // Amostra `maxInFlight` até os 4 concluírem.
      const settled = new Array<boolean>(asks.length).fill(false)
      for (let index = 0; index < asks.length; index += 1) {
        void asks[index]!.then(() => { settled[index] = true })
      }
      while (settled.some(done => !done)) {
        maxInFlight = Math.max(maxInFlight, core.activeCount())
        await tick()
      }
      const results = await Promise.all(asks)
      let crossTalk = 0
      for (let index = 0; index < results.length; index += 1) {
        const chunks = results[index] as BtwChunk[]
        const terminal = chunks.at(-1)
        assert.equal(terminal?.kind, 'done', `ask ${index} deveria concluir (kinds: ${chunks.map(chunk => chunk.kind).join(',')})`)
        const done = terminal as Extract<BtwChunk, { kind: 'done' }>
        if (done.exchange.answer !== `lateral-SESSAO_${index}`) crossTalk += 1
      }
      console.log(`PERF-TABLE layer=D metric=maxInFlight actual=${maxInFlight} limit=4`)
      console.log(`PERF-TABLE layer=D metric=crossTalk actual=${crossTalk} limit=0`)
      console.log(`PERF-TABLE layer=D metric=status-busy-after actual=${core.isBusy('conc-parent-0')} limit=false`)
      assert.equal(maxInFlight, 4)
      assert.equal(crossTalk, 0)
      assert.equal(core.isBusy('conc-parent-0'), false)

      // Libera os gates: os pais terminam normalmente.
      gate.release()
      await Promise.all(turnPromises)
      for (let index = 0; index < agents.length; index += 1) {
        const session = agents[index]!.session
        const ends = eventsOf(session).filter(event => event.type === 'turn/end').length
        assert.equal(ends, 1, `pai ${index} deveria terminar 1 turno (turn/end=${ends})`)
        assert.equal(agents[index]!.status, 'idle')
        assert.equal(composition.observed.toolExecutions.length, PARENTS)
      }
      console.log(`PERF-TABLE layer=D metric=parents-finished actual=${agents.length}`)
    } finally {
      for (const off of offs) off()
      await core.dispose()
      await composition.close()
    }
  })
})

describe('F5-05 camada D — impacto no turno do pai (R1)', () => {
  before(() => {
    preflight()
  })

  it('median(com) ≤ median(sem)×1,05+5 ms e p95(com) ≤ p95(sem)×1,15+10 ms', async () => {
    const composition = await composeReal({
      mock: { sequence: ['success'], repeatLast: true },
      agents: 'real',
      tools: [latencyTool(50)],
    })
    const core = new BtwCore(composition.ctx)
    const offs: (() => void)[] = []
    try {
      offs.push(installParentScript(composition.ctx, {
        steps: [{ kind: 'tool' }, { kind: 'tool' }, { kind: 'text' }],
        delayMs: 100,
      }))
      offs.push(installSideScript(composition.ctx, { delayMs: 60, text: 'SIDE-OK' }))
      const parent = await composition.createParent('impact-parent')
      const auxiliary = await composition.createParent('impact-auxiliary')
      // A sessão auxiliar só precisa de um header válido: roda um turno e fica ociosa.
      await composition.send(auxiliary, 'primer')

      const measureWith = async (): Promise<{ readonly duration: number; readonly signature: readonly string[] }> => {
        const before = eventsOf(parent.session).length
        const started = performance.now()
        const turn = composition.send(parent, 'turno com lado')
        const sideA = drain(core.ask(String(parent.id), 'lado-a'))
        const sideB = drain(core.ask(String(auxiliary.id), 'lado-b'))
        const duration = await turn.then(() => performance.now() - started)
        const [chunksA, chunksB] = await Promise.all([sideA, sideB])
        assert.equal(chunksA.at(-1)?.kind, 'done')
        assert.equal(chunksB.at(-1)?.kind, 'done')
        return { duration, signature: eventSignature(parent.session, before) }
      }
      const measureWithout = async (): Promise<{ readonly duration: number; readonly signature: readonly string[] }> => {
        const before = eventsOf(parent.session).length
        const duration = await measureTurn(composition, parent, 'turno sem lado')
        return { duration, signature: eventSignature(parent.session, before) }
      }
      // Aquecimento (JIT, caches de sessão e a 1.ª submissão com system-reminder).
      for (let index = 0; index < 5; index += 1) {
        await measureWithout()
        await measureWith()
      }
      const prng = createPrng(PERF_SEED)
      const plan: boolean[] = [...new Array<boolean>(30).fill(true), ...new Array<boolean>(30).fill(false)]
      for (let index = plan.length - 1; index > 0; index -= 1) {
        const swap = prng.int(index + 1)
        const current = plan[index] as boolean
        plan[index] = plan[swap] as boolean
        plan[swap] = current
      }
      const withSamples: number[] = []
      const withoutSamples: number[] = []
      const signatures = new Set<string>()
      for (const withSide of plan) {
        const measured = withSide ? await measureWith() : await measureWithout()
        if (withSide) withSamples.push(measured.duration)
        else withoutSamples.push(measured.duration)
        signatures.add(JSON.stringify(measured.signature))
      }
      const withSummary = summarize(withSamples)
      const withoutSummary = summarize(withoutSamples)
      const ratio = withSummary.p50 / withoutSummary.p50
      const p95With = percentile(withSamples, 95)
      const p95Without = percentile(withoutSamples, 95)
      const medianLimit = withoutSummary.p50 * 1.05 + 5
      const p95Limit = p95Without * 1.15 + 10
      console.log(`PERF-TABLE layer=D metric=parent-turn-with-side n=${withSummary.n} p50=${withSummary.p50.toFixed(3)} p95=${p95With.toFixed(3)} ms`)
      console.log(`PERF-TABLE layer=D metric=parent-turn-without-side n=${withoutSummary.n} p50=${withoutSummary.p50.toFixed(3)} p95=${p95Without.toFixed(3)} ms`)
      console.log(`PERF-TABLE layer=D metric=parent-impact ratio_p50=${ratio.toFixed(4)} limit_ratio=1.05 (folga +5 ms)`)
      console.log(`PERF-CHECK layer=D median-with=${withSummary.p50.toFixed(3)} ms limit=${medianLimit.toFixed(3)} ms`)
      console.log(`PERF-CHECK layer=D p95-with=${p95With.toFixed(3)} ms limit=${p95Limit.toFixed(3)} ms`)
      console.log(`PERF-TABLE layer=D metric=parent-event-signatures distinct=${signatures.size}`)
      assert.ok(
        withSummary.p50 <= medianLimit,
        `median(com) = ${withSummary.p50.toFixed(3)} ms > median(sem)×1,05+5 = ${medianLimit.toFixed(3)} ms`,
      )
      assert.ok(
        p95With <= p95Limit,
        `p95(com) = ${p95With.toFixed(3)} ms > p95(sem)×1,15+10 = ${p95Limit.toFixed(3)} ms`,
      )
      assert.equal(signatures.size, 1, 'a assinatura de eventos do turno do pai deveria ser idêntica com e sem /btw')
      assert.equal(ratio <= 1.05, true, `razão median(com)/median(sem) = ${ratio.toFixed(4)} > 1,05`)
    } finally {
      for (const off of offs) off()
      await core.dispose()
      await composition.close()
    }
  })
})
