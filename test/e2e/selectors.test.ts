/**
 * test/e2e/selectors.test.ts — contrato de seletores do E2E (F2-08, offline).
 *
 * Renderiza o markup REAL do plugin (`BtwCard`, `BtwExpandedBody` e
 * `BtwIndicator`, transpilados de `src/client/*.tsx` pelo kit da F2-01) em todos
 * os estados de `data-btw-state` e prova:
 *
 * 1. `PLUGIN_TESTIDS` (a fonte do E2E, `scripts/e2e/lib/btw-sel.mjs`) é IGUAL a
 *    `Object.values(BTW_TEST_IDS) ∪ Object.values(BTW_EXPANDED_TEST_IDS)` —
 *    quem ampliar as constantes da F2-04/F2-05 quebra o selftest;
 * 2. cada item de `PLUGIN_TESTIDS` aparece em pelo menos um render;
 * 3. cada atributo `data-btw-*` de `SEL` aparece em pelo menos um render.
 *
 * Assim o E2E fica amarrado ao markup real (nada de seletor inventado), sem
 * acoplar a CSS Modules (as classes são hasheadas — só `data-*`).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import reactDomClient from 'react-dom/client'

import { en } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'
import type { Banner } from '../../src/client/error-ui.ts'
import { INITIAL_VIEW } from '../../src/client/store.ts'
import type { BtwView } from '../../src/client/store.ts'
import { BTW_STATES } from '../../src/shared/wire.ts'
import type { BtwExchange } from '../../src/shared/wire.ts'
import { PLUGIN_TESTIDS, SEL } from '../../scripts/e2e/lib/btw-sel.mjs'
import { installDom } from '../client/helpers/dom.ts'
import { loadClient } from '../client/helpers/tsx.ts'

/** Forma do módulo `BtwCard.tsx` transpilado. */
interface CardApi {
  BtwCard: (props: Record<string, unknown>) => ReactNode
  BTW_TEST_IDS: Readonly<Record<string, string>>
}

/** Forma do módulo `BtwExpanded.tsx` transpilado. */
interface ExpandedApi {
  BtwExpandedBody: (props: Record<string, unknown>) => ReactNode
  BtwIndicator: (props: Record<string, unknown>) => ReactNode
  createExpandedHub(): unknown
  BTW_EXPANDED_TEST_IDS: Readonly<Record<string, string>>
}

const cardApi = (await loadClient<CardApi>('src/client/BtwCard.tsx')) as CardApi
const expandedApi = (await loadClient<ExpandedApi>('src/client/BtwExpanded.tsx')) as ExpandedApi

/**
 * Tradutor de teste sobre o dicionário inglês.
 * @param key - chave do namespace.
 * @param params - parâmetros do template.
 * @returns o texto localizado.
 */
function translate(key: BtwKey, params: Record<string, unknown> = {}): string {
  const template = en[key]
  return template.replace(/\{(\w+)\}/gu, (match, name: string) =>
    name in params ? String(params[name]) : match)
}

/**
 * Hook seletor falso no formato do slot do DSH (`useBtw`).
 * @param view - snapshot da view.
 * @returns o hook `useBtw` do cartão.
 */
function makeUseBtw(view: BtwView): <T>(select: (current: BtwView) => T) => T {
  const observable = {
    getSnapshot: (): BtwView => view,
    subscribe: (): (() => void) => () => {},
  }
  return function useBtw<T>(select: (current: BtwView) => T): T {
    return select(useSyncExternalStore(observable.subscribe, observable.getSnapshot, observable.getSnapshot))
  }
}

/**
 * Monta um componente React no jsdom e devolve o HTML renderizado.
 * @param element - elemento a montar.
 * @returns o `innerHTML` do container depois do render.
 */
async function renderHtml(element: ReactNode): Promise<string> {
  const dom = installDom()
  try {
    const container = dom.document.getElementById('root')
    assert.ok(container !== null, 'container do jsdom')
    const root = reactDomClient.createRoot(container)
    await act(async () => {
      root.render(element)
    })
    const html = container.innerHTML
    await act(async () => {
      root.unmount()
    })
    return html
  } finally {
    dom.uninstall()
  }
}

/**
 * View de teste para um estado do cartão (com os filhos que o estado renderiza).
 * @param state - estado de `data-btw-state`.
 * @returns a view.
 */
function viewOf(state: BtwView['state']): BtwView {
  const base: BtwView = {
    ...INITIAL_VIEW,
    visible: true,
    state,
    question: 'q',
    text: 'answer',
    reasoning: state === 'idle' ? '' : 'think',
  }
  if (state === 'degraded') return { ...base, degraded: 'tool-call-attempt' }
  if (state === 'error') return { ...base, error: { code: 'btw/provider', message: 'boom' } }
  if (state === 'done') {
    return { ...base, usage: { inputTokens: 40, cacheReadTokens: 900, cacheWriteTokens: 0, outputTokens: 60, cacheHitRatio: 0.96, costUsd: null } }
  }
  return base
}

