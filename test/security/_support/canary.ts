/**
 * Canários FALSOS e scanner POR VALOR (F5-04/S5; skill de testes §12).
 *
 * Nenhum valor aqui é (nem pode ser) um segredo real: são strings geradas com
 * prefixo reconhecível (`sk-btw-canary-<hex>`) e um id de caso. O scanner procura
 * o VALOR (e as formas `base64`, `encodeURIComponent` e os últimos 10 chars) em
 * qualquer texto — nunca por NOME de variável. As funções devolvem apenas
 * CONTAGENS para que a mensagem de falha não precise imprimir o valor.
 */

/** Um canário falso com id estável e formas derivadas de busca. */
export interface Canary {
  /** Identificador do papel do canário (`api-key`, `bearer`, `question`, …). */
  readonly id: string
  /** Valor falso em claro. */
  readonly value: string
  /** Formas derivadas que também não podem vazar (base64/percent/last-10). */
  readonly needles: readonly string[]
}

/** Hex determinístico (sem `Math.random`) a partir de uma seed simples. */
function hex(seed: number, length: number): string {
  let state = seed >>> 0
  let output = ''
  while (output.length < length) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    output += state.toString(16).padStart(8, '0')
  }
  return output.slice(0, length)
}

/**
 * Deriva as formas de busca de um valor (valor, base64, encodeURIComponent,
 * últimos 10 chars).
 * @param value - valor canário.
 * @returns needles (sem duplicatas, sem formas triviais).
 */
export function needlesOf(value: string): readonly string[] {
  const forms = new Set<string>([value])
  try {
    forms.add(Buffer.from(value, 'utf8').toString('base64'))
  } catch {
    /* base64 nunca deve falhar; se falhar, o valor em claro basta */
  }
  try {
    forms.add(encodeURIComponent(value))
  } catch {
    /* idem */
  }
  if (value.length > 10) forms.add(value.slice(-10))
  return [...forms].filter(form => form.length >= 8)
}

/**
 * Cria um canário falso.
 * @param id - papel do canário.
 * @param seed - seed do hex.
 * @param prefix - prefixo do valor (default `sk-btw-canary-`).
 * @returns o canário com as formas de busca.
 */
export function makeCanary(id: string, seed: number, prefix = 'sk-btw-canary-'): Canary {
  const value = `${prefix}${hex(seed, 32)}`
  return { id, value, needles: needlesOf(value) }
}

/** Conjunto de canários usado pela suíte S5 (todos falsos). */
export function makeCanaries(): {
  readonly apiKey: Canary
  readonly bearer: Canary
  readonly queryToken: Canary
  readonly prompt: Canary
  readonly all: readonly Canary[]
  readonly needles: readonly string[]
} {
  const apiKey = makeCanary('api-key', 0xcafe0001)
  const bearer = makeCanary('bearer-token', 0xcafe0002, 'sk-btw-bearer-')
  const queryToken = makeCanary('query-token', 0xcafe0003, 'sk-btw-query-')
  const prompt = makeCanary('prompt-canary', 0xcafe0004, 'PROMPT-CANARY-')
  const all = [apiKey, bearer, queryToken, prompt]
  const needles = all.flatMap(canary => canary.needles)
  return { apiKey, bearer, queryToken, prompt, all, needles }
}

/** Uma ocorrência contada (canal + canário), SEM o valor. */
export interface CanaryHit {
  /** Canal onde apareceu. */
  readonly channel: string
  /** Id do canário. */
  readonly canary: string
  /** Quantas ocorrências. */
  readonly count: number
}

/**
 * Conta as ocorrências de cada canário num texto (ou lista de linhas).
 * @param text - texto a varrer.
 * @param canaries - canários esperados.
 * @param channel - rótulo do canal (para o relatório).
 * @returns hits com contagem > 0 (nunca inclui o valor).
 */
export function countCanaries(
  text: string,
  canaries: readonly Canary[],
  channel = 'output',
): readonly CanaryHit[] {
  const hits: CanaryHit[] = []
  for (const canary of canaries) {
    let count = 0
    for (const needle of canary.needles) {
      if (needle === '') continue
      let index = text.indexOf(needle)
      while (index >= 0) {
        count += 1
        index = text.indexOf(needle, index + needle.length)
      }
    }
    if (count > 0) hits.push({ channel, canary: canary.id, count })
  }
  return hits
}

/**
 * Scanner reutilizável: acumula hits de vários canais e expõe `total`/`report`.
 */
export class CanaryScanner {
  readonly #canaries: readonly Canary[]
  readonly #hits: CanaryHit[] = []

  /** @param canaries - canários a procurar. */
  constructor(canaries: readonly Canary[]) {
    this.#canaries = canaries
  }

  /**
   * Varre um texto/canal e acumula.
   * @param text - conteúdo.
   * @param channel - rótulo do canal.
   * @returns esta instância (encadeável).
   */
  scan(text: string, channel: string): this {
    this.#hits.push(...countCanaries(text, this.#canaries, channel))
    return this
  }

  /** Hits acumulados (sem valores). */
  get hits(): readonly CanaryHit[] {
    return this.#hits
  }

  /** Total de ocorrências. */
  get total(): number {
    return this.#hits.reduce((sum, hit) => sum + hit.count, 0)
  }

  /** Relatório legível e SEM segredo (só id/canal/contagem). */
  report(): string {
    if (this.#hits.length === 0) return '0 canary hits'
    return this.#hits.map(hit => `${hit.canary}@${hit.channel}×${hit.count}`).join(', ')
  }
}

/**
 * Regex genéricos que nunca podem casar com material de segredo na saída
 * (defesa em profundidade além dos canários por valor).
 */
export const GENERIC_SECRET_PATTERNS: readonly { readonly label: string; readonly pattern: RegExp }[] = Object.freeze([
  { label: 'sk-', pattern: /\bsk-[A-Za-z0-9_-]{16,}/gu },
  { label: 'bearer', pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gu },
  { label: 'query-token', pattern: /[?&](?:token|key|access_token|api_key)=[^&\s"'`]+/gu },
  { label: 'private-key', pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/gu },
])

/**
 * Conta casamentos dos padrões genéricos de segredo.
 * @param text - texto a varrer.
 * @returns pares (rótulo, contagem) > 0.
 */
export function countGenericSecrets(text: string): readonly { readonly label: string; readonly count: number }[] {
  const results: { label: string; count: number }[] = []
  for (const { label, pattern } of GENERIC_SECRET_PATTERNS) {
    pattern.lastIndex = 0
    const matches = text.match(pattern)
    if (matches !== null && matches.length > 0) results.push({ label, count: matches.length })
  }
  return results
}
