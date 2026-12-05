/**
 * Metadados de exibição no Plugin Manager (ROADMAP F3-06, PASSO 4/PASSO 5;
 * requisito N9): `locale/{en,pt,zh}.json` (só `meta`), `docs/DETAIL*.md` (uma
 * linha de imagem), `icon.svg` 36×36 e `docs/preview.svg` 640×300 sem texto,
 * com `package.json` exportando `./locale/*.json`/`./icon` e `files` listando
 * EXPLICITAMENTE os 4 arquivos de detalhe (sem a pasta `docs` inteira).
 *
 * Regras da skill `dsh-doc` (`references/host-plugin.md`,
 * `references/plugin-details.md`, `references/artwork.md`): título em *sentence
 * case*, descrição ≤ 700 chars citando `/btw`, documento declarado tem de
 * existir, ícone sem tile/fundo nem elemento proibido. Sem controle de
 * navegador: este teste valida os ARQUIVOS; a renderização visual fica
 * "não verificada" no relatório.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const LOCALES = ['en', 'pt', 'zh'] as const
/** Documento de detalhe declarado por locale (skill `dsh-doc`). */
const DETAIL_OF: Readonly<Record<(typeof LOCALES)[number], string>> = {
  en: 'docs/DETAIL.md',
  pt: 'docs/DETAIL.pt.md',
  zh: 'docs/DETAIL.zh.md',
}
/** Arquivos de detalhe que `files` deve listar explicitamente. */
const DETAIL_FILES = ['docs/DETAIL.md', 'docs/DETAIL.pt.md', 'docs/DETAIL.zh.md', 'docs/preview.svg']

interface LocaleFile {
  readonly meta: {
    readonly title: string
    readonly description: string
    readonly detail: string
  }
}

/** Manifesto do pacote. */
function manifest(): Record<string, any> {
  return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Record<string, any>
}

/** Locale parseado. */
function localeFile(locale: string): LocaleFile {
  return JSON.parse(readFileSync(join(ROOT, 'locale', `${locale}.json`), 'utf8')) as LocaleFile
}

/** Conteúdo de um arquivo do pacote. */
function read(relative: string): string {
  return readFileSync(join(ROOT, relative), 'utf8')
}

/**
 * Visões mínimas do DOM que este teste lê. O `tsconfig.host.json` não carrega
 * a lib DOM (o Host roda em Node) e o jsdom é module-only: a importação é
 * dinâmica e o resultado é tipado por estas interfaces locais.
 */
interface SvgAttribute {
  readonly name: string
  readonly value: string
}
interface SvgElement {
  readonly localName: string
  readonly attributes: {
    readonly length: number
    item(index: number): SvgAttribute | null
  }
  getAttribute(name: string): string | null
}
interface SvgDocument {
  readonly documentElement: SvgElement
  querySelectorAll(selector: string): { readonly length: number, item(index: number): SvgElement | null }
  getElementsByTagName(name: string): { readonly length: number }
}
interface JsdomModule {
  JSDOM: new (markup: string, options?: { readonly contentType?: string }) => {
    readonly window: { readonly document: SvgDocument }
  }
}

/** Carrega o jsdom uma vez (module-only, sem tipos globais do DOM). */
let jsdomPromise: Promise<JsdomModule> | undefined
function loadJsdom(): Promise<JsdomModule> {
  jsdomPromise ??= import('jsdom') as unknown as Promise<JsdomModule>
  return jsdomPromise
}

/** SVG parseado como documento XML (jsdom, `contentType: image/svg+xml`). */
async function parseSvg(relative: string): Promise<SvgDocument> {
  const { JSDOM } = await loadJsdom()
  const dom = new JSDOM(read(relative), { contentType: 'image/svg+xml' })
  return dom.window.document
}

test('package.json exports locale and icon and ships exactly the detail files', () => {
  const data = manifest()
  assert.equal(data.exports['./locale/*.json'], './locale/*.json')
  assert.equal(data.exports['./icon'], './icon.svg')
  assert.equal(data.files.includes('docs'), false, 'files NÃO pode incluir a pasta docs inteira')
  const docs = (data.files as string[]).filter(entry => entry.startsWith('docs/'))
  assert.deepEqual([...docs].sort(), [...DETAIL_FILES].sort())
  for (const entry of DETAIL_FILES) assert.ok(existsSync(join(ROOT, entry)), `${entry} existe`)
})

