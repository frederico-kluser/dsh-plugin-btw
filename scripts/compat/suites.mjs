#!/usr/bin/env node
/**
 * scripts/compat/suites.mjs — roda S1–S5 numa tag do DSH e grava o resultado.
 *
 *   node scripts/compat/suites.mjs --tag <tag> [--suites S1,S2,S3,S4,S5] [--stamp <carimbo>]
 *
 * Por tag, com `DSH_CHECKOUT=<checkout>` e `BTW_COMPAT_TAG=<tag>`:
 *   S1 range     node --test test/compat/host-compatibility-range.test.ts
 *   S2 contrato  node --test --test-concurrency=1 test/contract/** (T3 fonte)
 *   S3 dsh       node --test test/dsh/** (runtime T4; T5 replay quando existir)
 *   S4 smoke-boot — pacote EMPACOTADO (`pnpm pack`) em DSH_HOME descartável:
 *                  `plugin add link:`, `--dump-config`, tarefa headless com o
 *                  LLM falso e a variante de degradação (`allow-version`/cópia
 *                  sem `engines.dsh`) quando o engines recusa a tag;
 *   S5 smoke-web — o MESMO pacote no perfil web, servidor efêmero
 *                  (`scripts/e2e/with-server.sh`) + `scripts/compat/web-smoke.mjs`.
 *
 * Grava `<stateRoot>/results/<tag>.json` (sem segredos) e o TAP bruto em
 * `<stateRoot>/logs/<tag>/<suite>.tap`. O exit é 0 quando as suítes rodaram
 * (o veredito é do `test-compat.mjs`); 1 em erro interno.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  REPO_ROOT, TMP_ROOT, checkoutForTag, clip, linkPackedDependencies, loadMatrix, nowIso, packPlugin, parseTap,
  readJson, readResult, redact, run, statePaths, stamp, tagEntry, writeJson,
} from './lib.mjs'

/** Ordem e tempo-limite (ms) de cada suíte. */
const SUITES = ['S1', 'S2', 'S3', 'S4', 'S5']
const TIMEOUTS = { S1: 300_000, S2: 1_200_000, S3: 2_700_000, S4: 900_000, S5: 600_000 }
/** Marcador final aceito do web-smoke. */
const WEB_MARKERS = ['WEB_SMOKE=PASS', 'WEB_SMOKE=INACTIVE', 'WEB_SMOKE=FAIL']

function parseArgs(argv) {
  const options = { tag: undefined, suites: SUITES, stamp: stamp() }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--tag') options.tag = argv[++index]
    else if (argument.startsWith('--tag=')) options.tag = argument.slice('--tag='.length)
    else if (argument === '--suites') options.suites = argv[++index].split(',').map((name) => name.trim().toUpperCase()).filter(Boolean)
    else if (argument.startsWith('--suites=')) options.suites = argument.slice('--suites='.length).split(',').map((name) => name.trim().toUpperCase()).filter(Boolean)
    else if (argument === '--stamp') options.stamp = argv[++index]
    else if (argument.startsWith('--stamp=')) options.stamp = argument.slice('--stamp='.length)
    else if (argument === '-h' || argument === '--help') {
      process.stdout.write('uso: node scripts/compat/suites.mjs --tag <tag> [--suites S1,S2,S3,S4,S5] [--stamp <carimbo>]\n')
      process.exit(0)
    } else {
      process.stderr.write(`Erro: argumento desconhecido: ${argument} — Solução: use --tag/--suites/--stamp (veja --help)\n`)
      process.exit(2)
    }
  }
  if (options.tag === undefined) {
    process.stderr.write('Erro: faltou --tag — Solução: use --tag <tag> (veja scripts/compat/matrix.json)\n')
    process.exit(2)
  }
  for (const suite of options.suites) {
    if (!SUITES.includes(suite)) {
      process.stderr.write(`Erro: suíte desconhecida '${suite}' — Solução: use ${SUITES.join(', ')}\n`)
      process.exit(2)
    }
  }
  return options
}

