/**
 * Opt-in gate and secret hygiene for the F1-10 real validation (ROADMAP F1-10
 * PASSO 2; G3/§6.5).
 *
 * Double opt-in: a real run needs `DSH_E2E_REAL=1` AND the key variable
 * (`DEEPSEEK_API_KEY` by default) present in the environment. Only presence is
 * ever reported — the value is read solely to redact/scan the artifacts, never
 * printed, echoed or persisted.
 *
 * `gate()` is pure (takes the environment map) so the offline suite can pin
 * every branch without touching `process.env`.
 */

/** Name of the opt-in flag (the 2nd lock; `DSH_E2E_REAL` does not exist upstream). */
export const OPT_IN_VAR = 'DSH_E2E_REAL'

/** Key variable read by `gate()`; `with-keys.mjs` maps other names onto it. */
export const KEY_VAR = 'DEEPSEEK_API_KEY'

/** Default per-run spend cap (ROADMAP §6.5: F1-10 teto US$ 0,50). */
export const DEFAULT_CAP_USD = 0.5

/**
 * Decide whether a real (paid) run may start.
 * @param {object} [options]
 * @param {Record<string, string | undefined>} [options.env] environment map (default `process.env`).
 * @param {boolean} [options.strict] reserved for callers that abort on skip (the CLI formats the error).
 * @param {string} [options.keyVar] key variable name (default {@link KEY_VAR}).
 * @returns {{ run: true, keyVar: string } | { run: false, reason: string }} the decision; `reason` is one line.
 */
export function gate(options = {}) {
  const env = options.env ?? process.env
  const keyVar = options.keyVar ?? KEY_VAR
  if (env[OPT_IN_VAR] !== '1') {
    return { run: false, reason: `${OPT_IN_VAR}=1 is not set (real-model opt-in is off)` }
  }
  const key = env[keyVar]
  if (typeof key !== 'string' || key.length === 0) {
    return { run: false, reason: `${keyVar} is not set (no API key in the environment)` }
  }
  return { run: true, keyVar }
}

/**
 * Line printed for a skip (exit 0). Deterministic and free of secrets.
 * @param {{ reason: string }} decision a `gate()` result with `run: false`.
 * @returns {string} `SKIP: …` (single line).
 */
export function skipLine(decision) {
  return `SKIP: ${decision.reason} — nothing was sent and no money was spent`
}

/**
 * Error line printed under `--strict` (exit 2), in the project's mandatory form.
 * @param {{ reason: string }} decision a `gate()` result with `run: false`.
 * @returns {string} `Erro: … — Solução: …` (single line).
 */
export function strictError(decision) {
  return `Erro: ${decision.reason} — Solução: export ${OPT_IN_VAR}=1 and ${KEY_VAR} (or map it with --key-env NAME via scripts/live/with-keys.mjs) before running a paid validation`
}

/**
 * Replace every occurrence of each secret value with `[REDACTED]`.
 * @param {string} text arbitrary text (log line, report body).
 * @param {Iterable<string | undefined>} secrets secret values (empty values are ignored).
 * @returns {string} the redacted text.
 */
export function redact(text, secrets) {
  let out = String(text)
  for (const secret of secrets ?? []) {
    if (typeof secret !== 'string' || secret.length < 8) continue
    out = out.split(secret).join('[REDACTED]')
  }
  return out
}

/**
 * Throw when any secret VALUE appears in the text (canary by value, G3).
 * @param {string} text artifact content to scan.
 * @param {Iterable<string | undefined>} secrets secret values (empty values are ignored).
 * @param {string} [label] artifact name used in the error (never the value).
 * @returns {void}
 * @throws {Error} naming the artifact (not the secret) when a leak is detected.
 */
export function assertNoSecret(text, secrets, label = 'artifact') {
  const body = String(text)
  for (const secret of secrets ?? []) {
    if (typeof secret !== 'string' || secret.length < 8) continue
    if (body.includes(secret)) {
      throw new Error(`${label}: a secret value leaked into the artifact (value withheld)`)
    }
  }
}

/**
 * Collect the non-empty secret values of the environment (for redaction/scan).
 * @param {Record<string, string | undefined>} env environment map.
 * @param {readonly string[]} [names] variable names to collect (default key var).
 * @returns {string[]} the non-empty values, deduplicated.
 */
export function secretValues(env, names = [KEY_VAR]) {
  const values = new Set()
  for (const name of names) {
    const value = env[name]
    if (typeof value === 'string' && value.length > 0) values.add(value)
  }
  return [...values]
}

