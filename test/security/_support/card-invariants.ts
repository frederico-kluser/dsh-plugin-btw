/**
 * Invariantes de renderização do cartão/modo expandido para a suíte S1
 * (F5-04): (b) *streaming* com todas as posições de corte e (c) sumidouros
 * não-Markdown.
 *
 * Monta os componentes REAIS via `_support/render-card.ts` (jsdom) e devolve
 * MEDIÇÕES; as asserções ficam nos testes (o helper não importa `node:test`).
 */

import { sanitizeMarkdown } from '../../../src/client/markdown-safe.ts'
import type { BtwExchange } from '../../../src/shared/wire.ts'
import {
  createDomHandle,
  createRecordingFactory,
  mountCard,
  mountExpanded,
  structuralSignature,
  visibleView,
} from './render-card.ts'
import type { FactoryRecord } from './render-card.ts'

/**
 * Elementos que uma string do modelo/usuário NUNCA pode virar no cartão. Os
 * glifos do próprio plugin (`svg[data-btw-glyph]`, desenhados em
 * `src/client/icons.tsx`) são cromagem constante — iguais com texto benigno ou
 * hostil — e ficam fora; qualquer outro `svg` continua contando.
 */
const DANGEROUS_ELEMENTS = 'script,iframe,img,svg:not([data-btw-glyph]),object,embed'

/** Payloads mais perigosos de ≤ 120 chars (todos do corpus ampliado). */
export const CARDS_MOST_DANGEROUS: readonly string[] = Object.freeze([
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '[x](javascript:alert(1))',
  '![x](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)',
  '<svg onload=alert(1)>',
  '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
  '[x](data:text/html,<script>alert(1)</script>)',
  '![x](http://evil.example/x.png)',
  '<details open ontoggle=alert(1)>',
  '![x](blob:https://evil.example/uuid)',
  '<a href="javascript:alert(1)">x</a>',
  '<math><mtext><script>alert(1)</script></mtext></math>',
])

/** Resultado de um caso de *streaming*. */
export interface StreamResult {
  /** Renders observados (cuts + final). */
  readonly renders: number
  /** Renders cujo Markdown NÃO era o do prefixo esperado. */
  readonly mismatches: number
}

/**
 * Renders do cartão para TODAS as posições de corte de `payload` em 2 deltas.
 *
 * Para cada corte `k` (0..len) renderiza o primeiro delta (`payload.slice(0,k)`)
 * e entrega o Markdown registrado pela Factory a `check`; ao fim renderiza o
 * texto INTEIRO e compara com `sanitizeMarkdown(payload)`.
 * @param payload - texto hostil.
 * @param check - asserção do chamador sobre o Markdown entregue (texto, rótulo).
 * @param options - `useFactory:false` monta sem Factory (prova do fallback cru).
 * @returns contadores e, sem Factory, o estado do DOM cru.
 */
export async function renderCardPayloads(
  payload: string,
  check: (text: string, label: string) => void,
  options: { readonly useFactory?: boolean } = {},
): Promise<StreamResult & { readonly dangerousElements: number; readonly hasEventAttributes: boolean; readonly textContent: string }> {
  const useFactory = options.useFactory ?? true
  const handle = createDomHandle()
  const factories: FactoryRecord[] = []
  const factory = createRecordingFactory(factories)
  const mounted = await mountCard(
    handle,
    visibleView({ state: 'streaming', text: '' }),
    useFactory ? { renderFactorySlot: factory } : {},
  )
  let renders = 0
  let mismatches = 0
  try {
    for (let cut = 0; cut <= payload.length; cut += 1) {
      const prefix = payload.slice(0, cut)
      await mounted.update(visibleView({ state: 'streaming', text: prefix }))
      renders += 1
      if (useFactory) {
        const recorded = mounted.lastFactory()
        const expected = sanitizeMarkdown(prefix)
        if (recorded === undefined || recorded.props.text !== expected) {
          mismatches += 1
        } else {
          check(recorded.props.text, `cut ${cut}/${payload.length}`)
        }
      }
    }
    await mounted.update(visibleView({ state: 'streaming', text: payload }))
    renders += 1
    if (useFactory) {
      const recorded = mounted.lastFactory()
      const expected = sanitizeMarkdown(payload)
      if (recorded === undefined || recorded.props.text !== expected) mismatches += 1
      else check(recorded.props.text, 'texto inteiro')
    } else {
      const root = mounted.container.querySelector('[data-btw-card]') ?? mounted.container
      // Os glifos do próprio cartão (`svg[data-btw-glyph]`, ícones dos botões) são
      // cromagem constante do plugin, nunca derivada do texto: ficam fora da contagem.
      const dangerous = root.querySelectorAll(DANGEROUS_ELEMENTS)
      let events = 0
      for (const element of [root, ...root.querySelectorAll('*')]) {
        for (const attribute of (element as Element).attributes) {
          if (attribute.name.toLowerCase().startsWith('on')) events += 1
        }
      }
      return {
        renders,
        mismatches,
        dangerousElements: dangerous.length,
        hasEventAttributes: events > 0,
        textContent: root.textContent ?? '',
      }
    }
    return {
      renders,
      mismatches,
      dangerousElements: 0,
      hasEventAttributes: false,
      textContent: mounted.container.textContent ?? '',
    }
  } finally {
    await mounted.unmount()
    handle.dispose()
  }
}

