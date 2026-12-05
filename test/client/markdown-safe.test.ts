/**
 * Suíte do sanitizador de Markdown do cartão `/btw` (F2-04, PASSO 5 — MS1…MS8).
 *
 * Oráculos independentes do algoritmo de edição:
 * (i) *reparse* com a mesma gramática GFM do DSH (`mdast-util-from-markdown` +
 * `mdast-util-gfm`): 0 nós `image`/`imageReference`/`html` e todo
 * `link`/`definition` absoluto passa por `toSafeUrl`;
 * (ii) **renderizador pior-caso da MESMA gramática** (`mdast-util-to-hast` +
 * `hast-util-to-html` com `allowDangerousHtml`) ⇒ `innerHTML` do jsdom;
 * (iii) **outro parser** (`marked`), só para o corpus curado (defesa em
 * profundidade: em entrada aleatória marked e micromark divergem de forma
 * legítima).
 *
 * Nada aqui usa rede; o corpus vive em `test/fixtures/security/{xss,
 * markdown-images}.json`.
 */

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import { toHast } from 'mdast-util-to-hast'
import { toHtml } from 'hast-util-to-html'
import { marked } from 'marked'
import type { Root, RootContent } from 'mdast'
import { installDom } from './helpers/dom.ts'
import type { InstalledDom } from './helpers/dom.ts'
import { loadClient } from './helpers/tsx.ts'

/** Forma do módulo sanitizador carregado da árvore transpilada. */
interface SanitizerModule {
  readonly sanitizeMarkdown: (source: string) => string
  readonly sanitizeMarkdownWithReport: (
    source: string,
    options?: { readonly parser?: (text: string) => Root },
  ) => { readonly text: string; readonly report: SanitizeReportShape }
  readonly toSafeUrl: (dest: string) => string | undefined
  readonly MAX_ROUNDS: number
}

/** Forma do relatório de sanitização. */
interface SanitizeReportShape {
  readonly images: number
  readonly html: number
  readonly links: number
  readonly definitions: number
  readonly rounds: number
  readonly failedClosed: boolean
}

/** Entrada do corpus de segurança. */
interface CorpusEntry {
  readonly id: string
  readonly category: string
  readonly md: string
  readonly mustContainText?: readonly string[]
  readonly mustNotInAttributes?: readonly string[]
  readonly unchanged?: boolean
}

/** Módulo sanitizador (carregado uma vez por arquivo de teste). */
const sanitizer = await loadClient<SanitizerModule>('src/client/markdown-safe.ts')

/** DOM instalado para os oráculos de renderização (file-scoped). */
let installed: InstalledDom

before(() => {
  installed = installDom()
})

after(() => {
  installed.uninstall()
})

/** Opções da gramática GFM — a MESMA base do renderizador do DSH. */
const GFM_OPTIONS = {
  extensions: [gfm({ singleTilde: false })],
  mdastExtensions: [gfmFromMarkdown()],
}

/**
 * Parseia um texto com a base GFM do DSH.
 * @param text - Markdown.
 * @returns a árvore mdast.
 */
function parseTree(text: string): Root {
  return fromMarkdown(text, GFM_OPTIONS)
}

/** Elementos que um Markdown pré-sanitizado nunca pode produzir. */
const FORBIDDEN_ELEMENTS = 'script,iframe,object,embed,img,svg,style,link,meta,form,input,base,picture,source,video,audio'

/** Atributos de URL verificados pelo oráculo de DOM. */
const URL_ATTRIBUTES: ReadonlySet<string> = new Set([
  'href', 'src', 'srcset', 'action', 'data', 'srcdoc', 'formaction', 'xlink:href', 'background', 'poster',
])

/** Esquemas aceitos num atributo de URL. */
const SAFE_SCHEMES: ReadonlySet<string> = new Set(['http', 'https', 'mailto'])

/**
 * Normaliza o valor de um atributo de URL como o navegador: remove tabulações,
 * quebras de linha e caracteres/controles iniciais.
 * @param value - valor bruto do atributo.
 * @returns o valor normalizado.
 */
function normalizeAttributeUrl(value: string): string {
  return value.replace(/[\t\n\r]/gu, '').replace(/^[\u0000-\u0020]+/u, '')
}

