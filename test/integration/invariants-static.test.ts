/**
 * Invariantes ESTÁTICAS do núcleo (ROADMAP F1-09, PASSO 8) — roda no
 * `pnpm test` SEM checkout do DSH (não importa valor de `@deepseek-ai/*`).
 *
 * Varre `src/host/**` e `src/shared/**` (comentários removidos) e falha se
 * aparecer a superfície proibida pelo desenho (G5/G6/G7; ADR-11):
 * `session.append(`, mutadores de agente, criação de sessão, APIs deprecated de
 * leitura, `tool_choice`, `purpose: 'compaction'` e `randomUUID`; nenhum
 * `import` de valor de `@deepseek-ai/*` fora de `dsh-compat.ts`; e
 * `request-builder.ts` não declara a propriedade `system`.
 *
 * Também prova a GRAMÁTICA do `assertGrammar` (sequências válidas + 6
 * inválidas) e que o scanner não é vacuoso (amostras sintéticas).
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertGrammar } from '../dsh/support/grammar.ts'
import type { BtwChunk } from '../../src/shared/wire.ts'

/** Raiz do repositório (este arquivo vive em `test/integration/`). */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** Um padrão proibido em `src/host/**` e `src/shared/**`. */
interface BannedPattern {
  /** Nome estável na mensagem de falha. */
  readonly name: string
  /** Regex aplicado ao código SEM comentários. */
  readonly regex: RegExp
  /**
   * Arquivos (posix, relativos à raiz) isentos SÓ deste padrão — espelha a
   * allowlist do lint R13. Vazio/ausente = nenhuma isenção.
   */
  readonly allow?: readonly string[]
}

