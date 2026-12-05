/**
 * Suíte da fonte `/btw` da pipeline `ui-input-trigger` (F2-03, PASSO 2 — T1…T9).
 *
 * Tudo determinístico e offline: o ACK/stream vêm do `FakeBtwRemote` da F2-02 e
 * o bombeamento do *stream* avança por microtasks (`flushMicrotasks`) — nenhum
 * `sleep`/`setTimeout` real. O dicionário `en` faz de `t`, então as mensagens
 * esperadas são as do catálogo.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  BTW_CLIENT_MAX_QUESTION_CHARS,
  BTW_LINE,
  createBtwSource,
} from '../../src/client/source.ts'
import type { BtwSourceDeps } from '../../src/client/source.ts'
import { BtwStores } from '../../src/client/store.ts'
import { en } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'
import { FakeBtwRemote, flushMicrotasks } from './helpers/fake-remote.ts'

/** Projeção de sessão usada nos testes. */
const SESSION = { sessionId: 's1' } as const

/** Sinal de tentativa de submit já válido (nada nestes casos aborta). */
const SIGNAL = new AbortController().signal

/** `t` de teste sobre o dicionário inglês (mesmo contrato do `locale.bind`). */
function translate(key: BtwKey, params: Record<string, unknown> = {}): string {
  const template = en[key]
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match)
}

/** Claim estrutural que a fonte produz (o tipo real é interno à fonte). */
interface TestClaim {
  readonly name: string
  readonly token: string
  readonly hint?: string
  readonly submit: (
    args: string,
    actx?: unknown,
    attachments?: readonly unknown[],
  ) => Promise<{ readonly kind: 'success' | 'error'; readonly text?: string }>
}

/** Outcome de adjudicação estrutural (`{claim} | 'handled' | undefined`). */
interface TestPickOutcome {
  readonly claim: TestClaim
}

/** `true` quando o outcome traz um claim. */
function isClaimOutcome(value: unknown): value is TestPickOutcome {
  return typeof value === 'object' && value !== null && 'claim' in value
}

/** Extrai o claim de um outcome, com mensagem clara quando ele não veio. */
function claimOf(outcome: unknown): TestClaim {
  if (!isClaimOutcome(outcome)) assert.fail('o outcome deveria trazer um claim')
  return outcome.claim
}

/** Harness do teste: fonte + stores reais + Remote falso. */
interface Harness {
  readonly source: ReturnType<typeof createBtwSource>
  readonly stores: BtwStores
  readonly remote: FakeBtwRemote
}

/**
 * Cria a fonte com stores reais sobre o Remote falso.
 * @param overrides - trocas pontuais de dependências (subagente, teto, stores).
 * @returns o harness.
 */
function createHarness(overrides: Partial<BtwSourceDeps> = {}): Harness {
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

test('T1: forma da fonte (campos fixos, hooks presentes, hooks extras ausentes)', () => {
  const { source } = createHarness()
  assert.equal(source.trigger, '/')
  assert.equal(source.name, 'dsh-btw')
  assert.equal(source.order, -10)
  assert.ok(source.order < 0, 'order negativo vence o poll de matchSpace')
  assert.equal(source.showGroupTitle, false)
  const record = source as unknown as Record<string, unknown>
  for (const method of ['candidates', 'onPick', 'matchSpace', 'matchClaim', 'matchEnter'] as const) {
    assert.equal(typeof record[method], 'function', `${method} presente`)
  }
  for (const absent of ['warm', 'lexicon', 'subscribeLexicon', 'openReference', 'header'] as const) {
    assert.equal(record[absent], undefined, `${absent} ausente`)
  }
})

test('T2: tabela do matchEnter (linha → resultado)', async () => {
  const { source, remote } = createHarness()
  const claimed = ['/btw pergunta', '/btw', '/btw\tx', '/btw a\nb'] as const
  const unclaimed = ['/btwx', '/side', '/skill x', 'btw x', '', '/ btw', '/BTW x'] as const
  for (const line of claimed) {
    const outcome = await source.matchEnter(SESSION, line, SIGNAL, { attachments: 0 })
    const claim = claimOf(outcome)
    assert.equal(claim.name, 'btw', `"${line}" é reclamada pelo /btw`)
    assert.equal(claim.token, '/btw ')
    assert.equal(BTW_LINE.test(line), true, `BTW_LINE casa "${line}"`)
  }
  for (const line of unclaimed) {
    assert.equal(
      await source.matchEnter(SESSION, line, SIGNAL, { attachments: 0 }),
      undefined,
      `"${line}" NÃO é reclamada pelo /btw`,
    )
    assert.equal(BTW_LINE.test(line), false, `BTW_LINE não casa "${line}"`)
  }
  assert.equal(remote.asks.length, 0, 'matchEnter nunca chama o Host')
})

test('T3: recusas do matchEnter (anexos, subagente, pergunta longa) sem tocar no Host', async () => {
  const withAttachments = createHarness()
  await assert.rejects(
    () => withAttachments.source.matchEnter(SESSION, '/btw pergunta', SIGNAL, { attachments: 1 }),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.message, translate('btw.error.attachments'))
      return true
    },
  )
  assert.equal(withAttachments.remote.asks.length, 0)

  const subagent = createHarness({ isSubagent: () => true })
  await assert.rejects(
    () => subagent.source.matchEnter(SESSION, '/btw pergunta', SIGNAL, { attachments: 0 }),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.message, translate('btw.error.subagent'))
      return true
    },
  )
  assert.equal(subagent.remote.asks.length, 0)

  const tooLong = createHarness()
  const longLine = `/btw ${'x'.repeat(BTW_CLIENT_MAX_QUESTION_CHARS + 1)}`
  await assert.rejects(
    () => tooLong.source.matchEnter(SESSION, longLine, SIGNAL, { attachments: 0 }),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(
        error.message,
        translate('btw.error.tooLong', { max: BTW_CLIENT_MAX_QUESTION_CHARS }),
      )
      return true
    },
  )
  assert.equal(tooLong.remote.asks.length, 0)
})

