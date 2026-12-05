/**
 * test/e2e/sessions.test.ts — testes OFFLINE da lib de logs do E2E (F2-08).
 *
 * Cobre `scripts/e2e/lib/btw-log.mjs` com logs SINTÉTICOS em `mkdtemp` (nada de
 * DSH, rede ou browser — parte do `pnpm run test:e2e:selftest`):
 *
 * - `listSessionLogs` acha os `session.v<N>.jsonl[.zstd]` recursivamente e
 *   devolve o id (nome do diretório) e `compressed`;
 * - `readEvents` lê JSONL plano, `.zstd` de UM frame e `.zstd` de FRAMES
 *   CONCATENADOS (o container real do DSH; o `zstdDecompressSync` da API
 *   pública lê só o primeiro frame — a regressão que a F2-08 corrigiu);
 * - frame Zstandard truncado (leitura concorrente com a escrita) é IGNORADO e
 *   só os frames completos entram;
 * - `stableLog` converge para 3 leituras iguais, IGNORA uma escrita tardia
 *   (espera a estabilização em vez de fotografar a corrida), tem `types` e
 *   estoura com o formato de erro do projeto;
 * - `waitLog` espera por condição (e estoura com timeout);
 * - `countSessions` conta os logs materializados.
 */

import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { zstdCompressSync } from 'node:zlib'

import {
  countSessions,
  listSessionLogs,
  readEvents,
  resolveSessionLog,
  stableLog,
  waitLog,
} from '../../scripts/e2e/lib/btw-log.mjs'

/** Raízes temporárias criadas pelo arquivo (removidas no `after`). */
const roots: string[] = []

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

/**
 * Cria uma raiz temporária da execução.
 * @returns {string} o diretório.
 */
function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), 'btw-e2e-log-'))
  roots.push(root)
  return root
}

/**
 * Escreve um log de sessão no layout do DSH.
 * @param {string} root - raiz das sessões.
 * @param {string} id - id da sessão (`session-…`).
 * @param {string} content - texto do log.
 * @param {{ compressed?: boolean, project?: string }} [options] - extensão.
 * @returns {string} o caminho do arquivo.
 */
function writeLog(
  root: string,
  id: string,
  content: string,
  options: { compressed?: boolean, project?: string } = {},
) {
  const dir = join(root, options.project ?? '--projeto--', id)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, options.compressed === true ? 'session.v4.jsonl.zstd' : 'session.v4.jsonl')
  writeFileSync(file, options.compressed === true ? zstdCompressSync(Buffer.from(content)) : content)
  return file
}

/** Uma linha de evento JSON do log do pai. */
function event(type: string, extra: Record<string, unknown> = {}): string {
  return `${JSON.stringify({ type, at: 1, ...extra })}\n`
}

