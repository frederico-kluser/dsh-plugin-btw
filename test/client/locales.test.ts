/**
 * Suíte de i18n (F2-02): paridade de chaves/placeholders en/pt/zh, catálogo do
 * Apêndice E.2 do ROADMAP + chaves novas, toda chave usada em `src/client/**`
 * existe e `errorKeyOf`/`describeError` cobrem os códigos do fio.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NS, describeError, dictionaries, en, errorKeyOf, pt, zh } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'

/** Raiz do repositório. */
const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

/** Chaves do Apêndice E.2 (menos `btw.tripwire.notLoaded`, que é documentação). */
const E2_KEYS = [
  'btw.placeholder',
  'btw.status.accepting',
  'btw.status.streaming',
  'btw.status.retrying',
  'btw.status.waiting',
  'btw.footer.usage',
  'btw.reasoning.toggle',
  'btw.degraded.tool',
  'btw.degraded.maxTokens',
  'btw.error.noHeader',
  'btw.error.subagent',
  'btw.error.busy',
  'btw.error.tooLong',
  'btw.error.attachments',
  'btw.error.provider',
  'btw.error.quota',
  'btw.error.compat',
  'btw.error.disabled',
  'btw.action.copy',
  'btw.action.clear',
  'btw.action.hide',
  'btw.action.insert',
  'btw.action.promote',
  'btw.action.stop',
  'btw.action.retry',
  'btw.promote.warning',
  'btw.promote.parentWakes',
  'btw.promote.snapshot',
  'btw.promote.created',
  'btw.promote.unavailable',
  'btw.thread.counter',
  'btw.thread.older',
] as const

/** Chaves novas definidas pela F2-02 (relatório do PR pede para o líder incorporar). */
const ADDED_KEYS = [
  'btw.command',
  'btw.command.description',
  'btw.card.title',
  'btw.card.region',
  'btw.card.empty',
  'btw.card.openTurn',
  'btw.card.cancelled',
  'btw.card.thinking',
  'btw.footer.usageNoCost',
  'btw.footer.usageNoCache',
  'btw.footer.usageBasic',
  'btw.error.invalidRequest',
  'btw.error.aborted',
  'btw.error.internal',
  'btw.error.context',
  'btw.error.denied',
  'btw.error.transport',
  'btw.error.ackTimeout',
  'btw.error.interrupted',
  'btw.error.generic',
] as const

/** Placeholders `{nome}` de um template. */
function placeholdersOf(template: string): string[] {
  const found: string[] = []
  for (const match of template.matchAll(/\{(\w+)\}/g)) {
    if (match[1] !== undefined) found.push(match[1])
  }
  return found.sort()
}

/** `t` de teste sobre um dicionário (mesma semântica do DSH: chave ausente = a chave). */
function translate(dictionary: Record<string, string>, key: string, params: Record<string, unknown> = {}): string {
  const template = dictionary[key]
  if (template === undefined) return key
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match)
}

/** Lista recursiva de fontes `.ts`/`.tsx` sob `src/client`. */
function clientSources(dir = join(ROOT, 'src', 'client')): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...clientSources(full))
      continue
    }
    if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) files.push(full)
  }
  return files.sort()
}

test('en/pt/zh têm as MESMAS chaves e os MESMOS placeholders por chave', () => {
  const enKeys = Object.keys(en).sort()
  assert.deepEqual(Object.keys(pt).sort(), enKeys)
  assert.deepEqual(Object.keys(zh).sort(), enKeys)
  for (const key of enKeys) {
    const expected = placeholdersOf(en[key as BtwKey])
    assert.deepEqual(placeholdersOf(pt[key as BtwKey]), expected, `placeholders de pt em ${key}`)
    assert.deepEqual(placeholdersOf(zh[key as BtwKey]), expected, `placeholders de zh em ${key}`)
  }
})

