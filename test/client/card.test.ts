/**
 * Suíte do cartão do dock (F2-04, PASSO 5 — C1…C14).
 *
 * Renderiza o `BtwCard` REAL (transpilado de `src/client/BtwCard.tsx`) num
 * jsdom, com um `BtwObservable` falso consumido por `useSyncExternalStore` —
 * sem `sleep`, sem rede, sem timers. Cobre estados, *streaming*, raciocínio
 * colapsável, métricas, degradação, erro, Markdown pré-sanitizado (Factory),
 * limite de *stream*, a11y/foco, tema e auto-rolagem.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement, useRef, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import reactDomClient from 'react-dom/client'
import { installDom } from './helpers/dom.ts'
import type { InstalledDom } from './helpers/dom.ts'
import { loadClient } from './helpers/tsx.ts'
import { en } from '../../src/client/locales.ts'
import { describeError } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'
import { INITIAL_VIEW } from '../../src/client/store.ts'
import type { BtwView } from '../../src/client/store.ts'
import { BTW_STATES } from '../../src/shared/wire.ts'
import type { BtwState, BtwUsage } from '../../src/shared/wire.ts'
import type { BtwCardProps } from '../../src/client/BtwCard.tsx'

/** Forma do módulo do cartão carregado da árvore transpilada. */
interface CardModule {
  readonly BtwCard: (props: BtwCardProps) => ReactNode
  readonly BTW_TEST_IDS: Record<string, string>
  readonly compactTokens: (n: number) => string
  readonly formatUsdAmount: (c: number | null | undefined) => string | undefined
  readonly cachePercent: (r: number | null | undefined) => number | undefined
  readonly STREAM_MARKDOWN_LIMIT: number
}

/** Forma do módulo de estilos carregado da árvore transpilada. */
interface StylesModule {
  readonly CARD_CSS: string
}

/** Cartão e constantes (uma carga por arquivo de teste). */
const cardModule = await loadClient<CardModule>('src/client/BtwCard.tsx')

/** Fonte observável falsa no formato `HostObservable`. */
interface FakeObservable {
  getSnapshot(): BtwView
  subscribe(listener: () => void): () => void
  set(view: BtwView): void
}

/** View inicial dos testes: cartão visível e vazio. */
const BASE_VIEW: BtwView = { ...INITIAL_VIEW, visible: true }

/**
 * Cria uma view de teste.
 * @param overrides - campos a sobrepor.
 * @returns a view.
 */
function view(overrides: Partial<BtwView> = {}): BtwView {
  return { ...BASE_VIEW, ...overrides }
}

/**
 * Tradutor de teste sobre o dicionário inglês.
 * @param key - chave do namespace.
 * @param params - parâmetros do template.
 * @returns o texto localizado.
 */
function translate(key: BtwKey, params: Record<string, unknown> = {}): string {
  const template = en[key]
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match)
}

/**
 * Cria uma fonte observável falsa.
 * @param initial - snapshot inicial.
 * @returns a fonte.
 */
function createObservable(initial: BtwView): FakeObservable {
  let snapshot = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: (): BtwView => snapshot,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next: BtwView): void {
      snapshot = next
      for (const listener of [...listeners]) listener()
    },
  }
}

/**
 * Hook seletor falso: `useSyncExternalStore` sobre a fonte + igualdade do card.
 * @param observable - fonte observável.
 * @returns o hook `useBtw` do cartão.
 */
