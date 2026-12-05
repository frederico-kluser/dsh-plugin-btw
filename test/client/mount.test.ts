/**
 * Suíte de montagem do cliente (F2-02, PASSO 8 — M1…M8 + M3b/M3c).
 *
 * Usa o `ctx` falso com as formas reais do Cordis (inject pending, duplicatas
 * que lançam, `locale` que exige zh+en) e conta cada disposer executado.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement, useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import reactDomClient from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { createFakeCtx } from './helpers/fake-ctx.ts'
import type { FakeClientContext, FakeCtxOptions } from './helpers/fake-ctx.ts'
import { installDom } from './helpers/dom.ts'
import { loadClient } from './helpers/tsx.ts'
import { en } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'
import type { BtwView } from '../../src/client/store.ts'
import type { BtwCardProps } from '../../src/client/BtwCard.tsx'

/** Tradutor de teste sobre o dicionário inglês (props exigidas pela F2-04). */
function translate(key: BtwKey, params: Record<string, unknown> = {}): string {
  const template = en[key]
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match)
}

/** Contribuição Typert falsa (o conteúdo não importa ao mount). */
const CONTRIBUTION = { package: 'dsh-btw-sidecar' }

/** Temporizador manual injetável (sem `setTimeout` real nos testes). */
function manualTimers(): {
  timers: { set(fn: () => void): () => void }
  fire(): void
  size(): number
} {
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
    size(): number {
      return pending.size
    },
  }
}

/** Monta a UI com um contexto falso e devolve o disposer. */
async function mountWith(
  fake: FakeClientContext,
  options: Record<string, unknown> = {},
): Promise<() => Promise<void>> {
  const { mountBtw } = await loadClient<{
    mountBtw: (ctx: unknown, contribution: unknown, options?: unknown) => Promise<() => Promise<void>>
  }>('src/client/mount.ts')
  return await mountBtw(fake.ctx, CONTRIBUTION, options)
}

/** `inject` capturado do slot do dock. */
type FaceInject = (sessionId: string) => {
  hooks: { btw: { getSnapshot(): BtwView; subscribe(listener: () => void): () => void } }
  cancel(): void
  hide(): void
}

/** Devolve a face injetada pelo slot registrado. */
function faceInjectOf(fake: FakeClientContext): FaceInject {
  const registration = fake.slots.registrations[0]
  assert.ok(registration !== undefined, 'slot do dock registrado')
  const inject = registration.options['inject']
  assert.equal(typeof inject, 'function')
  return inject as FaceInject
}

test('M1: caminho feliz monta Remote, dicionários, fonte e slot do dock', async (t) => {
  const fake = createFakeCtx()
  t.after(() => fake.restore())
  const states: string[] = []
  const dispose = await mountWith(fake, { onState: (state: string) => { states.push(state) } })

  assert.equal(fake.mounts.length, 1, '$mount chamado uma vez')
  assert.equal(fake.mounts[0], CONTRIBUTION)

  const dictionaries = fake.locale.dictionaries.get('dsh-btw')
  assert.ok(dictionaries !== undefined, 'dicionários do namespace dsh-btw')
  assert.deepEqual([...(dictionaries?.keys() ?? [])].sort(), ['en', 'pt', 'zh'])
  assert.equal(Object.keys(dictionaries?.get('en') ?? {}).length, Object.keys(en).length)

  assert.equal(fake.inputTriggers.sources.length, 1)
  const source = fake.inputTriggers.sources[0] as { trigger?: string; name?: string; order?: number }
  assert.equal(source.trigger, '/')
  assert.equal(source.name, 'dsh-btw')
  assert.equal(source.order, -10)

  assert.equal(fake.slots.registrations.length, 1)
  const registration = fake.slots.registrations[0]
  assert.ok(registration !== undefined)
  assert.equal(registration.options['name'], 'conversation.input.dock')
  assert.equal(registration.options['id'], 'dsh-btw')
  assert.equal(registration.options['order'], 30)
  assert.equal(registration.options['locale'], 'dsh-btw')
  assert.equal(typeof registration.options['inject'], 'function')
  // O cartão da F2-04 é `React.memo(...)`: um objeto com `$$typeof` de memo.
  assert.equal(typeof registration.component, 'object')
  assert.equal((registration.component as { $$typeof: symbol }).$$typeof, Symbol.for('react.memo'))

  assert.deepEqual(fake.warnings, [])
  assert.deepEqual(states, ['ok'])
  await dispose()
})

