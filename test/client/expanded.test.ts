/**
 * Suíte do modo expandido e da cessão de foco do `/btw` (F2-05, PASSO 5 — 1…16).
 *
 * Cobre `focus.ts` puro (veredito, coordenador, `restoreComposerFocus`), o hub e
 * o `mountExpanded` do ramo A do ADR-07 (sidebar float), o corpo expandido no
 * jsdom com `BtwObservable` falsos (estados, contrato `data-*`, não-modal,
 * teclado local) e o indicador. Os serviços do DSH entram como FALSOS de forma
 * real: `sidebarRight { mounted, openContent }`, `sidebarRightTabs.register`,
 * `slots.inject/register`, `uiSession.pendingInteractions` e `sessions.list`.
 * Sem rede, sem timers reais além de microtasks.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement, useRef, useSyncExternalStore } from 'react'
import type { ReactElement, ReactNode } from 'react'
import reactDomClient from 'react-dom/client'
import { en } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'
import { BtwStores, INITIAL_VIEW } from '../../src/client/store.ts'
import type { BtwObservable, BtwStore, BtwView } from '../../src/client/store.ts'
import type { FocusCoordinator, FocusVerdict, PendingSource, UseSessionStatusLike, YieldPorts } from '../../src/client/focus.ts'
import type {
  BtwExpandedBodyProps,
  BtwExpandedRenderFactory,
  ExpandedHub,
  ExpandedScope,
  ExpandedState,
  ExpandedTabInfo,
} from '../../src/client/BtwExpanded.tsx'
import type { BtwCardExpandedState, BtwCardProps } from '../../src/client/BtwCard.tsx'
import { createFakeCtx } from './helpers/fake-ctx.ts'
import { FakeBtwRemote, flushMicrotasks } from './helpers/fake-remote.ts'
import { installDom } from './helpers/dom.ts'
import type { InstalledDom } from './helpers/dom.ts'
import { loadClient } from './helpers/tsx.ts'

/** Forma do módulo `focus.ts` transpilado. */
interface FocusApi {
  verdictOf(pending: unknown): FocusVerdict
  createFocusCoordinator(
    source: PendingSource,
    sessionId: string,
    ports: YieldPorts,
    defer?: (fn: () => void) => void,
  ): FocusCoordinator
  restoreComposerFocus(doc: Document, sessionId: string, own?: Element | null): boolean
  useFocusVerdict(useSessionStatus: UseSessionStatusLike, sessionId: string): FocusVerdict
}

/** Forma do módulo `BtwExpanded.tsx` transpilado. */
interface ExpandedApi {
  createExpandedHub(): ExpandedHub
  mountExpanded(
    scope: ExpandedScope,
    stores: { of(sessionId: string): BtwStore },
    hub: ExpandedHub,
    t: (key: string, params?: Record<string, unknown>) => string,
    warn: (line: string) => void,
  ): void
  BtwExpandedBody: (props: BtwExpandedBodyProps) => ReactNode
  BtwIndicator: (props: {
    sessionId: string
    useBtw: <T>(select: (view: BtwView) => T, equal?: (left: T, right: T) => boolean) => T
    reopen(): void
    t(key: BtwKey, params?: Record<string, unknown>): string
  }) => ReactNode
  BTW_EXPANDED_TEST_IDS: { readonly close: string; readonly indicator: string }
}

/** Forma do módulo `BtwCard.tsx` transpilado. */
interface CardApi {
  BtwCard: (props: BtwCardProps) => ReactNode
  BTW_TEST_IDS: Readonly<Record<string, string>>
}

/** Módulos REAIS carregados da árvore transpilada (`.tsx` não roda direto). */
const focusApi = await loadClient<FocusApi>('src/client/focus.ts')
const expandedApi = await loadClient<ExpandedApi>('src/client/BtwExpanded.tsx')

/**
 * Tradutor de teste sobre o dicionário inglês (aceita `string`: serve para o
 * `t` do mount e para o `t` tipado por `BtwKey` dos componentes).
 * @param key - chave do namespace.
 * @param params - parâmetros do template.
 * @returns o texto localizado (a própria chave quando ausente).
 */
function translate(key: string, params: Record<string, unknown> = {}): string {
  const template = (en as Record<string, string>)[key] ?? key
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match)
}

/** Fonte observável falsa no formato `HostObservable` (+ `set`). */
interface FakeObservable<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
  set(value: T): void
}

/**
 * Cria uma fonte observável falsa.
 * @param initial - snapshot inicial.
 * @returns a fonte.
 */
function createObservable<T>(initial: T): FakeObservable<T> {
  let snapshot = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: (): T => snapshot,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next: T): void {
      snapshot = next
      for (const listener of [...listeners]) listener()
    },
  }
}

/** Fonte de pendências mutável (`uiSession.pendingInteractions`) para os testes. */
interface MutablePendingSource extends PendingSource {
  set(sessionId: string, pending: unknown): void
  listenerCount(): number
}

/**
 * Cria uma fonte de pendências falsa (mapa novo a cada mudança, como o DSH).
 * @param initial - pares `[sessionId, pendência]` iniciais.
 * @returns a fonte mutável.
 */
function createPendingSource(initial: readonly (readonly [string, unknown])[] = []): MutablePendingSource {
  const current = new Map<string, unknown>(initial)
  const listeners = new Set<() => void>()
  let snapshot: ReadonlyMap<string, unknown> = new Map(current)
  const notify = (): void => {
    snapshot = new Map(current)
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: (): ReadonlyMap<string, unknown> => snapshot,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(sessionId: string, pending: unknown): void {
      if (pending === undefined) current.delete(sessionId)
      else current.set(sessionId, pending)
      notify()
    },
    listenerCount: (): number => listeners.size,
  }
}

/** Agendador manual injetável no coordenador (sem timers reais). */
interface ManualDefer {
  defer(fn: () => void): void
  flush(): void
  size(): number
}

/**
 * Cria um `defer` manual.
 * @returns o agendador com `flush()`.
 */
function createManualDefer(): ManualDefer {
  const queue: (() => void)[] = []
  return {
    defer(fn: () => void): void { queue.push(fn) },
    flush(): void {
      while (queue.length > 0) {
        const fn = queue.shift()
        if (fn !== undefined) fn()
      }
    },
    size(): number { return queue.length },
  }
}

/** Contadores de um coordenador em teste. */
interface CoordinadorSpies {
  readonly calls: string[]
  isOpen: number
  cededWhenClosed: boolean
}

/**
 * Cria as portas de foco de teste.
 * @param open - estado inicial do expandido.
 * @param calls - lista onde cada chamada é registrada.
 * @returns as portas e os contadores.
 */
