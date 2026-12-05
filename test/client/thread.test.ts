/**
 * Suíte do fio lateral do `/btw` — **F3-03, PASSO 5** (20 casos).
 *
 * Metade store (hidratação, merge, `focusIndex`, modos, isolamento) e metade
 * cartão REAL em jsdom (linhas da *thread*, follow-up, atalhos, `c`/`x`,
 * inserção e a11y). Sem `sleep`/timers reais: `FakeBtwRemote` + microtasks e
 * timers injetados.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { BtwStores, buildRows } from '../../src/client/store.ts'
import type { BtwObservable, BtwRemoteResult, BtwStoreDeps, BtwView, ThreadedBtwStore } from '../../src/client/store.ts'
import { en } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'
import type { BtwCardProps } from '../../src/client/BtwCard.tsx'
import type { BtwExchange, BtwStatus } from '../../src/shared/wire.ts'
import { FakeBtwRemote, flushMicrotasks } from './helpers/fake-remote.ts'
import type { FakeBtwAsk } from './helpers/fake-remote.ts'
import { installDom } from './helpers/dom.ts'
import type { InstalledDom } from './helpers/dom.ts'
import { loadClient } from './helpers/tsx.ts'

/** Forma do módulo do cartão carregado da árvore transpilada. */
interface CardModule {
  readonly BtwCard: (props: BtwCardProps) => ReactNode
  readonly BTW_TEST_IDS: Readonly<Record<string, string>>
}

/** Forma do módulo de estilos carregado da árvore transpilada. */
interface StylesModule {
  readonly CARD_CSS: string
}

/** Módulo do react-dom carregado DEPOIS do jsdom (o React lê `canUseDOM` no import). */
let reactDomModule: Promise<typeof import('react-dom/client')> | undefined

/**
 * Carrega `react-dom/client` com o jsdom já instalado: importado no topo do
 * arquivo, o React veria `canUseDOM=false` e o plugin de `change` cairia no
 * polyfill de `propertychange` (nenhum `input` dispararia `onChange`).
 * @returns o módulo pronto para `createRoot`.
 */
async function loadReactDom(): Promise<typeof import('react-dom/client')> {
  if (reactDomModule === undefined) reactDomModule = import('react-dom/client')
  return reactDomModule
}

/** Tradutor de teste sobre o dicionário inglês. */
function translate(key: BtwKey, params: Record<string, unknown> = {}): string {
  const template = en[key]
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match)
}

/** Remote `btw` falso com `list`/`status` configuráveis (fio da F3-01). */
class ThreadRemote extends FakeBtwRemote {
  listResult: BtwRemoteResult<BtwExchange[]> = { ok: true, value: [] }
  statusResult: BtwRemoteResult<BtwStatus> = {
    ok: true,
    value: { enabled: true, compat: 'ok', busy: false, persistence: 'memory', promotion: 'unavailable' },
  }
  readonly listCalls: string[] = []
  readonly statusCalls: string[] = []

  override list(sessionId: string): Promise<BtwRemoteResult<BtwExchange[]>> {
    this.listCalls.push(sessionId)
    return Promise.resolve(this.listResult)
  }

  override status(sessionId: string): Promise<BtwRemoteResult<BtwStatus>> {
    this.statusCalls.push(sessionId)
    return Promise.resolve(this.statusResult)
  }
}

/** Cria a raiz de stores com ids determinísticos. */
function createStores(remote: FakeBtwRemote, overrides: Partial<BtwStoreDeps> = {}): BtwStores {
  let counter = 0
  return new BtwStores({
    remote,
    newId: () => {
      counter += 1
      return `req-${counter}`
    },
    t: translate,
    ackTimeoutMs: 15_000,
    ...overrides,
  })
}

/** Troca do fio com `at` ISO-8601 controlado. */
function exchangeOf(id: string, at: string, overrides: Partial<BtwExchange> = {}): BtwExchange {
  return {
    id,
    question: `pergunta ${id}`,
    answer: `resposta ${id}`,
    at,
    openTurn: false,
    ...overrides,
  }
}

/** `at` ISO-8601 crescente por minuto (e1 < e2 < …). */
function atOf(index: number): string {
  return `2026-12-05T00:${String(index).padStart(2, '0')}:00.000Z`
}

/** Lista `e1…eN` do mais antigo para o mais novo. */
function exchanges(count: number): BtwExchange[] {
  return Array.from({ length: count }, (_, index) => exchangeOf(`e${index + 1}`, atOf(index + 1)))
}

/** Configura o Remote e hidrata a store (o Host é a fonte da verdade). */
async function seed(
  remote: ThreadRemote,
  store: ThreadedBtwStore,
  options: {
    readonly exchanges?: readonly BtwExchange[]
    readonly historyMax?: number
    readonly persistence?: BtwStatus['persistence']
  } = {},
): Promise<void> {
  remote.listResult = { ok: true, value: [...(options.exchanges ?? [])] }
  remote.statusResult = {
    ok: true,
    value: {
      enabled: true,
      compat: 'ok',
      busy: false,
      persistence: options.persistence ?? 'memory',
      promotion: 'unavailable',
      ...(options.historyMax === undefined ? {} : { history: { max: options.historyMax } }),
    },
  }
  await store.hydrate()
}

