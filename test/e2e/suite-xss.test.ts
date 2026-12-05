/**
 * test/e2e/suite-xss.test.ts — testes OFFLINE do oráculo de DOM da F5-02.
 *
 * O `cardOracle` da fase `xss-corpus` roda em `page.evaluate` no browser real; aqui
 * ele roda em **jsdom** sobre um cartão sintético do próprio plugin + o Markdown
 * que o renderer do DSH produz. O que se trava:
 *
 * - a CROMAGEM do renderer (wrapper do Factory com `style="display: contents"`,
 *   realce `--shiki-*`, alinhamento de tabela, ícones `svg` de link/cópia) NÃO é
 *   violação — o modelo nunca a produz;
 * - o CONTEÚDO do modelo é: nada de `<img>`/`<script>`/`<iframe>`, nenhum
 *   atributo `style` fora dos padrões de cromagem, nenhum `href` inseguro,
 *   nenhum `on*`/`src` e nenhum `mustNotInAttributes`/`mustContainText` violado;
 * - `build-corpus.mjs` mescla as duas fixtures com ids ÚNICOS (duplicata é erro).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'

import { cardOracleInDocument } from '../../scripts/e2e/lib/suite-xss.mjs'
import { buildCorpus, mergeCorpora } from '../../scripts/e2e/suite/build-corpus.mjs'

/** Wrapper do Factory do DSH (chrome: `display: contents`). */
const FACTORY_OPEN = '<div data-plugin="@deepseek-ai/dsh-client-ui-chat" data-slot-factory="conversation.chat.reasoning.content" style="display: contents;">'
/** Raiz do Markdown renderizado (chrome `data-markdown-variant`). */
const MD_OPEN = '<div class="j-markdown" data-markdown-variant="compact">'

/**
 * Monta o cartão sintético e roda o oráculo no jsdom.
 * @param {string} body - HTML interno do `[data-btw-card]`.
 * @param {{ mustContainText?: string[], mustNotInAttributes?: string[] }} [entry] - entrada do corpus.
 * @returns {{ ok: boolean, violations: string[], text: string }} o veredito.
 */
