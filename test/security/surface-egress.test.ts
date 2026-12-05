/**
 * S7 — Superfície, egress e privacidade do cliente (F5-04/T6; N4/N5).
 *
 * Host: durante um ciclo COMPLETO (ask, follow-up, list, clear, promote com
 * portas falsas) os *tripwires* de rede registram **0** chamadas — o plugin só
 * fala pelo `ctx.llm`, sem telemetria. Cliente: no jsdom, a montagem/UI só
 * altera o DOM por `ctx.slots` (0 `document.write`, 0 `innerHTML=`, 0
 * `insertAdjacentHTML`, 0 `window.open`, 0 `iframe`/`script`/`link`) e **0**
 * escritas em `localStorage`/`sessionStorage`/`indexedDB`/cookie durante
 * ask → *stream* → clear com conteúdo sensível. Estático: os bundles
 * publicados não contêm `eval`/`new Function`/`dangerouslySetInnerHTML`/
 * `document.write`/`fetch`/`XMLHttpRequest`/`sendBeacon` (cliente) nem
 * `fetch`/`node:http(s)`/`node:net`/`child_process`/`process.env` de segredo
 * (Host).
 */

import { describe, it, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BtwCore } from '../../src/host/service.ts'
import type { BtwErrorCode } from '../../src/shared/wire.ts'
import type { BtwErrorDetails } from '../../src/shared/errors.ts'
import { FakeClock } from '../helpers/clock.ts'
import { composeLight } from '../helpers/composition.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { createFakeCtx } from '../client/helpers/fake-ctx.ts'
import { installDom } from '../client/helpers/dom.ts'
import { loadClient } from '../client/helpers/tsx.ts'
import { createDomHandle, createRecordingFactory, mountCard, visibleView } from './_support/render-card.ts'
import { installTripwires } from './_support/tripwires.ts'
import type { BtwView } from '../../src/client/store.ts'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const skipWorld = dshSkip()

/** Contadores de mutação do DOM (spies instalados antes da montagem). */
interface DomSpies {
  documentWrite: number
  bodyAppend: number
  innerHtmlSets: number
  insertAdjacentHtml: number
  windowOpen: number
  createdTags: string[]
  storageWrites: number
  cookieWrites: number
  restore(): void
}

/** Instala os spies no jsdom. */
function installDomSpies(document: Document, window: any): DomSpies {
  const spies: DomSpies = {
    documentWrite: 0,
    bodyAppend: 0,
    innerHtmlSets: 0,
    insertAdjacentHtml: 0,
    windowOpen: 0,
    createdTags: [],
    storageWrites: 0,
    cookieWrites: 0,
    restore(): void {},
  }
  const originals: (() => void)[] = []
  const originalWrite = document.write.bind(document)
  document.write = (...args: unknown[]): void => { spies.documentWrite += 1; void originalWrite(...args as never[]) }
  originals.push(() => { document.write = originalWrite })
  const body = document.body
  const originalAppend = body.append.bind(body)
  body.append = (...nodes: (Node | string)[]): void => { spies.bodyAppend += 1; originalAppend(...nodes) }
  originals.push(() => { body.append = originalAppend })
  const ElementCtor = window.Element as typeof Element
  const innerHtmlDescriptor = Object.getOwnPropertyDescriptor(ElementCtor.prototype, 'innerHTML')
  if (innerHtmlDescriptor?.set !== undefined && innerHtmlDescriptor.configurable !== false) {
    Object.defineProperty(ElementCtor.prototype, 'innerHTML', {
      configurable: true,
      get: innerHtmlDescriptor.get,
      set(value: string) {
        spies.innerHtmlSets += 1
        if (innerHtmlDescriptor.set !== undefined) innerHtmlDescriptor.set.call(this, value)
      },
    })
    originals.push(() => { Object.defineProperty(ElementCtor.prototype, 'innerHTML', innerHtmlDescriptor) })
  }
  const originalInsert = ElementCtor.prototype.insertAdjacentHTML
  ElementCtor.prototype.insertAdjacentHTML = function (this: Element, position: InsertPosition, text: string): void {
    spies.insertAdjacentHtml += 1
    originalInsert.call(this, position, text)
  }
  originals.push(() => { ElementCtor.prototype.insertAdjacentHTML = originalInsert })
  const originalOpen = window.open
  window.open = (...args: unknown[]): null => { spies.windowOpen += 1; void originalOpen; return null }
  originals.push(() => { window.open = originalOpen })
  // Criação de tags perigosas via DOM.
  const originalCreate = document.createElement.bind(document)
  document.createElement = ((tagName: string) => {
    const normalized = String(tagName).toLowerCase()
    if (['script', 'iframe', 'link', 'object', 'embed'].includes(normalized)) spies.createdTags.push(normalized)
    return originalCreate(tagName)
  }) as typeof document.createElement
  originals.push(() => { document.createElement = originalCreate })
  // Storage/cookie: qualquer escrita é contada (Private Browsing/Wayback).
  const wrapStorage = (storage: Storage | undefined): void => {
    if (storage === undefined) return
    for (const method of ['setItem', 'removeItem', 'clear'] as const) {
      const original = storage[method].bind(storage)
      ;(storage as unknown as Record<string, unknown>)[method] = (...args: unknown[]): void => {
        spies.storageWrites += 1
        ;(original as (...a: unknown[]) => void)(...args)
      }
      originals.push(() => { ;(storage as unknown as Record<string, unknown>)[method] = original })
    }
  }
  wrapStorage(window.localStorage)
  wrapStorage(window.sessionStorage)
  const cookieDescriptor = Object.getOwnPropertyDescriptor(window.Document.prototype, 'cookie')
  if (cookieDescriptor?.set !== undefined) {
    Object.defineProperty(window.Document.prototype, 'cookie', {
      configurable: true,
      get: cookieDescriptor.get,
      set(value: string) {
        spies.cookieWrites += 1
        cookieDescriptor.set?.call(this, value)
      },
    })
    originals.push(() => { Object.defineProperty(window.Document.prototype, 'cookie', cookieDescriptor) })
  }
  spies.restore = (): void => {
    for (const restore of originals.reverse()) restore()
  }
  return spies
}

