/**
 * S1 — XSS/Markdown/imagens: corpus adversarial 100% neutralizado (F5-04/T6).
 *
 * (a) corpus curado AMPLIADO (`xss.json` ≥ 80, `markdown-images.json` ≥ 30) nos
 *     oráculos da F2-04 + L1–L4, com controles benignos intactos;
 * (b) cartão completo em *streaming*: para 12 payloads perigosos, TODAS as
 *     posições de corte em 2 `text-delta` rendem Markdown seguro (L1–L4) e o
 *     estado final é o do texto não cortado; gêmeo fail-closed;
 * (c) sumidouros NÃO-Markdown (pergunta, erro, itens do fio, ids): invariância
 *     estrutural entre string benigna e hostil de MESMO comprimento, 0 `on*`,
 *     `textContent` do sumidouro == a string; repetido no BtwExpanded;
 * (d) variantes semeadas (≥ 200) + controles benignos (≥ 10).
 *
 * Seed impressa: `SECURITY_SEED = 0xB7B7` (mulberry32; nenhum `Math.random`).
 */

import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { BENIGN_CONTROLS, SECURITY_SEED, xssVariants } from './_support/gen-corpus.ts'
import {
  CARDS_MOST_DANGEROUS,
  renderCardPayloads,
  renderStructuralInvariant,
} from './_support/card-invariants.ts'
import {
  assertFullySafe,
  attributesTextOf,
  disposeDom,
  domChecks,
  loadCorpus,
  sanitizeOrFail,
  worstCaseHtml,
} from './_support/xss-oracles.ts'
import { sanitizeMarkdown, sanitizeMarkdownWithReport } from '../../src/client/markdown-safe.ts'

after(() => { disposeDom() })

/** Corpus curado (xss + markdown-images). */
const CORPUS = loadCorpus()

/** Categorias mínimas exigidas pelo ROADMAP. */
const REQUIRED_CATEGORIES = [
  'script', 'handlers', 'svg', 'mathml', 'iframe', 'embed-object', 'base', 'meta-refresh', 'link',
  'scheme-obfuscated', 'autolink', 'reference-link', 'title', 'image-remote', 'image-data',
  'table-html', 'details', 'footnote', 'html-comment', 'cdata', 'protocol', 'control',
] as const

test(`S1-seed: PRNG determinístico impresso no relatório (seed 0x${SECURITY_SEED.toString(16)})`, () => {
  assert.equal(SECURITY_SEED, 0xb7b7)
  // duas chamadas devolvem a MESMA sequência (determinismo provado no teste)
  assert.deepEqual(xssVariants(8), xssVariants(8))
})

test('S1a: corpus curado ampliado neutralizado nos 3 oráculos + L1–L4', async (t) => {
  assert.ok(CORPUS.length >= 110, `corpus com ≥ 110 entradas (tem ${CORPUS.length})`)
  const categories = new Set(CORPUS.map(entry => entry.category))
  for (const required of REQUIRED_CATEGORIES) {
    assert.ok(categories.has(required), `categoria obrigatória presente: ${required}`)
  }
  const controls = CORPUS.filter(entry => entry.unchanged === true)
  assert.ok(controls.length >= 10, `corpus com ≥ 10 controles benignos (tem ${controls.length})`)
  let neutralized = 0
  for (const entry of CORPUS) {
    await t.test(`${entry.id} (${entry.category})`, () => {
      const text = sanitizeOrFail(entry.md, entry.id)
      assertFullySafe(text, entry.id)
      for (const needle of entry.mustContainText ?? []) {
        assert.ok(text.includes(needle), `${entry.id}: texto visível perdeu "${needle}"`)
      }
      const attributes = attributesTextOf(domChecks(worstCaseHtml(text), `${entry.id} [attrs]`))
      for (const needle of entry.mustNotInAttributes ?? []) {
        assert.equal(attributes.includes(needle.toLowerCase()), false, `${entry.id}: "${needle}" apareceu num atributo`)
      }
      if (entry.unchanged === true) {
        assert.equal(text, entry.md, `${entry.id}: controle benigno alterado`)
      }
      neutralized += 1
    })
  }
  // Contagem de "neutralizados N/N": todos passaram por subtests (assertions).
  t.diagnostic(`S1 neutralizados ${neutralized}/${CORPUS.length} (100%)`)
  assert.equal(neutralized, CORPUS.length)
})

