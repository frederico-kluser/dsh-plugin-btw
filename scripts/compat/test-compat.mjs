#!/usr/bin/env node
/**
 * scripts/compat/test-compat.mjs — runner da matriz de compatibilidade (F4-04).
 *
 *   node scripts/compat/test-compat.mjs preflight
 *   node scripts/compat/test-compat.mjs run [--tags a,b] [--no-build] [--rebuild] [--keep]
 *
 * O `run`:
 *   1. faz o pré-voo (disco ≥ 20 GiB no HD externo, ≥ 50 GiB no interno, sem
 *      VMs, checkout principal presente e tags nos SHAs da matriz);
 *   2. trava execução única (`mkdir` atômico em `<stateRoot>/lock`);
 *   3. garante worktree + build de cada tag, UM BUILD POR VEZ
 *      (`scripts/compat/build.mjs`);
 *   4. roda S1–S5 por tag (`scripts/compat/suites.mjs`) e grava
 *      `<stateRoot>/results/<tag>.json`;
 *   5. imprime K7 (`scripts/compat/k7.mjs`), a tabela tag × S1–S5 × veredito,
 *      atualiza o bloco `<!-- compat:matrix -->` de docs/COMPATIBILITY.md e
 *      prova que o checkout PRINCIPAL do DSH ficou intacto (HEAD, status,
 *      mtime/size de apps/cli/lib/bin.js).
 *
 * Exit: 0 = todas as tags `supported:true` verdes em S1–S4 e as
 * `clientSupported:true` verdes em S5; 1 = alguma falha (inclui S5 do
 * baseline); 2 = tag `required` com `supported`/`clientSupported` ainda null
 * (decisão pendente — é o resultado esperado da 1ª rodada).
 *
 * Uso com pnpm 11: SEM `--` antes das flags (`pnpm run test:compat --no-build`);
 * o runner descarta um `--` isolado de qualquer forma.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  REPO_ROOT, TMP_ROOT, checkoutState, clip, ensureWorktree, fail, gitOptional, loadMatrix,
  normalizeArgv, nowIso, readBuildState, readResult, redact, run, stamp, statePaths, tagEntry,
  writeJson,
} from './lib.mjs'

/** Suítes do eixo Host (base do K7 e do `engines.dsh`). */
const HOST_SUITES = ['S1', 'S2', 'S3', 'S4']
/** Arquivo da documentação com o bloco medido. */
const DOCS = join(REPO_ROOT, 'docs', 'COMPATIBILITY.md')
const MATRIX_START = '<!-- compat:matrix:start -->'
const MATRIX_END = '<!-- compat:matrix:end -->'
/** Piso de espaço do HITL/F4-04. */
const EXTERNAL_MIN_GIB = 20
const INTERNAL_MIN_GIB = 50

/** Uso curto. */
function usage() {
  process.stderr.write(
    'uso: node scripts/compat/test-compat.mjs preflight\n'
    + '     node scripts/compat/test-compat.mjs run [--tags a,b] [--no-build] [--rebuild] [--keep]\n',
  )
}

/** Parse das flags do `run` (o `--` isolado já foi descartado). */
function parseRunArgs(argv) {
  const options = { tags: null, noBuild: false, rebuild: false, keep: false }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--tags') options.tags = argv[++index]
    else if (argument.startsWith('--tags=')) options.tags = argument.slice('--tags='.length)
    else if (argument === '--no-build') options.noBuild = true
    else if (argument === '--rebuild') options.rebuild = true
    else if (argument === '--keep') options.keep = true
    else if (argument === '-h' || argument === '--help') usage()
    else fail(`flag desconhecida: ${argument}`, 'use run [--tags a,b] [--no-build] [--rebuild] [--keep]')
  }
  if (options.tags !== null) {
    options.tags = options.tags.split(',').map((tag) => tag.trim()).filter(Boolean)
    if (options.tags.length === 0) fail('--tags vazio', 'use --tags dsh-v0.2.3-alpha.2,dsh-v0.2.3-alpha.3')
  }
  return options
}

// ---------------------------------------------------------------------------
// pré-voo
// ---------------------------------------------------------------------------

