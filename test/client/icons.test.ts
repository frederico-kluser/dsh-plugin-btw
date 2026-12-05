/**
 * Glifos próprios do cartão — `src/client/icons.tsx`.
 *
 * Cobre o contrato que o resto do cliente assume: todo glifo é decorativo
 * (`aria-hidden`, nome acessível fica no botão), herda a cor do texto, tem
 * desenho próprio (dois nomes nunca desenham o mesmo ícone), aceita tamanho e
 * classe extra, e não carrega nada ativo — o oráculo estrutural de XSS
 * (`test/security/_support/card-invariants.ts`) só aceita `svg[data-btw-glyph]`
 * porque estes desenhos são estáticos. O `collapse` (Recolher do modo
 * expandido) é o espelho do `expand` do cartão: mesmas hastes, pontas trocadas.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadClient } from './helpers/tsx.ts'
import type { GlyphName, GlyphProps } from '../../src/client/icons.tsx'

interface IconsModule {
  readonly Glyph: (props: GlyphProps) => ReactNode
}

const { Glyph } = await loadClient<IconsModule>('src/client/icons.tsx')

/** Todos os nomes de {@link GlyphName} (a união é só tipo; a lista é o contrato). */
const NAMES: readonly GlyphName[] = [
  'side',
  'copy',
  'insert',
  'trash',
  'branch',
  'expand',
  'collapse',
  'hide',
  'show',
  'close',
  'stop',
  'retry',
  'chevron',
  'think',
  'warning',
  'check',
  'open',
  'send',
  'spinner',
]

/** Marcação estática de um glifo. */
function markup(props: GlyphProps): string {
  return renderToStaticMarkup(createElement(Glyph, props))
}

/** Desenho de um glifo: o miolo do `<svg>`, sem o elemento raiz. */
function artwork(name: GlyphName): string {
  const html = markup({ name })
  return html.slice(html.indexOf('>') + 1, html.lastIndexOf('</svg>'))
}

/** Atributos `d` dos `<path>` de um glifo, em ordem. */
function pathsOf(name: GlyphName): string[] {
  return [...artwork(name).matchAll(/<path d="([^"]+)"/gu)].map((match) => match[1] ?? '')
}

test('todo glifo é decorativo, herda a cor do texto e tem desenho próprio', () => {
  const seen = new Map<string, GlyphName>()
  for (const name of NAMES) {
    const html = markup({ name })
    assert.match(html, /^<svg /u, `${name}: raiz <svg>`)
    assert.ok(html.includes('aria-hidden="true"'), `${name}: decorativo (o nome acessível é do botão)`)
    assert.ok(html.includes(`data-btw-glyph="${name}"`), `${name}: marca do oráculo de XSS`)
    assert.ok(html.includes('viewBox="0 0 16 16"'), `${name}: grade 16×16`)
    assert.ok(html.includes('stroke="currentColor"'), `${name}: herda a cor do texto`)
    const drawing = artwork(name)
    assert.match(drawing, /<(?:path|rect|circle)\b/u, `${name}: tem desenho`)
    const twin = seen.get(drawing)
    assert.equal(twin, undefined, `${name} desenha o mesmo ícone que ${twin ?? ''}`)
    seen.set(drawing, name)
  }
})

test('tamanho padrão 16 e classe extra somada à base', () => {
  const base = markup({ name: 'copy' })
  assert.ok(base.includes('width="16"') && base.includes('height="16"'), 'padrão 16 px')
  assert.ok(base.includes('class="dsh-btw-glyph"'), 'classe base')
  const custom = markup({ name: 'spinner', size: 14, className: 'dsh-btw-spin' })
  assert.ok(custom.includes('width="14"') && custom.includes('height="14"'), 'tamanho pedido')
  assert.ok(custom.includes('class="dsh-btw-glyph dsh-btw-spin"'), 'classe extra preserva a base')
})

test('collapse espelha expand: mesmas hastes diagonais, pontas do lado de dentro', () => {
  const expand = pathsOf('expand')
  const collapse = pathsOf('collapse')
  assert.equal(collapse.length, expand.length, 'mesma quantidade de traços')
  const shafts = expand.filter((d) => /^M[\d.]+ [\d.]+L[\d.]+ [\d.]+$/u.test(d))
  assert.equal(shafts.length, 2, 'expand tem duas hastes diagonais')
  for (const shaft of shafts) assert.ok(collapse.includes(shaft), `haste ${shaft} compartilhada`)
  const heads = (paths: string[]) => paths.filter((d) => !shafts.includes(d)).sort()
  assert.notDeepEqual(heads(collapse), heads(expand), 'as pontas mudam de lado')
  assert.notEqual(artwork('collapse'), artwork('close'), 'Recolher nunca é um segundo x')
})

test('nenhum glifo carrega atributo ativo, estilo ou referência externa', () => {
  for (const name of NAMES) {
    const html = markup({ name, size: 20, className: 'extra' })
    assert.doesNotMatch(html, /\son[a-z]+=/iu, `${name}: sem handler`)
    assert.doesNotMatch(html, /href|src=|url\(/iu, `${name}: sem referência externa`)
    assert.doesNotMatch(html, /<(?:script|foreignObject|image|use)\b/iu, `${name}: só formas`)
    assert.doesNotMatch(html, /\sstyle=/iu, `${name}: sem estilo inline`)
  }
})
