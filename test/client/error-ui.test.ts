/**
 * F4-03 — UX de erro do `/btw` no cliente (PASSO 8): banner de retry/fila/espera,
 * botão "tentar de novo" idempotente, cessão de estado coerente no cartão e
 * paridade das chaves i18n novas.
 *
 * Sem `sleep`: `bannerFor` recebe o relógio injetado, a store real roda sobre o
 * `FakeBtwRemote` e o cartão REAL é renderizado num jsdom com eventos de React.
 * É a prova de UI que falta à suíte de integração (Host).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import reactDomClient from 'react-dom/client'
import { BTW_STATUS_STATES, BTW_FAILURE_REASONS } from '../../src/shared/wire.ts'
import type { BtwChunk, BtwFailureReason } from '../../src/shared/wire.ts'
import { bannerFor } from '../../src/client/error-ui.ts'
import type { Banner } from '../../src/client/error-ui.ts'
import { FAILURE_REASON_KEYS, en, pt, reasonKeyOf, zh } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'
import { BtwStores, INITIAL_VIEW, reduceChunk } from '../../src/client/store.ts'
import type { BtwStore, BtwStoreDeps, BtwView } from '../../src/client/store.ts'
import { FakeBtwRemote, flushMicrotasks } from './helpers/fake-remote.ts'
import type { FakeBtwAsk } from './helpers/fake-remote.ts'
import { installDom } from './helpers/dom.ts'
import type { InstalledDom } from './helpers/dom.ts'
import { loadClient } from './helpers/tsx.ts'

/** Forma do módulo do cartão carregado da árvore transpilada. */
interface CardModule {
  readonly BtwCard: (props: {
    readonly sessionId: string
    readonly useBtw: <T>(select: (view: BtwView) => T) => T
    cancel(): void
    hide(): void
    t(key: BtwKey, params?: Record<string, unknown>): string
    retry?: () => void
  }) => ReactNode
}

/** Módulo do cartão (uma carga por arquivo). */
const cardModule = await loadClient<CardModule>('src/client/BtwCard.tsx')

/** Tradutor de teste sobre um dicionário (troca `{param}`). */
function translateWith(dictionary: Readonly<Record<string, string>>): (key: BtwKey, params?: Record<string, unknown>) => string {
  return (key, params = {}) => {
    const template = dictionary[key]
    if (template === undefined) return key
    return template.replace(/\{(\w+)\}/g, (match, name: string) => name in params ? String(params[name]) : match)
  }
}

/** Tradutor padrão (inglês). */
const t = translateWith(en)

/** Tradutor pt-BR. */
const tPt = translateWith(pt)

// ────────────────────────────────────────────────────────────────────────────
// bannerFor — decisão PURA
// ────────────────────────────────────────────────────────────────────────────

/** Chunk `status` de retry. */
function retryChunk(overrides: Partial<Extract<BtwChunk, { kind: 'status' }>> = {}): unknown {
  return { kind: 'status', state: 'retrying', attempt: 2, maxAttempts: 5, ...overrides }
}

/** Chunk `error` do fio. */
function errorChunk(reason: BtwFailureReason | undefined, retryable: boolean, code = 'btw/provider'): unknown {
  return { kind: 'error', code, message: 'falhou', retryable, ...reason === undefined ? {} : { reason } }
}

test('E1: retrying sem retryAfterMs ⇒ btw.status.retrying com {n}/{max} em en e pt', () => {
  const banner = bannerFor(retryChunk(), 0, 0)
  assert.deepEqual(banner, {
    tone: 'warn',
    messageKey: 'btw.status.retrying',
    params: { n: 2, max: 5 },
    showRetry: false,
    substate: 'retrying',
  } satisfies Banner)
  assert.equal(t('btw.status.retrying', banner?.params), 'Retrying (2/5)…')
  assert.equal(tPt('btw.status.retrying', banner?.params), 'Tentando de novo (2/5)…')
})

test('E2: retrying com retryAfterMs ⇒ contagem "em N s" que decai com o relógio injetado', () => {
  const started = 10_000
  const fresh = bannerFor(retryChunk({ retryAfterMs: 1500 }), started, started)
  assert.equal(fresh?.messageKey, 'btw.status.retryingAfter')
  assert.equal(fresh?.params['seconds'], 2, 'ceil(1500/1000)')
  assert.equal(tPt('btw.status.retryingAfter', fresh?.params), 'Tentando de novo (2/5) em 2 s…')
  assert.equal(t('btw.status.retryingAfter', fresh?.params), 'Retrying (2/5) in 2s…')
  const oneSecondLater = bannerFor(retryChunk({ retryAfterMs: 1500 }), started + 1000, started)
  assert.equal(oneSecondLater?.params['seconds'], 1, 'contagem decaiu')
  const expired = bannerFor(retryChunk({ retryAfterMs: 1500 }), started + 9000, started)
  assert.equal(expired?.params['seconds'], 1, 'nunca mostra 0 s')
})

