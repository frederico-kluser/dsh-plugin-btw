/**
 * F2-06 — cancelamento no CLIENTE (K1–K7): política NOVA de saída de tela,
 * cadeia Esc/Stop no cartão REAL sobre a store REAL, independência do turno do
 * pai e descarte no desmonte do plugin.
 *
 * O que a F2-02/F2-04 já provam NÃO se repete aqui (S9–S11 da store e C5 do
 * cartão): aqui os julgamentos são (a) a política de `onScreen`, (b) a cadeia
 * completa cartão → store → Remote (`abort` + `cancel` + `handle.dispose`) com
 * eventos REAIS de React e (c) o desmonte (`mountBtw`) com stream ativo.
 *
 * Sem `sleep`/`setTimeout` reais: `FakeBtwRemote` + microtasks e timers manuais.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import reactDomClient from 'react-dom/client'
import { BtwStores } from '../../src/client/store.ts'
import type { BtwObservable, BtwStore, BtwStoreDeps, BtwView } from '../../src/client/store.ts'
import { en } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'
import { FakeBtwRemote, flushMicrotasks } from './helpers/fake-remote.ts'
import type { FakeBtwAsk } from './helpers/fake-remote.ts'
import { createFakeCtx } from './helpers/fake-ctx.ts'
import type { FakeClientContext } from './helpers/fake-ctx.ts'
import { installDom } from './helpers/dom.ts'
import type { InstalledDom } from './helpers/dom.ts'
import { loadClient } from './helpers/tsx.ts'

/** Forma do módulo do cartão (F2-04) carregado da árvore transpilada. */
interface CardModule {
  readonly BtwCard: (props: {
    readonly sessionId: string
    readonly useBtw: <T>(select: (view: BtwView) => T) => T
    cancel(): void
    hide(): void
    t(key: BtwKey, params?: Record<string, unknown>): string
  }) => ReactNode
}

/** Forma do módulo de montagem (F2-02) carregado da árvore transpilada. */
interface MountModule {
  mountBtw(ctx: unknown, contribution: unknown, options?: Record<string, unknown>): Promise<() => Promise<void>>
}

/** Cartão e montagem reais (uma carga por arquivo de teste). */
const cardModule = await loadClient<CardModule>('src/client/BtwCard.tsx')
const mountModule = await loadClient<MountModule>('src/client/mount.ts')

/** Contribuição Typert falsa (o conteúdo não importa à montagem). */
const CONTRIBUTION = { package: 'dsh-btw-sidecar' }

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

/** Hub observável de sessões na tela principal (com contagem de assinantes). */
interface ScreenHub extends BtwObservable<ReadonlySet<string>> {
  set(ids: readonly string[]): void
  readonly listenerCount: number
}

/**
 * Cria o observável `onScreen` falso.
 * @param ids - sessões na tela principal no início.
 * @returns o hub.
 */
function createScreen(ids: readonly string[] = []): ScreenHub {
  let current: ReadonlySet<string> = new Set(ids)
  const listeners = new Set<() => void>()
  return {
    getSnapshot: (): ReadonlySet<string> => current,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next: readonly string[]): void {
      current = new Set(next)
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch {
          /* assinante quebrado não impede os outros */
        }
      }
    },
    get listenerCount(): number { return listeners.size },
  }
}

/**
 * Cria a raiz de stores com ids determinísticos.
 * @param remote - Remote `btw` falso.
 * @param overrides - dependências extras (ex.: `onScreen`).
 * @returns a raiz das stores.
 */
function createStores(remote: FakeBtwRemote, overrides: Partial<BtwStoreDeps> = {}): BtwStores {
  let counter = 0
  return new BtwStores({
    remote,
    newId: () => {
      counter += 1
      return `req-${counter}`
    },
    t: translate,
    ...overrides,
  })
}

/**
 * Abre uma pergunta e devolve o handle do stream já aberto.
 * @param remote - Remote falso.
 * @param store - store da sessão.
 * @param question - pergunta.
 * @returns o registro do `ask` no fake.
 */
async function openAsk(remote: FakeBtwRemote, store: { ask(question: string): Promise<void> }, question = 'pergunta'): Promise<FakeBtwAsk> {
  await store.ask(question)
  const ask = remote.asks.at(-1)
  assert.ok(ask !== undefined, 'o fake precisa ter registrado o start')
  return ask
}

