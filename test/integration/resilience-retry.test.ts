/**
 * Retry próprio do `ask()` (ROADMAP F1-08, PASSO 5 — R1…R11): retenta SÓ antes
 * do 1.º delta de conteúdo, SÓ para a ALLOWLIST transitória, no máximo
 * `SIDE_RETRY_CEILING` vezes (4 chamadas no pior caso), honra
 * `providerRetryAfterMs`, faz novo `prepareCall` + releitura fresca por
 * tentativa e nunca duplica texto.
 *
 * `composeLight` (F1-06) + `ScriptedAdapter`; o tempo é dirigido pelo
 * `FakeClock` injetado em `deps.scheduler` (nenhum `sleep` real, nenhum
 * `mock.timers`). Sem `DSH_CHECKOUT` a suíte inteira pula.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import type { GenerateOptions, LlmAdapter, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { BtwCore } from '../../src/host/service.ts'
import type { RetryNotice } from '../../src/host/service.ts'
import { SIDE_RETRY_CEILING } from '../../src/host/retry.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'
import type { BtwConfig, DeepPartial } from '../../src/shared/config.ts'
import { FakeClock } from '../helpers/clock.ts'
import { composeLight } from '../helpers/composition.ts'
import type { LightComposition } from '../helpers/composition.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import type { ScriptedTurn } from '../helpers/scripted-adapter.ts'

type ErrorChunk = Extract<BtwChunk, { kind: 'error' }>
type DoneChunk = Extract<BtwChunk, { kind: 'done' }>
type AcceptedChunk = Extract<BtwChunk, { kind: 'accepted' }>

const skipWorld = dshSkip()

/** Tipos de chunk na ordem de chegada. */
function kindsOf(chunks: readonly BtwChunk[]): string[] {
  return chunks.map(chunk => chunk.kind)
}

/** Gramática do stream: ≥ 1 chunk, terminal único por último, `accepted` primeiro. */
function assertGrammar(chunks: readonly BtwChunk[]): void {
  assert.ok(chunks.length > 0, 'o gerador deveria emitir ao menos um chunk')
  const terminals = chunks.filter(chunk => chunk.kind === 'done' || chunk.kind === 'error')
  assert.equal(terminals.length, 1, `exatamente um terminal (kinds: ${kindsOf(chunks).join(', ')})`)
  assert.equal(chunks.at(-1)?.kind, terminals[0]?.kind, 'o terminal é o último chunk')
  if (chunks.length > 1) assert.equal(chunks[0]?.kind, 'accepted', `accepted primeiro (kinds: ${kindsOf(chunks).join(', ')})`)
}

/** Extrai o terminal `error` (validando que é o último). */
function asError(chunks: readonly BtwChunk[]): ErrorChunk {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'error', `esperava error, veio ${kindsOf(chunks).join(', ')}`)
  return last as ErrorChunk
}

/** Extrai o terminal `done` (validando que é o último). */
function asDone(chunks: readonly BtwChunk[]): DoneChunk {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'done', `esperava done, veio ${kindsOf(chunks).join(', ')}`)
  return last as DoneChunk
}

/** Extrai o primeiro `accepted`. */
function asAccepted(chunks: readonly BtwChunk[]): AcceptedChunk {
  const first = chunks[0]
  assert.equal(first?.kind, 'accepted', `esperava accepted, veio ${first?.kind ?? 'nada'}`)
  return first as AcceptedChunk
}

/** Drena um gerador de chunks. */
async function drain(gen: AsyncGenerator<BtwChunk, void, void>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

/** Espera (sem sleep fixo) até o predicado ficar verdadeiro. */
async function waitFor(predicate: () => boolean, label: string, deadlineMs = 10_000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > deadlineMs) assert.fail(`timed out waiting for ${label}`)
    await tick()
  }
}

/** Espera o `FakeClock` registrar um timer de `ms` (backoff armado). */
async function waitForTimer(clock: FakeClock, ms: number, label: string): Promise<void> {
  await waitFor(() => clock.timers().some(timer => timer.ms === ms), label)
}

/** Sessão-pai ociosa (um turno fechado). */
function idleSession(comp: LightComposition): Session {
  const builder = comp.newSession()
  builder.user('pergunta do pai').assistantText('resposta do pai').endStep().endTurn()
  return builder.session
}