/** GiB disponíveis num volume (`df -g`; macOS/BSD e GNU). */
function freeGib(mount) {
  const result = run('df', ['-g', mount])
  if (result.status !== 0) return undefined
  const lines = result.stdout.trim().split('\n')
  if (lines.length < 2) return undefined
  const fields = lines[1].trim().split(/\s+/u)
  const available = Number(fields[3])
  return Number.isFinite(available) ? available : undefined
}

/** Processos de VM que não podem estar rodando durante um build de ~8 GiB. */
function virtualMachines() {
  const result = run('pgrep', ['-fl', 'qemu|limactl|colima'])
  return result.status === 0 ? result.stdout.split('\n').filter((line) => line.length > 0) : []
}

/** Verifica as tags da matriz no checkout principal (sem `fetch`). */
function tagProblems(matrix) {
  const problems = []
  for (const entry of matrix.tags) {
    const out = gitOptional(['-C', matrix.primaryCheckout, 'rev-parse', `${entry.tag}^{commit}`])
    if (out === undefined) {
      problems.push(`${entry.tag}: ref ausente (git fetch --tags origin no principal)`)
      continue
    }
    if (out.trim() !== entry.commit) problems.push(`${entry.tag}: ${out.trim()}, esperado ${entry.commit} (tag movida)`)
  }
  return problems
}

/** Pré-voo do F4-04: PASS/WARN/FAIL, exit 1 se houver FAIL. */
function preflight(matrix) {
  let failures = 0
  let warnings = 0
  const pass = (message) => process.stdout.write(`PASS  ${message}\n`)
  const warn = (message) => {
    warnings += 1
    process.stdout.write(`WARN  ${message}\n`)
  }
  const error = (message) => {
    failures += 1
    process.stdout.write(`FAIL  ${message}\n`)
  }

  const primary = matrix.primaryCheckout
  if (existsSync(join(primary, 'package.json'))) {
    const state = checkoutState(primary)
    pass(`checkout principal: ${state.describe} @ ${state.head.slice(0, 12)} (status ${state.statusCount} entrada(s), bin.js ${state.hasBin ? `${state.binSize}B` : 'ausente'})`)
    if (state.describe !== 'dsh-v0.2.3-alpha.3' && state.describe.startsWith('dsh-v')) warn(`principal não está em dsh-v0.2.3-alpha.3 (está em ${state.describe}); a tag do principal é servida por ele`)
    if (!state.hasBin) error('checkout principal sem apps/cli/lib/bin.js (alpha.3 precisa do build existente; não buildamos o principal — G5)')
  } else {
    error(`checkout principal do DSH ausente: ${primary}`)
  }

  const external = freeGib('/Volumes/Ext2TB')
  const internal = freeGib('/System/Volumes/Data')
  if (external === undefined) error('não foi possível ler o espaço do HD externo (/Volumes/Ext2TB)')
  else if (external < EXTERNAL_MIN_GIB) error(`HD externo com ${external} GiB livres (< ${EXTERNAL_MIN_GIB} GiB; HITL exige ≥ ${EXTERNAL_MIN_GIB})`)
  else pass(`HD externo: ${external} GiB livres (≥ ${EXTERNAL_MIN_GIB})`)
  if (internal === undefined) warn('não foi possível ler o espaço do disco interno')
  else if (internal < INTERNAL_MIN_GIB) error(`disco interno com ${internal} GiB livres (< ${INTERNAL_MIN_GIB} GiB; portão G9)`)
  else pass(`disco interno: ${internal} GiB livres (≥ ${INTERNAL_MIN_GIB})`)

  const vms = virtualMachines()
  if (vms.length > 0) error(`VM rodando (${vms.length}): pare antes do build (um build por vez, ~8 GiB)`)
  else pass('nenhuma VM (qemu/limactl/colima) rodando')

  for (const entry of matrix.tags) {
    const parts = []
    const out = gitOptional(['-C', primary, 'rev-parse', `${entry.tag}^{commit}`])
    if (out === undefined) parts.push('ref ausente (git fetch --tags origin)')
    else if (out.trim() !== entry.commit) parts.push(`commit ${out.trim()} != ${entry.commit} (tag movida: PARE)`)
    if (parts.length === 0) pass(`tag ${entry.tag}: ${entry.version} @ ${entry.commit.slice(0, 12)}`)
    else error(`tag ${entry.tag}: ${parts.join('; ')}`)
  }

  const paths = statePaths(matrix)
  try {
    mkdirSync(paths.root, { recursive: true })
    writeFileSync(join(paths.root, '.preflight-write-probe'), `${nowIso()}\n`)
    rmSync(join(paths.root, '.preflight-write-probe'))
  } catch (probeError) {
    error(`stateRoot não é gravável (${paths.root}): ${probeError.message}`)
  }
  const worktreeParent = matrix.worktreeRoot
  try {
    mkdirSync(worktreeParent, { recursive: true })
    pass(`worktreeRoot: ${worktreeParent}`)
  } catch (mkdirError) {
    error(`worktreeRoot não é gravável (${worktreeParent}): ${mkdirError.message}`)
  }
  process.stdout.write(`preflight: FAIL=${failures} WARN=${warnings}\n`)
  return failures === 0 ? 0 : 1
}

