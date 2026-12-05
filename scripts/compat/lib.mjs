#!/usr/bin/env node
/**
 * scripts/compat/lib.mjs — helpers compartilhados da matriz de compatibilidade
 * do `dsh-btw-sidecar` com as tags do DeepSeek Harness (ROADMAP F4-04, K7/N3).
 *
 * Regras: nada de segredos; o checkout PRINCIPAL do DSH é somente leitura
 * (nunca escrevemos lá); worktrees/estado sempre no HD externo; todo comando
 * externo é síncrono e o exit code é propagado (nada de `| tail`).
 *
 * Este módulo não tem dependências de produção: `semver` (devDependency do
 * projeto) é importado quando disponível e os scripts degradam para os formatos
 * de faixa usados aqui (`^x.y.z`, `>=x.y.z`, `x.y.z`, união com `||`).
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync,
  statSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** `require` do módulo (para o `semver` opcional, devDependency do projeto). */
const requireFromHere = createRequire(import.meta.url)

/** Raiz do repositório do plugin (o worktree onde o script está). */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
/** Caminho do `matrix.json` versionado. */
export const MATRIX_PATH = join(REPO_ROOT, 'scripts', 'compat', 'matrix.json')
/** Logs/carimbos de build fora do repo (ROADMAP §6). */
export const TMP_ROOT = process.env.BTW_COMPAT_TMP ?? '/Volumes/Ext2TB/tmp'

/** Erro de contrato dos scripts: mensagem no formato do AGENTS.md. */
export class CompatError extends Error {}

/** Lança com o formato `Erro: <o quê> — Solução: <o que fazer>`. */
export function fail(message, solution) {
  throw new CompatError(solution === undefined ? message : `Erro: ${message} — Solução: ${solution}`)
}

/** `YYYYMMDD-HHMMSS` em horário local (carimbo de execução). */
export function stamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return [
    date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate()), '-',
    pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds()),
  ].join('')
}

/** ISO-8601 UTC (relatórios sem segredos). */
export function nowIso() {
  return new Date().toISOString()
}

/** Lê e valida o `matrix.json` (esquema 1). */
export function loadMatrix() {
  if (!existsSync(MATRIX_PATH)) fail(`matrix.json ausente em ${MATRIX_PATH}`, 'restaure scripts/compat/matrix.json')
  let data
  try {
    data = JSON.parse(readFileSync(MATRIX_PATH, 'utf8'))
  } catch (error) {
    fail(`matrix.json inválido: ${error.message}`, 'corrija o JSON (scripts/compat/matrix.json)')
  }
  const problems = validateMatrix(data)
  if (problems.length > 0) fail(`matrix.json inválido: ${problems.join('; ')}`, 'corrija scripts/compat/matrix.json')
  return data
}

/** Valida o esquema 1 sem depender de semver; devolve a lista de problemas. */
export function validateMatrix(data) {
  const problems = []
  if (data === null || typeof data !== 'object') return ['não é um objeto']
  if (data.schema !== 1) problems.push('schema deve ser 1')
  if (!Array.isArray(data.train) || data.train.length === 0) problems.push('train deve ser um array não vazio')
  if (!Array.isArray(data.tags) || data.tags.length === 0) problems.push('tags deve ser um array não vazio')
  for (const field of ['primaryCheckout', 'worktreeRoot', 'stateRoot']) {
    if (typeof data[field] !== 'string' || data[field].length === 0) problems.push(`${field} deve ser string não vazia`)
  }
  const train = new Set(Array.isArray(data.train) ? data.train : [])
  for (const entry of Array.isArray(data.tags) ? data.tags : []) {
    const where = `tag ${JSON.stringify(entry?.tag)}`
    if (typeof entry?.tag !== 'string' || !entry.tag.startsWith('dsh-v')) problems.push(`${where}: tag inválida`)
    if (typeof entry?.version !== 'string') problems.push(`${where}: version ausente`)
    if (typeof entry?.commit !== 'string' || !/^[0-9a-f]{40}$/.test(entry.commit)) problems.push(`${where}: commit deve ser 40 hex`)
    if (entry?.channel !== 'npm-latest' && entry?.channel !== 'alpha') problems.push(`${where}: channel inválido`)
    if (typeof entry?.node !== 'string' || entry.node.length === 0) problems.push(`${where}: node ausente`)
    if (typeof entry?.required !== 'boolean') problems.push(`${where}: required deve ser booleano`)
    for (const field of ['supported', 'clientSupported']) {
      const value = entry?.[field]
      if (value !== true && value !== false && value !== null) problems.push(`${where}: ${field} deve ser true|false|null`)
    }
    if (entry?.clientSupported === true && entry?.supported !== true) problems.push(`${where}: clientSupported:true exige supported:true`)
    if (!train.has(entry?.version)) problems.push(`${where}: version fora de train`)
  }
  return problems
}

