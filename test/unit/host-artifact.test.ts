import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const LIB_URL = new URL('../../lib/index.js', import.meta.url)
const MISSING = 'Erro: lib/index.js ausente — Solução: rode "pnpm run build" antes dos testes'
const MISSING_PEERS = 'lib/index.js exige os peers do DSH (@deepseek-ai/cordis e '
  + '@deepseek-ai/dsh-typert-protocol): rode "pnpm run setup:dev" no Mac (a CI sem o checkout pula este smoke test)'

/** Contexto mínimo de teste do `node:test` (só o `skip` é usado aqui). */
interface Skippable {
  skip(message?: string): void
}

/** `true` quando a falha do import é um peer do DSH ausente (CI sem checkout). */
function peerMissing(error: unknown): boolean {
  const candidate = error as { code?: unknown; message?: unknown } | null
  return candidate?.code === 'ERR_MODULE_NOT_FOUND' && /@deepseek-ai\//.test(String(candidate.message ?? ''))
}

/** Carrega o artefato; pula o teste quando faltam os peers do DSH. */
async function loadOrSkip(t: Skippable): Promise<Record<string, unknown> | undefined> {
  try {
    return await loadHostArtifact()
  } catch (error) {
    if (peerMissing(error)) {
      t.skip(MISSING_PEERS)
      return undefined
    }
    throw error
  }
}

async function loadHostArtifact(): Promise<Record<string, unknown>> {
  assert.ok(existsSync(LIB_URL), MISSING)
  return (await import(pathToFileURL(LIB_URL.pathname).href)) as Record<string, unknown>
}

test('lib/index.js existe (artefato commitado)', () => {
  assert.ok(existsSync(LIB_URL), MISSING)
})

test('lib/index.js importa sem erro e sem escrever em stdout', async (t) => {
  assert.ok(existsSync(LIB_URL), MISSING)
  const writes: string[] = []
  const original = process.stdout.write.bind(process.stdout)
  process.stdout.write = ((chunk: unknown) => {
    writes.push(String(chunk))
    return true
  }) as typeof process.stdout.write
  try {
    try {
      await import(pathToFileURL(LIB_URL.pathname).href)
    } catch (error) {
      if (peerMissing(error)) {
        t.skip(MISSING_PEERS)
        return
      }
      throw error
    }
  } finally {
    process.stdout.write = original
  }
  assert.equal(writes.join(''), '')
})

test('o artefato exporta apply (função) ou default', async (t) => {
  const artifact = await loadOrSkip(t)
  if (artifact === undefined) return
  const candidate = artifact['apply'] ?? artifact['default']
  assert.equal(typeof candidate, 'function')
})

test('apply() chamado sem argumentos devolve undefined', async (t) => {
  const artifact = await loadOrSkip(t)
  if (artifact === undefined) return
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
