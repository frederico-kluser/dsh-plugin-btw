#!/usr/bin/env node
/**
 * Protótipo do `scripts/gen-typert.mjs` da F2-01 (Plano A).
 *
 * Copia `common/` para o mini-workspace (`plan-a/ws/packages/btw-spike/src/`,
 * cópias — nunca symlink: o `analyzer.ts:541-545` exige o realpath sob
 * `ws/packages`), roda o MESMO gerador do monorepo do DSH por `pathToFileURL`
 * e escreve os artefatos com `writeWorkspaceArtifacts` (a receita de
 * `scripts/generate-typert.ts:57,65-83`).
 *
 *   node spikes/typert/gen-typert.mjs                 # gera em plan-a/ws/.../lib
 *   node spikes/typert/gen-typert.mjs --check         # regenera em outro dir e
 *                                                     # compara byte-a-byte
 *   node spikes/typert/gen-typert.mjs --with-lookup   # só experimento M9:
 *                                                     # inclui lookup `agent: Agent`
 *
 * Saídas: `lib/typert.host.{js,d.ts}` e `lib/typert.remote-client.{js,d.ts,d.ts.map}`.
 * Exit 0 ok; 1 diferiu/falhou; 2 uso inválido.
 */

import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DSH_CHECKOUT, ensureLinks, SPIKE_NODE_MODULES } from './link-deps.mjs'

const SELF = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
export const WS_ROOT = join(SELF, 'plan-a', 'ws')
const WS_PACKAGE = join(WS_ROOT, 'packages', 'btw-spike')
export const WS_SRC = join(WS_PACKAGE, 'src')
export const WS_LIB = join(WS_PACKAGE, 'lib')
const COMMON = join(SELF, 'common')
const GENERATOR = join(DSH_CHECKOUT, 'packages', 'typert', 'generator', 'lib', 'index.js')
const ARTIFACTS = [
  'typert.host.js',
  'typert.host.d.ts',
  'typert.remote-client.js',
  'typert.remote-client.d.ts',
  'typert.remote-client.d.ts.map',
]

/** Diretório temporário do spike no HD externo (nunca no disco interno). */
function tempRoot() {
  const preferred = process.env.SPIKE_TMP ?? '/Volumes/Ext2TB/tmp'
  mkdirSync(preferred, { recursive: true })
  return preferred
}

/** Copia `common/*.ts` para o mini-workspace (cópia literal, sem symlink). */
export function syncSources() {
  mkdirSync(WS_SRC, { recursive: true })
  for (const file of ['types.ts', 'service.ts', 'index.ts']) {
    cpSync(join(COMMON, file), join(WS_SRC, file))
  }
}

/** Importa o gerador do checkout (nunca uma cópia instalada). */
export async function loadGenerator() {
  if (!existsSync(GENERATOR)) {
    throw new Error(`Erro: gerador não buildado em ${GENERATOR} — Solução: faça o build do checkout do DSH`)
  }
  return await import(pathToFileURL(GENERATOR).href)
}

/**
 * Roda a geração em `root` e escreve em `<root>/packages/<pkg>/lib`.
 * @returns artefatos do gerador.
 */
export async function generate(root) {
  const { WorkspaceTypertGenerator, writeWorkspaceArtifacts } = await loadGenerator()
  const generator = new WorkspaceTypertGenerator(root, { checkDiagnostics: false })
  const artifacts = generator.generateContributors(['host'])
  if (artifacts.length === 0) throw new Error(`Erro: nenhum contribuidor Typert em ${root} — Solução: confira exports['./typert'] do pacote`)
  writeWorkspaceArtifacts(root, artifacts)
  return artifacts
}

function sha256(buffer) {
  return require('node:crypto').createHash('sha256').update(buffer).digest('hex')
}

/** `ls -l` + sha256 dos 5 artefatos (evidência do relatório). */
export function describeArtifacts(libDir = WS_LIB) {
  return ARTIFACTS.map(file => {
    const path = join(libDir, file)
    if (!existsSync(path)) throw new Error(`Erro: artefato ausente: ${path}`)
    const bytes = readFileSync(path)
    return { file, bytes: bytes.length, sha256: sha256(bytes) }
  })
}

/** Copia a árvore do ws para um diretório temporário com OUTRO nome. */
function copyWorkspace(root) {
  const target = mkdtempSync(join(tempRoot(), 'typert-ws-'))
  cpSync(root, target, {
    recursive: true,
    filter: source => !source.includes(`${join(root, 'packages', 'btw-spike', 'lib')}`)
      && !source.endsWith(`${require('node:path').sep}node_modules`),
  })
  // O programa de análise resolve @deepseek-ai/* e zod por node_modules; o
  // mesmo link do spike vale para a cópia (realpath idêntico do checkout).
  symlinkSync(SPIKE_NODE_MODULES, join(target, 'node_modules'), 'dir')
  return target
}