test('T4: claim (name/token/hint; sem `attachments`)', async () => {
  const { source } = createHarness()
  const claim = claimOf(await source.matchEnter(SESSION, '/btw pergunta', SIGNAL, { attachments: 0 }))
  assert.equal(claim.name, 'btw')
  assert.equal(claim.token, '/btw ')
  assert.equal(claim.hint, en['btw.placeholder'])
  assert.equal(Object.hasOwn(claim, 'attachments'), false, 'o claim não declara aceitar anexos')
  assert.equal((claim as unknown as Record<string, unknown>)['attachments'], undefined)
})

test('T5: submit resolve no ACK; vazio reabre; recusas retêm o rascunho', async () => {
  // `/btw` vazio e `'   '` ⇒ reopen e ZERO asks.
  const empty = createHarness()
  const emptyStore = empty.stores.of('s1')
  const emptyClaim = claimOf(await empty.source.matchEnter(SESSION, '/btw', SIGNAL, { attachments: 0 }))
  assert.equal(emptyStore.view.getSnapshot().visible, false, 'o cartão começa oculto')
  assert.deepEqual(await emptyClaim.submit(''), { kind: 'success' })
  assert.equal(emptyStore.view.getSnapshot().visible, true, 'reopen mostrou o cartão')
  emptyStore.hide()
  assert.deepEqual(await emptyClaim.submit('   '), { kind: 'success' })
  assert.equal(emptyStore.view.getSnapshot().visible, true, 'reopen vale também para espaços')
  assert.equal(empty.remote.asks.length, 0, 'vazio/espaços não chamam o Host')

  // Sucesso: resolve no ACK, com o stream AINDA ABERTO.
  const ok = createHarness()
  const okStore = ok.stores.of('s1')
  const okClaim = claimOf(await ok.source.matchEnter(SESSION, '/btw pergunta', SIGNAL, { attachments: 0 }))
  const okOutcome = await okClaim.submit('pergunta')
  assert.deepEqual(okOutcome, { kind: 'success' })
  assert.equal(ok.remote.asks.length, 1)
  const ask = ok.remote.asks[0]
  assert.ok(ask !== undefined)
  assert.equal(ask.request.question, 'pergunta')
  assert.equal(ask.watched, true, 'a store abriu o watch no ACK')
  assert.equal(ask.handle.disposed, false, 'o submit não espera o stream')
  assert.equal(okStore.view.getSnapshot().state, 'streaming')

  // Stream ativo ⇒ recusa busy com UM só ask.
  assert.deepEqual(
    await okClaim.submit('outra'),
    { kind: 'error', text: en['btw.error.busy'] },
  )
  assert.equal(ok.remote.asks.length, 1, 'a recusa busy não abre troca nova')

  // Erro DEPOIS do ACK não altera o submit já resolvido (só a view).
  ask.handle.push({ kind: 'error', code: 'btw/provider', message: 'falhou', retryable: false })
  await flushMicrotasks()
  assert.deepEqual(okOutcome, { kind: 'success' }, 'o submit já tinha resolvido no ACK')
  assert.equal(okStore.view.getSnapshot().state, 'error')

  // Recusa de admissão: no transporte (b) o `accepted` nunca chega e o `start`
  // volta não-ok — é esse o "erro antes do accepted" que o submit converte na
  // mensagem localizada, com a view de volta ao estado anterior.
  const refused = createHarness()
  refused.remote.startResults.push({ ok: false, error: { code: 'btw/no-header', message: 'sem histórico' } })
  const refusedStore = refused.stores.of('s1')
  const previous = refusedStore.view.getSnapshot()
  const refusedClaim = claimOf(await refused.source.matchEnter(SESSION, '/btw pergunta', SIGNAL, { attachments: 0 }))
  assert.deepEqual(
    await refusedClaim.submit('pergunta'),
    { kind: 'error', text: en['btw.error.noHeader'] },
  )
  assert.equal(refusedStore.view.getSnapshot(), previous, 'a view volta ao estado anterior')

  // Subagente e pergunta longa também são recusados no submit (0 asks).
  const subagent = createHarness({ isSubagent: () => true })
  const subagentClaim = await subagent.source.matchClaim(SESSION, '/btw', SIGNAL)
  assert.ok(subagentClaim !== undefined, 'o chip persistido é restaurável em subagente')
  assert.deepEqual(
    await subagentClaim.submit('pergunta'),
    { kind: 'error', text: en['btw.error.subagent'] },
  )
  assert.equal(subagent.remote.asks.length, 0)

  const tiny = createHarness({ maxQuestionChars: 10 })
  const tinyClaim = claimOf(await tiny.source.matchEnter(SESSION, '/btw ok', SIGNAL, { attachments: 0 }))
  assert.deepEqual(
    await tinyClaim.submit('x'.repeat(11)),
    { kind: 'error', text: translate('btw.error.tooLong', { max: 10 }) },
  )
  assert.equal(tiny.remote.asks.length, 0)
})

