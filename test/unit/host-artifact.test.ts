import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const LIB_URL = new URL('../../lib/index.js', import.meta.url)
const MISSING = 'Erro: lib/index.js ausente — Solução: rode "pnpm run build" antes dos testes'

async function loadHostArtifact(): Promise<Record<string, unknown>> {
  assert.ok(existsSync(LIB_URL), MISSING)
  return (await import(pathToFileURL(LIB_URL.pathname).href)) as Record<string, unknown>
}

test('lib/index.js existe (artefato commitado)', () => {
  assert.ok(existsSync(LIB_URL), MISSING)
})

test('lib/index.js importa sem erro e sem escrever em stdout', async () => {
  assert.ok(existsSync(LIB_URL), MISSING)
  const writes: string[] = []
  const original = process.stdout.write.bind(process.stdout)
  process.stdout.write = ((chunk: unknown) => {
    writes.push(String(chunk))
    return true
  }) as typeof process.stdout.write
  try {
    await import(pathToFileURL(LIB_URL.pathname).href)
  } finally {
    process.stdout.write = original
  }
  assert.equal(writes.join(''), '')
})

test('o artefato exporta apply (função) ou default', async () => {
  const artifact = await loadHostArtifact()
  const candidate = artifact['apply'] ?? artifact['default']
  assert.equal(typeof candidate, 'function')
})

test('apply() chamado sem argumentos devolve undefined', async () => {
  const artifact = await loadHostArtifact()
  if (typeof artifact['apply'] === 'function') {
    assert.equal((artifact['apply'] as () => unknown)(), undefined)
  } else {
    assert.equal(typeof artifact['default'], 'function')
  }
})

test('nenhum import/export de fora de node: ou @deepseek-ai/', () => {
  assert.ok(existsSync(LIB_URL), MISSING)
  const code = readFileSync(LIB_URL, 'utf8')
  const specifiers = new Set<string>()
  for (const match of code.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;\n]*?\bfrom\s+['"]([^'"]+)['"]/g)) {
    specifiers.add(match[1] ?? '')
  }
  for (const match of code.matchAll(/(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g)) {
    specifiers.add(match[1] ?? '')
  }
  for (const specifier of specifiers) {
    assert.ok(
      specifier.startsWith('node:') || specifier.startsWith('@deepseek-ai/'),
      `especificador não permitido no Host: ${specifier}`,
    )
  }
})