// ---------------------------------------------------------------------------
// trava de execução única
// ---------------------------------------------------------------------------

/** Toma a trava (`mkdir` atômico); devolve o caminho para liberar. */
function acquireLock(matrix) {
  const paths = statePaths(matrix)
  mkdirSync(paths.root, { recursive: true })
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      mkdirSync(paths.lock)
      writeFileSync(join(paths.lock, 'pid'), `${process.pid}\n`)
      return paths.lock
    } catch (lockError) {
      if (lockError.code !== 'EEXIST') fail(`não foi possível criar a trava ${paths.lock}: ${lockError.message}`, 'verifique o HD externo')
      const existing = existsSync(join(paths.lock, 'pid')) ? Number(readFileSync(join(paths.lock, 'pid'), 'utf8').trim()) : NaN
      let alive = false
      if (Number.isFinite(existing)) {
        try {
          process.kill(existing, 0)
          alive = existing !== process.pid
        } catch { alive = false }
      }
      if (alive) fail(`outra execução da matriz está em andamento (pid ${existing})`, `aguarde; se estiver travada, remova ${paths.lock}`)
      rmSync(paths.lock, { recursive: true, force: true })
    }
  }
  fail(`não foi possível tomar a trava ${paths.lock}`, 'remova a trava manualmente se não houver execução')
}

/** Libera a trava (só se for nossa). */
function releaseLock(lock) {
  try {
    rmSync(lock, { recursive: true, force: true })
  } catch { /* melhor esforço: a trava é recriada na próxima execução */ }
}

// ---------------------------------------------------------------------------
// builds e suítes
// ---------------------------------------------------------------------------

/** Garante o build da tag (um por vez), via `build.mjs` em processo filho. */
function ensureBuilt(matrix, entry, options, runStamp) {
  if (options.noBuild) {
    const state = readBuildState(matrix, entry.tag)
    if (state === undefined) fail(`${entry.tag}: --no-build sem estado de build (${join(statePaths(matrix).builds, `${entry.tag}.json`)})`, 'rode sem --no-build uma vez')
    const bin = join(entry.checkoutPath ?? join(matrix.worktreeRoot, entry.tag), 'apps', 'cli', 'lib', 'bin.js')
    process.stdout.write(`build ${entry.tag}: --no-build; usando estado de ${state.mode} (${state.finishedAt ?? 'sem data'})\n`)
    return { ok: true, output: `--no-build: ${state.mode}` }
  }
  const args = [join(REPO_ROOT, 'scripts', 'compat', 'build.mjs'), '--tag', entry.tag]
  if (options.rebuild) args.push('--rebuild')
  process.stdout.write(`build ${entry.tag}: iniciando (um build por vez; log em ${TMP_ROOT})\n`)
  const result = run(process.execPath, args, {
    cwd: REPO_ROOT,
    env: { TMPDIR: TMP_ROOT, BTW_COMPAT_TMP: TMP_ROOT },
    timeoutMs: 6 * 60 * 60 * 1000,
  })
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  process.stdout.write(`${redact(output).trim()}\n`)
  return { ok: result.status === 0, output }
}

/**
 * Caminho do checkout de cada tag SELECIONADA (principal para alpha.3; worktree
 * para as demais). Tags fora do `run` (ex.: alpha.1, required:false) não ganham
 * worktree — só são materializadas quando pedidas com `--tags`.
 */