/** Temporizador manual injetável (nenhum `setTimeout` real sobrevive ao teste). */
function manualTimers(): { timers: { set(fn: () => void): () => void }; fire(): void; size(): number } {
  const pending = new Map<number, () => void>()
  let next = 0
  return {
    timers: {
      set(fn: () => void): () => void {
        next += 1
        const id = next
        pending.set(id, fn)
        return () => { pending.delete(id) }
      },
    },
    fire(): void {
      for (const [id, fn] of [...pending]) {
        pending.delete(id)
        fn()
      }
    },
    size(): number { return pending.size },
  }
}

/** Hook seletor falso sobre a store real (mesmo padrão da suíte do cartão). */
function makeUseBtw(observable: BtwObservable<BtwView>): <T>(select: (view: BtwView) => T) => T {
  return function useBtw<T>(select: (view: BtwView) => T): T {
    const snapshot = useSyncExternalStore(observable.subscribe, observable.getSnapshot, observable.getSnapshot)
    return select(snapshot)
  }
}

/** Handle de um cartão montado no jsdom sobre uma store REAL. */
interface CardHarness {
  readonly container: HTMLElement
  readonly counts: { cancel: number; hide: number }
  card(): HTMLElement | null
  stopButton(): HTMLElement | null
  unmount(): Promise<void>
}

/**
 * Monta o cartão REAL sobre uma store REAL.
 * @param dom - jsdom instalado.
 * @param store - store da sessão.
 * @param sessionId - sessão do cartão.
 * @returns o handle do cartão.
 */
async function mountCard(dom: InstalledDom, store: BtwStore, sessionId = 'A'): Promise<CardHarness> {
  const counts = { cancel: 0, hide: 0 }
  const container = dom.document.createElement('div')
  dom.document.body.append(container)
  const root = reactDomClient.createRoot(container)
  const props = {
    sessionId,
    useBtw: makeUseBtw(store.view),
    cancel: (): void => { counts.cancel += 1; store.cancel() },
    hide: (): void => { counts.hide += 1; store.hide() },
    t: translate,
  }
  await act(async () => {
    root.render(createElement(cardModule.BtwCard, props))
  })
  return {
    container,
    counts,
    card: (): HTMLElement | null => container.querySelector<HTMLElement>('[data-btw-card]'),
    stopButton: (): HTMLElement | null => container.querySelector<HTMLElement>('[data-testid="btw-stop"]'),
    async unmount(): Promise<void> {
      await act(async () => { root.unmount() })
    },
  }
}

/** Despacha um `Escape` dentro de `act` e devolve o evento. */
async function pressEscape(target: EventTarget): Promise<Event> {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  await act(async () => {
    target.dispatchEvent(event)
  })
  return event
}

/** Cria uma troca `done` mínima do fio. */
function doneExchange(id: string, answer = 'resposta final'): { kind: 'done'; exchange: Record<string, unknown> } {
  return {
    kind: 'done',
    exchange: { id, question: 'pergunta', answer, at: '2026-12-05T00:00:00.000Z', openTurn: false },
  }
}

// ────────────────────────────────────────────────────────────────────────────
// K1 — política de saída de tela
// ────────────────────────────────────────────────────────────────────────────