/**
 * Verifica um valor de atributo de URL: relativo (sem esquema e sem `//`) ou
 * com esquema `http`/`https`/`mailto`.
 * @param value - valor normalizado.
 * @returns `true` quando é seguro.
 */
function isSafeAttributeUrl(value: string): boolean {
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/u.exec(value)
  if (scheme !== null) {
    const protocol = scheme[1]
    return protocol !== undefined && SAFE_SCHEMES.has(protocol.toLowerCase())
  }
  return !value.startsWith('//')
}

/**
 * Concatena todos os nomes e valores de atributos do DOM (minúsculos).
 * @param root - elemento raiz do fragmento rendido.
 * @returns o texto de atributos para `mustNotInAttributes`.
 */
function attributesTextOf(root: Element): string {
  const parts: string[] = []
  const elements: Element[] = [root, ...root.querySelectorAll('*')]
  for (const element of elements) {
    for (const attribute of element.attributes) {
      parts.push(`${attribute.name.toLowerCase()}=${attribute.value.toLowerCase()}`)
    }
  }
  return parts.join('\n')
}

/**
 * Oráculo de DOM: sem elementos perigosos, sem atributos `on*` e nenhum
 * atributo de URL com esquema fora de `http`/`https`/`mailto`.
 * @param html - HTML do renderizador pior-caso.
 * @param label - rótulo do caso (mensagens de falha).
 * @returns a raiz do fragmento (para os `mustNotInAttributes`).
 */