function createPorts(open: boolean, calls: string[]): { ports: YieldPorts; state: { open: boolean }; spies: CoordinadorSpies } {
  const state = { open }
  const spies: CoordinadorSpies = { calls, isOpen: 0, cededWhenClosed: false }
  const ports: YieldPorts = {
    isOpen(): boolean {
      spies.isOpen += 1
      return state.open
    },
    close(): void {
      calls.push('close')
      state.open = false
      spies.cededWhenClosed = true
    },
    reopen(): void {
      calls.push('reopen')
      state.open = true
    },
    restoreFocus(): boolean {
      calls.push('restoreFocus')
      return true
    },
  }
  return { ports, state, spies }
}

/** Handle de um DOM de teste. */
interface DomHandle {
  readonly dom: InstalledDom
  readonly container: HTMLElement
}

/**
 * Instala um jsdom com um container e agenda o desmonte.
 * @param t - contexto do teste (para `t.after`).
 * @returns o handle.
 */
function setupDom(t: { after(fn: () => void): void }): DomHandle {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const container = dom.document.createElement('div')
  dom.document.body.append(container)
  return { dom, container }
}

/** Store falsa de uma sessão (formas reais de `BtwStore`). */
interface FakeStore {
  readonly sessionId: string
  readonly view: FakeObservable<BtwView>
  readonly counts: { cancel: number; reopen: number; hide: number }
}

/**
 * Cria a store falsa de uma sessão.
 * @param sessionId - sessão dona.
 * @param initial - view inicial.
 * @returns a store e os contadores.
 */
function createFakeStore(sessionId: string, initial: BtwView): FakeStore {
  const view = createObservable(initial)
  const counts = { cancel: 0, reopen: 0, hide: 0 }
  const store: FakeStore & BtwStore = {
    sessionId,
    view,
    counts,
    ask: async (): Promise<void> => {},
    cancel: (): void => { counts.cancel += 1 },
    reopen: (): void => { counts.reopen += 1 },
    hide: (): void => { counts.hide += 1 },
    clear: (): void => {},
    dispose: (): void => {},
  }
  return store
}

/** View inicial visível de teste. */
const BASE_VIEW: BtwView = { ...INITIAL_VIEW, visible: true }

/**
 * Cria uma view de teste.
 * @param overrides - campos a sobrepor.
 * @returns a view.
 */
function view(overrides: Partial<BtwView> = {}): BtwView {
  return { ...BASE_VIEW, ...overrides }
}

/** Handle de um corpo expandido montado. */
interface BodyHarness {
  readonly container: HTMLElement
  readonly store: FakeStore
  readonly hub: ExpandedHub
  readonly closeCalls: () => number
  update(next: BtwView): Promise<void>
  unmount(): Promise<void>
}

/** Opções de montagem do corpo. */
interface BodyOptions {
  readonly sessionId?: string
  readonly hub?: ExpandedHub
  readonly renderFactorySlot?: BtwExpandedRenderFactory
}

/**
 * Monta o corpo expandido real num jsdom.
 * @param handle - DOM de teste.
 * @param initial - view inicial.
 * @param options - sessão, hub e Factory.
 * @returns o handle do corpo.
 */
async function mountBody(handle: DomHandle, initial: BtwView, options: BodyOptions = {}): Promise<BodyHarness> {
  const sessionId = options.sessionId ?? 'sessao-1'
  const store = createFakeStore(sessionId, initial)
  const hub = options.hub ?? expandedApi.createExpandedHub()
  let closeCalls = 0
  const tab: ExpandedTabInfo = {
    tab: {
      id: 'tab-1',
      navigation: { params: { sessionId } },
      actions: { close: (): void => { closeCalls += 1 } },
    },
  }
  const props: BtwExpandedBodyProps = {
    storeOf: (id: string): BtwStore => {
      assert.equal(id, sessionId, 'storeOf recebe a sessão da aba')
      return store as unknown as BtwStore
    },
    hub,
    useTabInfo: (): ExpandedTabInfo => tab,
    t: translate,
    ...(options.renderFactorySlot === undefined ? {} : { renderFactorySlot: options.renderFactorySlot }),
  }
  const root = reactDomClient.createRoot(handle.container)
  await act(async () => { root.render(createElement(expandedApi.BtwExpandedBody, props)) })
  return {
    container: handle.container,
    store,
    hub,
    closeCalls: (): number => closeCalls,
    async update(next: BtwView): Promise<void> {
      await act(async () => { store.view.set(next) })
    },
    async unmount(): Promise<void> {
      await act(async () => { root.unmount() })
    },
  }
}

/**
 * Procura um elemento pelo `data-testid`.
 * @param container - raiz de busca.
 * @param testId - id estável.
 * @returns o elemento (ou `null`).
 */
function byTestId(container: HTMLElement, testId: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
}

/**
 * Exige `[data-btw-expanded]` no DOM.
 * @param container - raiz de busca.
 * @returns a raiz do corpo.
 */
function expandedOf(container: HTMLElement): HTMLElement {
  const found = container.querySelector<HTMLElement>('[data-btw-expanded]')
  assert.ok(found !== null, '[data-btw-expanded] no DOM')
  return found
}

/**
 * Despacha um `keydown` dentro de `act`.
 * @param target - alvo do evento.
 * @param init - campos do evento.
 * @returns o evento nativo (para inspecionar `defaultPrevented`).
 */
async function keyDown(target: EventTarget, init: { readonly key: string; readonly isComposing?: boolean }): Promise<Event> {
  const event = new KeyboardEvent('keydown', { key: init.key, bubbles: true, cancelable: true })
  if (init.isComposing === true) Object.defineProperty(event, 'isComposing', { value: true, configurable: true })
  await act(async () => { target.dispatchEvent(event) })
  return event
}

/** Handle de um cartão montado (caso 16). */
interface CardHarness {
  readonly container: HTMLElement
  readonly counts: { expand: number; cancel: number; hide: number }
  update(next: BtwView): Promise<void>
  updateExpanded(next: BtwCardExpandedState): Promise<void>
  unmount(): Promise<void>
}

/**
 * Hook seletor falso genérico: `useSyncExternalStore` + igualdade do cartão.
 * @param observable - fonte observável.
 * @returns o hook `<T>(select, equal?) => T`.
 */
function makeSelectorHook<T>(observable: FakeObservable<T>): <U>(
  select: (value: T) => U,
  equal?: (left: U, right: U) => boolean,
) => U {
  return function useSelector<U>(select: (value: T) => U, equal?: (left: U, right: U) => boolean): U {
    const snapshot = useSyncExternalStore(observable.subscribe, observable.getSnapshot, observable.getSnapshot)
    const next = select(snapshot)
    const cached = useRef<{ value: U } | null>(null)
    const stored = cached.current
    if (stored === null) {
      cached.current = { value: next }
      return next
    }
    const same = equal === undefined ? Object.is(stored.value, next) : equal(stored.value, next)
    if (!same) stored.value = next
    return stored.value
  }
}