function resolveCheckouts(matrix, tags) {
  for (const tag of tags) {
    const entry = tagEntry(matrix, tag)
    try {
      const worktree = ensureWorktree(matrix, entry.tag)
      entry.checkoutPath = worktree.path
    } catch (worktreeError) {
      entry.checkoutPath = join(matrix.worktreeRoot, entry.tag)
      process.stderr.write(`worktree ${entry.tag}: ${worktreeError.message}\n`)
    }
  }
}

/** Roda as suítes de uma tag em processo filho e devolve o resultado gravado. */
function runSuites(matrix, entry, runStamp) {
  const suitesPath = join(REPO_ROOT, 'scripts', 'compat', 'suites.mjs')
  process.stdout.write(`suítes ${entry.tag}: S1–S5 (resultado em ${join(statePaths(matrix).results, `${entry.tag}.json`)})\n`)
  const result = run(process.execPath, [suitesPath, '--tag', entry.tag, '--stamp', runStamp], {
    cwd: REPO_ROOT,
    env: { TMPDIR: TMP_ROOT, BTW_COMPAT_TMP: TMP_ROOT },
    timeoutMs: 3 * 60 * 60 * 1000,
  })
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  process.stdout.write(`${redact(output).trim()}\n`)
  return readResult(matrix, entry.tag)
}

// ---------------------------------------------------------------------------
// relatório
// ---------------------------------------------------------------------------

/** Glifo de uma suíte no relatório. */
function glyph(status) {
  switch (status) {
    case 'pass': return '✅'
    case 'fail': return '❌'
    case 'skip': return '➖'
    case 'blocked': return '⛔'
    default: return '—'
  }
}

/** Veredito declarado na matriz (não é o resultado da rodada). */
function verdict(entry) {
  if (entry.supported === null || entry.clientSupported === null) return '⏳ pendente'
  if (entry.supported === false) return '❌ não suportada'
  if (entry.clientSupported === true) return '✅ suportada'
  return '🟡 **Host-only**'
}

/** Ressalvas curtas para a tabela (uma linha, sem `|`). */
function caveats(entry, result) {
  const parts = []
  const s4 = result?.suites?.S4
  if (entry.supported === false) {
    const hostGreen = HOST_SUITES.every((name) => result?.suites?.[name]?.status === 'pass')
    if (hostGreen) parts.push('Host S1–S4 ✔; fora do range (exceção npm latest: cliente React 18)')
  }
  if (s4 !== undefined && s4.route !== undefined && s4.route !== 'direct') {
    parts.push(`boot: ${s4.route}${s4.degraded === true ? ' (degradação)' : ''}`)
  }
  if (entry.clientSupported === false) parts.push(result?.clientCause ?? 'cliente Web incompatível')
  return parts.length === 0 ? '—' : parts.join('; ').replace(/\|/gu, '/')
}

/** Tabela markdown tag × S1–S5 × veredito (para o stdout e para os docs). */
function matrixTable(matrix) {
  const header = '| Tag | Versão | Canal | Node | S1 range | S2 contrato | S3 runtime | S4 boot | S5 cliente | Veredito | Ressalvas |'
  const separator = '|---|---|---|---|---|---|---|---|---|---|---|'
  const rows = matrix.tags.map((entry) => {
    const result = readResult(matrix, entry.tag)
    const suites = [result?.suites?.S1, result?.suites?.S2, result?.suites?.S3, result?.suites?.S4, result?.suites?.S5]
    return `| \`${entry.tag}\` | ${entry.version} | ${entry.channel} | ${entry.node.replace(/\|/gu, '\\|')} | ${suites.map((suite) => glyph(suite?.status)).join(' | ')} | ${verdict(entry)} | ${caveats(entry, result)} |`
  })
  return [header, separator, ...rows].join('\n')
}

