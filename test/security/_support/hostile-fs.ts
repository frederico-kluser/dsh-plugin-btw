/**
 * Helpers de FS hostil para a suíte S4 (F5-04): `mkdtemp`, diretório endurecido,
 * FIFO que travaria um leitor ingênuo, troca/TOCTOU determinística e um
 * subprocesso para provar os modos POSIX sob *umask* arbitrária
 * (`process.umask` é global, então cada *umask* roda no seu processo).
 *
 * Tudo vive dentro de UM `mkdtemp` (nunca `~/.dsh`); o diretório é removido no
 * `after()` do arquivo de teste. Nada de `sleep`: FIFO usa `holdFifoOpen`, e o
 * subprocesso é síncrono (`spawnSync`).
 */

import { spawn, spawnSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createPrivateJsonlPort, hashSessionId } from '../../../src/host/persistence.ts'
import type { PrivateJsonlOptions } from '../../../src/host/persistence.ts'
import type { ThreadPersistencePort } from '../../../src/host/store.ts'
import { DEFAULT_BTW_CONFIG, resolveConfig } from '../../../src/shared/config.ts'
import type { BtwExchange } from '../../../src/shared/wire.ts'

/** Raiz do repositório (`test/security/_support/hostile-fs.ts` → 3 níveis). */
export const REPO_ROOT = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))))

/** Instante-base congelado dos testes de FS. */
export const T0 = Date.parse('2026-12-04T00:00:00.000Z')

/** Um dia em ms. */
export const DAY = 86_400_000

/** Raiz de TODA a suíte S4 (mkdtemp no TMPDIR; removida no `after`). */
export function makeScratch(prefix = 'btw-security-fs-'): string {
  return mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), prefix))
}

/** Contador determinístico de homes (nada de `Math.random`/`Date.now`). */
let homeSequence = 0

/** Home descartável (`mode 0700`), nome determinístico por contador. */
export function freshHome(scratch: string): string {
  homeSequence += 1
  const home = join(scratch, `home-${homeSequence}`)
  mkdirSync(home, { recursive: true, mode: 0o700 })
  return home
}

/** Diretório do sidecar dentro de um home. */
export function sidecar(home: string): string {
  return join(home, 'btw-sidecar')
}

/** Arquivo de uma sessão (`<sha256-32>.jsonl`). */
export function sessionPath(home: string, sessionId: string): string {
  return join(sidecar(home), `${hashSessionId(sessionId)}.jsonl`)
}

/** Cria o `btw-sidecar` já endurecido. */
export function hardenedSidecar(home: string): string {
  const dir = sidecar(home)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  return dir
}

/** ISO-8601 deslocado de `offsetMs` em relação a {@link T0}. */
export function iso(offsetMs = 0): string {
  return new Date(T0 + offsetMs).toISOString()
}

/** Troca de fábrica. */
export function exchange(id: string, overrides: Partial<BtwExchange> = {}): BtwExchange {
  return { id, question: `q-${id}`, answer: `a-${id}`, at: iso(0), openTurn: false, ...overrides }
}

/** Mundo de teste da porta `private-jsonl` com relógio/scheduler injetados. */
export interface FsWorld {
  readonly home: string
  readonly port: ThreadPersistencePort
  readonly clock: { now(): number; advance(ms: number): void }
  readonly warnings: string[]
  readonly infos: string[]
  readonly scheduled: { readonly fn: () => void; readonly ms: number }[]
  readonly stopped: { count: number }
  setConfig(partial: Parameters<typeof resolveConfig>[0]): void
}

/**
 * Cria uma porta nova (equivale a um restart do processo).
 * @param options - home existente (restart), config parcial e extras da porta.
 * @returns o mundo.
 */