test('M2: disposer remove tudo, é idempotente e o $mount roda 1×', async (t) => {
  const fake = createFakeCtx()
  t.after(() => fake.restore())
  const dispose = await mountWith(fake)
  assert.equal(fake.slots.registrations.length, 1)

  await dispose()
  assert.equal(fake.mountDisposes(), 1)
  assert.equal(fake.slots.disposed, 1)
  assert.equal(fake.locale.disposed, 1)
  assert.equal(fake.inputTriggers.disposed, 1)
  assert.equal(fake.inputTriggers.sources.length, 0)
  assert.equal(fake.slots.registrations.length, 0)
  assert.equal(fake.locale.dictionaries.get('dsh-btw')?.size, 0)
  assert.deepEqual(fake.warnings, [])

  await dispose()
  assert.equal(fake.mountDisposes(), 1, 'disposer é idempotente')
  assert.equal(fake.slots.disposed, 1)
})

test('M3: serviço-base ausente/malformado ⇒ degrada sem chamar $mount', async (t) => {
  const cases: { label: string; options: FakeCtxOptions }[] = [
    { label: 'remote ausente', options: { omit: ['remote'] } },
    { label: 'slots ausente', options: { omit: ['slots'] } },
    { label: 'locale ausente', options: { omit: ['locale'] } },
    { label: 'locale.bind malformado', options: { malformed: ['locale.bind'] } },
    { label: 'slots.register malformado', options: { malformed: ['slots.register'] } },
  ]
  for (const item of cases) {
    const fake = createFakeCtx(item.options)
    const states: string[] = []
    const dispose = await mountWith(fake, { onState: (state: string) => { states.push(state) } })
    assert.equal(fake.mounts.length, 0, `$mount NÃO pode ser chamado (${item.label})`)
    assert.equal(fake.slots.registrations.length, 0, item.label)
    assert.equal(fake.inputTriggers.sources.length, 0, item.label)
    assert.equal(fake.warnings.length, 1, `exatamente 1 aviso (${item.label})`)
    const line = fake.warnings[0]
    assert.ok(line?.startsWith('[dsh-btw] '), `prefixo do aviso: ${line}`)
    assert.ok(!line?.includes('pergunta'), 'aviso não cita a pergunta')
    assert.ok(!line?.includes('s1'), 'aviso não cita a sessão')
    assert.deepEqual(states, ['degraded'], item.label)
    await assert.doesNotReject(async () => { await dispose() }, item.label)
    assert.equal(fake.mountDisposes(), 0, item.label)
    fake.restore()
  }
})

test('M3b: serviço tardio ausente avisa 1× no timer e completa quando aparece', async (t) => {
  const fake = createFakeCtx({ omit: ['inputTriggers'] })
  t.after(() => fake.restore())
  const manual = manualTimers()
  const states: string[] = []
  const dispose = await mountWith(fake, {
    timers: manual.timers,
    waitMs: 15_000,
    onState: (state: string) => { states.push(state) },
  })
  assert.equal(fake.mounts.length, 1, 'o Remote monta mesmo com serviço tardio ausente')
  assert.equal(fake.slots.registrations.length, 0)
  assert.deepEqual(fake.warnings, [], 'nenhum aviso antes do timer')

  manual.fire()
  assert.equal(fake.warnings.length, 1)
  assert.match(String(fake.warnings[0]), /inputTriggers/)
  assert.deepEqual(states, ['waiting'])

  fake.provide('inputTriggers', fake.inputTriggersService)
  assert.equal(fake.slots.registrations.length, 1, 'registro completo depois do provide')
  assert.equal(fake.inputTriggers.sources.length, 1)
  assert.equal(fake.warnings.length, 1, 'sem novo aviso depois do registro')
  assert.deepEqual(states, ['waiting', 'ok'])
  await dispose()
})

test('M3b′: serviço tardio que aparece ANTES do timer ⇒ zero avisos', async (t) => {
  const fake = createFakeCtx({ omit: ['inputTriggers'] })
  t.after(() => fake.restore())
  const manual = manualTimers()
  const dispose = await mountWith(fake, { timers: manual.timers, waitMs: 15_000 })
  fake.provide('inputTriggers', fake.inputTriggersService)
  manual.fire()
  assert.deepEqual(fake.warnings, [])
  assert.equal(fake.slots.registrations.length, 1)
  await dispose()
})