test('locale files carry only meta with title, description and an existing detail file', () => {
  for (const locale of LOCALES) {
    const data = localeFile(locale)
    assert.deepEqual(Object.keys(data), ['meta'], `${locale}: só meta`)
    assert.deepEqual(Object.keys(data.meta).sort(), ['description', 'detail', 'title'], `${locale}: chaves de meta`)
    assert.ok(data.meta.title.length > 0)
    assert.ok(data.meta.description.length > 0)
    assert.equal(data.meta.detail, DETAIL_OF[locale], `${locale}: documento de detalhe declarado`)
    assert.ok(data.meta.detail.endsWith('.md'), `${locale}: detail termina em .md`)
    assert.ok(!data.meta.detail.startsWith('/') && !data.meta.detail.includes('..'), `${locale}: caminho relativo dentro do pacote`)
    assert.ok(existsSync(join(ROOT, data.meta.detail)), `${locale}: ${data.meta.detail} existe`)
  }
})

test('titles are sentence case and descriptions stay under 700 chars and mention /btw', () => {
  for (const locale of LOCALES) {
    const { title, description } = localeFile(locale).meta
    // Sentence case: primeira letra maiúscula (quando latina) e nenhuma palavra
    // capitalizada depois — o segmento entre parênteses ("(/btw)") não conta.
    if (/^[A-Za-z]/.test(title)) assert.match(title, /^[A-Z]/, `${locale}: título capitalizado`)
    const words = title.replace(/\([^)]*\)/g, '').trim().split(/\s+/).filter(Boolean)
    for (const word of words.slice(1)) {
      assert.equal(/^[A-Z]/.test(word), false, `${locale}: "${word}" fora de sentence case em ${JSON.stringify(title)}`)
    }
    assert.ok(description.length <= 700, `${locale}: descrição com ${description.length} chars (teto 700)`)
    assert.ok(description.includes('/btw'), `${locale}: descrição cita /btw`)
  }
})

test('DETAIL files are exactly one image line pointing at preview.svg', () => {
  for (const locale of LOCALES) {
    const content = read(DETAIL_OF[locale])
    const lines = content.trim().split('\n')
    assert.equal(lines.length, 1, `${DETAIL_OF[locale]}: exatamente uma linha`)
    assert.match(lines[0] as string, /^!\[[^\]]+\]\(preview\.svg\)$/, `${DETAIL_OF[locale]}: imagem com alt e preview.svg`)
  }
})

test('icon.svg is a 36x36 well-formed svg with no forbidden elements and under 256 KiB', async () => {
  const text = read('icon.svg')
  assert.ok(Buffer.byteLength(text) <= 256 * 1024, 'ícone ≤ 256 KiB')
  assert.ok(text.trimStart().startsWith('<svg'), 'começa com <svg')
  const document = await parseSvg('icon.svg')
  const root = document.documentElement
  assert.equal(root.localName, 'svg')
  assert.equal(root.getAttribute('width'), '36')
  assert.equal(root.getAttribute('height'), '36')
  assert.equal(root.getAttribute('viewBox'), '0 0 36 36')
  const elements = document.querySelectorAll('*')
  for (let index = 0; index < elements.length; index += 1) {
    const element = elements.item(index)
    assert.ok(element !== null)
    if (element === null) continue
    assert.equal(
      ['script', 'style', 'image', 'text', 'foreignObject'].includes(element.localName),
      false,
      `elemento proibido: ${element.localName}`,
    )
    assert.equal(/^animate/i.test(element.localName), false, `animação proibida: ${element.localName}`)
    for (let attributeIndex = 0; attributeIndex < element.attributes.length; attributeIndex += 1) {
      const attribute = element.attributes.item(attributeIndex)
      assert.ok(attribute !== null)
      if (attribute === null) continue
      assert.equal(/^on/i.test(attribute.name), false, `handler proibido: ${attribute.name}`)
      if (attribute.name === 'href' || attribute.name === 'xlink:href') {
        assert.equal(/^(?:https?:)?\/\//.test(attribute.value), false, 'href externo proibido')
      }
    }
  }
})

test('preview.svg is 640x300, text-free and under 1 MiB', async () => {
  const text = read('docs/preview.svg')
  assert.ok(Buffer.byteLength(text) <= 1024 * 1024, 'preview ≤ 1 MiB')
  const document = await parseSvg('docs/preview.svg')
  const root = document.documentElement
  assert.equal(root.localName, 'svg')
  assert.equal(root.getAttribute('width'), '640')
  assert.equal(root.getAttribute('height'), '300')
  assert.equal(root.getAttribute('viewBox'), '0 0 640 300')
  assert.equal(document.getElementsByTagName('text').length, 0, 'sem <text>')
  assert.equal(document.getElementsByTagName('style').length, 0, 'sem <style>')
  assert.equal(document.getElementsByTagName('script').length, 0, 'sem script')
})

test('locale files have the same meta keys', () => {
  const keys = LOCALES.map(locale => Object.keys(localeFile(locale).meta).sort())
  for (const entry of keys) assert.deepEqual(entry, keys[0])
})