/** Entrada da matriz para uma tag (`dsh-vX.Y.Z`); falha se desconhecida. */
export function tagEntry(matrix, tag) {
  const entry = matrix.tags.find((candidate) => candidate.tag === tag)
  if (entry === undefined) fail(`tag desconhecida: ${tag}`, `use uma de ${matrix.tags.map((item) => item.tag).join(', ')}`)
  return entry
}

/** Caminho do checkout que serve a tag: o principal (se já está nela) ou a worktree dela. */
export function checkoutForTag(matrix, tag) {
  const entry = tagEntry(matrix, tag)
  if (describePrimary(matrix) === tag) return matrix.primaryCheckout
  return join(matrix.worktreeRoot, entry.tag)
}

/** `git describe --tags --exact-match` do checkout principal (string vazia se não estiver numa tag). */
export function describePrimary(matrix) {
  const head = gitOptional(['-C', matrix.primaryCheckout, 'describe', '--tags', '--exact-match'])
  return head === undefined ? '' : head.trim()
}

/** Executa um comando; devolve `{ status, signal, stdout, stderr }` (sem lançar). */
export function run(command, args = [], options = {}) {
  const {
    cwd = REPO_ROOT, env = {}, timeoutMs = 0, input, stdio = 'pipe',
  } = options
  const mergedEnv = { ...process.env, ...env }
  const result = spawnSync(command, args, {
    cwd,
    env: mergedEnv,
    encoding: 'utf8',
    timeout: timeoutMs > 0 ? timeoutMs : undefined,
    input,
    stdio,
  })
  return {
    status: result.status,
    signal: result.signal ?? null,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
  }
}

/** Executa e exige exit 0; em falha, lança com o fim da saída (nunca imprime segredos). */
export function runOk(command, args = [], options = {}) {
  const result = run(command, args, options)
  if (result.error !== undefined) fail(`${command} não executou: ${result.error.message}`, 'verifique o PATH e o HD externo')
  if (result.status !== 0) {
    const tail = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim().split('\n').slice(-12).join('\n')
    fail(`${command} ${args.join(' ')} saiu com ${result.status}${tail === '' ? '' : `\n${tail}`}`, options.solution ?? 'veja a saída acima')
  }
  return result
}

/** `git` como síncrono opcional (undefined quando o comando falha). */
export function gitOptional(args) {
  const result = run('git', args)
  return result.status === 0 ? result.stdout : undefined
}

/** `git rev-parse HEAD` de um checkout (falha se não for repositório). */
export function gitHead(dir) {
  const out = gitOptional(['-C', dir, 'rev-parse', 'HEAD'])
  if (out === undefined) fail(`${dir} não é um checkout git legível`, 'confira o HD externo e o caminho')
  return out.trim()
}

/** `git status --porcelain` de um checkout (lista de linhas não vazias). */
export function gitStatus(dir) {
  const out = gitOptional(['-C', dir, 'status', '--porcelain'])
  if (out === undefined) fail(`git status falhou em ${dir}`, 'confira o HD externo e o caminho')
  return out.split('\n').filter((line) => line.length > 0)
}

