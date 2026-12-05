/**
 * Contrato da fonte `/btw` com o `SubmitMachine` REAL do DSH (F2-03, PASSO 3 —
 * W1…W9).
 *
 * O `machine.ts` do checkout é PURO (só `import type`), então o Node 24 o
 * carrega por *type stripping* sem o resto do cliente: o `import()` dinâmico
 * acontece em runtime, e os tipos do harness são estruturais locais (o teste
 * não importa o DSH no grafo de tipos). Sem `DSH_CHECKOUT` (CI sem checkout),
 * os casos ficam `skip` com a mensagem clara; no Mac, com o checkout, W1–W9
 * rodam com `skipped 0`.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  BTW_CLIENT_MAX_QUESTION_CHARS,
  createBtwSource,
} from '../../src/client/source.ts'
import type { BtwSourceDeps } from '../../src/client/source.ts'
import { BtwStores } from '../../src/client/store.ts'
import { en } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'
import { FakeBtwRemote } from './helpers/fake-remote.ts'

/** Checkout do DSH (somente leitura) — o mesmo default dos testes de contrato. */
const DSH_CHECKOUT = process.env['DSH_CHECKOUT'] ?? '/Volumes/Ext2TB/Projects/deepseek-harness'

/** Arquivo da máquina pura de submit do `ui-conversation`. */
const MACHINE_PATH = join(
  DSH_CHECKOUT,
  'packages/client/ui-conversation/src/client/input/machine.ts',
)

/** Motivo do `skip` quando o checkout não está disponível (CI sem DSH). */
const SKIP: false | string = existsSync(MACHINE_PATH)
  ? false
  : `SubmitMachine real ausente em ${MACHINE_PATH} — Solução: exporte DSH_CHECKOUT=<checkout buildado do DSH>`

/** Sessão usada em todos os casos. */
const SESSION_ID = 's1'

/** `t` de teste sobre o dicionário inglês (mesmo contrato do `locale.bind`). */
function translate(key: BtwKey, params: Record<string, unknown> = {}): string {
  const template = en[key]
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match)
}

/** Claim estrutural consumido pela máquina. */
interface ClaimLike {
  readonly name: string
  readonly token: string
  readonly hint?: string
  readonly submit: (
    args: string,
    actx?: unknown,
    attachments?: readonly unknown[],
  ) => Promise<{ readonly kind: 'success' | 'error'; readonly text?: string }>
}

/** Fonte estrutural que o harness consulta (nossa fonte ou uma rival falsa). */
interface HarnessSource {
  readonly trigger: string
  readonly name: string
  readonly order?: number
  matchEnter?(
    session: { readonly sessionId: string },
    line: string,
    signal: AbortSignal,
    envelope: { readonly attachments: number },
  ): Promise<unknown>
  matchClaim?(
    session: { readonly sessionId: string },
    token: string,
    signal: AbortSignal,
  ): Promise<ClaimLike | undefined>
}

/** Tentativa de submit que a máquina carrega nos efeitos. */
interface AttemptLike {
  readonly seq: number
  readonly signal: AbortSignal
  readonly draftSnapshot: string
}

/** Efeito do `SubmitMachine` (união aberta: o harness só olha `type`/campos). */
interface MachineEffect {
  readonly type: string
  readonly attempt?: AttemptLike
  readonly draft?: string
  readonly claim?: ClaimLike
  readonly args?: string
  readonly text?: string
  readonly level?: 'info' | 'error'
  readonly retainSuffixOf?: string | null
}

/** Face da máquina que o harness usa (a classe real é carregada em runtime). */
interface MachineLike {
  dispatch(event: Record<string, unknown>): readonly MachineEffect[]
}

/** Construtor do `SubmitMachine` real. */
type MachineConstructor = new () => MachineLike

/** Módulo carregado uma única vez por arquivo de teste. */
let machineConstructor: Promise<MachineConstructor> | undefined

/**
 * Carrega (uma vez) o `SubmitMachine` real do checkout.
 * @returns o construtor da máquina pura.
 */
async function loadMachine(): Promise<MachineConstructor> {
  if (machineConstructor === undefined) {
    machineConstructor = import(pathToFileURL(MACHINE_PATH).href).then(
      (loaded: { SubmitMachine: MachineConstructor }) => loaded.SubmitMachine,
    )
  }
  return await machineConstructor
}

/** Harness da fonte: stores reais sobre o Remote falso. */
interface SourceHarness {
  readonly source: ReturnType<typeof createBtwSource>
  readonly stores: BtwStores
  readonly remote: FakeBtwRemote
}

