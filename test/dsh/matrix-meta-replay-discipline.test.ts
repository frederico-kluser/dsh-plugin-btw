/**
 * Meta — disciplina do replay e determinismo (ROADMAP F5-01, PASSO 4).
 *
 * (1) Varredura programática: `install`+`LlmReplay` existe SÓ em
 *     `_support/replay-world.ts` (as agulhas são montadas por CONCATENAÇÃO e
 *     este arquivo se exclui da varredura — senão acha a si mesmo e o grep de
 *     aceite nunca fica vazio).
 * (2) Toda `*.override.json` carrega pelo parser do replay
 *     (`loadReplayScript({file: <inexistente>, overrideFile})`) com ≥ 1 entrada,
 *     sem caminho absoluto e sem segredo.
 * (3) Controle NEGATIVO: um mundo com 2 entradas e 1 turno ⇒ `close()` rejeita
 *     com `/fixture not fully consumed/` (o `assertConsumed` não é vácuo).
 * (4) Tokens proibidos nos arquivos DESTA tarefa (nunca nos helpers de F1-06/
 *     F1-09, que usam `FakeClock`/`setTimeout(` legitimamente):
 *     `set`+`Timeout(`, `slee`+`p(`, `Math.`+`random`, `liste`+`n(`, `port: `+0,
 *     `snapshot`+`Events`, `event`+`At`, `own`+`Events`.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createWorld, loadReplayEntries, textChunks, worldSkip } from './_support/replay-world.ts'

const skip = worldSkip()

/** Raiz `test/dsh` (onde este arquivo vive). */
const DSL_ROOT = import.meta.dirname

/** Raiz das fixtures de replay. */
const FIXTURES_ROOT = join(DSL_ROOT, '..', 'fixtures', 'replay')

/** Nome deste arquivo (excluído da varredura: ele FALA dos tokens). */
const META_FILE = 'matrix-meta-replay-discipline.test.ts'

/** Lista recursiva de `.ts` sob `dir` (caminhos absolutos). */
function tsFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...tsFiles(full))
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(full)
  }
  return out.sort()
}

/** Arquivos cobertos pelo meta-teste: `_support/**` + `matrix-*.test.ts` (sem ele). */
function matrixFiles(): string[] {
  const support = tsFiles(join(DSL_ROOT, '_support'))
  const matrices = readdirSync(DSL_ROOT)
    .filter(name => name.startsWith('matrix-') && name.endsWith('.test.ts') && name !== META_FILE)
    .map(name => join(DSL_ROOT, name))
  return [...support, ...matrices.sort()]
}

/** Caminho relativo à raiz de `test/dsh` (para mensagens de falha legíveis). */
function relativeToDsl(file: string): string {
  return file.startsWith(`${DSL_ROOT}/`) ? file.slice(DSL_ROOT.length + 1) : file
}

/** Todas as fixtures `*.override.json` (nomes ordenados). */
function fixtureFiles(): string[] {
  return readdirSync(FIXTURES_ROOT)
    .filter(name => name.endsWith('.override.json'))
    .sort()
    .map(name => join(FIXTURES_ROOT, name))
}

describe('meta — disciplina do replay e determinismo (F5-01)', { skip }, () => {
  it('meta(1) installLlmReplay( só existe em _support/replay-world.ts', { skip }, () => {
    // Agulha montada por concatenação: este arquivo não contém o literal.
    const needle = 'install' + 'LlmReplay('
    // A agulha do CALL é ainda mais específica: uma única instalação real.
    const callNeedle = 'replayModule.install' + 'LlmReplay('
    const offenders: string[] = []
    let callSites = 0
    for (const file of matrixFiles()) {
      const text = readFileSync(file, 'utf8')
      if (text.includes(callNeedle)) {
        if (relativeToDsl(file) === '_support/replay-world.ts') callSites += text.split(callNeedle).length - 1
        else offenders.push(relativeToDsl(file))
      }
      if (relativeToDsl(file) !== '_support/replay-world.ts' && text.includes(needle)) {
        offenders.push(`${relativeToDsl(file)} (menção)`)
      }
    }
    assert.deepEqual(offenders, [], `installLlmReplay fora da porta única: ${offenders.join(', ')}`)
    assert.equal(callSites, 1, 'replay-world.ts instala o replay UMA vez (por mundo)')
  })

  it('meta(2) toda *.override.json carrega pelo parser do replay e é portátil', { skip }, async () => {
    const fixtures = fixtureFiles()
    assert.ok(fixtures.length >= 7, `fixtures de replay suficientes (achei ${fixtures.length})`)
    for (const file of fixtures) {
      const entries = await loadReplayEntries(file)
      assert.ok(entries.length >= 1, `${file}: precisa de ≥ 1 entrada ReplayEntry`)
      const raw = readFileSync(file, 'utf8')
      for (const [label, text] of [['arquivo', raw], ['entradas', JSON.stringify(entries)]] as const) {
        assert.equal(
          /\/Users\/|\/home\/|sk-[A-Za-z0-9]{10,}/.test(text),
          false,
          `${file}: ${label} tem caminho absoluto ou segredo`,
        )
      }
    }
  })

  it('meta(3) controle negativo: replay não consumido derruba o close()', { skip }, async () => {
    const world = await createWorld({
      parent: [
        { kind: 'chunks', chunks: textChunks('APENAS_UM') },
        { kind: 'chunks', chunks: textChunks('NUNCA_CONSUMIDO') },
      ],
    })
    try {
      await world.runParent('um único turno consome uma entrada')
      await assert.rejects(
        () => world.close(),
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error)
          assert.match(message, /fixture not fully consumed/, `mensagem: ${message}`)
          return true
        },
        'assertConsumed() precisa detectar a entrada não consumida',
      )
    } finally {
      // O close do controle NEGATIVO já rodou (e rejeitou); garante limpeza.
      await world.close().catch(() => {})
    }
  })

  it('meta(4) tokens proibidos (determinismo) fora de _support/waits.ts', { skip }, () => {
    // Cada agulha é montada por concatenação: o meta-teste não se auto-detecta.
    const banned: readonly { readonly label: string; readonly needle: string }[] = [
      { label: 'setTimeout(', needle: 'set' + 'Timeout(' },
      { label: 'sleep(', needle: 'slee' + 'p(' },
      { label: 'Math.random', needle: 'Math.' + 'random' },
      { label: 'listen(<porta>)', needle: 'liste' + 'n(' },
      { label: 'port: <número>', needle: 'port: ' + '0' },
      { label: 'snapshotEvents', needle: 'snapshot' + 'Events' },
      { label: 'eventAt', needle: 'event' + 'At' },
      { label: 'ownEvents', needle: 'own' + 'Events' },
    ]
    const offenders: string[] = []
    for (const file of matrixFiles()) {
      const relative = relativeToDsl(file)
      if (relative === '_support/waits.ts') continue // único lugar com timer de espera
      const lines = readFileSync(file, 'utf8').split('\n')
      for (const [index, line] of lines.entries()) {
        for (const entry of banned) {
          if (!line.includes(entry.needle)) continue
          offenders.push(`${relative}:${index + 1} «${entry.label}»`)
        }
      }
    }
    assert.deepEqual(offenders, [], `tokens proibidos: ${offenders.join(' | ')}`)
  })
})