/** Pedido enviado ao adaptador (índice opcional). */
function requestAt(comp: LightComposition, index = 0): GenerateOptions {
  const request = comp.adapter.calls[index]
  assert.ok(request !== undefined, `pedido #${index} ausente (calls=${comp.adapter.calls.length})`)
  return request
}

/** Turno que emite `chunks` chunks e então falha com `code`. */
function failTurn(
  code: string,
  options: { chunks?: number; providerRetryAfterMs?: number; message?: string } = {},
): ScriptedTurn {
  return {
    blocks: [{ type: 'text', text: 'x' }],
    throwAfterChunks: {
      chunks: options.chunks ?? 1,
      code,
      message: options.message ?? `falha ${code}`,
      ...options.providerRetryAfterMs === undefined ? {} : { providerRetryAfterMs: options.providerRetryAfterMs },
    },
  }
}

/** Turno feliz com o texto dado. */
function okTurn(text = 'ok'): ScriptedTurn {
  return { blocks: [{ type: 'text', text }] }
}

/** Opções do núcleo usadas nos casos. */
interface CoreOptions {
  readonly config?: DeepPartial<BtwConfig>
  readonly onRetry?: (info: RetryNotice) => void
}

/** Cria o `BtwCore` com FakeClock e jitter determinístico (`random = 0.5`). */
function makeCore(comp: LightComposition, options: CoreOptions = {}): { clock: FakeClock; retries: RetryNotice[]; core: BtwCore } {
  const clock = new FakeClock()
  const retries: RetryNotice[] = []
  const core = new BtwCore(comp.ctx, options.config ?? {}, {
    scheduler: clock,
    random: () => 0.5,
    onRetry: (info) => {
      retries.push(info)
      options.onRetry?.(info)
    },
  })
  return { clock, retries, core }
}

/** Executa um mundo `composeLight` e fecha no `finally`. */
async function withWorld<T>(
  options: Parameters<typeof composeLight>[0],
  run: (composition: LightComposition) => Promise<T>,
): Promise<T> {
  const composition = await composeLight(options)
  try {
    return await run(composition)
  } finally {
    await composition.close()
  }
}

/** Política de retry explícita do mundo (mesma do default do DSH). */
const RETRY_POLICY = Object.freeze({ maxRetries: 5 })

