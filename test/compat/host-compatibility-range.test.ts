/**
 * `engines.dsh` — contrato da faixa declarada (ROADMAP F4-04, passo 10; N3).
 *
 * Prova, sem rede, que a faixa do `package.json` ACEITA exatamente as tags do
 * DSH medidas como compatíveis (`supported:true` em `scripts/compat/matrix.json`)
 * e RECUSA as demais, com `includePrerelease: true` (a semântica real de
 * `evaluatePluginCompatibility`, `packages/boot/app-boot/src/plugin-compatibility.ts`).
 * Tags com `supported:null` (decisão pendente) ficam FORA das asserções de
 * aceita/recusa — o teste as enumera mas não as usa como oráculo.
 *
 * Com `DSH_CHECKOUT` (checkout do DSH buildado), cruza todos os vetores com o
 * `evaluatePluginCompatibility` REAL do checkout; sem ele, o cruzamento é
 * SKIP com motivo (o CI roda `pnpm test`, que não inclui este arquivo, e a
 * prova oficial da faixa é `pnpm run test:compat:range` no Mac).
 *
 * Casos: 11 (≥ 8 exigidos) + 3 do cruzamento real.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { SemVer } from 'semver'

/** Raiz do repositório do plugin. */
const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
/** Opções de semver iguais às do compatibilidade do DSH (prereleases participam). */
const OPTS = { includePrerelease: true } as const
/** `semver` é devDependency do projeto (nunca instalada do npm como @deepseek-ai/*). */
const require = createRequire(import.meta.url)
const semver = require('semver') as typeof import('semver')

type TagEntry = {
  tag: string
  version: string
  commit: string
  channel: 'npm-latest' | 'alpha'
  node: string
  required: boolean
  supported: boolean | null
  clientSupported: boolean | null
}

const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  engines?: { dsh?: string }
  peerDependencies?: Record<string, string>
}
const matrix = JSON.parse(readFileSync(join(ROOT, 'scripts', 'compat', 'matrix.json'), 'utf8')) as {
  schema: number
  train: string[]
  tags: TagEntry[]
}

const RANGE = manifest.engines?.dsh
const supported = matrix.tags.filter((entry) => entry.supported === true)
const refused = matrix.tags.filter((entry) => entry.supported === false)
const pending = matrix.tags.filter((entry) => entry.supported === null)

/** Faixa declarada (assertiva: os testes abaixo dependem de uma string). */
function range(): string {
  assert.equal(typeof RANGE, 'string', 'engines.dsh ausente no package.json')
  return RANGE as string
}

/** `semver.satisfies` com a semântica do DSH (prereleases participam). */
function accepts(version: string): boolean {
  return semver.satisfies(version, range(), OPTS)
}

/**
 * `semver.minVersion` com prereleases. O `@types/semver` declara o 2.º parâmetro
 * como `boolean | Options` (sem `includePrerelease`) embora a implementação use
 * `RangeOptions`; o cast documentado mantém o comportamento real do semver.
 */
function minimum(rangeText: string): SemVer | null {
  return semver.minVersion(rangeText, OPTS as unknown as Parameters<typeof semver.minVersion>[1])
}

describe('engines.dsh — forma declarada', () => {
  it('é string não vazia, faixa semver válida e sem workspace:', () => {
    assert.equal(typeof RANGE, 'string')
    assert.ok((RANGE as string).trim().length > 0)
    assert.notEqual(semver.validRange(range()), null, 'a faixa deve ser reconhecida pelo semver')
    assert.ok(!range().includes('workspace:'), 'workspace: não é admitido em engines.dsh')
  })
})

describe('engines.dsh — aceita (com includePrerelease)', () => {
  it('cada tag supported:true da matriz', () => {
    assert.ok(supported.length > 0, 'a matriz precisa de ao menos uma tag supported:true (baseline)')
    for (const entry of supported) {
      assert.equal(accepts(entry.version), true, `engines.dsh «${range()}» deveria aceitar ${entry.version}`)
    }
  })

  it('versões estáveis dentro do piso/teto: 0.2.3 e 0.2.9', () => {
    for (const version of ['0.2.3', '0.2.9']) {
      assert.equal(accepts(version), true, `engines.dsh «${range()}» deveria aceitar ${version}`)
    }
  })
})

describe('engines.dsh — recusa (com includePrerelease)', () => {
  it('versões abaixo do piso: 0.1.7-rc.2, 0.2.0-rc.2 e 0.2.1-rc.4', () => {
    for (const version of ['0.1.7-rc.2', '0.2.0-rc.2', '0.2.1-rc.4']) {
      assert.equal(accepts(version), false, `engines.dsh «${range()}» NÃO deveria aceitar ${version}`)
    }
  })

  it('cada tag supported:false da matriz (incompatible-version)', () => {
    for (const entry of refused) {
      assert.equal(accepts(entry.version), false, `engines.dsh «${range()}» NÃO deveria aceitar ${entry.version}`)
    }
  })

  it('teto <0.3.0-0: 0.3.0-alpha.1, 0.3.0 e 1.0.0', () => {
    for (const version of ['0.3.0-alpha.1', '0.3.0', '1.0.0']) {
      assert.equal(accepts(version), false, `engines.dsh «${range()}» NÃO deveria aceitar ${version}`)
    }
  })
})

