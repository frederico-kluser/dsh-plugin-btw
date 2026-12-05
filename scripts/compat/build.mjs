#!/usr/bin/env node
/**
 * scripts/compat/build.mjs — instala e builda uma tag do DSH na worktree dela.
 *
 *   node scripts/compat/build.mjs --tag <tag> [--rebuild]
 *
 * - `--rebuild`: força `pnpm run clean` + rebuild numa worktree reutilizada
 *   (obrigatório em salto de versão no mesmo diretório, senão `[MISSING_EXPORT]`).
 * - O checkout PRINCIPAL nunca é buildado (somente validado): ele serve a tag
 *   em que já está e a prova de "principal intacto" exige que nada mude lá.
 * - Um build por vez (o build do DSH usa até ~8 GiB de heap): rode por
 *   `scripts/remote/mac-bg.sh start compat-build-<id> -- 'node scripts/compat/build.mjs --tag <tag>'`.
 * - Log em /Volumes/Ext2TB/tmp/compat-build-<tag>-<carimbo>.log terminando em
 *   `EXIT=<n>`; marcador `<worktree>/.btw-compat-build.json` (pulado quando o
 *   commit casa e `apps/cli/lib/bin.js` existe, salvo `--rebuild`).
 */
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  TMP_ROOT, buildStatePath, ensureWorktree, fail, loadMatrix, nodeSatisfies, nodeVersion, nowIso,
  readBuildState, readJson, run, stamp, tagEntry, writeJson,
} from './lib.mjs'

/** Nome do marcador gravado na worktree (fora do git: worktree de DSH, não do plugin). */
const MARKER = '.btw-compat-build.json'

/** Lê `--tag <tag>` e `--rebuild` do argv. */
function parseArgs(argv) {
  const options = { tag: undefined, rebuild: false }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--tag') {
      options.tag = argv[index + 1]
      index += 1
    } else if (argument.startsWith('--tag=')) {
      options.tag = argument.slice('--tag='.length)
    } else if (argument === '--rebuild') {
      options.rebuild = true
    } else if (argument === '--help' || argument === '-h') {
      process.stdout.write('uso: node scripts/compat/build.mjs --tag <tag> [--rebuild]\n')
      process.exit(0)
    } else {
      fail(`argumento desconhecido: ${argument}`, 'use --tag <tag> [--rebuild]')
    }
  }
  if (options.tag === undefined) fail('faltou --tag', 'use --tag <tag> (veja scripts/compat/matrix.json)')
  return options
}

/** `pnpm --version` dentro do diretório (respeita o `packageManager` do checkout). */
function pnpmVersion(cwd) {
  const result = run('pnpm', ['-v'], { cwd })
  return result.status === 0 ? result.stdout.trim() : 'desconhecida'
}

/** Anexa uma linha de destaque ao log (o log é a evidência: termina em EXIT=<n>). */
function logLine(fd, text) {
  appendFileSync(fd, `${text}\n`)
}