/** Estado verificável de um checkout (prova de "principal intacto"). */
export function checkoutState(dir) {
  const version = readJson(join(dir, 'package.json')).version
  const describe = (gitOptional(['-C', dir, 'describe', '--tags', '--always']) ?? '').trim()
  const bin = join(dir, 'apps', 'cli', 'lib', 'bin.js')
  const binStat = existsSync(bin) ? statSync(bin) : undefined
  return {
    dir,
    version,
    describe,
    head: gitHead(dir),
    statusCount: gitStatus(dir).length,
    hasBin: binStat !== undefined,
    binMtimeMs: binStat?.mtimeMs ?? null,
    binSize: binStat?.size ?? null,
  }
}

/**
 * Garante a worktree da tag `<tag>` (idempotente). O checkout principal serve a
 * tag em que ele está; as demais tags ganham `git worktree add --detach` sob
 * `worktreeRoot`. NUNCA cria nada no checkout principal e nunca usa `rm -rf`
 * fora de `worktreeRoot`.
 *
 * @returns {{ path: string, primary: boolean, commit: string, tag: string }}
 */
export function ensureWorktree(matrix, tag) {
  const entry = tagEntry(matrix, tag)
  const primary = matrix.primaryCheckout
  if (!existsSync(join(primary, 'package.json'))) fail(`checkout principal do DSH ausente: ${primary}`, 'monte o HD externo e confira o caminho')
  const primaryDescribe = describePrimary(matrix)
  if (primaryDescribe === tag) {
    const head = gitHead(primary)
    if (head !== entry.commit) fail(`tag movida no checkout principal: ${tag} = ${head}, esperado ${entry.commit}`, 'atualize a matriz/relatório (não continue: a evidência seria de outra árvore)')
    return { path: primary, primary: true, commit: head, tag }
  }
  const path = join(matrix.worktreeRoot, tag)
  if (existsSync(path)) {
    const head = gitHead(path)
    if (head !== entry.commit) fail(`worktree ${path} está em ${head}, esperado ${entry.commit}`, `remova com node scripts/compat/worktree.mjs remove ${tag} e repita`)
    // O marcador de build desta tarefa (`.btw-compat-build.json`) é um arquivo
    // NOSSO na worktree; ele não é "sujeira" do checkout do DSH.
    const dirty = gitStatus(path).filter((line) => !line.includes('.btw-compat-build.json'))
    if (dirty.length > 0) fail(`worktree ${path} tem mudanças não commitadas (${dirty.length})`, 'não reutilize uma worktree suja; remova-a e repita')
    return { path, primary: false, commit: head, tag }
  }
  mkdirSync(matrix.worktreeRoot, { recursive: true })
  runOk('git', ['-C', primary, 'worktree', 'add', '--detach', path, tag], {
    solution: `git -C ${primary} fetch --tags origin e verifique se ${tag} existe`,
  })
  const head = gitHead(path)
  if (head !== entry.commit) {
    run('git', ['-C', primary, 'worktree', 'remove', path])
    fail(`git worktree add ${tag} trouxe ${head}, esperado ${entry.commit}`, 'tag movida: pare e reporte (G11)')
  }
  return { path, primary: false, commit: head, tag }
}

/** Lista as worktrees registradas no checkout principal + se a tag está coberta. */
export function listWorktrees(matrix) {
  const porcelain = gitOptional(['-C', matrix.primaryCheckout, 'worktree', 'list', '--porcelain']) ?? ''
  const rows = []
  let current = undefined
  for (const line of porcelain.split('\n')) {
    if (line.startsWith('worktree ')) {
      if (current !== undefined) rows.push(current)
      current = { path: line.slice('worktree '.length), head: undefined, detached: false, branch: null }
    } else if (line.startsWith('HEAD ') && current !== undefined) {
      current.head = line.slice('HEAD '.length)
    } else if (line === 'detached' && current !== undefined) {
      current.detached = true
    } else if (line.startsWith('branch ') && current !== undefined) {
      current.branch = line.slice('branch '.length)
    }
  }
  if (current !== undefined) rows.push(current)
  return rows.map((row) => {
    const tagOfPath = matrix.tags.find((entry) => row.path === join(matrix.worktreeRoot, entry.tag))
    return {
      ...row,
      primary: row.path === matrix.primaryCheckout,
      tag: row.path === matrix.primaryCheckout ? describePrimary(matrix) || null : tagOfPath?.tag ?? null,
    }
  })
}

