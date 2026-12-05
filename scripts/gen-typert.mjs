#!/usr/bin/env node
/**
 * Gera os artefatos Typert do Host — **Plano A** do ADR-02 (aprovado no spike
 * F0-07): monta um mini-workspace efêmero em `.artifacts/typert-ws/`, roda o
 * MESMO gerador do checkout do DSH e copia os 5 artefatos + `lib/types.d.ts`
 * para o `lib/` do repositório, além do runtime do protocolo
 * (`lib/typert.remote-info.js`, ver {@link RUNTIME_ARTIFACT}).
 *
 *   pnpm run gen:typert     # gera e escreve lib/ (rodar no Mac; lib/ é commitado)
 *   pnpm run check:typert   # regenera em diretório temporário e compara byte-a-byte
 *
 * O gerador exige (seam medido no spike):
 * - `tsconfig.host.json` + diretório `packages/` num ancestral (workspace);
 * - o pacote do workspace com os `exports`/`files` exatos de `validateExport`;
 * - o stub ambiente `@deepseek-ai/dsh-typert-protocol` mapeado por `paths`
 *   (sem ele o gerador reconhece o serviço mas devolve 0 artefatos).
 *
 * Fontes são CÓPIAS (`cpSync`), nunca symlink: o analyzer exige o realpath sob
 * `ws/packages`. Nada é instalado do npm; `node_modules` do repositório é
 * ligado por symlink (ele já tem os pacotes do checkout via `setup:dev`).
 *
 * Exit: 0 ok · 1 falhou/defasado · 2 uso inválido.
 */

import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const SELF = dirname(fileURLToPath(import.meta.url))
const ROOT = dirname(SELF)
const ARTIFACTS_ROOT = join(ROOT, '.artifacts')
const WS_ROOT = join(ARTIFACTS_ROOT, 'typert-ws')
const WS_PACKAGES = join(WS_ROOT, 'packages')
const WS_PKG = join(WS_PACKAGES, 'dsh-btw-sidecar')
const WS_SRC = join(WS_PKG, 'src')
const WS_LIB = join(WS_PKG, 'lib')
const REPO_LIB = join(ROOT, 'lib')
const PROTOCOL_STUB = join(SELF, 'typert', 'typert-protocol.d.ts')
const DSH_CHECKOUT = process.env['DSH_CHECKOUT'] ?? '/Volumes/Ext2TB/Projects/deepseek-harness'
const GENERATOR = join(DSH_CHECKOUT, 'packages', 'typert', 'generator', 'lib', 'index.js')
const PACKAGE_NAME = 'dsh-btw-sidecar'
const ARTIFACTS = [
  'typert.host.js',
  'typert.host.d.ts',
  'typert.remote-client.js',
  'typert.remote-client.d.ts',
  'typert.remote-client.d.ts.map',
]
const TYPES_ARTIFACT = 'types.d.ts'
/**
 * Runtime do protocolo COPIADO do checkout (MIT, `THIRD_PARTY_NOTICES.md`).
 *
 * O artefato `typert.remote-client.js` importa
 * `createTypertRemoteInfo` de `@deepseek-ai/dsh-typert-protocol/remote-info`.
 * O bundle do cliente INLINE esse runtime (o shell não o serve como módulo de
 * plataforma) e o `check:lib` do CI roda SEM o checkout do DSH — por isso o
 * runtime buildado é copiado para `lib/` e commitado aqui (arquivo autocontido,
 * sem imports de runtime). O `check:typert` compara byte-a-byte, então um
 * upgrade do DSH que mude o protocolo aparece na hora.
 */
const RUNTIME_ARTIFACT = 'typert.remote-info.js'
const RUNTIME_SOURCE = join(DSH_CHECKOUT, 'packages', 'typert', 'protocol', 'lib', 'types', 'remote-info.js')
const GENERATED = [...ARTIFACTS, TYPES_ARTIFACT]
/** Tudo o que `gen:typert` publica/verifica em `lib/`. */
const PUBLISHED = [...GENERATED, RUNTIME_ARTIFACT]
const GENERATION_CEILING_MS = 60_000

/** Erro de uso/ambiente com a mensagem no formato da casa. */
function fail(message, solution) {
  console.error(`Erro: ${message} — Solução: ${solution}`)
  process.exit(1)
}

/** `true` quando o caminho é um diretório/pacote presente. */
function present(path) {
  return existsSync(path)
}

