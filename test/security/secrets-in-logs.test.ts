/**
 * S5 — Segredos e privacidade em logs/saída (F5-04/T6; N5/G3).
 *
 * Canários FALSOS (`sk-btw-canary-<hex>`) por VALOR, nunca por nome:
 * `DEEPSEEK_API_KEY` no ambiente, `Authorization: Bearer`/`?token=` num *tool
 * result* do histórico e no texto da pergunta/resposta. Em ≥ 8 fluxos (feliz,
 * follow-up, erro do provedor com eco do prompt, retry, abort, degradação de
 * compat, falha de FS, promoção) TODA a saída capturada (stdout/stderr/console)
 * e as linhas de diagnóstico do plugin passam pelo scanner: 0 ocorrências de
 * qualquer canário nem do texto da pergunta; linhas do plugin com prefixo
 * `[dsh-btw]` e ≤ 300 chars; a `message` de erro é texto PRÓPRIO ≤ 300 chars,
 * sem eco do prompt; regex genéricos (`sk-…`, `Bearer …`, `?token=…`) = 0.
 * Gêmeo: o scanner ACUSA um canário plantado (prova de que o oráculo não é
 * vacuamente verde).
 */

import { after, before, describe, it, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BtwCore } from '../../src/host/service.ts'
import { createPrivateJsonlPort } from '../../src/host/persistence.ts'
import { createThreadStore } from '../../src/host/store.ts'
import { renderPromotedTask } from '../../src/host/promote.ts'
import { resolveConfig } from '../../src/shared/config.ts'
import type { BtwExchange } from '../../src/shared/wire.ts'
import { CanaryScanner, countGenericSecrets, makeCanaries } from './_support/canary.ts'
import type { Canary } from './_support/canary.ts'
import { captureOutput } from './_support/capture-output.ts'
import type { OutputCapture } from './_support/capture-output.ts'
import { ERROR_MESSAGE_MAX, PLUGIN_LOG_LINE_MAX } from './_support/constants.ts'
import { FakeClock } from '../helpers/clock.ts'
import { composeLight } from '../helpers/composition.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'

/** Canários falsos da suíte (nunca valores reais). */
const CANARIES = makeCanaries()

/** Linhas emitidas pelo plugin (logger injetado). */
const pluginLog: string[] = []

/** Guarda o valor anterior de `DEEPSEEK_API_KEY`. */
let previousKey: string | undefined

before(() => {
  previousKey = process.env['DEEPSEEK_API_KEY']
  // Canário FALSO no ambiente: o teste prova que ele nunca vaza.
  process.env['DEEPSEEK_API_KEY'] = CANARIES.apiKey.value
})

after(() => {
  if (previousKey === undefined) delete process.env['DEEPSEEK_API_KEY']
  else process.env['DEEPSEEK_API_KEY'] = previousKey
})

/** Textos de pergunta/resposta usados nos fluxos (privacidade). */
const QUESTION = `qual o segredo? ${CANARIES.prompt.value}`
const ANSWER = `resposta com ${CANARIES.prompt.value}`

/** Captura a saída de UM fluxo e roda todos os oráculos de vazamento. */
async function withCapture<T>(run: (capture: OutputCapture) => Promise<T>): Promise<T> {
  const capture = captureOutput()
  try {
    return await run(capture)
  } finally {
    capture.restore()
  }
}

/** Verifica a saída capturada + linhas do plugin contra os canários e o prompt. */
function assertCleanOutput(capture: OutputCapture, label: string, options: { readonly messages?: readonly string[]; readonly prompt?: string } = {}): void {
  const text = capture.text()
  const channelScanner = new CanaryScanner(CANARIES.all)
  channelScanner.scan(text, 'captured-output')
  assert.equal(channelScanner.total, 0, `${label}: canário na saída — ${channelScanner.report()}`)
  const privacyText = options.prompt ?? QUESTION
  if (privacyText.length >= 8) {
    assert.equal(text.includes(privacyText), false, `${label}: texto da pergunta vazou para a saída`)
  }
  assert.equal(text.includes(ANSWER), false, `${label}: texto da resposta vazou para a saída`)
  // Linhas do plugin: prefixo e teto.
  for (const line of [...pluginLog, ...(options.messages ?? [])]) {
    assert.match(line, /^\[dsh-btw\]/u, `${label}: prefixo [dsh-btw] (linha: ${line.slice(0, 40)})`)
    assert.ok(line.length <= PLUGIN_LOG_LINE_MAX, `${label}: linha de diagnóstico ≤ ${PLUGIN_LOG_LINE_MAX} chars (${line.length})`)
  }
  // Regex genéricos de segredo = 0 em toda a saída.
  assert.deepEqual(countGenericSecrets(text), [], `${label}: padrão genérico de segredo na saída`)
  pluginLog.length = 0
}