describe('engines.dsh — piso calculado', () => {
  it('semver.minVersion(range) == menor tag supported:true (mesma versão exata)', () => {
    const floor = minimum(range())
    assert.ok(floor !== null, `semver.minVersion não reconheceu «${range()}»`)
    const lowest = supported
      .map((entry) => entry.version)
      .sort((left, right) => semver.compare(left, right))
      .at(0)
    assert.ok(lowest !== undefined)
    assert.equal(floor?.version, lowest, `minVersion ${floor?.version} != menor supported:true ${lowest}`)
    assert.equal(floor?.prerelease.length !== 0, lowest.includes('-'), 'o sufixo de prerelease do piso deve ser copiado')
  })

  it('tags supported:null (pendentes) ficam FORA do oráculo de aceita/recusa', () => {
    assert.ok(Array.isArray(pending))
    const oracle = new Set([...supported, ...refused].map((entry) => entry.tag))
    for (const entry of pending) {
      assert.equal(entry.supported, null)
      assert.equal(oracle.has(entry.tag), false, `${entry.tag} pendente não pode decidir a faixa`)
    }
  })
})

describe('engines.dsh — includePrerelease importa', () => {
  it('^0.2.3 × 0.2.3-alpha.3: o sufixo de prerelease do piso é obrigatório', () => {
    // `^0.2.3` = >=0.2.3 <0.3.0: o alpha.3 é MENOR que 0.2.3, então não casa.
    assert.equal(semver.satisfies('0.2.3-alpha.3', '^0.2.3'), false, '^0.2.3 não aceita o prerelease alpha.3')
    assert.equal(semver.satisfies('0.2.3-alpha.3', '^0.2.3', OPTS), false, 'includePrerelease não muda a ORDEM: alpha.3 < 0.2.3')
    // É por isso que o piso é copiado COM o sufixo (dsh-version/ADR-11):
    assert.equal(semver.satisfies('0.2.3-alpha.3', '^0.2.3-alpha.3'), true, 'o comparador com sufixo casa o prerelease do mesmo tuple')
  })

  it('includePrerelease permite prereleases de OUTROS tuples dentro da faixa (semântica do DSH)', () => {
    const rangeText = range()
    for (const entry of supported) assert.equal(accepts(entry.version), true)
    if (rangeText.includes('-')) {
      const otherTuple = '0.2.9-alpha.1'
      assert.equal(semver.satisfies(otherTuple, rangeText), false, 'sem includePrerelease, prerelease fora do tuple do piso não casa')
      assert.equal(semver.satisfies(otherTuple, rangeText, OPTS), true, 'com includePrerelease (DSH), prereleases dentro do range casam')
    }
  })
})

describe('engines.dsh × peers @deepseek-ai/dsh*', () => {
  it('nenhum peer @deepseek-ai/dsh* é mais estreito que a faixa (todas as tags supported passam)', () => {
    const peers = Object.entries(manifest.peerDependencies ?? {})
      .filter(([name]) => name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-'))
    for (const [name, peerRange] of peers) {
      for (const entry of supported) {
        assert.equal(
          semver.satisfies(entry.version, peerRange, OPTS),
          true,
          `peer ${name}@${peerRange} recusaria a tag ${entry.tag}, que engines.dsh aceita`,
        )
      }
    }
  })
})

// ---------------------------------------------------------------------------
// Cruzamento com o `evaluatePluginCompatibility` REAL do checkout do DSH
// ---------------------------------------------------------------------------

type Evaluate = (pluginManifest: object, exemptions?: Record<string, string[]>, runtimeVersion?: string) => { requirements?: Record<string, string> } | undefined

/** Resolve o `evaluatePluginCompatibility` do checkout (`packages/boot/app-boot/lib/index.js`). */
async function loadEvaluate(): Promise<{ evaluate: Evaluate | undefined, why: string }> {
  const checkout = process.env.DSH_CHECKOUT
  if (checkout === undefined || checkout.length === 0) return { evaluate: undefined, why: 'DSH_CHECKOUT não definido' }
  const lib = join(checkout, 'packages', 'boot', 'app-boot', 'lib', 'index.js')
  if (!existsSync(lib)) return { evaluate: undefined, why: `checkout sem build: ${lib}` }
  try {
    const mod = await import(pathToFileURL(lib).href) as { evaluatePluginCompatibility?: Evaluate }
    if (typeof mod.evaluatePluginCompatibility !== 'function') return { evaluate: undefined, why: 'evaluatePluginCompatibility não exportado pelo checkout' }
    return { evaluate: mod.evaluatePluginCompatibility, why: '' }
  } catch (error) {
    return { evaluate: undefined, why: `falha ao importar ${lib}: ${error instanceof Error ? error.message : String(error)}` }
  }
}

const loaded = await loadEvaluate()

describe('cruzamento com evaluatePluginCompatibility real', { skip: loaded.evaluate === undefined ? loaded.why : false }, () => {
  it('retorna undefined (compatível) nas tags supported:true', () => {
    const evaluate = loaded.evaluate as Evaluate
    for (const entry of supported) {
      assert.equal(
        evaluate(manifest, {}, entry.version),
        undefined,
        `evaluatePluginCompatibility recusou ${entry.tag}, que engines.dsh «${range()}» aceita`,
      )
    }
  })

  it('recusa as tags supported:false apontando engines.dsh (incompatible-version)', () => {
    const evaluate = loaded.evaluate as Evaluate
    for (const entry of refused) {
      const issue = evaluate(manifest, {}, entry.version)
      assert.ok(issue !== undefined, `evaluatePluginCompatibility deveria recusar ${entry.tag}`)
      assert.equal(issue?.requirements?.['engines.dsh'], range(), `${entry.tag}: requisito engines.dsh`)
    }
  })

  it('recusa uma versão arbitrária fora do teto (0.3.0)', () => {
    const evaluate = loaded.evaluate as Evaluate
    const issue = evaluate(manifest, {}, '0.3.0')
    assert.ok(issue !== undefined, 'evaluatePluginCompatibility deveria recusar 0.3.0')
    assert.equal(issue?.requirements?.['engines.dsh'], range())
  })
})