test('E3: queued ⇒ btw.status.queued com a posição e tom info', () => {
  const banner = bannerFor({ kind: 'status', state: 'queued', position: 3 })
  assert.deepEqual(banner, {
    tone: 'info',
    messageKey: 'btw.status.queued',
    params: { position: 3 },
    showRetry: false,
    substate: 'queued',
  } satisfies Banner)
  assert.match(tPt('btw.status.queued', banner?.params), /posição 3/)
})

test('E4: waiting ⇒ btw.status.stalled com os segundos de silêncio', () => {
  const banner = bannerFor({ kind: 'status', state: 'waiting', elapsedMs: 8000 })
  assert.equal(banner?.tone, 'info')
  assert.equal(banner?.messageKey, 'btw.status.stalled')
  assert.equal(banner?.substate, 'waiting')
  assert.equal(banner?.params['seconds'], 8)
  assert.equal(tPt('btw.status.stalled', banner?.params), 'Aguardando o provedor (8 s sem resposta)…')
  const twelve = bannerFor({ kind: 'status', state: 'waiting', elapsedMs: 12_400 })
  assert.equal(twelve?.params['seconds'], 12, 'arredonda o silêncio para segundos')
})

test('E5: os 15 motivos de BtwFailureReason têm chave en/pt/zh e tom error', () => {
  assert.equal(BTW_FAILURE_REASONS.length, 15)
  for (const reason of BTW_FAILURE_REASONS) {
    const banner = bannerFor(errorChunk(reason, true))
    assert.equal(banner?.tone, 'error', `${reason}: tom`)
    assert.equal(banner?.showRetry, true, `${reason}: retryable`)
    assert.equal(banner?.messageKey, FAILURE_REASON_KEYS[reason], `${reason}: chave`)
    assert.equal(reasonKeyOf(reason), FAILURE_REASON_KEYS[reason])
    for (const dictionary of [en, pt, zh]) {
      const text = dictionary[FAILURE_REASON_KEYS[reason]]
      assert.equal(typeof text, 'string', `${reason}: chave ausente no dicionário`)
      assert.ok(text.length > 0)
      assert.notEqual(text, banner?.messageKey, `${reason}: dicionário devolveu a própria chave`)
    }
  }
  // A chave do Apêndice E.2 foi SOBRESCRITA com o texto acionável de 402 (F4-03).
  assert.equal(
    en['btw.error.quota'],
    'Insufficient balance or quota (402). Add credit and try again.',
  )
  assert.equal(
    pt['btw.error.quota'],
    'Saldo ou cota insuficiente (402). Recarregue e tente de novo.',
  )
})

test('E6: showRetry SÓ com retryable=true (e o fallback sem reason usa o código)', () => {
  assert.equal(bannerFor(errorChunk('rate-limit', true))?.showRetry, true)
  assert.equal(bannerFor(errorChunk('rate-limit', false))?.showRetry, false)
  assert.equal(bannerFor({ kind: 'error', code: 'btw/busy', message: 'x' })?.showRetry, false)
  // Sem `reason` (Host antigo/erro de admissão) a mensagem cai no código.
  const legacy = bannerFor({ kind: 'error', code: 'btw/busy', message: 'x', retryable: true })
  assert.equal(legacy?.messageKey, 'btw.error.busy')
  assert.equal(legacy?.showRetry, true)
})

test('E7: chunk desconhecido/malformado é IGNORADO sem exceção', () => {
  const unknown: readonly unknown[] = [
    undefined,
    null,
    42,
    'status',
    { kind: 'status', state: 'nope' },
    { kind: 'status' },
    { kind: 'desconhecido' },
    { kind: 'text-delta', text: 'x' },
    { kind: 'done' },
    { kind: 'accepted' },
    { kind: 'usage' },
  ]
  for (const chunk of unknown) assert.equal(bannerFor(chunk), undefined, JSON.stringify(chunk))
})

// ────────────────────────────────────────────────────────────────────────────
// Store — reduceChunk + estado de espera + retry
// ────────────────────────────────────────────────────────────────────────────

/** View base visível para os testes puros. */
const BASE: BtwView = { ...INITIAL_VIEW, visible: true }

