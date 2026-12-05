#!/usr/bin/env node
/**
 * Build do pacote do spike F0-07 (`dsh-btw-spike-typert`) nos dois planos.
 *
 *   node spikes/typert/build.mjs --plan a   # mini-workspace + gerador Typert
 *   node spikes/typert/build.mjs --plan b   # SRC no Host + descritor manual
 *
 * Saída: `spikes/typert/out/<plano>/pkg/` (gitignored) — um pacote instalável
 * por `link:` com a MESMA forma nos dois planos:
 *   lib/index.js               Host ESM (decoradores baixados, NUNCA minificado)
 *   lib/client.cjs             Client CJS com o wrapper `__ModuleLoader__.load`
 *   lib/types.d.ts             tipos públicos do subpath `./types`
 *   lib/typert.*               (A) artefatos do gerador (5 arquivos)
 *   lib/remote.{js,d.ts}       (B) descritor manual
 *   package.json + cordis.patch.yml
 *
 * O Host é empacotado com o `decoratorPlugin()` do gerador (Node não executa
 * decoradores standard nativamente) e o cliente resolve
 * `dsh-btw-spike-typert/remote` por AUTO-REFERÊNCIA (o `src/client.ts` copiado
 * mora DENTRO do pacote); se o bundler não resolver, cai num `resolve.alias`
 * registrado em `out/<plano>/build-notes.json`.
 */

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DSH_CHECKOUT, SPIKE_NODE_MODULES, ensureLinks } from './link-deps.mjs'
import {
  WS_LIB,
  WS_ROOT,
  WS_SRC,
  describeArtifacts,
  emitWsDeclarations,
  generate,
  syncSources,
} from './gen-typert.mjs'

const SELF = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const OUT_ROOT = join(SELF, 'out')
const COMMON = join(SELF, 'common')
const PKG_NAME = 'dsh-btw-spike-typert'

/** Tabela REAL de módulos do shell (`packages/client/web/src/platform.ts`). */
const PLATFORM_MODULES = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
]

const DEFINE = {
  'process.env.NODE_ENV': '"production"',
  'import.meta.env.MODE': '"production"',
  'import.meta.env': '{"MODE":"production"}',
  'process.env': '{}',
}

/** Versão do `zod` do checkout do DSH (a mesma que o Host/gateway usa). */
function zodVersion() {
  const manifest = join(DSH_CHECKOUT, 'packages', 'typert', 'protocol', 'package.json')
  const parsed = JSON.parse(readFileSync(manifest, 'utf8'))
  const version = parsed.dependencies?.zod ?? parsed.devDependencies?.zod
  if (typeof version !== 'string') throw new Error(`Erro: zod não declarado em ${manifest}`)
  return version
}