/** Ambiente comum das suítes (o checkout SOB TESTE em todas as variáveis). */
function baseEnv(context) {
  return {
    DSH_CHECKOUT: context.checkout,
    DSH_CONTRACT_CHECKOUT: context.checkout,
    BTW_COMPAT_TAG: context.entry.tag,
    TMPDIR: TMP_ROOT,
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
  }
}

/** Caminho do CLI buildado do tag. */
function dshBin(context) {
  return join(context.checkout, 'apps', 'cli', 'lib', 'bin.js')
}

/** Roda o CLI do checkout com o Node atual. */
function runDsh(context, args, options = {}) {
  return run(process.execPath, [dshBin(context), ...args], {
    cwd: options.cwd ?? context.repoRoot,
    env: { ...baseEnv(context), ...(options.env ?? {}) },
    timeoutMs: options.timeoutMs ?? 180_000,
  })
}

/** Salva a saída bruta (TAP/stdout) como evidência, limitada a 8 MiB. */
function saveLog(context, suite, text) {
  const dir = join(statePaths(context.matrix).root, 'logs', context.entry.tag)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${suite}.tap`)
  writeFileSync(path, text.slice(0, 8 * 1024 * 1024))
  return path
}

/** Suíte baseada em `node --test` (S1–S3). */
function runNodeTest(context, suite, args, extraEnv) {
  const started = Date.now()
  const result = run(process.execPath, args, {
    cwd: context.repoRoot,
    env: { ...baseEnv(context), ...extraEnv },
    timeoutMs: TIMEOUTS[suite],
  })
  const durationMs = Date.now() - started
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  const log = saveLog(context, suite, output)
  const counts = parseTap(result.stdout, result.stderr)
  const timedOut = result.error !== undefined && result.error.code === 'ETIMEDOUT'
  let status
  let note
  if (timedOut) {
    status = 'fail'
    note = `timeout após ${TIMEOUTS[suite]} ms`
  } else if (result.status === 0) {
    status = 'pass'
    note = `tests=${counts.tests ?? '?'} pass=${counts.pass ?? '?'} fail=${counts.fail ?? 0} skipped=${counts.skipped ?? 0}`
  } else {
    status = 'fail'
    const failedLines = output.split('\n').filter((line) => /^(not ok|# fail|\s*error:)/u.test(line)).slice(0, 6)
    note = `exit=${result.status}; ${counts.tests ?? '?'} testes, ${counts.fail ?? '?'} falhas; TAP em ${log}`
    if (failedLines.length > 0) note += `; primeiro: ${clip(failedLines[0], 200)}`
  }
  return { status, counts, durationMs, note, log }
}

/** Empacota o plugin uma única vez por execução e liga os módulos ao checkout do tag. */
function packageFor(context) {
  if (context.pkg === undefined) {
    context.pkg = packPlugin(context.matrix, { stamp: context.stamp, env: { TMPDIR: TMP_ROOT } })
    context.pkg.links = linkPackedDependencies(context.pkg.packageDir, context.checkout)
  }
  return context.pkg
}

/**
 * Instala o pacote empacotado num perfil, com a rota de degradação do passo 5(d):
 * `direct` → aceito; `allow-version` → o engines recusou e o comando impresso
 * pela CLI foi executado; `no-engines-copy` → a CLI não imprimiu um comando
 * utilizável e repetimos com uma cópia do pacote SEM `engines.dsh`.
 */
function attemptInstall(context, profile, packageDir, home) {
  // DSH_HOME SEMPRE explícito: sem ele o CLI instalaria no perfil REAL do
  // operador (~/.dsh) — o home descartável é o único alvo válido (G2/G7).
  const profileEnv = { DSH_HOME: home }
  const add = () => runDsh(context, ['plugin', '--profile', profile, 'add', `link:${packageDir}`], { env: profileEnv, timeoutMs: 600_000 })
  let result = add()
  let transcript = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  if (result.status === 0) return { installed: true, route: 'direct', degraded: false, transcript: clip(redact(transcript)) }

  const refusal = /allow-version\s+(\S+)\s+--dsh-version\s+(\S+)/u.exec(transcript)
  if (refusal !== null) {
    const allow = runDsh(context, ['plugin', '--profile', profile, 'allow-version', refusal[1], '--dsh-version', refusal[2], '--accept-risk'], { env: profileEnv, timeoutMs: 120_000 })
    transcript += `\n[allow-version saiu com ${allow.status}]\n${allow.stdout ?? ''}\n${allow.stderr ?? ''}`
    result = add()
    transcript += `\n[retry add saiu com ${result.status}]\n${result.stdout ?? ''}\n${result.stderr ?? ''}`
    if (result.status === 0) {
      return {
        installed: true, route: 'allow-version', degraded: true, exemption: { package: refusal[1], dshVersion: refusal[2] }, transcript: clip(redact(transcript)),
      }
    }
  }

  // Fallback registrado: cópia do pacote sem engines.dsh (a CLI do tag pode não
  // imprimir o comando de allow-version em versões mais antigas).
  const copyDir = `${packageDir}-noengines-${profile}`
  if (!existsSync(copyDir)) cpSync(packageDir, copyDir, { recursive: true })
  const manifestPath = join(copyDir, 'package.json')
  const manifest = readJson(manifestPath)
  if (manifest.engines !== undefined && typeof manifest.engines === 'object' && Object.hasOwn(manifest.engines, 'dsh')) {
    delete manifest.engines.dsh
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  }
  result = runDsh(context, ['plugin', '--profile', profile, 'add', `link:${copyDir}`], { env: profileEnv, timeoutMs: 600_000 })
  transcript += `\n[cópia sem engines saiu com ${result.status}]\n${result.stdout ?? ''}\n${result.stderr ?? ''}`
  if (result.status === 0) return { installed: true, route: 'no-engines-copy', degraded: true, transcript: clip(redact(transcript)) }
  return { installed: false, route: 'refused-by-engines', degraded: false, transcript: clip(redact(transcript)) }
}

/** Diretório da execução (home descartável + repo de brinquedo) da tag. */
function runDir(context) {
  return join(statePaths(context.matrix).runs, context.entry.tag, context.stamp)
}

/** Prepara/reaproveita o DSH_HOME isolado (perfis web/headless + e2e-mock). */
function ensureIsolatedHome(context, dir) {
  mkdirSync(dir, { recursive: true })
  const result = run('bash', [join(context.repoRoot, 'scripts', 'e2e', 'setup-isolated-home.sh'), '--no-plugin'], {
    cwd: context.repoRoot,
    env: { ...baseEnv(context), E2E_ROOT: dir, E2E_LLM: 'mock' },
    timeoutMs: 900_000,
  })
  return { ok: result.status === 0, note: clip(redact(`${result.stdout ?? ''}\n${result.stderr ?? ''}`)), status: result.status }
}

/** Lê o log do LLM falso (contagem de pedidos, sem conteúdo de prompt). */
function mockRequestCount(path) {
  if (!existsSync(path)) return 0
  return readFileSync(path, 'utf8').split('\n').filter((line) => {
    if (line.trim() === '') return false
    try {
      return JSON.parse(line)?.event === 'request'
    } catch {
      return false
    }
  }).length
}

/** S4 — smoke de boot headless com o pacote empacotado (Host). */
function runS4(context) {
  const started = Date.now()
  const dir = runDir(context)
  const home = join(dir, 'home')
  const ws = join(dir, 'ws')
  const checks = []
  const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 400) })

  const setup = ensureIsolatedHome(context, dir)
  if (!setup.ok) {
    return {
      status: 'blocked',
      counts: { checks: 1, pass: 0 },
      durationMs: Date.now() - started,
      note: `home isolado falhou (ambiente/infra do teste, não veredito de compat): ${setup.note}`,
      checks: [{ name: 'isolated-home', ok: false, detail: setup.note }],
    }
  }
  check('isolated-home', true, `home=${home}`)

  const pkg = packageFor(context)
  const install = attemptInstall(context, 'headless', pkg.packageDir, home)
  check('install', install.installed, `route=${install.route}`)
  if (!install.installed) {
    return {
      status: 'fail',
      counts: { checks: checks.length, pass: checks.filter((item) => item.ok).length },
      durationMs: Date.now() - started,
      note: `plugin add recusado (${install.route}): ${clip(install.transcript, 300)}`,
      checks,
      route: install.route,
      degraded: false,
    }
  }

  const dump = runDsh(context, ['--profile', 'headless', '--dump-config'], { cwd: dir, env: { DSH_HOME: home }, timeoutMs: 180_000 })
  const dumpText = `${dump.stdout ?? ''}\n${dump.stderr ?? ''}`
  check('dump-config', dump.status === 0 && dumpText.includes('dsh-btw-sidecar'), `exit=${dump.status} plugin=${dumpText.includes('dsh-btw-sidecar')}`)

  const mockLog = join(dir, 'mock-requests.jsonl')
  writeFileSync(mockLog, '')
  const headless = runDsh(context, ['--profile', 'headless', '--json', 'E2E hello'], {
    cwd: ws,
    env: { DSH_HOME: home, E2E_MOCK_LOG: mockLog },
    timeoutMs: 300_000,
  })
  const output = `${headless.stdout ?? ''}\n${headless.stderr ?? ''}`
  saveLog(context, 'S4', output)
  check('headless-exit', headless.status === 0, `exit=${headless.status}`)
  let finalEvent = false
  for (const line of (headless.stdout ?? '').split('\n')) {
    if (line.trim() === '') continue
    try {
      if (JSON.parse(line)?.type === 'final') finalEvent = true
    } catch { /* linha não-JSON do log */ }
  }
  check('headless-final-event', finalEvent, `evento final=${finalEvent}`)
  check('no-plugin-failure', !/\[plugin\][^\n]*fail/iu.test(output) && !/failed to (?:load|activate)/iu.test(output), 'sem [plugin] … failed')
  const diagnostics = output.split('\n').filter((line) => /\[dsh-btw\]/u.test(line))
  const shortDiagnostics = diagnostics.length <= 2 && !diagnostics.some((line) => /\bat\s+\S+:\d+/u.test(line))
  check('diagnostics-short', shortDiagnostics, `linhas [dsh-btw]=${diagnostics.length}`)

  const passed = checks.filter((item) => item.ok).length
  const status = passed === checks.length ? 'pass' : 'fail'
  const requests = mockRequestCount(mockLog)
  const note = [
    `route=${install.route}${install.degraded ? ' (degradação)' : ''}`,
    `headless exit=${headless.status}`,
    `final=${finalEvent}`,
    `[dsh-btw]=${diagnostics.length}`,
    `mock requests=${requests}`,
  ].join('; ')
  return {
    status,
    counts: { checks: checks.length, pass: passed },
    durationMs: Date.now() - started,
    note,
    checks,
    route: install.route,
    degraded: install.degraded,
    exemption: install.exemption ?? null,
    home,
  }
}

/** Fatos do eixo cliente do tag (evidência arquivo:linha para Host-only). */
function clientFacts(checkout) {
  const facts = { react: null, uiSlotsClient: null, evidence: [] }
  try {
    const web = readJson(join(checkout, 'packages', 'client', 'web', 'package.json'))
    const deps = { ...(web.dependencies ?? {}), ...(web.devDependencies ?? {}), ...(web.peerDependencies ?? {}) }
    facts.react = deps.react ?? null
    facts.evidence.push(`packages/client/web/package.json: react=${facts.react ?? 'ausente'}`)
  } catch (error) {
    facts.evidence.push(`packages/client/web/package.json ilegível: ${error.message}`)
  }
  try {
    const slots = readJson(join(checkout, 'packages', 'client', 'ui-slots', 'package.json'))
    facts.uiSlotsClient = typeof slots.dsh === 'object' && slots.dsh !== null && typeof slots.dsh.client === 'object'
    facts.evidence.push(`packages/client/ui-slots/package.json: dsh.client ${facts.uiSlotsClient ? 'presente' : 'ausente'}`)
  } catch (error) {
    facts.uiSlotsClient = false
    facts.evidence.push(`packages/client/ui-slots/package.json ilegível: ${error.message}`)
  }
  try {
    const platform = readFileSync(join(checkout, 'packages', 'client', 'web', 'src', 'platform.ts'), 'utf8')
    const match = /PLATFORM_MODULES[^=]*=\s*\[([\s\S]*?)\]\s*as const/u.exec(platform)
    facts.platformModules = match === null ? [] : [...match[1].matchAll(/['"]([^'"]+)['"]/gu)].map((item) => item[1])
    facts.evidence.push(`packages/client/web/src/platform.ts: ${facts.platformModules.length} módulos de plataforma`)
  } catch (error) {
    facts.evidence.push(`platform.ts ilegível: ${error.message}`)
  }
  return facts
}

/** S5 — smoke de boot Web com o mesmo pacote empacotado (Cliente). */
function runS5(context) {
  const started = Date.now()
  const dir = runDir(context)
  const home = join(dir, 'home')
  const setup = ensureIsolatedHome(context, dir)
  if (!setup.ok) {
    return {
      status: 'blocked',
      counts: { checks: 1, pass: 0 },
      durationMs: Date.now() - started,
      note: `home isolado falhou (ambiente/infra do teste): ${setup.note}`,
    }
  }
  const pkg = packageFor(context)
  const install = attemptInstall(context, 'web', pkg.packageDir, home)
  if (!install.installed) {
    return {
      status: 'fail',
      counts: { checks: 1, pass: 0 },
      durationMs: Date.now() - started,
      note: `plugin add (perfil web) recusado (${install.route}): ${clip(install.transcript, 300)}`,
      route: install.route,
      degraded: false,
    }
  }
  const result = run('bash', [
    join(context.repoRoot, 'scripts', 'e2e', 'with-server.sh'),
    process.execPath,
    join(context.repoRoot, 'scripts', 'compat', 'web-smoke.mjs'),
  ], {
    cwd: context.repoRoot,
    env: {
      ...baseEnv(context),
      E2E_ROOT: dir,
      DSH_HOME: home,
      BTW_COMPAT_VERSION: context.entry.version,
      BTW_COMPAT_EXPECT_DEGRADED: install.degraded ? '1' : '0',
    },
    timeoutMs: TIMEOUTS.S5,
  })
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  saveLog(context, 'S5', output)
  const marker = WEB_MARKERS.find((candidate) => output.includes(candidate)) ?? 'WEB_SMOKE=FAIL'
  const status = result.status === 0 && marker !== 'WEB_SMOKE=FAIL' ? 'pass' : 'fail'
  const lines = output.split('\n').filter((line) => line.startsWith('web-smoke:')).slice(-6)
  return {
    status,
    counts: { checks: 1, pass: status === 'pass' ? 1 : 0 },
    durationMs: Date.now() - started,
    note: `${marker}; route=${install.route}${install.degraded ? ' (degradação)' : ''}${lines.length === 0 ? '' : `; ${clip(lines.join(' | '), 400)}`}`,
    route: install.route,
    degraded: install.degraded,
    marker,
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  const matrix = loadMatrix()
  const entry = tagEntry(matrix, options.tag)
  const checkout = checkoutForTag(matrix, entry.tag)
  const context = {
    matrix,
    entry,
    checkout,
    stamp: options.stamp,
    repoRoot: REPO_ROOT,
    pkg: undefined,
  }
  const startedAt = nowIso()
  const previous = readResult(matrix, entry.tag)
  const result = {
    schema: 1,
    tag: entry.tag,
    version: entry.version,
    commit: entry.commit,
    checkout,
    node: process.version,
    nodePath: process.execPath,
    startedAt,
    suites: previous?.suites ?? {},
  }

  const binExists = existsSync(join(checkout, 'apps', 'cli', 'lib', 'bin.js'))
  if (!binExists) {
    for (const suite of options.suites) {
      result.suites[suite] = {
        status: 'blocked',
        counts: {},
        durationMs: 0,
        note: `checkout do tag sem apps/cli/lib/bin.js (${checkout}) — rode node scripts/compat/build.mjs --tag ${entry.tag}`,
      }
    }
  } else {
    for (const suite of options.suites) {
      let outcome
      try {
        if (suite === 'S1') {
          outcome = runNodeTest(context, suite, ['--test', '--test-reporter=tap', 'test/compat/host-compatibility-range.test.ts'], { DSH_CONTRACT_REQUIRED: '1' })
        } else if (suite === 'S2') {
          outcome = runNodeTest(context, suite, ['--test', '--test-concurrency=1', '--test-reporter=tap', 'test/contract/**/*.test.ts'], {
            DSH_CONTRACT_REQUIRED: '1',
            // S1 é a prova da faixa declarada; S2 mede os SEAMS do tag (uma tag
            // fora do range ainda tem seams que precisam existir para o Host).
            DSH_CONTRACT_SKIP_RANGE: '1',
          })
        } else if (suite === 'S3') {
          outcome = runNodeTest(context, suite, ['--test', '--test-concurrency=1', '--test-timeout=180000', '--test-reporter=tap', 'test/dsh/**/*.test.ts'], {})
        } else if (suite === 'S4') {
          outcome = runS4(context)
        } else {
          outcome = runS5(context)
        }
      } catch (error) {
        outcome = { status: 'fail', counts: {}, durationMs: 0, note: `erro interno da suíte: ${error.message}` }
      }
      result.suites[suite] = outcome
      const counts = outcome.counts === undefined || Object.keys(outcome.counts).length === 0
        ? ''
        : ` (${Object.entries(outcome.counts).map(([key, value]) => `${key}=${value}`).join(' ')})`
      process.stdout.write(`suite ${suite} ${entry.tag}: ${outcome.status.toUpperCase()}${counts} ${outcome.durationMs}ms — ${clip(String(outcome.note ?? ''), 240)}\n`)
    }
  }

  // Fatos do eixo cliente + recomendação (a decisão é gravada em matrix.json no passo 9).
  if (options.suites.includes('S5')) {
    result.clientFacts = clientFacts(checkout)
    const s5 = result.suites.S5
    const reactMajor = result.clientFacts.react === null ? 0 : Number(String(result.clientFacts.react).replace(/^[^0-9]*/u, '').split('.')[0])
    const react19 = Number.isFinite(reactMajor) && reactMajor >= 19
    const structural = s5?.status === 'pass'
    result.clientSupportedRecommendation = structural && react19 && result.clientFacts.uiSlotsClient === true
    result.clientCause = result.clientSupportedRecommendation
      ? null
      : !structural
        ? String(s5?.note ?? 'S5 vermelho').slice(0, 300)
        : !react19
          ? `React ${result.clientFacts.react ?? 'desconhecido'} (<19) em packages/client/web/package.json`
          : 'ui-slots sem dsh.client em packages/client/ui-slots/package.json'
    process.stdout.write(`cliente ${entry.tag}: recomendação clientSupported=${result.clientSupportedRecommendation}${result.clientCause === null ? '' : ` (${result.clientCause})`}\n`)
  }

  result.finishedAt = nowIso()
  const path = join(statePaths(matrix).results, `${entry.tag}.json`)
  writeJson(join(statePaths(matrix).results, `${entry.tag}.json`), result)
  process.stdout.write(`suites: resultado em ${path} — ${SUITES.filter((suite) => result.suites[suite] !== undefined).map((suite) => `${suite}=${result.suites[suite].status}`).join(' ')}\n`)
  return 0
}

try {
  process.exitCode = main()
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
}