describe('retry do ask(): R1–R11', { skip: skipWorld }, () => {
  it('R1 RATE_LIMIT com providerRetryAfterMs 1000 antes de conteúdo ⇒ 2 chamadas, espera 1000 e sucesso', async () => {
    await withWorld({
      script: [failTurn('RATE_LIMIT', { providerRetryAfterMs: 1000 }), okTurn()],
      retryPolicy: RETRY_POLICY,
    }, async (comp) => {
      const session = idleSession(comp)
      const { clock, retries, core } = makeCore(comp)
      const pending = drain(core.ask(String(session.id), 'q'))
      await waitForTimer(clock, 1000, 'backoff de 1000 ms')
      assert.equal(retries.length, 1, 'onRetry chamado antes da espera')
      assert.deepEqual(retries[0], { attempt: 2, delayMs: 1000, code: 'RATE_LIMIT' })
      await clock.advance(1000)
      const chunks = await pending
      assertGrammar(chunks)
      // F4-03: cada repetição é precedida do chunk `status` (retrying).
      assert.deepEqual(kindsOf(chunks), ['accepted', 'status', 'text-delta', 'done'])
      assert.equal(asDone(chunks).exchange.answer, 'ok')
      assert.equal(comp.adapter.calls.length, 2)
      assert.equal(clock.pending(), 0)
    })
  })

  it('R2 SERVER×4 com maxRetries 5 ⇒ 4 chamadas, atrasos 500/1000/2000 e error retryable', async () => {
    await withWorld({
      script: [failTurn('SERVER')],
      repeatLast: true,
      retryPolicy: RETRY_POLICY,
    }, async (comp) => {
      const session = idleSession(comp)
      const { clock, retries, core } = makeCore(comp)
      const pending = drain(core.ask(String(session.id), 'q'))
      for (const delay of [500, 1000, 2000]) {
        await waitForTimer(clock, delay, `backoff de ${delay} ms`)
        await clock.advance(delay)
      }
      const chunks = await pending
      assertGrammar(chunks)
      assert.equal(comp.adapter.calls.length, 4, 'teto 3 retries (4 chamadas) mesmo com maxRetries 5')
      assert.deepEqual(retries.map(info => info.delayMs), [500, 1000, 2000])
      assert.deepEqual(retries.map(info => info.attempt), [2, 3, 4])
      const error = asError(chunks)
      assert.equal(error.code, 'btw/provider')
      assert.equal(error.retryable, true)
      assert.equal(clock.pending(), 0)
    })
  })

  it('R3 maxRetries 1 ⇒ 2 chamadas no total', async () => {
    await withWorld({
      script: [failTurn('SERVER')],
      repeatLast: true,
      retryPolicy: { maxRetries: 1 },
    }, async (comp) => {
      const session = idleSession(comp)
      const { clock, core } = makeCore(comp)
      const pending = drain(core.ask(String(session.id), 'q'))
      await waitForTimer(clock, 500, 'backoff de 500 ms')
      await clock.advance(500)
      const chunks = await pending
      assertGrammar(chunks)
      assert.equal(comp.adapter.calls.length, 2)
      assert.equal(asError(chunks).code, 'btw/provider')
      assert.equal(clock.pending(), 0)
    })
  })

  it('R4 texto parcial "par" e depois TRANSPORT ⇒ 1 chamada, text-delta + error, sem retry', async () => {
    await withWorld({
      script: [{ blocks: [{ type: 'text', text: 'par' }], throwAfterChunks: { chunks: 3, code: 'TRANSPORT', message: 'caiu' } }],
      retryPolicy: RETRY_POLICY,
    }, async (comp) => {
      const session = idleSession(comp)
      const { clock, retries, core } = makeCore(comp)
      const chunks = await drain(core.ask(String(session.id), 'q'))
      assertGrammar(chunks)
      assert.deepEqual(kindsOf(chunks), ['accepted', 'text-delta', 'error'])
      assert.equal(chunks[1]?.kind === 'text-delta' ? chunks[1].text : '', 'par')
      const error = asError(chunks)
      assert.equal(error.code, 'btw/provider')
      assert.equal(error.retryable, true)
      assert.equal(comp.adapter.calls.length, 1, 'nunca retenta depois do 1.º delta de conteúdo')
      assert.equal(retries.length, 0)
      assert.equal(clock.pending(), 0)
    })
  })

  const FATALS = Object.freeze([
    { code: 'AUTH', btw: 'btw/provider', retryable: false },
    { code: 'INVALID_REQUEST', btw: 'btw/invalid-request', retryable: false },
    { code: 'HTTP_422', btw: 'btw/invalid-request', retryable: false },
    { code: 'QUOTA', btw: 'btw/provider', retryable: false },
    { code: 'CONTEXT_WINDOW_EXCEEDED', btw: 'btw/too-long', retryable: false },
    { code: 'MISSING_CREDENTIAL', btw: 'btw/provider', retryable: false },
  ] as const)

  for (const line of FATALS) {
    it(`R5 ${line.code} antes de conteúdo ⇒ 1 chamada, ${line.btw} retryable=${line.retryable}, onRetry 0×`, async () => {
      await withWorld({
        script: [failTurn(line.code)],
        repeatLast: true,
        retryPolicy: RETRY_POLICY,
      }, async (comp) => {
        const session = idleSession(comp)
        const { clock, retries, core } = makeCore(comp)
        const chunks = await drain(core.ask(String(session.id), 'q'))
        assertGrammar(chunks)
        assert.equal(comp.adapter.calls.length, 1)
        const error = asError(chunks)
        assert.equal(error.code, line.btw)
        assert.equal(error.retryable, line.retryable)
        assert.equal(retries.length, 0)
        assert.equal(clock.pending(), 0)
      })
    })
  }

  it('R6 RATE_LIMIT com providerRetryAfterMs 20 000 > maxDelayMs ⇒ 1 chamada, retryable:true', async () => {
    await withWorld({
      script: [failTurn('RATE_LIMIT', { providerRetryAfterMs: 20_000 })],
      repeatLast: true,
      retryPolicy: RETRY_POLICY,
    }, async (comp) => {
      const session = idleSession(comp)
      const { clock, retries, core } = makeCore(comp)
      const chunks = await drain(core.ask(String(session.id), 'q'))
      assertGrammar(chunks)
      assert.equal(comp.adapter.calls.length, 1)
      assert.equal(asError(chunks).retryable, true)
      assert.equal(retries.length, 0)
      assert.equal(clock.pending(), 0)
    })
  })

  it('R7 política always ⇒ ainda 1 + 3 chamadas (teto próprio)', async () => {
    await withWorld({
      script: [okTurn()],
      repeatLast: true,
    }, async (comp) => {
      const adapter = createAlwaysFailingAdapter(comp)
      const unregister = comp.ctx.llm.registerAdapter(['always'], adapter.adapter)
      try {
        const session = comp.newSession({ route: { provider: 'always', model: 'always-model' } as never })
        session.user('q').assistantText('a').endStep().endTurn()
        const clock = new FakeClock()
        const retries: RetryNotice[] = []
        const core = new BtwCore(comp.ctx, {}, {
          scheduler: clock,
          random: () => 0.5,
          onRetry: (info) => { retries.push(info) },
        })
        const pending = drain(core.ask(String(session.session.id), 'q'))
        for (const delay of [500, 1000, 2000]) {
          await waitForTimer(clock, delay, `backoff de ${delay} ms`)
          await clock.advance(delay)
        }
        const chunks = await pending
        assertGrammar(chunks)
        assert.equal(adapter.calls.length, 1 + SIDE_RETRY_CEILING)
        assert.equal(comp.adapter.calls.length, 0, 'nenhuma chamada na rota scripted')
        assert.equal(retries.length, SIDE_RETRY_CEILING)
        assert.equal(asError(chunks).code, 'btw/provider')
        assert.equal(clock.pending(), 0)
      } finally {
        unregister()
      }
    })
  })

  it('R8 abort do chamador durante o backoff ⇒ btw/aborted, 1 chamada, sem timer pendente', async () => {
    await withWorld({
      script: [failTurn('SERVER')],
      repeatLast: true,
      retryPolicy: RETRY_POLICY,
    }, async (comp) => {
      const session = idleSession(comp)
      const { clock, core } = makeCore(comp)
      const controller = new AbortController()
      const pending = drain(core.ask(String(session.id), 'q', { signal: controller.signal }))
      await waitForTimer(clock, 500, 'backoff de 500 ms')
      controller.abort()
      const chunks = await pending
      assertGrammar(chunks)
      assert.equal(asError(chunks).code, 'btw/aborted')
      assert.equal(comp.adapter.calls.length, 1)
      assert.equal(clock.pending(), 0, 'timer de backoff e watchdog limpos')
      assert.equal(core.activeCount(), 0)
    })
  })

  it('R9a EMPTY_RESPONSE retenta 1× e conclui', async () => {
    await withWorld({
      script: [
        { blocks: [], finish: { kind: 'error', failure: { code: 'EMPTY_RESPONSE', message: 'vazio' } } },
        okTurn(),
      ],
      retryPolicy: RETRY_POLICY,
    }, async (comp) => {
      const session = idleSession(comp)
      const { clock, retries, core } = makeCore(comp)
      const pending = drain(core.ask(String(session.id), 'q'))
      await waitForTimer(clock, 500, 'backoff de 500 ms')
      await clock.advance(500)
      const chunks = await pending
      assertGrammar(chunks)
      // F4-03: cada repetição é precedida do chunk `status` (retrying).
      assert.deepEqual(kindsOf(chunks), ['accepted', 'status', 'text-delta', 'done'])
      assert.equal(retries.length, 1)
      assert.equal(retries[0]?.code, 'EMPTY_RESPONSE')
      assert.equal(comp.adapter.calls.length, 2)
      assert.equal(clock.pending(), 0)
    })
  })

  it('R9b STREAM_CLOSED só retenta se a política o listar', async () => {
    await withWorld({
      script: [failTurn('STREAM_CLOSED'), okTurn()],
      retryPolicy: { maxRetries: 3, retryableCodes: ['STREAM_CLOSED'] },
    }, async (comp) => {
      const session = idleSession(comp)
      const { clock, core } = makeCore(comp)
      const pending = drain(core.ask(String(session.id), 'q'))
      await waitForTimer(clock, 500, 'backoff de 500 ms')
      await clock.advance(500)
      const chunks = await pending
      assertGrammar(chunks)
      assert.equal(asDone(chunks).exchange.answer, 'ok')
      assert.equal(comp.adapter.calls.length, 2)
      assert.equal(clock.pending(), 0)
    })
    await withWorld({
      script: [failTurn('STREAM_CLOSED')],
      repeatLast: true,
      retryPolicy: { maxRetries: 3, retryableCodes: ['RATE_LIMIT'] },
    }, async (comp) => {
      const session = idleSession(comp)
      const { clock, retries, core } = makeCore(comp)
      const chunks = await drain(core.ask(String(session.id), 'q'))
      assertGrammar(chunks)
      assert.equal(comp.adapter.calls.length, 1)
      assert.equal(retries.length, 0)
      assert.equal(asError(chunks).code, 'btw/provider')
      assert.equal(clock.pending(), 0)
    })
  })

  it('R10 cada tentativa faz NOVO prepareCall e relê a sessão (evento novo entra no 2.º pedido)', async () => {
    await withWorld({
      script: [failTurn('RATE_LIMIT'), okTurn()],
      retryPolicy: RETRY_POLICY,
    }, async (comp) => {
      const builder = comp.newSession()
      builder.user('q do pai').assistantText('a do pai').endStep().endTurn()
      const session = builder.session
      const { clock, core } = makeCore(comp, {
        onRetry: () => { builder.user('evento novo no pai') },
      })
      const pending = drain(core.ask(String(session.id), 'q'))
      await waitForTimer(clock, 500, 'backoff de 500 ms')
      await clock.advance(500)
      const chunks = await pending
      assertGrammar(chunks)
      assert.equal(asDone(chunks).exchange.answer, 'ok')
      assert.equal(comp.adapter.calls.length, 2)
      assert.equal(comp.adapter.resolveCalls, 2, 'um prepareCall por tentativa')
      assert.equal(asAccepted(chunks).exchangeId, asDone(chunks).exchange.id)
      const firstRequest = requestAt(comp, 0)
      const secondRequest = requestAt(comp, 1)
      assert.equal(JSON.stringify(firstRequest.messages).includes('evento novo no pai'), false)
      assert.ok(JSON.stringify(secondRequest.messages).includes('evento novo no pai'), 'a 2.ª tentativa relê a sessão')
      assert.equal(clock.pending(), 0)
    })
  })

  it('R11 done depois de retry não duplica texto', async () => {
    await withWorld({
      script: [failTurn('SERVER'), okTurn('resposta')],
      retryPolicy: RETRY_POLICY,
    }, async (comp) => {
      const session = idleSession(comp)
      const { clock, core } = makeCore(comp)
      const pending = drain(core.ask(String(session.id), 'q'))
      await waitForTimer(clock, 500, 'backoff de 500 ms')
      await clock.advance(500)
      const chunks = await pending
      assertGrammar(chunks)
      const done = asDone(chunks)
      assert.equal(done.exchange.answer, 'resposta')
      const joined = chunks
        .filter(chunk => chunk.kind === 'text-delta')
        .map(chunk => (chunk.kind === 'text-delta' ? chunk.text : ''))
        .join('')
      assert.equal(joined, 'resposta')
      assert.equal(clock.pending(), 0)
    })
  })
})

/** Adaptador que falha SEMPRE (transitório) e expõe política `always` (R7). */
function createAlwaysFailingAdapter(comp: LightComposition): { adapter: LlmAdapter; calls: GenerateOptions[] } {
  const dsh = comp.dsh
  const AdapterBase = dsh.llm.LlmAdapter as unknown as new () => LlmAdapter
  const calls: GenerateOptions[] = []
  class AlwaysFailingAdapter extends AdapterBase {
    override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
      return { provider, id: model, name: model } as LlmResolvedModelInfo
    }

    override providerRetryPolicy(): ReturnType<typeof dsh.llm.resolveRetryPolicy> {
      return dsh.llm.resolveRetryPolicy({ mode: 'always' }, 'always-test')
    }

    override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
      calls.push(request)
      yield { type: 'block-start', index: 0, blockType: 'text' }
      throw new dsh.llm.LlmError('always test failure', 'SERVER' as never)
    }
  }
  return { adapter: new AlwaysFailingAdapter(), calls }
}
