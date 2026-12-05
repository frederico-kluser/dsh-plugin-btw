/**
 * F3-02 — funções puras e casos degenerados da persistência `private-jsonl`:
 * os **11** casos nomeados no PASSO 6 do ROADMAP. Sem DSH, sem Cordis, sem
 * `sleep`, sem FS real no caminho feliz (só `mkdtemp` para os casos que
 * exigem um `homeDir`), relógio determinístico e PRNG de *seed*.
 *
 * O módulo é a implementação da porta `ThreadPersistencePort` da F3-01 para o
 * modo opt-in `private-jsonl` (R6/N5; ADR-09/14).
 */

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import {
  createPrivateJsonlPort,
  hashSessionId,
  MAX_RECORD_BYTES,
  parseRecord,
  selectSurvivors,
  serializeRecord,
  type PrivateJsonlOptions,
} from '../../src/host/persistence.ts'
import { resolveConfig } from '../../src/shared/config.ts'
import type { BtwExchange, BtwUsage } from '../../src/shared/wire.ts'
import { createPrng } from '../helpers/prng.ts'

/** Instante-base de TODOS os testes (determinístico; nenhum `Date.now`). */
const NOW = Date.parse('2026-12-04T00:00:00.000Z')

/** ISO-8601 de `ms` após `NOW` (positivo) ou antes (negativo). */
function iso(offsetMs = 0): string {
  return new Date(NOW + offsetMs).toISOString()
}

/** Troca de fábrica (JSON puro; sobrescrita por caso). */
function exchange(id: string, overrides: Partial<BtwExchange> = {}): BtwExchange {
  return {
    id,
    question: `q-${id}`,
    answer: `a-${id}`,
    at: iso(0),
    openTurn: false,
    ...overrides,
  }
}

/** Config `private-jsonl` validada (padrões do §5.4). */
function jsonlConfig(partial: Parameters<typeof resolveConfig>[0] = {}) {
  return resolveConfig({ persistence: 'private-jsonl', ...partial })
}

/** Home temporário de um caso (nunca `~/.dsh`). */
const scratch = mkdtempSync(join(tmpdir(), 'btw-persist-unit-'))
after(() => { rmSync(scratch, { recursive: true, force: true }) })

/** Porta com config fixa e avisadores capturados (para os casos sem FS). */
function makePort(overrides: Partial<PrivateJsonlOptions> = {}): {
  readonly port: ReturnType<typeof createPrivateJsonlPort>
  readonly warnings: string[]
  readonly infos: string[]
} {
  const warnings: string[] = []
  const infos: string[] = []
  const config = jsonlConfig()
  const port = createPrivateJsonlPort({
    homeDir: join(scratch, 'home'),
    getConfig: () => config,
    warn: (message) => { warnings.push(message) },
    info: (message) => { infos.push(message) },
    ...overrides,
  })
  return { port, warnings, infos }
}