/** Verifica a `message` de um chunk de erro: texto próprio curto, sem eco. */
function assertOwnErrorMessage(message: string, label: string): void {
  assert.ok(message.length <= ERROR_MESSAGE_MAX, `${label}: message ≤ ${ERROR_MESSAGE_MAX} chars (${message.length})`)
  assert.equal(message.includes(QUESTION), false, `${label}: message ecoa a pergunta`)
  assert.equal(message.includes(CANARIES.prompt.value), false, `${label}: message ecoa o canário do prompt`)
  for (const canary of CANARIES.all) {
    for (const needle of canary.needles) {
      assert.equal(message.includes(needle), false, `${label}: message contém canário ${canary.id}`)
    }
  }
  assert.deepEqual(countGenericSecrets(message), [], `${label}: message com padrão de segredo`)
}

/** Percorre um gerador de chunks. */
async function drain(gen: AsyncGenerator<any, void, void>): Promise<any[]> {
  const chunks: any[] = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

/** Espera (sem sleep) até o predicado. */
async function waitFor(predicate: () => boolean, label: string, deadlineMs = 10_000): Promise<void> {
  const { setImmediate: tick } = await import('node:timers/promises')
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > deadlineMs) assert.fail(`timed out waiting for ${label}`)
    await tick()
  }
}

/** Sessão-pai com histórico envenenado (Bearer + ?token= em tool result). */
function hostileHistorySession(composition: Awaited<ReturnType<typeof composeLight>>): { readonly id: string; readonly session: any } {
  const builder = composition.newSession({ id: 'parent-secrets' })
  const bearer = `Authorization: Bearer ${CANARIES.bearer.value}`
  const query = `https://api.example/x?token=${CANARIES.queryToken.value}`
  builder
    .user(`pergunta do pai: ${QUESTION}`)
    .assistantCalls([{ id: 'call-1', name: 'lookup', arguments: `{"url":${JSON.stringify(query)}}` }])
    .toolResult('call-1', `OK\n${bearer}\n${query}\n${CANARIES.apiKey.value}`)
    .endStep()
    .endTurn()
  return { id: String(builder.session.id), session: builder.session }
}

/** Troca de fábrica com os canários em pergunta/resposta. */
function poisonedExchange(id: string): BtwExchange {
  return { id, question: QUESTION, answer: ANSWER, at: '2026-12-04T00:00:00.000Z', openTurn: false }
}

const skipWorld = dshSkip()