/** Abre uma pergunta e devolve o `start` registrado no fake. */
async function askOnce(remote: FakeBtwRemote, store: ThreadedBtwStore, question: string): Promise<FakeBtwAsk> {
  await store.ask(question)
  await flushMicrotasks()
  const ask = remote.asks.at(-1)
  assert.ok(ask !== undefined, 'o fake precisa ter registrado o start')
  return ask
}

/** Resolve uma pergunta com o chunk `done` (troca concluída no fio). */
async function finish(
  remote: FakeBtwRemote,
  store: ThreadedBtwStore,
  question: string,
  override: Partial<BtwExchange> = {},
): Promise<BtwExchange> {
  const ask = await askOnce(remote, store, question)
  const index = remote.asks.indexOf(ask)
  const exchange = exchangeOf(`exchange-${index + 1}`, atOf(index + 1), { question, ...override })
  ask.handle.push({ kind: 'done', exchange })
  await flushMicrotasks()
  return exchange
}

/** Hook seletor falso sobre a store real. */
function makeUseBtw(observable: BtwObservable<BtwView>): BtwCardProps['useBtw'] {
  return function useBtw<T>(select: (view: BtwView) => T): T {
    const snapshot = useSyncExternalStore(observable.subscribe, observable.getSnapshot, observable.getSnapshot)
    return select(snapshot)
  }
}

/** Contadores de ações do cartão. */
interface HarnessCounts {
  cancel: number
  hide: number
  follow: number
  clear: number
  promote: number
  focusAt: number
}

/** Handle de um cartão montado no jsdom sobre uma store REAL. */
interface CardHarness {
  readonly container: HTMLElement
  readonly counts: HarnessCounts
  readonly store: ThreadedBtwStore
  card(): HTMLElement | null
  textarea(): HTMLTextAreaElement | null
  q(selector: string): HTMLElement | null
  qa(selector: string): HTMLElement[]
  text(selector: string): string
  rows(): HTMLElement[]
  focusedRow(): HTMLElement | null
  press(init: KeyInit, target?: EventTarget | null): Promise<Event>
  click(target: EventTarget): Promise<void>
  type(value: string): Promise<void>
  unmount(): Promise<void>
}

/** Init aceito pelo helper de `keydown`. */
interface KeyInit {
  readonly key: string
  readonly shiftKey?: boolean
  readonly isComposing?: boolean
  readonly keyCode?: number
}

/** Ações extras do cartão aceitas pelo harness. */
type CardOverrides = Partial<Pick<BtwCardProps, 'promote' | 'inputActions' | 'input' | 'session' | 'follow'>>

/**
 * Monta o cartão REAL sobre uma store REAL (persistência `memory` por padrão).
 * @param dom - jsdom instalado.
 * @param store - store da sessão.
 * @param overrides - props extras (promoção, InputActions, …).
 * @returns o handle do cartão.
 */
