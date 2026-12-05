/**
 * `scripts/compat/matrix.json` — integridade da matriz de compatibilidade
 * (ROADMAP F4-04, passo 10) e sincronia com `docs/COMPATIBILITY.md`.
 *
 * Prova, sem rede e sem DSH: `train` ordenado/único por semver, SHAs de 40 hex,
 * tags de `tags[]` contidas em `train`, estados `true|false|null` coerentes
 * (`clientSupported:true` ⇒ `supported:true`), cada tag presente na tabela
 * medida dos docs com o MESMO estado e o descarte do `--` isolado do argv pelo
 * runner (`['run','--','--no-build']` ≡ `['run','--no-build']`).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Raiz do repositório do plugin. */
const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
/** `semver` é devDependency do projeto. */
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

const matrix = JSON.parse(readFileSync(join(ROOT, 'scripts', 'compat', 'matrix.json'), 'utf8')) as {
  schema: number
  primaryCheckout: string
  worktreeRoot: string
  stateRoot: string
  train: string[]
  tags: TagEntry[]
}

const docs = readFileSync(join(ROOT, 'docs', 'COMPATIBILITY.md'), 'utf8')
const MATRIX_START = '<!-- compat:matrix:start -->'
const MATRIX_END = '<!-- compat:matrix:end -->'

/** Bloco medido dos docs (entre os marcadores). */
function docsBlock(): string {
  const start = docs.indexOf(MATRIX_START)
  const end = docs.indexOf(MATRIX_END)
  assert.notEqual(start, -1, `docs/COMPATIBILITY.md sem ${MATRIX_START}`)
  assert.notEqual(end, -1, `docs/COMPATIBILITY.md sem ${MATRIX_END}`)
  assert.ok(end > start, 'marcadores dos docs fora de ordem')
  return docs.slice(start, end)
}

/** Linha da tabela dos docs para a tag. */
function docsLine(tag: string): string {
  const line = docsBlock().split('\n').find((candidate) => candidate.startsWith(`| \`${tag}\``))
  assert.ok(line !== undefined, `${tag} não aparece na tabela medida de docs/COMPATIBILITY.md`)
  return line as string
}

/** Estado esperado do veredito na tabela dos docs. */
function expectedVerdict(entry: TagEntry): 'pendente' | 'host-only' | 'suportada' | 'nao-suportada' {
  if (entry.supported === null || entry.clientSupported === null) return 'pendente'
  if (entry.supported === false) return 'nao-suportada'
  if (entry.clientSupported === true) return 'suportada'
  return 'host-only'
}

describe('matrix.json — esquema e integridade', () => {
  it('schema 1 e caminhos do Mac (principal, worktrees e estado) absolutos', () => {
    assert.equal(matrix.schema, 1)
    for (const field of ['primaryCheckout', 'worktreeRoot', 'stateRoot'] as const) {
      assert.equal(typeof matrix[field], 'string', `${field} deve ser string`)
      assert.ok(matrix[field].startsWith('/Volumes/Ext2TB/'), `${field} deve viver no HD externo do Mac`)
    }
    assert.equal(matrix.primaryCheckout, '/Volumes/Ext2TB/Projects/deepseek-harness')
  })

  it('train está ordenado por semver e é único', () => {
    assert.ok(matrix.train.length > 0)
    assert.equal(new Set(matrix.train).size, matrix.train.length, 'train tem versões repetidas')
    for (let index = 1; index < matrix.train.length; index += 1) {
      const previous = matrix.train[index - 1] as string
      const current = matrix.train[index] as string
      assert.ok(semver.compare(previous, current) < 0, `train fora de ordem: ${previous} → ${current}`)
    }
  })

  it('cada commit é 40 hex e cada tag de tags[] pertence a train', () => {
    const train = new Set(matrix.train)
    for (const entry of matrix.tags) {
      assert.match(entry.commit, /^[0-9a-f]{40}$/u, `${entry.tag}: commit inválido`)
      assert.match(entry.tag, /^dsh-v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u, `${entry.tag}: nome fora do padrão dsh-v*`)
      assert.equal(train.has(entry.version), true, `${entry.tag}: versão ${entry.version} fora de train`)
      assert.ok(entry.tag.endsWith(entry.version), `${entry.tag} deve terminar com a versão ${entry.version}`)
    }
  })

  it('supported/clientSupported ∈ true|false|null e clientSupported:true ⇒ supported:true', () => {
    for (const entry of matrix.tags) {
      for (const field of ['supported', 'clientSupported'] as const) {
        assert.ok(
          entry[field] === true || entry[field] === false || entry[field] === null,
          `${entry.tag}: ${field} fora de true|false|null`,
        )
      }
      if (entry.clientSupported === true) assert.equal(entry.supported, true, `${entry.tag}: cliente sem Host`)
      assert.equal(typeof entry.required, 'boolean', `${entry.tag}: required`)
      assert.ok(entry.channel === 'npm-latest' || entry.channel === 'alpha', `${entry.tag}: canal`)
      assert.ok(entry.node.length > 0, `${entry.tag}: engines.node do tag`)
    }
  })

  it('as tags required têm decisão (ou ficam pendentes para o exit 2 do runner)', () => {
    const required = matrix.tags.filter((entry) => entry.required)
    assert.ok(required.length >= 2, 'a matriz precisa de ao menos duas tags required (par adjacente do K7)')
    const versions = required.map((entry) => entry.version)
    assert.ok(versions.includes('0.2.3-alpha.2'), 'alpha.2 é o par mínimo do K7')
    assert.ok(versions.includes('0.2.3-alpha.3'), 'alpha.3 é o baseline')
    if (required.some((entry) => entry.supported === null)) {
      // Decisão pendente é um estado VÁLIDO da 1ª rodada: o runner sai 2 e o
      // docs mostra ⏳; nada a afirmar além de não haver estado impossível.
      assert.ok(required.every((entry) => entry.clientSupported === null || entry.supported === true))
    }
  })
})