/** Remove a worktree de uma tag (SÓ sob `worktreeRoot`; nunca o principal). */
export function removeWorktree(matrix, tag) {
  const entry = tagEntry(matrix, tag)
  const path = join(matrix.worktreeRoot, entry.tag)
  if (path === matrix.primaryCheckout) fail('recusa remover o checkout principal', 'o principal é somente leitura')
  if (!existsSync(path)) return { path, removed: false }
  const marker = join(path, '.btw-compat-build.json')
  if (existsSync(marker)) rmSync(marker, { force: true })
  const status = gitStatus(path)
  if (status.length > 0) fail(`worktree ${path} tem mudanças não commitadas`, 'nada foi removido; resolva à mão se necessário')
  runOk('git', ['-C', matrix.primaryCheckout, 'worktree', 'remove', path], { solution: 'veja git worktree list' })
  return { path, removed: true }
}

/** Versão do Node em execução (`24.23.0`, sem o `v`). */
export function nodeVersion() {
  return process.version.replace(/^v/, '')
}

/**
 * Checagem das faixas `engines.node` usadas pelas tags (`^x.y.z`, `>=x.y.z`,
 * `x.y.z`, união por `||`). `semver` (devDependency) é usado quando instalado;
 * os formatos acima são o contrato que o `matrix.json` pode carregar.
 */
export function nodeSatisfies(version, range) {
  try {
    const semver = requireFromHere('semver')
    return semver.satisfies(version, range)
  } catch {
    return range.split('||').some((part) => comparatorSatisfies(version, part.trim()))
  }
}

const SEMVER_PARTS = /^(\d+)\.(\d+)\.(\d+)$/

/** Compara duas triplas x.y.z devolvendo <0, 0, >0. */
function compareTriple(a, b) {
  for (let index = 0; index < 3; index += 1) {
    const left = Number(a[index] ?? 0)
    const right = Number(b[index] ?? 0)
    if (left !== right) return left - right
  }
  return 0
}

/** Comparador simples (`^`, `>=`, `>`) contra uma versão x.y.z exata. */
function comparatorSatisfies(version, comparator) {
  const trimmed = comparator.trim()
  const parts = SEMVER_PARTS.exec(version)
  if (parts === null) return false
  if (trimmed === '' || trimmed === '*') return true
  if (trimmed.startsWith('^')) {
    const base = SEMVER_PARTS.exec(trimmed.slice(1))
    if (base === null) return false
    return Number(parts[1]) === Number(base[1]) && compareTriple(parts.slice(1), base.slice(1)) >= 0
  }
  if (trimmed.startsWith('>=')) {
    const base = SEMVER_PARTS.exec(trimmed.slice(2))
    return base !== null && compareTriple(parts.slice(1), base.slice(1)) >= 0
  }
  if (trimmed.startsWith('>')) {
    const base = SEMVER_PARTS.exec(trimmed.slice(1))
    return base !== null && compareTriple(parts.slice(1), base.slice(1)) > 0
  }
  const exact = SEMVER_PARTS.exec(trimmed)
  return exact !== null && compareTriple(parts.slice(1), exact.slice(1)) === 0
}

/** Lê um JSON; falha com caminho legível. */
export function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    fail(`não foi possível ler ${path}: ${error.message}`, 'confira o caminho e o JSON')
  }
}

/** Escreve JSON com diretório criado e rename atômico. */
export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.tmp-${process.pid}`
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`)
  renameSync(temporary, path)
}

