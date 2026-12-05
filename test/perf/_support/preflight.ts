/**
 * Pré-voo das medições de desempenho (ROADMAP F5-05, PASSO 0).
 *
 * Antes de medir, o teste precisa provar que o ambiente permite medir:
 * `--expose-gc` disponível, checkout do DSH buildado acessível, **carga da
 * máquina ≤ 2,0** (limiar do ROADMAP) e nenhum `tsc`/`tsdown`/`vitest`/
 * `playwright` concorrente. Também coleta a fotografia do ambiente (hardware,
 * versões, commit do DSH e do plugin) que vai para o relatório.
 *
 * Regras do arquivo: leitura apenas (`os`, `ps`, `git`), nenhum timer, nenhuma
 * escrita no repositório. O ambiente mudou do Mac mini (8 núcleos) para o Acer
 * (32 núcleos) por decisão do titular registrada no F1-GATE; o limiar de 2,0 do
 * ROADMAP é mantido literalmente — `DSH_PERF_MAX_LOAD` só existe para o
 * desenvolvimento local e o relatório registra se foi usado.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { arch, cpus, loadavg, platform, release, tmpdir, totalmem } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Limiar literal do ROADMAP para a carga de 1 minuto. */
export const DEFAULT_MAX_LOAD = 2.0

/** Regex dos processos que invalidam uma medição (o truque dos colchetes evita o auto-match). */
const FORBIDDEN_PROCESS_RE = /[t]sc|[t]sdown|[v]itest|[p]laywright/

/** Fotografia do ambiente de medição (sem segredos; valores só de versão/caminho). */
export interface PerfEnvironment {
  /** Instante da medição (ISO 8601). */
  readonly at: string
  /** `process.version`. */
  readonly node: string
  /** `process.platform`. */
  readonly platform: string
  /** `process.arch`. */
  readonly arch: string
  /** Kernel. */
  readonly kernel: string
  /** Modelo da CPU. */
  readonly cpuModel: string
  /** Número de núcleos lógicos. */
  readonly cpus: number
  /** Memória total em MiB. */
  readonly totalMemMiB: number
  /** Carga de 1/5/15 min no início da medição. */
  readonly load: readonly [number, number, number]
  /** Carga de 1 min por núcleo lógico. */
  readonly loadPerCpu: number
  /** Limiar de carga aplicado. */
  readonly maxLoad: number
  /** `DSH_PERF_ALLOW_BUSY=1` foi usado (medição conscientemente sob carga). */
  readonly allowBusy: boolean
  /** Checkout do DSH medido. */
  readonly dsh: {
    readonly checkout: string
    readonly version: string | null
    readonly describe: string | null
    readonly commit: string | null
    readonly built: boolean
  }
  /** Estado do repositório do plugin. */
  readonly plugin: {
    readonly branch: string | null
    readonly commit: string | null
    readonly dirty: boolean
  }
}

/** `true` quando `globalThis.gc` existe. */
function hasGc(): boolean {
  return typeof (globalThis as { gc?: () => void }).gc === 'function'
}

/**
 * Falha com a solução exata quando o teste roda sem `--expose-gc`.
 * @throws sempre que `globalThis.gc` não existe.
 */
export function assertExposeGc(): void {
  if (hasGc()) return
  throw new Error('Erro: rode com --expose-gc — Solução: pnpm run test:perf (o script do package.json já passa a flag)')
}

/**
 * Caminho do checkout do DSH vindo de `DSH_CHECKOUT` (obrigatório nesta suíte).
 * @returns o caminho absoluto do checkout.
 * @throws quando a variável falta ou o diretório não é um checkout buildado.
 */
export function requireCheckout(): string {
  const checkout = process.env['DSH_CHECKOUT']
  if (checkout === undefined || checkout === '') {
    throw new Error('Erro: DSH_CHECKOUT ausente — Solução: exporte DSH_CHECKOUT=<checkout buildado do DSH> e rode pnpm run test:perf')
  }
  if (!existsSync(join(checkout, 'package.json'))) {
    throw new Error(`Erro: DSH_CHECKOUT inválido (sem package.json): ${checkout} — Solução: aponte para o checkout buildado do DSH`)
  }
  if (!existsSync(join(checkout, 'apps/cli/lib/bin.js'))) {
    throw new Error(`Erro: checkout do DSH sem build (apps/cli/lib/bin.js ausente): ${checkout} — Solução: builde o checkout do DSH (pnpm run build)`)
  }
  return checkout
}