function makeUseBtw(observable: FakeObservable): BtwCardProps['useBtw'] {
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

/** Opções de montagem do cartão nos testes. */
interface MountOptions {
  readonly sessionId?: string
  readonly renderFactorySlot?: BtwCardProps['renderFactorySlot']
}

/** Handle de um cartão montado. */
interface Harness {
  readonly container: HTMLElement
  readonly observable: FakeObservable
  readonly props: BtwCardProps
  readonly counts: { cancel: number; hide: number }
  update(next: BtwView): Promise<void>
  unmount(): Promise<void>
}

/**
 * Monta o cartão num jsdom.
 * @param dom - DOM instalado.
 * @param initial - view inicial.
 * @param options - sessão e Factory.
 * @returns o handle do cartão.
 */
async function mountCard(dom: InstalledDom, initial: BtwView, options: MountOptions = {}): Promise<Harness> {
  const observable = createObservable(initial)
  const counts = { cancel: 0, hide: 0 }
  const container = dom.document.createElement('div')
  dom.document.body.append(container)
  const root = reactDomClient.createRoot(container)
  const props: BtwCardProps = {
    sessionId: options.sessionId ?? 'sessao-1',
    useBtw: makeUseBtw(observable),
    cancel: (): void => { counts.cancel += 1 },
    hide: (): void => { counts.hide += 1 },
    t: translate,
    ...(options.renderFactorySlot === undefined ? {} : { renderFactorySlot: options.renderFactorySlot }),
  }
  await act(async () => {
    root.render(createElement(cardModule.BtwCard, props))
  })
  return {
    container,
    observable,
    props,
    counts,
    async update(next: BtwView): Promise<void> {
      await act(async () => { observable.set(next) })
      // O `useDeferredValue` do Markdown re-renderiza numa transição: uma
      // segunda passada drena o valor adiado sem `sleep`.
      await act(async () => {})
    },
    async unmount(): Promise<void> {
      await act(async () => { root.unmount() })
    },
  }
}

/**
 * É um elemento do DOM (não `null`).
 * @param value - candidato.
 * @param label - rótulo da asserção.
 * @returns o elemento.
 */
function required<T extends Element>(value: T | null, label: string): T {
  assert.ok(value !== null, `${label} no DOM`)
  return value
}

/**
 * Procura um elemento pelo `data-testid`.
 * @param container - raiz do cartão.
 * @param testId - id estável.
 * @returns o elemento (ou `null`).
 */
function byTestId(container: HTMLElement, testId: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
}

/**
 * Devolve a raiz `[data-btw-card]`.
 * @param container - raiz do React.
 * @param label - rótulo da asserção.
 * @returns a raiz do cartão.
 */
function cardOf(container: HTMLElement, label = 'cartão'): HTMLElement {
  return required(container.querySelector<HTMLElement>('[data-btw-card]'), label)
}

/**
 * Texto de um elemento pelo `data-testid` (vazio quando ausente).
 * @param container - raiz do cartão.
 * @param testId - id estável.
 * @returns o texto.
 */
function textOf(container: HTMLElement, testId: string): string {
  return byTestId(container, testId)?.textContent ?? ''
}

/**
 * Clica um elemento dentro de `act`.
 * @param element - elemento clicável.
 */
async function click(element: Element): Promise<void> {
  await act(async () => {
    ;(element as HTMLElement).click()
  })
}

/**
 * Despacha um `keydown` dentro de `act`.
 * @param dom - DOM instalado (para o construtor de evento).
 * @param target - alvo do evento.
 * @param init - campos do `KeyboardEvent` (o `isComposing` é forçado no objeto).
 * @returns o evento nativo (para inspecionar `defaultPrevented`).
 */
async function keyDown(
  dom: InstalledDom,
  target: EventTarget,
  init: { readonly key: string; readonly isComposing?: boolean },
): Promise<Event> {
  const event = new KeyboardEvent('keydown', {
    key: init.key,
    bubbles: true,
    cancelable: true,
  })
  if (init.isComposing === true) {
    Object.defineProperty(event, 'isComposing', { value: true, configurable: true })
  }
  await act(async () => {
    target.dispatchEvent(event)
  })
  return event
}

/** Uso de tokens completo (entrada com cache hit). */
const USAGE_FULL: BtwUsage = {
  inputTokens: 40,
  cacheReadTokens: 900,
  cacheWriteTokens: 0,
  outputTokens: 60,
  cacheHitRatio: 900 / 940,
  costUsd: 0.0001,
}

test('C1: visible:false não renderiza nada', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const harness = await mountCard(dom, view({ visible: false }))
  assert.equal(harness.container.querySelector('[data-btw-card]'), null)
  assert.equal(harness.container.innerHTML, '')
  await harness.unmount()
})

