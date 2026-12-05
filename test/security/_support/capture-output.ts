/**
 * Captura de saída para os testes de segurança (F5-04/S5/S7).
 *
 * Intercepta `process.stdout.write`, `process.stderr.write` e os métodos de
 * `console` (inclusive `console.trace`/`dir`), acumulando TUDO que o processo
 * emite durante um fluxo. Usado para provar, por VALOR, que nenhum canário de
 * segredo/prompt vaza para logs/saída.
 *
 * Regras:
 * - a captura é INSTALADA e RESTAURADA explicitamente (`finally`), porque o
 *   reporter do `node:test` também escreve em stdout;
 * - a interceptação REPASSA a escrita original (não engole a saída do runner);
 * - `blocks` guarda uma cópia por chamada (sem deduplicar) e `text()` junta tudo.
 */

/** Um bloco capturado (canal + texto). */
export interface CapturedBlock {
  /** Canal de origem (`stdout`/`stderr`/`console.warn`/…). */
  readonly channel: string
  /** Texto capturado, verbatim. */
  readonly text: string
}

/** Handle de uma captura instalada. */
export interface OutputCapture {
  /** Blocos na ordem de emissão. */
  readonly blocks: CapturedBlock[]
  /** Todo o texto capturado, na ordem. */
  text(): string
  /** Texto de um canal específico. */
  channelText(channel: string): string
  /** Quantidade de linhas (quebras + 1) por canal. */
  lineCount(): number
  /** Remove a interceptação (idempotente). */
  restore(): void
}

/** Envolve uma escrita para registrar uma cópia e repassar. */
function wrapWrite(
  original: typeof process.stdout.write,
  channel: string,
  blocks: CapturedBlock[],
): typeof process.stdout.write {
  return function wrapped(this: unknown, chunk: unknown, ...rest: unknown[]): boolean {
    try {
      const text = typeof chunk === 'string'
        ? chunk
        : Buffer.isBuffer(chunk)
          ? chunk.toString('utf8')
          : String(chunk)
      blocks.push({ channel, text })
    } catch {
      /* registro nunca pode alterar a escrita original */
    }
    return (original as (...args: unknown[]) => boolean).call(this, chunk, ...rest)
  } as typeof process.stdout.write
}

/** Métodos de `console` capturados. */
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir'] as const

/**
 * Instala a captura de stdout/stderr/console.
 * @returns o handle com os blocos e o `restore()`.
 */
export function captureOutput(): OutputCapture {
  const blocks: CapturedBlock[] = []
  const originalOut = process.stdout.write.bind(process.stdout)
  const originalErr = process.stderr.write.bind(process.stderr)
  const originalConsole = new Map<string, (...args: unknown[]) => void>()
  process.stdout.write = wrapWrite(originalOut as typeof process.stdout.write, 'stdout', blocks)
  process.stderr.write = wrapWrite(originalErr as typeof process.stderr.write, 'stderr', blocks)
  for (const method of CONSOLE_METHODS) {
    const original = console[method] as unknown as (...args: unknown[]) => void
    originalConsole.set(method, original)
    ;(console as unknown as Record<string, unknown>)[method] = (...args: unknown[]): void => {
      try {
        const text = args.map((arg) => (typeof arg === 'string' ? arg : safeString(arg))).join(' ')
        blocks.push({ channel: `console.${method}`, text })
      } catch {
        /* registro nunca pode alterar a chamada original */
      }
      original(...args)
    }
  }
  let restored = false
  const restore = (): void => {
    if (restored) return
    restored = true
    process.stdout.write = originalOut as typeof process.stdout.write
    process.stderr.write = originalErr as typeof process.stderr.write
    for (const method of CONSOLE_METHODS) {
      const original = originalConsole.get(method)
      if (original !== undefined) (console as unknown as Record<string, unknown>)[method] = original
    }
  }
  return {
    blocks,
    text(): string {
      return blocks.map(block => block.text).join('')
    },
    channelText(channel: string): string {
      return blocks.filter(block => block.channel === channel).map(block => block.text).join('')
    },
    lineCount(): number {
      return blocks.reduce((total, block) => total + block.text.split('\n').length - 1, 0)
    },
    restore,
  }
}

/** Converte um valor de log em texto sem lançar (objetos/erros). */
export function safeString(value: unknown): string {
  try {
    if (typeof value === 'string') return value
    if (value instanceof Error) return `${value.name}: ${value.message}`
    return JSON.stringify(value)
  } catch {
    try {
      return String(value)
    } catch {
      return '[unstringifiable]'
    }
  }
}

/**
 * Coletor de linhas do plugin (logger injetado), com as MESMAS regras do
 * contrato de diagnóstico: prefixo `[dsh-btw]` e ≤ 300 chars por linha.
 */
export class PluginLog {
  /** Linhas capturadas na ordem. */
  readonly lines: string[] = []
  /** Recebe uma linha do plugin. */
  readonly write = (line: string): void => {
    this.lines.push(line)
  }

  /** Texto agregado (para o scanner de canários). */
  text(): string {
    return this.lines.join('\n')
  }
}
