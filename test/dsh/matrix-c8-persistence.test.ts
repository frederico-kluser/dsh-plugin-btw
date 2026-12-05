/**
 * C8 — matriz determinística (ROADMAP F5-01, PASSO 3): **persistência** (R6,
 * ADR-0009) com `DSH_HOME` temporário e relógio injetado.
 *
 * - `memory`: `list` = 1 após a troca; um NOVO serviço no mesmo `ctx` vê `list`
 *   = 0; `DSH_HOME` e a raiz de sessões idênticos antes×depois (nenhum
 *   `btw-sidecar`); pai idêntico (K4).
 * - `none`: `list` = 0 após `done`; nada é retido.
 * - `private-jsonl`: diretório `btw-sidecar` 0700, UM `*.jsonl` 0600 com nome
 *   hash (sem o `sessionId` cru) e UMA linha sem `reasoning`; recarga em novo
 *   serviço mantém a troca; TTL (+8 dias no relógio) apaga; `maxRecords:3` com
 *   5 perguntas deixa 3. Em todos os modos o pai fica idêntico (K4).
 */

import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { asDone, assertGrammar } from './support/grammar.ts'
import { readdirTree } from './_support/oracles.ts'
import { createWorld, textSide, worldSkip } from './_support/replay-world.ts'
import type { World } from './_support/replay-world.ts'

const skip = worldSkip()

/** Um dia em ms (TTL é `ttlDays` dias). */
const DAY_MS = 86_400_000

/** Entradas da raiz do `DSH_HOME` (nomes, ordenados). */
function homeEntries(world: World): string[] {
  return readdirTree(world.home).map(entry => entry.path)
}

/** Arquivos `*.jsonl` do diretório privado do fio lateral. */
function sidecarFiles(world: World): string[] {
  const dir = join(world.home, 'btw-sidecar')
  return readdirTree(dir).filter(entry => entry.path.endsWith('.jsonl')).map(entry => entry.path)
}

/** Asserção de K4: o PAI (eventos/inbox/arquivo de sessão) não mudou. */
async function assertParentUnchanged(world: World, before: Awaited<ReturnType<World['fingerprint']>>): Promise<void> {
  const after = await world.fingerprint()
  assert.deepEqual(after, before, 'K4: a persistência não escreve na sessão-pai')
}

