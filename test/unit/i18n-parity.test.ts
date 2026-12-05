/**
 * Paridade de i18n do cliente (ROADMAP F3-06, PASSO 5; requisito N1/N9):
 * os dicionários `en`, `pt` e `zh` de `src/client/locales.ts` têm as MESMAS
 * chaves e os MESMOS `{placeholders}`, toda chave `t('btw.…')` usada em
 * `src/client` existe no inglês, e todas as chaves do catálogo do Apêndice E.2
 * do ROADMAP existem nos três idiomas (`btw.tripwire.*` é documentação).
 *
 * `locale/*.json` guarda SÓ os metadados do Plugin Manager — as strings de UI
 * vivem em `src/client/locales.ts` (divergência declarada da skill `dsh-doc`).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { en, pt, zh } from '../../src/client/locales.ts'

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

/** Dicionários indexáveis por chave dinâmica. */
const DICTIONARIES: Readonly<Record<'en' | 'pt' | 'zh', Readonly<Record<string, string>>>> = { en, pt, zh }

/** Lista ordenada dos `{placeholders}` de um texto. */
function placeholders(text: string): string[] {
  return [...text.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(match => match[1] as string).sort()
}

/** Arquivos `.ts`/`.tsx` de `src/client` (recursivo). */
function clientSources(dir = join(ROOT, 'src', 'client')): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return clientSources(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

test('en, pt and zh dictionaries have identical keys', () => {
  const keys = Object.keys(DICTIONARIES.en).sort()
  assert.ok(keys.length > 0)
  assert.deepEqual(Object.keys(DICTIONARIES.pt).sort(), keys)
  assert.deepEqual(Object.keys(DICTIONARIES.zh).sort(), keys)
})

test('placeholders match across languages for every key', () => {
  for (const key of Object.keys(DICTIONARIES.en)) {
    const expected = placeholders(DICTIONARIES.en[key] as string)
    assert.deepEqual(placeholders(DICTIONARIES.pt[key] as string), expected, `pt: ${key}`)
    assert.deepEqual(placeholders(DICTIONARIES.zh[key] as string), expected, `zh: ${key}`)
  }
})

test("every t('btw.…') key used in src/client exists in en", () => {
  const used = new Set<string>()
  for (const file of clientSources()) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/\bt\(\s*['"](btw\.[A-Za-z0-9_.]+)['"]/g)) {
      used.add(match[1] as string)
    }
  }
  assert.ok(used.size > 0, 'ao menos uma chave t(…) no cliente')
  for (const key of used) assert.ok(key in DICTIONARIES.en, `chave usada e ausente em en: ${key}`)
})

test('every key of the ROADMAP Appendix E.2 table exists in the dictionaries', () => {
  const roadmap = readFileSync(join(ROOT, 'ROADMAP.md'), 'utf8')
  const start = roadmap.indexOf('### E.2 Catálogo de mensagens de UI')
  assert.ok(start >= 0, 'seção E.2 localizada no ROADMAP.md')
  const end = roadmap.indexOf('<a id="e3">', start)
  const section = roadmap.slice(start, end === -1 ? undefined : end)
  const keys = [...section.matchAll(/^\|\s*`(btw\.[A-Za-z0-9_.]+)`\s*\|/gm)]
    .map(match => match[1] as string)
    .filter(key => !key.startsWith('btw.tripwire.'))
  assert.ok(keys.length >= 32, `tabela E.2 com ao menos 32 chaves (achei ${keys.length})`)
  for (const key of keys) {
    for (const locale of ['en', 'pt', 'zh'] as const) {
      assert.ok(key in DICTIONARIES[locale], `${locale}: chave do Apêndice E.2 ausente: ${key}`)
    }
  }
})