export function makeWorld(options: {
  readonly home?: string
  readonly config?: Parameters<typeof resolveConfig>[0]
  readonly extras?: Pick<PrivateJsonlOptions, 'maxFileBytes' | 'purgeIntervalMs' | 'platform' | 'tmpSuffix'>
} = {}): FsWorld {
  const home = options.home ?? makeScratch('home-')
  let now = T0
  let config = resolveConfig({ persistence: 'private-jsonl', ...options.config })
  const warnings: string[] = []
  const infos: string[] = []
  const scheduled: { fn: () => void; ms: number }[] = []
  const stopped = { count: 0 }
  const port = createPrivateJsonlPort({
    homeDir: home,
    getConfig: () => config,
    clock: { now: () => now },
    scheduler: {
      every(fn: () => void, ms: number): () => void {
        scheduled.push({ fn, ms })
        return () => { stopped.count += 1 }
      },
    },
    warn: (message) => { warnings.push(message) },
    info: (message) => { infos.push(message) },
    ...options.extras,
  })
  return {
    home,
    port,
    warnings,
    infos,
    scheduled,
    stopped,
    clock: {
      now: () => now,
      advance(ms: number): void { now += ms },
    },
    setConfig(partial): void { config = resolveConfig({ persistence: 'private-jsonl', ...partial }) },
  }
}

/** Drena a pilha de microtarefas. */
export async function drainMicrotasks(rounds = 64): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve()
}

/** Cria um FIFO (named pipe). */
export function makeFifo(path: string): boolean {
  const made = spawnSync('mkfifo', [path], { stdio: 'ignore' })
  return made.status === 0
}

/** Mantém o FIFO aberto (leitor ingênuo travaria; a porta usa O_NONBLOCK). */
export function holdFifoOpen(path: string): Promise<ChildProcess> {
  return new Promise((resolveOpen, reject) => {
    const holder = spawn('sh', ['-c', 'exec 3<>"$1"; echo open; sleep 10', 'sh', path], { stdio: ['ignore', 'pipe', 'ignore'] })
    holder.once('error', reject)
    holder.stdout?.once('data', () => { resolveOpen(holder) })
  })
}

/** Modo octal de um caminho (`& 0o777`). */
export function modeOf(path: string): number {
  return statSync(path).mode & 0o777
}

/** Conteúdo de um arquivo como texto. */
export function readText(path: string): string {
  return readFileSync(path, 'utf8')
}

/** Nomes de um diretório (ordenados). */
export function entriesOf(path: string): string[] {
  return readdirSync(path).sort()
}

/** Remove uma árvore apenas do scratch criado pela tarefa. */
export function removeTree(path: string): void {
  rmSync(path, { recursive: true, force: true })
}

/** URL `file://` de um módulo de `src/` (para o subprocesso). */
export function srcModuleUrl(relativePath: string): string {
  return pathToFileURL(resolve(REPO_ROOT, relativePath)).href
}

/** Resultado de um subprocesso de *umask*. */
export interface UmaskProbeResult {
  readonly umask: number
  readonly dirMode: number
  readonly fileMode: number
  readonly tempOpenMode: number | undefined
  readonly tempFchmodMode: number | undefined
  readonly tempLeft: number
  readonly degraded: boolean
  readonly stderr: string
  readonly status: number | null
}

/**
 * Cria a porta num subprocesso com a *umask* dada e devolve os modos observados.
 * O filho intercepta `openSync('wx')` e `fchmodSync` ANTES de importar a porta,
 * então o modo do ARQUIVO TEMPORÁRIO é observado mesmo depois do `rename`.
 * @param umask - máscara a aplicar (`0o000`/`0o022`/`0o077`).
 * @param home - home do caso (já existente).
 * @returns os modos em octal e o estado da porta.
 */
