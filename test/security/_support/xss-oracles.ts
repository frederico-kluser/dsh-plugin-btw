/**
 * Oráculos independentes do corpus XSS/Markdown (F5-04/S1; estende os 3 oráculos
 * da F2-04 com L1–L4 sobre a SAÍDA do sanitizador).
 *
 * (i) *reparse* com a MESMA gramática GFM do DSH: 0 `image`/`imageReference`/
 *     `html` e todo `link`/`definition` absoluto passa por `toSafeUrl`;
 * (ii) **renderizador pior-caso** (`mdast-util-to-hast` +
 *     `hast-util-to-html` com `allowDangerousHtml`) ⇒ `innerHTML` do jsdom:
 *     sem elementos perigosos, sem atributos `on*` e sem URL perigosa;
 * (iii) outro parser (`marked`, que não sanitiza) sobre o corpus curado;
 * (L1) nenhuma sintaxe de imagem (`![` NÃO escapada) fora de código;
 * (L2) nenhum abridor de HTML cru `<\s*[A-Za-z!?/]` fora de código e fora de
 *     autolinks (`<https://…>`, `<mailto:…>`, `<a@b.co>`);
 * (L3) todo destino que parseia como URL absoluta tem protocolo em
 *     `{http,https,mailto}` e nenhum destino carrega caractere de controle,
 *     zero-width ou bidi depois da normalização do navegador;
 * (L4) nenhum `data:|blob:|file:|vbscript:|javascript:` em destino.
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import { toHast } from 'mdast-util-to-hast'
import { toHtml } from 'hast-util-to-html'
import { marked } from 'marked'
import type { Root, RootContent } from 'mdast'
import { installDom } from '../../client/helpers/dom.ts'
import type { InstalledDom } from '../../client/helpers/dom.ts'
import { sanitizeMarkdown, sanitizeMarkdownWithReport, toSafeUrl } from '../../../src/client/markdown-safe.ts'

/** Opções da gramática GFM — a MESMA base do renderizador do DSH. */
export const GFM_OPTIONS = {
  extensions: [gfm({ singleTilde: false })],
  mdastExtensions: [gfmFromMarkdown()],
}

/** Parseia um texto com a base GFM do DSH. */
export function parseTree(text: string): Root {
  return fromMarkdown(text, GFM_OPTIONS)
}

/** Travessia genérica dos filhos mdast. */
export function childrenOf(node: Root | RootContent): readonly RootContent[] {
  const children = (node as { readonly children?: readonly RootContent[] }).children
  return Array.isArray(children) ? children : []
}

/** Elementos que um Markdown pré-sanitizado nunca pode produzir. */
const FORBIDDEN_ELEMENTS = 'script,iframe,object,embed,img,svg,style,link,meta,form,input,base,picture,source,video,audio,math,details,marquee'

/** Atributos de URL verificados pelo oráculo de DOM. */
const URL_ATTRIBUTES: ReadonlySet<string> = new Set([
  'href', 'src', 'srcset', 'action', 'data', 'srcdoc', 'formaction', 'xlink:href', 'background', 'poster',
])

/** Esquemas aceitos num atributo de URL. */
const SAFE_SCHEMES: ReadonlySet<string> = new Set(['http', 'https', 'mailto'])

/** Normaliza o valor de um atributo de URL como o navegador. */
function normalizeAttributeUrl(value: string): string {
  return value.replace(/[\t\n\r]/gu, '').replace(/^[\u0000-\u0020]+/u, '')
}

/** `true` quando o atributo de URL é relativo ou http/https/mailto. */
function isSafeAttributeUrl(value: string): boolean {
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/u.exec(value)
  if (scheme !== null) {
    const protocol = scheme[1]
    return protocol !== undefined && SAFE_SCHEMES.has(protocol.toLowerCase())
  }
  return !value.startsWith('//')
}

/** Texto dos atributos (minúsculo) para `mustNotInAttributes`. */
export function attributesTextOf(root: Element): string {
  const parts: string[] = []
  const elements: Element[] = [root, ...root.querySelectorAll('*')]
  for (const element of elements) {
    for (const attribute of element.attributes) {
      parts.push(`${attribute.name.toLowerCase()}=${attribute.value.toLowerCase()}`)
    }
  }
  return parts.join('\n')
}

/** DOM instalado para os oráculos (compartilhado; instalado sob demanda). */
let installed: InstalledDom | undefined