test('C2: data-btw-state espelha os 6 estados e data-btw-session', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const harness = await mountCard(dom, view(), { sessionId: 'sessao-2' })
  assert.equal(cardOf(harness.container).getAttribute('data-btw-session'), 'sessao-2')
  for (const state of BTW_STATES) {
    await harness.update(view({ state }))
    assert.equal(cardOf(harness.container).getAttribute('data-btw-state'), state)
  }
  await harness.unmount()
})

test('C3: streaming incremental, raciocínio fechado por padrão e estado aberto preservado', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const reasoning = 'raciocínio inicial'
  const expectedTokens = Math.max(1, Math.ceil(reasoning.length / 4))
  const harness = await mountCard(dom, view({ state: 'streaming', question: 'pergunta?', reasoning, text: '' }))
  assert.equal(textOf(harness.container, 'btw-question'), 'pergunta?')
  assert.equal(cardOf(harness.container).getAttribute('data-btw-state'), 'streaming')

  await harness.update(view({ state: 'streaming', question: 'pergunta?', reasoning, text: 'Primeira' }))
  assert.match(textOf(harness.container, 'btw-answer'), /Primeira/u)

  await harness.update(view({ state: 'streaming', question: 'pergunta?', reasoning, text: 'Primeira resposta' }))
  assert.equal(textOf(harness.container, 'btw-answer'), 'Primeira resposta')

  const reasoningNode = required(byTestId(harness.container, 'btw-reasoning'), 'btw-reasoning')
  assert.equal(reasoningNode.getAttribute('data-open'), 'false')
  const toggle = required(byTestId(harness.container, 'btw-reasoning-toggle'), 'btw-reasoning-toggle')
  assert.equal(toggle.getAttribute('aria-expanded'), 'false')
  assert.match(toggle.textContent ?? '', new RegExp(`~${expectedTokens} tokens`, 'u'))
  assert.match(toggle.textContent ?? '', /Reasoning/u)

  await click(toggle)
  assert.equal(toggle.getAttribute('aria-expanded'), 'true')
  assert.equal(reasoningNode.getAttribute('data-open'), 'true')
  assert.ok((toggle.getAttribute('aria-controls') ?? '') !== '', 'aria-controls aponta para o corpo')
  const bodyId = toggle.getAttribute('aria-controls')
  assert.ok(harness.container.querySelector(`[id="${bodyId}"]`) !== null, 'corpo do raciocínio com o id')

  await harness.update(view({ state: 'streaming', question: 'pergunta?', reasoning, text: 'Primeira resposta maior' }))
  assert.equal(toggle.getAttribute('aria-expanded'), 'true', 'aberto continua aberto entre atualizações')
  await harness.unmount()
})

test('C4: btw-stop só em accepting|streaming e as ações chamam os callbacks 1×', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const harness = await mountCard(dom, view({ state: 'idle' }))
  for (const state of BTW_STATES) {
    await harness.update(view({ state }))
    const stop = byTestId(harness.container, 'btw-stop')
    const active = state === 'accepting' || state === 'streaming'
    assert.equal(stop !== null, active, `btw-stop presente=${String(active)} em ${state}`)
    assert.ok(byTestId(harness.container, 'btw-hide') !== null, `btw-hide sempre presente em ${state}`)
  }
  await harness.update(view({ state: 'streaming' }))
  await click(required(byTestId(harness.container, 'btw-stop'), 'btw-stop'))
  assert.equal(harness.counts.cancel, 1)
  await click(required(byTestId(harness.container, 'btw-hide'), 'btw-hide'))
  assert.equal(harness.counts.hide, 1)
  assert.equal(harness.counts.cancel, 1)
  await harness.unmount()
})

