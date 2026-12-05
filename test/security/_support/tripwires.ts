/**
 * Tripwires de rede e de escrita em disco (F5-04/S4/S7).
 *
 * Instala contadores que DERRUBAM a chamada (rede) ou apenas CONTAM e repassam
 * (disco), para provar:
 * - S7: durante um ciclo Host completo o plugin faz **0** chamadas de rede (só
 *   fala pelo `ctx.llm`; N4: sem telemetria);
 * - S4: nos modos `memory`/`none` o ciclo completo faz **0** escritas no FS.
 *
 * A rede é interceptada em `fetch`, `http(s).request`, `net.Socket#connect` e
 * `dns.lookup`; o disco em `writeFile*`, `appendFile*`, `mkdir*`,
 * `createWriteStream` e `open*` com flags de escrita (fds 1 e 2 ignorados —
 * stdout/stderr não são "escrita em disco" do plugin). Tudo é restaurado por
 * `restore()`.
 *
 * Implementação: `createRequire` devolve o `module.exports` CJS MUTÁVEL dos
 * builtins (o namespace ESM é congelado; a atribuição direta lançaria
 * `Cannot assign to read only property`).
 */

import { createRequire } from 'node:module'

/** `require` CJS para alcançar os objetos mutáveis dos builtins. */
const require = createRequire(import.meta.url)

/** Contadores coletados pelos tripwires. */
export interface TripwireCounts {
  fetch: number
  httpRequest: number
  httpsRequest: number
  socketConnect: number
  dnsLookup: number
  fsWrites: number
}

/** Handle dos tripwires instalados. */
export interface Tripwires {
  /** Contadores (live view). */
  readonly counts: TripwireCounts
  /** Caminhos/descritores de escrita observados (só strings, nunca conteúdo). */
  readonly fsWriteTargets: readonly string[]
  /** Total de chamadas de rede. */
  networkCalls(): number
  /** Restaura as funções originais (idempotente). */
  restore(): void
}

/** Tipo genérico de função interceptável. */
type AnyFn = (...args: any[]) => any

/** Flags de abertura que caracterizam ESCRITA. */
function opensForWrite(flags: unknown): boolean {
  if (typeof flags === 'string') return /[wa+]/.test(flags)
  if (typeof flags === 'number') {
    const fsConstants = fs.constants
    const writeBits = fsConstants.O_WRONLY | fsConstants.O_RDWR | fsConstants.O_CREAT
      | fsConstants.O_APPEND | fsConstants.O_TRUNC
    return (flags & writeBits) !== 0
  }
  return false
}

/** `true` quando o primeiro argumento é um fd 1/2 (stdout/stderr). */
function isStandardFd(fd: unknown): boolean {
  return fd === 1 || fd === 2
}

/** Módulos CJS mutáveis (module.exports). */
const fs = require('node:fs') as typeof import('node:fs')
const fsMutable = fs as unknown as Record<string, AnyFn>
const http = require('node:http') as typeof import('node:http')
const httpMutable = http as unknown as Record<string, AnyFn>
const https = require('node:https') as typeof import('node:https')
const httpsMutable = https as unknown as Record<string, AnyFn>
const net = require('node:net') as typeof import('node:net')
const dns = require('node:dns') as typeof import('node:dns')
const dnsMutable = dns as unknown as Record<string, AnyFn>

/**
 * Instala os tripwires.
 * @param options - `denyNetwork` (padrão `true`) derruba a chamada de rede.
 * @returns o handle para `restore()`.
 */
export function installTripwires(options: { readonly denyNetwork?: boolean } = {}): Tripwires {
  const denyNetwork = options.denyNetwork ?? true
  const counts: TripwireCounts = {
    fetch: 0,
    httpRequest: 0,
    httpsRequest: 0,
    socketConnect: 0,
    dnsLookup: 0,
    fsWrites: 0,
  }
  const fsWriteTargets: string[] = []
  const restores: (() => void)[] = []

  /** Cria um stub de rede que conta e (por padrão) derruba. */
  const networkStub = (channel: keyof TripwireCounts, original: AnyFn): AnyFn => {
    return function tripwire(this: unknown, ...args: unknown[]): unknown {
      counts[channel] += 1
      if (denyNetwork) throw new Error(`network tripwire: ${channel} is forbidden in this test`)
      return original.apply(this, args)
    }
  }

  // ── rede ──────────────────────────────────────────────────────────────────
  if (typeof globalThis.fetch === 'function') {
    const originalFetch = globalThis.fetch
    const original = originalFetch as AnyFn
    globalThis.fetch = networkStub('fetch', original) as typeof globalThis.fetch
    restores.push(() => { globalThis.fetch = originalFetch })
  }
  const originalHttpRequest = httpMutable['request'] as AnyFn
  httpMutable['request'] = networkStub('httpRequest', originalHttpRequest)
  restores.push(() => { httpMutable['request'] = originalHttpRequest })
  const originalHttpsRequest = httpsMutable['request'] as AnyFn
  httpsMutable['request'] = networkStub('httpsRequest', originalHttpsRequest)
  restores.push(() => { httpsMutable['request'] = originalHttpsRequest })
  const originalConnect = (net.Socket.prototype as unknown as Record<string, AnyFn>)['connect'] as AnyFn
  ;(net.Socket.prototype as unknown as Record<string, AnyFn>)['connect'] = networkStub('socketConnect', originalConnect)
  restores.push(() => { ;(net.Socket.prototype as unknown as Record<string, AnyFn>)['connect'] = originalConnect })
  const originalLookup = dnsMutable['lookup'] as AnyFn
  dnsMutable['lookup'] = networkStub('dnsLookup', originalLookup)
  restores.push(() => { dnsMutable['lookup'] = originalLookup })

  // ── disco (conta e repassa) ──────────────────────────────────────────────
  const countWrite = (target: unknown, origin: AnyFn, originalArgs: unknown[]): unknown => {
    if (!isStandardFd(target)) {
      counts.fsWrites += 1
      if (typeof target === 'string') fsWriteTargets.push(target)
    }
    return origin.apply(undefined, originalArgs)
  }

  /** Envolve uma função de escrita. */
  const wrap = (name: string, isWrite: (args: unknown[]) => boolean): void => {
    const original = fsMutable[name]
    if (typeof original !== 'function') return
    const wrapped = function tripwire(this: unknown, ...args: unknown[]): unknown {
      if (!isWrite(args)) return original.apply(this, args)
      return countWrite(args[0], original, args)
    }
    fsMutable[name] = wrapped
    restores.push(() => { fsMutable[name] = original })
  }

  for (const name of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'renameSync', 'unlinkSync', 'rmSync']) {
    wrap(name, () => true)
  }
  wrap('openSync', (args) => opensForWrite(args[1]))
  for (const name of ['writeFile', 'appendFile', 'mkdir']) wrap(name, () => true)
  wrap('open', (args) => opensForWrite(args[1]))
  wrap('createWriteStream', () => true)

  let restored = false
  return {
    counts,
    fsWriteTargets,
    networkCalls(): number {
      return counts.fetch + counts.httpRequest + counts.httpsRequest + counts.socketConnect + counts.dnsLookup
    },
    restore(): void {
      if (restored) return
      restored = true
      for (const restore of restores.reverse()) restore()
    },
  }
}