/**
 * Monta o cartão real com/sem o hub expandido (caso 16).
 * @param handle - DOM de teste.
 * @param initial - view do cartão.
 * @param expanded - estado inicial do modo expandido (`undefined` = sem slot).
 * @returns o handle.
 */
async function mountCard(handle: DomHandle, initial: BtwView, expanded?: BtwCardExpandedState): Promise<CardHarness> {
  const card = await loadClient<CardApi>('src/client/BtwCard.tsx')
  const viewObservable = createObservable(initial)
  const expandedObservable = createObservable<BtwCardExpandedState>(expanded ?? { supported: false, open: false })
  const counts = { expand: 0, cancel: 0, hide: 0 }
  const props: BtwCardProps = {
    sessionId: 'sessao-1',
    useBtw: makeSelectorHook(viewObservable),
    cancel: (): void => { counts.cancel += 1 },
    hide: (): void => { counts.hide += 1 },
    t: translate,
    ...(expanded === undefined ? {} : { useExpanded: makeSelectorHook(expandedObservable) }),
    expand: (): void => { counts.expand += 1 },
  }
  const root = reactDomClient.createRoot(handle.container)
  await act(async () => { root.render(createElement(card.BtwCard, props)) })
  return {
    container: handle.container,
    counts,
    async update(next: BtwView): Promise<void> {
      await act(async () => { viewObservable.set(next) })
    },
    async updateExpanded(next: BtwCardExpandedState): Promise<void> {
      await act(async () => { expandedObservable.set(next) })
    },
    async unmount(): Promise<void> {
      await act(async () => { root.unmount() })
    },
  }
}

/* ------------------------------------------------------------------ */
/* 1. verdictOf + useFocusVerdict (reatividade)                        */
/* ------------------------------------------------------------------ */

test('1: verdictOf distingue undefined de pendência e useFocusVerdict reage à mudança', async (t) => {
  assert.equal(focusApi.verdictOf(undefined), 'active')
  const approval = { kind: 'approval' }
  assert.equal(focusApi.verdictOf(approval), 'yield')
  assert.equal(focusApi.verdictOf(null), 'yield', "componente pendente com valor null também cede")
  assert.equal(focusApi.verdictOf(0), 'yield', 'qualquer valor definido cede')

  const handle = setupDom(t)
  const sessions = createObservable<ReadonlyMap<string, { readonly pendingInteraction: unknown }>>(new Map())
  const useSessionStatus: UseSessionStatusLike = <T,>(
    select: (value: ReadonlyMap<string, { readonly pendingInteraction: unknown }>) => T,
  ): T => {
    const snapshot = useSyncExternalStore(sessions.subscribe, sessions.getSnapshot, sessions.getSnapshot)
    return select(snapshot)
  }
  function VerdictProbe(props: { readonly sessionId: string }): ReactElement {
    const verdict = focusApi.useFocusVerdict(useSessionStatus, props.sessionId)
    return createElement('span', { 'data-verdict': verdict }, verdict)
  }
  const root = reactDomClient.createRoot(handle.container)
  await act(async () => { root.render(createElement(VerdictProbe, { sessionId: 's1' })) })
  const verdictOfDom = (): string => handle.container.querySelector<HTMLElement>('[data-verdict]')?.getAttribute('data-verdict') ?? ''
  assert.equal(verdictOfDom(), 'active')

  await act(async () => {
    sessions.set(new Map([['s1', { pendingInteraction: approval }]]))
  })
  assert.equal(verdictOfDom(), 'yield', 'pendência da sessão vira yield')

  await act(async () => {
    sessions.set(new Map([['s2', { pendingInteraction: approval }]]))
  })
  assert.equal(verdictOfDom(), 'active', 'pendência de OUTRA sessão não cede esta')
  await act(async () => { root.unmount() })
})

/* ------------------------------------------------------------------ */
/* 2. yield: close×1 e, ao voltar, reopen×1 + restoreFocus×1 em ordem  */
/* ------------------------------------------------------------------ */

test('2: yield fecha 1× e a volta reabre e devolve o foco depois do reopen', () => {
  const defer = createManualDefer()
  const calls: string[] = []
  const { ports } = createPorts(true, calls)
  const source = createPendingSource()
  const coordinator = focusApi.createFocusCoordinator(source, 's1', ports, defer.defer)
  assert.equal(coordinator.verdict, 'active')
  assert.equal(coordinator.ceded, false)

  source.set('s1', { kind: 'approval' })
  assert.equal(coordinator.verdict, 'yield')
  assert.equal(coordinator.ceded, true)
  assert.deepEqual(calls, ['close'])

  source.set('s1', undefined)
  assert.deepEqual(calls, ['close', 'reopen'], 'reabre antes de devolver o foco')
  assert.equal(defer.size(), 1, 'restoreFocus é adiado (dock kit foca depois do commit)')
  defer.flush()
  assert.deepEqual(calls, ['close', 'reopen', 'restoreFocus'], 'ordem reopen → restoreFocus')
  assert.equal(coordinator.ceded, false)
  coordinator.dispose()
})

/* ------------------------------------------------------------------ */
/* 3. yield com o expandido fechado: zero close/reopen/restore         */
/* ------------------------------------------------------------------ */

test('3: yield com o expandido fechado não fecha nem reabre nada', () => {
  const defer = createManualDefer()
  const calls: string[] = []
  const { ports, spies } = createPorts(false, calls)
  const source = createPendingSource()
  const coordinator = focusApi.createFocusCoordinator(source, 's1', ports, defer.defer)

  source.set('s1', { kind: 'question' })
  source.set('s1', undefined)
  defer.flush()
  assert.deepEqual(calls, [], 'nada foi cedido ⇒ nenhuma ação')
  assert.equal(spies.cededWhenClosed, false)
  assert.equal(coordinator.ceded, false)
  coordinator.dispose()
})

/* ------------------------------------------------------------------ */
/* 4. ciclos e notificações repetidas                                  */
/* ------------------------------------------------------------------ */

test('4: yield/active/yield/active fecha 2× e reabre 2×; repetição não duplica', () => {
  const defer = createManualDefer()
  const calls: string[] = []
  const { ports } = createPorts(true, calls)
  const source = createPendingSource()
  const coordinator = focusApi.createFocusCoordinator(source, 's1', ports, defer.defer)

  source.set('s1', { kind: 'approval' })
  source.set('s1', { kind: 'approval' })
  source.set('s1', { kind: 'approval-outro' })
  assert.deepEqual(calls, ['close'], 'notificações do mesmo veredito não duplicam o close')
  source.set('s1', undefined)
  defer.flush()
  source.set('s1', { kind: 'question' })
  source.set('s1', undefined)
  defer.flush()
  assert.deepEqual(calls, ['close', 'reopen', 'restoreFocus', 'close', 'reopen', 'restoreFocus'])
  coordinator.dispose()
})

/* ------------------------------------------------------------------ */
/* 5. pendência de outra sessão                                        */
/* ------------------------------------------------------------------ */

