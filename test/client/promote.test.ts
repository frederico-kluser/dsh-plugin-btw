/**
 * Suíte da promoção `f` do cartão — **F3-05, PASSO 5** (17 casos nomeados).
 *
 * Duas fatias:
 * - **controlador puro** (`src/client/promote-ui.ts`): idempotência, tabela
 *   `BtwPromoteReason → chave i18n/retryable/hidesButton` e `continuableAddress`;
 * - **cartão REAL em jsdom** (store verdadeira + `FakeBtwRemote` espião): `f`,
 *   botão, avisos persistentes (aprovações/entrega/snapshot), estados,
 *   destaque da degradação por tool-call, "Abrir subagente" e erros.
 *
 * O caso 6/7 usa a montagem REAL (`mountBtw` + `ctx` falso) para provar que a
 * ação chama `uiWorkspace.openSession` com o endereço `continuable` exato — e
 * que a ação some quando o serviço de navegação não está composto.
 *
 * Sem `sleep`/timers reais: `FakeBtwRemote` + microtasks (a promoção não tem
 * timers) e jsdom instalado/desinstalado por teste.
 */

import { test } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { BtwStores } from '../../src/client/store.ts'
import type { BtwObservable, BtwRemoteResult, BtwView, ThreadedBtwStore } from '../../src/client/store.ts'
import { en, pt, zh } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'
import {
  EMPTY_PROMOTE_SNAPSHOT,
  canPromote,
  continuableAddress,
  createPromoteController,
  describePromoteError,
} from '../../src/client/promote-ui.ts'
import type { PromoteController, PromoteSnapshot } from '../../src/client/promote-ui.ts'
import { BTW_PROMOTE_REASONS } from '../../src/shared/errors.ts'
import type { BtwExchange, BtwPromoteReceipt, BtwStatus } from '../../src/shared/wire.ts'
import type { BtwCardProps } from '../../src/client/BtwCard.tsx'
import { FakeBtwRemote, flushMicrotasks } from './helpers/fake-remote.ts'
import { createFakeCtx } from './helpers/fake-ctx.ts'
import { installDom } from './helpers/dom.ts'
import type { InstalledDom } from './helpers/dom.ts'
import { loadClient } from './helpers/tsx.ts'

/** Forma do módulo do cartão carregado da árvore transpilada. */
interface CardModule {
  readonly BtwCard: (props: BtwCardProps) => ReactNode
  readonly BTW_TEST_IDS: Readonly<Record<string, string>>
}

/** Módulo do react-dom carregado DEPOIS do jsdom (o React lê `canUseDOM` no import). */
let reactDomModule: Promise<typeof import('react-dom/client')> | undefined

/**
 * Carrega `react-dom/client` com o jsdom já instalado (o mesmo cuidado da
 * F3-03: importado no topo, o React veria `canUseDOM=false`).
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

/**
 * Liga uma fonte observável ao formato de hook seletor que o slot sintetiza
 * (`useSyncExternalStore` sobre o snapshot estável da fonte).
 * @param observable - fonte observável (store ou snapshot da promoção).
 * @returns o hook seletor.
 */
function bindHook<T>(observable: BtwObservable<T>): <S>(select: (value: T) => S) => S {
  return function useBound<S>(select: (value: T) => S): S {
    const snapshot = useSyncExternalStore(observable.subscribe, observable.getSnapshot, observable.getSnapshot)
    return select(snapshot)
  }
}

/** Executa um passo dentro de `act` (o cartão re-renderiza no mesmo tick). */
async function run(body: () => void | Promise<void>): Promise<void> {
  await act(async () => { await body() })
}