/** Superfície proibida (G5/G6/G7; ADR-11; RC-01/07; R06 do `lint:banned`). */
const BANNED_PATTERNS: readonly BannedPattern[] = [
  { name: 'session.append', regex: /session\.append\(/ },
  { name: 'agent.<mutator>', regex: /agent\.(?:inject|followup|steer|send)\(/ },
  { name: 'sessions.create|fork', regex: /sessions\.(?:create|fork)\(/ },
  {
    name: 'deprecated session API',
    regex: /snapshotEvents|eventAt\(|ownEvents|appendLifecycle|completedTurnPrefix|latestCompletedPrefixBoundary|appendPluginRecord|isOwnedBy|agents\.roots/,
  },
  {
    name: 'tool_choice',
    regex: /tool_choice|toolChoice/,
    // F4-02 (N7/ADR-05): o opt-in auditado vive em provider-policy.ts; os demais
    // arquivos só carregam a CHAVE de config (`toolChoiceNone`), o enum do
    // `status` do fio e a linha de aviso — nenhum envia o campo ao provedor.
    allow: ['src/host/provider-policy.ts', 'src/host/config.ts', 'src/shared/config.ts', 'src/shared/wire.ts'],
  },
  { name: 'purpose compaction', regex: /purpose\s*:\s*['"]compaction['"]/ },
  { name: 'randomUUID', regex: /randomUUID/ },
]

/**
 * Remove comentários de bloco (`/* … *\/`), linhas que começam com `//` e
 * comentários de fim de linha precedidos de espaço. Nunca reescreve strings
 * (URLs como `https://…` não têm espaço antes de `//`).
 * @param source - conteúdo do arquivo.
 * @returns o código sem comentários.
 */
function stripComments(source: string): string {
  const withoutBlocks = source.replace(/\/\*[\s\S]*?\*\//g, '')
  return withoutBlocks
    .split('\n')
    .map(line => (/^\s*\/\//.test(line) ? '' : line.replace(/[ \t]+\/\/.*$/, '')))
    .join('\n')
}

/**
 * Procura os padrões proibidos num texto de código.
 * @param source - código-fonte.
 * @returns as ocorrências (nome do padrão + trecho casado).
 */
function scanBanned(source: string, path?: string): { readonly pattern: string; readonly match: string }[] {
  const code = stripComments(source)
  const violations: { pattern: string; match: string }[] = []
  for (const pattern of BANNED_PATTERNS) {
    if (path !== undefined && pattern.allow?.includes(path) === true) continue
    const match = pattern.regex.exec(code)
    if (match !== null) violations.push({ pattern: pattern.name, match: match[0] })
  }
  return violations
}

/**
 * Lista os imports de VALOR de `@deepseek-ai/*` (um `import type` é aceito).
 * @param source - código-fonte.
 * @returns os módulos importados por valor.
 */
function dshValueImports(source: string): string[] {
  const code = stripComments(source)
  const found: string[] = []
  const starts = [...code.matchAll(/(?:^|\n)[ \t]*import\b/g)]
  for (const startMatch of starts) {
    const start = (startMatch.index as number) + startMatch[0].length - 'import'.length
    const statement = /^import\b[\s\S]*?from\s*['"]([^'"]+)['"]/.exec(code.slice(start))
    if (statement === null) continue
    const specifier = statement[1] as string
    if (!specifier.startsWith('@deepseek-ai/')) continue
    if (/^import\s+type\b/.test(statement[0])) continue
    found.push(specifier)
  }
  return found
}

/**
 * Lista os arquivos `.ts` de um diretório de `src/`, recursivamente e ordenados.
 * @param directory - caminho absoluto.
 * @returns caminhos absolutos.
 */
function listTsFiles(directory: string): string[] {
  const output: string[] = []
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const absolute = join(current, entry.name)
      if (entry.isDirectory()) walk(absolute)
      else if (entry.isFile() && entry.name.endsWith('.ts')) output.push(absolute)
    }
  }
  walk(directory)
  return output.sort()
}

/** Arquivos varríveis de `src/host` + `src/shared`. */
function sourceFiles(): { readonly host: string[]; readonly shared: string[] } {
  return {
    host: listTsFiles(join(ROOT, 'src', 'host')),
    shared: listTsFiles(join(ROOT, 'src', 'shared')),
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Scanner estático
// ────────────────────────────────────────────────────────────────────────────

describe('invariantes estáticas de src/host e src/shared', () => {
  it('a varredura encontra os arquivos esperados (não é vacuosa)', () => {
    const files = sourceFiles()
    assert.ok(files.host.length >= 8, `src/host tem ${files.host.length} arquivos .ts`)
    assert.ok(files.shared.length >= 2, `src/shared tem ${files.shared.length} arquivos .ts`)
    const names = [...files.host, ...files.shared].map(file => relative(ROOT, file))
    assert.ok(names.includes('src/host/service.ts'))
    assert.ok(names.includes('src/host/request-builder.ts'))
    assert.ok(names.includes('src/host/snapshot.ts'))
    assert.ok(names.includes('src/host/dsh-compat.ts'))
    assert.ok(names.includes('src/shared/config.ts'))
    assert.ok(names.includes('src/shared/wire.ts'))
  })

  it('nenhum padrão proibido aparece no código (comentários ignorados)', () => {
    const files = [...sourceFiles().host, ...sourceFiles().shared]
    const failures: string[] = []
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      const relativePath = relative(ROOT, file).split(sep).join('/')
      for (const violation of scanBanned(source, relativePath)) {
        failures.push(`${relativePath}: ${violation.pattern} (${violation.match})`)
      }
    }
    assert.deepEqual(failures, [], failures.join('\n'))
  })

  it("nenhum import de VALOR de '@deepseek-ai/*' (só import type)", () => {
    const files = [...sourceFiles().host, ...sourceFiles().shared]
    const failures: string[] = []
    for (const file of files) {
      const relativePath = relative(ROOT, file)
      if (relativePath === 'src/host/dsh-compat.ts') continue
      const imports = dshValueImports(readFileSync(file, 'utf8'))
      for (const specifier of imports) failures.push(`${relativePath}: import de valor de ${specifier}`)
    }
    assert.deepEqual(failures, [], failures.join('\n'))
  })

  it("request-builder.ts não declara a propriedade `system`", () => {
    const source = stripComments(readFileSync(join(ROOT, 'src', 'host', 'request-builder.ts'), 'utf8'))
    assert.equal(/\bsystem\s*:/.test(source), false, 'request-builder.ts não monta `system` (ADR-03)')
    assert.ok(source.includes("purpose: 'btw'"), 'o construtor marca purpose: btw')
  })
})

// ────────────────────────────────────────────────────────────────────────────
// O scanner detecta (controle positivo) e respeita comentários
// ────────────────────────────────────────────────────────────────────────────

describe('o scanner estático é sensível (controles sintéticos)', () => {
  it('detecta cada padrão proibido em código sintético', () => {
    const samples = [
      'session.append(\'x\', {})',
      'agent.inject(message)',
      'agents.sessions.create(id)',
      'sessions.fork(id)',
      'session.snapshotEvents()',
      'eventAt(3)',
      'agents.roots()',
      "const options = { tool_choice: 'none' }",
      'const toolChoice = 1',
      "purpose: 'compaction'",
      'const id = randomUUID()',
    ]
    const detected = samples.map(sample => scanBanned(sample).length > 0)
    assert.deepEqual(detected, samples.map(() => true), `amostras não detectadas: ${JSON.stringify(samples)}`)
  })

  it('ignora comentários de bloco, linhas `//` e `//` de fim de linha', () => {
    const commented = [
      '/** session.append( e tool_choice em documento */ const a = 1',
      '// sessions.create(id)',
      'const url = \'https://api.deepseek.com/anthropic\'',
      'const b = 2 // randomUUID() citado num comentário',
    ].join('\n')
    assert.deepEqual(scanBanned(commented), [])
    assert.deepEqual(dshValueImports("import type { X } from '@deepseek-ai/dsh-llm'"), [])
    assert.deepEqual(dshValueImports("import { X } from '@deepseek-ai/dsh-llm'"), ['@deepseek-ai/dsh-llm'])
    assert.deepEqual(dshValueImports("import { readFileSync } from 'node:fs'"), [])
  })

  it('a isenção de tool_choice vale SÓ para os arquivos do contrato da F4-02', () => {
    const sample = "const body = { tool_choice: 'none' }"
    assert.equal(scanBanned(sample).length, 1, 'sem path: continua proibido')
    assert.equal(scanBanned(sample, 'src/host/ask.ts').length, 1, 'fora da allowlist: proibido')
    assert.equal(scanBanned(sample, 'src/host/service.ts').length, 1, 'service.ts não está isento')
    for (const allowed of ['src/host/provider-policy.ts', 'src/host/config.ts', 'src/shared/config.ts', 'src/shared/wire.ts']) {
      assert.deepEqual(scanBanned(sample, allowed), [], `${allowed}: isento pelo contrato da F4-02`)
    }
  })
})

// ────────────────────────────────────────────────────────────────────────────
// Gramática do assertGrammar (pura, sem DSH)
// ────────────────────────────────────────────────────────────────────────────

/** Chunks mínimos para as sequências da gramática. */
const ACCEPTED: BtwChunk = { kind: 'accepted', exchangeId: 'bx_test', openTurn: false, route: { provider: 'p', model: 'm' } }
const DELTA: BtwChunk = { kind: 'text-delta', text: 'x' }
const USAGE: BtwChunk = {
  kind: 'usage',
  usage: { inputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 1, cacheHitRatio: 0, costUsd: null },
}
const DONE: BtwChunk = {
  kind: 'done',
  exchange: { id: 'bx_test', question: 'q', answer: 'x', at: '2026-01-01T00:00:00.000Z', openTurn: false },
}
const ERROR: BtwChunk = { kind: 'error', code: 'btw/provider', message: 'falhou', retryable: true }

describe('assertGrammar: sequências válidas', () => {
  it('aceita accepted → delta → usage → done', () => {
    assertGrammar([ACCEPTED, DELTA, USAGE, DONE])
  })

  it('aceita a recusa antes da admissão (um único error)', () => {
    assertGrammar([ERROR])
  })

  it('aceita accepted → error (falha depois da admissão)', () => {
    assertGrammar([ACCEPTED, ERROR])
  })
})

describe('assertGrammar: 6 sequências inválidas', () => {
  const invalid: readonly { readonly name: string; readonly chunks: readonly BtwChunk[] }[] = [
    { name: 'vazio', chunks: [] },
    { name: 'sem accepted', chunks: [DELTA, DONE] },
    { name: 'dois terminais', chunks: [ACCEPTED, DONE, ERROR] },
    { name: 'terminal não é o último', chunks: [ACCEPTED, DONE, DELTA] },
    { name: 'usage depois do done', chunks: [ACCEPTED, DELTA, DONE, USAGE] },
    { name: 'accepted fora do início', chunks: [DELTA, ACCEPTED, DONE] },
  ]
  for (const sequence of invalid) {
    it(`rejeita ${sequence.name}`, () => {
      assert.throws(() => assertGrammar(sequence.chunks), /AssertionError|stream|accepted|terminal|usage|recusa/)
    })
  }
})