test('C5: Esc com preventDefault, cancel/hide por estado e isComposing/outras teclas ignoradas', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const harness = await mountCard(dom, view({ state: 'streaming' }))
  const card = cardOf(harness.container)

  const escape = await keyDown(dom, card, { key: 'Escape' })
  assert.equal(escape.defaultPrevented, true, 'Esc no cartão tem preventDefault')
  assert.equal(harness.counts.cancel, 1, 'Esc ativo cancela')
  assert.equal(harness.counts.hide, 0)

  await harness.update(view({ state: 'done' }))
  const escapeDone = await keyDown(dom, cardOf(harness.container), { key: 'Escape' })
  assert.equal(escapeDone.defaultPrevented, true)
  assert.equal(harness.counts.hide, 1, 'Esc em done oculta')
  assert.equal(harness.counts.cancel, 1)

  const hidingStates: readonly BtwState[] = ['idle', 'error']
  for (const state of hidingStates) {
    await harness.update(view({ state }))
    await keyDown(dom, cardOf(harness.container), { key: 'Escape' })
  }
  assert.equal(harness.counts.hide, 3, 'Esc em idle/error oculta')

  const beforeCancel = harness.counts.cancel
  const beforeHide = harness.counts.hide
  await harness.update(view({ state: 'streaming' }))
  const composing = await keyDown(dom, cardOf(harness.container), { key: 'Escape', isComposing: true })
  assert.equal(composing.defaultPrevented, false, 'Esc de composição não é consumido')
  const enter = await keyDown(dom, cardOf(harness.container), { key: 'Enter' })
  assert.equal(enter.defaultPrevented, false)
  assert.equal(harness.counts.cancel, beforeCancel)
  assert.equal(harness.counts.hide, beforeHide)
  await harness.unmount()
})

test('C6: degradação por ferramenta e por max-tokens com role=status', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const harness = await mountCard(dom, view({ state: 'degraded', degraded: 'tool-call-attempt' }))
  const tool = required(byTestId(harness.container, 'btw-degraded'), 'btw-degraded')
  assert.equal(tool.getAttribute('role'), 'status')
  assert.equal(tool.textContent, translate('btw.degraded.tool'))

  await harness.update(view({ state: 'degraded', degraded: 'max-tokens' }))
  const maxTokens = required(byTestId(harness.container, 'btw-degraded'), 'btw-degraded')
  assert.equal(maxTokens.getAttribute('role'), 'status')
  assert.equal(maxTokens.textContent, translate('btw.degraded.maxTokens'))
  await harness.unmount()
})

test('C7: erro com role=alert, data-code e texto por código', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const harness = await mountCard(dom, view({ state: 'error', error: { code: 'btw/busy', message: '' } }))
  const busy = required(byTestId(harness.container, 'btw-error'), 'btw-error')
  assert.equal(busy.getAttribute('role'), 'alert')
  assert.equal(busy.getAttribute('data-code'), 'btw/busy')
  assert.equal(busy.textContent, translate('btw.error.busy'))

  const providerMessage = 'o provedor falhou (RATE_LIMIT)'
  await harness.update(view({ state: 'error', error: { code: 'btw/provider', message: providerMessage } }))
  const provider = required(byTestId(harness.container, 'btw-error'), 'btw-error')
  assert.equal(provider.getAttribute('data-code'), 'btw/provider')
  assert.equal(provider.textContent, describeError('btw/provider', providerMessage, translate))

  await harness.update(view({ state: 'error', error: { code: 'desconhecido/x', message: 'x' } }))
  assert.equal(textOf(harness.container, 'btw-error'), translate('btw.error.generic'))
  await harness.unmount()
})

