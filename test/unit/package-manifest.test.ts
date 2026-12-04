import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Record<string, any>
const FORBIDDEN_SCRIPTS = [
  'preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'prepublishOnly', 'prepack', 'postpack',
  'publish', 'postpublish',
]

test('identidade: nome, type, main e exports', () => {
  assert.equal(manifest.name, 'dsh-btw-sidecar')
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.main, './lib/index.js')
  assert.deepEqual(manifest.exports['.'], { default: './lib/index.js' })
  assert.deepEqual(manifest.exports['./client'], { default: './lib/client.cjs' })
  assert.equal(manifest.exports['./cordis.patch.yml'], './cordis.patch.yml')
})

test('camada do DSH: bundle.patch e client.platform=web', () => {
  assert.deepEqual(manifest.dsh.bundle, { patch: './cordis.patch.yml' })
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.ok(Array.isArray(manifest.dsh.client.inject))
  for (const name of manifest.dsh.client.inject) assert.equal(typeof name, 'string')
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-input-trigger'))
})

test('engines: node >=24 e dsh ^0.2.3-alpha.3', () => {
  assert.equal(manifest.engines.node, '>=24')
  assert.equal(manifest.engines.dsh, '^0.2.3-alpha.3')
})

test('nenhum script de ciclo de vida', () => {
  for (const name of FORBIDDEN_SCRIPTS) assert.equal(manifest.scripts[name], undefined, `script ${name} proibido`)
})

test('zero @deepseek-ai/* em dependencies/devDependencies; peer só cordis', () => {
  assert.equal(manifest.dependencies, undefined)
  for (const field of ['dependencies', 'devDependencies']) {
    for (const name of Object.keys(manifest[field] ?? {})) assert.ok(!name.startsWith('@deepseek-ai/'), `${field}: ${name}`)
  }
  assert.deepEqual(Object.keys(manifest.peerDependencies), ['@deepseek-ai/cordis'])
})

test('scripts do projeto presentes', () => {
  for (const name of ['setup:dev', 'typecheck', 'build', 'test', 'check:lib', 'check']) {
    assert.equal(typeof manifest.scripts[name], 'string', `script ${name} ausente`)
  }
})

test('todo item exato de files existe', () => {
  for (const entry of manifest.files) {
    if (entry.includes('*')) continue
    assert.ok(existsSync(join(ROOT, entry)), `files lista ${entry}, que não existe`)
  }
})

test('cordis.patch.yml: 1 linha - id: dsh-btw-sidecar e name nu', () => {
  const patch = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
  const ids = [...patch.matchAll(/^\s*-\s+id:\s*(\S+)\s*$/gm)]
  assert.equal(ids.length, 1)
  assert.equal(ids[0]?.[1], 'dsh-btw-sidecar')
  const nameLine = /^\s+name:\s*['"]?([^'"\n]+?)['"]?\s*$/m.exec(patch)
  assert.ok(nameLine, 'name ausente no cordis.patch.yml')
  const name = nameLine[1] ?? ''
  assert.ok(!name.includes('/') && !name.includes(':') && !name.includes('.'), `name deve ser nu: ${name}`)
  assert.equal(name, 'dsh-btw-sidecar')
  assert.ok(!patch.includes('!!js'))
})

test('locale en/pt com meta.title e meta.description', () => {
  for (const locale of ['en', 'pt']) {
    const data = JSON.parse(readFileSync(join(ROOT, 'locale', `${locale}.json`), 'utf8'))
    assert.equal(typeof data.meta.title, 'string')
    assert.ok(data.meta.title.length > 0)
    assert.equal(typeof data.meta.description, 'string')
    assert.ok(data.meta.description.length > 0)
  }
})

test('icon.svg começa com <svg e é pequeno', () => {
  const svg = readFileSync(join(ROOT, 'icon.svg'), 'utf8')
  assert.ok(svg.startsWith('<svg'))
  assert.ok(Buffer.byteLength(svg) <= 256 * 1024)
})

test('packageManager é pnpm 11', () => {
  assert.match(manifest.packageManager, /^pnpm@11\.\d+\.\d+$/)
})

test('.node-version é x.y.z com major >= 24', () => {
  const version = readFileSync(join(ROOT, '.node-version'), 'utf8').trim()
  assert.match(version, /^\d+\.\d+\.\d+$/)
  assert.ok(Number(version.split('.')[0]) >= 24)
})