test('5: pendência de OUTRA sessão não afeta o expandido desta', () => {
  const defer = createManualDefer()
  const calls: string[] = []
  const { ports } = createPorts(true, calls)
  const source = createPendingSource()
  const coordinator = focusApi.createFocusCoordinator(source, 's1', ports, defer.defer)

  source.set('s2', { kind: 'approval' })
  source.set('outra', { kind: 'question' })
  defer.flush()
  assert.deepEqual(calls, [])
  assert.equal(coordinator.verdict, 'active')
  coordinator.dispose()
})

/* ------------------------------------------------------------------ */
/* 6. dispose zera assinatura e silencia o adiado                      */
/* ------------------------------------------------------------------ */

test('6: dispose cancela a assinatura e silencia o restoreFocus adiado', () => {
  const defer = createManualDefer()
  const calls: string[] = []
  const { ports } = createPorts(true, calls)
  const source = createPendingSource()
  const coordinator = focusApi.createFocusCoordinator(source, 's1', ports, defer.defer)
  assert.equal(source.listenerCount(), 1)

  source.set('s1', { kind: 'approval' })
  source.set('s1', undefined)
  defer.flush()
  assert.deepEqual(calls, ['close', 'reopen', 'restoreFocus'])

  const deferredBeforeDispose: string[] = []
  const other = createPorts(true, deferredBeforeDispose)
  const source2 = createPendingSource()
  const coordinator2 = focusApi.createFocusCoordinator(source2, 's1', other.ports, defer.defer)
  source2.set('s1', { kind: 'approval' })
  source2.set('s1', undefined)
  coordinator2.dispose()
  assert.equal(source2.listenerCount(), 0, 'dispose cancela a assinatura')
  source2.set('s1', { kind: 'approval' })
  defer.flush()
  assert.deepEqual(deferredBeforeDispose, ['close', 'reopen'], 'chamadas adiadas silenciadas depois do dispose')
  assert.equal(defer.size(), 0)
  coordinator.dispose()
})

/* ------------------------------------------------------------------ */
/* 7. restoreComposerFocus                                             */
/* ------------------------------------------------------------------ */

test('7: restoreComposerFocus respeita contenteditable=false e foco alheio', (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  {
    dom.document.body.innerHTML = `
      <div data-conversation-session="s1">
        <div data-composer-input contenteditable="true" tabindex="0"></div>
      </div>
      <div data-conversation-session="s2">
        <div data-composer-input contenteditable="false" tabindex="0"></div>
      </div>
      <div id="own"><button id="inside-own">dentro</button></div>
      <button id="alheio">alheio</button>
    `
    const composerS1 = dom.document.querySelector<HTMLElement>('[data-conversation-session="s1"] [data-composer-input]')
    assert.ok(composerS1 !== null)
    const own = dom.document.getElementById('own')
    assert.ok(own !== null)
    const insideOwn = dom.document.getElementById('inside-own')
    assert.ok(insideOwn !== null)
    const alheio = dom.document.getElementById('alheio')
    assert.ok(alheio !== null)

    // contenteditable="false" (o DSH desabilita o editor durante submitting).
    assert.equal(focusApi.restoreComposerFocus(dom.document, 's2', null), false)

    // Foco do usuário em outro elemento: não rouba.
    alheio.focus()
    assert.equal(dom.document.activeElement, alheio)
    assert.equal(focusApi.restoreComposerFocus(dom.document, 's1', own), false)
    assert.equal(dom.document.activeElement, alheio)

    // Foco no body: devolve ao compositor da sessão certa.
    ;(dom.document.activeElement as HTMLElement | null)?.blur?.()
    assert.equal(focusApi.restoreComposerFocus(dom.document, 's1', own), true)
    assert.equal(dom.document.activeElement, composerS1)

    // Foco dentro da própria raiz do expandido: pode devolver.
    insideOwn.focus()
    assert.equal(dom.document.activeElement, insideOwn)
    assert.equal(focusApi.restoreComposerFocus(dom.document, 's1', own), true)
    assert.equal(dom.document.activeElement, composerS1)

    // Sessão desconhecida: sem compositor, nada a focar.
    assert.equal(focusApi.restoreComposerFocus(dom.document, 's3', own), false)
  }
})

/* ------------------------------------------------------------------ */
/* 8. corpo renderiza cada estado com os data-*                        */
/* ------------------------------------------------------------------ */

test('8: o corpo renderiza idle+cancelled, accepting, streaming, done, error e degraded', async (t) => {
  const handle = setupDom(t)
  const harness = await mountBody(handle, view({ state: 'idle', cancelled: true, question: 'pergunta?', text: 'parcial' }))
  let root = expandedOf(harness.container)
  assert.equal(root.getAttribute('data-btw-state'), 'idle')
  assert.equal(root.getAttribute('data-btw-session'), 'sessao-1')
  assert.equal(root.getAttribute('data-btw-surface'), 'sidebar-float')
  assert.equal(root.getAttribute('role'), 'region')
  assert.equal(root.getAttribute('tabindex'), '-1')
  assert.equal(byTestId(harness.container, 'btw-question')?.textContent, 'pergunta?')
  assert.ok((harness.container.textContent ?? '').includes(translate('btw.card.cancelled')), 'estado interrompido visível')
  assert.equal(byTestId(harness.container, 'btw-stop'), null)

  await harness.update(view({ state: 'accepting', question: 'pergunta?' }))
  root = expandedOf(harness.container)
  assert.equal(root.getAttribute('data-btw-state'), 'accepting')
  assert.ok(byTestId(harness.container, 'btw-stop') !== null, 'btw-stop em accepting')
  assert.ok(harness.container.querySelector('[role="progressbar"]') !== null, 'barra de progresso')
  assert.equal(byTestId(harness.container, 'btw-answer')?.getAttribute('aria-busy'), 'true')

  await harness.update(view({
    state: 'streaming',
    question: 'pergunta?',
    reasoning: 'pensa',
    text: 'resposta parcial',
  }))
  assert.equal(expandedOf(harness.container).getAttribute('data-btw-state'), 'streaming')
  assert.ok(byTestId(harness.container, 'btw-reasoning') !== null, 'raciocínio presente')
  assert.equal(byTestId(harness.container, 'btw-reasoning')?.getAttribute('data-open'), 'false', 'raciocínio começa fechado')
  assert.match(byTestId(harness.container, 'btw-answer')?.textContent ?? '', /resposta parcial/u)
  assert.ok(byTestId(harness.container, 'btw-stop') !== null)

  const usage = {
    inputTokens: 40,
    cacheReadTokens: 900,
    cacheWriteTokens: 0,
    outputTokens: 60,
    cacheHitRatio: 900 / 940,
    costUsd: 0.0001,
  }
  await harness.update(view({ state: 'done', question: 'pergunta?', reasoning: 'pensa', text: 'resposta final', usage }))
  assert.equal(expandedOf(harness.container).getAttribute('data-btw-state'), 'done')
  assert.equal(byTestId(harness.container, 'btw-stop'), null, 'sem stop em done')
  assert.equal(byTestId(harness.container, 'btw-answer')?.getAttribute('aria-busy'), 'false')
  assert.match(byTestId(harness.container, 'btw-usage')?.textContent ?? '', /940/u, 'rodapé de métricas')

  await harness.update(view({
    state: 'error',
    question: 'pergunta?',
    error: { code: 'btw/busy', message: '' },
  }))
  assert.equal(expandedOf(harness.container).getAttribute('data-btw-state'), 'error')
  const error = byTestId(harness.container, 'btw-error')
  assert.equal(error?.getAttribute('role'), 'alert')
  assert.equal(error?.getAttribute('data-code'), 'btw/busy')

  await harness.update(view({ state: 'degraded', question: 'pergunta?', degraded: 'tool-call-attempt' }))
  assert.equal(expandedOf(harness.container).getAttribute('data-btw-state'), 'degraded')
  assert.equal(byTestId(harness.container, 'btw-degraded')?.getAttribute('role'), 'status')
  await harness.unmount()
})