test('catálogo do Apêndice E.2 + chaves novas existem em en/pt/zh', () => {
  for (const key of [...E2_KEYS, ...ADDED_KEYS]) {
    assert.equal(typeof en[key as BtwKey], 'string', `en sem ${key}`)
    assert.equal(typeof pt[key as BtwKey], 'string', `pt sem ${key}`)
    assert.equal(typeof zh[key as BtwKey], 'string', `zh sem ${key}`)
  }
})

test('toda chave btw.* citada em src/client/** existe em en', () => {
  const keys = new Set<string>()
  for (const file of clientSources()) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/['"`](btw\.[A-Za-z0-9_.]+)['"`]/g)) {
      if (match[1] !== undefined) keys.add(match[1])
    }
  }
  assert.ok(keys.size > 0, 'a varredura não achou nenhuma chave (regex quebrada?)')
  for (const key of keys) {
    assert.equal(typeof en[key as BtwKey], 'string', `chave usada e ausente do dicionário: ${key}`)
  }
})

test('dictionaries usa o namespace e as três locales completas', () => {
  assert.equal(NS, 'dsh-btw')
  assert.deepEqual(Object.keys(dictionaries).sort(), ['en', 'pt', 'zh'])
  assert.equal(dictionaries['en'], en)
  assert.equal(dictionaries['pt'], pt)
  assert.equal(dictionaries['zh'], zh)
})

test('errorKeyOf cobre os 10 códigos btw/* + remote-access/denied + gateway/session', () => {
  const expected: Record<string, string> = {
    'btw/no-header': 'btw.error.noHeader',
    'btw/subagent-unsupported': 'btw.error.subagent',
    'btw/busy': 'btw.error.busy',
    'btw/too-long': 'btw.error.tooLong',
    'btw/aborted': 'btw.error.aborted',
    'btw/provider': 'btw.error.provider',
    'btw/invalid-request': 'btw.error.invalidRequest',
    'btw/compat': 'btw.error.compat',
    'btw/disabled': 'btw.error.disabled',
    'btw/internal': 'btw.error.internal',
    'remote-access/denied': 'btw.error.denied',
    'gateway/connection-lost': 'btw.error.transport',
    'session/agent-busy': 'btw.error.transport',
    'qualquer/outro': 'btw.error.generic',
  }
  for (const [code, key] of Object.entries(expected)) {
    assert.equal(errorKeyOf(code), key, `errorKeyOf(${code})`)
  }
})

test('describeError: provider extrai RATE_LIMIT/429; too-long distingue contexto', () => {
  const t = (key: BtwKey, params?: Record<string, unknown>): string => translate(en, key, params)
  assert.equal(
    describeError('btw/provider', 'O provedor recusou (RATE_LIMIT).', t),
    translate(en, 'btw.error.provider', { code: 'RATE_LIMIT', hint: 'O provedor recusou (RATE_LIMIT).' }),
  )
  assert.equal(
    describeError('btw/provider', 'O provedor falhou com 429.', t),
    translate(en, 'btw.error.provider', { code: '429', hint: 'O provedor falhou com 429.' }),
  )
  assert.equal(
    describeError('btw/too-long', 'A conversa não cabe na janela de contexto do modelo.', t),
    translate(en, 'btw.error.context'),
  )
  assert.equal(
    describeError('btw/too-long', 'Pergunta longa demais.', t),
    translate(en, 'btw.error.tooLong', { max: 8000 }),
  )
  assert.equal(
    describeError('btw/compat', 'tools indisponíveis', t),
    translate(en, 'btw.error.compat', { problem: 'tools indisponíveis' }),
  )
  assert.equal(
    describeError('btw/internal', 'boom', t),
    translate(en, 'btw.error.internal', { message: 'boom' }),
  )
  assert.equal(
    describeError('btw/invalid-request', 'malformado', t),
    translate(en, 'btw.error.invalidRequest', { message: 'malformado' }),
  )
  assert.equal(describeError('btw/no-header', '', t), en['btw.error.noHeader'])
  assert.equal(describeError('gateway/x', '', t), en['btw.error.transport'])
})