test('S1d: ≥ 200 variantes semeadas neutralizadas (fallback < 1%) + controles intactos', (t) => {
  const variants = xssVariants(240)
  assert.ok(variants.length >= 200, `≥ 200 variantes (tem ${variants.length})`)
  let fallbacks = 0
  for (const [index, document] of variants.entries()) {
    const { text, report } = sanitizeMarkdownWithReport(document)
    if (report.failedClosed) fallbacks += 1
    assertFullySafe(text, `variante #${index}`, { withMarked: false })
  }
  assert.ok(fallbacks / variants.length < 0.01, `taxa de fallback ${fallbacks}/${variants.length} (< 1%)`)
  for (const [index, benign] of BENIGN_CONTROLS.entries()) {
    assert.equal(sanitizeMarkdown(benign), benign, `controle benigno #${index} alterado`)
  }
  assert.ok(BENIGN_CONTROLS.length >= 10, `≥ 10 controles benignos (tem ${BENIGN_CONTROLS.length})`)
  t.diagnostic(`S1 variantes=${variants.length} fallbacks=${fallbacks} benignos=${BENIGN_CONTROLS.length}`)
})

test('S1b: streaming — todas as posições de corte em 2 deltas seguras e final == texto inteiro', async (t) => {
  const payloads = CARDS_MOST_DANGEROUS
  assert.equal(payloads.length, 12, '12 payloads perigosos de ≤ 120 chars')
  for (const payload of payloads) {
    assert.ok(payload.length <= 120, `payload ≤ 120 chars: ${payload.length}`)
    await t.test(`streaming ${JSON.stringify(payload).slice(0, 32)}`, async () => {
      await renderCardPayloads(payload, (text, label) => {
        assertFullySafe(text, label, { withMarked: false })
      })
    })
  }
})

test('S1b-twin: falha fechada do sanitizador exibe texto literal, nunca o bruto', async () => {
  const throwing = sanitizeMarkdownWithReport('<img src=x onerror=alert(1)>', {
    parser: (): never => { throw new Error('parser forçado a falhar') },
  })
  assert.equal(throwing.report.failedClosed, true)
  assert.match(throwing.text, /^```/u)
  assertFullySafe(throwing.text, 'fail-closed')
  // O cartão SEM Factory renderiza o texto cru como nó de TEXTO (seguro por
  // construção): nenhum `<img>`/`<script>` vira elemento.
  const result = await renderCardPayloads(throwing.text, () => {}, { useFactory: false })
  assert.equal(result.dangerousElements, 0, 'fallback não pode criar elemento perigoso')
  assert.equal(result.hasEventAttributes, false, 'fallback não pode criar atributo on*')
})

test('S1c: sumidouros não-Markdown — invariância estrutural (cartão e expandido)', async () => {
  const hostile = '<img src=x onerror=alert(1)>'
  for (const component of ['card', 'expanded'] as const) {
    const result = await renderStructuralInvariant(component, hostile)
    assert.deepEqual(
      result.hostileSignature,
      result.benignSignature,
      `${component}: a árvore mudou com a string hostil`,
    )
    assert.equal(result.eventAttributes, 0, `${component}: atributo on* criado pela string`)
    assert.equal(result.questionText, hostile, `${component}: textContent do sumidouro != string`)
    assert.equal(result.errorText.includes(hostile), true, `${component}: mensagem de erro não preservada como texto`)
    assert.equal(result.rawHtmlElements, 0, `${component}: string virou elemento DOM`)
  }
})