describe('C8 — persistência: memory, none (zero arquivos) e private-jsonl', { skip }, () => {
  it('C8(1) memory: list=1, novo serviço vê 0 e nenhum arquivo novo no DSH_HOME', { skip }, async (t) => {
    const world = await createWorld({ parent: 'c1-idle', side: [textSide('SIDE_A1')], btw: { persistence: 'memory' } })
    try {
      await world.runParent('pergunta do pai')
      // O fingerprint FLUSHA a sessão: tire as fotos de árvore DEPOIS dele.
      const before = await world.fingerprint()
      const homeBefore = homeEntries(world)
      const sessionsBefore = readdirTree(world.sessionsRoot).map(entry => entry.path)
      const result = await world.ask('pergunta guardada em memória')
      assertGrammar(result.chunks)
      asDone(result.chunks)
      await world.store.flush()
      await assertParentUnchanged(world, before)

      assert.equal(world.service.list(world.parentId).length, 1, 'memory: a troca vive no anel')
      assert.equal(world.service.list(world.parentId)[0]?.answer, 'SIDE_A1')
      assert.deepEqual(homeEntries(world), homeBefore, 'nenhum arquivo novo no DSH_HOME (sem btw-sidecar)')
      assert.deepEqual(readdirTree(world.sessionsRoot).map(entry => entry.path), sessionsBefore)
      assert.equal(homeEntries(world).includes('btw-sidecar/'), false)

      // NOVO serviço no MESMO ctx: estado em memória é por serviço.
      const fresh = await world.createThreadService()
      assert.equal(fresh.store.list(world.parentId).length, 0, 'novo serviço ⇒ list=0')
      t.diagnostic(`C8(1) list=${world.service.list(world.parentId).length} home=${homeEntries(world).join(',') || '-'}`)
    } finally {
      await world.close()
    }
  })

  it('C8(2) none: list=0 após done e nada retido', { skip }, async (t) => {
    const world = await createWorld({ parent: 'c1-idle', side: [textSide('SIDE_A1')], btw: { persistence: 'none' } })
    try {
      await world.runParent('pergunta do pai')
      const homeBefore = homeEntries(world)
      const before = await world.fingerprint()
      const result = await world.ask('pergunta efêmera')
      assertGrammar(result.chunks)
      asDone(result.chunks)
      assert.equal(world.service.list(world.parentId).length, 0, 'none: retém ZERO')
      assert.deepEqual(homeEntries(world), homeBefore)
      await assertParentUnchanged(world, before)
      const fresh = await world.createThreadService()
      assert.equal(fresh.store.list(world.parentId).length, 0)
      t.diagnostic(`C8(2) list=${world.service.list(world.parentId).length}`)
    } finally {
      await world.close()
    }
  })

  it('C8(3) private-jsonl: 0700/0600, nome hash, 1 linha sem reasoning e recarga mantém', { skip }, async (t) => {
    const world = await createWorld({
      parent: 'c1-idle',
      side: [textSide('SIDE_PRIVADA')],
      btw: { persistence: 'private-jsonl', privateJsonl: { ttlDays: 7 } },
    })
    try {
      await world.runParent('pergunta do pai')
      const before = await world.fingerprint()
      const result = await world.ask('pergunta com persistência')
      assertGrammar(result.chunks)
      asDone(result.chunks)
      await world.store.flush()
      await assertParentUnchanged(world, before)

      const dir = join(world.home, 'btw-sidecar')
      const dirMode = statSync(dir).mode & 0o777
      assert.equal(dirMode, 0o700, `diretório btw-sidecar 0700 (modo=${dirMode.toString(8)})`)
      const files = sidecarFiles(world)
      assert.equal(files.length, 1, `1 arquivo *.jsonl (achei ${files.join(',')})`)
      const fileName = files[0] as string
      assert.match(fileName, /^[0-9a-f]{32}\.jsonl$/, 'nome = hash do sessionId (path-safe)')
      assert.equal(fileName.includes(world.parentId), false, 'nome NÃO contém o sessionId cru')
      const filePath = join(dir, fileName)
      const fileMode = statSync(filePath).mode & 0o777
      assert.equal(fileMode, 0o600, `arquivo 0600 (modo=${fileMode.toString(8)})`)

      const raw = readFileSync(filePath, 'utf8')
      const lines = raw.split('\n').filter(line => line.length > 0)
      assert.equal(lines.length, 1, 'UMA linha JSON por troca')
      assert.equal(raw.includes('reasoning'), false, 'disco nunca guarda reasoning')
      const record = JSON.parse(lines[0] as string) as { readonly sessionId?: unknown; readonly exchange?: { readonly id?: unknown; readonly answer?: unknown } }
      assert.equal(typeof record.sessionId, 'string')
      assert.equal(record.exchange?.answer, 'SIDE_PRIVADA')

      // Recarga em NOVO serviço (mesmo ctx/homedir): mantém a troca.
      const reloaded = await world.createThreadService()
      const exchanges = reloaded.store.list(world.parentId)
      assert.equal(exchanges.length, 1, 'recarga mantém a troca')
      assert.equal(exchanges[0]?.answer, 'SIDE_PRIVADA')

      // TTL: +8 dias no relógio injetado e a poda remove.
      await world.clock.advance(8 * DAY_MS)
      const purged = await world.threadPersistence?.purge()
      assert.ok((purged?.removedRecords ?? 0) >= 1, `purge removeu ${String(purged?.removedRecords)} registro(s) expirado(s)`)
      assert.deepEqual(sidecarFiles(world), [], 'TTL: nenhum arquivo após a poda')
      const expired = await world.createThreadService()
      assert.equal(expired.store.list(world.parentId).length, 0, 'TTL: recarga não vê a troca expirada')
      t.diagnostic(
        `C8(3) file=${fileName} mode=${fileMode.toString(8)}`
        + ` reload=${exchanges.length} purged=${String(purged?.removedRecords)}`,
      )
    } finally {
      await world.close()
    }
  })

  it('C8(4) private-jsonl maxRecords:3 com 5 perguntas deixa 3', { skip }, async (t) => {
    const side = [
      textSide('R1'), textSide('R2'), textSide('R3'), textSide('R4'), textSide('R5'),
    ]
    const world = await createWorld({
      parent: 'c1-idle',
      side,
      btw: { persistence: 'private-jsonl', privateJsonl: { ttlDays: 7, maxRecords: 3 } },
    })
    try {
      await world.runParent('pergunta do pai')
      const before = await world.fingerprint()
      for (let index = 0; index < side.length; index += 1) {
        if (index > 0) await world.clock.advance(1000)
        const result = await world.ask(`pergunta ${index + 1}`)
        assertGrammar(result.chunks)
        asDone(result.chunks)
      }
      await assertParentUnchanged(world, before)
      await world.store.flush()
      // A poda global pode ter sido agendada em microtarefa pelos próprios
      // `save` (D5); chamar `purge()` de novo converge e é idempotente.
      const purged = await world.threadPersistence?.purge()
      const stillThere = sidecarFiles(world)
      assert.equal(stillThere.length, 1, 'um arquivo por sessão (reescrito com o teto global)')
      // O teto global de 3 registros vale MESMO que a poda já tenha sido feita.
      assert.ok((await world.threadPersistence?.purge()) !== undefined)
      const reloaded = await world.createThreadService()
      const kept = reloaded.store.list(world.parentId)
      assert.equal(kept.length, 3, `maxRecords:3 ⇒ ${kept.length} trocas`)
      assert.deepEqual(kept.map(exchange => exchange.answer), ['R3', 'R4', 'R5'], 'mantém as 3 mais recentes')
      t.diagnostic(`C8(4) kept=${kept.map(exchange => exchange.answer).join(',')} purged=${String(purged?.removedRecords)}`)
    } finally {
      await world.close()
    }
  })
})