/** Executa `git` e devolve a primeira linha; `null` em qualquer falha. */
function git(args: readonly string[], cwd: string): string | null {
  try {
    return execFileSync('git', [...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

/** Lê a versão do `package.json` do checkout; `null` em falha. */
function packageVersion(root: string): string | null {
  try {
    const parsed = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: unknown }
    return typeof parsed.version === 'string' ? parsed.version : null
  } catch {
    return null
  }
}

/** Lista das linhas de processo (`ps -axo command=`) que casam o regex proibido. */
function competingProcesses(): string[] {
  let listing = ''
  try {
    listing = execFileSync('ps', ['-axo', 'command='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    // Sem `ps` (ambiente mínimo): a checagem de carga continua valendo.
    return []
  }
  return listing
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '' && !line.includes('--expose-gc') && !line.startsWith('pnpm')
      // Um comando de MONITORAMENTO (pgrep -f 'chrome-headless|playwright') tem a
      // palavra no PRÓPRIO argumento e se auto-casaria com o regex do portão.
      && !line.includes('pgrep')
      && FORBIDDEN_PROCESS_RE.test(line))
}

/**
 * Coleta a fotografia do ambiente.
 * @param options - `maxLoad` efetivo e se `DSH_PERF_ALLOW_BUSY` foi usado.
 * @returns a fotografia (pronta para JSON no relatório).
 */
export function snapshotEnvironment(options: { maxLoad: number; allowBusy: boolean }): PerfEnvironment {
  const cpuList = cpus()
  const checkout = process.env['DSH_CHECKOUT'] ?? '<unset>'
  const repoRoot = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))))
  const load = loadavg()
  return {
    at: new Date().toISOString(),
    node: process.version,
    platform: platform(),
    arch: arch(),
    kernel: release(),
    cpuModel: cpuList[0]?.model ?? '<unknown>',
    cpus: cpuList.length,
    totalMemMiB: Math.round(totalmem() / (1024 * 1024)),
    load: [load[0] ?? 0, load[1] ?? 0, load[2] ?? 0],
    loadPerCpu: (load[0] ?? 0) / Math.max(1, cpuList.length),
    maxLoad: options.maxLoad,
    allowBusy: options.allowBusy,
    dsh: {
      checkout,
      version: checkout === '<unset>' ? null : packageVersion(checkout),
      describe: checkout === '<unset>' ? null : git(['describe', '--tags', '--always'], checkout),
      commit: checkout === '<unset>' ? null : git(['rev-parse', 'HEAD'], checkout),
      built: checkout !== '<unset>' && existsSync(join(checkout, 'apps/cli/lib/bin.js')),
    },
    plugin: {
      branch: git(['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot),
      commit: git(['rev-parse', 'HEAD'], repoRoot),
      dirty: (git(['status', '--porcelain'], repoRoot) ?? '') !== '',
    },
  }
}

/**
 * Pré-voo completo: `--expose-gc`, checkout buildado, carga ≤ limiar e nenhum
 * processo concorrente. Imprime a fotografia do ambiente (JSON de 1 linha).
 *
 * `DSH_PERF_MAX_LOAD` muda o limiar (uso local); `DSH_PERF_ALLOW_BUSY=1`
 * dispensa a checagem de carga e processos (medição conscientemente sob carga).
 * Nenhum dos dois é usado na medição oficial do `docs/PERFORMANCE.md`.
 *
 * **Uma fotografia por execução do `test:perf`**: o `node --test` roda cada
 * arquivo num processo filho do MESMO processo runner (`process.ppid`). O 1.º
 * arquivo mede a carga da máquina ANTES de o próprio suite carregar a CPU e
 * grava a fotografia num arquivo de rascunho; os demais arquivos a REUSAM e
 * revalidam apenas a ausência de processos concorrentes. Sem isso, a carga de
 * 1 min gerada pelos arquivos anteriores do próprio suite (a camada A é
 * 99 s de CPU) dispararia o portão nos arquivos seguintes — medindo o runner,
 * não a máquina. O arquivo é privado (tmpdir, 0600) e expira em 10 min.
 * @returns a fotografia do ambiente medida.
 */
export function preflight(): PerfEnvironment {
  assertExposeGc()
  requireCheckout()
  const allowBusy = process.env['DSH_PERF_ALLOW_BUSY'] === '1'
  const rawMaxLoad = Number(process.env['DSH_PERF_MAX_LOAD'] ?? DEFAULT_MAX_LOAD)
  const maxLoad = Number.isFinite(rawMaxLoad) && rawMaxLoad > 0 ? rawMaxLoad : DEFAULT_MAX_LOAD
  // Coordenação por `ppid` (o mesmo runner para todos os arquivos do suite).
  const stamp = join(tmpdir(), 'dsh-btw-perf', `preflight-${process.ppid}.json`)
  const shared = readSharedEnvironment(stamp)
  if (shared !== undefined) {
    console.log(`PERF-ENV ${JSON.stringify(shared)}`)
    console.log(`PERF-PREFLIGHT ao-vivo=0 (fotografia do início do suite reaproveitada; ppid=${process.ppid})`)
    // Depois do 1.º arquivo a carga é do PRÓPRIO suite; um processo concorrente
    // de fora é avisado (pode contaminar este arquivo), não reprovado: o portão
    // oficial de entrada já foi checado no 1.º arquivo.
    const late = competingProcesses()
    if (late.length > 0) {
      console.log(`PERF-WARN processos concorrentes detectados durante o suite: ${late.length} linha(s) (medição oficial iniciada limpa; arquivo pode ter ruído)`)
    }
    return shared
  }
  const environment = snapshotEnvironment({ maxLoad, allowBusy })
  console.log(`PERF-ENV ${JSON.stringify(environment)}`)
  if (allowBusy) {
    console.log('PERF-WARN DSH_PERF_ALLOW_BUSY=1: carga/processos concorrentes NÃO invalidam esta execução (não usar na medição oficial)')
    return environment
  }
  const load = environment.load[0]
  if (load > maxLoad) {
    throw new Error(
      `Erro: máquina ocupada (loadavg 1 min = ${load.toFixed(2)} > ${maxLoad.toFixed(2)}) — `
      + 'Solução: aguarde a máquina ficar ociosa (sem build/testes concorrentes) e rode de novo; '
      + 'a medição oficial do K6 não pode ser feita sob carga',
    )
  }
  assertNoCompeting()
  writeSharedEnvironment(stamp, environment)
  return environment
}

/** Forma do arquivo de coordenação entre os arquivos do mesmo `test:perf`. */
interface SharedPreflight {
  /** Epoch ms em que a fotografia foi medida (10 min de validade). */
  readonly at: number
  /** Fotografia do ambiente. */
  readonly environment: PerfEnvironment
}

/** Lê a fotografia compartilhada do runner, se existir e estiver fresca. */
function readSharedEnvironment(path: string): PerfEnvironment | undefined {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<SharedPreflight>
    if (typeof parsed.at !== 'number' || Date.now() - parsed.at > 10 * 60_000) return undefined
    if (typeof parsed.environment !== 'object' || parsed.environment === null) return undefined
    return parsed.environment
  } catch {
    return undefined
  }
}

/** Grava a fotografia para os próximos arquivos do MESMO runner (0600). */
function writeSharedEnvironment(path: string, environment: PerfEnvironment): void {
  try {
    mkdirSync(join(tmpdir(), 'dsh-btw-perf'), { recursive: true, mode: 0o700 })
    writeFileSync(path, JSON.stringify({ at: Date.now(), environment } satisfies SharedPreflight), { mode: 0o600 })
  } catch {
    // Sem rascunho, o próximo arquivo mede a carga dele — o pior caso é um erro
    // alto e explicativo, nunca um número falso.
  }
}

/** Falha quando há `tsc`/`tsdown`/`vitest`/`playwright` concorrente. */
function assertNoCompeting(): void {
  const offenders = competingProcesses()
  if (offenders.length > 0) {
    throw new Error(
      `Erro: processo concorrente invalida a medição (${offenders.length} linha(s) de tsc/tsdown/vitest/playwright) — `
      + 'Solução: encerre o build/teste concorrente e rode de novo',
    )
  }
}