test('T6: candidates (posição, subagente, aborto e filtro por consulta)', async () => {
  const { source } = createHarness()
  assert.deepEqual(
    await source.candidates(SESSION, { query: '', position: 'inline', signal: SIGNAL }),
    [],
    'menu inline não lista o /btw',
  )
  const subagent = createHarness({ isSubagent: () => true })
  assert.deepEqual(
    await subagent.source.candidates(SESSION, { query: 'btw', position: 'leading', signal: SIGNAL }),
    [],
    'sessão de subagente não lista o /btw',
  )
  const aborted = new AbortController()
  aborted.abort()
  assert.deepEqual(
    await source.candidates(SESSION, { query: 'btw', position: 'leading', signal: aborted.signal }),
    [],
    'requisição abortada devolve []',
  )
  for (const query of ['', 'b', 'bt', 'btw', 'BT']) {
    const items = await source.candidates(SESSION, { query, position: 'leading', signal: SIGNAL })
    assert.equal(items.length, 1, `consulta "${query}" lista 1 item`)
    const item = items[0]
    assert.ok(item !== undefined)
    assert.equal(item.name, 'btw')
    assert.equal(item.label, en['btw.command'])
    assert.equal(item.description, en['btw.command.description'])
    assert.equal(item.hint, en['btw.placeholder'])
  }
  for (const query of ['x', 'side']) {
    assert.deepEqual(
      await source.candidates(SESSION, { query, position: 'leading', signal: SIGNAL }),
      [],
      `consulta "${query}" não lista o /btw`,
    )
  }
})

test('T7: onPick / matchSpace / matchClaim', async () => {
  const { source } = createHarness()
  const picked = claimOf(source.onPick({ session: SESSION }))
  assert.equal(picked.name, 'btw')
  assert.equal(picked.token, '/btw ')
  assert.equal(picked.hint, en['btw.placeholder'])

  for (const token of ['/btwx', '/side', 'btw']) {
    assert.equal(source.matchSpace(SESSION, token), undefined, `matchSpace("${token}") não é nosso`)
    assert.equal(await source.matchClaim(SESSION, token, SIGNAL), undefined, `matchClaim("${token}") não é nosso`)
  }
  const spaceClaim = claimOf(source.matchSpace(SESSION, '/btw'))
  assert.equal(spaceClaim.name, 'btw')
  assert.equal(spaceClaim.token, '/btw ')
  const restored = await source.matchClaim(SESSION, '/btw', SIGNAL)
  assert.ok(restored !== undefined)
  assert.equal(restored.name, 'btw')
  assert.equal(restored.token, '/btw ')

  const subagent = createHarness({ isSubagent: () => true })
  assert.equal(subagent.source.matchSpace(SESSION, '/btw'), undefined, 'matchSpace recusa subagente')
  assert.ok(
    (await subagent.source.matchClaim(SESSION, '/btw', SIGNAL)) !== undefined,
    'matchClaim restaura o chip; o submit é quem recusa o subagente',
  )
})