test('E8: reduceChunk do `status` mantém data-btw-state=accepting, limpa no 1.º conteúdo e no terminal', () => {
  const waiting = reduceChunk(BASE, { kind: 'status', state: 'waiting', elapsedMs: 8000 })
  assert.equal(waiting.state, 'accepting', 'data-btw-state continua accepting durante a espera')
  assert.equal(waiting.substate, 'waiting')
  assert.equal(waiting.banner?.messageKey, 'btw.status.stalled')
  // 1.º conteúdo limpa banner/substate (sem mexer no texto acumulado).
  const streaming = reduceChunk(waiting, { kind: 'text-delta', text: 'parcial' })
  assert.equal(streaming.banner, undefined)
  assert.equal(streaming.substate, undefined)
  assert.equal(streaming.text, 'parcial')
  // `done` limpa.
  const retriedAgain = reduceChunk(BASE, { kind: 'status', state: 'retrying', attempt: 1, maxAttempts: 3 })
  const done = reduceChunk(retriedAgain, {
    kind: 'done',
    exchange: { id: 'e1', question: 'q', answer: 'a', at: '2026-12-05T00:00:00.000Z', openTurn: false },
  })
  assert.equal(done.banner, undefined)
  assert.equal(done.state, 'done')
  // `error` limpa o banner e guarda reason/httpStatus/retryAfterMs.
  const error = reduceChunk(retriedAgain, {
    kind: 'error',
    code: 'btw/provider',
    message: 'falhou',
    retryable: true,
    reason: 'rate-limit',
    httpStatus: 429,
    retryAfterMs: 1000,
  })
  assert.equal(error.banner, undefined)
  assert.equal(error.state, 'error')
  assert.deepEqual(error.error, {
    code: 'btw/provider',
    message: 'falhou',
    retryable: true,
    reason: 'rate-limit',
    httpStatus: 429,
    retryAfterMs: 1000,
  })
  // `status` desconhecido devolve a MESMA referência (ignorado).
  assert.equal(reduceChunk(BASE, { kind: 'status', state: 'nope' }), BASE)
})

/** Cria a raiz de stores com ids determinísticos e timers injetáveis. */
function createStores(remote: FakeBtwRemote, overrides: Partial<BtwStoreDeps> = {}): BtwStores {
  let counter = 0
  return new BtwStores({
    remote,
    newId: () => {
      counter += 1
      return `req-${counter}`
    },
    t,
    ackTimeoutMs: 15_000,
    ...overrides,
  })
}

/** Abre uma pergunta e devolve o registro do fake. */
async function openAsk(remote: FakeBtwRemote, store: BtwStore, question = 'pergunta'): Promise<FakeBtwAsk> {
  await store.ask(question)
  const ask = remote.asks.at(-1)
  assert.ok(ask !== undefined, 'o fake registrou o start')
  return ask
}

test('E9: stream fecha SEM terminal ⇒ error{reason:stream-closed} (sem falha silenciosa)', async () => {
  const remote = new FakeBtwRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('s1')
    const ask = await openAsk(remote, store)
    ask.handle.end()
    await flushMicrotasks()
    const view = store.view.getSnapshot()
    assert.equal(view.state, 'error')
    assert.equal(view.error?.reason, 'stream-closed')
    assert.equal(view.error?.code, 'btw/internal')
  } finally {
    stores.disposeAll()
  }
})

test('E10: retry() só com state=error + retryable, reenvia a MESMA pergunta e é idempotente', async () => {
  const remote = new FakeBtwRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('s1')
    const ask = await openAsk(remote, store, 'qual a capital?')
    ask.handle.push({ kind: 'error', code: 'btw/provider', message: 'x', retryable: false, reason: 'quota' })
    await flushMicrotasks()
    store.retry?.()
    await flushMicrotasks()
    assert.equal(remote.asks.length, 1, 'erro NÃO retentável: retry é no-op')
    // Agora um erro retentável: clique duplo = UM pedido.
    const second = await openAsk(remote, store, 'segunda pergunta')
    second.handle.push({ kind: 'error', code: 'btw/provider', message: 'x', retryable: true, reason: 'rate-limit' })
    await flushMicrotasks()
    assert.equal(store.view.getSnapshot().state, 'error')
    store.retry?.()
    store.retry?.()
    await flushMicrotasks()
    assert.equal(remote.asks.length, 3, 'clique duplo ⇒ exatamente UM start novo')
    const resent = remote.asks[2]
    assert.ok(resent !== undefined)
    assert.equal(resent.request.question, 'segunda pergunta', 'reenvia a MESMA pergunta')
    assert.notEqual(
      resent.request.clientRequestId,
      second.request.clientRequestId,
      'clientRequestId novo (o Host deduplica por ele)',
    )
  } finally {
    stores.disposeAll()
  }
})