/** sha256 de um arquivo (evidência do relatório e comparação do `--check`). */
function sha256(path) {
  return require('node:crypto').createHash('sha256').update(readFileSync(path)).digest('hex')
}

/** Configurações do mini-workspace (idênticas às do spike F0-07). */
function workspaceConfigs() {
  const base = {
    compilerOptions: {
      target: 'ES2024',
      module: 'ESNext',
      moduleResolution: 'Bundler',
      lib: ['ES2024', 'DOM', 'ESNext.Disposable'],
      types: ['node'],
      strict: true,
      noUncheckedIndexedAccess: true,
      composite: true,
      noEmit: true,
      allowImportingTsExtensions: true,
      erasableSyntaxOnly: true,
      verbatimModuleSyntax: true,
      skipLibCheck: true,
      paths: {
        '@deepseek-ai/dsh-typert-protocol': ['./typert-protocol.d.ts'],
      },
    },
  }
  const host = {
    extends: './tsconfig.base.json',
    files: [],
    references: [{ path: './packages/dsh-btw-sidecar' }],
  }
  const pkg = {
    extends: '../../tsconfig.base.json',
    compilerOptions: {
      rootDir: 'src',
      outDir: 'lib/types',
      noEmit: false,
      declaration: true,
      emitDeclarationOnly: true,
    },
    include: ['src'],
  }
  const types = {
    compilerOptions: {
      target: 'ES2024',
      module: 'ESNext',
      moduleResolution: 'Bundler',
      lib: ['ES2024'],
      strict: true,
      noUncheckedIndexedAccess: true,
      declaration: true,
      emitDeclarationOnly: true,
      noEmit: false,
      skipLibCheck: true,
      types: [],
      rootDir: 'src/shared',
      outDir: 'lib/typegen',
    },
    files: ['src/shared/wire.ts'],
  }
  return { base, host, pkg, types }
}

/** Manifesto do pacote dentro do mini-workspace (formato que `validateExport` exige). */
function workspaceManifest() {
  return {
    name: PACKAGE_NAME,
    version: '0.0.0',
    private: true,
    type: 'module',
    exports: {
      '.': './src/index.ts',
      './types': './src/shared/wire.ts',
      './typert': {
        types: './lib/typert.host.d.ts',
        default: './lib/typert.host.js',
      },
      './remote': {
        types: './lib/typert.remote-client.d.ts',
        default: './lib/typert.remote-client.js',
      },
    },
    files: ARTIFACTS.map(file => `lib/${file}`),
  }
}

/**
 * Copia `src/index.ts`, `src/host/`, `src/shared/` e o `vendor/` (schema Cordis
 * MIT empacotado, importado por caminho relativo pela F3-06) para o pacote do
 * workspace — o analyzer do gerador precisa resolver o mesmo grafo de módulos.
 */
function syncSources(pkgDir) {
  const src = join(pkgDir, 'src')
  cpSync(join(ROOT, 'src', 'index.ts'), join(src, 'index.ts'))
  cpSync(join(ROOT, 'src', 'host'), join(src, 'host'), { recursive: true })
  cpSync(join(ROOT, 'src', 'shared'), join(src, 'shared'), { recursive: true })
  cpSync(join(ROOT, 'vendor'), join(pkgDir, 'vendor'), { recursive: true })
}

/** Liga o `node_modules` do repositório (pacotes do checkout via `setup:dev`). */
function linkDependencies(wsRoot) {
  const target = join(ROOT, 'node_modules')
  if (!present(target)) fail(`node_modules ausente em ${target}`, 'rode "pnpm install && pnpm run setup:dev" no Mac')
  const link = join(wsRoot, 'node_modules')
  try {
    rmSync(link, { recursive: true, force: true })
  } catch {
    /* não existia */
  }
  symlinkSync(realpathSync(target), link, 'dir')
}

/**
 * Monta o mini-workspace efêmero (idempotente: cria do zero).
 * @returns o diretório raiz do workspace.
 */