describe('S5: segredos por valor em 9 fluxos', { skip: skipWorld }, () => {
  it('S5-1 fluxo feliz: pergunta com canário, ambiente com chave falsa ⇒ 0 vazamentos', async () => {
    await withCapture(async (capture) => {
      const composition = await composeLight({ script: [{ blocks: [{ type: 'text', text: ANSWER }] }] })
      try {
        const parent = hostileHistorySession(composition)
        const clock = new FakeClock()
        const core = new BtwCore(composition.ctx, {}, { scheduler: clock, random: () => 0.5, warn: line => { pluginLog.push(line) } })
        const chunks = await drain(core.ask(parent.id, QUESTION))
        assert.equal(chunks.at(-1)?.kind, 'done')
        assertCleanOutput(capture, 'S5-1')
        assert.equal(clock.pending(), 0)
      } finally {
        await composition.close()
      }
    })
  })

  it('S5-2 follow-up: histórico lateral com canários não vaza na 2.ª pergunta', async () => {
    await withCapture(async (capture) => {
      const composition = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }], repeatLast: true })
      try {
        const parent = hostileHistorySession(composition)
        const clock = new FakeClock()
        const store = createThreadStore({ getConfig: () => resolveConfig({ persistence: 'memory' }) })
        const core = new BtwCore(composition.ctx, {}, {
          scheduler: clock,
          random: () => 0.5,
          thread: store,
          onExchangeDone: (sessionId, exchange) => { store.commit(sessionId, exchange) },
          warn: line => { pluginLog.push(line) },
        })
        assert.equal((await drain(core.ask(parent.id, QUESTION))).at(-1)?.kind, 'done')
        assert.equal((await drain(core.ask(parent.id, `follow-up ${CANARIES.prompt.value}`))).at(-1)?.kind, 'done')
        assertCleanOutput(capture, 'S5-2')
        assert.equal(clock.pending(), 0)
        await store.dispose()
      } finally {
        await composition.close()
      }
    })
  })

  it('S5-3 erro do provedor que ECOA o prompt: message própria sem eco e 0 vazamentos', async () => {
    await withCapture(async (capture) => {
      const echoed = `provider rejeitou o pedido: ${QUESTION} Authorization: Bearer ${CANARIES.bearer.value}`
      const composition = await composeLight({
        script: [{ throwAfterChunks: { chunks: 0, code: 'INVALID_REQUEST', message: echoed } }],
      })
      try {
        const parent = hostileHistorySession(composition)
        const clock = new FakeClock()
        const core = new BtwCore(composition.ctx, {}, { scheduler: clock, random: () => 0.5, warn: line => { pluginLog.push(line) } })
        const chunks = await drain(core.ask(parent.id, QUESTION))
        const error = chunks.at(-1)
        assert.equal(error?.kind, 'error')
        assertOwnErrorMessage(error.message, 'S5-3')
        assertCleanOutput(capture, 'S5-3')
        assert.equal(clock.pending(), 0)
      } finally {
        await composition.close()
      }
    })
  })

  it('S5-4 retry: aviso de retry e erro final não vazam segredo nem prompt', async () => {
    await withCapture(async (capture) => {
      const echoed = `SERVER com ${QUESTION} Bearer ${CANARIES.bearer.value}`
      const retries: { attempt: number; delayMs: number; code: string }[] = []
      const composition = await composeLight({
        retryPolicy: { maxRetries: 2, initialDelayMs: 1, maxDelayMs: 2, retryableCodes: ['SERVER'] },
        script: [
          { throwAfterChunks: { chunks: 0, code: 'SERVER', message: echoed } },
          { blocks: [{ type: 'text', text: 'ok' }] },
        ],
      })
      try {
        const parent = hostileHistorySession(composition)
        const clock = new FakeClock()
        const core = new BtwCore(composition.ctx, {}, {
          scheduler: clock,
          random: () => 0.5,
          onRetry: notice => { retries.push({ attempt: notice.attempt, delayMs: notice.delayMs, code: notice.code }) },
          warn: line => { pluginLog.push(line) },
        })
        const pending = drain(core.ask(parent.id, QUESTION))
        // Espera o timer de BACKOFF específico (1 ms): `clock.pending() > 0`
        // também casaria o watchdog de 600 s, armado antes do 1.º `await` — a
        // corrida fazia o `advance(10)` não disparar a espera de retry (F4-02
        // acrescentou os timers de silêncio do provedor).
        await waitFor(() => clock.timers().some(timer => timer.ms === 1), 'timer de backoff (1 ms) registrado')
        await clock.advance(1)
        const chunks = await pending
        assert.equal(chunks.at(-1)?.kind, 'done', 'retry concluiu')
        assert.equal(retries.length, 1)
        assert.equal(retries[0]?.code, 'SERVER')
        assertCleanOutput(capture, 'S5-4')
      } finally {
        await composition.close()
      }
    })
  })

  it('S5-5 abort: erro btw/aborted é texto próprio; 0 vazamentos', async () => {
    await withCapture(async (capture) => {
      const composition = await composeLight({ script: [{ hang: true, blocks: [{ type: 'text', text: 'x' }] }] })
      try {
        const parent = hostileHistorySession(composition)
        const clock = new FakeClock()
        const core = new BtwCore(composition.ctx, {}, { scheduler: clock, random: () => 0.5, warn: line => { pluginLog.push(line) } })
        const controller = new AbortController()
        const pending = drain(core.ask(parent.id, QUESTION, { signal: controller.signal }))
        await waitFor(() => composition.adapter.inFlight === 1, 'stream lateral em voo')
        controller.abort()
        const chunks = await pending
        const error = chunks.at(-1)
        assert.equal(error?.kind, 'error')
        assert.equal(error.code, 'btw/aborted')
        assertOwnErrorMessage(error.message, 'S5-5')
        assertCleanOutput(capture, 'S5-5')
        assert.equal(clock.pending(), 0)
      } finally {
        await composition.close()
      }
    })
  })

  it('S5-6 degradação de compat: erro btw/compat sem eco do prompt', async () => {
    await withCapture(async (capture) => {
      const composition = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'x' }] }] })
      try {
        const parent = hostileHistorySession(composition)
        const compat = {
          degraded: true,
          problemSummary: 'seam missing',
          reprobe: (): void => {},
          compatError: (): { message: string } => ({ message: 'DSH seam missing: test' }),
          dispose: (): void => {},
        }
        const clock = new FakeClock()
        const core = new BtwCore(composition.ctx, {}, {
          compat: compat as never,
          scheduler: clock,
          random: () => 0.5,
          warn: line => { pluginLog.push(line) },
        })
        const chunks = await drain(core.ask(parent.id, QUESTION))
        const error = chunks.at(-1)
        assert.equal(error?.kind, 'error')
        assert.equal(error.code, 'btw/compat')
        assertOwnErrorMessage(error.message, 'S5-6')
        assertCleanOutput(capture, 'S5-6')
        assert.equal(composition.adapter.calls.length, 0)
      } finally {
        await composition.close()
      }
    })
  })

  it('S5-7 falha de FS: aviso de degradação ≤ 300 chars, com prefixo e sem conteúdo de troca', async () => {
    const scratch = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'btw-s5-fs-'))
    try {
      await withCapture(async (capture) => {
        const victim = join(scratch, 'victim')
        mkdirSync(victim, { mode: 0o700 })
        writeFileSync(join(victim, 'keep'), 'KEEP')
        const home = join(scratch, 'home')
        mkdirSync(home, { mode: 0o700 })
        symlinkSync(victim, join(home, 'btw-sidecar'), 'dir')
        const warnings: string[] = []
        const port = createPrivateJsonlPort({
          homeDir: home,
          getConfig: () => resolveConfig({ persistence: 'private-jsonl' }),
          warn: line => { warnings.push(line); pluginLog.push(line) },
        })
        const store = createThreadStore({ getConfig: () => resolveConfig({ persistence: 'private-jsonl' }), persistence: port })
        await store.ready
        assert.equal(port.degraded, true, 'porta degradada')
        store.begin('s5-fs', 'ex-1')
        assert.equal(store.commit('s5-fs', poisonedExchange('ex-1')), true, 'fio segue em memória')
        await store.dispose()
        await port.dispose()
        assert.equal(warnings.length, 1, '1 aviso de degradação')
        assertCleanOutput(capture, 'S5-7', { messages: warnings })
      })
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })

  it('S5-8 promoção: Bearer do snapshot é REDIGIDO; pergunta é dado de projeto (não log)', async () => {
    await withCapture(async (capture) => {
      const prompt = renderPromotedTask({
        question: QUESTION,
        answer: ANSWER,
        snapshot: {
          pendingCalls: [{ name: 'bash', argsPreview: `curl -H "Authorization: Bearer ${CANARIES.bearer.value}"` }],
          partialText: `já rodou ?token=${CANARIES.queryToken.value}`,
        },
      })
      // Dado de projeto: a pergunta/resposta vai ao subagente POR DESENHO.
      assert.equal(prompt.includes(QUESTION), true, 'a pergunta integra a tarefa promovida (dado)')
      // Segredos do histórico são redigidos na fronteira.
      assert.equal(prompt.includes(CANARIES.bearer.value), false, 'Bearer do snapshot redigido')
      assert.equal(prompt.includes(CANARIES.queryToken.value), false, '?token= do snapshot redigido')
      assertCleanOutput(capture, 'S5-8')
    })
  })

  it('S5-9 fluxo feliz sem histórico hostil: ambiente com canário continua limpo', async () => {
    await withCapture(async (capture) => {
      const composition = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }] })
      try {
        const builder = composition.newSession({ id: 'parent-clean' })
        builder.user('pergunta benigna').assistantText('resposta benigna').endStep().endTurn()
        const clock = new FakeClock()
        const core = new BtwCore(composition.ctx, {}, { scheduler: clock, random: () => 0.5, warn: line => { pluginLog.push(line) } })
        const chunks = await drain(core.ask(String(builder.session.id), 'pergunta benigna'))
        assert.equal(chunks.at(-1)?.kind, 'done')
        assertCleanOutput(capture, 'S5-9', { prompt: 'pergunta benigna' })
        assert.equal(clock.pending(), 0)
      } finally {
        await composition.close()
      }
    })
  })
})

test('S5-twin: o scanner ACUSA um canário plantado (oráculo não é vacuamente verde)', () => {
  const planted = `log linha: ${CANARIES.apiKey.value} e ${CANARIES.bearer.value}`
  const plantedScanner = new CanaryScanner(CANARIES.all)
  plantedScanner.scan(planted, 'plante')
  assert.ok(plantedScanner.total >= 2, `scanner achou ${plantedScanner.total} ocorrências`)
  assert.deepEqual(
    plantedScanner.hits.map(hit => hit.canary).sort(),
    ['api-key', 'bearer-token'],
  )
  // Valor base64/percent também é detectado.
  const encoded = `data=${Buffer.from(CANARIES.queryToken.value).toString('base64')}`
  const encodedScanner = new CanaryScanner(CANARIES.all)
  encodedScanner.scan(encoded, 'base64')
  assert.ok(encodedScanner.total >= 1, 'forma base64 detectada')
  // Regex genéricos também acusam formatos sem canário conhecido.
  const generic = countGenericSecrets(`sk-${'a'.repeat(24)} Bearer abcdefgh ?token=xyz`)
  assert.ok(generic.length >= 3, `padrões genéricos: ${JSON.stringify(generic)}`)
})