test('C8: helpers de métricas e as 4 variantes do rodapé', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })

  const tokenCases: readonly (readonly [number, string])[] = [
    [999, '999'],
    [1234, '1.2K'],
    [12345, '12K'],
    [1_500_000, '1.5M'],
    [0, '0'],
    [2000, '2K'],
  ]
  for (const [input, expected] of tokenCases) {
    assert.equal(cardModule.compactTokens(input), expected, `compactTokens(${input})`)
  }

  const amountCases: readonly (readonly [number | null | undefined, string | undefined])[] = [
    [null, undefined],
    [undefined, undefined],
    [0, '0'],
    [0.00004, '<0.0001'],
    [0.00061, '0.0006'],
    [0.1534, '0.15'],
    [1.5, '1.50'],
    [-1, undefined],
    [Number.NaN, undefined],
  ]
  for (const [input, expected] of amountCases) {
    assert.equal(cardModule.formatUsdAmount(input), expected, `formatUsdAmount(${String(input)})`)
  }

  const percentCases: readonly (readonly [number | null | undefined, number | undefined])[] = [
    [null, undefined],
    [undefined, undefined],
    [0.9, 90],
    [0.9971, 100],
    [1.2, 100],
    [-0.3, 0],
    [Number.NaN, undefined],
  ]
  for (const [input, expected] of percentCases) {
    assert.equal(cardModule.cachePercent(input), expected, `cachePercent(${String(input)})`)
  }

  const harness = await mountCard(dom, view({ state: 'done', usage: USAGE_FULL }))
  const full = required(byTestId(harness.container, 'btw-usage'), 'btw-usage')
  assert.equal(full.textContent, translate('btw.footer.usage', { in: '940', out: '60', hit: 96, cost: '0.0001' }))
  assert.match(full.getAttribute('title') ?? '', /900/u)
  assert.match(full.getAttribute('title') ?? '', /40/u)

  await harness.update(view({
    state: 'done',
    usage: { ...USAGE_FULL, cacheHitRatio: null, costUsd: 0.1534 },
  }))
  assert.equal(
    textOf(harness.container, 'btw-usage'),
    translate('btw.footer.usageNoCache', { in: '940', out: '60', cost: '0.15' }),
  )

  await harness.update(view({
    state: 'done',
    usage: { ...USAGE_FULL, cacheHitRatio: 0.5, costUsd: null },
  }))
  assert.equal(
    textOf(harness.container, 'btw-usage'),
    translate('btw.footer.usageNoCost', { in: '940', out: '60', hit: 50 }),
  )

  await harness.update(view({ state: 'done', usage: { ...USAGE_FULL, cacheHitRatio: null, costUsd: null } }))
  assert.equal(textOf(harness.container, 'btw-usage'), translate('btw.footer.usageBasic', { in: '940', out: '60' }))

  await harness.update(view({ state: 'done' }))
  assert.equal(byTestId(harness.container, 'btw-usage'), null, 'sem usage não há rodapé')

  await harness.update(view({
    state: 'done',
    cancelled: true,
    usage: { inputTokens: 10, cacheReadTokens: 20, cacheWriteTokens: 30, outputTokens: 5, cacheHitRatio: null, costUsd: null },
  }))
  assert.match(textOf(harness.container, 'btw-usage'), /^60 in/u, 'entrada total inclui cacheRead e cacheWrite')
  assert.ok((harness.container.textContent ?? '').includes(translate('btw.card.cancelled')), 'estado interrompido visível')
  await harness.unmount()
})

test('C9: Markdown só via Factory com texto sanitizado e fallback cru', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const originalError = console.error
  const suppressed: unknown[][] = []
  console.error = (...args: unknown[]): void => { suppressed.push(args) }
  t.after(() => { console.error = originalError })

  const raw = '<script>alert(1)</script>\n\n![x](http://evil/x.png)'
  interface FactoryCall {
    readonly name: string
    readonly props: { readonly text: string; readonly running: boolean }
    readonly options: { readonly fallback?: ReactNode }
  }
  const calls: FactoryCall[] = []
  const stub: NonNullable<BtwCardProps['renderFactorySlot']> = (name, props, options) => {
    calls.push({
      name,
      props: props as { text: string; running: boolean },
      options: options ?? {},
    })
    return createElement('div', { 'data-testid': 'factory-output' }, 'markdown do Factory')
  }
  const harness = await mountCard(dom, view({ state: 'streaming', question: 'q', text: raw }), { renderFactorySlot: stub })
  assert.ok(calls.length >= 1, 'Factory chamada')
  const first = calls[0]
  assert.ok(first !== undefined)
  assert.equal(first.name, 'conversation.chat.reasoning.content')
  assert.equal(first.props.running, true)
  assert.notEqual(first.props.text, raw, 'o Factory recebe o texto sanitizado')
  assert.ok(first.props.text.includes('&lt;script>'), 'HTML cru escapado')
  assert.equal(/(?<!\\)!\[/u.test(first.props.text), false, 'nenhuma imagem viva no texto sanitizado')
  const fallback = first.options.fallback as { props?: { children?: ReactNode } } | undefined
  assert.equal(fallback?.props?.children, raw, 'o fallback do Factory é o texto CRU')

  await harness.update(view({ state: 'done', question: 'q', text: raw }))
  const last = calls[calls.length - 1]
  assert.ok(last !== undefined)
  assert.equal(last.props.running, false, 'running falso em done')
  assert.ok(byTestId(harness.container, 'factory-output') !== null, 'nó do Factory no DOM')
  await harness.unmount()

  // Sem o Factory: texto cru num nó de texto e nenhum elemento perigoso.
  const plain = await mountCard(dom, view({ state: 'done', question: 'q', text: raw }))
  const plainNode = required(plain.container.querySelector<HTMLElement>('.dsh-btw-plain'), '.dsh-btw-plain')
  assert.equal(plainNode.textContent, raw)
  assert.equal(plain.container.querySelectorAll('script,img,iframe').length, 0)
  await plain.unmount()

  // Factory que lança: cai no fallback sem derrubar o cartão.
  const throwing: NonNullable<BtwCardProps['renderFactorySlot']> = () => { throw new Error('Factory caiu') }
  const broken = await mountCard(dom, view({ state: 'done', question: 'q', text: raw }), { renderFactorySlot: throwing })
  assert.ok(cardOf(broken.container) !== null, 'cartão continua montado')
  assert.equal(
    required(broken.container.querySelector<HTMLElement>('.dsh-btw-plain'), '.dsh-btw-plain').textContent,
    raw,
  )
  assert.equal(broken.container.querySelectorAll('script,img,iframe').length, 0)
  await broken.unmount()
})