/* ------------------------------------------------------------------ */
/* 9. não-modal                                                        */
/* ------------------------------------------------------------------ */

test('9: nem a raiz nem descendentes casam os seletores modais do DSH', async (t) => {
  const handle = setupDom(t)
  const harness = await mountBody(handle, view({
    state: 'streaming',
    question: 'q',
    reasoning: 'pensa',
    text: 'texto',
    error: { code: 'btw/busy', message: '' },
    degraded: 'max-tokens',
  }))
  const forbidden = '[role="dialog"][aria-modal="true"], [data-menu-popup], [role="menu"]'
  assert.equal(harness.container.querySelector(forbidden), null)
  assert.equal(expandedOf(harness.container).querySelector(forbidden), null)
  assert.equal(harness.container.querySelector('[role="dialog"]'), null)
  assert.equal(harness.container.querySelector('[aria-modal]'), null)
  await harness.unmount()
})

/* ------------------------------------------------------------------ */
/* 10. teclado local e zero listeners globais                          */
/* ------------------------------------------------------------------ */

test('10: Esc local cancela/fecha com preventDefault, fora do corpo não é consumido e não há listener global', async (t) => {
  const handle = setupDom(t)
  const { dom } = handle
  let windowKeydown = 0
  let documentKeydown = 0
  const windowKeydownStacks: string[] = []
  type AddListener = (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => void
  const originalWindowAdd = dom.window.addEventListener
  const originalDocumentAdd = dom.document.addEventListener
  const windowAdd = originalWindowAdd.bind(dom.window) as unknown as AddListener
  const documentAdd = originalDocumentAdd.bind(dom.document) as unknown as AddListener
  const windowRecord = dom.window as unknown as Record<string, unknown>
  const documentRecord = dom.document as unknown as Record<string, unknown>
  // O motor de seletores do jsdom (usado ao processar `<style>`) registra um
  // `keydown` PÚBLICO no window — ruído da implementação do jsdom, não do plugin.
  const isJsdomInternal = (stack: string): boolean => stack.includes('dom-selector')
  windowRecord['addEventListener'] = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void => {
    if (type === 'keydown') {
      const stack = new Error('keydown em window').stack ?? ''
      if (!isJsdomInternal(stack)) {
        windowKeydown += 1
        windowKeydownStacks.push(stack)
      }
    }
    windowAdd(type, listener, options)
  }) satisfies AddListener
  documentRecord['addEventListener'] = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void => {
    if (type === 'keydown' && !isJsdomInternal(new Error().stack ?? '')) documentKeydown += 1
    documentAdd(type, listener, options)
  }) satisfies AddListener
  t.after(() => {
    windowRecord['addEventListener'] = originalWindowAdd
    documentRecord['addEventListener'] = originalDocumentAdd
  })

  const harness = await mountBody(handle, view({ state: 'streaming', question: 'q', text: 'parcial' }))
  const root = expandedOf(harness.container)

  const escapeStream = await keyDown(root, { key: 'Escape' })
  assert.equal(escapeStream.defaultPrevented, true, 'Esc local consome o evento')
  assert.equal(harness.store.counts.cancel, 1, 'Esc ativo cancela o /btw')

  await harness.update(view({ state: 'done', question: 'q', text: 'completa' }))
  const escapeIdle = await keyDown(expandedOf(harness.container), { key: 'Escape' })
  assert.equal(escapeIdle.defaultPrevented, true)
  assert.equal(harness.closeCalls(), 1, 'Esc ocioso fecha o expandido')

  // Irmão que imita o cartão de aprovação, FORA do corpo.
  const sibling = dom.document.createElement('div')
  sibling.setAttribute('role', 'group')
  dom.document.body.append(sibling)
  const escapeFora = await keyDown(sibling, { key: 'Escape' })
  assert.equal(escapeFora.defaultPrevented, false, 'Esc fora do corpo não é consumido')
  const enterFora = await keyDown(sibling, { key: 'Enter' })
  assert.equal(enterFora.defaultPrevented, false, 'Enter nunca é tratado')

  assert.equal(windowKeydown, 0, `nenhum listener keydown em window${windowKeydownStacks.join('\n')}`)
  assert.equal(documentKeydown, 0, 'nenhum listener keydown em document')
  await harness.unmount()
  assert.equal(windowKeydown, 0, 'desmonte também não registra listener global')
  assert.equal(documentKeydown, 0)
})

/* ------------------------------------------------------------------ */
/* 11. hub                                                             */
/* ------------------------------------------------------------------ */

test('11: hub memoiza state, attach atualiza todas as sessões e setOpen isola a sessão', () => {
  const hub = expandedApi.createExpandedHub()
  const stateS1 = hub.state('s1')
  assert.equal(hub.state('s1'), stateS1, 'state(id) memoizado')
  assert.equal(hub.state('s2') === hub.state('s2'), true)
  assert.deepEqual(stateS1.getSnapshot(), { supported: false, open: false })

  let notifications = 0
  const unsubscribe = stateS1.subscribe(() => { notifications += 1 })
  hub.setOpen('s1', true)
  assert.equal(notifications, 1, 'notifica 1× por mudança')
  hub.setOpen('s1', true)
  assert.equal(notifications, 1, 'mesmo valor não notifica de novo')
  assert.deepEqual(stateS1.getSnapshot(), { supported: false, open: true })

  const stateS2 = hub.state('s2')
  const driver = {
    open: (): boolean => true,
    close: (): void => {},
  }
  hub.attach(driver)
  assert.equal(stateS1.getSnapshot().supported, true, 'attach liga supported da sessão existente')
  assert.equal(stateS2.getSnapshot().supported, true, 'attach liga supported de TODAS')
  assert.equal(hub.state('s3').getSnapshot().supported, true, 'sessão criada depois nasce supported')
  hub.setOpen('s2', true)
  assert.equal(stateS1.getSnapshot().open, true)
  assert.equal(stateS2.getSnapshot().open, true)
  hub.attach(undefined)
  assert.deepEqual(stateS1.getSnapshot(), { supported: false, open: true })
  assert.deepEqual(hub.state('s3').getSnapshot(), { supported: false, open: false })
  unsubscribe()
  const before = notifications
  hub.setOpen('s1', false)
  assert.equal(notifications, before, 'assinatura cancelada não é notificada')
})

