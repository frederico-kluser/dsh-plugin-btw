/**
 * jsdom para os testes de cliente (T8): instala os globais que o React/tsdown
 * esperam e `IS_REACT_ACT_ENVIRONMENT`, e restaura tudo no `uninstall()`.
 *
 * O `navigator` do Node 24 é um getter global: trocá-lo exige
 * `Object.defineProperty`, não atribuição.
 */

import { JSDOM } from 'jsdom'

/** Handle de uma instalação de DOM. */
export interface InstalledDom {
  readonly dom: JSDOM
  readonly window: Window
  readonly document: Document
  /** Restaura os globais anteriores e fecha o jsdom (idempotente). */
  uninstall(): void
}

/** Globais instalados/restaurados pelo {@link installDom}. */
const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'KeyboardEvent', 'Event', 'Node'] as const

/** Valor anterior de um global (ou `undefined` quando não existia). */
type PreviousGlobal = { readonly had: false } | { readonly had: true; readonly value: unknown }

/** Lê o valor anterior de um global, sem lançar. */
function previousOf(name: string): PreviousGlobal {
  try {
    const had = Object.hasOwn(globalThis, name) || name in globalThis
    return had ? { had: true, value: (globalThis as unknown as Record<string, unknown>)[name] } : { had: false }
  } catch {
    return { had: false }
  }
}

/**
 * Cria um jsdom e o instala como globais do processo.
 * @param html - HTML inicial do documento (default: container vazio).
 * @returns o handle para `uninstall()`.
 */
export function installDom(html = '<!doctype html><html><body><div id="root"></div></body></html>'): InstalledDom {
  const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true })
  const previous = new Map<string, PreviousGlobal>()
  for (const name of GLOBALS) previous.set(name, previousOf(name))
  const globalRecord = globalThis as unknown as Record<string, unknown>
  globalRecord['window'] = dom.window
  globalRecord['document'] = dom.window.document
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  })
  globalRecord['HTMLElement'] = dom.window.HTMLElement
  globalRecord['KeyboardEvent'] = dom.window.KeyboardEvent
  globalRecord['Event'] = dom.window.Event
  globalRecord['Node'] = dom.window.Node
  const previousAct = previousOf('IS_REACT_ACT_ENVIRONMENT')
  globalRecord['IS_REACT_ACT_ENVIRONMENT'] = true
  let uninstalled = false
  return {
    dom,
    window: dom.window as unknown as Window,
    document: dom.window.document,
    uninstall(): void {
      if (uninstalled) return
      uninstalled = true
      for (const name of GLOBALS) {
        const saved = previous.get(name)
        if (saved === undefined || !saved.had) {
          try {
            delete globalRecord[name]
          } catch {
            /* global não configurável: nada a fazer */
          }
          continue
        }
        if (name === 'navigator') {
          Object.defineProperty(globalThis, 'navigator', { value: saved.value, configurable: true, writable: true })
        } else {
          globalRecord[name] = saved.value
        }
      }
      if (!previousAct.had) delete globalRecord['IS_REACT_ACT_ENVIRONMENT']
      else globalRecord['IS_REACT_ACT_ENVIRONMENT'] = previousAct.value
      dom.window.close()
    },
  }
}