/** Atualiza o bloco `<!-- compat:matrix:start -->…<!-- compat:matrix:end -->` dos docs. */
function updateDocsBlock(matrix, runStamp) {
  if (!existsSync(DOCS)) {
    process.stderr.write(`aviso: ${DOCS} ausente; bloco medido não atualizado\n`)
    return { updated: false, reason: 'docs/COMPATIBILITY.md ausente' }
  }
  const text = readFileSync(DOCS, 'utf8')
  const start = text.indexOf(MATRIX_START)
  const end = text.indexOf(MATRIX_END)
  if (start === -1 || end === -1 || end < start) {
    process.stderr.write(`aviso: marcadores ${MATRIX_START}/${MATRIX_END} ausentes; docs não atualizado\n`)
    return { updated: false, reason: 'marcadores ausentes' }
  }
  const block = [
    MATRIX_START,
    `<!-- gerado por \`node scripts/compat/test-compat.mjs run\` em ${nowIso()} (carimbo ${runStamp}); NÃO edite à mão -->`,
    '',
    matrixTable(matrix),
    '',
    MATRIX_END,
  ].join('\n')
  writeFileSync(DOCS, `${text.slice(0, start)}${block}${text.slice(end + MATRIX_END.length)}`)
  return { updated: true, path: DOCS }
}

/** Imprime a tabela tag × S1–S5 no stdout. */
function printTable(matrix) {
  process.stdout.write('\n')
  for (const line of matrixTable(matrix).split('\n')) process.stdout.write(`${line}\n`)
  process.stdout.write('\n')
}

// ---------------------------------------------------------------------------
// run
// ---------------------------------------------------------------------------