function prepareWorkspace() {
  if (!present(PROTOCOL_STUB)) {
    fail(`stub do protocolo ausente em ${PROTOCOL_STUB}`, 'restaure scripts/typert/typert-protocol.d.ts do repositório')
  }
  rmSync(WS_ROOT, { recursive: true, force: true })
  mkdirSync(WS_PACKAGES, { recursive: true })
  mkdirSync(join(WS_SRC), { recursive: true })
  mkdirSync(WS_LIB, { recursive: true })
  const configs = workspaceConfigs()
  writeFileSync(join(WS_ROOT, 'package.json'), `${JSON.stringify({ name: 'dsh-btw-sidecar-typert-workspace', private: true, type: 'module' }, null, 2)}\n`)
  writeFileSync(join(WS_ROOT, 'tsconfig.base.json'), `${JSON.stringify(configs.base, null, 2)}\n`)
  writeFileSync(join(WS_ROOT, 'tsconfig.host.json'), `${JSON.stringify(configs.host, null, 2)}\n`)
  cpSync(PROTOCOL_STUB, join(WS_ROOT, 'typert-protocol.d.ts'))
  writeFileSync(join(WS_PKG, 'package.json'), `${JSON.stringify(workspaceManifest(), null, 2)}\n`)
  writeFileSync(join(WS_PKG, 'tsconfig.json'), `${JSON.stringify(configs.pkg, null, 2)}\n`)
  writeFileSync(join(WS_PKG, 'tsconfig.types.json'), `${JSON.stringify(configs.types, null, 2)}\n`)
  syncSources(WS_PKG)
  linkDependencies(WS_ROOT)
}

/** Importa o gerador do CHECKOUT (nunca uma cópia instalada). */
async function loadGenerator() {
  if (!present(join(DSH_CHECKOUT, 'package.json'))) {
    fail(`checkout do DSH ausente em ${DSH_CHECKOUT}`, 'exporte DSH_CHECKOUT para o checkout buildado do Mac')
  }
  if (!present(GENERATOR)) {
    fail(`gerador Typert não buildado em ${GENERATOR}`, 'faça o build do checkout do DSH (pnpm run build)')
  }
  return await import(pathToFileURL(GENERATOR).href)
}

/**
 * Roda a geração no workspace e escreve os artefatos em `<pkg>/lib`.
 * @param root - raiz do mini-workspace.
 * @returns os artefatos do gerador (1 pacote).
 */
async function generate(root) {
  const { WorkspaceTypertGenerator, writeWorkspaceArtifacts } = await loadGenerator()
  const generator = new WorkspaceTypertGenerator(root, { checkDiagnostics: false })
  const artifacts = generator.generateContributors(['host'])
  if (artifacts.length === 0) {
    fail(
      `o gerador Typert não encontrou contribuidores em ${root}`,
      'confira exports["./typert"] do pacote do workspace e o stub ambiente do protocolo',
    )
  }
  writeWorkspaceArtifacts(root, artifacts)
  return artifacts
}

/** Emite `lib/types.d.ts` (subpath público `./types`) a partir de `src/shared/wire.ts`. */
function emitTypes(pkgDir) {
  const tsc = require.resolve('typescript/bin/tsc')
  execFileSync(process.execPath, [tsc, '-p', join(pkgDir, 'tsconfig.types.json')], { stdio: 'inherit' })
  const emitted = join(pkgDir, 'lib', 'typegen', 'wire.d.ts')
  if (!present(emitted)) fail('tsc não emitiu a declaração dos tipos de fio', 'confira src/shared/wire.ts')
  cpSync(emitted, join(pkgDir, 'lib', TYPES_ARTIFACT))
  rmSync(join(pkgDir, 'lib', 'typegen'), { recursive: true, force: true })
}

/** `ls` + sha256 dos artefatos publicados de um diretório `lib/`. */
function describeArtifacts(libDir) {
  const described = []
  for (const file of PUBLISHED) {
    const path = join(libDir, file)
    if (!present(path)) fail(`artefato gerado ausente: ${path}`, 'rode "pnpm run gen:typert" e verifique a geração')
    described.push({ file, bytes: readFileSync(path).length, sha256: sha256(path) })
  }
  return described
}

/** Copia os artefatos do workspace para o `lib/` commitado. */
function publishArtifacts(sourceLib) {
  mkdirSync(REPO_LIB, { recursive: true })
  for (const file of GENERATED) {
    cpSync(join(sourceLib, file), join(REPO_LIB, file))
  }
}

/**
 * Copia o runtime do protocolo do checkout para o `lib/` (runtime INLINADO no
 * bundle do cliente; commitado para o `check:lib` do CI não precisar do DSH).
 * @param libDir - `lib/` de destino (o do repositório ou o temporário do `--check`).
 */