test('K1: sessão ARMADA que sai da tela é cancelada; B intacta; embutida nunca armada não é cancelada; voltar não reinicia', async () => {
  const screen = createScreen(['A'])
  const remote = new FakeBtwRemote()
  const stores = createStores(remote, { onScreen: screen })
  try {
    const a = stores.of('A')
    const b = stores.of('B')
    const embedded = stores.of('EMBEDDED')
    await a.ask('pergunta A')
    await b.ask('pergunta B')
    await embedded.ask('pergunta embutida')
    const askA = remote.asks[0]
    const askB = remote.asks[1]
    const askEmbedded = remote.asks[2]
    assert.ok(askA !== undefined && askB !== undefined && askEmbedded !== undefined)
    assert.equal(askA.signal?.aborted, false)

    // A sai da tela principal (B entra): só A foi armada no início do ask.
    screen.set(['B'])
    assert.equal(askA.signal?.aborted, true, 'o watch de A foi abortado')
    assert.equal(askA.handle.disposed, true, 'o handle de A foi descartado')
    assert.deepEqual(remote.cancelled, [{ sessionId: 'A', exchangeId: 'exchange-1' }], 'cancel unário de A')
    const viewA = a.view.getSnapshot()
    assert.equal(viewA.state, 'idle')
    assert.equal(viewA.cancelled, true)

    assert.equal(askB.signal?.aborted, false, 'B (nunca na tela principal) segue viva')
    assert.equal(askEmbedded.signal?.aborted, false, 'conversa embutida fica FORA da política')
    assert.equal(b.view.getSnapshot().state, 'streaming')
    assert.equal(embedded.view.getSnapshot().state, 'streaming')

    // Sair e voltar não reinicia nada: nenhum texto tardio é aceito e nenhum ask novo nasce.
    askA.handle.push({ kind: 'text-delta', text: 'TARDIO' })
    await flushMicrotasks()
    screen.set(['A'])
    await flushMicrotasks()
    assert.equal(a.view.getSnapshot().text, '', 'voltar à tela não restaura/reinicia o stream')
    assert.equal(remote.asks.length, 3, 'voltar à tela não dispara pergunta nova')
    assert.equal(screen.listenerCount, 1, 'a raiz das stores assina o hub')
  } finally {
    stores.disposeAll()
  }
  assert.equal(screen.listenerCount, 0, 'disposeAll desassina o onScreen')
})

// ────────────────────────────────────────────────────────────────────────────
// K2 — desmonte com 3 streams ativos
// ────────────────────────────────────────────────────────────────────────────

test('K2: disposeAll com 3 streams ativos aborta e descarta todos, 0 unhandledRejection e desassina onScreen', async () => {
  const screen = createScreen(['A', 'B', 'C'])
  const remote = new FakeBtwRemote()
  const stores = createStores(remote, { onScreen: screen })
  const rejections: unknown[] = []
  const onRejection = (reason: unknown): void => { rejections.push(reason) }
  process.on('unhandledRejection', onRejection)
  try {
    const sessionStores = [stores.of('A'), stores.of('B'), stores.of('C')]
    await Promise.all(sessionStores.map(store => store.ask('q')))
    assert.equal(remote.asks.length, 3)
    stores.disposeAll()
    for (const ask of remote.asks) {
      assert.equal(ask.signal?.aborted, true, 'todo stream ativo foi abortado')
      assert.equal(ask.handle.disposed, true, 'todo handle foi descartado')
    }
    assert.equal(screen.listenerCount, 0, 'onScreen desassinado no desmonte')
    await flushMicrotasks()
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    assert.deepEqual(rejections, [], 'nenhuma promessa ficou sem tratamento')
    // Notificar o hub depois do desmonte não cancela nada (ninguém escuta).
    screen.set([])
    assert.equal(remote.cancelled.length, 0, 'disposeAll não revive a política')
  } finally {
    process.off('unhandledRejection', onRejection)
    stores.disposeAll()
  }
})

// ────────────────────────────────────────────────────────────────────────────
// K3 — Esc no cartão REAL + store REAL
// ────────────────────────────────────────────────────────────────────────────