/** `--check`: regenera em outro diretório e compara byte-a-byte com `lib/`. */
export async function check() {
  const before = describeArtifacts()
  const temp = copyWorkspace(WS_ROOT)
  try {
    const artifacts = await generate(temp)
    const tempLib = join(temp, 'packages', 'btw-spike', 'lib')
    const problems = []
    for (const file of ARTIFACTS) {
      const current = readFileSync(join(WS_LIB, file))
      const regenerated = readFileSync(join(tempLib, file))
      if (!current.equals(regenerated)) problems.push(`${file}: difere (${sha256(current)} != ${sha256(regenerated)})`)
      const text = String(regenerated)
      if (text.includes(WS_ROOT) || text.includes(temp)) problems.push(`${file}: caminho ABSOLUTO vazou (${WS_ROOT} ou ${temp})`)
    }
    if (artifacts.length !== 1) problems.push(`artefatos=${artifacts.length} (esperado 1)`)
    const after = describeArtifacts()
    for (const [index, entry] of after.entries()) {
      if (entry.sha256 !== before[index]?.sha256) problems.push(`${entry.file}: a geração --check MUDOU o arquivo em disco`)
    }
    return problems
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

/**
 * Experimento M9: o gerador aceita o lookup `agent: Agent` fora do monorepo?
 * Roda numa CÓPIA do mini-workspace e devolve `{ ok, error }` sem tocar no
 * workspace principal.
 */
export async function generateWithLookup() {
  const temp = copyWorkspace(WS_ROOT)
  try {
    cpSync(join(COMMON, 'lookup-variant.ts'), join(temp, 'packages', 'btw-spike', 'src', 'lookup-variant.ts'))
    const index = join(temp, 'packages', 'btw-spike', 'src', 'index.ts')
    writeFileSync(index, `${readFileSync(index, 'utf8')}export { BtwLookupVariant } from './lookup-variant.ts'\n`)
    await generate(temp)
    const lib = join(temp, 'packages', 'btw-spike', 'lib')
    const remote = readFileSync(join(lib, 'typert.remote-client.js'), 'utf8')
    return { ok: true, error: '', endpoints: [...remote.matchAll(/'(btwLookup\/[^']+)'/g)].map(match => match[1]) }
  } catch (error) {
    return { ok: false, error: `${error?.name ?? 'Error'}: ${error?.message ?? String(error)}` }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

/** Roda `tsc` do repo para emitir `lib/types/*.d.ts` do mini-workspace. */
export function emitWsDeclarations() {
  const tsc = require.resolve('typescript/bin/tsc')
  execFileSync(process.execPath, [tsc, '-p', join(WS_PACKAGE, 'tsconfig.json')], { stdio: 'inherit' })
  return readdirSync(join(WS_LIB, 'types')).sort()
}

async function main(args) {
  ensureLinks()
  syncSources()
  if (args.includes('--with-lookup')) {
    const result = await generateWithLookup()
    console.log(`with-lookup ok=${result.ok}`)
    if (result.ok) console.log(`with-lookup endpoints=${result.endpoints.join(',')}`)
    else console.log(`with-lookup erro=${result.error}`)
    process.exit(result.ok ? 0 : 1)
  }
  if (args.includes('--check')) {
    const problems = await check()
    if (problems.length > 0) {
      console.error(`Erro: --check encontrou ${problems.length} problema(s) — Solução: limpe out/ e regenere`)
      for (const problem of problems) console.error(`  - ${problem}`)
      process.exit(1)
    }
    console.log('gen-typert: --check idempotente (bytes idênticos, sem caminhos absolutos)')
    process.exit(0)
  }
  const started = Date.now()
  const artifacts = await generate(WS_ROOT)
  const described = describeArtifacts()
  const elapsed = Date.now() - started
  console.log(`gen-typert: ${artifacts.length} pacote(s), ${described.length} arquivo(s), ${elapsed} ms`)
  for (const entry of described) console.log(`  ${entry.file}  ${entry.bytes} bytes  sha256=${entry.sha256}`)
  if (elapsed > 60_000) {
    console.error('Erro: geração acima do teto de 60 s do PASSO 6 — Solução: investigue antes de aprovar o Plano A')
    process.exit(1)
  }
  process.exit(0)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const unknown = args.filter(arg => !['--check', '--with-lookup'].includes(arg))
  if (unknown.length > 0) {
    console.error(`Erro: argumento desconhecido ${unknown.join(' ')} — Solução: use --check ou --with-lookup`)
    process.exit(2)
  }
  main(args).catch(error => {
    console.error(error?.stack ?? String(error))
    process.exit(1)
  })
}