/** Roda um comando com stdout+stderr anexados ao log; devolve o exit code. */
function runLogged(fd, command, args, options) {
  logLine(fd, `$ ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ['ignore', fd, fd],
  })
  logLine(fd, `[${command} saiu com ${result.status ?? 'sinal'}${result.signal === null || result.signal === undefined ? '' : ` (${result.signal})`}]`)
  return result.status
}

/** Executa `node <bin> --version` e devolve a versão reportada. */
function binVersion(checkout) {
  const bin = join(checkout, 'apps', 'cli', 'lib', 'bin.js')
  if (!existsSync(bin)) return undefined
  const result = run(process.execPath, [bin, '--version'])
  return result.status === 0 ? result.stdout.trim() : undefined
}

/** Mtime (epoch s) do commit da worktree, para exigir bin.js mais novo que o commit. */
function commitSeconds(checkout) {
  const out = run('git', ['-C', checkout, 'log', '-1', '--format=%ct'])
  return out.status === 0 ? Number(out.stdout.trim()) : undefined
}

/** Valida um build já existente (principal) sem tocar em nada. */
function validatePrebuilt(matrix, entry, worktree) {
  const version = binVersion(worktree.path)
  if (version === undefined) fail(`${entry.tag}: apps/cli/lib/bin.js ausente/ilegível no checkout principal`, 'o principal deve estar buildado; rode a F0-01 ou use uma worktree')
  if (version !== entry.version) fail(`${entry.tag}: bin.js reporta '${version}', esperado '${entry.version}'`, 'o checkout principal não está na tag da matriz; não buildar o principal (G5)')
  const state = {
    schema: 1,
    tag: entry.tag,
    version: entry.version,
    commit: worktree.commit,
    mode: 'prebuilt',
    checkout: worktree.path,
    node: nodeVersion(),
    nodePath: process.execPath,
    pnpm: pnpmVersion(worktree.path),
    finishedAt: nowIso(),
  }
  writeJson(buildStatePath(matrix, entry.tag), state)
  process.stdout.write(`compat-build: ${entry.tag} @ ${worktree.commit}\n`)
  process.stdout.write(`compat-build: checkout principal JÁ buildado (bin.js --version == ${version}); build não executado (principal intacto)\n`)
  return 0
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  const matrix = loadMatrix()
  const entry = tagEntry(matrix, options.tag)
  const worktree = ensureWorktree(matrix, entry.tag)
  if (worktree.primary) return validatePrebuilt(matrix, entry, worktree)

  const checkout = worktree.path
  const bin = join(checkout, 'apps', 'cli', 'lib', 'bin.js')
  const markerPath = join(checkout, MARKER)
  const marker = existsSync(markerPath) ? readJson(markerPath) : undefined
  const previous = readBuildState(matrix, entry.tag)

  if (!options.rebuild && marker !== undefined && marker.commit === worktree.commit && existsSync(bin)) {
    const version = binVersion(checkout)
    if (version === entry.version) {
      const state = { ...previous, mode: previous?.mode ?? 'reused', skipped: true, finishedAt: nowIso() }
      writeJson(buildStatePath(matrix, entry.tag), state)
      process.stdout.write(`compat-build: ${entry.tag} pulado — marcador casou (${marker.commit.slice(0, 12)}, ${version}) em ${checkout}\n`)
      return 0
    }
    process.stdout.write(`compat-build: marcador casou mas bin.js reporta '${version}' (esperado '${entry.version}'); rebuildando\n`)
  }

  if (!nodeSatisfies(nodeVersion(), entry.node)) {
    fail(`${entry.tag} exige Node ${entry.node}; o node em uso é ${nodeVersion()} (${process.execPath})`, `rode com PATH do Node correto (ex.: $HOME/.nvm/versions/node/v24.23.0/bin:$PATH) — falha de ambiente, não de compatibilidade`)
  }

  const reused = existsSync(bin) || marker !== undefined
  const stateStamp = stamp()
  const logPath = join(TMP_ROOT, `compat-build-${entry.tag}-${stateStamp}.log`)
  mkdirSync(TMP_ROOT, { recursive: true })
  writeFileSync(logPath, '')
  const fd = openSync(logPath, 'a')
  const env = {
    TMPDIR: TMP_ROOT,
    NODE_OPTIONS: process.env.NODE_OPTIONS ?? '--max-old-space-size=8192',
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
  }

  try {
    logLine(fd, `# compat-build ${entry.tag} (${entry.version}) commit=${worktree.commit}`)
    logLine(fd, `# checkout=${checkout} node=${nodeVersion()} (${process.execPath}) pnpm=${pnpmVersion(checkout)}`)
    logLine(fd, `# carimbo=${stateStamp} rebuild=${options.rebuild} reused=${reused}`)
    let status = 0
    if (options.rebuild || reused) {
      logLine(fd, '# worktree reutilizada: pnpm run clean antes do build (salto de versão exige, senão [MISSING_EXPORT])')
      status = runLogged(fd, 'pnpm', ['run', 'clean'], { cwd: checkout, env })
      if (status !== 0) {
        logLine(fd, `EXIT=${status}`)
        fail(`pnpm run clean falhou em ${checkout}`, `veja o log ${logPath}`)
      }
    }
    logLine(fd, '# pnpm install --frozen-lockfile')
    status = runLogged(fd, 'pnpm', ['install', '--frozen-lockfile'], { cwd: checkout, env })
    if (status !== 0) {
      logLine(fd, `EXIT=${status}`)
      fail(`pnpm install falhou em ${checkout} (ambiente, não incompatibilidade)`, `veja o log ${logPath}`)
    }
    const buildScript = join(checkout, 'scripts', 'build.ts')
    const buildArgs = ['run', 'build:artifacts']
    if (existsSync(buildScript) && readFileSync(buildScript, 'utf8').includes('serial')) buildArgs.push('--serial')
    logLine(fd, '# pnpm run build:artifacts' + (buildArgs.length > 2 ? ' --serial' : ''))
    status = runLogged(fd, 'pnpm', buildArgs, { cwd: checkout, env })
    if (status !== 0) {
      logLine(fd, `EXIT=${status}`)
      fail(`pnpm run build:artifacts falhou em ${checkout} (ambiente, não incompatibilidade)`, `veja o log ${logPath}`)
    }

    const logText = readFileSync(logPath, 'utf8')
    const missingExports = (logText.match(/\[MISSING_EXPORT\]/g) ?? []).length
    const version = binVersion(checkout)
    const commitTime = commitSeconds(checkout)
    const binStat = existsSync(bin) ? statSync(bin) : undefined
    const problems = []
    if (missingExports !== 0) problems.push(`${missingExports} [MISSING_EXPORT] no log (worktree reutilizada? use --rebuild para pnpm run clean)`)
    if (version !== entry.version) problems.push(`bin.js --version = ${version ?? 'ausente'}, esperado ${entry.version}`)
    if (binStat === undefined) problems.push('apps/cli/lib/bin.js ausente')
    else if (commitTime !== undefined && binStat.mtimeMs / 1000 < commitTime) problems.push('bin.js mais velho que o commit da tag (build não é fresco)')
    if (problems.length > 0) {
      logLine(fd, `EXIT=1`)
      fail(`${entry.tag}: pós-build falhou: ${problems.join('; ')}`, `veja o log ${logPath}`)
    }

    const state = {
      schema: 1,
      tag: entry.tag,
      version: entry.version,
      commit: worktree.commit,
      mode: options.rebuild ? 'rebuild' : reused ? 'clean-rebuild' : 'fresh',
      checkout,
      node: nodeVersion(),
      nodePath: process.execPath,
      pnpm: pnpmVersion(checkout),
      bin: { size: binStat.size, mtimeMs: binStat.mtimeMs },
      missingExports,
      log: logPath,
      finishedAt: nowIso(),
    }
    writeJson(buildStatePath(matrix, entry.tag), state)
    writeJson(markerPath, {
      tag: entry.tag, commit: worktree.commit, node: nodeVersion(), pnpm: state.pnpm, finishedAt: state.finishedAt,
    })
    logLine(fd, `# pós-build: version=${version} missingExports=${missingExports} bin=${binStat.size}B mtime=${new Date(binStat.mtimeMs).toISOString()}`)
    logLine(fd, 'EXIT=0')
    process.stdout.write(`compat-build: ${entry.tag} OK @ ${worktree.commit} (node ${state.node}, pnpm ${state.pnpm})\n`)
    process.stdout.write(`compat-build: bin.js --version=${version}; [MISSING_EXPORT]=${missingExports}; log=${logPath}; EXIT=0\n`)
    return 0
  } finally {
    closeSync(fd)
  }
}

try {
  process.exitCode = main()
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
}