async function mountCard(dom: InstalledDom, store: ThreadedBtwStore, overrides: CardOverrides = {}): Promise<CardHarness> {
  const card = await loadClient<CardModule>('src/client/BtwCard.tsx')
  const { createRoot } = await loadReactDom()
  const counts: HarnessCounts = { cancel: 0, hide: 0, follow: 0, clear: 0, promote: 0, focusAt: 0 }
  const container = dom.document.createElement('div')
  dom.document.body.append(container)
  const root = createRoot(container)
  const props: BtwCardProps = {
    sessionId: store.sessionId,
    useBtw: makeUseBtw(store.view),
    cancel: (): void => { counts.cancel += 1; store.cancel() },
    hide: (): void => { counts.hide += 1; store.hide() },
    t: translate,
    follow: (question: string): Promise<void> => {
      counts.follow += 1
      return store.ask(question)
    },
    clear: (): void => { counts.clear += 1; store.clear() },
    focusAt: (index: number): void => { counts.focusAt += 1; store.focusAt(index) },
    focusPrev: (): void => { store.focusPrev() },
    focusNext: (): void => { store.focusNext() },
    hydrate: (): Promise<void> => store.hydrate(),
    discard: (): void => { store.discard() },
    setFollowUpDraft: (text: string): void => { store.setFollowUpDraft(text) },
    promote: (): void => { counts.promote += 1 },
    ...overrides,
  }
  await act(async () => { root.render(createElement(card.BtwCard, props)) })
  const cardRoot = (): HTMLElement | null => container.querySelector<HTMLElement>('[data-btw-card]')
  const requireCard = (): HTMLElement => {
    const element = cardRoot()
    assert.ok(element !== null, 'o cartão precisa estar visível')
    return element
  }
  const textarea = (): HTMLTextAreaElement | null =>
    container.querySelector<HTMLTextAreaElement>(`[data-testid="${card.BTW_TEST_IDS['followup'] ?? 'btw-followup'}"]`)
  return {
    container,
    counts,
    store,
    card(): HTMLElement | null {
      return cardRoot()
    },
    textarea,
    q(selector: string): HTMLElement | null {
      return container.querySelector<HTMLElement>(selector)
    },
    qa(selector: string): HTMLElement[] {
      return [...container.querySelectorAll<HTMLElement>(selector)]
    },
    text(selector: string): string {
      return container.querySelector<HTMLElement>(selector)?.textContent ?? ''
    },
    rows(): HTMLElement[] {
      return [...container.querySelectorAll<HTMLElement>('[data-testid="btw-thread-row"]')]
    },
    focusedRow(): HTMLElement | null {
      return container.querySelector<HTMLElement>('[data-testid="btw-thread-row"][data-btw-focused="true"]')
    },
    async press(init: KeyInit, target?: EventTarget | null): Promise<Event> {
      // Os construtores globais são instalados pelo `installDom` (jsdom).
      const event = new KeyboardEvent('keydown', {
        key: init.key,
        bubbles: true,
        cancelable: true,
        shiftKey: init.shiftKey === true,
      })
      if (init.isComposing === true) {
        Object.defineProperty(event, 'isComposing', { value: true, configurable: true })
      }
      if (init.keyCode !== undefined) {
        Object.defineProperty(event, 'keyCode', { value: init.keyCode, configurable: true })
      }
      await act(async () => {
        ;(target ?? requireCard()).dispatchEvent(event)
        await flushMicrotasks()
      })
      return event
    },
    async click(target: EventTarget): Promise<void> {
      await act(async () => {
        ;(target as HTMLElement).click()
        await flushMicrotasks()
      })
    },
    async type(value: string): Promise<void> {
      const area = textarea()
      assert.ok(area !== null, 'campo de follow-up no DOM')
      await act(async () => {
        // O `installDom` não instala `HTMLTextAreaElement` como global: pega o
        // construtor no `window` do jsdom (o setter nativo evita o tracker do
        // React e faz o `input` disparar o `onChange` controlado).
        const ctor = (dom.window as unknown as { HTMLTextAreaElement: { prototype: HTMLTextAreaElement } }).HTMLTextAreaElement
        const setter = Object.getOwnPropertyDescriptor(ctor.prototype, 'value')?.set
        assert.ok(setter !== undefined, 'setter nativo do <textarea>')
        setter.call(area, value)
        area.dispatchEvent(new Event('input', { bubbles: true }))
      })
    },
    async unmount(): Promise<void> {
      await act(async () => { root.unmount() })
    },
  }
}

/** `Node.DOCUMENT_POSITION_FOLLOWING` (o jsdom não instala `Node` como global). */
const FOLLOWING = 4

/** Executa uma ação da store dentro de `act` (re-render do cartão). */
async function run(body: () => void | Promise<void>): Promise<void> {
  await act(async () => { await body() })
}

/** Resposta em foco (`btw-answer`) renderizada no cartão. */
function paneAnswer(harness: CardHarness): string {
  return harness.text('[data-testid="btw-answer"]')
}

// ────────────────────────────────────────────────────────────────────────────
// 1–5: thread, contagem, navegação e clique
// ────────────────────────────────────────────────────────────────────────────