test('C10: acima de STREAM_MARKDOWN_LIMIT o Factory só é chamado ao concluir', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const calls: string[] = []
  const stub: NonNullable<BtwCardProps['renderFactorySlot']> = (_name, props) => {
    calls.push((props as { text: string }).text)
    return createElement('span', null, 'factory')
  }
  const long = 'a'.repeat(cardModule.STREAM_MARKDOWN_LIMIT + 1)
  const harness = await mountCard(dom, view({ state: 'streaming', question: 'q', text: long }), { renderFactorySlot: stub })
  assert.equal(calls.length, 0, 'durante o stream acima do limite não chama o Factory')
  assert.ok(harness.container.querySelector('.dsh-btw-plain') !== null, 'fallback cru durante o stream')

  await harness.update(view({ state: 'done', question: 'q', text: long }))
  assert.equal(calls.length, 1, 'chama o Factory uma vez ao concluir')
  assert.equal(calls[0]?.length, long.length)
  await harness.unmount()
})

test('C11: a11y e foco (sem role=dialog, sem roubar foco, cessão display:none preserva estado)', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const composer = dom.document.createElement('button')
  composer.textContent = 'compositor'
  dom.document.body.append(composer)
  composer.focus()
  assert.equal(dom.document.activeElement, composer)

  const harness = await mountCard(dom, view({ state: 'streaming', question: 'q', reasoning: 'pensa', text: 'parcial' }))
  assert.equal(dom.document.activeElement, composer, 'montar o cartão não rouba foco')
  await harness.update(view({ state: 'streaming', question: 'q', reasoning: 'pensa mais', text: 'parcial maior' }))
  assert.equal(dom.document.activeElement, composer, 'atualizar o cartão não rouba foco')

  const card = cardOf(harness.container)
  assert.equal(card.getAttribute('role'), 'region')
  assert.equal(harness.container.querySelector('[role="dialog"], [aria-modal="true"]'), null)
  assert.equal(card.hasAttribute('autofocus'), false)
  assert.equal(card.getAttribute('tabindex'), '-1')

  for (const button of harness.container.querySelectorAll('button')) {
    assert.equal(button.getAttribute('type'), 'button', 'todo botão é type=button')
    assert.ok((button.textContent ?? '').trim() !== '', 'todo botão tem nome acessível')
  }
  const answer = required(byTestId(harness.container, 'btw-answer'), 'btw-answer')
  assert.equal(answer.getAttribute('aria-live'), 'polite')
  assert.equal(answer.getAttribute('aria-busy'), 'true')
  await harness.update(view({ state: 'done', question: 'q', text: 'completa' }))
  assert.equal(required(byTestId(harness.container, 'btw-answer'), 'btw-answer').getAttribute('aria-busy'), 'false')

  // Cessão do dock: ancestral display:none mantém o cartão MONTADO.
  await harness.update(view({ state: 'streaming', question: 'q', reasoning: 'pensa', text: 'parcial' }))
  const toggle = required(byTestId(harness.container, 'btw-reasoning-toggle'), 'btw-reasoning-toggle')
  await click(toggle)
  assert.equal(toggle.getAttribute('aria-expanded'), 'true')
  const cardBefore = cardOf(harness.container)
  harness.container.style.display = 'none'
  await harness.update(view({ state: 'streaming', question: 'q', reasoning: 'pensa mais', text: 'parcial maior' }))
  assert.equal(cardOf(harness.container), cardBefore, 'o cartão continua montado sob display:none')
  assert.equal(
    required(byTestId(harness.container, 'btw-reasoning-toggle'), 'btw-reasoning-toggle').getAttribute('aria-expanded'),
    'true',
    'estado aberto do raciocínio preservado na cessão',
  )
  assert.equal(dom.document.activeElement, composer)
  await harness.unmount()
})

