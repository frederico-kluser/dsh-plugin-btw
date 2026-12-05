#!/usr/bin/env node
/**
 * Bootstrap do ambiente de desenvolvimento: liga os tipos/pacotes do checkout
 * do DSH em `node_modules/@deepseek-ai` por symlink (ADR-11). O plugin NÃO
 * instala nenhum `@deepseek-ai/*` do npm: uma 2ª cópia dos singletons
 * `Context`/`LlmAdapter`/`Session` quebraria o runtime.
 *
 * - sem flag: cria/atualiza os links (idempotente por `realpath`);
 * - `--check`: não escreve; lista ausentes/incorretos e sai 1.
 *
 * O `DSH_CHECKOUT` pode ser apontado por variável de ambiente (padrão:
 * `/Volumes/Ext2TB/Projects/deepseek-harness`, o clone do Mac mini).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN_ROOT = dirname(fileURLToPath(new URL('../package.json', import.meta.url)))
const DSH_ROOT = process.env['DSH_CHECKOUT'] ?? '/Volumes/Ext2TB/Projects/deepseek-harness'
const NODE_MODULES = join(PLUGIN_ROOT, 'node_modules')
const SCOPE = join(NODE_MODULES, '@deepseek-ai')
const CHECK = process.argv.includes('--check')

/**
 * Pacotes do checkout ligados em `node_modules/@deepseek-ai` (diretórios
 * relativos ao `DSH_CHECKOUT`; o nome do link é o `name` do package.json do
 * alvo — lido, nunca adivinhado). Tarefas futuras acrescentam linhas.
 */
const DSH_LINKS = [
  'vendor/cordis',
  // F3-06 (Plano A do schema Cordis): schema + protocolo de voláteis, EMPACOTADOS
  // no Host — o build resolve os dois daqui e inlina no bundle (MIT, © Shigma).
  'vendor/schemastery',
  'vendor/cosmokit',
  'packages/core/session',
  'packages/llm/llm',
  'packages/core/agent',
  'packages/subagent/subagent',
  'packages/typert/protocol',
  'packages/typert/generator',
  'packages/session/session-log-deepseek',
  'packages/llm/deepseek-llm-api-extensions',
  'packages/api/remotes',
  'packages/api/session-controller',
  'packages/api/gateway',
  'packages/api/remote-access',
  'packages/util/brand',
  'packages/util/error',
  'packages/client/locale',
  'packages/client/store',
  'packages/client/ui-slots',
  'packages/client/ui-renderer',
  'packages/client/ui-conversation',
  'packages/client/ui-input-trigger',
  'packages/client/ui-session',
  'packages/client/ui-sidebar-right',
  'packages/client/ui-primitives',
]

function fail(message) {
  console.error(`Erro: ${message}`)
  if (!CHECK) console.error(' — Solução: rode "pnpm run setup:dev"')
  process.exit(1)
}

function realPath(path) {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}

function removeEntry(path) {
  let stat
  try {
    stat = lstatSync(path)
  } catch {
    return
  }
  if (stat.isSymbolicLink()) unlinkSync(path)
  else rmSync(path, { recursive: true, force: true })
}

if (!existsSync(join(DSH_ROOT, 'package.json'))) {
  console.error(`Erro: checkout do DSH não encontrado em ${DSH_ROOT} — Solução: exporte DSH_CHECKOUT=<checkout buildado>`)
  process.exit(1)
}
if (!existsSync(join(PLUGIN_ROOT, 'node_modules'))) {
  console.error('Erro: node_modules ausente — Solução: rode "pnpm install" primeiro')
  process.exit(1)
}

/** Um alvo do checkout: nome do pacote (lido) e diretório absoluto. */
function resolveTarget(relative) {
  const target = join(DSH_ROOT, relative)
  const manifestPath = join(target, 'package.json')
  if (!existsSync(manifestPath)) fail(`pacote sem package.json em ${target} — Solução: atualize o checkout do DSH`)
  const name = JSON.parse(readFileSync(manifestPath, 'utf8')).name
  if (typeof name !== 'string' || !name.startsWith('@deepseek-ai/')) {
    fail(`${target} tem name inesperado (${String(name)}) — Solução: atualize scripts/setup-dev-env.mjs`)
  }
  if (!existsSync(join(target, 'lib'))) {
    fail(`${name} sem lib/ em ${target} — Solução: rode "pnpm run build" no checkout do DSH`)
  }
  return { name, target }
}

const dshVersion = JSON.parse(readFileSync(join(DSH_ROOT, 'package.json'), 'utf8')).version
let describe = 'sem-git'
try {
  describe = execFileSync('git', ['-C', DSH_ROOT, 'describe', '--tags', '--always'], { encoding: 'utf8' }).trim()
} catch {
  /* checkout sem git: só reporta a versão */
}

let created = 0
let current = 0
const problems = []

for (const relative of DSH_LINKS) {
  const { name, target } = resolveTarget(relative)
  const linkPath = join(SCOPE, name.slice('@deepseek-ai/'.length))
  const wanted = realPath(target) ?? target
  const actual = realPath(linkPath)
  if (actual === wanted) {
    current += 1
    continue
  }
  if (CHECK) {
    problems.push(`${name} -> ${linkPath} ${actual === undefined ? 'ausente' : 'aponta para outro lugar'}`)
    continue
  }
  mkdirSync(SCOPE, { recursive: true })
  removeEntry(linkPath)
  symlinkSync(wanted, linkPath, 'dir')
  created += 1
}

if (CHECK) {
  if (problems.length > 0 || !existsSync(join(SCOPE, 'cordis'))) {
    console.error(`Erro: ${problems.length} link(s) de desenvolvimento ausente(s)/incorreto(s):`)
    for (const problem of problems) console.error(`  - ${problem}`)
    console.error(' — Solução: rode "pnpm run setup:dev"')
    process.exit(1)
  }
  console.log(`setup-dev-env: 0 criados, ${current} atuais, 0 ausentes (check)`)
  process.exit(0)
}

console.log(
  `setup-dev-env: DSH ${dshVersion} (${describe}) em ${DSH_ROOT}: ${created} criados, ${current} atuais, 0 ausentes`,
)
