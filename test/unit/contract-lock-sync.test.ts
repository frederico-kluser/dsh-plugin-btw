import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SEAMS, renderDoc } from '../../scripts/gen-contract-lock.mjs'
import { RULES } from '../../scripts/lint-banned-apis.mjs'

/** Lock commitado (gerado no Mac; commitado pelo próprio Mac). */
const lock = JSON.parse(readFileSync(new URL('../../contracts/dsh-contract.lock.json', import.meta.url), 'utf8'))
/** Documento gerado, commitado junto do lock. */
const doc = readFileSync(new URL('../../docs/CONTRACTS.md', import.meta.url), 'utf8')

type LockedSeam = {
  id: string
  group: string
  file: string
  kind: string
  anchor: string
  forbid?: string
  why: string
  line: number
  text: string
}

type CatalogSeam = {
  id: string
  file: string
  kind: string
  anchor: string
  forbid?: string
}

/** Projeta um seam nas cinco chaves que o lock precisa espelhar do catálogo. */
function catalogKeys(seam: { id: string, file: string, kind: string, anchor: string, forbid?: string }): CatalogSeam {
  return {
    id: seam.id,
    file: seam.file,
    kind: seam.kind,
    anchor: seam.anchor,
    ...seam.forbid === undefined ? {} : { forbid: seam.forbid },
  }
}

const SYNC_ERROR = 'Erro: o catálogo mudou e o lock não foi regenerado — Solução: pnpm run gen:contract-lock'

test('lock.seams espelha SEAMS em id, file, kind, anchor e forbid (mesma ordem)', () => {
  const locked = (lock.seams as LockedSeam[]).map(catalogKeys)
  const declared = (SEAMS as CatalogSeam[]).map(catalogKeys)
  assert.deepEqual(locked, declared, SYNC_ERROR)
})

test('o lock tem 78 seams e cada um tem group, file, line, text e why preenchidos', () => {
  assert.equal((lock.seams as LockedSeam[]).length, 78)
  for (const seam of lock.seams as LockedSeam[]) {
    assert.ok(seam.group.length > 0, `${seam.id} sem group`)
    assert.ok(seam.file.length > 0, `${seam.id} sem file`)
    assert.ok(Number.isInteger(seam.line) && seam.line > 0, `${seam.id} sem line`)
    assert.ok(seam.text.length > 0, `${seam.id} sem text`)
    assert.ok(seam.why.length > 0, `${seam.id} sem why`)
  }
})

test('docs/CONTRACTS.md é byte-idêntico a renderDoc(lock, RULES)', () => {
  assert.equal(doc, renderDoc(lock, RULES), SYNC_ERROR)
})

test('renderDoc é determinístico e não usa tabelas GFM', () => {
  const first = renderDoc(lock, RULES)
  assert.equal(first, renderDoc(lock, RULES))
  const tableLines = first.split('\n').filter((line) => /^\s*\|/.test(line))
  assert.deepEqual(tableLines, [], 'CONTRACTS.md não pode conter tabelas GFM (os textos têm «|»)')
})

test('docs/CONTRACTS.md lista os 78 ids e as 17 regras', () => {
  for (const seam of lock.seams as LockedSeam[]) assert.ok(doc.includes(`\`${seam.id}\``), `doc sem seam ${seam.id}`)
  for (const rule of RULES) assert.ok(doc.includes(`### ${rule.id} — ${rule.name}`), `doc sem regra ${rule.id}`)
  assert.ok(doc.includes('Gerado por `scripts/gen-contract-lock.mjs` — não edite à mão'))
})