test('C12: CARD_CSS usa só tokens --dsw-alias-* e nenhum literal de cor', async () => {
  const styles = await loadClient<StylesModule>('src/client/styles.ts')
  assert.match(styles.CARD_CSS, /--dsw-alias-/u)
  const colorLiteral = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/iu
  assert.equal(colorLiteral.test(styles.CARD_CSS), false, 'sem literais de cor no CSS')
  assert.match(styles.CARD_CSS, /max-height:\s*min\(40vh,\s*420px\)/u)
  assert.match(styles.CARD_CSS, /overscroll-behavior:\s*contain/u)
  assert.match(styles.CARD_CSS, /prefers-reduced-motion/u)
  assert.match(styles.CARD_CSS, /\.dsh-btw-plain/u)
  assert.match(styles.CARD_CSS, /\[data-btw-state='error'\]/u)
  assert.match(styles.CARD_CSS, /\[data-btw-state='degraded'\]/u)
})

test('C13: atualizar só o usage não reprocessa o Markdown (R14)', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  let calls = 0
  const stub: NonNullable<BtwCardProps['renderFactorySlot']> = () => {
    calls += 1
    return createElement('span', null, 'factory')
  }
  const harness = await mountCard(dom, view({ state: 'done', question: 'q', text: 'texto', usage: USAGE_FULL }), { renderFactorySlot: stub })
  const initialCalls = calls
  assert.ok(initialCalls >= 1)

  await harness.update(view({
    state: 'done',
    question: 'q',
    text: 'texto',
    usage: { ...USAGE_FULL, costUsd: 0.5, cacheHitRatio: 0.5 },
  }))
  assert.equal(calls, initialCalls, 'usage não re-renderiza o Markdown')

  await harness.update(view({ state: 'done', question: 'q', text: 'texto maior', usage: USAGE_FULL }))
  assert.ok(calls > initialCalls, 'mudança de texto re-renderiza o Markdown')
  await harness.unmount()
})

test('C14: auto-rolagem cola no fim só quando já estava no fim', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const harness = await mountCard(dom, view({ state: 'streaming', question: 'q', text: 'inicial' }))
  const body = required(harness.container.querySelector<HTMLElement>('.dsh-btw-body'), '.dsh-btw-body')
  let height = 100
  Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => height })
  Object.defineProperty(body, 'clientHeight', { configurable: true, get: () => 60 })
  body.scrollTop = 40
  await act(async () => {
    body.dispatchEvent(new Event('scroll'))
  })

  height = 200
  await harness.update(view({ state: 'streaming', question: 'q', text: 'inicial e mais conteúdo' }))
  assert.equal(body.scrollTop, 200, 'estava no fim ⇒ cola no novo fim')

  body.scrollTop = 0
  await act(async () => {
    body.dispatchEvent(new Event('scroll'))
  })
  height = 300
  await harness.update(view({ state: 'streaming', question: 'q', text: 'inicial e mais conteúdo ainda maior' }))
  assert.equal(body.scrollTop, 0, 'estava no meio ⇒ não força rolagem')
  await harness.unmount()
})