/** Raiz de resultados/estado da matriz. */
export function statePaths(matrix) {
  const root = matrix.stateRoot
  return {
    root,
    results: join(root, 'results'),
    builds: join(root, 'builds'),
    runs: join(root, 'runs'),
    pkg: join(root, 'pkg'),
    lock: join(root, 'lock'),
  }
}

/** Caminho do resultado por tag. */
export function resultPath(matrix, tag) {
  return join(statePaths(matrix).results, `${tag}.json`)
}

/** Lê o resultado salvo de uma tag (undefined se ainda não rodou). */
export function readResult(matrix, tag) {
  const path = resultPath(matrix, tag)
  return existsSync(path) ? readJson(path) : undefined
}

/** Hash curto de um texto (identificador estável sem expor conteúdo). */
export function shortHash(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 12)
}

/** `realpathSync` tolerante. */
export function realPath(path) {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}

/** Cria/atualiza um symlink de diretório de forma idempotente. */
export function symlinkDir(target, link) {
  mkdirSync(dirname(link), { recursive: true })
  const current = realPath(link)
  if (current === (realPath(target) ?? target)) return false
  if (existsSync(link) || lstatExists(link)) {
    if (lstatSync(link).isSymbolicLink()) unlinkSync(link)
    else rmSync(link, { recursive: false, force: true })
  }
  symlinkSync(realPath(target) ?? target, link, 'dir')
  return true
}