describe('private-jsonl: funções puras e casos degenerados (F3-02)', () => {
  test('hashSessionId is deterministic, 32 lowercase hex chars and path-safe', () => {
    const sessionId = '../../../etc/passwd?x=1 / sem nome'
    const hash = hashSessionId(sessionId)
    assert.match(hash, /^[0-9a-f]{32}$/u)
    assert.equal(hash, hashSessionId(sessionId))
    assert.equal(hash.length, 32)
    assert.equal(hash.includes('/'), false)
    assert.equal(hash.includes('\\'), false)
    assert.equal(hash.includes('..'), false)
    assert.notEqual(hash, hashSessionId(`${sessionId}!`))
    assert.equal(hashSessionId(''), hashSessionId(''))
  })

  test('hashSessionId has no collision across 10000 seeded random ids', () => {
    const prng = createPrng(0x5eed)
    const ids = new Set<string>()
    for (let index = 0; index < 10_000; index += 1) {
      const sessionId = `sess-${prng.int(1_000_000_000)}-${index}-${prng.bool() ? 'a' : 'b'}`
      ids.add(sessionId)
    }
    assert.equal(ids.size, 10_000)
    const hashes = new Set<string>()
    for (const sessionId of ids) hashes.add(hashSessionId(sessionId))
    assert.equal(hashes.size, 10_000)
  })

  test('serializeRecord redacts question and answer on the disk copy only', () => {
    const secret = 'sk-abcdefghijklmnopqrstuvwx'
    const exchangeInMemory = exchange('e1', {
      question: `a chave do cliente é ${secret}`,
      answer: `chamei a API com Authorization: Bearer ${'A'.repeat(20)}`,
    })
    const line = serializeRecord('session-1', exchangeInMemory)
    assert.equal(line.includes(secret), false, 'o segredo não pode aparecer na cópia de disco')
    assert.equal(line.includes('A'.repeat(20)), false, 'o Bearer não pode aparecer na cópia de disco')
    assert.ok(line.includes('[redacted:api-key]'), 'a redação preserva o marcador de tipo')
    assert.ok(line.includes('Bearer [redacted]'), 'a redação preserva o rótulo Bearer')
    // A troca ORIGINAL (memória) não é mutada: a redação é só da cópia de disco.
    assert.equal(exchangeInMemory.question.includes(secret), true)
    const parsed = parseRecord(line, hashSessionId('session-1'))
    assert.ok(parsed !== undefined)
    assert.equal(parsed.exchange.question.includes(secret), false)
    assert.equal(parsed.exchange.answer.includes('A'.repeat(20)), false)
  })

  test('serializeRecord drops reasoning and unknown fields', () => {
    const withExtras = {
      ...exchange('e1', { reasoning: 'RACIOCÍNIO-SECRETO-DO-MODELO' }),
      extra: 'campo-desconhecido',
      nested: { a: 1 },
    } as unknown as BtwExchange
    const line = serializeRecord('session-1', withExtras)
    assert.equal(line.includes('RACIOCÍNIO-SECRETO-DO-MODELO'), false)
    assert.equal(line.includes('rationale'), false)
    assert.equal(line.includes('extra'), false)
    assert.equal(line.includes('campo-desconhecido'), false)
    assert.equal(line.includes('nested'), false)
    const parsed = parseRecord(line, hashSessionId('session-1'))
    assert.ok(parsed !== undefined)
    assert.equal(Object.hasOwn(parsed.exchange, 'reasoning'), false)
    const usageWithExtras = {
      inputTokens: 10,
      cacheReadTokens: 20,
      cacheWriteTokens: 0,
      outputTokens: 30,
      cacheHitRatio: 0.5,
      costUsd: 0.0001,
      extraCostField: 'não persistir',
    } as unknown as BtwUsage
    const usageLine = serializeRecord('session-1', exchange('e2', { usage: usageWithExtras }))
    assert.equal(usageLine.includes('extraCostField'), false)
    const usageParsed = parseRecord(usageLine, hashSessionId('session-1'))
    assert.ok(usageParsed !== undefined)
    assert.deepEqual(usageParsed.exchange.usage, {
      inputTokens: 10,
      cacheReadTokens: 20,
      cacheWriteTokens: 0,
      outputTokens: 30,
      cacheHitRatio: 0.5,
      costUsd: 0.0001,
    })
  })

  test('parseRecord rejects wrong version, wrong types, oversize lines and a sessionId that does not match the file hash', () => {
    const sessionId = 'session-1'
    const hash = hashSessionId(sessionId)
    const line = serializeRecord(sessionId, exchange('e1'))
    assert.ok(parseRecord(line, hash) !== undefined, 'a linha válida precisa ser aceita')

    const record = JSON.parse(line) as { v: number; sessionId: string; exchange: Record<string, unknown> }
    const withVersion = JSON.stringify({ ...record, v: 2 })
    assert.equal(parseRecord(withVersion, hash), undefined)
    const withNoVersion = JSON.stringify({ sessionId, exchange: record.exchange })
    assert.equal(parseRecord(withNoVersion, hash), undefined)

    const wrongQuestion = JSON.stringify({ ...record, exchange: { ...record.exchange, question: 42 } })
    assert.equal(parseRecord(wrongQuestion, hash), undefined)
    const wrongOpenTurn = JSON.stringify({ ...record, exchange: { ...record.exchange, openTurn: 'yes' } })
    assert.equal(parseRecord(wrongOpenTurn, hash), undefined)
    const wrongAt = JSON.stringify({ ...record, exchange: { ...record.exchange, at: 'not-a-date' } })
    assert.equal(parseRecord(wrongAt, hash), undefined)
    const noId = JSON.stringify({ ...record, exchange: { ...record.exchange, id: '' } })
    assert.equal(parseRecord(noId, hash), undefined)

    assert.equal(parseRecord('{not json', hash), undefined)
    assert.equal(parseRecord('', hash), undefined)
    assert.equal(parseRecord('[]', hash), undefined)

    const oversize = JSON.stringify({
      v: 1,
      sessionId,
      exchange: { ...record.exchange, answer: 'x'.repeat(MAX_RECORD_BYTES) },
    })
    assert.ok(oversize.length > MAX_RECORD_BYTES)
    assert.equal(parseRecord(oversize, hash), undefined)

    const foreignLine = serializeRecord('outra-sessão', exchange('e9'))
    assert.equal(parseRecord(foreignLine, hash), undefined)

    const wrongUsage = JSON.stringify({ ...record, exchange: { ...record.exchange, usage: { inputTokens: '10' } } })
    assert.equal(parseRecord(wrongUsage, hash), undefined)
    const wrongDegraded = JSON.stringify({ ...record, exchange: { ...record.exchange, degraded: 'quebrado' } })
    assert.equal(parseRecord(wrongDegraded, hash), undefined)
  })

  test('parseRecord round-trips usage, degraded and openTurn', () => {
    const sessionId = 'session-roundtrip'
    const hash = hashSessionId(sessionId)
    const usage: BtwUsage = {
      inputTokens: 1,
      cacheReadTokens: 2,
      cacheWriteTokens: 3,
      outputTokens: 4,
      cacheHitRatio: 0.75,
      costUsd: 0.00042,
    }
    const original: BtwExchange = exchange('e1', {
      usage,
      degraded: 'max-tokens',
      openTurn: true,
      at: iso(-1000),
    })
    const parsed = parseRecord(serializeRecord(sessionId, original), hash)
    assert.ok(parsed !== undefined)
    assert.equal(parsed.sessionId, sessionId)
    assert.deepEqual(parsed.exchange, original)
    // `cacheHitRatio`/`costUsd` nulos também voltam como `null` (JSON puro).
    const nullRatios: BtwUsage = { ...usage, cacheHitRatio: null, costUsd: null }
    const parsedNull = parseRecord(serializeRecord(sessionId, exchange('e2', { usage: nullRatios })), hash)
    assert.ok(parsedNull !== undefined)
    assert.deepEqual(parsedNull.exchange.usage, nullRatios)
    assert.equal(parsedNull.exchange.openTurn, false)
    assert.equal(parsedNull.exchange.degraded, undefined)
  })

  test('selectSurvivors applies ttl then the global maximum, oldest first, ties by id', () => {
    interface Row { readonly id: string; readonly at: string }
    const rows: Row[] = [
      { id: 'b', at: iso(-3000) },
      { id: 'a', at: iso(-3000) },
      { id: 'expired', at: iso(-2 * 86_400_000) },
      { id: 'd', at: iso(-2000) },
      { id: 'c', at: iso(-1000) },
    ]
    const { keep, dropped } = selectSurvivors(rows, NOW, 86_400_000, 2)
    assert.deepEqual(keep.map(row => row.id), ['d', 'c'])
    assert.deepEqual(dropped.map(row => row.id), ['expired', 'a', 'b'])

    // `max` maior que os sobreviventes mantém todos, em ordem crescente de `at`.
    const all = selectSurvivors(rows, NOW, 86_400_000, 10)
    assert.deepEqual(all.keep.map(row => row.id), ['a', 'b', 'd', 'c'])
    assert.deepEqual(all.dropped.map(row => row.id), ['expired'])

    // `max = 0` não retém nada.
    const none = selectSurvivors(rows, NOW, 86_400_000, 0)
    assert.deepEqual(none.keep, [])
    assert.equal(none.dropped.length, rows.length)
  })

  test('selectSurvivors keeps a record exactly at the ttl boundary', () => {
    interface Row { readonly id: string; readonly at: string }
    const boundary: Row = { id: 'boundary', at: new Date(NOW - 86_400_000).toISOString() }
    const oneMsOver: Row = { id: 'over', at: new Date(NOW - 86_400_000 - 1).toISOString() }
    const { keep, dropped } = selectSurvivors([boundary, oneMsOver], NOW, 86_400_000, 10)
    assert.deepEqual(keep.map(row => row.id), ['boundary'])
    assert.deepEqual(dropped.map(row => row.id), ['over'])
  })

  test('selectSurvivors drops records whose at is not a parseable date', () => {
    interface Row { readonly id: string; readonly at: string }
    const rows: Row[] = [
      { id: 'ok', at: iso(0) },
      { id: 'garbage', at: 'não é data' },
      { id: 'empty', at: '' },
      { id: 'number-ish', at: '2026-12-04' },
    ]
    const { keep, dropped } = selectSurvivors(rows, NOW, 86_400_000, 10)
    assert.deepEqual(keep.map(row => row.id), ['number-ish', 'ok'])
    assert.deepEqual(dropped.map(row => row.id), ['garbage', 'empty'])
  })

  test('win32 is refused without touching the filesystem', async () => {
    const homeDir = join(scratch, 'home-win32')
    const { port, warnings, infos } = makePort({ homeDir, platform: 'win32' })
    assert.equal(port.degraded, true)
    assert.equal(warnings.length, 1, 'exatamente 1 aviso na recusa por plataforma')
    assert.equal(infos.length, 0, 'não anuncia armazenamento quando recusa')
    assert.match(warnings[0] ?? '', /private-jsonl/u)
    const loaded = await port.loadAll()
    assert.equal(loaded.size, 0)
    await port.save('s1', [exchange('e1')])
    await port.remove('s1')
    assert.deepEqual(await port.purge(), { removedRecords: 0, removedFiles: 0 })
    await port.dispose()
    assert.equal(existsSync(homeDir), false, 'win32 não pode nem criar o homeDir')
    assert.equal(existsSync(join(homeDir, 'btw-sidecar')), false)
  })

  test('a relative homeDir degrades without throwing', async () => {
    const relative = `btw-relative-home-${process.pid}`
    const { port, warnings, infos } = makePort({ homeDir: relative })
    assert.equal(port.degraded, true)
    assert.equal(warnings.length, 1, 'exatamente 1 aviso para homeDir relativo')
    assert.equal(infos.length, 0)
    await assert.doesNotReject(async () => {
      await port.loadAll()
      await port.save('s1', [exchange('e1')])
      await port.remove('s1')
      await port.purge()
      await port.dispose()
    })
    assert.equal(existsSync(join(process.cwd(), relative)), false)
    assert.equal(readdirSync(scratch).length, 0, 'nenhum diretório criado pela porta degradada')
  })
})