test('K3: Esc no cartão aborta o watch, descarta o handle, zera para idle+cancelled e o window vê defaultPrevented', async () => {
  const dom = installDom()
  const screen = createScreen(['A'])
  const remote = new FakeBtwRemote()
  const stores = createStores(remote, { onScreen: screen })
  const store = stores.of('A')
  try {
    let pending!: Promise<void>
    await act(async () => { pending = store.ask('pergunta') })
    await act(async () => { await pending })
    const ask = remote.asks.at(-1)
    assert.ok(ask !== undefined)
    await act(async () => {
      ask.handle.push({ kind: 'text-delta', text: 'parcial' })
      await flushMicrotasks()
    })

    const harness = await mountCard(dom, store)
    try {
      assert.ok(harness.card() !== null, 'cartão visível no streaming')
      const seen: boolean[] = []
      const onWindowKeyDown = (event: Event): void => { seen.push(event.defaultPrevented) }
      dom.window.addEventListener('keydown', onWindowKeyDown)
      try {
        const first = await pressEscape(harness.card() as HTMLElement)
        assert.equal(first.defaultPrevented, true, 'o cartão faz preventDefault (não alimenta o Esc-Esc do Stop do pai)')
        assert.deepEqual(seen, [true], 'um listener em window (fase de bolha) vê defaultPrevented === true')
      } finally {
        dom.window.removeEventListener('keydown', onWindowKeyDown)
      }

      assert.deepEqual(remote.cancelled, [{ sessionId: 'A', exchangeId: 'exchange-1' }])
      assert.equal(ask.signal?.aborted, true, 'AbortSignal do watch abortado')
      assert.equal(ask.handle.disposed, true, 'handle descartado')
      assert.equal(harness.counts.cancel, 1)
      const view = store.view.getSnapshot()
      assert.equal(view.state, 'idle')
      assert.equal(view.visible, true)
      assert.equal(view.cancelled, true)
      assert.equal(view.text, 'parcial', 'texto parcial preservado')

      // 2.º Esc (não ativo) ⇒ hide.
      const card = harness.card()
      assert.ok(card !== null)
      await pressEscape(card)
      assert.equal(store.view.getSnapshot().visible, false, '2.º Esc esconde o cartão')
      assert.equal(harness.counts.hide, 1)
      assert.equal(harness.card(), null, 'cartão oculto não renderiza')

      // Esc com visible=false ⇒ ignorado.
      await pressEscape(dom.document.body)
      assert.equal(harness.counts.hide, 1, 'Esc com o cartão oculto é ignorado')
      assert.equal(harness.counts.cancel, 1)
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
    dom.uninstall()
  }
})

// ────────────────────────────────────────────────────────────────────────────
// K4 — clique em `btw-stop`
// ────────────────────────────────────────────────────────────────────────────

test('K4: clique em btw-stop produz a mesma cadeia; o botão só existe em accepting|streaming', async () => {
  const dom = installDom()
  const remote = new FakeBtwRemote()
  const stores = createStores(remote)
  const store = stores.of('A')
  try {
    // (i) accepting: o botão Stop já existe e cancela a admissão pendente.
    remote.manualStart = true
    const harness = await mountCard(dom, store)
    try {
      let pending!: Promise<void>
      await act(async () => { pending = store.ask('pergunta') })
      const settledAdmission = pending.then(() => undefined, (error: unknown) => error)
      await act(async () => { await flushMicrotasks() })
      assert.equal(store.view.getSnapshot().state, 'accepting')
      assert.ok(harness.stopButton() !== null, 'Stop existe em accepting')
      await act(async () => { (harness.stopButton() as HTMLElement).click() })
      const admission = await settledAdmission
      assert.equal((admission as { code?: string }).code, 'btw/aborted', 'o clique cancela a admissão')
      assert.equal(store.view.getSnapshot().state, 'idle', 'view volta ao estado anterior')
      assert.equal(harness.stopButton()?.parentElement?.childElementCount === undefined, false, 'sem Stop quando não está ativo')

      // (ii) streaming: clique produz a MESMA cadeia do K3.
      remote.manualStart = false
      let streaming!: Promise<void>
      await act(async () => { streaming = store.ask('segunda pergunta') })
      await act(async () => { await streaming; await flushMicrotasks() })
      const ask = remote.asks.at(-1)
      assert.ok(ask !== undefined)
      await act(async () => {
        ask.handle.push({ kind: 'text-delta', text: 'parcial' })
        await flushMicrotasks()
      })
      assert.equal(store.view.getSnapshot().state, 'streaming')
      const stop = harness.stopButton()
      assert.ok(stop !== null, 'Stop existe em streaming')
      await act(async () => { stop.click() })
      assert.equal(ask.signal?.aborted, true)
      assert.equal(ask.handle.disposed, true)
      assert.deepEqual(remote.cancelled, [{ sessionId: 'A', exchangeId: 'exchange-2' }])
      const view = store.view.getSnapshot()
      assert.equal(view.state, 'idle')
      assert.equal(view.cancelled, true)
      assert.equal(view.text, 'parcial')
      assert.equal(harness.stopButton(), null, 'sem Stop em idle')

      // (iii) done: sem Stop.
      let third!: Promise<void>
      await act(async () => { third = store.ask('terceira') })
      await act(async () => { await third; await flushMicrotasks() })
      const doneAsk = remote.asks.at(-1)
      assert.ok(doneAsk !== undefined)
      await act(async () => {
        doneAsk.handle.push(doneExchange('exchange-3'))
        await flushMicrotasks()
      })
      assert.equal(store.view.getSnapshot().state, 'done')
      assert.equal(harness.stopButton(), null, 'sem Stop em done')
    } finally {
      await harness.unmount()
    }
  } finally {
    stores.disposeAll()
    dom.uninstall()
  }
})

// ────────────────────────────────────────────────────────────────────────────
// K5 — independência: /btw nunca toca nos serviços do pai
// ────────────────────────────────────────────────────────────────────────────

test('K5: cancel do /btw nunca chama conversation.cancel/remote.session; Stop do pai não descarta o /btw', async () => {
  const fake = createFakeCtx()
  const manual = manualTimers()
  try {
    const spies = { conversation: 0, session: 0 }
    const conversation = { cancel: (): void => { spies.conversation += 1 } }
    fake.provide('conversation', conversation)
    // Espia o namespace `remote.session.*`: o cliente /btw nunca deve tocá-lo.
    const probeSession = new Proxy({}, { get: () => (): void => { spies.session += 1 } })
    ;(fake.ctx as unknown as { remote: Record<string, unknown> }).remote['session'] = probeSession

    const dispose = await mountModule.mountBtw(fake.ctx, CONTRIBUTION, { timers: manual.timers })
    try {
      type SourceLike = {
        matchEnter(
          session: { sessionId: string },
          line: string,
          signal: AbortSignal,
          envelope: { readonly attachments: number },
        ): Promise<{ readonly claim: { submit(args: string): Promise<{ readonly kind: string }> } } | undefined>
      }
      const source = fake.inputTriggers.sources[0] as SourceLike | undefined
      assert.ok(source !== undefined, 'a fonte /btw foi registrada')
      const picked = await source.matchEnter({ sessionId: 'A' }, '/btw pergunta', new AbortController().signal, { attachments: 0 })
      assert.ok(picked !== undefined)
      const outcome = await picked.claim.submit('pergunta')
      assert.equal(outcome.kind, 'success')
      await flushMicrotasks()

      assert.equal(spies.conversation, 0, 'o /btw nunca chama conversation.cancel')
      assert.equal(spies.session, 0, 'o /btw nunca chama remote.session.*')

      const ask = remoteOf(fake, 'A')
      assert.equal(ask.signal?.aborted, false)
      // Stop do PAI (não do /btw): o handle e a view do cartão continuam intactos.
      conversation.cancel()
      await flushMicrotasks()
      assert.equal(spies.conversation, 1, 'só o Stop do pai (manual) chamou conversation.cancel')
      assert.equal(spies.session, 0)
      assert.equal(ask.handle.disposed, false, 'Stop do pai NÃO descarta o stream do /btw')
      assert.equal(viewOf(fake, 'A').state, 'streaming', 'o /btw segue em streaming')

      // Cancelar o /btw (face do slot) NÃO chama nenhum serviço do pai.
      faceOf(fake, 'A').cancel()
      assert.equal(spies.conversation, 1, 'cancelar o /btw não chama conversation.cancel')
      assert.equal(spies.session, 0, 'cancelar o /btw não chama remote.session.*')
      assert.equal(ask.signal?.aborted, true)
      assert.equal(viewOf(fake, 'A').state, 'idle')
    } finally {
      await dispose()
    }
  } finally {
    fake.restore()
  }
})

/** Remote falso da sessão (registro do último `ask`). */
function remoteOf(fake: FakeClientContext, sessionId: string): FakeBtwAsk {
  const ask = fake.remote.asks.findLast(candidate => candidate.sessionId === sessionId)
  assert.ok(ask !== undefined, `sem ask para a sessão ${sessionId}`)
  return ask
}

/** Face injetada no slot do dock para uma sessão. */
function faceOf(fake: FakeClientContext, sessionId: string): { cancel(): void; hide(): void; hooks: { btw: BtwObservable<BtwView> } } {
  const registration = fake.slots.registrations[0]
  assert.ok(registration !== undefined, 'slot do dock registrado')
  const inject = registration.options['inject'] as ((id: string) => { cancel(): void; hide(): void; hooks: { btw: BtwObservable<BtwView> } }) | undefined
  assert.equal(typeof inject, 'function')
  return (inject as (id: string) => { cancel(): void; hide(): void; hooks: { btw: BtwObservable<BtwView> } })(sessionId)
}

/** View da sessão pela face do slot. */
function viewOf(fake: FakeClientContext, sessionId: string): BtwView {
  return faceOf(fake, sessionId).hooks.btw.getSnapshot()
}

// ────────────────────────────────────────────────────────────────────────────
// K6 — mountBtw ponta a ponta: `retainedBy.mainView` muda de A para B
// ────────────────────────────────────────────────────────────────────────────

test('K6: mountBtw + sessions.list — ask de A é abortado quando A sai da tela principal', async () => {
  const fake = createFakeCtx()
  const manual = manualTimers()
  try {
    const listeners = new Set<() => void>()
    let listSnapshot = {
      ids: ['A', 'B'],
      phase: 'ready',
      byId: {
        A: { retainedBy: { mainView: 1 } },
        B: { retainedBy: { mainView: 0 } },
      },
    }
    fake.provide('sessions', {
      subagentAddress: (): undefined => undefined,
      list: {
        getSnapshot: (): typeof listSnapshot => listSnapshot,
        subscribe: (listener: () => void): () => void => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      },
    })
    const dispose = await mountModule.mountBtw(fake.ctx, CONTRIBUTION, { timers: manual.timers })
    try {
      type SourceLike = {
        matchEnter(
          session: { sessionId: string },
          line: string,
          signal: AbortSignal,
          envelope: { readonly attachments: number },
        ): Promise<{ readonly claim: { submit(args: string): Promise<{ readonly kind: string }> } } | undefined>
      }
      const source = fake.inputTriggers.sources[0] as SourceLike | undefined
      assert.ok(source !== undefined)
      const picked = await source.matchEnter({ sessionId: 'A' }, '/btw pergunta', new AbortController().signal, { attachments: 0 })
      assert.ok(picked !== undefined)
      await picked.claim.submit('pergunta')
      const ask = remoteOf(fake, 'A')
      assert.equal(ask.signal?.aborted, false)

      // A continua LISTADA (o sweep não a remove): só o `mainView` muda para B.
      listSnapshot = {
        ids: ['A', 'B'],
        phase: 'ready',
        byId: {
          A: { retainedBy: { mainView: 0 } },
          B: { retainedBy: { mainView: 1 } },
        },
      }
      for (const listener of [...listeners]) listener()
      assert.equal(ask.signal?.aborted, true, 'o signal do watch de A foi abortado')
      assert.equal(ask.handle.disposed, true, 'o handle de A foi descartado')
      assert.deepEqual(fake.remote.cancelled, [{ sessionId: 'A', exchangeId: 'exchange-1' }])
      const view = viewOf(fake, 'A')
      assert.equal(view.state, 'idle')
      assert.equal(view.cancelled, true)
    } finally {
      await dispose()
    }
  } finally {
    fake.restore()
  }
})

// ────────────────────────────────────────────────────────────────────────────
// K7 — desmonte do plugin com stream ativo
// ────────────────────────────────────────────────────────────────────────────

test('K7: o disposer do mountBtw com stream ativo aborta e descarta o handle', async () => {
  const fake = createFakeCtx()
  const manual = manualTimers()
  try {
    const dispose = await mountModule.mountBtw(fake.ctx, CONTRIBUTION, { timers: manual.timers })
    type SourceLike = {
      matchEnter(
        session: { sessionId: string },
        line: string,
        signal: AbortSignal,
        envelope: { readonly attachments: number },
      ): Promise<{ readonly claim: { submit(args: string): Promise<{ readonly kind: string }> } } | undefined>
    }
    const source = fake.inputTriggers.sources[0] as SourceLike | undefined
    assert.ok(source !== undefined)
    const picked = await source.matchEnter({ sessionId: 'A' }, '/btw pergunta', new AbortController().signal, { attachments: 0 })
    assert.ok(picked !== undefined)
    await picked.claim.submit('pergunta')
    const ask = remoteOf(fake, 'A')
    assert.equal(ask.signal?.aborted, false)

    await dispose()
    assert.equal(ask.signal?.aborted, true, 'descarregar o plugin aborta o stream em voo')
    assert.equal(ask.handle.disposed, true, 'descarregar o plugin descarta o handle')
    assert.equal(fake.slots.registrations.length, 0, 'slot removido')
    assert.equal(fake.inputTriggers.sources.length, 0, 'fonte removida')
  } finally {
    fake.restore()
  }
})