function runCommand(matrix, options) {
  const runStamp = stamp()
  const preflightCode = preflight(matrix)
  if (preflightCode !== 0) fail('pré-voo falhou', 'corrija os FAILs acima antes de rodar a matriz (nada foi executado)')

  const lock = acquireLock(matrix)
  const startedAt = nowIso()
  const errors = []
  const paths = statePaths(matrix)
  mkdirSync(paths.root, { recursive: true })
  mkdirSync(paths.results, { recursive: true })

  try {
    const tags = options.tags ?? matrix.tags.filter((entry) => entry.required === true).map((entry) => entry.tag)
    for (const tag of tags) tagEntry(matrix, tag)
    resolveCheckouts(matrix, tags)

    // Prova de "principal intacto": estado ANTES de qualquer build/teste.
    const before = checkoutState(matrix.primaryCheckout)
    process.stdout.write(`\nprincipal: HEAD=${before.head} status=${before.statusCount} bin.js=${before.binSize ?? 'ausente'}B mtime=${before.binMtimeMs ?? 'n/a'}\n\n`)

    // Builds: UM POR VEZ, na ordem da matriz (alpha.3 primeiro se for o principal).
    for (const tag of tags) {
      const entry = tagEntry(matrix, tag)
      const build = ensureBuilt(matrix, entry, options, runStamp)
      if (!build.ok) {
        errors.push(`build ${entry.tag} falhou (ambiente; veja o log em ${TMP_ROOT})`)
        entry.buildBlocked = true
      }
    }
    const blocked = matrix.tags.filter((entry) => entry.buildBlocked === true)
    for (const entry of blocked) {
      process.stderr.write(`build ${entry.tag}: BLOQUEADO — suítes não rodam sem build (falha de ambiente, não de compatibilidade)\n`)
    }

    // Suítes por tag (S1–S5).
    for (const tag of tags) {
      const entry = tagEntry(matrix, tag)
      if (entry.buildBlocked === true) continue
      if (!existsSync(join(entry.checkoutPath ?? '', 'apps', 'cli', 'lib', 'bin.js'))) {
        errors.push(`${entry.tag}: checkout sem bin.js após o build`)
        continue
      }
      runSuites(matrix, entry, runStamp)
    }

    // K7 + tabela.
    const k7 = run(process.execPath, [join(REPO_ROOT, 'scripts', 'compat', 'k7.mjs')], {
      cwd: REPO_ROOT,
      env: { TMPDIR: TMP_ROOT },
      timeoutMs: 120_000,
    })
    const k7Output = `${k7.stdout ?? ''}${k7.stderr ?? ''}`.trim()
    if (k7Output.length > 0) process.stdout.write(`\n${redact(k7Output)}\n`)
    printTable(matrix)

    // Prova de "principal intacto" DEPOIS.
    const after = checkoutState(matrix.primaryCheckout)
    const intact = before.head === after.head && before.statusCount === after.statusCount
      && before.binMtimeMs === after.binMtimeMs && before.binSize === after.binSize
    process.stdout.write(`principal depois: HEAD=${after.head} status=${after.statusCount} bin.js=${after.binSize ?? 'ausente'}B mtime=${after.binMtimeMs ?? 'n/a'}\n`)
    if (intact) process.stdout.write('principal intacto: PASS (HEAD/status/bin.js idênticos antes×depois)\n')
    else {
      process.stdout.write('principal intacto: FAIL (o checkout principal mudou)\n')
      errors.push('checkout principal do DSH foi modificado (HEAD/status/bin.js)')
    }

    // Veredito por tag × estado declarado.
    for (const tag of tags) {
      const entry = tagEntry(matrix, tag)
      const result = readResult(matrix, entry.tag)
      if (result === undefined) {
        if (entry.buildBlocked === true) { errors.push(`${entry.tag}: sem resultado (build bloqueado)`); continue }
        if (entry.supported === null || entry.clientSupported === null) continue // decisão pendente ⇒ exit 2
        errors.push(`${entry.tag}: sem resultado em ${join(paths.results, `${entry.tag}.json`)}`)
        continue
      }
      if (entry.supported === true) {
        const failing = HOST_SUITES.filter((name) => result.suites?.[name]?.status !== 'pass')
        if (failing.length > 0) errors.push(`${entry.tag}: Host ${failing.join('/')} ✘ (tag declarada suportada)`)
      }
      if (entry.clientSupported === true && result.suites?.S5?.status !== 'pass') {
        errors.push(`${entry.tag}: S5 cliente ✘ (tag declarada com cliente)`)
      }
    }

    // Documentação (bloco gerado) + resumo.
    const docs = updateDocsBlock(matrix, runStamp)
    const pending = matrix.tags.filter((entry) => tags.includes(entry.tag) && (entry.supported === null || entry.clientSupported === null))
    const summary = {
      schema: 1,
      runStamp,
      startedAt,
      finishedAt: nowIso(),
      tags,
      principal: { before, after, intact },
      docs,
      k7: k7Output,
      pending: pending.map((entry) => entry.tag),
      errors,
    }
    writeJson(join(paths.results, 'summary.json'), summary)

    // Limpeza opcional dos homes/runs de tags verdes (evidência de falha fica).
    if (!options.keep) {
      for (const tag of tags) {
        const result = readResult(matrix, tag)
        const green = result !== undefined && Object.values(result.suites ?? {}).every((suite) => suite.status === 'pass' || suite.status === 'skip')
        if (!green) continue
        const dir = join(paths.runs, tag)
        if (existsSync(dir)) {
          rmSync(dir, { recursive: true, force: true })
          process.stdout.write(`limpeza: runs/${tag} removido (--keep mantém)\n`)
        }
      }
    }

    process.stdout.write(`test:compat: carimbo ${runStamp}\n`)
    if (pending.length > 0) {
      process.stdout.write(`test:compat: DECISÃO PENDENTE em matrix.json para: ${pending.map((entry) => entry.tag).join(', ')} (supported/clientSupported null)\n`)
      process.stdout.write('test:compat: exit 2 (rode de novo depois de gravar a decisão do passo 9)\n')
      return 2
    }
    if (errors.length > 0) {
      for (const message of errors) process.stderr.write(`test:compat: ERRO — ${message}\n`)
      process.stdout.write('test:compat: exit 1\n')
      return 1
    }
    process.stdout.write('test:compat: exit 0 (tags supported/clientSupported verdes; demais falhas são evidência)\n')
    return 0
  } finally {
    releaseLock(lock)
  }
}

// ---------------------------------------------------------------------------

try {
  const argv = normalizeArgv(process.argv.slice(2))
  const [command, ...rest] = argv
  if (command === 'preflight') {
    const matrix = loadMatrix()
    process.exitCode = preflight(matrix)
  } else if (command === 'run') {
    const matrix = loadMatrix()
    process.exitCode = runCommand(matrix, parseRunArgs(rest))
  } else if (command === '-h' || command === '--help' || command === undefined) {
    usage()
    process.exitCode = 2
  } else {
    fail(`subcomando desconhecido: ${command}`, 'use run ou preflight (veja --help)')
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
}