/* ------------------------------------------------------------------ */
/* 12. mountExpanded (ramo A)                                          */
/* ------------------------------------------------------------------ */

/** Registro de tipo de aba capturado pelo scope falso. */
interface FakeTabDefinition {
  readonly id: string
  readonly kind: string
  title(address: string): string
  readonly keepMounted?: boolean
}

/** Registro de slot capturado pelo scope falso. */
interface FakeSlotRecord {
  readonly options: Record<string, unknown>
  readonly component: unknown
}

/** Chamada de `openContent` capturada. */
interface OpenRecord {
  readonly kind: string
  readonly content: unknown
  readonly options: { readonly key?: string; readonly destination?: string } | undefined
}

/** Scope falso de `mountExpanded` (serviços de forma REAL). */
interface FakeExpandedScope {
  readonly scope: ExpandedScope
  readonly tabTypes: FakeTabDefinition[]
  readonly slotsRegistered: FakeSlotRecord[]
  readonly injectedKeys: string[]
  readonly openCalls: OpenRecord[]
  readonly mounted: FakeObservable<string | undefined>
  readonly pending: MutablePendingSource
  openContentThrows: boolean
  tabRegisterThrows: boolean
  readonly disposal: { tabType: number; slot: number; registration: number }
  disposeAll(): void
}

/**
 * Cria o scope falso do modo expandido.
 * @param options - falhas injetáveis (`openContent`/`register`).
 * @returns o scope, os registros e os contadores de descarte.
 */
function createFakeExpandedScope(options: { openContentThrows?: boolean; tabRegisterThrows?: boolean } = {}): FakeExpandedScope {
  const tabTypes: FakeTabDefinition[] = []
  const slotsRegistered: FakeSlotRecord[] = []
  const injectedKeys: string[] = []
  const openCalls: OpenRecord[] = []
  const mounted = createObservable<string | undefined>(undefined)
  const pending = createPendingSource()
  const effectDisposers: (() => void)[] = []
  const disposal = { tabType: 0, slot: 0, registration: 0 }
  const failing = {
    openContentThrows: options.openContentThrows === true,
    tabRegisterThrows: options.tabRegisterThrows === true,
  }
  const scope: ExpandedScope = {
    sidebarRight: {
      mounted,
      openContent(kind: string, content: unknown, openOptions?: { key?: string; destination?: 'float' | 'sidebar' }): void {
        if (failing.openContentThrows) throw new Error('sem sessão em tela')
        openCalls.push({ kind, content, options: openOptions })
      },
    },
    sidebarRightTabs: {
      register(definition: FakeTabDefinition): () => void {
        if (failing.tabRegisterThrows) throw new Error('tab kind já registrado')
        tabTypes.push(definition)
        let disposed = false
        return () => {
          if (disposed) return
          disposed = true
          const index = tabTypes.indexOf(definition)
          if (index >= 0) tabTypes.splice(index, 1)
          disposal.tabType += 1
        }
      },
    },
    uiSession: { pendingInteractions: pending },
    slots: {
      inject(key: string, factory: () => unknown): () => void {
        injectedKeys.push(key)
        const registration = factory()
        let disposed = false
        return () => {
          if (disposed) return
          disposed = true
          if (typeof registration === 'function') (registration as () => void)()
          disposal.slot += 1
        }
      },
      register(registerOptions: Record<string, unknown>, component: unknown): () => void {
        const record: FakeSlotRecord = { options: registerOptions, component }
        slotsRegistered.push(record)
        let disposed = false
        return () => {
          if (disposed) return
          disposed = true
          const index = slotsRegistered.indexOf(record)
          if (index >= 0) slotsRegistered.splice(index, 1)
          disposal.registration += 1
        }
      },
    },
    effect(body: () => () => void): unknown {
      const dispose = body()
      if (typeof dispose !== 'function') throw new Error('effect sem disposer')
      let disposed = false
      const wrapped = (): void => {
        if (disposed) return
        disposed = true
        dispose()
      }
      effectDisposers.push(wrapped)
      return wrapped
    },
  }
  return {
    scope,
    tabTypes,
    slotsRegistered,
    injectedKeys,
    openCalls,
    mounted,
    pending,
    get openContentThrows(): boolean { return failing.openContentThrows },
    set openContentThrows(value: boolean) { failing.openContentThrows = value },
    get tabRegisterThrows(): boolean { return failing.tabRegisterThrows },
    set tabRegisterThrows(value: boolean) { failing.tabRegisterThrows = value },
    disposal,
    disposeAll(): void {
      for (let index = effectDisposers.length - 1; index >= 0; index -= 1) {
        const dispose = effectDisposers[index]
        if (dispose !== undefined) dispose()
      }
    },
  }
}

/**
 * Cria stores reais com um Remote falso (nenhuma pergunta é feita aqui).
 * @returns a raiz de stores.
 */
function createStores(): BtwStores {
  const remote = new FakeBtwRemote()
  return new BtwStores({
    remote,
    newId: (): string => 'btw-teste',
    t: (key: string, params?: Record<string, unknown>): string => translate(key, params),
    warn: (): void => {},
  })
}