function domChecks(html: string, label: string): Element {
  const root = installed.document.createElement('div')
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

/**
 * Renderiza o texto com o renderizador pior-caso da MESMA gramática (HTML cru
 * passa direto — é o teto do que o navegador veria).
 * @param text - Markdown.
 * @returns o HTML emitido.
 */
function worstCaseHtml(text: string): string {
  return toHtml(toHast(parseTree(text), { allowDangerousHtml: true }), { allowDangerousHtml: true })
}

/**
 * Renderiza o texto com o outro parser (`marked`, que NÃO sanitiza).
 * @param text - Markdown.
 * @returns o HTML emitido.
 */
function markedHtml(text: string): string {
  return marked.parse(text, { gfm: true, async: false })
}

/** Travessia genérica dos filhos mdast. */
function childrenOf(node: Root | RootContent): readonly RootContent[] {
  const children = (node as { readonly children?: readonly RootContent[] }).children
  return Array.isArray(children) ? children : []
}

/**
 * Oráculo (i): a árvore do texto sanitizado não tem nós perigosos e todo
 * link/definição absoluto é seguro.
 * @param node - nó atual.
 * @param label - rótulo do caso.
 */
function treeChecks(node: Root | RootContent, label: string): void {
  switch (node.type) {
    case 'image':
    case 'imageReference':
    case 'html':
      assert.fail(`${label}: nó ${node.type} sobreviveu à sanitização`)
      break
    case 'link':
    case 'definition': {
      let absolute = false
      try {
        void new URL(node.url)
        absolute = true
      } catch {
        absolute = false
      }
      if (absolute) {
        assert.notEqual(sanitizer.toSafeUrl(node.url), undefined, `${label}: URL insegura em ${node.type}: ${node.url}`)
      }
      break
    }
    default:
      break
  }
  for (const child of childrenOf(node)) treeChecks(child, label)
}

/**
 * Roda os oráculos (i)/(ii) e a idempotência de um texto sanitizado.
 * @param text - texto devolvido pelo sanitizador.
 * @param label - rótulo do caso.
 * @param withMarked - inclui o oráculo (iii).
 */
function assertSafe(text: string, label: string, withMarked = true): void {
  treeChecks(parseTree(text), label)
  domChecks(worstCaseHtml(text), `${label} [hast]`)
  if (withMarked) domChecks(markedHtml(text), `${label} [marked]`)
  assert.equal(sanitizer.sanitizeMarkdown(text), text, `${label}: sanitizador não é idempotente`)
}

/** Corpus curado (xss + imagens). */
function loadCorpus(): readonly CorpusEntry[] {
  const read = (name: string): readonly CorpusEntry[] => {
    const url = new URL(`../fixtures/security/${name}`, import.meta.url)
    const parsed: unknown = JSON.parse(readFileSync(url, 'utf8'))
    assert.ok(Array.isArray(parsed), `fixtures/${name} é um array`)
    return parsed as readonly CorpusEntry[]
  }
  return [...read('xss.json'), ...read('markdown-images.json')]
}

test('MS1: corpus curado neutralizado nos 3 oráculos, com controles intactos', async (t) => {
  const corpus = loadCorpus()
  assert.ok(corpus.length >= 40, `corpus com ≥ 40 entradas (tem ${corpus.length})`)
  const controls = corpus.filter((entry) => entry.unchanged === true)
  assert.ok(controls.length >= 4, `corpus com ≥ 4 controles (tem ${controls.length})`)
  const categories = new Set(corpus.map((entry) => entry.category))
  for (const required of ['script', 'handlers', 'iframe', 'embed-object', 'style-url', 'meta-refresh', 'form', 'html-comment', 'table-html', 'link-js', 'link-data', 'link-file', 'link-relative', 'autolink-js', 'definition-js', 'title-malicious', 'prompt-injection', 'control']) {
    assert.ok(categories.has(required), `categoria obrigatória presente: ${required}`)
  }
  for (const entry of corpus) {
    await t.test(`${entry.id} (${entry.category})`, () => {
      const { text, report } = sanitizer.sanitizeMarkdownWithReport(entry.md)
      assert.equal(report.failedClosed, false, `${entry.id}: caiu na falha fechada`)
      assertSafe(text, entry.id)
      for (const needle of entry.mustContainText ?? []) {
        assert.ok(text.includes(needle), `${entry.id}: texto visível perdeu "${needle}"`)
      }
      const attributes = attributesTextOf(domChecks(worstCaseHtml(text), `${entry.id} [hast attrs]`))
      for (const needle of entry.mustNotInAttributes ?? []) {
        assert.equal(attributes.includes(needle.toLowerCase()), false, `${entry.id}: "${needle}" apareceu num atributo`)
      }
      if (entry.unchanged === true) {
        assert.equal(text, entry.md, `${entry.id}: controle benigno alterado`)
      }
    })
  }
})

test('MS2: toSafeUrl aceita só http/https/mailto absolutas sem credenciais', () => {
  const cases: readonly { readonly dest: string; readonly expected: string | undefined }[] = [
    { dest: 'https://example.com/a?b=c&d=e', expected: 'https://example.com/a?b=c&d=e' },
    { dest: 'http://example.com', expected: 'http://example.com/' },
    { dest: 'https://example.com/x.png', expected: 'https://example.com/x.png' },
    { dest: 'mailto:a@b.co', expected: 'mailto:a@b.co' },
    { dest: 'MAILTO:A@B.CO', expected: 'mailto:A@B.CO' },
    { dest: 'HTTPS://EXAMPLE.COM/X', expected: 'https://example.com/X' },
    { dest: '  https://example.com/x  ', expected: 'https://example.com/x' },
    { dest: 'https://example.com/a(b)', expected: 'https://example.com/a(b)' },
    { dest: '', expected: undefined },
    { dest: '   ', expected: undefined },
    { dest: `https://example.com/${'a'.repeat(5000)}`, expected: undefined },
    { dest: 'javascript:alert(1)', expected: undefined },
    { dest: 'JaVaScRiPt:alert(1)', expected: undefined },
    { dest: 'java\tscript:alert(1)', expected: undefined },
    { dest: 'data:text/html;base64,AAAA', expected: undefined },
    { dest: 'vbscript:msgbox(1)', expected: undefined },
    { dest: 'file:///etc/passwd', expected: undefined },
    { dest: 'blob:https://evil/uuid', expected: undefined },
    { dest: 'ftp://example.com/x', expected: undefined },
    { dest: '//evil.example/x', expected: undefined },
    { dest: '/api/secret', expected: undefined },
    { dest: 'relative/path', expected: undefined },
    { dest: 'https://a@b', expected: undefined },
    { dest: 'https://user:pass@example.com/x', expected: undefined },
    { dest: 'https://trusted.com@evil.com/x', expected: undefined },
    { dest: 'https://', expected: undefined },
    { dest: '\u0000https://example.com', expected: undefined },
    { dest: 'https://example.com/\u007f', expected: undefined },
    { dest: 'C:\\Users\\me\\a.png', expected: undefined },
    { dest: 'about:blank', expected: undefined },
  ]
  for (const item of cases) {
    assert.deepEqual(sanitizer.toSafeUrl(item.dest), item.expected, `toSafeUrl(${JSON.stringify(item.dest)})`)
  }
})

test('MS3: todo prefixo de streaming passa nos oráculos sem falha fechada', () => {
  const document = [
    '# Título',
    '',
    '- item **forte**',
    '',
    '| a | b |',
    '| - | - |',
    '| 1 | 2 |',
    '',
    '```js',
    'const x = 1',
    '```',
    '',
    '[link](https://example.com/x)',
    '',
    '![img](http://evil/x.png)',
    '',
    '<div>',
    'bloco html',
    '</div>',
    '',
    '![depois](https://evil/y.png)',
    '',
    'nota[^1]',
    '',
    '[^1]: <script>alert(1)</script>',
  ].join('\n')
  for (let length = 0; length <= document.length; length += 3) {
    const prefix = document.slice(0, length)
    assert.doesNotThrow(() => sanitizer.sanitizeMarkdown(prefix), `prefixo ${length} não pode lançar`)
    const { text, report } = sanitizer.sanitizeMarkdownWithReport(prefix)
    assert.equal(report.failedClosed, false, `prefixo ${length} caiu na falha fechada`)
    assertSafe(text, `prefixo ${length}`, false)
  }
})

test('MS4: code/inlineCode preservados e nós sem position não duplicam o texto', () => {
  const inline = '`<script>alert(1)</script> e ![x](http://evil/x.png)`'
  assert.equal(sanitizer.sanitizeMarkdown(inline), inline)
  const fence = '```html\n<div>oi</div>\n<script>alert(1)</script>\n```'
  assert.equal(sanitizer.sanitizeMarkdown(fence), fence)

  const autolink = sanitizer.sanitizeMarkdown('www.example.com')
  assert.equal(autolink, 'www.example.com', 'link de autolink literal sem position não é editado')

  const source = 'https://x.example/a<b'
  const sanitized = sanitizer.sanitizeMarkdown(source)
  const occurrences = sanitized.split('https://x.example/a').length - 1
  assert.equal(occurrences, 1, `o texto não pode ser duplicado: ${sanitized}`)
  assert.ok(sanitized.length <= source.length + 8, `sem duplicação do documento: ${sanitized}`)
  assert.ok(sanitized.includes('&lt;b'), `o < vivo foi escapado: ${sanitized}`)
})

test('MS5: desempenho (fumaça) — ~200 KiB sanitizados dentro dos tetos', () => {
  // Fumaça de regressão CATASTRÓFICA, não o portão de performance: o K6 é medido
  // no F5-05 com metodologia própria. Os tetos são generosos de propósito para
  // não reprovar sob contenção de CPU (o Mac roda vários agentes em paralelo);
  // um comportamento superlinear de verdade estoura estes valores com folga.
  const link = '[link](https://example.com/a?b=1) '
  const image = '![i](http://evil/x.png) '
  const html = '<b onmouseover=alert(1)>texto</b> '
  const adversarialLine = `${link}${image}${html}\n`
  const repetitions = Math.ceil((200 * 1024) / adversarialLine.length)
  const adversarial = adversarialLine.repeat(repetitions)
  // Aquecimento (JIT), fora da medição: o teto mede o caso quente (stream real).
  sanitizer.sanitizeMarkdownWithReport(adversarialLine.repeat(200))
  const startedAdversarial = performance.now()
  const adversarialResult = sanitizer.sanitizeMarkdownWithReport(adversarial)
  const adversarialMs = performance.now() - startedAdversarial
  assert.equal(adversarialResult.report.failedClosed, false)
  assert.ok(adversarialMs < 12_000, `adversarial ~200 KiB em ${adversarialMs.toFixed(1)} ms (< 12000)`)

  const benignLine = 'Parágrafo com **forte**, `código` e [link](https://example.com/x). x<5 a&b.\n\n'
  const benign = benignLine.repeat(Math.ceil((200 * 1024) / benignLine.length))
  sanitizer.sanitizeMarkdown(benignLine.repeat(200))
  const startedBenign = performance.now()
  const benignResult = sanitizer.sanitizeMarkdown(benign)
  const benignMs = performance.now() - startedBenign
  assert.equal(benignResult, benign, 'documento benigno inalterado')
  assert.ok(benignMs < 4_000, `benigno ~200 KiB em ${benignMs.toFixed(1)} ms (< 4000)`)
})

test('MS6: parser que lança ou nunca estabiliza cai na falha fechada', () => {
  const throwing = sanitizer.sanitizeMarkdownWithReport('texto qualquer', {
    parser: (): Root => { throw new Error('parser quebrado') },
  })
  assert.equal(throwing.report.failedClosed, true)
  assert.match(throwing.text, /^```/u)
  assert.ok(throwing.text.includes('texto qualquer'), 'o texto original fica dentro da cerca')
  const tree = parseTree(throwing.text)
  const first = tree.children[0]
  assert.equal(first?.type, 'code', 'falha fechada vira bloco de código')
  assert.equal(first?.type === 'code' ? first.value : '', 'texto qualquer')

  // Parser que sempre muda o texto: remove o 1.º caractere a cada rodada.
  const shrinking = (text: string): Root => {
    const children: RootContent[] = text.length === 0
      ? []
      : [{
        type: 'definition',
        identifier: 'x',
        url: 'javascript:alert(1)',
        position: {
          start: { line: 1, column: 1, offset: 0 },
          end: { line: 1, column: 2, offset: 1 },
        },
      }]
    return { type: 'root', children }
  }
  const neverFixed = sanitizer.sanitizeMarkdownWithReport('abcdefgh', { parser: shrinking })
  assert.equal(neverFixed.report.failedClosed, true)
  assert.match(neverFixed.text, /^```/u)
  assert.ok(neverFixed.text.includes('abcdefgh'))
  assert.equal(sanitizer.MAX_ROUNDS, 4)
})

test('MS7: fuzz determinístico (≥ 1.000 documentos) sem exceção e com fallback < 1%', () => {
  const fragments = [
    '<', '>', '!', '[', ']', '(', ')', '\\', '`', '```', '*', '_', '|', '\n',
    'http://evil/x.png', 'javascript:alert(1)', '&#106;avascript:', '<img src=x onerror=1>',
    '<script>1</script>', '![a](', '](', '&lt;', '<!--', '-->', '[1]: javascript:1',
    '[x][1]', '![x][1]', '<https://ok.example>', '[^1]', '<iframe src=x>', '| a |', '| - |',
    'texto', 'a < b', 'x<5', '`code`', '~~x~~', '- item',
  ]
  let state = 0x5eed1234
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state
  }
  let failures = 0
  const total = 1000
  for (let index = 0; index < total; index += 1) {
    const count = 1 + (next() % 14)
    let document = ''
    for (let piece = 0; piece < count; piece += 1) {
      document += fragments[next() % fragments.length] ?? ''
      const separator = next() % 3
      document += separator === 0 ? '' : separator === 1 ? '\n' : ' '
    }
    const { text, report } = sanitizer.sanitizeMarkdownWithReport(document)
    if (report.failedClosed) failures += 1
    assert.doesNotThrow(() => sanitizer.sanitizeMarkdown(document), `fuzz ${index} lançou`)
    treeChecks(parseTree(text), `fuzz ${index}`)
    domChecks(worstCaseHtml(text), `fuzz ${index}`)
    assert.equal(sanitizer.sanitizeMarkdown(text), text, `fuzz ${index} não é idempotente`)
  }
  assert.ok(failures / total < 0.01, `taxa de fallback ${failures}/${total} (< 1%)`)
})

test('MS8: conteúdo benigno permanece byte a byte igual', () => {
  const benign = [
    '# Título\n\nParágrafo **forte** com *ênfase* e `código`.',
    '- item um\n- item dois\n\n1. a\n2. b',
    '| col | col |\n| - | - |\n| 1 | 2 |',
    '```ts\nconst el = <div>oi</div>\nconst tipo = Array<string>\nif (a < b && c > d) {}\n```',
    'Menor que x<5 e a&b continuam iguais.',
    '[http](https://example.com/a) e [mail](mailto:a@b.co) e <https://example.com/x>',
    '- [ ] tarefa\n- [x] feita',
    'snake_case_name e __forte__ e ~~riscado~~',
    '~~~\n![x](http://evil/x.png)\n~~~',
  ]
  assert.ok(benign.length >= 9)
  for (const document of benign) {
    assert.equal(sanitizer.sanitizeMarkdown(document), document, `benigno alterado: ${document.slice(0, 40)}`)
  }
})