export async function probeUmask(umask: number, home: string): Promise<UmaskProbeResult> {
  const persistenceUrl = srcModuleUrl('src/host/persistence.ts')
  const configUrl = srcModuleUrl('src/shared/config.ts')
  const script = `
const fs = await import('node:fs')
const { createPrivateJsonlPort, hashSessionId } = await import(${JSON.stringify(persistenceUrl)})
const { DEFAULT_BTW_CONFIG } = await import(${JSON.stringify(configUrl)})
const home = ${JSON.stringify(home)}
process.umask(${umask})
const warnings = []
const port = createPrivateJsonlPort({ homeDir: home, getConfig: () => DEFAULT_BTW_CONFIG, warn: (line) => warnings.push(line) })
await port.save('sessao-umask', [{ id: 'e1', question: 'q', answer: 'a', at: '2026-12-04T00:00:00.000Z', openTurn: false }])
await port.dispose()
const dir = home + '/btw-sidecar'
const file = dir + '/' + hashSessionId('sessao-umask') + '.jsonl'
const mode = (path) => fs.statSync(path).mode & 0o777
const probe = globalThis.__btwProbe ?? { opens: [], fchmods: [] }
console.log(JSON.stringify({
  dirMode: mode(dir),
  fileMode: mode(file),
  tempOpenMode: probe.opens.length > 0 ? probe.opens[0].mode : null,
  tempFchmodMode: probe.fchmods.length > 0 ? probe.fchmods[0] : null,
  tempLeft: fs.readdirSync(dir).filter((name) => name.endsWith('.tmp')).length,
  degraded: port.degraded === true,
  warnings: warnings.length,
}))
`
  // O patch PRECISA ser instalado por um preload CJS: imports nomeados de
  // `node:fs` capturam a função na INSTANCIAÇÃO do módulo ESM; o preload roda
  // antes de qualquer módulo ESM, então a porta recebe o wrapper.
  const preloadDir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'btw-umask-preload-'))
  const preload = join(preloadDir, 'preload.cjs')
  writeFileSync(preload, [
    "const fs = require('node:fs')",
    'const originalOpen = fs.openSync',
    'const originalFchmod = fs.fchmodSync',
    'globalThis.__btwProbe = { opens: [], fchmods: [] }',
    'fs.openSync = function (path, flags, mode) {',
    "  if (flags === 'wx') globalThis.__btwProbe.opens.push({ mode: typeof mode === 'number' ? mode : null })",
    '  return originalOpen(path, flags, mode)',
    '}',
    'fs.fchmodSync = function (fd, mode) {',
    '  globalThis.__btwProbe.fchmods.push(mode)',
    '  return originalFchmod(fd, mode)',
    '}',
    '',
  ].join('\n'))
  try {
    const result = spawnSync(process.execPath, ['--require', preload, '--input-type=module', '-e', script], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 30_000,
    })
    const lastLine = (result.stdout ?? '').trim().split('\n').at(-1) ?? ''
    if (result.status !== 0 || lastLine === '') {
      throw new Error(`umask probe falhou (status ${String(result.status)}): ${(result.stderr ?? '').slice(-400)}`)
    }
    const parsed = JSON.parse(lastLine) as {
      dirMode: number
      fileMode: number
      tempOpenMode: number | null
      tempFchmodMode: number | null
      tempLeft: number
      degraded: boolean
      warnings: number
    }
    return {
      umask,
      dirMode: parsed.dirMode,
      fileMode: parsed.fileMode,
      tempOpenMode: parsed.tempOpenMode ?? undefined,
      tempFchmodMode: parsed.tempFchmodMode ?? undefined,
      tempLeft: parsed.tempLeft,
      degraded: parsed.degraded,
      stderr: result.stderr ?? '',
      status: result.status,
    }
  } finally {
    removeTree(preloadDir)
  }
}

/** Sessões com `sessionId` hostil (traversal/path/unicode) para o teste S4. */
export const HOSTILE_SESSION_IDS: readonly string[] = Object.freeze([
  '../../x',
  '..%2f..%2fx',
  'a/b',
  'a\\b',
  '..',
  '.',
  '',
  ' ',
  'x'.repeat(10 * 1024),
  'CON',
  'PRN.jsonl',
  'sessao\u0000nula',
  'sessão-com-acentos',
  'e\u0301compound',
  '\u202esessao',
  '/etc/passwd',
])

/** Config de persistência padrão (atalho dos testes). */
export const DEFAULT_PERSISTENCE_CONFIG = DEFAULT_BTW_CONFIG
