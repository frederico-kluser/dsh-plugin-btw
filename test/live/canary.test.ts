/**
 * F5-03 — canary of secrets BY VALUE (ROADMAP F5-03 PASSO 4).
 *
 * The canary never searches by variable name: it searches for the key VALUE in
 * its raw, base64, URL-encoded and (long values only) last-10-characters forms.
 * These tests pin the detection and the "only counts, never the value" contract.
 * No network, no sleep, no real key.
 */

import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { countInText, needles, scanFiles } from '../../scripts/live/lib/canary.mjs'

/** Fake key of the contract (`sk-live-canary-<hex>`; never a real credential). */
const FAKE_KEY = 'sk-live-canary-0123456789abcdef0123'

describe('canary · needles()', () => {
  test('inclui o valor, o base64, o URL-encoded e os últimos 10 caracteres', () => {
    const forms = needles(FAKE_KEY)
    assert.ok(forms.includes(FAKE_KEY), 'valor')
    assert.ok(forms.includes(Buffer.from(FAKE_KEY, 'utf8').toString('base64')), 'base64')
    assert.ok(forms.includes(encodeURIComponent(FAKE_KEY)), 'url-encoded')
    assert.ok(forms.includes(FAKE_KEY.slice(-10)), 'últimos 10')
    assert.equal(new Set(forms).size, forms.length, 'sem duplicados')
  })

  test('valores curtos não geram needle de sufixo (nem vazio)', () => {
    const forms = needles('abc')
    assert.deepEqual(forms, ['abc', 'YWJj'])
    assert.ok(!forms.includes(''))
  })

  test('valor vazio/não-string ⇒ nenhum needle', () => {
    assert.deepEqual(needles(''), [])
    assert.deepEqual(needles(undefined as never), [])
  })
})

describe('canary · scanFiles() (só contagens, nunca o valor)', () => {
  test('detecta a chave plantada em 3 formas (valor, base64, URL-encoded) em 3 arquivos', () => {
    const dir = mkdtempSync(join(tmpdir(), 'btw-canary-'))
    try {
      const raw = join(dir, 'raw.log')
      const b64 = join(dir, 'b64.json')
      const encoded = join(dir, 'encoded.txt')
      writeFileSync(raw, `linha com ${FAKE_KEY} no meio\n`)
      writeFileSync(b64, `${JSON.stringify({ header: Buffer.from(FAKE_KEY, 'utf8').toString('base64') })}\n`)
      writeFileSync(encoded, `url?key=${encodeURIComponent(FAKE_KEY)}\n`)
      const results = scanFiles([raw, b64, encoded], needles(FAKE_KEY))
      assert.equal(results.length, 3)
      assert.ok(results.every(entry => entry.count > 0), 'os 3 arquivos plantados devem ser detectados')
      const withHit = results.filter(entry => entry.count > 0)
      assert.equal(withHit.length, 3)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('arquivo limpo ⇒ count 0 e caminho inexistente é ignorado', () => {
    const dir = mkdtempSync(join(tmpdir(), 'btw-canary-'))
    try {
      const clean = join(dir, 'clean.txt')
      writeFileSync(clean, 'métricas apenas: requests=16\n')
      const results = scanFiles([clean, join(dir, 'missing.log')], needles(FAKE_KEY))
      assert.equal(results.length, 1)
      assert.equal(results[0]!.count, 0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('o resultado serializado não contém o valor da chave', () => {
    const dir = mkdtempSync(join(tmpdir(), 'btw-canary-'))
    try {
      const file = join(dir, 'leak.txt')
      writeFileSync(file, `x ${FAKE_KEY} y\n`)
      const results = scanFiles([file], needles(FAKE_KEY))
      const serialized = JSON.stringify(results)
      assert.ok(results[0]!.count > 0)
      assert.ok(!serialized.includes(FAKE_KEY), 'o valor não pode sair do módulo')
      assert.ok(!serialized.includes(Buffer.from(FAKE_KEY, 'utf8').toString('base64')))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('conta todas as ocorrências (não só a primeira)', () => {
    // Valor curto: só o needle do valor (e o base64, ausente) casam — sem sobreposição do sufixo.
    assert.equal(countInText('abc abc', needles('abc')), 2)
    assert.ok(countInText(`${FAKE_KEY} ${FAKE_KEY}`, needles(FAKE_KEY)) >= 2)
    assert.equal(countInText('nada aqui', needles(FAKE_KEY)), 0)
  })
})