describe('docs/COMPATIBILITY.md × matrix.json', () => {
  it('toda tag da matriz aparece na tabela medida com o MESMO estado', () => {
    for (const entry of matrix.tags) {
      const line = docsLine(entry.tag)
      const expected = expectedVerdict(entry)
      if (expected === 'pendente') assert.ok(line.includes('pendente'), `${entry.tag}: docs deveria mostrar pendente`)
      if (expected === 'nao-suportada') assert.ok(line.includes('não suportada'), `${entry.tag}: docs deveria mostrar não suportada`)
      if (expected === 'host-only') {
        assert.ok(line.includes('Host-only'), `${entry.tag}: docs deveria mostrar Host-only`)
        assert.ok(!line.includes('não suportada'), `${entry.tag}: docs contradiz Host-only`)
      }
      if (expected === 'suportada') {
        assert.ok(line.includes('suportada'), `${entry.tag}: docs deveria mostrar suportada`)
        assert.ok(!line.includes('Host-only'), `${entry.tag}: docs contradiz suportada`)
        assert.ok(!line.includes('não suportada'), `${entry.tag}: docs contradiz suportada`)
      }
    }
  })

  it('a tabela dos docs tem as colunas S1–S5 e o veredito', () => {
    const header = docsBlock().split('\n').find((line) => line.startsWith('| Tag |'))
    assert.ok(header !== undefined, 'cabeçalho da tabela medida ausente')
    for (const column of ['S1 range', 'S2 contrato', 'S3 runtime', 'S4 boot', 'S5 cliente', 'Veredito']) {
      assert.ok(header.includes(column), `coluna '${column}' ausente da tabela medida`)
    }
  })
})

describe('runner — descarte do `--` isolado do argv (pnpm 11)', () => {
  it("['run','--','--no-build'] ≡ ['run','--no-build']", async () => {
    const lib = await import('../../scripts/compat/lib.mjs') as { normalizeArgv: (argv: string[]) => string[] }
    assert.deepEqual(lib.normalizeArgv(['run', '--', '--no-build']), ['run', '--no-build'])
    assert.deepEqual(
      lib.normalizeArgv(['run', '--', '--tags', 'dsh-v0.2.3-alpha.2', '--', '--no-build']),
      ['run', '--tags', 'dsh-v0.2.3-alpha.2', '--no-build'],
    )
    // Sem `--`, o argv fica intacto (flags + posicionais).
    assert.deepEqual(lib.normalizeArgv(['run', '--no-build', '--keep']), ['run', '--no-build', '--keep'])
    // Um `--` já removido não reaparece.
    assert.deepEqual(lib.normalizeArgv([]), [])
  })
})