/**
 * Props-base do cartão (o `renderFactorySlot` fica de fora: o fallback de texto
 * cru já exercita o markup sem acoplar a Factory do DSH).
 * @param view - snapshot da view.
 * @param extra - props específicas do render.
 * @returns as props do cartão.
 */
function cardProps(view: BtwView, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sessionId: 'session-1',
    useBtw: makeUseBtw(view),
    cancel: () => {},
    hide: () => {},
    t: translate,
    useExpanded: (select: (state: { supported: boolean, open: boolean }) => unknown) =>
      select({ supported: true, open: false }),
    expand: () => {},
    ...extra,
  }
}

/** Troca sintética do fio lateral (forma de `BtwExchange`). */
function exchange(n: number): BtwExchange {
  return {
    id: `ex-${n}`,
    question: `q${n}`,
    answer: `a${n}`,
    at: new Date(1_700_000_000_000 + n * 1000).toISOString(),
    openTurn: false,
  }
}

/**
 * HTML do cartão em TODOS os estados, com o botão do expandido presente.
 * @returns o HTML concatenado dos renders.
 */
async function renderAllCardStates(): Promise<string> {
  const parts: string[] = []
  for (const state of BTW_STATES) {
    parts.push(await renderHtml(createElement(cardApi.BtwCard, cardProps(viewOf(state)))))
  }
  return parts.join('\n')
}

/**
 * HTML do cartão com o FIO lateral (F3-03): `btw-thread`, `btw-thread-row`,
 * `btw-older` (6 trocas > 5 visíveis) e `btw-counter`.
 * @returns o HTML renderizado.
 */
async function renderThreadCard(): Promise<string> {
  const view: BtwView = {
    ...INITIAL_VIEW,
    visible: true,
    state: 'done',
    question: '',
    text: '',
    reasoning: '',
    thread: [exchange(1), exchange(2), exchange(3), exchange(4), exchange(5), exchange(6)],
    historyMax: 20,
    focusIndex: 5,
  }
  return renderHtml(createElement(cardApi.BtwCard, cardProps(view)))
}

/**
 * HTML do cartão com a promoção OFERECIDA (F3-05): `btw-promote` e
 * `btw-promote-note`.
 * @returns o HTML renderizado.
 */
async function renderPromoteOffered(): Promise<string> {
  const view: BtwView = {
    ...INITIAL_VIEW,
    visible: true,
    state: 'done',
    question: '',
    text: '',
    reasoning: '',
    thread: [exchange(1)],
    focusIndex: 0,
    promotion: 'available',
  }
  return renderHtml(createElement(cardApi.BtwCard, cardProps(view, {
    promote: () => {},
    openSubagent: () => {},
    usePromote: (select: (snapshot: { states: Record<string, unknown> }) => unknown) => select({ states: {} }),
  })))
}

/**
 * HTML do cartão com a promoção CONCLUÍDA: `btw-promote-note` +
 * `btw-open-subagent`.
 * @returns o HTML renderizado.
 */
async function renderPromoteDone(): Promise<string> {
  const view = { ...viewOf('done'), thread: [exchange(1)], question: '', text: '', focusIndex: 0 }
  return renderHtml(createElement(cardApi.BtwCard, cardProps(view, {
    promote: () => {},
    openSubagent: () => {},
    usePromote: (select: (snapshot: { states: Record<string, unknown> }) => unknown) =>
      select({ states: { 'ex-1': { kind: 'done', childId: 'child-1', name: 'sub' } } }),
  })))
}

/**
 * HTML do cartão com a promoção em ERRO repetível: `btw-promote-retry` +
 * `btw-promote-note` (a razão `capacity-reached` é retryable e não esconde o
 * botão).
 * @returns o HTML renderizado.
 */
async function renderPromoteRetry(): Promise<string> {
  const view: BtwView = {
    ...INITIAL_VIEW,
    visible: true,
    state: 'done',
    question: '',
    text: '',
    reasoning: '',
    thread: [exchange(1)],
    focusIndex: 0,
    promotion: 'available',
  }
  return renderHtml(createElement(cardApi.BtwCard, cardProps(view, {
    promote: () => {},
    usePromote: (select: (snapshot: { states: Record<string, unknown> }) => unknown) =>
      select({ states: { 'ex-1': { kind: 'error', reason: 'capacity-reached', retryable: true } } }),
  })))
}

/**
 * HTML do cartão com o BANNER de resiliência da F4-03 (`btw-banner`): estado de
 * espera `retrying` com `data-btw-substate` e o tom do banner.
 * @returns o HTML renderizado.
 */
async function renderBanner(): Promise<string> {
  const banner: Banner = {
    tone: 'warn',
    messageKey: 'btw.status.retrying',
    params: { n: 1, max: 3 },
    showRetry: false,
    substate: 'retrying',
  }
  const view: BtwView = { ...viewOf('streaming'), substate: 'retrying', banner }
  return renderHtml(createElement(cardApi.BtwCard, cardProps(view)))
}