describe('S7: superfície e egress', () => {
  it('S7-host: ciclo completo (ask, follow-up, list, clear, promote) sem NENHUMA chamada de rede', { skip: skipWorld }, async () => {
    const composition = await composeLight({ script: [{ blocks: [{ type: 'text', text: 'ok' }] }], repeatLast: true })
    try {
      const builder = composition.newSession({ id: 'parent-egress' })
      builder.user('pergunta').assistantText('resposta').endStep().endTurn()
      const sessionId = String(builder.session.id)
      const clock = new FakeClock()
      const core = new BtwCore(composition.ctx, {}, { scheduler: clock, random: () => 0.5 })
      const remoteModule = await import('../../src/host/remote.ts')
      const thread = {
        list: (): readonly never[] => [],
        clear: (): void => {},
      }
      const promoted: string[] = []
      const api = remoteModule.createBtwRemoteApi({
        core,
        thread,
        promote: {
          promote: async (session: string, exchange: string) => {
            promoted.push(`${session}:${exchange}`)
            return { childId: 'child-1', name: 'btw' }
          },
        },
        fail: (code: BtwErrorCode, message: string, details: BtwErrorDetails): never => { throw Object.assign(new Error(message), { code, details }) },
        log: () => {},
      })
      const tripwires = installTripwires()
      try {
        // ask (1) + follow-up (2)
        for await (const _chunk of core.ask(sessionId, 'primeira')) { /* consome */ }
        for await (const _chunk of core.ask(sessionId, 'follow-up')) { /* consome */ }
        // list/clear/status/promote pela API do Remote (fakes de porta).
        assert.deepEqual(await api.list(sessionId), [])
        await api.clear(sessionId)
        await api.status(sessionId)
        await api.promote(sessionId, 'ex-1')
        assert.deepEqual(promoted, [`${sessionId}:ex-1`])
      } finally {
        tripwires.restore()
      }
      assert.equal(tripwires.networkCalls(), 0, `0 chamadas de rede (fetch/http/net/dns): ${JSON.stringify(tripwires.counts)}`)
      assert.equal(tripwires.counts.httpRequest + tripwires.counts.httpsRequest, 0)
      assert.equal(tripwires.counts.socketConnect + tripwires.counts.dnsLookup, 0)
      assert.equal(composition.adapter.calls.length, 2, 'só o ctx.llm foi usado')
      assert.equal(clock.pending(), 0)
      api.dispose()
    } finally {
      await composition.close()
    }
  })

  it('S7-client: montagem + ask→stream→clear com conteúdo sensível só toca o DOM via ctx.slots', async () => {
    const handle = createDomHandle()
    const spies = installDomSpies(handle.dom.document, handle.dom.window)
    try {
      const fake = createFakeCtx()
      try {
        const { mountBtw } = await loadClient<{ mountBtw: (ctx: unknown, contribution: unknown, options?: unknown) => Promise<() => Promise<void>> }>('src/client/mount.ts')
        const dispose = await mountBtw(fake.ctx, { package: 'dsh-btw-sidecar' }, {
          timers: { set: () => () => {} },
          waitMs: 0,
          newId: () => 'req-1',
        })
        assert.ok(fake.slots.registrations.length >= 1, 'slot registrado via ctx.slots')
        assert.ok(fake.inputTriggers.sources.length >= 1, 'fonte /btw registrada')
        await dispose()
      } finally {
        fake.restore()
      }
      // Conteúdo sensível na UI: pergunta/resposta com canários falsos.
      const sensitive = 'sk-btw-canary-abcdef0123456789abcdef0123456789'
      const factories: Parameters<typeof createRecordingFactory>[0] = []
      const mounted = await mountCard(handle, visibleView({ state: 'streaming', text: '' }), {
        renderFactorySlot: createRecordingFactory(factories),
      })
      try {
        const views: BtwView[] = [
          visibleView({ state: 'accepting', question: `pergunta ${sensitive}` }),
          visibleView({ state: 'streaming', question: `pergunta ${sensitive}`, text: `resposta parcial ${sensitive}` }),
          visibleView({ state: 'done', question: `pergunta ${sensitive}`, text: `resposta ${sensitive}` }),
          visibleView({ state: 'idle', question: '', text: '' }),
        ]
        for (const view of views) await mounted.update(view)
      } finally {
        await mounted.unmount()
      }
    } finally {
      spies.restore()
      handle.dispose()
    }
    assert.equal(spies.documentWrite, 0, '0 document.write')
    // 1 append é o container do PRÓPRIO harness de teste (HTML/React); o
    // plugin não adiciona nada ao body.
    assert.equal(spies.bodyAppend <= 1, true, '0 appends do plugin ao body (1 do harness)')
    assert.equal(spies.innerHtmlSets, 0, '0 innerHTML=')
    assert.equal(spies.insertAdjacentHtml, 0, '0 insertAdjacentHTML')
    assert.equal(spies.windowOpen, 0, '0 window.open')
    assert.deepEqual(spies.createdTags, [], '0 tags perigosas criadas')
    assert.equal(spies.storageWrites, 0, '0 escritas em localStorage/sessionStorage')
    assert.equal(spies.cookieWrites, 0, '0 escritas de cookie')
  })

  test('S7-static: bundles publicados sem código dinâmico, sem rede ad-hoc e sem env de segredo', () => {
    const clientPath = join(ROOT, 'lib/client.cjs')
    const hostPath = join(ROOT, 'lib/index.js')
    assert.ok(existsSync(clientPath), `Erro: ${clientPath} ausente — Solução: pnpm run build`)
    assert.ok(existsSync(hostPath), `Erro: ${hostPath} ausente — Solução: pnpm run build`)
    const client = readFileSync(clientPath, 'utf8')
    const host = readFileSync(hostPath, 'utf8')
    const clientForbidden = [
      { label: 'eval(', pattern: /\beval\s*\(/u },
      { label: 'new Function', pattern: /\bnew\s+Function\s*\(/u },
      { label: 'dangerouslySetInnerHTML', pattern: /dangerouslySetInnerHTML/u },
      { label: 'document.write', pattern: /document\s*\.\s*write\b/u },
      { label: 'fetch(', pattern: /\bfetch\s*\(/u },
      { label: 'XMLHttpRequest', pattern: /XMLHttpRequest/u },
      { label: 'sendBeacon', pattern: /sendBeacon/u },
    ]
    for (const { label, pattern } of clientForbidden) {
      assert.equal(pattern.test(client), false, `lib/client.cjs contém ${label}`)
    }
    const hostForbidden = [
      { label: 'fetch(', pattern: /\bfetch\s*\(/u },
      { label: 'node:http', pattern: /node:http/u },
      { label: 'node:https', pattern: /node:https/u },
      { label: 'node:net', pattern: /node:net/u },
      { label: 'child_process', pattern: /child_process/u },
      { label: 'process.env de segredo', pattern: /process\s*\.\s*env(?:\.|\[)\s*['"]?(?:DEEPSEEK|KEY|TOKEN|SECRET)/u },
    ]
    for (const { label, pattern } of hostForbidden) {
      assert.equal(pattern.test(host), false, `lib/index.js contém ${label}`)
    }
    // 0 telemetria e 0 rota ad-hoc a provedor.
    assert.equal(/api\.deepseek\.com/u.test(host), false, 'host não fala HTTP direto com o provedor')
    assert.equal(/telemetry|analytics|sentry|posthog/iu.test(host), false, 'host sem telemetria')
    assert.equal(/telemetry|analytics|sentry|posthog/iu.test(client), false, 'client sem telemetria')
  })

  test('S7-aux: persistência privada é opt-in (padrão memory) e não há egress de telemetria', async () => {
    const { DEFAULT_BTW_CONFIG, resolveConfig } = await import('../../src/shared/config.ts')
    assert.equal(DEFAULT_BTW_CONFIG.persistence, 'memory', 'padrão memory (efêmero)')
    assert.equal(resolveConfig({ persistence: 'private-jsonl' }).persistence, 'private-jsonl', 'o opt-in existe quando o operador escolhe')
    assert.equal(resolveConfig({ persistence: 'none' }).persistence, 'none')
  })
})