function publishRuntime(libDir) {
  if (!present(RUNTIME_SOURCE)) {
    fail(
      `runtime do protocolo não buildado em ${RUNTIME_SOURCE}`,
      'faça o build do checkout do DSH (pnpm run build) e exporte DSH_CHECKOUT',
    )
  }
  mkdirSync(libDir, { recursive: true })
  cpSync(RUNTIME_SOURCE, join(libDir, RUNTIME_ARTIFACT))
}

/** Compara texto gerado com os caminhos absolutos do workspace/temporário. */
function absoluteLeaks(file, text, roots) {
  const leaks = []
  for (const root of roots) {
    if (text.includes(root)) leaks.push(`${file}: caminho absoluto vazou (${root})`)
  }
  return leaks
}

/** Copia a árvore do workspace para um diretório temporário (sem lib/node_modules). */
function copyWorkspace(root) {
  const target = mkdtempSync(join(tmpdir(), 'btw-typert-'))
  cpSync(root, target, {
    recursive: true,
    filter: source => source !== join(root, 'node_modules') && !source.startsWith(join(root, 'packages', PACKAGE_NAME, 'lib')),
  })
  linkDependencies(target)
  return target
}

/**
 * `--check`: regenera em diretório temporário e compara byte-a-byte com `lib/`
 * (inclui o `.d.ts.map` e prova que nenhum caminho absoluto vaza).
 * @returns lista de problemas (vazia = em dia).
 */
async function check() {
  prepareWorkspace()
  const before = describeArtifacts(REPO_LIB)
  const temp = copyWorkspace(WS_ROOT)
  try {
    await generate(temp)
    emitTypes(join(temp, 'packages', PACKAGE_NAME))
    const tempLib = join(temp, 'packages', PACKAGE_NAME, 'lib')
    publishRuntime(tempLib)
    const problems = []
    for (const file of PUBLISHED) {
      const current = readFileSync(join(REPO_LIB, file))
      const regenerated = readFileSync(join(tempLib, file))
      if (!current.equals(regenerated)) {
        problems.push(`${file}: difere (${sha256(join(REPO_LIB, file))} != ${sha256(join(tempLib, file))})`)
      }
      problems.push(...absoluteLeaks(file, String(regenerated), [WS_ROOT, temp]))
    }
    const after = describeArtifacts(REPO_LIB)
    for (const [index, entry] of after.entries()) {
      if (entry.sha256 !== before[index]?.sha256) problems.push(`${entry.file}: o --check mudou o arquivo em disco`)
    }
    return problems
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

/** Caminho principal de `gen:typert`. */
async function runGeneration() {
  prepareWorkspace()
  const started = Date.now()
  const artifacts = await generate(WS_ROOT)
  emitTypes(WS_PKG)
  publishArtifacts(WS_LIB)
  publishRuntime(REPO_LIB)
  const elapsed = Date.now() - started
  const described = describeArtifacts(REPO_LIB)
  console.log(`gen-typert: plano A — ${artifacts.length} contribuidor, ${described.length} arquivo(s), ${elapsed} ms`)
  for (const entry of described) console.log(`  lib/${entry.file}  ${entry.bytes} bytes  sha256=${entry.sha256}`)
  if (elapsed > GENERATION_CEILING_MS) {
    fail(
      `geração acima do teto de ${GENERATION_CEILING_MS / 1000} s (${elapsed} ms)`,
      'investigue o ambiente do Mac antes de commitar os artefatos',
    )
  }
}

async function main(args) {
  const unknown = args.filter(arg => arg !== '--check')
  if (unknown.length > 0) {
    console.error(`Erro: argumento desconhecido ${unknown.join(' ')} — Solução: use --check ou nenhum argumento`)
    process.exit(2)
  }
  if (args.includes('--check')) {
    const problems = await check()
    if (problems.length > 0) {
      console.error(`Erro: artefatos Typert defasados (${problems.length} problema(s)) — Solução: pnpm run gen:typert`)
      for (const problem of problems) console.error(`  - ${problem}`)
      process.exit(1)
    }
    console.log(`check:typert: ${PUBLISHED.length} artefatos em dia (bytes idênticos, sem caminho absoluto)`)
    return
  }
  await runGeneration()
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(`Erro: ${error?.message ?? String(error)} — Solução: confira DSH_CHECKOUT, node_modules e a geração`)
    process.exit(1)
  })
}