/**
 * Cria a fonte `/btw` sobre stores reais.
 * @param overrides - trocas pontuais de dependências (subagente, teto).
 * @returns o harness.
 */
function createSourceHarness(overrides: Partial<BtwSourceDeps> = {}): SourceHarness {
  const remote = new FakeBtwRemote()
  let counter = 0
  const stores = new BtwStores({
    remote,
    newId: () => {
      counter += 1
      return `req-${counter}`
    },
    t: translate,
    ackTimeoutMs: 15_000,
  })
  const source = createBtwSource({
    stores,
    t: translate,
    isSubagent: () => false,
    maxQuestionChars: BTW_CLIENT_MAX_QUESTION_CHARS,
    ...overrides,
  })
  return { source, stores, remote }
}

/** Opções do {@link drive}. */
interface DriveOptions {
  /** Quando `true`, aplica o chip persistido antes do Enter (`dispatch claim`). */
  readonly chip?: boolean
  /** Nº de anexos no envelope do `enter`. */
  readonly attachments?: number
  /** Fontes na ORDEM DE REGISTRO (a que o `ui-input-trigger` usa). */
  readonly sources: readonly HarnessSource[]
}

/** Resultado de uma submissão dirigida. */
interface DriveResult {
  /** Todos os efeitos, na ordem de execução do compositor. */
  readonly effects: readonly MachineEffect[]
  /** Só os `type` dos efeitos (asserção legível). */
  readonly types: readonly string[]
  /** Tipos por chamada de `dispatch` (index 0 = claim do chip, se houver). */
  readonly dispatches: readonly (readonly string[])[]
  /** Quantos `claim.submit` o harness executou (o Host só é chamado nos não-vazios). */
  readonly submits: number
}

/**
 * Roda o laço de adjudicação do controller (`controller.adjudicate`): fontes na
 * ordem de registro, `line.startsWith(trigger)`, primeiro não-`undefined`
 * vence; rejeição propaga para o compositor virar `adjudication-failed`.
 * @param sources - fontes registradas.
 * @param line - rascunho aparado.
 * @param signal - sinal da tentativa.
 * @param envelope - anexos que acompanham a submissão.
 * @returns o outcome vencedor (ou `undefined` = default sink).
 */
async function pollEnter(
  sources: readonly HarnessSource[],
  line: string,
  signal: AbortSignal,
  envelope: { readonly attachments: number },
): Promise<unknown> {
  const session = { sessionId: SESSION_ID }
  for (const source of sources) {
    if (source.matchEnter === undefined) continue
    if (!line.startsWith(source.trigger)) continue
    if (signal.aborted) throw new Error('slash adjudication aborted')
    const outcome = await source.matchEnter(session, line, signal, envelope)
    if (outcome !== undefined) return outcome
  }
  return undefined
}

/**
 * Dirige uma submissão pelo `SubmitMachine` REAL, executando os efeitos como o
 * shell do compositor faria (adjudicação, `claim.submit`, `submit-settled`).
 * @param draft - rascunho digitado.
 * @param options - chip, anexos e fontes registradas.
 * @returns os efeitos e o nº de submits executados.
 */
async function drive(draft: string, options: DriveOptions): Promise<DriveResult> {
  const Machine = await loadMachine()
  const machine = new Machine()
  const effects: MachineEffect[] = []
  const dispatches: string[][] = []
  let submits = 0
  const dispatch = (event: Record<string, unknown>): MachineEffect[] => {
    const list = [...machine.dispatch(event)]
    dispatches.push(list.map((effect) => effect.type))
    effects.push(...list)
    return list
  }
  const attachments = options.attachments ?? 0
  if (options.chip === true) {
    const ours = options.sources.find((source) => source.name === 'dsh-btw')
    if (ours?.matchClaim === undefined) {
      assert.fail('a fonte /btw precisa restaurar o chip (matchClaim)')
    }
    const claim = await ours.matchClaim(
      { sessionId: SESSION_ID },
      '/btw',
      new AbortController().signal,
    )
    assert.ok(claim !== undefined, 'o chip persistido devolve um claim')
    dispatch({ type: 'claim', claim })
  }
  const attachmentIds = Array.from({ length: attachments }, (_, index) => `attachment-${index + 1}`)
  const queue: MachineEffect[] = [
    ...dispatch({
      type: 'enter',
      mode: 'queue',
      draft,
      occurrences: [],
      quotes: [],
      attachmentIds,
    }),
  ]
  while (queue.length > 0) {
    const effect = queue.shift()
    if (effect === undefined) break
    if (effect.type === 'adjudicate') {
      const attempt = effect.attempt
      assert.ok(attempt !== undefined, 'efeito "adjudicate" sem tentativa')
      let outcome: unknown
      try {
        outcome = await pollEnter(options.sources, effect.draft ?? draft, attempt.signal, { attachments })
      } catch (error) {
        dispatch({
          type: 'adjudication-failed',
          attempt,
          message: error instanceof Error ? error.message : String(error),
        })
        continue
      }
      queue.push(...dispatch({ type: 'adjudicated', attempt, outcome }))
      continue
    }
    if (effect.type === 'begin-submit') {
      const attempt = effect.attempt
      assert.ok(attempt !== undefined, 'efeito "begin-submit" sem tentativa')
      const claim = effect.claim
      assert.ok(claim !== undefined, 'begin-submit sem claim')
      let outcome: { readonly kind: 'success' | 'error'; readonly text?: string }
      try {
        outcome = await claim.submit(effect.args ?? '', {}, [])
      } catch (error) {
        outcome = { kind: 'error', text: error instanceof Error ? error.message : String(error) }
      }
      submits += 1
      queue.push(...dispatch({
        type: 'submit-settled',
        attempt,
        ok: outcome.kind === 'success',
        command: undefined,
        outcome,
      }))
      continue
    }
    // `notice` / `commit-draft` / `default-sink` são aplicados pelo shell do
    // compositor: o harness só os registra para as asserções.
  }
  return {
    effects,
    types: effects.map((effect) => effect.type),
    dispatches,
    submits,
  }
}

