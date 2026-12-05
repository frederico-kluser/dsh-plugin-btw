/**
 * S8 — Cadeia de suprimentos / dependências (offline) — F5-04/T6; F5-07.
 *
 * `package.json` sem scripts de ciclo de vida (`preinstall`…`postpack`),
 * `dependencies` com versão EXATA, nenhuma dependência `git+`/`github:`/
 * `file:`/`link:`/URL, `pnpm-lock.yaml` com `integrity` em TODA resolução e
 * `npm pack --dry-run --json` listando só a allowlist de `files` (sem `test/`,
 * `spikes/`, `.env*` e sem source map fora da allowlist). A auditoria de
 * vulnerabilidades (rede) fica em `audit/deps-audit.test.ts`, fora do glob de
 * `test:security`.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Raiz do repositório (`test/security/deps-supply-chain.test.ts` → 2 níveis). */
const ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** Manifesto do pacote publicado. */
interface PackageJson {
  readonly scripts?: Readonly<Record<string, string>>
  readonly dependencies?: Readonly<Record<string, string>>
  readonly devDependencies?: Readonly<Record<string, string>>
  readonly peerDependencies?: Readonly<Record<string, string>>
  readonly optionalDependencies?: Readonly<Record<string, string>>
  readonly files?: readonly string[]
}

/** Lê o package.json. */
function manifest(): PackageJson {
  return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as PackageJson
}

/** Scripts de ciclo de vida que executariam código na instalação do usuário. */
const LIFECYCLE = ['preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'prepack', 'postpack']

test('S8-1: package.json sem scripts de ciclo de vida', () => {
  const scripts = manifest().scripts ?? {}
  for (const name of LIFECYCLE) {
    assert.equal(name in scripts, false, `script de ciclo de vida presente: ${name}`)
  }
  // Os scripts de desenvolvimento continuam existindo (o pacote não fica sem build).
  assert.equal(typeof scripts['build'], 'string')
  assert.equal(typeof scripts['test:security'], 'string')
  assert.equal(typeof scripts['test:security:audit'], 'string')
})

test('S8-2: dependencies com versão EXATA e sem fonte git/file/link', () => {
  const pkg = manifest()
  const exact = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u
  for (const [name, spec] of Object.entries(pkg.dependencies ?? {})) {
    assert.match(spec, exact, `dependência ${name} sem versão exata: ${spec}`)
    assert.doesNotMatch(spec, /^(?:git\+|github:|file:|link:|https?:)/u, `${name}: fonte remota/local`)
  }
  // Nenhuma das seções pode arrastar fonte remota para o pacote publicado.
  for (const section of ['devDependencies', 'peerDependencies', 'optionalDependencies'] as const) {
    for (const [name, spec] of Object.entries(pkg[section] ?? {})) {
      assert.doesNotMatch(spec, /^(?:git\+|github:|file:|link:|https?:)/u, `${section}.${name}: fonte remota/local (${spec})`)
    }
  }
  // O pacote publica `lib/` e NÃO depende de runtime do DSH (peer).
  const runtime = Object.keys(pkg.dependencies ?? {})
  assert.deepEqual(runtime, ['zod'], `runtime mínimo (tem: ${runtime.join(', ')})`)
})

test('S8-3: pnpm-lock.yaml tem integrity em TODA resolução', () => {
  const lock = readFileSync(join(ROOT, 'pnpm-lock.yaml'), 'utf8')
  const resolutionLines = lock.split('\n').filter(line => /^\s*resolution:/u.test(line))
  assert.ok(resolutionLines.length >= 100, `lock com ≥ 100 resoluções (tem ${resolutionLines.length})`)
  let withoutIntegrity = 0
  for (const line of resolutionLines) {
    if (!/integrity:\s*sha(?:512|384|256|1)-/u.test(line)) withoutIntegrity += 1
  }
  assert.equal(withoutIntegrity, 0, `toda resolução precisa de integrity (${withoutIntegrity}/${resolutionLines.length} sem)`)
  // Nenhuma resolução vazia nem tarball arbitrário (fonte de integridade ausente).
  assert.equal(/resolution:\s*\{\s*\}/u.test(lock), false, 'resolução vazia')
  assert.equal(/resolution:\s*\{[^}]*tarball:/u.test(lock), false, 'tarball arbitrário no lock')
  // O lock declara a versão do formato (9.x) — o gerador entendido pela CI.
  assert.match(lock, /^lockfileVersion:\s*'9\./mu)
})

test('S8-4: npm pack --dry-run lista SÓ a allowlist de files', () => {
  const result = spawnSync('npm', ['pack', '--dry-run', '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 120_000 })
  assert.equal(result.status, 0, `npm pack falhou: ${(result.stderr ?? '').slice(-300)}`)
  const parsed = JSON.parse(result.stdout) as readonly { readonly files: readonly { readonly path: string }[] }[]
  const files = parsed[0]?.files ?? []
  assert.ok(files.length >= 10, `tarball com ≥ 10 arquivos (tem ${files.length})`)
  const paths = files.map(file => file.path)
  for (const path of paths) {
    assert.doesNotMatch(path, /^(?:test|spikes|src|scripts|node_modules)\//u, `caminho de desenvolvimento no tarball: ${path}`)
    assert.doesNotMatch(path, /(?:^|\/)\.env(?:\.|$)/u, `arquivo de ambiente no tarball: ${path}`)
  }
  const allowlist = manifest().files ?? []
  assert.ok(allowlist.length > 0, 'package.json.files presente')
  /** Converte um padrão de `files` em regex. */
  const patternToRegex = (pattern: string): RegExp => {
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/gu, '\\$&').replace(/\*/gu, '[^/]*').replace(/\?/gu, '[^/]')
    return new RegExp(`^${escaped}$`, 'u')
  }
  const allowPatterns = allowlist.map(patternToRegex)
  // `package.json` é SEMPRE incluído pelo npm; os demais precisam casar a allowlist.
  for (const path of paths) {
    if (path === 'package.json') continue
    if (allowPatterns.some(pattern => pattern.test(path)) || patternCovers(path, allowlist)) continue
    assert.fail(`arquivo fora da allowlist de files: ${path}`)
  }
  // Nenhum source map de build no pacote; o único `.map` permitido é o artefato
  // Typert explicitamente listado em `files` (F2-01/F5-07).
  for (const path of paths.filter(candidate => candidate.endsWith('.map'))) {
    assert.ok(allowlist.includes(path), `map fora da allowlist explícita: ${path}`)
    assert.equal(path.endsWith('.js.map') || path.endsWith('.mjs.map'), false, `source map de build no tarball: ${path}`)
  }
})

/**
 * `true` quando um arquivo é coberto por uma entrada de DIRETÓRIO da allowlist
 * (npm expande diretórios recursivamente).
 * @param path - caminho do tarball.
 * @param allowlist - padrões de `files`.
 */
function patternCovers(path: string, allowlist: readonly string[]): boolean {
  return allowlist.some((entry) => !entry.includes('*') && (path === entry || path.startsWith(`${entry}/`)))
}