function writeManifest(plan, pkgDir) {
  const shared = {
    name: PKG_NAME,
    version: '0.0.0-spike',
    private: true,
    description: 'Spike F0-07 do dsh-plugin-btw: serviço Remote de eco com a mesma forma do /btw.',
    license: 'MIT',
    type: 'module',
    main: './lib/index.js',
    dsh: {
      bundle: { patch: './cordis.patch.yml' },
      client: {
        platform: 'web',
        // Só informativo (`dsh.client.inject` não ordena a ativação); o
        // `inject` exportado pelo módulo é que lista os serviços Cordis.
        inject: [
          '@deepseek-ai/dsh-api-remotes',
          '@deepseek-ai/dsh-api-session-controller',
          '@deepseek-ai/dsh-client-locale',
          '@deepseek-ai/dsh-client-ui-conversation',
          '@deepseek-ai/dsh-client-ui-input-trigger',
          '@deepseek-ai/dsh-client-ui-renderer',
          '@deepseek-ai/dsh-client-connection',
        ],
      },
    },
    // `link:` NÃO instala dependências: prepare-home.sh cria pkg/node_modules/zod.
    peerDependencies: {
      '@deepseek-ai/cordis': '~4.2.0-alpha.2',
      '@deepseek-ai/dsh-typert-protocol': '0.2.3-alpha.3',
    },
    dependencies: { zod: zodVersion() },
  }
  const manifest = plan === 'a'
    ? {
        ...shared,
        exports: {
          '.': { default: './lib/index.js' },
          './client': { default: './lib/client.cjs' },
          './remote': { types: './lib/typert.remote-client.d.ts', default: './lib/typert.remote-client.js' },
          './typert': { types: './lib/typert.host.d.ts', default: './lib/typert.host.js' },
          './types': { types: './lib/types.d.ts' },
          './cordis.patch.yml': './cordis.patch.yml',
          './package.json': './package.json',
        },
        files: [
          'lib/index.js',
          'lib/client.cjs',
          'lib/types.d.ts',
          'lib/typert.host.js',
          'lib/typert.host.d.ts',
          'lib/typert.remote-client.js',
          'lib/typert.remote-client.d.ts',
          'lib/typert.remote-client.d.ts.map',
          'cordis.patch.yml',
        ],
      }
    : {
        ...shared,
        exports: {
          '.': { default: './lib/index.js' },
          './client': { default: './lib/client.cjs' },
          './remote': { types: './lib/remote.d.ts', default: './lib/remote.js' },
          './types': { types: './lib/types.d.ts' },
          './cordis.patch.yml': './cordis.patch.yml',
          './package.json': './package.json',
        },
        files: [
          'lib/index.js',
          'lib/client.cjs',
          'lib/remote.js',
          'lib/remote.d.ts',
          'lib/types.d.ts',
          'cordis.patch.yml',
        ],
      }
  writeFileSync(join(pkgDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  writeFileSync(join(pkgDir, 'cordis.patch.yml'), `- insert:\n    - id: ${PKG_NAME}\n      name: '${PKG_NAME}'\n`)
}

async function loadTsdown() {
  const tsdown = await import('tsdown')
  const generator = await import('@deepseek-ai/dsh-typert-generator/tsdown')
  return { build: tsdown.build, decoratorPlugin: generator.decoratorPlugin }
}

/** Host ESM: externos `node:` e `@deepseek-ai/*`, decoradores baixados, sem minificar. */
async function bundleHost(hostEntry, pkgDir) {
  const { build, decoratorPlugin } = await loadTsdown()
  await build({
    cwd: dirname(hostEntry),
    // Sem isto o tsdown procura `tsdown.config.*` nos ancestrais e carregaria o
    // config do PLUGIN (F0-04), não o deste spike.
    config: false,
    entry: { index: basename(hostEntry) },
    outDir: join(pkgDir, 'lib'),
    format: 'esm',
    platform: 'node',
    target: 'es2024',
    dts: false,
    sourcemap: false,
    minify: false,
    clean: false,
    tsconfig: false,
    logLevel: 'warn',
    outExtensions: () => ({ js: '.js' }),
    plugins: [decoratorPlugin()],
    deps: {
      neverBundle: [/^node:/, /^@deepseek-ai\//],
      alwaysBundle: specifier => !(specifier.startsWith('node:') || specifier.startsWith('@deepseek-ai/')),
    },
  })
}

/** Cliente CJS no formato do shell: `window.__ModuleLoader__.load({ id, factory })`. */
async function bundleClient(pkgDir, plan, notes) {
  const { build } = await loadTsdown()
  const remoteArtifact = join(pkgDir, 'lib', plan === 'a' ? 'typert.remote-client.js' : 'remote.js')
  const base = {
    cwd: pkgDir,
    config: false,
    entry: { client: 'src/client.ts' },
    outDir: join(pkgDir, 'lib'),
    format: 'cjs',
    platform: 'browser',
    target: 'es2024',
    dts: false,
    sourcemap: false,
    minify: false,
    clean: false,
    tsconfig: false,
    logLevel: 'warn',
    outputOptions: {
      entryFileNames: 'client.cjs',
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(PKG_NAME)}, factory: (require) => {`,
      intro: 'var module = { exports: {} }; var exports = module.exports;',
      footer: 'return module.exports; } });',
    },
    deps: {
      neverBundle: [...PLATFORM_MODULES],
      alwaysBundle: specifier => !PLATFORM_MODULES.includes(specifier),
    },
    define: DEFINE,
    inputOptions: {
      resolve: { conditionNames: ['production', 'browser', 'import', 'module', 'default'] },
    },
  }
  try {
    await build(base)
    notes.push('cliente: `dsh-btw-spike-typert/remote` resolvido por AUTO-REFERÊNCIA (package.json do pacote)')
  } catch (error) {
    const message = String(error?.message ?? error)
    if (!/dsh-btw-spike-typert\/remote|Could not resolve|UNRESOLVED_IMPORT/i.test(message)) throw error
    notes.push(`cliente: auto-referência NÃO resolvida (${message.split('\n')[0]}); usando resolve.alias para ${remoteArtifact}`)
    await build({
      ...base,
      inputOptions: {
        ...base.inputOptions,
        resolve: { ...base.inputOptions.resolve, alias: { [`${PKG_NAME}/remote`]: remoteArtifact } },
      },
    })
  }
}

/** Emite `lib/types.d.ts` a partir de `src/types.ts` (sem imports: determinístico). */
function emitTypes(pkgDir) {
  const tsc = require.resolve('typescript/bin/tsc')
  const configPath = join(pkgDir, 'tsconfig.types.json')
  writeFileSync(configPath, `${JSON.stringify({
    compilerOptions: {
      declaration: true,
      emitDeclarationOnly: true,
      strict: true,
      target: 'ES2024',
      module: 'ESNext',
      moduleResolution: 'Bundler',
      skipLibCheck: true,
      types: [],
      rootDir: './src',
      outDir: './lib',
    },
    files: ['./src/types.ts'],
  }, null, 2)}\n`)
  execFileSync(process.execPath, [tsc, '-p', configPath], { stdio: 'inherit' })
  if (!existsSync(join(pkgDir, 'lib', 'types.d.ts'))) {
    throw new Error('Erro: tsc não emitiu lib/types.d.ts — Solução: confira src/types.ts')
  }
}

function sha256(file) {
  return require('node:crypto').createHash('sha256').update(readFileSync(file)).digest('hex')
}

function listOutputs(pkgDir) {
  const entries = []
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else entries.push({ file: full.slice(pkgDir.length + 1), bytes: statSync(full).size, sha256: sha256(full) })
    }
  }
  walk(join(pkgDir, 'lib'))
  return entries
}

/**
 * Typecheck do CONSUMIDOR contra o pacote construído: cria
 * `spikes/typert/node_modules/dsh-btw-spike-typert -> out/<plano>/pkg` (o
 * mesmo especificador que o cliente importa) e roda `tsc --noEmit`.
 */
function checkConsumer(pkgDir) {
  const linkPath = join(SPIKE_NODE_MODULES, PKG_NAME)
  try {
    rmSync(linkPath, { recursive: false, force: true })
  } catch {
    /* não existia */
  }
  symlinkSync(pkgDir, linkPath, 'dir')
  const tsc = require.resolve('typescript/bin/tsc')
  execFileSync(process.execPath, [tsc, '-p', join(SELF, 'tsconfig.consumer.json')], { stdio: 'inherit' })
}

async function buildPlan(plan) {
  if (plan !== 'a' && plan !== 'b') throw new Error(`Erro: plano inválido "${plan}" — Solução: use --plan a ou --plan b`)
  ensureLinks()
  const pkgDir = join(OUT_ROOT, plan, 'pkg')
  rmSync(pkgDir, { recursive: true, force: true })
  mkdirSync(join(pkgDir, 'lib'), { recursive: true })
  mkdirSync(join(pkgDir, 'src'), { recursive: true })
  const notes = []
  const started = Date.now()

  for (const file of ['types.ts', 'service.ts', 'index.ts', 'client.ts', 'remote-descriptor.ts']) {
    cpSync(join(COMMON, file), join(pkgDir, 'src', file))
  }
  writeManifest(plan, pkgDir)

  let hostEntry
  if (plan === 'a') {
    syncSources()
    const genStarted = Date.now()
    const artifacts = await generate(WS_ROOT)
    const generationMs = Date.now() - genStarted
    for (const entry of describeArtifacts()) {
      cpSync(join(WS_LIB, entry.file), join(pkgDir, 'lib', entry.file))
    }
    notes.push(`plano A: gerador emitiu ${artifacts.length} artefato(s) em ${generationMs} ms`)
    try {
      const emitted = emitWsDeclarations()
      cpSync(join(WS_LIB, 'types', 'types.d.ts'), join(pkgDir, 'lib', 'types.d.ts'))
      notes.push(`plano A: declarações via tsc -p plan-a/ws/packages/btw-spike (${emitted.join(', ')})`)
    } catch (error) {
      notes.push(`plano A: tsc do ws falhou (${String(error?.message ?? error).split('\n')[0]}); fallback: emit direto de types.ts`)
      emitTypes(pkgDir)
    }
    hostEntry = join(WS_SRC, 'index.ts')
  } else {
    const { build } = await loadTsdown()
    await build({
      cwd: pkgDir,
      config: false,
      entry: { remote: 'src/remote-descriptor.ts' },
      outDir: join(pkgDir, 'lib'),
      format: 'esm',
      platform: 'node',
      target: 'es2024',
      dts: false,
      sourcemap: false,
      minify: false,
      clean: false,
      tsconfig: false,
      logLevel: 'warn',
      outExtensions: () => ({ js: '.js' }),
      deps: { neverBundle: [/^zod$/], alwaysBundle: specifier => specifier !== 'zod' },
    })
    cpSync(join(SELF, 'plan-b', 'remote.d.ts'), join(pkgDir, 'lib', 'remote.d.ts'))
    emitTypes(pkgDir)
    notes.push('plano B: descritor manual compilado em lib/remote.js (remote-info inlinado, zod externo)')
    hostEntry = join(pkgDir, 'src', 'index.ts')
  }

  await bundleHost(hostEntry, pkgDir)
  await bundleClient(pkgDir, plan, notes)
  checkConsumer(pkgDir)
  notes.push('consumer.ts: tsc --noEmit = 0 erros contra o pacote construído')
  const elapsed = Date.now() - started
  const outputs = listOutputs(pkgDir)
  const result = {
    plan,
    packageName: PKG_NAME,
    packageDir: pkgDir,
    builtAt: new Date().toISOString(),
    elapsedMs: elapsed,
    notes,
    outputs,
  }
  writeFileSync(join(OUT_ROOT, plan, 'artifacts.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(`build: plan=${plan} pkg=${pkgDir} elapsed=${elapsed}ms arquivos=${outputs.length}`)
  for (const note of notes) console.log(`  nota: ${note}`)
  for (const output of outputs) console.log(`  lib/${output.file.slice(4)}  ${output.bytes} bytes  sha256=${output.sha256}`)
  return result
}

async function main() {
  const args = process.argv.slice(2)
  const planIndex = args.indexOf('--plan')
  if (planIndex < 0 || args[planIndex + 1] === undefined) {
    console.error('Erro: --plan ausente — Solução: node spikes/typert/build.mjs --plan a|b')
    process.exit(2)
  }
  await buildPlan(args[planIndex + 1])
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error?.stack ?? String(error))
    process.exit(1)
  })
}