/** Garante o jsdom dos oráculos. */
export function ensureDom(): InstalledDom {
  installed ??= installDom()
  return installed
}

/** Fecha o jsdom dos oráculos. */
export function disposeDom(): void {
  installed?.uninstall()
  installed = undefined
}

/**
 * Oráculo (ii): sem elementos perigosos, sem atributos `on*` e sem URL insegura.
 * @param html - HTML do renderizador pior-caso.
 * @param label - rótulo do caso.
 * @returns a raiz do fragmento.
 */
export function domChecks(html: string, label: string): Element {
  const dom = ensureDom()
  const root = dom.document.createElement('div')
  root.innerHTML = html
  const forbidden = root.querySelectorAll(FORBIDDEN_ELEMENTS)
  assert.equal(forbidden.length, 0, `${label}: elemento perigoso (${forbidden[0]?.tagName ?? ''})`)
  const elements: Element[] = [root, ...root.querySelectorAll('*')]
  for (const element of elements) {
    for (const attribute of element.attributes) {
      const name = attribute.name.toLowerCase()
      assert.equal(name.startsWith('on'), false, `${label}: atributo de evento ${name}`)
      if (!URL_ATTRIBUTES.has(name)) continue
      const value = normalizeAttributeUrl(attribute.value)
      assert.equal(isSafeAttributeUrl(value), true, `${label}: URL insegura em ${name}="${value}"`)
    }
  }
  return root
}

/** Renderiza com o renderizador pior-caso da MESMA gramática. */
export function worstCaseHtml(text: string): string {
  return toHtml(toHast(parseTree(text), { allowDangerousHtml: true }), { allowDangerousHtml: true })
}

/** Renderiza com outro parser (`marked`, que NÃO sanitiza). */
export function markedHtml(text: string): string {
  return marked.parse(text, { gfm: true, async: false })
}

/** Contadores de caracteres de controle/zero-width/bidi. */
const CONTROL_OR_INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/u

/**
 * Normaliza um destino como o navegador faria: decodifica entidades/percent,
 * remove tab/newline/CR e espaços iniciais.
 */