test('M3c: inputTriggers sem registerSource ⇒ degrada com 1 aviso e nada registrado', async (t) => {
  const fake = createFakeCtx({ malformed: ['inputTriggers.registerSource'] })
  t.after(() => fake.restore())
  const states: string[] = []
  const dispose = await mountWith(fake, { onState: (state: string) => { states.push(state) } })
  assert.equal(fake.mounts.length, 1)
  assert.equal(fake.slots.registrations.length, 0)
  assert.equal(fake.locale.dictionaries.get('dsh-btw')?.size ?? 0, 0, 'nada remanescente')
  assert.equal(fake.warnings.length, 1)
  assert.deepEqual(states, ['degraded'])
  await assert.doesNotReject(async () => { await dispose() })
})

test('M4: $mount rejeita ⇒ 1 aviso, degrada e não registra nada', async (t) => {
  const fake = createFakeCtx()
  t.after(() => fake.restore())
  fake.failMount()
  const states: string[] = []
  const dispose = await mountWith(fake, { onState: (state: string) => { states.push(state) } })
  assert.equal(fake.mounts.length, 1)
  assert.equal(fake.warnings.length, 1)
  assert.match(String(fake.warnings[0]), /^\[dsh-btw\] /)
  assert.deepEqual(states, ['degraded'])
  assert.equal(fake.slots.registrations.length, 0)
  await assert.doesNotReject(async () => { await dispose() })
  assert.equal(fake.mountDisposes(), 0)
})

test('M5: namespace de locale duplicado ⇒ desfaz tudo, 1 aviso, sem lançar', async (t) => {
  const fake = createFakeCtx()
  t.after(() => fake.restore())
  fake.locale.dictionaries.set('dsh-btw', new Map([['en', { 'btw.placeholder': 'de outro plugin' }]]))
  const states: string[] = []
  const dispose = await mountWith(fake, { onState: (state: string) => { states.push(state) } })
  assert.equal(fake.mounts.length, 1)
  assert.equal(fake.warnings.length, 1)
  assert.deepEqual(states, ['degraded'])
  assert.equal(fake.slots.registrations.length, 0)
  assert.equal(fake.inputTriggers.sources.length, 0)
  assert.equal(fake.locale.disposed, 0, 'o registro que lançou não deixou resto nosso')
  await assert.doesNotReject(async () => { await dispose() })
})

test('M6: fonte dsh-btw já registrada ⇒ desfaz locale/stores, 1 aviso e disposer válido', async (t) => {
  const fake = createFakeCtx()
  t.after(() => fake.restore())
  fake.inputTriggers.sources.push({ trigger: '/', name: 'dsh-btw' })
  const states: string[] = []
  const dispose = await mountWith(fake, { onState: (state: string) => { states.push(state) } })
  assert.equal(fake.mounts.length, 1)
  assert.equal(fake.warnings.length, 1)
  assert.deepEqual(states, ['degraded'])
  assert.equal(fake.slots.registrations.length, 0)
  assert.equal(fake.locale.disposed, 1, 'os dicionários registrados foram desfeitos')
  const source = fake.inputTriggers.sources[0] as { trigger?: string; name?: string }
  assert.equal(source.name, 'dsh-btw', 'a fonte do outro plugin fica intacta')
  await assert.doesNotReject(async () => { await dispose() })
  assert.equal(fake.mountDisposes(), 1)
  assert.equal(fake.slots.disposed, 0)
})

test('M7: faceOf é memoizada por sessão e cancel/hide agem na store certa', async (t) => {
  const fake = createFakeCtx()
  t.after(() => fake.restore())
  const dispose = await mountWith(fake)
  const injectFace = faceInjectOf(fake)
  const faceOne = injectFace('s1')
  assert.equal(injectFace('s1'), faceOne, 'identidade estável para a mesma sessão')
  const faceTwo = injectFace('s2')
  assert.notEqual(faceTwo, faceOne)
  assert.notEqual(faceTwo.hooks.btw, faceOne.hooks.btw)

  let notificationsOne = 0
  let notificationsTwo = 0
  const unsubscribeOne = faceOne.hooks.btw.subscribe(() => { notificationsOne += 1 })
  const unsubscribeTwo = faceTwo.hooks.btw.subscribe(() => { notificationsTwo += 1 })
  faceOne.hide()
  assert.equal(notificationsOne, 1, 'hide notifica a store da sessão 1')
  assert.equal(notificationsTwo, 0, 'hide NÃO notifica a sessão 2')
  assert.equal(faceOne.hooks.btw.getSnapshot().visible, false)
  assert.equal(faceTwo.hooks.btw.getSnapshot().visible, false)
  assert.doesNotThrow(() => faceOne.cancel())
  assert.doesNotThrow(() => faceTwo.cancel())
  unsubscribeOne()
  unsubscribeTwo()
  await dispose()
})