/** `lstat` que não lança. */
function lstatExists(path) {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/** Marca d'água de build (estado, sempre no HD externo). */
export function buildStatePath(matrix, tag) {
  return join(statePaths(matrix).builds, `${tag}.json`)
}

/** Lê o estado de build salvo da tag. */
export function readBuildState(matrix, tag) {
  const path = buildStatePath(matrix, tag)
  return existsSync(path) ? readJson(path) : undefined
}

/**
 * Empacota o plugin (`pnpm pack`) e desempacota em `<stateRoot>/pkg/<stamp>/package`.
 * Devolve `{ tarball, packageDir, dir }`. Nunca usa o `node_modules` do repo de
 * desenvolvimento: só os arquivos publicáveis.
 */
export function packPlugin(matrix, options = {}) {
  const { stamp: runStamp = stamp(), env = {} } = options
  const dir = join(statePaths(matrix).pkg, runStamp)
  mkdirSync(dir, { recursive: true })
  const packageDir = join(dir, 'package')
  // Idempotente por carimbo: S4 e S5 da MESMA rodada compartilham o pacote
  // (o `pnpm pack` do plugin gera sempre o mesmo nome de tarball).
  const existing = readdirSync(dir).find((name) => name.endsWith('.tgz'))
  if (existing !== undefined && existsSync(join(packageDir, 'package.json'))) {
    return { tarball: join(dir, existing), packageDir, dir }
  }
  if (existsSync(packageDir)) rmSync(packageDir, { recursive: true, force: true })
  runOk('pnpm', ['pack', '--pack-destination', dir], {
    cwd: REPO_ROOT,
    env: { ...env, TMPDIR: TMP_ROOT },
    solution: 'rode pnpm install no repo do plugin e verifique o HD externo',
  })
  const tarball = readdirSync(dir).find((name) => name.endsWith('.tgz'))
  if (tarball === undefined) fail(`pnpm pack não gerou tarball em ${dir}`, 'veja a saída do pnpm')
  runOk('tar', ['-xzf', join(dir, tarball), '-C', dir], { solution: 'tar indisponível? use o tar do macOS' })
  if (!existsSync(join(packageDir, 'package.json'))) fail(`tarball sem package/package.json em ${dir}`, 'o pack do pnpm mudou de formato')
  return { tarball: join(dir, tarball), packageDir, dir }
}

/**
 * Liga os módulos que o pacote empacotado importa em runtime
 * (`@deepseek-ai/dsh-typert-protocol` e `zod`) ao checkout SOB TESTE — nunca aos
 * symlinks do repo de desenvolvimento (que apontam para o principal). Um
 * `link:` para diretório sem `node_modules` não resolve esses imports
 * (`ERR_MODULE_NOT_FOUND`); com os symlinks, o host e o plugin carregam a MESMA
 * identidade de módulo.
 *
 * @returns {{ protocol: string, zod: string }}
 */
export function linkPackedDependencies(packageDir, checkout) {
  const protocol = join(checkout, 'packages', 'typert', 'protocol')
  const zodCandidates = [
    join(protocol, 'node_modules', 'zod'),
    join(checkout, 'node_modules', 'zod'),
  ]
  const zod = zodCandidates.find((candidate) => existsSync(candidate))
  if (!existsSync(protocol)) fail(`pacote typert/protocol ausente em ${checkout}`, 'checkout do DSH incompleto')
  if (zod === undefined) fail(`zod do checkout ausente em ${checkout}`, 'rode pnpm install no checkout/worktree')
  symlinkDir(protocol, join(packageDir, 'node_modules', '@deepseek-ai', 'dsh-typert-protocol'))
  symlinkDir(zod, join(packageDir, 'node_modules', 'zod'))
  return { protocol, zod }
}

/** Carimbo de um arquivo grande (para relatório sem despejar bytes). */
export function fileStamp(path) {
  if (!existsSync(path)) return null
  const info = statSync(path)
  return { size: info.size, mtimeMs: info.mtimeMs }
}

/** Normaliza o TAP do `node --test`: contagens e resumo. */
export function parseTap(stdout, stderr = '') {
  const text = `${stdout}\n${stderr}`
  const num = (label) => {
    const match = new RegExp(`^#\\s*${label}\\s+(\\d+)\\s*$`, 'm').exec(text)
    return match === null ? undefined : Number(match[1])
  }
  return {
    tests: num('tests'),
    pass: num('pass'),
    fail: num('fail'),
    skipped: num('skipped') ?? num('skip'),
    durationMs: num('duration_ms'),
  }
}

/** Recorta um texto para caber em relatório (sem imprimir token/segredo). */
export function clip(text, max = 1200) {
  const normalized = text.replace(/\r/g, '')
  return normalized.length <= max ? normalized : `${normalized.slice(0, max)}…`
}

/**
 * Evita imprimir o `?token=` da URL autenticada do DSH em qualquer saída.
 * (Nunca recebe a URL: aplica-se a textos de log/erro.)
 */
export function redact(text) {
  return String(text)
    .replace(/([?&]token=)[^&\s"']+/gi, '$1REDACTED')
    .replace(/(dsh[_-]?token["'=:\s]+)[A-Za-z0-9._-]{8,}/gi, '$1REDACTED')
}

/** Cria o diretório de estado (HD externo) e devolve os caminhos. */
export function ensureStateDirs(matrix) {
  const paths = statePaths(matrix)
  for (const dir of [paths.root, paths.results, paths.builds, paths.runs, paths.pkg]) mkdirSync(dir, { recursive: true })
  return paths
}

/**
 * Normaliza o argv do runner: o pnpm 11 entrega um `--` literal
 * (`pnpm run test:compat -- --no-build` chega como `run -- --no-build`) e o
 * `node:util` parseArgs trataria o resto como posicional, ignorando a flag em
 * silêncio. Descartamos QUALQUER `--` isolado antes de interpretar flags.
 * (`['run','--','--no-build']` ≡ `['run','--no-build']`.)
 */
export function normalizeArgv(argv) {
  return argv.filter((argument) => argument !== '--')
}

/** Verdadeiro quando `left` é um `p`-grado direto de `right` na lista de tags. */
export function adjacentInTrain(matrix, leftTag, rightTag) {
  const left = tagEntry(matrix, leftTag)
  const right = tagEntry(matrix, rightTag)
  const leftIndex = matrix.train.indexOf(left.version)
  const rightIndex = matrix.train.indexOf(right.version)
  return leftIndex !== -1 && rightIndex !== -1 && Math.abs(leftIndex - rightIndex) === 1
}