// ────────────────────────────────────────────────────────────────────────────
// Cartão REAL (jsdom) — banner, stop e retry
// ────────────────────────────────────────────────────────────────────────────

/** Handle de um cartão montado sobre uma store real. */
interface CardHarness {
  readonly container: HTMLElement
  readonly counts: { cancel: number; retry: number }
  byTestId(testId: string): HTMLElement | null
  unmount(): Promise<void>
}

/** Hook seletor sobre a store real. */
function makeUseBtw(store: BtwStore): <T>(select: (view: BtwView) => T) => T {
  return function useBtw<T>(select: (view: BtwView) => T): T {
    const snapshot = useSyncExternalStore(store.view.subscribe, store.view.getSnapshot, store.view.getSnapshot)
    return select(snapshot)
  }
}

/**
 * Monta o cartão REAL sobre a store REAL (retry → `store.retry`).
 * @param dom - jsdom instalado.
 * @param store - store da sessão.
 * @param sessionId - sessão do cartão.
 * @returns o handle do cartão.
 */
async function mountCard(dom: InstalledDom, store: BtwStore, sessionId = 's1'): Promise<CardHarness> {
  const counts = { cancel: 0, retry: 0 }
  const container = dom.document.createElement('div')
  dom.document.body.append(container)
  const root = reactDomClient.createRoot(container)
  const props = {
    sessionId,
    useBtw: makeUseBtw(store),
    cancel: (): void => { counts.cancel += 1; store.cancel() },
    hide: (): void => {},
    t,
    retry: (): void => { counts.retry += 1; store.retry?.() },
  }
  await act(async () => {
    root.render(createElement(cardModule.BtwCard, props))
  })
  return {
    container,
    counts,
    byTestId: (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`),
    async unmount(): Promise<void> {
      await act(async () => { root.unmount() })
    },
  }
}

/** Executa um bloco com jsdom instalado e restaura tudo. */
async function withDom<T>(run: (dom: InstalledDom) => Promise<T>): Promise<T> {
  const dom = installDom()
  try {
    return await run(dom)
  } finally {
    dom.uninstall()
  }
}

test('E11: durante a espera o banner é role=status/aria-live, com data-btw-substate, e o btw-stop continua visível', async () => {
  await withDom(async (dom) => {
    const remote = new FakeBtwRemote()
    const stores = createStores(remote)
    try {
      const store = stores.of('s1')
      const ask = await openAsk(remote, store)
      const card = await mountCard(dom, store)
      try {
        ask.handle.push({ kind: 'status', state: 'retrying', attempt: 2, maxAttempts: 5, retryAfterMs: 1000, reason: 'rate-limit', httpStatus: 429 })
        await flushMicrotasks()
        await act(async () => {})
        const root = card.container.querySelector<HTMLElement>('[data-btw-card]')
        assert.equal(root?.getAttribute('data-btw-state'), 'accepting', 'estado continua accepting')
        const banner = card.byTestId('btw-banner')
        assert.ok(banner !== null, 'banner no DOM')
        assert.equal(banner.getAttribute('role'), 'status')
        assert.equal(banner.getAttribute('aria-live'), 'polite')
        assert.equal(banner.getAttribute('data-btw-substate'), 'retrying')
        assert.match(banner.textContent ?? '', /Retrying \(2\/5\) in 1s…/)
        assert.ok(card.byTestId('btw-stop') !== null, 'btw-stop aparece na espera (aceita cancelar)')
        // A tecla/click de stop chama store.cancel UMA vez.
        await act(async () => { card.byTestId('btw-stop')?.click() })
        await flushMicrotasks()
        assert.equal(card.counts.cancel, 1, 'stop chamado 1×')
        assert.equal(remote.cancelled.length, 1, 'cancel unário enviado ao Host')
      } finally {
        await card.unmount()
      }
    } finally {
      stores.disposeAll()
    }
  })
})

test('E12: queued e waiting também mostram o banner com substate e o btw-stop (sem 2.º botão de cancelar)', async () => {
  await withDom(async (dom) => {
    const remote = new FakeBtwRemote()
    const stores = createStores(remote)
    try {
      const store = stores.of('s1')
      const ask = await openAsk(remote, store)
      const card = await mountCard(dom, store)
      try {
        for (const [index, state] of BTW_STATUS_STATES.entries()) {
          ask.handle.push(state === 'waiting'
            ? { kind: 'status', state, elapsedMs: 8000 }
            : state === 'queued'
              ? { kind: 'status', state, position: 2 }
              : { kind: 'status', state, attempt: 1, maxAttempts: 3 })
          await flushMicrotasks()
          await act(async () => {})
          const banner = card.byTestId('btw-banner')
          assert.ok(banner !== null, `${state}: banner`)
          assert.equal(banner.getAttribute('data-btw-substate'), state)
          assert.ok((banner.textContent ?? '').length > 0, `${state}: texto`)
          assert.equal(index === 0 ? true : card.byTestId('btw-stop') !== null, true)
          assert.equal(card.byTestId('btw-retry'), null, `${state}: sem botão de retry durante a espera`)
        }
        assert.equal(card.container.querySelectorAll('[data-testid="btw-stop"]').length, 1, 'um único botão de cancelar')
      } finally {
        await card.unmount()
      }
    } finally {
      stores.disposeAll()
    }
  })
})

test('E13: erro retentável mostra btw-retry e o clique dispara UM pedido (idempotente)', async () => {
  await withDom(async (dom) => {
    const remote = new FakeBtwRemote()
    const stores = createStores(remote)
    try {
      const store = stores.of('s1')
      const ask = await openAsk(remote, store, 'pergunta original')
      const card = await mountCard(dom, store)
      try {
        ask.handle.push({ kind: 'error', code: 'btw/provider', message: 'x', retryable: true, reason: 'rate-limit', httpStatus: 429 })
        await flushMicrotasks()
        await act(async () => {})
        const root = card.container.querySelector<HTMLElement>('[data-btw-card]')
        assert.equal(root?.getAttribute('data-btw-state'), 'error')
        const error = card.byTestId('btw-error')
        assert.ok(error !== null, 'erro no DOM')
        assert.match(error.textContent ?? '', /Rate or concurrency limit reached/)
        const retry = card.byTestId('btw-retry')
        assert.ok(retry !== null, 'botão btw-retry')
        await act(async () => {
          retry.click()
          retry.click()
        })
        await flushMicrotasks()
        assert.equal(remote.asks.length, 2, 'clique duplo ⇒ UM pedido novo')
        assert.equal(remote.asks[1]?.request.question, 'pergunta original')
        assert.equal(card.counts.retry, 2, 'o cartão repassa os cliques; a store é idempotente')
      } finally {
        await card.unmount()
      }
    } finally {
      stores.disposeAll()
    }
  })
})

test('E14: erro NÃO retentável não mostra btw-retry; texto parcial ganha partialNote e reason vence o código', async () => {
  await withDom(async (dom) => {
    const remote = new FakeBtwRemote()
    const stores = createStores(remote)
    try {
      const store = stores.of('s1')
      const ask = await openAsk(remote, store)
      const card = await mountCard(dom, store)
      try {
        ask.handle.push({ kind: 'text-delta', text: 'parcial' })
        await flushMicrotasks()
        ask.handle.push({ kind: 'error', code: 'btw/provider', message: 'x', retryable: false, reason: 'quota' })
        await flushMicrotasks()
        await act(async () => {})
        assert.equal(card.byTestId('btw-retry'), null, 'sem retry para falha definitiva')
        const error = card.byTestId('btw-error')
        assert.ok(error !== null)
        assert.match(error.textContent ?? '', /Insufficient balance or quota \(402\)/)
        assert.match(error.textContent ?? '', /partial answer above is what arrived before the failure/)
      } finally {
        await card.unmount()
      }
    } finally {
      stores.disposeAll()
    }
  })
})

test('E15: paridade i18n das chaves novas em en/pt/zh (mesmos placeholders, zero chave ausente)', () => {
  const newKeys = [
    'btw.status.retryingAfter',
    'btw.status.queued',
    'btw.status.stalled',
    'btw.error.partialNote',
    ...Object.values(FAILURE_REASON_KEYS),
  ] as const
  const placeholders = (text: string): string[] => [...text.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(match => match[1] as string).sort()
  for (const key of newKeys) {
    const english = en[key]
    const portuguese = pt[key]
    const chinese = zh[key]
    assert.equal(typeof english, 'string', `en: ${key}`)
    assert.equal(typeof portuguese, 'string', `pt: ${key}`)
    assert.equal(typeof chinese, 'string', `zh: ${key}`)
    assert.deepEqual(placeholders(portuguese), placeholders(english), `pt: ${key}`)
    assert.deepEqual(placeholders(chinese), placeholders(english), `zh: ${key}`)
    assert.notEqual(english, english.includes('btw.') ? english : undefined, `${key}: texto não pode ser a própria chave`)
  }
})
