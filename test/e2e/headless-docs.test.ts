/**
 * F4-05 — testes OFFLINE do guia de integração e do runner do E2E
 * (`test/e2e/headless-docs.test.ts`; ROADMAP F4-05, passo 7/8).
 *
 * Não sobe DSH, não usa rede e não precisa de checkout: pode rodar sozinho no
 * Mac com `node --test test/e2e/headless-docs.test.ts` (também roda dentro de
 * `pnpm run test:e2e`, cujo glob `headless-*.test.ts` o alcança).
 *
 * Prova:
 * - `docs/INTEGRATION.md` existe e tem as 14 seções exigidas;
 * - reproduz **verbatim** o bloco `consumer-snippet` de
 *   `types/consumer-fixture.ts` (marcadores `// BEGIN`/`// END` inclusive);
 * - todo link relativo resolve para um arquivo existente;
 * - `scripts/e2e.mjs` descarta o `--` literal que o pnpm 11 entrega ao script
 *   (`['--', '--dsh-root', 'X'] ≡ ['--dsh-root', 'X']`) e recusa flag
 *   desconhecida com o formato de erro do projeto.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseE2eArgs } from '../../scripts/e2e.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')
const DOC_PATH = join(REPO_ROOT, 'docs', 'INTEGRATION.md')
const FIXTURE_PATH = join(REPO_ROOT, 'types', 'consumer-fixture.ts')

/** As 14 seções exigidas pela spec da F4-05 (passo 8), nesta numeração. */
const REQUIRED_HEADINGS: readonly string[] = [
  '## 1. Visão geral: quando usar `ctx.btw`, gatilho Web e fallback',
  '## 2. Compatibilidade e versões',
  '## 3. Instalação no perfil da sua TUI/CLI',
  '## 4. Consumir `ctx.btw` (o contrato)',
  '## 5. Renderização dos `BtwChunk`',
  '## 6. Cancelamento',
  '## 7. Política de erros',
  '## 8. O que NÃO fazer',
  '## 9. Concorrência e limites',
  '## 10. Promoção a subagente (`f`)',
  '## 11. Pseudo-código de uma TUI',
  '## 12. Fallback opt-in (e por que ele viola o R2)',
  '## 13. Como testar a integração',
  '## 14. Versionamento da API pública',
]

/** Lê o documento (falha com mensagem acionável se ausente). */
function readDoc(): string {
  assert.ok(existsSync(DOC_PATH), `docs/INTEGRATION.md ausente em ${DOC_PATH}`)
  return readFileSync(DOC_PATH, 'utf8')
}

describe('F4-05 docs/INTEGRATION.md (offline)', () => {
  it('existe e tem as 14 seções exigidas', () => {
    const doc = readDoc()
    for (const heading of REQUIRED_HEADINGS) {
      assert.ok(doc.includes(heading), `seção ausente no guia: ${heading}`)
    }
    const headings = doc.match(/^## \d+\. .*$/gm) ?? []
    assert.ok(headings.length >= REQUIRED_HEADINGS.length, `esperava >= ${REQUIRED_HEADINGS.length} seções numeradas, achei ${headings.length}`)
  })

  it('reproduz VERBATIM o bloco consumer-snippet de types/consumer-fixture.ts', () => {
    const fixture = readFileSync(FIXTURE_PATH, 'utf8')
    const begin = fixture.indexOf('// BEGIN consumer-snippet')
    assert.ok(begin >= 0, 'types/consumer-fixture.ts perdeu o marcador // BEGIN consumer-snippet')
    const endMarker = '// END consumer-snippet'
    const end = fixture.indexOf(endMarker)
    assert.ok(end > begin, 'types/consumer-fixture.ts perdeu o marcador // END consumer-snippet')
    const snippet = fixture.slice(begin, end + endMarker.length)
    const doc = readDoc()
    assert.ok(
      doc.includes(snippet),
      'docs/INTEGRATION.md não reproduz o bloco consumer-snippet VERBATIM '
        + '(copie de types/consumer-fixture.ts sem editar uma vírgula)',
    )
  })

  it('todo link relativo resolve para um arquivo existente', () => {
    const doc = readDoc()
    const base = dirname(DOC_PATH)
    const links = [...doc.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)].map((match) => match[1] as string)
    assert.ok(links.length >= 5, `esperava >= 5 links no guia, achei ${links.length}`)
    const broken: string[] = []
    for (const target of links) {
      if (target.startsWith('http://') || target.startsWith('https://') || target.startsWith('mailto:') || target.startsWith('#')) continue
      if (target.startsWith('<') || target.endsWith('>')) continue
      const pathOnly = target.split('#')[0] as string
      if (pathOnly === '') continue
      const absolute = isAbsolute(pathOnly) ? pathOnly : resolve(base, pathOnly)
      if (!existsSync(absolute)) broken.push(`${target} → ${absolute}`)
    }
    assert.deepEqual(broken, [], `links relativos quebrados no guia: ${broken.join('; ')}`)
  })
})

describe('F4-05 scripts/e2e.mjs — parsing de argv (pnpm 11 repassa `--`)', () => {
  it("descarta o `--` isolado: ['--','--dsh-root','X'] ≡ ['--dsh-root','X']", () => {
    const withDash = parseE2eArgs(['--', '--dsh-root', 'X'])
    const withoutDash = parseE2eArgs(['--dsh-root', 'X'])
    assert.deepEqual(withDash, withoutDash)
    assert.equal(withDash.dshRoot, 'X')
  })

  it('aceita --work/--keep/--install com ou sem `--` no meio', () => {
    const parsed = parseE2eArgs(['--', '--dsh-root', 'X', '--work', '/tmp/w', '--keep', '--install', 'link:/pkg', '--'])
    assert.deepEqual(parsed, {
      dshRoot: 'X',
      work: '/tmp/w',
      install: 'link:/pkg',
      keep: true,
      help: false,
    })
    assert.deepEqual(parseE2eArgs([]), { dshRoot: undefined, work: undefined, install: undefined, keep: false, help: false })
  })

  it('recusa flag desconhecida e flag sem valor com o formato de erro do projeto', () => {
    assert.throws(
      () => parseE2eArgs(['--nao-existe']),
      /argumento desconhecido: --nao-existe — Solução: /,
      'flag desconhecida deve falhar no formato "Erro: … — Solução: …"',
    )
    assert.throws(
      () => parseE2eArgs(['--dsh-root']),
      /a flag --dsh-root exige um valor — Solução: /,
      'flag sem valor deve falhar no formato "Erro: … — Solução: …"',
    )
    assert.throws(() => parseE2eArgs(['--dsh-root', '--keep']), /exige um valor/)
    assert.throws(() => parseE2eArgs(['um-posicional']), /argumento posicional inesperado/)
  })
})