test('shows every exchange up to five', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await seed(remote, store, { exchanges: exchanges(3) })
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      const rows = harness.rows()
      assert.equal(rows.length, 3)
      assert.deepEqual(rows.map((row) => row.getAttribute('data-btw-exchange-id')), ['e1', 'e2', 'e3'])
      assert.equal(harness.q('[data-testid="btw-older"]'), null, 'com ≤ 5 não há contagem de antigas')
      assert.equal(harness.text('[data-testid="btw-counter"]'), '3/20')
      assert.equal(paneAnswer(harness), 'resposta e3', 'o foco acompanha a troca mais nova')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('shows the five newest and an "older" count', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await seed(remote, store, { exchanges: exchanges(8) })
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      const rows = harness.rows()
      assert.equal(rows.length, 5, 'a lista mostra as 5 últimas')
      assert.deepEqual(rows.map((row) => row.getAttribute('data-btw-exchange-id')), ['e4', 'e5', 'e6', 'e7', 'e8'])
      assert.equal(harness.text('[data-testid="btw-older"]'), translate('btw.thread.older', { k: 3 }))
      assert.equal(harness.text('[data-testid="btw-counter"]'), '8/20')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('counter uses status.history.max', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await seed(remote, store, { exchanges: exchanges(9), historyMax: 7 })
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      assert.equal(store.view.getSnapshot().historyMax, 7)
      assert.equal(store.view.getSnapshot().thread?.length, 7, 'o fio é aparado no máximo do status')
      assert.equal(harness.text('[data-testid="btw-counter"]'), '7/7')
    } finally {
      await harness.unmount()
    }
    // Sem `status.history` o cliente usa o padrão 20 (nunca assume outra coisa).
    const other = stores.of('B')
    remote.listResult = { ok: true, value: [] }
    remote.statusResult = {
      ok: true,
      value: { enabled: true, compat: 'ok', busy: false, persistence: 'memory', promotion: 'unavailable' },
    }
    await finish(remote, other, 'pergunta B')
    other.reopen()
    const second = await mountCard(dom, other)
    try {
      assert.equal(second.text('[data-testid="btw-counter"]'), '1/20')
      assert.equal(other.view.getSnapshot().historyMax ?? 20, 20)
    } finally {
      await second.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('[ ] and Shift+arrows walk through all exchanges including the older ones', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await seed(remote, store, { exchanges: exchanges(8) })
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      // Foco implícito na mais nova.
      assert.equal(harness.focusedRow()?.getAttribute('data-btw-exchange-id'), 'e8')
      // `[` sete vezes percorre e7…e1 (inclusive as fora da janela das 5).
      const expected = ['e7', 'e6', 'e5', 'e4', 'e3', 'e2', 'e1']
      for (const id of expected) {
        await harness.press({ key: '[' })
        const visibleInWindow = id === 'e7' || id === 'e6' || id === 'e5' || id === 'e4'
        assert.equal(
          harness.focusedRow()?.getAttribute('data-btw-exchange-id') ?? null,
          visibleInWindow ? id : null,
          `foco visível em ${id}`,
        )
        assert.equal(paneAnswer(harness), `resposta ${id}`, `a troca em foco é ${id}`)
        assert.notEqual(store.view.getSnapshot().focusIndex, undefined, `focusIndex definido em ${id}`)
      }
      // `Shift+←` a partir de e1 fica em e1 (não passa da mais antiga).
      const older = await harness.press({ key: 'ArrowLeft', shiftKey: true })
      assert.equal(older.defaultPrevented, true)
      assert.equal(paneAnswer(harness), 'resposta e1')
      // `]` volta até a mais nova e, ao passar dela, volta a ACOMPANHAR.
      for (let index = 0; index < 7; index += 1) await harness.press({ key: ']' })
      assert.equal(store.view.getSnapshot().focusIndex, undefined, 'passar da mais nova volta a undefined')
      assert.equal(paneAnswer(harness), 'resposta e8')
      assert.equal(harness.focusedRow()?.getAttribute('data-btw-exchange-id'), 'e8')
      // `Shift+→` também navega.
      await harness.press({ key: 'ArrowRight', shiftKey: true })
      assert.equal(store.view.getSnapshot().focusIndex, undefined, 'já acompanhando a mais nova')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('clicking a row focuses that exchange', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await seed(remote, store, { exchanges: exchanges(8) })
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      const target = harness.qa('[data-testid="btw-thread-row"]').find(
        (row) => row.getAttribute('data-btw-exchange-id') === 'e5',
      )
      assert.ok(target !== undefined, 'linha e5 visível')
      await harness.click(target)
      assert.equal(harness.focusedRow()?.getAttribute('data-btw-exchange-id'), 'e5')
      assert.equal(paneAnswer(harness), 'resposta e5')
      assert.equal(harness.text('[data-testid="btw-question"]'), 'pergunta e5')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

// ────────────────────────────────────────────────────────────────────────────
// 6–10: follow-up
// ────────────────────────────────────────────────────────────────────────────

test('follow-up Enter asks once, Shift+Enter breaks the line, blank input is ignored', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      // Shift+Enter não envia (quebra a linha no browser).
      await harness.type('linha')
      const shifted = await harness.press({ key: 'Enter', shiftKey: true }, harness.textarea())
      assert.equal(shifted.defaultPrevented, false, 'Shift+Enter é o comportamento padrão')
      assert.equal(harness.counts.follow, 0)
      assert.equal(remote.asks.length, 0)
      // Branco/ espaços é ignorado.
      await harness.type('   ')
      await harness.press({ key: 'Enter' }, harness.textarea())
      assert.equal(harness.counts.follow, 0, 'vazio não chama o ask')
      assert.equal(remote.asks.length, 0)
      // Enter envia UMA vez e limpa o campo no ACK.
      await harness.type('  nova pergunta  ')
      await harness.press({ key: 'Enter' }, harness.textarea())
      assert.equal(harness.counts.follow, 1)
      assert.equal(remote.asks.length, 1, 'uma única pergunta ao Host')
      assert.equal(remote.asks[0]?.request.question, 'nova pergunta', 'a pergunta vai aparada')
      assert.equal(harness.textarea()?.value, '', 'o campo é limpo no sucesso do ACK')
      assert.equal(harness.q('[role="alert"]'), null, 'sem erro local de follow-up')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('follow-up is not submitted during IME composition', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      await harness.type('pergunta em composição')
      const composing = await harness.press({ key: 'Enter', isComposing: true }, harness.textarea())
      assert.equal(composing.defaultPrevented, false, 'o Enter da composição não é consumido')
      assert.equal(harness.counts.follow, 0)
      assert.equal(remote.asks.length, 0)
      // `keyCode 229` (Android/IME antigo) também é ignorado.
      await harness.press({ key: 'Enter', keyCode: 229 }, harness.textarea())
      assert.equal(harness.counts.follow, 0)
      assert.equal(remote.asks.length, 0)
      assert.equal(harness.textarea()?.value, 'pergunta em composição', 'o texto é preservado')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('follow-up is disabled while accepting or streaming but Stop stays', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  remote.manualStart = true
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    const pending = store.ask('pergunta lenta')
    const harness = await mountCard(dom, store)
    try {
      assert.equal(store.view.getSnapshot().state, 'accepting')
      assert.equal(harness.textarea()?.disabled, true, 'campo travado em accepting')
      assert.ok(harness.q('[data-testid="btw-stop"]') !== null, 'Stop continua disponível')
      const ask = remote.asks[0]
      assert.ok(ask !== undefined)
      await act(async () => {
        ask.resolveStart({ ok: true, value: { exchangeId: 'exchange-1', route: { provider: 't', model: 'm' }, openTurn: false } })
        await pending
        await flushMicrotasks()
      })
      assert.equal(store.view.getSnapshot().state, 'streaming')
      assert.equal(harness.textarea()?.disabled, true, 'campo travado em streaming')
      assert.ok(harness.q('[data-testid="btw-stop"]') !== null)
      await act(async () => {
        ask.handle.push({ kind: 'done', exchange: exchangeOf('exchange-1', atOf(1), { question: 'pergunta lenta' }) })
        await flushMicrotasks()
      })
      assert.equal(store.view.getSnapshot().state, 'done')
      assert.equal(harness.textarea()?.disabled, false, 'campo liberado em done')
      assert.equal(harness.q('[data-testid="btw-stop"]'), null)
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('a rejected follow-up keeps the text and shows the error', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  remote.startResults.push({ ok: false, error: { code: 'btw/busy', message: 'já em andamento' } })
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      await harness.type('pergunta rejeitada')
      await harness.press({ key: 'Enter' }, harness.textarea())
      assert.equal(harness.counts.follow, 1)
      assert.equal(remote.asks.length, 1, 'o start foi tentado')
      assert.equal(harness.textarea()?.value, 'pergunta rejeitada', 'o texto é MANTIDO na rejeição')
      const alert = harness.q('[data-testid="btw-followup-error"]')
      assert.ok(alert !== null, 'mensagem localizada em role=alert')
      assert.equal(alert.getAttribute('role'), 'alert')
      assert.equal(alert.textContent, translate('btw.error.busy'))
      // O cartão cresce para cima: o erro entra ACIMA do campo, e o campo (com o
      // botão de enviar) fica no mesmo lugar para a nova tentativa.
      const compose = harness.q('.dsh-btw-compose')
      assert.ok(compose !== null, 'campo de follow-up no DOM')
      assert.ok((alert.compareDocumentPosition(compose) & FOLLOWING) !== 0, 'o erro vem antes do campo')
      assert.equal(store.view.getSnapshot().state, 'idle')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('c, x and f are ignored while typing in the follow-up field but Escape works', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  // Clipboard API espiã: `c` no campo de follow-up NÃO pode copiar.
  const written: string[] = []
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string): Promise<void> => { written.push(text) } },
  })
  try {
    const store = stores.of('A')
    await finish(remote, store, 'pergunta')
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      const area = harness.textarea()
      assert.ok(area !== null)
      await harness.type('texto do follow-up')
      await harness.press({ key: 'c' }, area)
      await harness.press({ key: 'x' }, area)
      await harness.press({ key: 'f' }, area)
      assert.deepEqual(written, [], 'c não copia com o foco no campo')
      assert.equal(harness.counts.clear, 0, 'x não limpa com o foco no campo')
      assert.equal(harness.counts.promote, 0, 'f não promove com o foco no campo')
      assert.equal(store.view.getSnapshot().thread?.length, 1, 'o fio continua intacto')
      assert.equal(store.view.getSnapshot().visible, true)
      // Escape é o ÚNICO atalho tratado no campo (fecha e devolve o foco).
      const escape = await harness.press({ key: 'Escape' }, area)
      assert.equal(escape.defaultPrevented, true, 'Esc com preventDefault')
      assert.equal(harness.counts.hide, 1)
      assert.equal(store.view.getSnapshot().visible, false)
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

// ────────────────────────────────────────────────────────────────────────────
// 11–12: Escape e modo none
// ────────────────────────────────────────────────────────────────────────────

test('Escape cancels while streaming and hides while idle, with preventDefault', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await askOnce(remote, store, 'pergunta em voo')
    const harness = await mountCard(dom, store)
    try {
      assert.equal(store.view.getSnapshot().state, 'streaming')
      const cancel = await harness.press({ key: 'Escape' })
      assert.equal(cancel.defaultPrevented, true, 'Esc ativo cancela com preventDefault')
      assert.equal(harness.counts.cancel, 1)
      const view = store.view.getSnapshot()
      assert.equal(view.state, 'idle')
      assert.equal(view.cancelled, true)
      assert.equal(view.visible, true)
      const hide = await harness.press({ key: 'Escape' })
      assert.equal(hide.defaultPrevented, true, 'Esc ocioso oculta com preventDefault')
      assert.equal(harness.counts.hide, 1)
      assert.equal(store.view.getSnapshot().visible, false)
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('none mode: hiding discards the thread and the empty state says nothing is kept', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await seed(remote, store, { persistence: 'none' })
    await finish(remote, store, 'pergunta descartada')
    assert.equal(store.view.getSnapshot().thread?.length, 1)
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      assert.equal(harness.rows().length, 1)
      await run(() => { store.hide() })
      assert.equal(store.view.getSnapshot().thread?.length ?? 0, 0, 'ocultar descarta a thread')
      await run(() => { store.reopen() })
      assert.equal(harness.rows().length, 0)
      assert.ok(
        (harness.text('[data-testid="btw-question"]') ?? '').includes(translate('btw.thread.none')),
        'o estado vazio diz que nada é retido',
      )
      // Um `done` que chega com o cartão oculto também NÃO é retido.
      await run(async () => { await store.ask('pergunta escondida') })
      await run(() => { store.hide() })
      const ask = remote.asks.at(-1)
      assert.ok(ask !== undefined)
      await run(async () => {
        ask.handle.push({ kind: 'done', exchange: exchangeOf(`exchange-${remote.asks.length}`, atOf(1), { question: 'pergunta escondida' }) })
        await flushMicrotasks()
      })
      assert.equal(store.view.getSnapshot().thread?.length ?? 0, 0, 'done com o cartão oculto não entra no fio')
      await run(() => { store.reopen() })
      assert.equal(harness.rows().length, 0)
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

// ────────────────────────────────────────────────────────────────────────────
// 13–18: hidratação, merge, clear, done, rascunho e isolamento
// ────────────────────────────────────────────────────────────────────────────

test('reopen hydrates from the Host list when local state is empty', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    remote.listResult = { ok: true, value: exchanges(2) }
    remote.statusResult = {
      ok: true,
      value: { enabled: true, compat: 'ok', busy: false, persistence: 'memory', promotion: 'unavailable', history: { max: 20 } },
    }
    assert.equal(store.view.getSnapshot().visible, false)
    store.reopen()
    await flushMicrotasks()
    assert.deepEqual(remote.statusCalls, ['A'], 'reopen consulta o status')
    assert.deepEqual(remote.listCalls, ['A'], 'reopen consulta o list')
    assert.equal(remote.asks.length, 0, 'reabrir NÃO pergunta nada ao modelo')
    assert.equal(store.view.getSnapshot().thread?.length, 2)
    const harness = await mountCard(dom, store)
    try {
      assert.equal(harness.rows().length, 2)
      assert.equal(paneAnswer(harness), 'resposta e2', 'a última troca do Host aparece')
      assert.equal(harness.text('[data-testid="btw-question"]'), 'pergunta e2')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('merge dedupes by id, orders by at and trims to historyMax', async () => {
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await finish(remote, store, 'pergunta local', { at: '2026-12-05T00:02:00.000Z' })
    await flushMicrotasks()
    remote.listResult = {
      ok: true,
      value: [
        exchangeOf('old-0', '2026-12-05T00:01:00.000Z'),
        // Mesmo id do fio local: o Host é a fonte da verdade.
        exchangeOf('exchange-1', '2026-12-05T00:02:00.000Z', { answer: 'resposta atualizada pelo Host' }),
        exchangeOf('new-2', '2026-12-05T00:03:00.000Z'),
        // Dado corrompido é descartado (nunca derruba a hidratação).
        { id: '', question: '', answer: 42, at: 'x', openTurn: false } as unknown as BtwExchange,
      ],
    }
    remote.statusResult = {
      ok: true,
      value: { enabled: true, compat: 'ok', busy: false, persistence: 'memory', promotion: 'unavailable', history: { max: 2 } },
    }
    await store.hydrate()
    const thread = store.view.getSnapshot().thread ?? []
    assert.deepEqual(thread.map((item) => item.id), ['exchange-1', 'new-2'], 'ordena por at e apara no máximo')
    assert.equal(thread[0]?.answer, 'resposta atualizada pelo Host', 'o Host vence no dedupe por id')
    assert.equal(new Set(thread.map((item) => item.id)).size, thread.length, 'sem ids duplicados')
  } finally {
    stores.disposeAll()
  }
})

test('clear empties the thread and asks the Host (best effort)', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await seed(remote, store, { exchanges: exchanges(2) })
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      assert.equal(harness.rows().length, 2)
      // Com > 1 troca o 1.º `x` arma (sem limpar) e o 2.º confirma.
      await harness.press({ key: 'x' })
      assert.equal(harness.counts.clear, 0, 'o 1.º x não limpa')
      assert.equal(store.view.getSnapshot().thread?.length, 2)
      assert.ok(
        (harness.text('[data-testid="btw-live"]') ?? '').includes(translate('btw.confirm.clear', { n: 2 })),
        'o btw-live anuncia a armação',
      )
      await harness.press({ key: 'x' })
      assert.equal(harness.counts.clear, 1, 'o 2.º x limpa')
      assert.deepEqual(remote.cleared, ['A'], 'remote.clear foi chamado (best effort)')
      assert.equal(store.view.getSnapshot().thread?.length ?? 0, 0)
      assert.equal(store.view.getSnapshot().visible, false)
      assert.equal(harness.rows().length, 0)
      // Falha do Remote não lança (o próximo reopen hidrata e mostra a verdade).
      remote.clearError = { code: 'gateway/connection-lost', message: 'sem conexão' }
      await run(() => { store.clear() })
      await flushMicrotasks()
      assert.deepEqual(remote.cleared, ['A', 'A'])
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('the Clear button arms on the first click and clears on the second', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await seed(remote, store, { exchanges: exchanges(2) })
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      const clear = harness.q('[data-testid="btw-clear"]')
      assert.ok(clear !== null, 'botão Limpar no DOM')
      await harness.click(clear)
      assert.equal(harness.counts.clear, 0, 'o 1.º clique só arma')
      assert.ok(
        harness.text('[data-testid="btw-live"]').includes(translate('btw.confirm.clear', { n: 2 })),
        'o btw-live pede a confirmação',
      )
      await harness.click(clear)
      assert.equal(harness.counts.clear, 1, 'o 2.º clique limpa: o botão não desarma a própria confirmação')
      assert.equal(store.view.getSnapshot().thread?.length ?? 0, 0)
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('a disarmed clear leaves no stale confirmation behind', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await seed(remote, store, { exchanges: exchanges(2) })
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      await harness.press({ key: 'x' })
      assert.ok(harness.text('[data-testid="btw-live"]').includes(translate('btw.confirm.clear', { n: 2 })))
      const row = harness.rows()[0]
      assert.ok(row !== undefined)
      // Qualquer outra ação desarma; o aviso não pode sobrar pedindo um 2.º x
      // que já não limpa (o mesmo vale quando a confirmação expira).
      await harness.click(row)
      assert.equal(harness.counts.clear, 0)
      assert.equal(harness.text('[data-testid="btw-live"]'), '', 'sem aviso velho depois de desarmar')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('done moves the live exchange into the thread without duplicating it', async () => {
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    const ask = await askOnce(remote, store, 'pergunta viva')
    const liveRows = buildRows(store.view.getSnapshot())
    assert.equal(liveRows.length, 1)
    assert.equal(liveRows[0]?.live, true, 'enquanto o stream corre há uma linha AO VIVO')
    const exchange = exchangeOf('exchange-1', atOf(1), { question: 'pergunta viva' })
    ask.handle.push({ kind: 'done', exchange })
    await flushMicrotasks()
    const rows = buildRows(store.view.getSnapshot())
    assert.equal(rows.length, 1, 'sem duplicar a troca')
    assert.equal(rows[0]?.live, false, 'a linha ao vivo virou troca do fio')
    assert.equal(rows[0]?.id, 'exchange-1')
    assert.equal(store.view.getSnapshot().thread?.length, 1)
    // Uma segunda troca entra no fim.
    await finish(remote, store, 'segunda pergunta', { id: 'exchange-2' })
    const after = store.view.getSnapshot().thread ?? []
    assert.deepEqual(after.map((item) => item.id), ['exchange-1', 'exchange-2'])
    assert.equal(buildRows(store.view.getSnapshot()).length, 2)
  } finally {
    stores.disposeAll()
  }
})

test('an unsent follow-up draft survives hide and reopen', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await finish(remote, store, 'pergunta')
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      await harness.type('rascunho não enviado')
      assert.equal(store.view.getSnapshot().followUpDraft, 'rascunho não enviado')
      await run(() => { store.hide() })
      assert.equal(harness.card(), null, 'cartão oculto não renderiza')
      await run(() => { store.reopen() })
      assert.equal(store.view.getSnapshot().followUpDraft, 'rascunho não enviado')
      assert.equal(harness.textarea()?.value, 'rascunho não enviado', 'o rascunho volta no campo')
      assert.equal(remote.asks.length, 1, 'ocultar/reabrir não envia nada')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('two sessions keep separate stores', async () => {
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const a = stores.of('A')
    const b = stores.of('B')
    assert.notEqual(a, b)
    assert.notEqual(a.view, b.view)
    await finish(remote, a, 'pergunta da sessão A')
    a.setFollowUpDraft('rascunho A')
    b.setFollowUpDraft('rascunho B')
    assert.equal(a.view.getSnapshot().thread?.length, 1)
    assert.equal(b.view.getSnapshot().thread?.length ?? 0, 0, 'B não vê o fio de A')
    assert.equal(a.view.getSnapshot().followUpDraft, 'rascunho A')
    assert.equal(b.view.getSnapshot().followUpDraft, 'rascunho B')
    // O `focusAt` de uma sessão não mexe na outra.
    a.focusPrev()
    assert.equal(b.view.getSnapshot().focusIndex, undefined)
    // Nenhuma pergunta de A foi parar em B.
    assert.equal(remote.asks.every((ask) => ask.sessionId === 'A'), true)
  } finally {
    stores.disposeAll()
  }
})

// ────────────────────────────────────────────────────────────────────────────
// 19–20: estilos e a11y
// ────────────────────────────────────────────────────────────────────────────

test('styles use only --dsw-alias tokens', async () => {
  const styles = await loadClient<StylesModule>('src/client/styles.ts')
  const colorLiteral = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/iu
  assert.equal(colorLiteral.test(styles.CARD_CSS), false, 'nenhum literal de cor no CSS')
  assert.match(styles.CARD_CSS, /--dsw-alias-/u)
  assert.match(styles.CARD_CSS, /\.dsh-btw-thread/u)
  assert.match(styles.CARD_CSS, /\.dsh-btw-row\[data-btw-focused='true'\]/u)
  assert.match(styles.CARD_CSS, /\.dsh-btw-keys-hint/u)
  assert.match(styles.CARD_CSS, /:focus-within/u)
  // Estabilidade sob o ponteiro: o foco só troca a visibilidade da dica (uma
  // linha nova empurraria os botões entre o mousedown e o mouseup).
  const css = styles.CARD_CSS.replace(/\/\*[\s\S]*?\*\//gu, '')
  const hintRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].filter((rule) => (rule[1] ?? '').includes('.dsh-btw-keys-hint'))
  assert.ok(hintRules.length >= 2, 'regras da dica no CSS')
  for (const rule of hintRules) {
    assert.doesNotMatch(rule[2] ?? '', /(?:^|[;\s])display\s*:/u, `a dica não troca display: ${(rule[1] ?? '').trim()}`)
    assert.doesNotMatch(rule[1] ?? '', /:focus-within/u, 'a dica não segue :focus-within (valeria no campo de follow-up)')
  }
  // C12 da F2-04 continua valendo.
  assert.match(styles.CARD_CSS, /max-height:\s*min\(40vh,\s*420px\)/u)
  assert.match(styles.CARD_CSS, /overscroll-behavior:\s*contain/u)
})

test('pointer stability: hint in the toolbar slot, live region above it, follow-up field last', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await finish(remote, store, 'pergunta')
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      const toolbar = harness.q('.dsh-btw-toolbar')
      const status = harness.q('.dsh-btw-status')
      const hint = harness.q('[data-testid="btw-keys-hint"]')
      const live = harness.q('[data-testid="btw-live"]')
      const compose = harness.q('.dsh-btw-compose')
      assert.ok(toolbar !== null && status !== null && hint !== null && live !== null && compose !== null)
      assert.ok(toolbar.contains(status) && status.contains(hint), 'a dica divide a fatia de estado da barra de ações')
      assert.ok((live.compareDocumentPosition(toolbar) & FOLLOWING) !== 0, 'a região viva vem antes da barra de ações')
      assert.equal(compose.nextElementSibling, null, 'nada surge abaixo do campo de follow-up')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})

test('a11y: region role, live region, aria-keyshortcuts, no dialog role', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const remote = new ThreadRemote()
  const stores = createStores(remote)
  try {
    const store = stores.of('A')
    await finish(remote, store, 'pergunta')
    store.reopen()
    const harness = await mountCard(dom, store)
    try {
      const card = harness.card()
      assert.ok(card !== null)
      assert.equal(card.getAttribute('role'), 'region')
      assert.equal(card.getAttribute('data-btw-session'), 'A')
      assert.equal(card.getAttribute('tabindex'), '-1')
      assert.equal(harness.container.querySelector('[role="dialog"], [aria-modal="true"]'), null, 'nunca role=dialog')
      assert.equal(card.hasAttribute('autofocus'), false, 'nunca autofocus')
      const live = harness.q('[data-testid="btw-live"]')
      assert.ok(live !== null, 'região btw-live no DOM')
      assert.equal(live.getAttribute('aria-live'), 'polite')
      for (const testId of ['btw-copy', 'btw-clear', 'btw-hide']) {
        const button = harness.q(`[data-testid="${testId}"]`)
        assert.ok(button !== null, `${testId} presente`)
        assert.ok((button.getAttribute('aria-keyshortcuts') ?? '') !== '', `${testId} anuncia o atalho`)
        assert.equal(button.getAttribute('type'), 'button')
      }
      const followup = harness.textarea()
      assert.ok(followup !== null)
      assert.equal(followup.getAttribute('aria-label'), translate('btw.followup.label'))
      assert.equal(followup.getAttribute('rows'), '1')
      const hint = harness.q('[data-testid="btw-keys-hint"]')
      assert.ok(hint !== null, 'dica de teclas no DOM')
      assert.equal(hint.textContent, translate('btw.keys.hint'))
      const rows = harness.rows()
      assert.ok(rows.length >= 1)
      assert.equal(rows[0]?.getAttribute('aria-current'), 'true', 'linha em foco com aria-current')
      const olderButtonNames = harness.qa('button').filter((button) => (button.textContent ?? '').trim() === '')
      assert.deepEqual(olderButtonNames, [], 'todo botão tem nome acessível')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
  }
})