/** Status de um perfil com promoção (ou sem), entrega configurável. */
function statusOf(options: {
  readonly promotion?: 'available' | 'unavailable'
  readonly delivery?: 'parent' | 'caller'
} = {}): BtwStatus {
  return {
    enabled: true,
    compat: 'ok',
    busy: false,
    persistence: 'memory',
    promotion: options.promotion ?? 'available',
    history: { max: 20 },
    promotionDelivery: options.delivery ?? 'parent',
  }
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

/** Remote falso com espião do `promote`, `status` e `list` configuráveis. */
class PromoteRemote extends FakeBtwRemote {
  readonly promoteCalls: { readonly sessionId: string; readonly exchangeId: string }[] = []
  readonly statusCalls: string[] = []
  readonly listCalls: string[] = []
  statusValue: BtwStatus = statusOf()
  listValue: readonly BtwExchange[] = []
  /** Próxima promoção controlada (promessa manual); consumida na 1.ª chamada. */
  nextPromote: Promise<BtwRemoteResult<BtwPromoteReceipt>> | undefined

  override status(sessionId: string): Promise<BtwRemoteResult<BtwStatus>> {
    this.statusCalls.push(sessionId)
    return Promise.resolve({ ok: true, value: this.statusValue })
  }

  override list(sessionId: string): Promise<BtwRemoteResult<BtwExchange[]>> {
    this.listCalls.push(sessionId)
    return Promise.resolve({ ok: true, value: [...this.listValue] })
  }

  override promote(sessionId: string, exchangeId: string): Promise<BtwRemoteResult<BtwPromoteReceipt>> {
    this.promoteCalls.push({ sessionId, exchangeId })
    const next = this.nextPromote
    this.nextPromote = undefined
    if (next !== undefined) return next
    const success: BtwRemoteResult<BtwPromoteReceipt> = {
      ok: true,
      value: { childId: `child-${exchangeId}`, name: `btw: ${exchangeId}` },
    }
    return Promise.resolve(success)
  }

  /**
   * Enfileira uma falha para a próxima promoção (RemoteError com `details`).
   * @param error - código/mensagem/detalhes do fio (padrão `btw/busy`).
   */
  failNext(error: {
    readonly code?: string
    readonly message?: string
    readonly details?: { readonly retryable?: boolean; readonly reason?: string }
  } = {}): void {
    const failure: BtwRemoteResult<BtwPromoteReceipt> = {
      ok: false,
      error: {
        code: error.code ?? 'btw/busy',
        message: error.message ?? 'falhou',
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    }
    this.nextPromote = Promise.resolve(failure)
  }
}

/** Cria a raiz de stores com ids determinísticos. */
function createStores(remote: PromoteRemote): BtwStores {
  let counter = 0
  return new BtwStores({
    remote,
    newId: () => {
      counter += 1
      return `req-${counter}`
    },
    t: translate,
    ackTimeoutMs: 15_000,
  })
}

/** Opções da semeadura de um teste de cartão. */
interface SeedOptions {
  readonly exchanges?: readonly BtwExchange[]
  readonly promotion?: 'available' | 'unavailable'
  readonly delivery?: 'parent' | 'caller'
  /** Pergunta lateral em *streaming* (linha ao vivo) montada antes do cartão. */
  readonly ask?: string
}

/** Hidrata a store do Host (status + list) e reabre o cartão. */
async function seed(remote: PromoteRemote, store: ThreadedBtwStore, options: SeedOptions = {}): Promise<void> {
  remote.listValue = options.exchanges ?? []
  remote.statusValue = statusOf({
    ...(options.promotion === undefined ? {} : { promotion: options.promotion }),
    ...(options.delivery === undefined ? {} : { delivery: options.delivery }),
  })
  await store.hydrate()
  store.reopen()
  if (options.ask !== undefined) {
    await store.ask(options.ask)
    await flushMicrotasks()
  }
}

/** Harness do cartão montado no jsdom sobre uma store REAL e o controlador. */
interface CardHarness {
  /** Controlador da promoção usado pelo cartão (para provar idempotência). */
  readonly controller: PromoteController
  /** Raiz `[data-btw-card]` (ou `null` quando oculto). */
  card(): HTMLElement | null
  /** Primeiro elemento que casa com o seletor. */
  q<T extends HTMLElement = HTMLElement>(selector: string): T | null
  /** Todos os elementos que casam com o seletor. */
  qa<T extends HTMLElement = HTMLElement>(selector: string): T[]
  /** `textContent` do primeiro elemento do seletor (vazio quando ausente). */
  text(selector: string): string
  /** Botão `btw-promote` (ou `null`). */
  promoteButton(): HTMLButtonElement | null
  /** Botão `btw-promote-retry` (ou `null`). */
  retryButton(): HTMLButtonElement | null
  /** Texto do bloco `btw-promote-note` (vazio quando ausente). */
  note(): string
  /** Texto da região viva `btw-live`. */
  live(): string
  /** `data-btw-promote` da raiz do cartão. */
  promoteState(): string | null
  /** Linhas da *thread* com o `exchangeId`. */
  rows(): HTMLElement[]
  /** Despacha um `keydown` no cartão (ou no alvo indicado). */
  press(init: { readonly key: string }, target?: EventTarget | null): Promise<Event>
  /** Clica um elemento dentro de `act`. */
  click(target: EventTarget): Promise<void>
  /** Dois cliques síncronos dentro do MESMO `act` (duplo clique). */
  clickTwice(target: EventTarget): Promise<void>
  /** Desmonta a raiz React. */
  unmount(): Promise<void>
}

/** Cria o hook seletor da promoção para o cartão. */
function promoteHookOf(controller: PromoteController): <T>(select: (snapshot: PromoteSnapshot) => T) => T {
  const observable: BtwObservable<PromoteSnapshot> = {
    getSnapshot: () => controller.snapshot(),
    subscribe: (listener: () => void) => controller.subscribe(listener),
  }
  return bindHook(observable)
}

/**
 * Monta o cartão REAL sobre uma store REAL e um controlador ligado ao Remote
 * espião (o mesmo arranjo que o `mount.ts` faz por sessão).
 * @param dom - jsdom instalado.
 * @param remote - Remote falso espião.
 * @param store - store da sessão (já semeada/reaberta).
 * @param overrides - props extras do cartão (ex.: `session`).
 * @returns o handle do cartão.
 */
async function mountCard(
  dom: InstalledDom,
  remote: PromoteRemote,
  store: ThreadedBtwStore,
  overrides: Partial<BtwCardProps> = {},
): Promise<CardHarness> {
  const card = await loadClient<CardModule>('src/client/BtwCard.tsx')
  const { createRoot } = await loadReactDom()
  const controller = createPromoteController({
    call: (exchangeId: string) => remote.promote(store.sessionId, exchangeId),
    refreshStatus: () => store.hydrate(),
  })
  const container = dom.document.createElement('div')
  dom.document.body.append(container)
  const root = createRoot(container)
  const props: BtwCardProps = {
    sessionId: store.sessionId,
    useBtw: bindHook(store.view),
    usePromote: promoteHookOf(controller),
    t: translate,
    cancel: (): void => {},
    hide: (): void => {},
    promote: (exchangeId: string): void => { void controller.promote(exchangeId) },
    ...overrides,
  }
  await act(async () => { root.render(createElement(card.BtwCard, props)) })
  const q = <T extends HTMLElement = HTMLElement>(selector: string): T | null => container.querySelector<T>(selector)
  return {
    controller,
    card(): HTMLElement | null {
      return container.querySelector<HTMLElement>('[data-btw-card]')
    },
    q,
    qa<T extends HTMLElement = HTMLElement>(selector: string): T[] {
      return [...container.querySelectorAll<T>(selector)]
    },
    text(selector: string): string {
      return container.querySelector<HTMLElement>(selector)?.textContent ?? ''
    },
    promoteButton(): HTMLButtonElement | null {
      return q<HTMLButtonElement>('[data-testid="btw-promote"]')
    },
    retryButton(): HTMLButtonElement | null {
      return q<HTMLButtonElement>('[data-testid="btw-promote-retry"]')
    },
    note(): string {
      return container.querySelector<HTMLElement>('[data-testid="btw-promote-note"]')?.textContent ?? ''
    },
    live(): string {
      return container.querySelector<HTMLElement>('[data-testid="btw-live"]')?.textContent ?? ''
    },
    promoteState(): string | null {
      return container.querySelector<HTMLElement>('[data-btw-card]')?.getAttribute('data-btw-promote') ?? null
    },
    rows(): HTMLElement[] {
      return [...container.querySelectorAll<HTMLElement>('[data-testid="btw-thread-row"]')]
    },
    async press(init: { readonly key: string }, target?: EventTarget | null): Promise<Event> {
      const rootElement = container.querySelector<HTMLElement>('[data-btw-card]')
      assert.ok(rootElement !== null, 'o cartão precisa estar visível para o keydown')
      const event = new KeyboardEvent('keydown', { key: init.key, bubbles: true, cancelable: true })
      await act(async () => {
        ;(target ?? rootElement).dispatchEvent(event)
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
    async clickTwice(target: EventTarget): Promise<void> {
      await act(async () => {
        ;(target as HTMLElement).click()
        ;(target as HTMLElement).click()
        await flushMicrotasks()
      })
    },
    async unmount(): Promise<void> {
      await act(async () => { root.unmount() })
    },
  }
}

/** Cenário montado num jsdom já instalado (permite mais de um por teste). */
interface CardScenario {
  readonly remote: PromoteRemote
  readonly stores: BtwStores
  readonly store: ThreadedBtwStore
  readonly harness: CardHarness
  /** Desmonta o cartão e descarta as stores (o DOM continua de pé). */
  cleanup(): Promise<void>
}

/**
 * Semeia uma store e monta o cartão num jsdom já instalado.
 * @param dom - jsdom instalado (o dono o desinstala ao fim).
 * @param options - trocas semeadas, promoção/entrega e pergunta ao vivo.
 * @returns o cenário (Remote, stores, cartão e cleanup sem tocar no DOM).
 */
async function buildScenario(
  dom: InstalledDom,
  options: SeedOptions & { readonly session?: BtwCardProps['session'] } = {},
): Promise<CardScenario> {
  const remote = new PromoteRemote()
  const stores = createStores(remote)
  const store = stores.of('A')
  await seed(remote, store, options)
  const harness = await mountCard(dom, remote, store, options.session === undefined ? {} : { session: options.session })
  return {
    remote,
    stores,
    store,
    harness,
    async cleanup(): Promise<void> {
      await harness.unmount()
      stores.disposeAll()
    },
  }
}

/**
 * Sobe jsdom + store semeada + cartão montado, com cleanup automático.
 * @param t - contexto do teste (registra o `after` de limpeza).
 * @param options - trocas semeadas, promoção/entrega e pergunta ao vivo.
 * @returns o Remote espião, as stores, o harness e o jsdom dono.
 */
async function setupCard(
  t: TestContext,
  options: SeedOptions & { readonly session?: BtwCardProps['session'] } = {},
): Promise<CardScenario & { readonly dom: InstalledDom }> {
  const dom = installDom()
  const scenario = await buildScenario(dom, options)
  t.after(async () => {
    await scenario.cleanup()
    dom.uninstall()
  })
  return { ...scenario, dom }
}

// ────────────────────────────────────────────────────────────────────────────
// 1–5: atalho/botão, disponibilidade e idempotência
// ────────────────────────────────────────────────────────────────────────────

test('f promotes the focused finished exchange once', async (t) => {
  const { remote, harness } = await setupCard(t, { exchanges: exchanges(2) })
  assert.equal(harness.promoteButton()?.getAttribute('aria-keyshortcuts'), 'f')
  const event = await harness.press({ key: 'f' })
  assert.equal(event.defaultPrevented, true, 'f é atalho local do cartão')
  await run(flushMicrotasks)
  assert.deepEqual(remote.promoteCalls, [{ sessionId: 'A', exchangeId: 'e2' }], 'a troca em foco é a mais nova')
  assert.equal(harness.promoteState(), 'done')
  assert.ok(harness.note().includes(translate('btw.promote.created', { name: 'btw: e2' })))
})

test('the button and the f key are absent when status.promotion is unavailable', async (t) => {
  const { remote, harness } = await setupCard(t, { exchanges: exchanges(1), promotion: 'unavailable' })
  assert.equal(harness.promoteButton(), null, 'sem promoção não há botão')
  await harness.press({ key: 'f' })
  await run(flushMicrotasks)
  assert.deepEqual(remote.promoteCalls, [], 'a tecla f não chama o Remote promote')
  assert.equal(harness.promoteState(), 'idle')
})

test('the button is hidden in sub-agent sessions', async (t) => {
  const { remote, harness } = await setupCard(t, {
    exchanges: exchanges(1),
    session: { subagent: { address: { parentSessionId: 'A', childSessionId: 'B', mode: 'continuable' } } },
  })
  assert.equal(harness.promoteButton(), null, 'sessão de subagente não promove')
  await harness.press({ key: 'f' })
  assert.deepEqual(remote.promoteCalls, [])
})

test('promote is not offered while the exchange is still streaming', async (t) => {
  const { remote, harness } = await setupCard(t, { ask: 'pergunta em voo' })
  assert.equal(harness.rows().length, 1, 'a linha ao vivo está na thread')
  assert.equal(harness.promoteButton(), null, 'troca ao vivo (não concluída) não promove')
  await harness.press({ key: 'f' })
  assert.deepEqual(remote.promoteCalls, [])
})

test('double click and f f share one in-flight promote per exchange', async (t) => {
  const { remote, harness } = await setupCard(t, { exchanges: exchanges(2) })
  let resolvePromote: (result: BtwRemoteResult<BtwPromoteReceipt>) => void = () => {}
  remote.nextPromote = new Promise<BtwRemoteResult<BtwPromoteReceipt>>((resolve) => { resolvePromote = resolve })

  const button = harness.promoteButton()
  assert.ok(button !== null)
  await harness.clickTwice(button)
  await harness.press({ key: 'f' })
  await harness.press({ key: 'f' })
  // A MESMA chamada em voo é compartilhada (idempotência no controlador).
  const first = harness.controller.promote('e2')
  const second = harness.controller.promote('e2')
  assert.equal(first, second, 'promoting devolve a mesma promessa')
  await run(flushMicrotasks)
  assert.equal(remote.promoteCalls.length, 1, 'uma única chamada ao Host por troca')
  assert.equal(harness.promoteState(), 'promoting')
  assert.equal(harness.promoteButton()?.disabled, true, 'promovendo desabilita o botão')

  resolvePromote({ ok: true, value: { childId: 'child-e2', name: 'btw: e2' } })
  await run(flushMicrotasks)
  assert.equal(remote.promoteCalls.length, 1, 'o resolução não dispara outra chamada')
  assert.equal(harness.promoteState(), 'done')
})

// ────────────────────────────────────────────────────────────────────────────
// 6–7: recibo e "Abrir subagente" pela montagem REAL (uiWorkspace)
// ────────────────────────────────────────────────────────────────────────────

/** Face injetada pelo slot (subconjunto da face do `mount.ts` usado aqui). */
interface FaceLike {
  readonly hooks: {
    readonly btw: BtwObservable<BtwView>
    readonly promote?: BtwObservable<PromoteSnapshot>
  }
  reopen(): void
  promote?: (exchangeId: string) => void
  openSubagent?: (parentSessionId: string, childId: string) => void
}

/** Cartão montado a partir da face REAL do `mountBtw`. */
interface FaceCardSetup {
  readonly face: FaceLike
  readonly harness: CardHarness
  /** Endereços entregues ao `uiWorkspace.openSession` falso. */
  readonly opened: unknown[]
}

/**
 * Sobe o plugin inteiro com o `ctx` falso (`mountBtw`), promove pela face REAL
 * e monta o cartão com as props que o slot entregaria.
 * @param t - contexto do teste (cleanup).
 * @param options - serviço de navegação e trocas do `list`.
 * @returns a face, o cartão e os endereços abertos.
 */
async function setupFaceCard(
  t: TestContext,
  options: { readonly uiWorkspace?: boolean; readonly exchanges?: readonly BtwExchange[] } = {},
): Promise<FaceCardSetup> {
  const dom = installDom()
  const fake = createFakeCtx({ list: { ids: ['s1'], phase: 'ready' } })
  const opened: unknown[] = []
  if (options.uiWorkspace !== false) {
    fake.provide('uiWorkspace', {
      openSession(target: unknown): void {
        opened.push(target)
      },
    })
  }
  const remote = fake.remote
  const statusResult: BtwRemoteResult<BtwStatus> = { ok: true, value: statusOf({ delivery: 'parent' }) }
  const listResult: BtwRemoteResult<BtwExchange[]> = { ok: true, value: [...(options.exchanges ?? [])] }
  const receipt: BtwRemoteResult<BtwPromoteReceipt> = {
    ok: true,
    value: { childId: 'child-e1', name: 'btw: fix the lint' },
  }
  remote.status = (): Promise<BtwRemoteResult<BtwStatus>> => Promise.resolve(statusResult)
  remote.list = (): Promise<BtwRemoteResult<BtwExchange[]>> => Promise.resolve(listResult)
  remote.promote = (): Promise<BtwRemoteResult<BtwPromoteReceipt>> => Promise.resolve(receipt)

  const { mountBtw } = await loadClient<{
    mountBtw: (ctx: unknown, contribution: unknown, options?: unknown) => Promise<() => Promise<void>>
  }>('src/client/mount.ts')
  const dispose = await mountBtw(fake.ctx, { package: 'dsh-btw-sidecar' }, {})
  const registration = fake.slots.registrations[0]
  assert.ok(registration !== undefined, 'slot do dock registrado')
  const inject = registration.options['inject'] as (sessionId: string) => FaceLike
  const face = inject('s1')
  await act(async () => {
    face.reopen()
    await flushMicrotasks()
  })

  const card = await loadClient<CardModule>('src/client/BtwCard.tsx')
  const { createRoot } = await loadReactDom()
  const container = dom.document.createElement('div')
  dom.document.body.append(container)
  const root = createRoot(container)
  const props: BtwCardProps = {
    sessionId: 's1',
    useBtw: bindHook(face.hooks.btw),
    ...(face.hooks.promote === undefined ? {} : { usePromote: bindHook(face.hooks.promote) }),
    ...(face.promote === undefined ? {} : { promote: face.promote }),
    ...(face.openSubagent === undefined ? {} : { openSubagent: face.openSubagent }),
    t: translate,
    cancel: (): void => {},
    hide: (): void => {},
  }
  await act(async () => { root.render(createElement(card.BtwCard, props)) })
  const q = <T extends HTMLElement = HTMLElement>(selector: string): T | null => container.querySelector<T>(selector)
  const unusedReceipt: BtwRemoteResult<BtwPromoteReceipt> = { ok: true, value: { childId: 'unused', name: 'unused' } }
  const harness: CardHarness = {
    controller: createPromoteController({
      call: () => Promise.resolve(unusedReceipt),
      refreshStatus: () => Promise.resolve(),
    }),
    card: () => container.querySelector<HTMLElement>('[data-btw-card]'),
    q,
    qa: <T extends HTMLElement = HTMLElement>(selector: string): T[] => [...container.querySelectorAll<T>(selector)],
    text: (selector: string) => container.querySelector<HTMLElement>(selector)?.textContent ?? '',
    promoteButton: () => q<HTMLButtonElement>('[data-testid="btw-promote"]'),
    retryButton: () => q<HTMLButtonElement>('[data-testid="btw-promote-retry"]'),
    note: () => container.querySelector<HTMLElement>('[data-testid="btw-promote-note"]')?.textContent ?? '',
    live: () => container.querySelector<HTMLElement>('[data-testid="btw-live"]')?.textContent ?? '',
    promoteState: () => container.querySelector<HTMLElement>('[data-btw-card]')?.getAttribute('data-btw-promote') ?? null,
    rows: () => [...container.querySelectorAll<HTMLElement>('[data-testid="btw-thread-row"]')],
    async press(init, target) {
      const rootElement = container.querySelector<HTMLElement>('[data-btw-card]')
      assert.ok(rootElement !== null, 'cartão visível')
      const event = new KeyboardEvent('keydown', { key: init.key, bubbles: true, cancelable: true })
      await act(async () => {
        ;(target ?? rootElement).dispatchEvent(event)
        await flushMicrotasks()
      })
      return event
    },
    async click(target) {
      await act(async () => {
        ;(target as HTMLElement).click()
        await flushMicrotasks()
      })
    },
    async clickTwice(target) {
      await act(async () => {
        ;(target as HTMLElement).click()
        ;(target as HTMLElement).click()
        await flushMicrotasks()
      })
    },
    async unmount() {
      await act(async () => { root.unmount() })
    },
  }
  t.after(async () => {
    await harness.unmount()
    await dispose()
    fake.restore()
    dom.uninstall()
  })
  return { face, harness, opened }
}

test('success shows the sub-agent name and an open action that calls uiWorkspace.openSession with the exact continuable address', async (t) => {
  const { face, harness, opened } = await setupFaceCard(t, { exchanges: [exchangeOf('e1', atOf(1))] })
  assert.equal(typeof face.openSubagent, 'function', 'a face entrega a navegação (uiWorkspace presente)')
  const button = harness.promoteButton()
  assert.ok(button !== null)
  await harness.click(button)
  assert.equal(harness.promoteState(), 'done')
  assert.ok(harness.note().includes(translate('btw.promote.created', { name: 'btw: fix the lint' })))
  const open = harness.q<HTMLButtonElement>('[data-testid="btw-open-subagent"]')
  assert.ok(open !== null, 'a ação "Abrir subagente" aparece no recibo')
  assert.equal(open.textContent, translate('btw.promote.open'))
  await harness.click(open)
  assert.deepEqual(opened, [{ parentSessionId: 's1', childSessionId: 'child-e1', mode: 'continuable' }])
})

test('the open action is hidden when uiWorkspace is not available', async (t) => {
  const { face, harness, opened } = await setupFaceCard(t, {
    uiWorkspace: false,
    exchanges: [exchangeOf('e1', atOf(1))],
  })
  assert.equal(face.openSubagent, undefined, 'sem uiWorkspace a face degrada a ação')
  const button = harness.promoteButton()
  assert.ok(button !== null)
  await harness.click(button)
  assert.equal(harness.promoteState(), 'done')
  assert.ok(harness.note().includes('btw: fix the lint'), 'o recibo continua visível')
  assert.equal(harness.q('[data-testid="btw-open-subagent"]'), null, 'a ação não é renderizada')
  assert.deepEqual(opened, [])
})

// ────────────────────────────────────────────────────────────────────────────
// 8–11: avisos persistentes e destaque
// ────────────────────────────────────────────────────────────────────────────

test('the approvals warning is always visible with the button', async (t) => {
  const { store, harness } = await setupCard(t, { exchanges: exchanges(2) })
  const warning = translate('btw.promote.warning')
  assert.ok(harness.note().includes(warning), 'aviso de aprovações junto do botão')
  assert.equal(harness.promoteButton() !== null, true)
  // Sem pai rodando não há nota de snapshot (a nota é condicional).
  assert.equal(harness.note().includes(translate('btw.promote.snapshot')), false)
  // Navegar para outra troca mantém o aviso (ele acompanha o botão).
  await run(() => { store.focusAt(0) })
  assert.ok(harness.note().includes(warning), 'o aviso continua após trocar a troca em foco')
  assert.equal(harness.promoteButton() !== null, true)
})

test('delivery parent shows the parent-wakes note and caller shows the caller-result note', async (t) => {
  const { remote, store, harness } = await setupCard(t, { exchanges: exchanges(1), delivery: 'parent' })
  assert.ok(harness.note().includes(translate('btw.promote.parentWakes')))
  assert.equal(harness.note().includes(translate('btw.promote.callerResult')), false)
  // O Host publica `promotionDelivery` no status; a hidratação troca a nota.
  remote.statusValue = statusOf({ delivery: 'caller' })
  await run(() => store.hydrate())
  assert.ok(harness.note().includes(translate('btw.promote.callerResult')))
  assert.equal(harness.note().includes(translate('btw.promote.parentWakes')), false)
})

test('a running parent adds the snapshot note', async (t) => {
  const { harness } = await setupCard(t, { exchanges: exchanges(1), session: { running: true } })
  assert.ok(harness.note().includes(translate('btw.promote.snapshot')))
})

test('tool-call-attempt exchanges emphasise the promote button', async (t) => {
  const { store, harness } = await setupCard(t, {
    exchanges: [
      exchangeOf('e1', atOf(1)),
      exchangeOf('e2', atOf(2), { degraded: 'tool-call-attempt' }),
    ],
  })
  assert.equal(harness.promoteButton()?.getAttribute('data-btw-emphasis'), 'primary', 'troca degradada destaca o botão')
  await run(() => { store.focusAt(0) })
  assert.equal(harness.promoteButton()?.getAttribute('data-btw-emphasis'), null, 'troca normal não destaca')
})

// ────────────────────────────────────────────────────────────────────────────
// 12: tabela completa de motivos
// ────────────────────────────────────────────────────────────────────────────

test('every BtwPromoteReason maps to a message key, retryable and hide flags', () => {
  /** Tabela independente do ROADMAP (PASSO 1): chave, retryable, hidesButton. */
  const TABLE: Record<string, { readonly key: string; readonly retryable: boolean; readonly hidesButton: boolean }> = {
    'no-delegation': { key: 'btw.promote.unavailable', retryable: false, hidesButton: true },
    'promotion-disabled': { key: 'btw.promote.unavailable', retryable: false, hidesButton: true },
    'subagent-session': { key: 'btw.error.subagent', retryable: false, hidesButton: true },
    'depth-exceeded': { key: 'btw.promote.error.depth', retryable: false, hidesButton: false },
    'capacity-reached': { key: 'btw.promote.error.capacity', retryable: true, hidesButton: false },
    draining: { key: 'btw.promote.error.busy', retryable: true, hidesButton: false },
    closing: { key: 'btw.promote.error.busy', retryable: true, hidesButton: false },
    'provider-changed': { key: 'btw.promote.error.busy', retryable: true, hidesButton: false },
    'parent-running': { key: 'btw.promote.error.parentRunning', retryable: true, hidesButton: false },
    'persistence-unavailable': { key: 'btw.promote.error.persistence', retryable: false, hidesButton: false },
    'parent-not-live': { key: 'btw.promote.error.notLive', retryable: false, hidesButton: false },
    'exchange-not-found': { key: 'btw.promote.error.notFound', retryable: false, hidesButton: false },
    'model-unavailable': { key: 'btw.promote.error.generic', retryable: false, hidesButton: false },
    unexpected: { key: 'btw.promote.error.generic', retryable: false, hidesButton: false },
    aborted: { key: 'btw.error.aborted', retryable: false, hidesButton: false },
  }
  for (const reason of BTW_PROMOTE_REASONS) {
    const expected = TABLE[reason]
    assert.ok(expected !== undefined, `razão do F3-04 sem linha na tabela do teste: ${reason}`)
    const described = describePromoteError({ reason })
    assert.equal(described.key, expected.key, `chave de ${reason}`)
    assert.equal(described.retryable, expected.retryable, `retryable de ${reason}`)
    assert.equal(described.hidesButton, expected.hidesButton, `hidesButton de ${reason}`)
    assert.equal(typeof en[expected.key as BtwKey], 'string', `chave ${expected.key} existe em en`)
  }
  assert.equal(describePromoteError({ reason: 'aborted' }).silent, true, 'aborted é silencioso')
  assert.equal(describePromoteError({}).key, 'btw.promote.error.generic', 'sem razão ⇒ genérico')
  assert.equal(describePromoteError({ reason: 'qualquer/outro' }).hidesButton, false)
  // Genérico (inclusive gateway/*) usa o retryable do Host.
  assert.equal(describePromoteError({ reason: 'gateway/internal', retryable: true }).retryable, true)
  assert.equal(describePromoteError({ reason: 'unexpected', retryable: true }).retryable, true)
  // `canPromote` respeita os erros que ocultam o botão.
  assert.equal(canPromote({ promotion: 'available', isSubagent: false, rowCommitted: true, state: { kind: 'idle' } }), true)
  assert.equal(
    canPromote({ promotion: 'available', isSubagent: false, rowCommitted: true, state: { kind: 'error', reason: 'no-delegation', retryable: false } }),
    false,
  )
  // `continuableAddress` é o endereço `SubagentAddress` exato do DSH.
  assert.deepEqual(continuableAddress('pai', 'filho'), { parentSessionId: 'pai', childSessionId: 'filho', mode: 'continuable' })
  assert.equal(EMPTY_PROMOTE_SNAPSHOT.states['e1'], undefined)
})

// ────────────────────────────────────────────────────────────────────────────
// 13–16: erros, retry, no-delegation, aborted e segunda troca
// ────────────────────────────────────────────────────────────────────────────

test('retryable errors offer try again and non-retryable do not', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())

  const retryable = await buildScenario(dom, { exchanges: exchanges(1) })
  try {
    retryable.remote.failNext({
      code: 'btw/busy',
      message: 'capacidade cheia',
      details: { retryable: true, reason: 'capacity-reached' },
    })
    const button = retryable.harness.promoteButton()
    assert.ok(button !== null)
    await retryable.harness.click(button)
    const retry = retryable.harness.retryButton()
    assert.ok(retry !== null, 'erro repetível oferece "Tentar de novo"')
    assert.equal(retry.textContent, translate('btw.action.retry'))
    assert.ok(retryable.harness.live().includes(translate('btw.promote.error.capacity')))
    await retryable.harness.click(retry)
    assert.equal(retryable.remote.promoteCalls.length, 2, 'o retry chama o Host de novo')
  } finally {
    await retryable.cleanup()
  }

  const fatal = await buildScenario(dom, { exchanges: exchanges(1) })
  try {
    fatal.remote.failNext({
      code: 'btw/disabled',
      message: 'profundo demais',
      details: { retryable: false, reason: 'depth-exceeded' },
    })
    const fatalButton = fatal.harness.promoteButton()
    assert.ok(fatalButton !== null)
    await fatal.harness.click(fatalButton)
    assert.equal(fatal.harness.retryButton(), null, 'erro não repetível não oferece retry')
    assert.ok(fatal.harness.live().includes(translate('btw.promote.error.depth')))
  } finally {
    await fatal.cleanup()
  }
})

test('no-delegation hides the button and refreshes the status', async (t) => {
  const { remote, harness } = await setupCard(t, { exchanges: exchanges(1) })
  const statusCallsBefore = remote.statusCalls.length
  remote.failNext({
    code: 'btw/disabled',
    message: 'sem delegação',
    details: { retryable: false, reason: 'no-delegation' },
  })
  const button = harness.promoteButton()
  assert.ok(button !== null)
  await harness.click(button)
  await run(flushMicrotasks)
  assert.equal(harness.promoteButton(), null, 'no-delegation oculta o botão')
  assert.ok(harness.live().includes(translate('btw.promote.unavailable')))
  assert.ok(remote.statusCalls.length > statusCallsBefore, 'o status foi rehidratado (refreshStatus)')
})

test('aborted promotion resets silently to idle', async (t) => {
  const { remote, harness } = await setupCard(t, { exchanges: exchanges(1) })
  remote.failNext({
    code: 'btw/aborted',
    message: 'cancelada',
    details: { retryable: false, reason: 'aborted' },
  })
  const button = harness.promoteButton()
  assert.ok(button !== null)
  await harness.click(button)
  await run(flushMicrotasks)
  assert.equal(harness.promoteState(), 'idle', 'aborted volta a idle')
  assert.equal(harness.live(), '', 'aborted não mostra mensagem')
  assert.equal(harness.promoteButton() !== null, true, 'a promoção volta a ser oferecida')
})

test('a second exchange can be promoted after the first', async (t) => {
  const { remote, store, harness } = await setupCard(t, { exchanges: exchanges(2) })
  await run(() => { store.focusAt(0) })
  const first = harness.promoteButton()
  assert.ok(first !== null)
  await harness.click(first)
  await run(flushMicrotasks)
  assert.equal(harness.promoteState(), 'done')
  assert.equal(
    harness.rows().find((row) => row.getAttribute('data-btw-exchange-id') === 'e1')?.getAttribute('data-btw-promoted'),
    '',
    'selo data-btw-promoted na linha promovida',
  )
  await run(() => { store.focusAt(1) })
  const second = harness.promoteButton()
  assert.ok(second !== null, 'outra troca pode ser promovida')
  await harness.click(second)
  await run(flushMicrotasks)
  assert.deepEqual(remote.promoteCalls.map((call) => call.exchangeId), ['e1', 'e2'])
})

// ────────────────────────────────────────────────────────────────────────────
// 17: i18n
// ────────────────────────────────────────────────────────────────────────────

test('new i18n keys exist in en, pt and zh', () => {
  const NEW_KEYS: readonly BtwKey[] = [
    'btw.promote.promoting',
    'btw.promote.open',
    'btw.promote.callerResult',
    'btw.promote.error.depth',
    'btw.promote.error.capacity',
    'btw.promote.error.busy',
    'btw.promote.error.parentRunning',
    'btw.promote.error.persistence',
    'btw.promote.error.notLive',
    'btw.promote.error.notFound',
    'btw.promote.error.generic',
    'btw.keys.hintPromote',
  ]
  assert.equal(NEW_KEYS.length, 12)
  /** Placeholders `{nome}` de um template. */
  const placeholdersOf = (template: string): string[] =>
    [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort()
  for (const key of NEW_KEYS) {
    const reference = en[key]
    assert.equal(typeof reference, 'string', `en sem ${key}`)
    for (const [locale, dictionary] of [['pt', pt], ['zh', zh]] as const) {
      const template = dictionary[key]
      assert.equal(typeof template, 'string', `${locale} sem ${key}`)
      assert.deepEqual(placeholdersOf(template), placeholdersOf(reference), `placeholders de ${locale} em ${key}`)
    }
  }
})