test('12: mountExpanded registra o tipo de aba e o corpo, e o open respeita mounted/pendência', () => {
  const fake = createFakeExpandedScope()
  const stores = createStores()
  const hub = expandedApi.createExpandedHub()
  const warnings: string[] = []
  assert.doesNotThrow(() => {
    expandedApi.mountExpanded(fake.scope, stores, hub, translate, line => { warnings.push(line) })
  })
  assert.deepEqual(warnings, [])

  assert.equal(fake.tabTypes.length, 1)
  const definition = fake.tabTypes[0]
  assert.ok(definition !== undefined)
  assert.equal(definition.id, 'dsh-btw-sidecar')
  assert.equal(definition.kind, 'dsh-btw')
  assert.equal(definition.keepMounted, true)
  assert.equal(definition.title('dsh-btw'), translate('btw.expanded.title'))

  assert.deepEqual(fake.injectedKeys, ['sidebar.right.pane.tab'])
  const slot = fake.slotsRegistered[0]
  assert.ok(slot !== undefined)
  assert.equal(slot.options['name'], 'sidebar.right.pane.tab')
  assert.equal(slot.options['key'], 'dsh-btw-sidecar')
  assert.equal(slot.options['locale'], 'dsh-btw')
  assert.equal(typeof slot.options['inject'], 'function')
  const injected = (slot.options['inject'] as () => { storeOf(sessionId: string): BtwStore; hub: ExpandedHub })()
  assert.equal(injected.hub, hub)
  assert.equal(injected.storeOf('s1'), stores.of('s1'), 'storeOf devolve a store da sessão')
  assert.equal(typeof slot.component, 'function', 'corpo real registrado')

  assert.equal(hub.state('s1').getSnapshot().supported, true, 'driver ligado depois dos registros')

  // mounted ≠ id: não abre e não chama openContent.
  fake.mounted.set('s2')
  assert.equal(hub.open('s1'), false)
  assert.equal(fake.openCalls.length, 0)

  // Sessão em tela: abre UMA vez com key = sessionId e destination float.
  fake.mounted.set('s1')
  assert.equal(hub.open('s1'), true)
  assert.equal(fake.openCalls.length, 1)
  assert.deepEqual(fake.openCalls[0], {
    kind: 'dsh-btw',
    content: { sessionId: 's1' },
    options: { key: 's1', destination: 'float' },
  })

  // Pendência ativa: nunca abre uma superfície que já deveria ceder.
  fake.pending.set('s1', { kind: 'approval' })
  assert.equal(hub.open('s1'), false)
  assert.equal(fake.openCalls.length, 1)
  fake.pending.set('s1', undefined)

  // openContent lançando: false SEM lançar (o dock continua sendo a superfície).
  fake.openContentThrows = true
  assert.equal(hub.open('s1'), false)
  assert.equal(fake.openCalls.length, 1)

  // Desfazer: remove tipo/slot, desliga o driver e descarta o coordenador.
  fake.disposeAll()
  assert.equal(fake.tabTypes.length, 0)
  assert.equal(fake.slotsRegistered.length, 0)
  assert.equal(fake.disposal.tabType, 1)
  assert.equal(fake.disposal.slot, 1)
  assert.equal(fake.disposal.registration, 1)
  assert.equal(hub.state('s1').getSnapshot().supported, false)
  assert.equal(hub.open('s1'), false)
  stores.disposeAll()
})

/* ------------------------------------------------------------------ */
/* 13. degradação                                                      */
/* ------------------------------------------------------------------ */

test('13: falha nos serviços opcionais desativa só o expandido, com 1 aviso e sem exceção', async (t) => {
  // (a) register do tipo de aba lançando (id/kind duplicado).
  const throwing = createFakeExpandedScope({ tabRegisterThrows: true })
  const throwingHub = expandedApi.createExpandedHub()
  const throwingWarnings: string[] = []
  assert.doesNotThrow(() => {
    expandedApi.mountExpanded(throwing.scope, createStores(), throwingHub, translate, line => { throwingWarnings.push(line) })
  })
  assert.equal(throwingWarnings.length, 1, 'exatamente 1 aviso')
  assert.equal(throwingHub.state('qualquer').getSnapshot().supported, false)
  assert.equal(throwing.slotsRegistered.length, 0)

  // (b) uiSession sem pendingInteractions.
  const malformedHub = expandedApi.createExpandedHub()
  const malformedWarnings: string[] = []
  const malformedScope = createFakeExpandedScope()
  const brokenScope = {
    ...malformedScope.scope,
    uiSession: {},
  } as unknown as ExpandedScope
  assert.doesNotThrow(() => {
    expandedApi.mountExpanded(brokenScope, createStores(), malformedHub, translate, line => { malformedWarnings.push(line) })
  })
  assert.equal(malformedWarnings.length, 1)
  assert.equal(malformedHub.state('qualquer').getSnapshot().supported, false)

  // (c) montagem principal com os serviços presentes mas o slot da sidebar
  // ausente no host: o /btw continua montado (dock + fonte) e o expandido degrada.
  const fake = createFakeCtx()
  fake.provide('sidebarRight', { mounted: createObservable<string | undefined>('s1'), openContent: (): void => {} })
  fake.provide('sidebarRightTabs', { register: (): (() => void) => () => {} })
  fake.provide('uiSession', { pendingInteractions: createPendingSource() })
  const mainWarnings: string[] = []
  const dispose = await mountMain(fake, mainWarnings)
  assert.equal(fake.slots.registrations.length, 1, 'dock registrado apesar da degradação do expandido')
  assert.equal(fake.inputTriggers.sources.length, 1, 'fonte registrada')
  assert.equal(mainWarnings.length, 1, 'uma única linha de diagnóstico')
  assert.match(mainWarnings[0] ?? '', /^\[dsh-btw\] /)
  const face = fake.slots.registrations[0]?.options['inject'] as ((sessionId: string) => {
    hooks: { expanded: BtwObservable<ExpandedState> }
    expand(): void
  }) | undefined
  assert.equal(typeof face, 'function')
  if (face === undefined) throw new Error('inject do dock ausente')
  assert.equal(face('s1').hooks.expanded.getSnapshot().supported, false, 'btw-expand ausente')
  await dispose()

  // (d) serviços ausentes de vez: o inject separado nunca roda, sem aviso e com
  // o /btw principal ativo.
  const clean = createFakeCtx()
  const cleanWarnings: string[] = []
  const cleanDispose = await mountMain(clean, cleanWarnings)
  assert.deepEqual(cleanWarnings, [])
  assert.equal(clean.slots.registrations.length, 1)
  assert.equal(clean.inputTriggers.sources.length, 1)
  const cleanFace = clean.slots.registrations[0]?.options['inject'] as ((sessionId: string) => {
    hooks: { expanded: BtwObservable<ExpandedState> }
  }) | undefined
  if (cleanFace === undefined) throw new Error('inject do dock ausente')
  assert.equal(cleanFace('s1').hooks.expanded.getSnapshot().supported, false)
  await cleanDispose()
  t.diagnostic('degradação coberta: register lançando, uiSession malformado e serviços ausentes')
})

/**
 * Monta a UI principal (`mountBtw`) sobre o ctx falso com o aviso coletado.
 * @param fake - contexto falso.
 * @param warnings - lista de linhas de aviso.
 * @returns o disposer do mount.
 */
async function mountMain(fake: ReturnType<typeof createFakeCtx>, warnings: string[]): Promise<() => Promise<void>> {
  const { mountBtw } = await loadClient<{
    mountBtw: (ctx: unknown, contribution: unknown, options?: unknown) => Promise<() => Promise<void>>
  }>('src/client/mount.ts')
  try {
    return await mountBtw(fake.ctx, { package: 'dsh-btw-sidecar' }, {
      warn: (line: string): void => { warnings.push(line) },
    })
  } finally {
    fake.restore()
  }
}

/* ------------------------------------------------------------------ */
/* 14. indicador                                                       */
/* ------------------------------------------------------------------ */