/** `sha256` de um texto (o oráculo do R2). */
function sha(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

test('listSessionLogs acha plano e .zstd recursivamente e devolve o id', () => {
  const root = tempRoot()
  writeLog(root, 'session-aaa', event('session'))
  writeLog(root, 'session-bbb', event('session'), { compressed: true })
  mkdirSync(join(root, '--projeto--', 'session-ccc'), { recursive: true })
  writeFileSync(join(root, '--projeto--', 'session-ccc', 'session.lock'), '')
  const logs = listSessionLogs(root)
  assert.deepEqual(logs.map((entry) => entry.id), ['session-aaa', 'session-bbb'])
  assert.equal(logs.find((entry) => entry.id === 'session-bbb')?.compressed, true)
  assert.equal(logs.find((entry) => entry.id === 'session-aaa')?.compressed, false)
  assert.equal(listSessionLogs(join(root, 'nao-existe')).length, 0, 'raiz ausente não lança')
})

test('readEvents lê JSONL plano e linha inválida vira __invalid__', () => {
  const root = tempRoot()
  const file = writeLog(root, 'session-aaa', event('session') + 'nao-json\n' + event('user/message'))
  const events = readEvents(file)
  assert.deepEqual(events.map((entry) => entry.type), ['session', '__invalid__', 'user/message'])
})

test('readEvents lê .zstd de um frame', () => {
  const root = tempRoot()
  const text = event('session') + event('request/header')
  const events = readEvents(writeLog(root, 'session-aaa', text, { compressed: true }))
  assert.deepEqual(events.map((entry) => entry.type), ['session', 'request/header'])
})

test('readEvents lê FRAMES CONCATENADOS (container real do DSH)', () => {
  const root = tempRoot()
  const batch1 = event('session') + event('user/message', { role: 'user' })
  const batch2 = event('request/header') + event('assistant/message') + event('turn/end')
  const dir = join(root, '--projeto--', 'session-concat')
  mkdirSync(dir, { recursive: true })
  // Dois frames zstd concatenados, como o backend de persistência do DSH grava
  // (um frame por batch durável).
  writeFileSync(
    join(dir, 'session.v4.jsonl.zstd'),
    Buffer.concat([zstdCompressSync(Buffer.from(batch1)), zstdCompressSync(Buffer.from(batch2))]),
  )
  const events = readEvents(join(dir, 'session.v4.jsonl.zstd'))
  assert.deepEqual(
    events.map((entry) => entry.type),
    ['session', 'user/message', 'request/header', 'assistant/message', 'turn/end'],
  )
})

test('readEvents IGNORA o frame final truncado (leitura concorrente)', () => {
  const root = tempRoot()
  const batch1 = event('session')
  const batch2 = `${event('assistant/message', { text: 'x'.repeat(2000) })}`
  const frame2 = zstdCompressSync(Buffer.from(batch2))
  assert.ok(frame2.length > 8, 'frame sintético precisa ter payload')
  const dir = join(root, '--projeto--', 'session-torn')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'session.v4.jsonl.zstd'),
    Buffer.concat([zstdCompressSync(Buffer.from(batch1)), frame2.subarray(0, frame2.length - 6)]),
  )
  const events = readEvents(join(dir, 'session.v4.jsonl.zstd'))
  assert.deepEqual(events.map((entry) => entry.type), ['session'], 'só o frame completo entra')
})

test('stableLog converge e ignora uma escrita tardia', async () => {
  const root = tempRoot()
  const id = 'session-aaa'
  const initial = event('session') + event('user/message')
  const file = writeLog(root, id, initial)
  const pending = stableLog(root, id, { quietMs: 120, reads: 3, timeoutMs: 5000 })
  await delay(60)
  const late = event('assistant/message')
  writeFileSync(file, initial + late)
  const stable = await pending
  assert.equal(stable.sha256, sha(initial + late), 'convergiu no conteúdo FINAL, não no truncado')
  assert.ok(stable.text.includes('assistant/message'), 'escrita tardia entrou no snapshot')
  assert.deepEqual(stable.types, ['session', 'user/message', 'assistant/message'])
  assert.ok(stable.events.length >= 3)
})

test('stableLog estoura com o formato de erro do projeto', async () => {
  const root = tempRoot()
  await assert.rejects(
    () => stableLog(root, 'session-inexistente', { quietMs: 20, reads: 2, timeoutMs: 120 }),
    /Erro: log da sessão session-inexistente não apareceu/,
  )
})

test('waitLog espera a condição e estoura quando ela não chega', async () => {
  const root = tempRoot()
  const id = 'session-aaa'
  const file = writeLog(root, id, event('session'))
  const pending = waitLog(root, id, (events) => events.some((entry) => entry.type === 'turn/end'), 3000)
  await delay(80)
  writeFileSync(file, event('session') + event('turn/end'))
  const events = await pending
  assert.ok(events.some((entry) => entry.type === 'turn/end'))
  await assert.rejects(
    () => waitLog(root, id, (events) => events.some((entry) => entry.type === 'command/run'), 120),
    /Erro: timeout de 120 ms esperando o log/,
  )
})

test('countSessions e resolveSessionLog enxergam o log da sessão em tela', () => {
  const root = tempRoot()
  writeLog(root, 'session-aaa', event('session'))
  writeLog(root, 'session-bbb', event('session'), { compressed: true })
  assert.equal(countSessions(root), 2)
  assert.equal(resolveSessionLog(root, 'session-bbb')?.id, 'session-bbb')
  assert.equal(resolveSessionLog(root, 'aaa')?.id, 'session-aaa', 'casa por sufixo')
  assert.equal(resolveSessionLog(root, null)?.id, 'session-bbb', 'sem id usa o último')
  assert.equal(resolveSessionLog(tempRoot(), 'x'), undefined)
})
