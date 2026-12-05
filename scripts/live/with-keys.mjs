/**
 * Spawn one command with a MINIMAL, allowlisted environment and the paid key
 * (F1-10 PASSO 2; G3/§6.5).
 *
 * A real `/btw` validation runs a model against tools; if any tool could read
 * the process environment it would see every secret of the operator's shell.
 * So the paid child is started here with:
 *
 *   node scripts/live/with-keys.mjs [--key-env NAME] -- <cmd…>
 *
 * `--key-env NAME` maps another variable (ex.: `OPENROUTER_API_KEY`) onto
 * `DEEPSEEK_API_KEY` **in the child only**; the child never sees `NAME`. The
 * allowlist keeps `PATH HOME USER LOGNAME LANG LC_* TERM TZ TMPDIR PWD SHELL
 * NODE_OPTIONS DSH_* NVM_*` plus that one key. Every other variable is
 * discarded — `FOO_SECRET`, `GITHUB_TOKEN`, etc. Exit codes: 0 child ok ·
 * 2 usage · 4 key missing. The key value is never printed.
 */

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { realpathSync } from 'node:fs'

/** Variables passed through by exact name. */
export const ENV_ALLOWLIST = Object.freeze([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'TERM', 'TZ', 'TMPDIR', 'PWD', 'SHELL', 'NODE_OPTIONS',
])

/** Variable prefixes passed through (`LC_ALL`, `LC_CTYPE`, `DSH_CHECKOUT`, `NVM_DIR`, …). */
export const ENV_ALLOWLIST_PREFIXES = Object.freeze(['LC_', 'DSH_', 'NVM_'])

/** Child-side name of the paid key (what the DSH adapter and `gate()` read). */
export const KEY_TARGET = 'DEEPSEEK_API_KEY'

/** Key absent from the source environment: the CLI exits 4. */
export class MissingKeyError extends Error {
  /** Contractual exit code (F1-10 PASSO 2). */
  readonly exitCode = 4

  /**
   * @param {string} keyEnv name of the variable that was expected (never the value).
   */
  constructor(keyEnv) {
    super(`the paid key variable ${keyEnv} is absent or empty`)
    this.name = 'MissingKeyError'
  }
}

/**
 * Build the allowlisted child environment.
 * @param {Record<string, string | undefined>} env source environment (normally `process.env`).
 * @param {object} [options]
 * @param {string} [options.keyEnv] variable holding the key; defaults to {@link KEY_TARGET}.
 * @param {string} [options.keyTarget] child-side key name (default {@link KEY_TARGET}).
 * @returns {Record<string, string>} `{ PATH, HOME, ..., DEEPSEEK_API_KEY }` only.
 * @throws {MissingKeyError} when the key is absent/empty (exit 4).
 */
export function buildEnv(env, options = {}) {
  const keyEnv = options.keyEnv ?? KEY_TARGET
  const keyTarget = options.keyTarget ?? KEY_TARGET
  const source = env ?? {}
  const out = {}
  for (const name of ENV_ALLOWLIST) {
    const value = source[name]
    if (typeof value === 'string' && value.length > 0) out[name] = value
  }
  for (const [name, value] of Object.entries(source)) {
    if (typeof value !== 'string' || value.length === 0) continue
    if (ENV_ALLOWLIST.includes(name)) continue
    if (!ENV_ALLOWLIST_PREFIXES.some(prefix => name.startsWith(prefix))) continue
    out[name] = value
  }
  const key = source[keyEnv]
  if (typeof key !== 'string' || key.length === 0) throw new MissingKeyError(keyEnv)
  out[keyTarget] = key
  return out
}

/**
 * Parse the CLI arguments.
 * @param {readonly string[]} argv arguments after the script path.
 * @returns {{ keyEnv?: string, command: string[] }} parsed form.
 * @throws {Error} on usage mistakes (caller exits 2).
 */
export function parseArgs(argv) {
  let keyEnv
  let index = 0
  while (index < argv.length) {
    const arg = argv[index]
    if (arg === '--') {
      index += 1
      break
    }
    if (arg === '--key-env') {
      const value = argv[index + 1]
      if (value === undefined || value.length === 0) throw new Error('--key-env needs a variable name')
      keyEnv = value
      index += 2
      continue
    }
    if (arg === '-h' || arg === '--help') {
      return { keyEnv, command: [] }
    }
    throw new Error(`unexpected argument: ${arg} (expected --key-env NAME -- <cmd…>)`)
  }
  const command = argv.slice(index)
  return { keyEnv, command }
}

/**
 * Run one command with the allowlisted environment; inherits stdio.
 * @param {string[]} command argv (never empty).
 * @param {Record<string, string>} childEnv allowlisted environment.
 * @returns {Promise<number>} the child's exit code (128+n for signals).
 */
export function run(command, childEnv) {
  return new Promise((resolve, reject) => {
    const [file, ...args] = command
    let child
    try {
      child = spawn(file, args, { env: childEnv, stdio: 'inherit' })
    } catch (error) {
      reject(error)
      return
    }
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (signal !== null) resolve(128 + (signal === 'SIGINT' ? 2 : signal === 'SIGTERM' ? 15 : 1))
      else resolve(code ?? 1)
    })
  })
}

/**
 * CLI entry point (exported for the offline spawn test).
 * @param {readonly string[]} argv arguments after the script path.
 * @param {Record<string, string | undefined>} env source environment.
 * @returns {Promise<number>} exit code.
 */
export async function main(argv, env) {
  let parsed
  try {
    parsed = parseArgs(argv)
  } catch (error) {
    process.stderr.write(`Erro: ${error instanceof Error ? error.message : String(error)} — Solução: use --key-env NAME -- <cmd…>\n`)
    return 2
  }
  if (parsed.command.length === 0) {
    process.stderr.write('Erro: command is missing — Solução: use --key-env NAME -- <cmd…>\n')
    return 2
  }
  let childEnv
  try {
    childEnv = buildEnv(env, parsed.keyEnv === undefined ? {} : { keyEnv: parsed.keyEnv })
  } catch (error) {
    if (error instanceof MissingKeyError) {
      process.stderr.write(
        `Erro: ${error.message} — Solução: export ${parsed.keyEnv ?? KEY_TARGET} with a valid key in the Mac environment`
        + ' (presence only; never print the value)\n',
      )
      return 4
    }
    throw error
  }
  return run(parsed.command, childEnv)
}

/** `true` when this module is the process entry point (not imported by a test). */
function isEntry() {
  const entry = process.argv[1]
  if (entry === undefined) return false
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isEntry()) {
  main(process.argv.slice(2), process.env).then(
    code => { process.exitCode = code },
    (error) => {
      process.stderr.write(`Erro: ${error instanceof Error ? error.message : String(error)} — Solução: verify the command and the Mac environment\n`)
      process.exitCode = 1
    },
  )
}