test('14: indicador só com cartão oculto em accepting|streaming; clique reabre', async (t) => {
  const handle = setupDom(t)
  const viewObservable = createObservable<BtwView>(view({ visible: false, state: 'streaming' }))
  let reopenCalls = 0
  const props = {
    sessionId: 'sessao-1',
    useBtw: makeSelectorHook(viewObservable),
    reopen: (): void => { reopenCalls += 1 },
    t: translate,
  }
  const root = reactDomClient.createRoot(handle.container)
  await act(async () => { root.render(createElement(expandedApi.BtwIndicator, props)) })
  const indicator = byTestId(handle.container, 'btw-indicator')
  assert.ok(indicator !== null, 'indicador em streaming com cartão oculto')
  assert.equal(indicator.getAttribute('data-btw-indicator'), '')
  assert.equal(indicator.getAttribute('data-btw-session'), 'sessao-1')

  await act(async () => {
    viewObservable.set(view({ visible: false, state: 'accepting' }))
  })
  assert.ok(byTestId(handle.container, 'btw-indicator') !== null, 'indicador em accepting')

  await act(async () => { viewObservable.set(view({ visible: true, state: 'streaming' })) })
  assert.equal(byTestId(handle.container, 'btw-indicator'), null, 'cartão visível dispensa o indicador')

  await act(async () => { viewObservable.set(view({ visible: false, state: 'done' })) })
  assert.equal(byTestId(handle.container, 'btw-indicator'), null, 'sem stream não há indicador')

  await act(async () => { viewObservable.set(view({ visible: false, state: 'streaming' })) })
  const button = byTestId(handle.container, 'btw-indicator')
  assert.ok(button !== null)
  await act(async () => { button.click() })
  assert.equal(reopenCalls, 1)
  await act(async () => { root.unmount() })
})

/* ------------------------------------------------------------------ */
/* 15. yield→resume preserva o texto                                   */
/* ------------------------------------------------------------------ */

test('15: ciclo yield→resume do coordenador não altera o texto da troca', async () => {
  const remote = new FakeBtwRemote()
  const stores = new BtwStores({
    remote,
    newId: (): string => 'btw-teste',
    t: (key: string, params?: Record<string, unknown>): string => translate(key, params),
    warn: (): void => {},
  })
  const store = stores.of('s1')
  const asking = store.ask('pergunta?')
  await asking
  const handle = remote.asks[0]?.handle
  assert.ok(handle !== undefined, 'watch aberto no ACK')
  handle.push({ kind: 'text-delta', text: 'resposta completa' })
  await flushMicrotasks()
  handle.push({
    kind: 'done',
    exchange: {
      id: 'exchange-1',
      question: 'pergunta?',
      answer: 'resposta completa',
      at: '2026-12-05T00:00:00.000Z',
      openTurn: false,
    },
  })
  await flushMicrotasks()
  const before = store.view.getSnapshot()
  assert.equal(before.state, 'done')
  assert.equal(before.text, 'resposta completa')

  const defer = createManualDefer()
  const calls: string[] = []
  const { ports } = createPorts(true, calls)
  const source = createPendingSource()
  const coordinator = focusApi.createFocusCoordinator(source, 's1', ports, defer.defer)
  source.set('s1', { kind: 'question' })
  defer.flush()
  source.set('s1', undefined)
  defer.flush()
  assert.deepEqual(calls, ['close', 'reopen', 'restoreFocus'])
  const after = store.view.getSnapshot()
  assert.equal(after, before, 'a view não foi recriada pela cessão')
  assert.equal(after.text, 'resposta completa', 'texto idêntico depois de yield→resume')
  assert.equal(after.state, 'done')
  coordinator.dispose()
  stores.disposeAll()
})

/* ------------------------------------------------------------------ */
/* 16. cartão com btw-expand                                           */
/* ------------------------------------------------------------------ */

test('16: btw-expand só com supported; clique chama expand e aria-expanded reflete open', async (t) => {
  const handle = setupDom(t)

  // Sem `useExpanded` (cartão da F2-04 puro): o botão não aparece.
  const without = await mountCard(handle, view({ state: 'done', question: 'q', text: 'r' }))
  assert.equal(byTestId(without.container, 'btw-expand'), null)
  await without.unmount()

  const harness = await mountCard(handle, view({ state: 'done', question: 'q', text: 'r' }), {
    supported: false,
    open: false,
  })
  assert.equal(byTestId(harness.container, 'btw-expand'), null, 'supported=false esconde o botão')

  await harness.updateExpanded({ supported: true, open: false })
  const button = byTestId(harness.container, 'btw-expand')
  assert.ok(button !== null, 'supported=true mostra o botão')
  assert.equal(button.getAttribute('aria-expanded'), 'false')
  assert.equal(button.getAttribute('aria-label'), translate('btw.card.expand'))

  await harness.updateExpanded({ supported: true, open: true })
  assert.equal(byTestId(harness.container, 'btw-expand')?.getAttribute('aria-expanded'), 'true')
  await act(async () => { byTestId(harness.container, 'btw-expand')?.click() })
  assert.equal(harness.counts.expand, 1, 'clique chama expand 1×')
  await harness.unmount()
})

/* ------------------------------------------------------------------ */
/* 17. sem cabeçalho duplicado (a moldura da doca já tem título e x)   */
/* ------------------------------------------------------------------ */

test('17: o corpo não repete o título da moldura; btw-expanded-close é Recolher, com glifo próprio', async (t) => {
  const handle = setupDom(t)
  const harness = await mountBody(handle, view({ state: 'done', question: 'q', text: 'r', openTurn: true }))
  const root = expandedOf(harness.container)
  assert.equal(root.getAttribute('aria-label'), translate('btw.expanded.title'), 'o nome da região continua')
  assert.equal(root.querySelector('.dsh-btw-title'), null, 'sem título visível: a moldura já mostra')
  assert.equal(root.querySelector('[data-btw-glyph="side"]'), null, 'sem glifo-marca repetido')
  assert.ok(!(root.textContent ?? '').includes(translate('btw.expanded.title')), 'o título não aparece no texto do corpo')
  assert.ok((root.textContent ?? '').includes(translate('btw.card.openTurn')), 'o chip de turno aberto fica na barra')

  const collapse = byTestId(harness.container, 'btw-expanded-close')
  assert.ok(collapse !== null, 'contrato do E2E mantido')
  assert.equal(collapse.getAttribute('title'), translate('btw.expanded.close'))
  assert.equal(collapse.textContent, translate('btw.expanded.close'), 'nome acessível = Recolher')
  assert.ok(collapse.querySelector('[data-btw-glyph="collapse"]') !== null, 'glifo collapse')
  assert.equal(collapse.querySelector('[data-btw-glyph="close"]'), null, 'nunca um segundo x')
  await act(async () => { collapse.click() })
  assert.equal(harness.closeCalls(), 1, 'Recolher fecha a aba 1×')
  await harness.unmount()
})