/**
 * HTML do cartão com ERRO `retryable` e a ação de reenviar (`btw-retry` da
 * F4-03): o botão só existe com `props.retry`.
 * @returns o HTML renderizado.
 */
async function renderErrorRetry(): Promise<string> {
  const view: BtwView = {
    ...viewOf('error'),
    error: { code: 'btw/provider', message: 'boom', retryable: true },
  }
  return renderHtml(createElement(cardApi.BtwCard, cardProps(view, { retry: () => {} })))
}

/**
 * HTML do corpo expandido (`[data-btw-expanded]` + filhos do contrato).
 * @returns o HTML renderizado.
 */
async function renderExpandedBody(): Promise<string> {
  const view = viewOf('done')
  const hub = expandedApi.createExpandedHub()
  const store = { view: { getSnapshot: (): BtwView => view, subscribe: (): (() => void) => () => {} }, cancel: () => {} }
  return renderHtml(createElement(expandedApi.BtwExpandedBody, {
    storeOf: () => store,
    hub,
    useTabInfo: () => ({
      tab: {
        id: 'dsh-btw-sidecar',
        navigation: { params: { sessionId: 'session-1' } },
        actions: { close: () => {} },
      },
    }),
    t: translate,
  }))
}

/**
 * HTML do indicador "BTW em andamento…" (cartão oculto + streaming).
 * @returns o HTML renderizado.
 */
async function renderIndicator(): Promise<string> {
  const view: BtwView = { ...INITIAL_VIEW, visible: false, state: 'streaming', question: 'q', text: 'partial', reasoning: '' }
  return renderHtml(createElement(expandedApi.BtwIndicator, {
    sessionId: 'session-1',
    useBtw: makeUseBtw(view),
    reopen: () => {},
    t: translate,
  }))
}

/**
 * Atributos presentes no HTML (nome → presença), tanto `data-*` quanto
 * `data-testid`.
 * @param html - HTML renderizado.
 * @returns os nomes dos atributos encontrados.
 */
function attributeNames(html: string): Set<string> {
  const names = new Set<string>()
  const pattern = /\b(data-[a-z0-9-]+)=/gu
  let match
  while ((match = pattern.exec(html)) !== null) names.add(match[1] as string)
  return names
}

/**
 * Valores de `data-testid` presentes no HTML.
 * @param html - HTML renderizado.
 * @returns os valores encontrados.
 */
function testIds(html: string): Set<string> {
  const values = new Set<string>()
  const pattern = /\bdata-testid="([^"]+)"/gu
  let match
  while ((match = pattern.exec(html)) !== null) values.add(match[1] as string)
  return values
}

test('PLUGIN_TESTIDS = BTW_TEST_IDS ∪ BTW_EXPANDED_TEST_IDS (sem duplicatas)', () => {
  const union = [
    ...Object.values(cardApi.BTW_TEST_IDS),
    ...Object.values(expandedApi.BTW_EXPANDED_TEST_IDS),
  ].sort()
  assert.deepEqual([...PLUGIN_TESTIDS].sort(), union, 'ampliou as constantes da F2-04/F2-05? atualize PLUGIN_TESTIDS')
  assert.equal(new Set(PLUGIN_TESTIDS).size, PLUGIN_TESTIDS.length, 'PLUGIN_TESTIDS sem duplicatas')
  for (const id of PLUGIN_TESTIDS) assert.match(id, /^btw-[a-z-]+$/u, `id estável: ${id}`)
})

test('cada data-testid do plugin aparece em pelo menos um render', async () => {
  const html = [
    await renderAllCardStates(),
    await renderThreadCard(),
    await renderPromoteOffered(),
    await renderPromoteDone(),
    await renderPromoteRetry(),
    await renderBanner(),
    await renderErrorRetry(),
    await renderExpandedBody(),
    await renderIndicator(),
  ].join('\n')
  const rendered = testIds(html)
  for (const id of PLUGIN_TESTIDS) assert.ok(rendered.has(id), `data-testid ausente nos renders: ${id}`)
})

test('cada data-btw-* de SEL aparece em pelo menos um render', async () => {
  const html = [
    await renderAllCardStates(),
    await renderThreadCard(),
    await renderPromoteOffered(),
    await renderBanner(),
    await renderErrorRetry(),
    await renderExpandedBody(),
    await renderIndicator(),
  ].join('\n')
  const rendered = attributeNames(html)
  /** @type {string[]} */
  const expected = []
  for (const value of Object.values(SEL)) {
    const selector = typeof value === 'function'
      ? String(value === SEL.cardState ? SEL.cardState('done') : SEL.tid('btw-answer'))
      : String(value)
    for (const token of selector.match(/data-btw-[a-z0-9-]+/gu) ?? []) expected.push(token)
  }
  assert.ok(expected.length >= 3, 'SEL deve expor os atributos do contrato')
  for (const token of new Set(expected)) {
    assert.ok(rendered.has(token), `atributo do SEL não renderizado pelo plugin: ${token}`)
  }
})