/** Texto do primeiro `notice` (ou `undefined`). */
function noticeOf(result: DriveResult): string | undefined {
  return result.effects.find((effect) => effect.type === 'notice')?.text
}

/** Fonte rival `command` (registrada ANTES da nossa: a ordem de registro conta). */
function commandSource(matchEnter: HarnessSource['matchEnter']): HarnessSource {
  return {
    trigger: '/',
    name: 'command',
    order: 0,
    matchEnter: matchEnter ?? (async () => undefined),
  }
}

test('W1: `/btw pergunta` sem chip ⇒ adjudicate → begin-submit → commit-draft, nada ao modelo', { skip: SKIP }, async () => {
  const harness = createSourceHarness()
  const rival = commandSource(async () => undefined)
  const result = await drive('/btw pergunta', { sources: [rival, harness.source] })
  assert.deepEqual(result.types, ['adjudicate', 'begin-submit', 'commit-draft'])
  assert.equal(result.types.includes('default-sink'), false, 'nada vai ao fluxo de mensagens')
  assert.equal(result.submits, 1)
  assert.equal(harness.remote.asks.length, 1)
  assert.equal(harness.remote.asks[0]?.request.question, 'pergunta')
  assert.equal(noticeOf(result), undefined)
})

test('W2: com chip ⇒ begin-submit direto e matchEnter NÃO consultado', { skip: SKIP }, async () => {
  const harness = createSourceHarness()
  let matchEnterCalls = 0
  const watched: HarnessSource = {
    ...harness.source,
    async matchEnter(session, line, signal, envelope) {
      matchEnterCalls += 1
      return harness.source.matchEnter(session, line, signal, envelope)
    },
  }
  const result = await drive('/btw pergunta', { chip: true, sources: [watched] })
  assert.deepEqual(result.types, ['begin-submit', 'commit-draft'])
  assert.equal(matchEnterCalls, 0, 'o Enter com chip não passa pelo matchEnter')
  assert.equal(result.types.includes('default-sink'), false, 'nada vai ao fluxo de mensagens')
  assert.equal(result.submits, 1)
  assert.equal(harness.remote.asks[0]?.request.question, 'pergunta')
})

test('W3: `/btw` vazio ⇒ reopen + commit-draft, 0 asks ao Host', { skip: SKIP }, async () => {
  const harness = createSourceHarness()
  const store = harness.stores.of(SESSION_ID)
  assert.equal(store.view.getSnapshot().visible, false)
  const result = await drive('/btw', { sources: [harness.source] })
  assert.deepEqual(result.types, ['adjudicate', 'begin-submit', 'commit-draft'])
  assert.equal(result.types.includes('default-sink'), false, 'nada vai ao fluxo de mensagens')
  assert.equal(result.submits, 1, 'o submit vazio é executado uma vez')
  assert.equal(harness.remote.asks.length, 0, 'o vazio não chama o Host')
  assert.equal(store.view.getSnapshot().visible, true, 'reopen mostrou o cartão')
})