test('T8: invariantes da fonte (sem diagnóstico, sem comando, sem API proibida)', async () => {
  const calls: unknown[][] = []
  const spy = (...args: unknown[]): void => { calls.push(args) }
  const original = {
    log: console.log,
    warn: console.warn,
    error: console.error,
    info: console.info,
    debug: console.debug,
  }
  console.log = spy
  console.warn = spy
  console.error = spy
  console.info = spy
  console.debug = spy
  try {
    const sentinel = 'PERGUNTA-SENTINELA-NAO-LOGAR'
    const harness = createHarness()
    const claim = claimOf(await harness.source.matchEnter(SESSION, `/btw ${sentinel}`, SIGNAL, { attachments: 0 }))
    assert.deepEqual(await claim.submit(sentinel), { kind: 'success' })

    const failingHarness = createHarness()
    failingHarness.remote.startResults.push({ ok: false, error: { code: 'btw/provider', message: 'falhou' } })
    const failing = claimOf(
      await failingHarness.source.matchEnter(SESSION, '/btw outra', SIGNAL, { attachments: 0 }),
    )
    assert.deepEqual((await failing.submit('outra')).kind, 'error')

    await harness.source.candidates(SESSION, { query: 'btw', position: 'leading', signal: SIGNAL })
    claimOf(harness.source.onPick({ session: SESSION }))
    await assert.rejects(() => harness.source.matchEnter(SESSION, '/btw x', SIGNAL, { attachments: 2 }))
  } finally {
    console.log = original.log
    console.warn = original.warn
    console.error = original.error
    console.info = original.info
    console.debug = original.debug
  }
  assert.equal(calls.length, 0, 'a fonte nunca escreve no console')
  for (const args of calls) {
    assert.equal(args.some((arg) => String(arg).includes('SENTINELA')), false, 'a pergunta nunca vai ao console')
  }

  const text = readFileSync(new URL('../../src/client/source.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(text, /commands\.execute/, 'sem execução de comando do Host')
  assert.doesNotMatch(text, /\$stream\(/, 'sem stream próprio')
  assert.doesNotMatch(text, /randomUUID/, 'sem o UUID nativo (RC-38)')
  assert.doesNotMatch(text, /console\./, 'sem console na fonte')
  assert.doesNotMatch(text, /@deepseek-ai\//, 'sem importar o DSH no cliente (ADR-11)')
  assert.doesNotMatch(text, /from '\.\.\/host\//, 'a fonte não toca a metade Host')
})

test('T9: o poll de matchSpace segue `order` (a nossa fonte vence o Espaço)', () => {
  interface PollableSource {
    readonly trigger: string
    readonly name: string
    readonly order?: number
    matchSpace?(session: { readonly sessionId: string }, token: string): unknown
  }
  const ours: PollableSource = createHarness().source
  let rivalCalls = 0
  const rivalClaim = { name: 'rival', token: '/rival ', submit: async () => ({ kind: 'success' as const }) }
  const rival: PollableSource = {
    trigger: '/',
    name: 'command',
    order: 0,
    matchSpace() {
      rivalCalls += 1
      return { claim: rivalClaim }
    },
  }
  // Registro do `ui-commands` é ANTES do nosso: a ordem de registro não pode
  // decidir o Espaço, só o `order` (controller.onSpace filtra por trigger e
  // ordena por `order` ascendente — service.ts:103 do checkout).
  const registered = [rival, ours]
  const roster = registered
    .filter((candidate) => candidate.trigger === '/')
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  assert.equal(roster[0]?.name, 'dsh-btw', 'order -10 vem antes de order 0')
  let winner: unknown
  for (const candidate of roster) {
    if (candidate.matchSpace === undefined) continue
    const outcome = candidate.matchSpace(SESSION, '/btw')
    if (outcome === undefined) continue
    winner = outcome
    break
  }
  if (!isClaimOutcome(winner)) assert.fail('o poll não entregou um claim')
  assert.equal(winner.claim.name, 'btw', 'o claim do chip /btw é o NOSSO')
  assert.equal(rivalCalls, 0, 'a fonte rival nem foi consultada no Espaço')
})
