/**
 * Harness de renderização jsdom do cartão e do modo expandido para a suíte
 * adversarial (F5-04/S1b/S1c).
 *
 * Copiado do procedimento já provado da F2-04/F2-05 (`test/client/card.test.ts`
 * e `test/client/expanded.test.ts`): monta os componentes REAIS (transpilados de
 * `src/client/*.tsx`), com uma Factory de Markdown FALSA que **registra o texto
 * recebido** (é o oráculo de "o que o renderizador do DSH receberia") e devolve
 * um nó determinístico.
 *
 * Sem timers, sem rede: `act()` + microtasks.
 */

import { act, createElement, useRef, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import reactDomClient from 'react-dom/client'
import { en } from '../../../src/client/locales.ts'
import type { BtwKey } from '../../../src/client/locales.ts'
import { INITIAL_VIEW } from '../../../src/client/store.ts'
import type { BtwObservable, BtwStore, BtwView } from '../../../src/client/store.ts'
import { installDom } from '../../client/helpers/dom.ts'
import type { InstalledDom } from '../../client/helpers/dom.ts'
import { loadClient } from '../../client/helpers/tsx.ts'

/** Forma mínima do módulo `BtwCard.tsx` transpilado. */
interface CardModule {
  readonly BtwCard: (props: Record<string, unknown>) => ReactNode
  readonly BTW_TEST_IDS: Readonly<Record<string, string>>
  readonly STREAM_MARKDOWN_LIMIT: number
}

/** Forma mínima do módulo `BtwExpanded.tsx` transpilado. */
interface ExpandedModule {
  readonly BtwExpandedBody: (props: Record<string, unknown>) => ReactNode
  readonly createExpandedHub: () => Record<string, unknown>
  readonly BTW_EXPANDED_TEST_IDS: { readonly close: string; readonly indicator: string }
}

/** Módulos REAIS carregados uma vez por arquivo de teste. */
let cardModulePromise: Promise<CardModule> | undefined
let expandedModulePromise: Promise<ExpandedModule> | undefined

/** Carrega (e memoiza) o cartão transpilado. */
export function loadCardModule(): Promise<CardModule> {
  cardModulePromise ??= loadClient<CardModule>('src/client/BtwCard.tsx')
  return cardModulePromise
}

/** Carrega (e memoiza) o modo expandido transpilado. */
export function loadExpandedModule(): Promise<ExpandedModule> {
  expandedModulePromise ??= loadClient<ExpandedModule>('src/client/BtwExpanded.tsx')
  return expandedModulePromise
}

/** Tradutor de teste sobre o dicionário inglês. */
export function translate(key: string, params: Record<string, unknown> = {}): string {
  const template = (en as unknown as Record<string, string>)[key] ?? key
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match)
}

/** Uma fonte observável falsa compatível com `HostObservable` (+ `set`). */
export interface FakeObservable<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
  set(value: T): void
}

/** Cria uma fonte observável falsa. */
export function createObservable<T>(initial: T): FakeObservable<T> {
  let snapshot = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: (): T => snapshot,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next: T): void {
      snapshot = next
      for (const listener of [...listeners]) listener()
    },
  }
}

/** Texto de Markdown entregue à Factory na última renderização. */
export interface FactoryRecord {
  /** Namespace da Factory (`conversation.chat.reasoning.content`). */
  readonly name: string
  /** Props entregues (`text` = Markdown JÁ sanitizado). */
  readonly props: { readonly text: string; readonly running: boolean }
}

/** Handle de um componente montado no jsdom. */
export interface MountedView {
  /** Container do React. */
  readonly container: HTMLElement
  /** View observável (para atualizar). */
  update(next: BtwView): Promise<void>
  unmount(): Promise<void>
  /** Última Factory registrada (ou `undefined`). */
  lastFactory(): FactoryRecord | undefined
  /** Todas as Factory registradas na ordem. */
  readonly factories: FactoryRecord[]
  /** Remove o jsdom. */
  dispose(): void
}

/** Handle de um DOM de teste (jsdom + container). */
export interface DomHandle {
  readonly dom: InstalledDom
  readonly container: HTMLElement
  dispose(): void
}