test('W4: Host recusa o pedido ⇒ notice com a mensagem, rascunho retido', { skip: SKIP }, async () => {
  const harness = createSourceHarness()
  harness.remote.startResults.push({ ok: false, error: { code: 'btw/no-header', message: 'sem histórico' } })
  const result = await drive('/btw pergunta', { sources: [harness.source] })
  assert.deepEqual(result.types, ['adjudicate', 'begin-submit', 'notice'])
  assert.equal(noticeOf(result), en['btw.error.noHeader'])
  assert.equal(result.types.includes('commit-draft'), false, 'o rascunho é retido')
  assert.equal(result.types.includes('default-sink'), false, 'nada vai ao modelo')
  assert.equal(result.submits, 1)
})

test('W5: anexos ⇒ adjudication-failed com btw.error.attachments, sem default-sink', { skip: SKIP }, async () => {
  const harness = createSourceHarness()
  const result = await drive('/btw pergunta', { attachments: 1, sources: [harness.source] })
  assert.deepEqual(result.types, ['adjudicate', 'notice'])
  assert.equal(noticeOf(result), en['btw.error.attachments'])
  assert.equal(result.types.includes('default-sink'), false)
  assert.equal(result.types.includes('commit-draft'), false)
  assert.equal(result.submits, 0)
})

test('W6: sessão de subagente ⇒ adjudication-failed com btw.error.subagent', { skip: SKIP }, async () => {
  const harness = createSourceHarness({ isSubagent: () => true })
  const result = await drive('/btw pergunta', { sources: [harness.source] })
  assert.deepEqual(result.types, ['adjudicate', 'notice'])
  assert.equal(noticeOf(result), en['btw.error.subagent'])
  assert.equal(result.types.includes('default-sink'), false)
  assert.equal(result.submits, 0)
})

test('W7a: rival `command` registrado antes e devolvendo undefined ⇒ o laço chega ao /btw', { skip: SKIP }, async () => {
  const harness = createSourceHarness()
  const rival = commandSource(async () => undefined)
  const result = await drive('/btw pergunta', { sources: [rival, harness.source] })
  assert.deepEqual(result.types, ['adjudicate', 'begin-submit', 'commit-draft'])
  assert.equal(result.submits, 1)
  assert.equal(harness.remote.asks[0]?.request.question, 'pergunta')
})

test('W7b: rival `command` REJEITANDO bloqueia só o caminho colado (limite RC-26)', { skip: SKIP }, async () => {
  // LIMITE CONHECIDO (RC-26), documentado no teste: a fonte `command` do
  // `ui-commands` faz `await` do catálogo do Host e REJEITA quando o
  // `commands.list` falha (`ui-commands/service.ts:344`); o
  // `controller.adjudicate` propaga a rejeição e o compositor vira
  // `adjudication-failed` — o `/btw` COLADO fica bloqueado enquanto o catálogo
  // rejeitar. O caminho do CHIP (Espaço) é imune: `matchSpace` é síncrono e não
  // consulta o catálogo (prova: W2 + T9).
  const harness = createSourceHarness()
  const rival = commandSource(async () => {
    throw new Error('commands.list falhou: gateway/x')
  })
  const result = await drive('/btw pergunta', { sources: [rival, harness.source] })
  assert.deepEqual(result.types, ['adjudicate', 'notice'])
  assert.equal(noticeOf(result), 'commands.list falhou: gateway/x')
  assert.equal(result.types.includes('default-sink'), false, 'a linha não vai ao modelo')
  assert.equal(result.submits, 0)
})

test('W8: `/btwx` não é nosso ⇒ default-sink (vai ao modelo, é outro token)', { skip: SKIP }, async () => {
  const harness = createSourceHarness()
  const rival = commandSource(async () => undefined)
  const result = await drive('/btwx', { sources: [rival, harness.source] })
  assert.deepEqual(result.types, ['adjudicate', 'default-sink'])
  assert.equal(result.types.includes('commit-draft'), false)
  assert.equal(result.submits, 0)
  assert.equal(harness.remote.asks.length, 0)
})

test('W9: o commit-draft chega com o stream do FakeBtwRemote AINDA ABERTO', { skip: SKIP }, async () => {
  const harness = createSourceHarness()
  const result = await drive('/btw pergunta', { sources: [harness.source] })
  assert.equal(result.types.includes('commit-draft'), true)
  assert.equal(result.types.includes('default-sink'), false, 'nada vai ao fluxo de mensagens')
  assert.equal(result.submits, 1)
  const ask = harness.remote.asks[0]
  assert.ok(ask !== undefined)
  assert.equal(ask.handle.disposed, false, 'o ACK liberou o compositor sem esperar o stream')
  assert.equal(harness.stores.of(SESSION_ID).view.getSnapshot().state, 'streaming')
  assert.equal(noticeOf(result), undefined)
})