test('M8: sweep só roda com phase ready e só descarta id visto e depois sumido', async (t) => {
  const fake = createFakeCtx()
  t.after(() => fake.restore())
  const dispose = await mountWith(fake)
  const injectFace = faceInjectOf(fake)

  fake.updateList(['s1'], 'ready')
  const faceS1 = injectFace('s1')
  const faceNever = injectFace('nunca-listada')

  fake.updateList([], 'pending')
  assert.equal(injectFace('s1'), faceS1, 'phase pending não faz sweep')

  fake.updateList([], 'ready')
  assert.notEqual(injectFace('s1'), faceS1, 'id visto e removido tem a face descartada')
  assert.equal(injectFace('nunca-listada'), faceNever, 'id nunca listado sobrevive')
  await dispose()
})

test('M9: o cartão monta com os seletores estáveis e some quando oculto', async () => {
  const { BtwCard } = await loadClient<{ BtwCard: (props: BtwCardProps) => ReactElement }>('src/client/BtwCard.tsx')
  const view = {
    state: 'streaming' as BtwView['state'],
    visible: true,
    question: 'q',
    reasoning: '',
    text: 'resposta do cartão',
  }
  const props = {
    sessionId: 'sessao-1',
    useBtw: <T,>(select: (value: BtwView) => T): T => select(view),
    cancel: (): void => {},
    hide: (): void => {},
    t: translate,
  }
  const html = renderToStaticMarkup(createElement(BtwCard, props))
  assert.match(html, /data-btw-card=""/)
  assert.match(html, /data-btw-session="sessao-1"/)
  assert.match(html, /data-btw-state="streaming"/)
  assert.match(html, /role="region"/)
  assert.match(html, /resposta do cartão/)
  assert.equal(html.includes('role="dialog"'), false, 'nunca role=dialog')

  view.visible = false
  const hidden = renderToStaticMarkup(createElement(BtwCard, props))
  assert.equal(hidden, '', 'cartão devolve null quando !visible')
})

test('M10: jsdom + React montam o cartão no DOM e ele some oculto', async (t) => {
  const dom = installDom()
  t.after(() => dom.uninstall())
  const { BtwCard } = await loadClient<{ BtwCard: (props: BtwCardProps) => ReactElement }>('src/client/BtwCard.tsx')
  const container = dom.document.createElement('div')
  dom.document.body.append(container)
  const root = reactDomClient.createRoot(container)
  // Fonte observável como a do shell: quem re-renderiza o cartão (memoizado)
  // é a assinatura do `useBtw`, não o pai.
  let snapshot: BtwView = {
    state: 'done',
    visible: true,
    question: 'q',
    reasoning: '',
    text: 'resposta no DOM',
  }
  const listeners = new Set<() => void>()
  const props = {
    sessionId: 'sessao-dom',
    useBtw: <T,>(select: (value: BtwView) => T): T => {
      const current = useSyncExternalStore(
        (listener: () => void): (() => void) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        (): BtwView => snapshot,
        (): BtwView => snapshot,
      )
      return select(current)
    },
    cancel: (): void => {},
    hide: (): void => {},
    t: translate,
  }
  await act(async () => {
    root.render(createElement(BtwCard as (props: BtwCardProps) => ReactElement, props))
  })
  const card = container.querySelector('[data-btw-card]')
  assert.ok(card !== null, '[data-btw-card] no DOM')
  assert.equal(card.getAttribute('data-btw-session'), 'sessao-dom')
  assert.equal(card.getAttribute('data-btw-state'), 'done')
  assert.match(card.textContent ?? '', /resposta no DOM/)
  assert.equal(dom.document.querySelector('[role="dialog"]'), null, 'nunca role=dialog')

  await act(async () => {
    snapshot = { ...snapshot, visible: false }
    for (const listener of [...listeners]) listener()
  })
  assert.equal(container.querySelector('[data-btw-card]'), null, 'desmonta quando oculto')
  await act(async () => { root.unmount() })
})