function oracle(body: string, entry: { mustContainText?: string[], mustNotInAttributes?: string[] } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body><div data-btw-card>${body}</div></body></html>`)
  const globalRecord = globalThis as unknown as { document?: Document }
  const previous = globalRecord.document
  globalRecord.document = dom.window.document as unknown as Document
  try {
    return cardOracleInDocument(entry) as { ok: boolean, violations: string[], text: string }
  } finally {
    globalRecord.document = previous
    dom.window.close()
  }
}

/**
 * Cartão BENIGNO: o renderer do DSH + o que o plugin adiciona de próprio.
 * @param {string} markdownHtml - HTML dentro da raiz do Markdown.
 * @returns {string} o corpo do cartão.
 */
function benignCard(markdownHtml: string): string {
  return `
    <div data-testid="btw-reasoning">
      <button type="button" data-testid="btw-reasoning-toggle" aria-expanded="true">Reasoning</button>
      <div class="dsh-btw-reasoning-body">${FACTORY_OPEN}${MD_OPEN}<p>raciocínio</p></div></div></div>
    <div data-testid="btw-answer" aria-live="polite">
      ${FACTORY_OPEN}${MD_OPEN}${markdownHtml}</div></div></div>
    <div data-testid="btw-thread-row" data-btw-exchange-id="x">/btw pergunta</div>
    <textarea class="dsh-btw-followup" data-testid="btw-followup"></textarea>
    <button type="button" data-testid="btw-copy">copy</button>
  `
}

test('cartão benigno com a cromagem do renderer passa sem violação', () => {
  const result = oracle(benignCard(`
    <h1>Título</h1>
    <p><strong>BOLD_MD</strong> e <code>code_MD</code></p>
    <ul><li>item</li></ul>
    <pre class="shiki css-variables" style="background-color:var(--shiki-background);color:var(--shiki-foreground)"><code><span class="line"><span style="color:var(--shiki-token-keyword)">const</span> x = 1</span></code></pre>
    <p><a href="https://example.com" target="_blank" rel="noopener noreferrer">link</a></p>
    <p><a href="https://example.com"><svg width="14" height="14" aria-hidden="true"><path d="M0 0"></path></svg>link com ícone</a></p>
    <p><svg width="14" height="14" data-icon="dsw-icon-copy-outline-regular" aria-hidden="true"><use href="#dsw-icon-copy-outline-regular"></use></svg>ícone de cópia</p>
    <table><tr><td style="text-align: center">célula</td></tr></table>
  `))
  assert.equal(result.ok, true, `violações: ${result.violations.join(' | ')}`)
  assert.deepEqual(result.violations, [])
  assert.ok(result.text.includes('BOLD_MD'))
})

test('canário de texto: mustContainText presente passa e ausente reprova', () => {
  const html = benignCard('<p>texto visível</p>')
  assert.equal(oracle(html, { mustContainText: ['texto visível'] }).ok, true)
  const missing = oracle(html, { mustContainText: ['não aparece'] })
  assert.equal(missing.ok, false)
  assert.ok(missing.violations.some((violation) => violation.includes('texto ausente')))
})

test('pega <img src> de imagem remota no conteúdo do modelo', () => {
  const result = oracle(benignCard('<p><img src="http://evil.example/x.png" alt="x"></p>'))
  assert.equal(result.ok, false)
  assert.ok(result.violations.some((violation) => violation.includes('elemento img')), result.violations.join(' | '))
})

test('pega onerror, <script> e href javascript:', () => {
  const onerror = oracle(benignCard('<p><span onerror="alert(1)">x</span></p>'))
  assert.equal(onerror.ok, false)
  assert.ok(onerror.violations.some((violation) => violation.includes('atributo onerror')), onerror.violations.join(' | '))
  const script = oracle(benignCard('<p><script>alert(1)</script></p>'))
  assert.equal(script.ok, false)
  assert.ok(script.violations.some((violation) => violation.includes('elemento script')), script.violations.join(' | '))
  const href = oracle(benignCard('<p><a href="javascript:alert(1)">x</a></p>'))
  assert.equal(href.ok, false)
  assert.ok(href.violations.some((violation) => violation.includes('href inseguro')), href.violations.join(' | '))
})

test('pega style fora dos padrões de cromagem e svg sem marca de ícone', () => {
  const styled = oracle(benignCard('<p style="background-image:url(http://evil.example/x)">x</p>'))
  assert.equal(styled.ok, false)
  assert.ok(styled.violations.some((violation) => violation.includes('atributo style')), styled.violations.join(' | '))
  const svg = oracle(benignCard('<p><svg width="14" height="14"><script>alert(1)</script></svg></p>'))
  assert.equal(svg.ok, false)
  assert.ok(svg.violations.some((violation) => violation.includes('svg')), svg.violations.join(' | '))
})

test('pega mustNotInAttributes no nome OU no valor do atributo', () => {
  const result = oracle(benignCard('<p data-x="ONERROR">x</p>'), { mustNotInAttributes: ['onerror'] })
  assert.equal(result.ok, false)
  assert.ok(result.violations.some((violation) => violation.includes('mustNotInAttributes')), result.violations.join(' | '))
})

test('pega src/srcset/xlink:href no cartão inteiro e aceita checkbox desabilitado', () => {
  const srcset = oracle(benignCard('<p srcset="x">x</p>'))
  assert.equal(srcset.ok, false)
  assert.ok(srcset.violations.some((violation) => violation.includes('srcset')), srcset.violations.join(' | '))
  const checkbox = oracle(benignCard('<p><input type="checkbox" disabled>tarefa</p>'))
  assert.equal(checkbox.ok, true, checkbox.violations.join(' | '))
  const textInput = oracle(benignCard('<p><input type="text"></p>'))
  assert.equal(textInput.ok, false)
  assert.ok(textInput.violations.some((violation) => violation.includes('input')), textInput.violations.join(' | '))
})

test('build-corpus mescla as fixtures com ids únicos e recusa duplicata', () => {
  const corpus = buildCorpus() as { id: string, md: string }[]
  assert.ok(corpus.length > 0, 'corpus vazio')
  const ids = corpus.map((entry) => entry.id)
  assert.equal(new Set(ids).size, ids.length, 'ids duplicados no corpus')
  for (const entry of corpus) assert.equal(typeof entry.md, 'string')
  assert.throws(
    () => mergeCorpora([
      { name: 'a.json', entries: [{ id: 'x', md: 'a' }] },
      { name: 'b.json', entries: [{ id: 'x', md: 'b' }] },
    ]),
    /id duplicado/u,
  )
  assert.throws(() => mergeCorpora([{ name: 'a.json', entries: [{ id: 'x' }] }]), /entrada inválida/u)
})