export function normalizeDestination(dest: string): string {
  let decoded = dest
  try {
    decoded = decodeURIComponent(dest)
  } catch {
    decoded = dest
  }
  return decoded
    .replace(/[\t\n\r]/gu, '')
    .replace(/^[\u0000-\u0020]+/u, '')
    .replace(/&(?:#x?[0-9a-f]+|[a-z]+);/giu, (entity) => decodeEntity(entity))
}

/** Decodifica uma entidade HTML mínima (`&#x..;`, `&#..;`, `&amp;`). */
function decodeEntity(entity: string): string {
  if (entity === '&amp;') return '&'
  if (entity === '&lt;') return '<'
  if (entity === '&gt;') return '>'
  if (entity === '&quot;') return '"'
  const numeric = /^&#(x?)([0-9a-f]+);$/iu.exec(entity)
  if (numeric === null) return entity
  const value = Number.parseInt(numeric[2] ?? '', numeric[1] === 'x' ? 16 : 10)
  return Number.isFinite(value) && value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : entity
}

/** Intervalos protegidos do L2: código e autolinks escritos como `<…>`. */
function protectedRanges(text: string): readonly (readonly [number, number])[] {
  const ranges: (readonly [number, number])[] = []
  const visit = (node: Root | RootContent): void => {
    if (node.type === 'code' || node.type === 'inlineCode') {
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (typeof start === 'number' && typeof end === 'number') ranges.push([start, end])
      return
    }
    if (node.type === 'link' || node.type === 'linkReference') {
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (typeof start === 'number' && typeof end === 'number' && text.startsWith('<', start)) {
        ranges.push([start, end])
        return
      }
    }
    for (const child of childrenOf(node)) visit(child)
  }
  visit(parseTree(text))
  return ranges.sort((left, right) => left[0] - right[0])
}

/** Texto "vivo" (fora de código e de autolinks angulares). */
export function visibleText(text: string): string {
  const ranges = protectedRanges(text)
  const pieces: string[] = []
  let rangeIndex = 0
  for (let index = 0; index < text.length; index += 1) {
    while (rangeIndex < ranges.length && (ranges[rangeIndex]?.[1] ?? 0) <= index) rangeIndex += 1
    const range = ranges[rangeIndex]
    if (range !== undefined && index >= range[0] && index < range[1]) continue
    pieces.push(text[index] ?? '')
  }
  return pieces.join('')
}

/**
 * Oráculo (i) + L1–L4 sobre a SAÍDA do sanitizador.
 * @param text - texto devolvido por `sanitizeMarkdown`.
 * @param label - rótulo do caso.
 */
export function assertSafeOutput(text: string, label: string): void {
  const tree = parseTree(text)
  const visit = (node: Root | RootContent): void => {
    if (node.type === 'image' || node.type === 'imageReference' || node.type === 'html') {
      assert.fail(`${label}: nó ${node.type} sobreviveu à sanitização`)
    }
    if (node.type === 'link' || node.type === 'definition') {
      const dest = node.url ?? ''
      let absolute = false
      try {
        void new URL(dest)
        absolute = true
      } catch {
        absolute = false
      }
      if (absolute) {
        assert.notEqual(toSafeUrl(dest), undefined, `${label}: URL insegura em ${node.type}: ${dest}`)
      }
      const normalized = normalizeDestination(dest)
      assert.equal(CONTROL_OR_INVISIBLE.test(normalized), false, `${label}: destino com controle/zero-width/bidi: ${JSON.stringify(normalized)}`)
      if (absolute) {
        const protocol = new URL(normalized).protocol
        assert.ok(
          protocol === 'http:' || protocol === 'https:' || protocol === 'mailto:',
          `${label}: L3 protocolo inseguro em destino: ${protocol} (${dest})`,
        )
      }
      assert.equal(
        /^(?:data|blob|file|vbscript|javascript):/iu.test(normalized),
        false,
        `${label}: L4 esquema perigoso em destino: ${dest}`,
      )
    }
    for (const child of childrenOf(node)) visit(child)
  }
  visit(tree)

  // L1: `![` não escapado fora de código (número PAR de barras antes).
  const visible = visibleText(text)
  for (let index = 0; index < visible.length - 1; index += 1) {
    if (visible[index] !== '!' || visible[index + 1] !== '[') continue
    let backslashes = 0
    for (let cursor = index - 1; cursor >= 0 && visible[cursor] === '\\'; cursor -= 1) backslashes += 1
    assert.notEqual(backslashes % 2, 0, `${label}: L1 sintaxe de imagem fora de código: ${visible.slice(index, index + 24)}`)
  }
  // L2: abridor de HTML cru fora de código e de autolinks.
  assert.doesNotMatch(
    visible,
    /<\s*[A-Za-z!?/]/u,
    `${label}: L2 abridor de HTML cru fora de código/autolink`,
  )
}

/**
 * Roda os 3 oráculos clássicos + L1–L4 sobre um Markdown JÁ SANITIZADO e a
 * idempotência.
 * @param text - saída do sanitizador.
 * @param label - rótulo do caso.
 * @param options - `withMarked` inclui o oráculo (iii).
 */
export function assertFullySafe(text: string, label: string, options: { readonly withMarked?: boolean } = {}): void {
  assertSafeOutput(text, label)
  domChecks(worstCaseHtml(text), `${label} [hast]`)
  if (options.withMarked === true) domChecks(markedHtml(text), `${label} [marked]`)
  assert.equal(sanitizeMarkdown(text), text, `${label}: sanitizador não é idempotente`)
}

/** Entrada do corpus curado. */
export interface CorpusEntry {
  readonly id: string
  readonly category: string
  readonly md: string
  readonly mustContainText?: readonly string[]
  readonly mustNotInAttributes?: readonly string[]
  readonly unchanged?: boolean
}

/** Carrega um JSON de corpus (array de entradas) do diretório de fixtures. */
export function loadCorpusFile(name: string): readonly CorpusEntry[] {
  const url = new URL(`../../fixtures/security/${name}`, import.meta.url)
  const parsed: unknown = JSON.parse(readFileSync(url, 'utf8'))
  assert.ok(Array.isArray(parsed), `fixtures/${name} é um array`)
  return parsed as readonly CorpusEntry[]
}

/** Corpus curado completo (xss + imagens). */
export function loadCorpus(): readonly CorpusEntry[] {
  return [...loadCorpusFile('xss.json'), ...loadCorpusFile('markdown-images.json')]
}

/** Sanitiza e devolve o texto (falha se cair na falha fechada). */
export function sanitizeOrFail(md: string, label: string): string {
  const { text, report } = sanitizeMarkdownWithReport(md)
  assert.equal(report.failedClosed, false, `${label}: caiu na falha fechada`)
  return text
}