/**
 * Instala um jsdom com um container.
 * @returns o handle (chamar `dispose()`).
 */
export function createDomHandle(): DomHandle {
  const dom = installDom()
  const container = dom.document.createElement('div')
  dom.document.body.append(container)
  return {
    dom,
    container,
    dispose(): void { dom.uninstall() },
  }
}

/** Hook seletor falso com `useSyncExternalStore` (mesma forma do slot). */
function makeUseBtw(observable: FakeObservable<BtwView>): <T>(select: (view: BtwView) => T, equal?: (a: T, b: T) => boolean) => T {
  return function useBtw<T>(select: (current: BtwView) => T, equal?: (left: T, right: T) => boolean): T {
    const snapshot = useSyncExternalStore(observable.subscribe, observable.getSnapshot, observable.getSnapshot)
    const next = select(snapshot)
    const cached = useRef<{ value: T } | null>(null)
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
 * Cria a Factory falsa que registra o Markdown recebido e devolve um nó
 * determinístico (o texto entra como nó de TEXTO do React — o React escapa).
 * @param factories - lista onde cada chamada é registrada.
 * @returns a função `renderFactorySlot`.
 */
export function createRecordingFactory(factories: FactoryRecord[]): (name: string, props: object, options?: { fallback?: ReactNode }) => ReactNode {
  return (name: string, props: object, options?: { fallback?: ReactNode }): ReactNode => {
    const record = props as { readonly text?: unknown; readonly running?: unknown }
    const text = typeof record.text === 'string' ? record.text : ''
    const running = record.running === true
    factories.push({ name, props: { text, running } })
    return createElement('div', { 'data-factory': name, 'data-running': running ? '1' : '0' }, text)
  }
}

/**
 * Monta o `BtwCard` REAL num jsdom.
 * @param handle - DOM de teste.
 * @param initial - view inicial.
 * @param options - sessão e Factory (default: nenhuma Factory ⇒ fallback cru).
 * @returns o handle montado.
 */
export async function mountCard(
  handle: DomHandle,
  initial: BtwView,
  options: { readonly sessionId?: string; readonly renderFactorySlot?: (name: string, props: object, options?: { fallback?: ReactNode }) => ReactNode } = {},
): Promise<MountedView> {
  const module = await loadCardModule()
  const observable = createObservable(initial)
  const factories: FactoryRecord[] = []
  const container = handle.dom.document.createElement('div')
  handle.dom.document.body.append(container)
  const root = reactDomClient.createRoot(container)
  const props: Record<string, unknown> = {
    sessionId: options.sessionId ?? 'sessao-1',
    useBtw: makeUseBtw(observable),
    cancel: (): void => {},
    hide: (): void => {},
    t: translate,
    ...(options.renderFactorySlot === undefined ? {} : { renderFactorySlot: options.renderFactorySlot }),
  }
  await act(async () => { root.render(createElement(module.BtwCard as never, props)) })
  return {
    container,
    factories,
    async update(next: BtwView): Promise<void> {
      await act(async () => { observable.set(next) })
      await act(async () => {})
    },
    async unmount(): Promise<void> {
      await act(async () => { root.unmount() })
    },
    lastFactory(): FactoryRecord | undefined {
      return factories.at(-1)
    },
    dispose(): void {
      root.unmount()
    },
  }
}

/**
 * Store falsa de UMA sessão (formas reais de `BtwStore`).
 * @param sessionId - sessão dona.
 * @param initial - view inicial.
 * @returns a store e a view observável.
 */
export function createFakeStore(sessionId: string, initial: BtwView): { store: BtwStore; view: FakeObservable<BtwView> } {
  const view = createObservable(initial)
  const store = {
    sessionId,
    view,
    ask: async (): Promise<void> => {},
    cancel: (): void => {},
    reopen: (): void => {},
    hide: (): void => {},
    clear: (): void => {},
    dispose: (): void => {},
  }
  return { store: store as unknown as BtwStore, view }
}

/**
 * Monta o `BtwExpandedBody` REAL num jsdom.
 * @param handle - DOM de teste.
 * @param initial - view inicial.
 * @param options - sessão e Factory.
 * @returns o handle montado.
 */
export async function mountExpanded(
  handle: DomHandle,
  initial: BtwView,
  options: { readonly sessionId?: string; readonly renderFactorySlot?: (name: string, props: object, options?: { fallback?: ReactNode }) => ReactNode } = {},
): Promise<MountedView & { readonly sessionId: string }> {
  const expanded = await loadExpandedModule()
  const sessionId = options.sessionId ?? 'sessao-1'
  const { store, view } = createFakeStore(sessionId, initial)
  const factories: FactoryRecord[] = []
  const hub = expanded.createExpandedHub()
  const tab = {
    tab: {
      id: 'tab-1',
      navigation: { params: { sessionId } },
      actions: { close: (): void => {} },
    },
  }
  const container = handle.dom.document.createElement('div')
  handle.dom.document.body.append(container)
  const root = reactDomClient.createRoot(container)
  const props: Record<string, unknown> = {
    storeOf: (id: string): BtwStore => {
      if (id !== sessionId) throw new Error(`storeOf de outra sessão: ${id}`)
      return store
    },
    hub,
    useTabInfo: (): typeof tab => tab,
    t: translate,
    ...(options.renderFactorySlot === undefined ? {} : { renderFactorySlot: options.renderFactorySlot }),
  }
  await act(async () => { root.render(createElement(expanded.BtwExpandedBody as never, props)) })
  return {
    container,
    factories,
    sessionId,
    async update(next: BtwView): Promise<void> {
      await act(async () => { view.set(next) })
      await act(async () => {})
    },
    async unmount(): Promise<void> {
      await act(async () => { root.unmount() })
    },
    lastFactory(): FactoryRecord | undefined {
      return factories.at(-1)
    },
    dispose(): void {
      root.unmount()
    },
  }
}

/** View inicial visível dos testes (mesmo default da F2-04). */
export function visibleView(overrides: Partial<BtwView> = {}): BtwView {
  return { ...INITIAL_VIEW, visible: true, ...overrides }
}

/** `true` se o elemento é um `Element` (guarda para `querySelector`). */
export function isElement(value: unknown): value is Element {
  return typeof (value as { nodeType?: unknown } | null)?.nodeType === 'number'
}

/** Tradução tipada pela união de chaves (ponte para `t` do componente). */
export const typedTranslate = translate as unknown as (key: BtwKey, params?: Record<string, unknown>) => string

/**
 * Test ID do cartão (carregado do módulo real, sem strings soltas).
 * @returns o mapa de `data-testid`.
 */
export async function cardTestIds(): Promise<Readonly<Record<string, string>>> {
  return (await loadCardModule()).BTW_TEST_IDS
}

/**
 * Extrai a assinatura ESTRUTURAL de um fragmento DOM: para cada elemento, o
 * `tagName`, os nomes de atributos e os valores que NÃO carregam o texto do
 * caso. Atributos `title`/`aria-label` são excluídos do valor (o contrato
 * permite que carreguem a própria string). Nós de texto são zerados.
 * @param container - raiz.
 * @returns assinatura estável (array de strings).
 */
export function structuralSignature(container: Element): readonly string[] {
  const parts: string[] = []
  const elements: Element[] = [container, ...container.querySelectorAll('*')]
  for (const element of elements) {
    const attributes = [...element.attributes]
      .map((attribute) => {
        const name = attribute.name.toLowerCase()
        if (name === 'title' || name === 'aria-label' || name === 'placeholder') return name
        return `${name}=${attribute.value}`
      })
      .sort()
    parts.push(`<${element.tagName.toLowerCase()} ${attributes.join(' ')}>`)
  }
  return parts
}

/**
 * Concatena todos os textos do fragmento (para provar que o HTML hostil não
 * virou markup e que o texto do sumidouro é a string original).
 * @param container - raiz.
 * @returns o `textContent` agregado.
 */
export function textContentOf(container: Element): string {
  return container.textContent ?? ''
}

/** Observável mínimo usado pelo hub expandido (não exportado: só forma). */
export type ExpandedHubLike = BtwObservable<unknown>