/** Resultado da invariância estrutural dos sumidouros não-Markdown. */
export interface StructuralResult {
  readonly benignSignature: readonly string[]
  readonly hostileSignature: readonly string[]
  readonly eventAttributes: number
  readonly questionText: string
  readonly errorText: string
  readonly rawHtmlElements: number
}

/** View de erro/fio usada nos dois casos (benigno × hostil). */
function viewWithString(text: string): Parameters<typeof visibleView>[0] {
  const thread: BtwExchange[] = [{
    id: 'ex-1',
    question: text,
    answer: 'resposta',
    at: '2026-12-04T00:00:00.000Z',
    openTurn: false,
  }]
  return {
    state: 'error',
    visible: true,
    question: text,
    reasoning: '',
    text: '',
    error: { code: 'btw/internal', message: text },
    thread,
  }
}

/**
 * Compara a árvore do MESMO componente renderizado com string BENIGNA e com
 * string HOSTIL de mesmo comprimento.
 * @param component - `card` ou `expanded`.
 * @param hostile - string hostil (a benigna é `'z'` repetido).
 * @returns as assinaturas e os contadores de segurança.
 */
export async function renderStructuralInvariant(
  component: 'card' | 'expanded',
  hostile: string,
): Promise<StructuralResult> {
  const benign = 'z'.repeat(hostile.length)
  const measure = async (text: string): Promise<{ signature: readonly string[]; container: Element }> => {
    const handle = createDomHandle()
    try {
      const factories: FactoryRecord[] = []
      const factory = createRecordingFactory(factories)
      const mounted = component === 'card'
        ? await mountCard(handle, visibleView(viewWithString(text)), { renderFactorySlot: factory })
        : await mountExpanded(handle, visibleView(viewWithString(text)), { renderFactorySlot: factory })
      try {
        const root = mounted.container.querySelector('[data-btw-card], [data-btw-expanded]') ?? mounted.container
        return { signature: structuralSignature(root), container: root }
      } finally {
        await mounted.unmount()
      }
    } finally {
      handle.dispose()
    }
  }
  const benignMeasured = await measure(benign)
  const hostileMeasured = await measure(hostile)
  const container = hostileMeasured.container
  let eventAttributes = 0
  for (const element of [container, ...container.querySelectorAll('*')]) {
    for (const attribute of (element as Element).attributes) {
      if (attribute.name.toLowerCase().startsWith('on')) eventAttributes += 1
    }
  }
  const questionText = container.querySelector('[data-testid="btw-question"]')?.textContent ?? ''
  const errorText = container.querySelector('[data-testid="btw-error"]')?.textContent ?? ''
  const rawHtmlElements = container.querySelectorAll(DANGEROUS_ELEMENTS).length
  return {
    benignSignature: benignMeasured.signature,
    hostileSignature: hostileMeasured.signature,
    eventAttributes,
    questionText,
    errorText,
    rawHtmlElements,
  }
}
