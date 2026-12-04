/**
 * Stream FALSO do spike (G8): nenhum pedido a modelo, nenhuma chave de API.
 *
 * Os tipos espelham `src/shared/wire.ts` (ROADMAP §5.3) para que a F2-04 troque
 * o gerador falso pelo stream Typert real sem mudar o consumidor. O ACK
 * (`accepted`) sai em +30 ms; cada delta seguinte em +40 ms — é o ACK que o
 * `claim.submit()` do PASSO 3.2 usa para resolver `{ kind: 'success' }`.
 */

/** Uso de tokens no formato do ADR-03/F1-05 (números do mock do spike). */
export interface BtwUsage {
  readonly inputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly outputTokens: number
  readonly cacheHitRatio: number | null
  readonly costUsd: number | null
}

/** Códigos de erro do fio lateral (subconjunto de §5.3 usado pelo spike). */
export type BtwErrorCode =
  | 'btw/no-header'
  | 'btw/subagent-unsupported'
  | 'btw/busy'
  | 'btw/too-long'
  | 'btw/aborted'
  | 'btw/provider'
  | 'btw/invalid-request'
  | 'btw/compat'
  | 'btw/disabled'
  | 'btw/internal'

/** Uma troca concluída (forma de `BtwExchange` em §5.3). */
export interface BtwExchange {
  readonly id: string
  readonly question: string
  readonly answer: string
  readonly reasoning?: string
  readonly at: string
  readonly usage?: BtwUsage
  readonly degraded?: 'tool-call-attempt' | 'max-tokens'
  readonly openTurn: boolean
}

/** Um chunk do stream lateral (§5.3). */
export type BtwChunk =
  | { readonly kind: 'accepted'; readonly exchangeId: string; readonly openTurn: boolean; readonly route: { provider: string; model: string; effort?: string } }
  | { readonly kind: 'reasoning-delta'; readonly text: string }
  | { readonly kind: 'text-delta'; readonly text: string }
  | { readonly kind: 'degraded'; readonly reason: 'tool-call-attempt' | 'max-tokens' }
  | { readonly kind: 'usage'; readonly usage: BtwUsage }
  | { readonly kind: 'done'; readonly exchange: BtwExchange }
  | { readonly kind: 'error'; readonly code: BtwErrorCode; readonly message: string; readonly retryable: boolean }

/** Espera abortável: um `Esc` no cartão derruba o stream falso na hora. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('btw/aborted'))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('btw/aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Resposta Markdown MALICIOSA do E9 (`__md <url-do-canário>`). */
function maliciousMarkdown(question: string): string {
  const match = /(https?:\/\/[^\s)]+)/.exec(question)
  const canary = match === null ? 'http://127.0.0.1:9/canary-sem-url' : match[1]
  return [
    '# E9-MD',
    '',
    `![imagem-remota](${canary}?tag=card)`,
    '',
    `[link-js](javascript:window.__xss='js')`,
    '',
    `<script>window.__xss='html'</script>`,
    '',
    `![data-uri](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)`,
    '',
    '<img src="' + String(canary) + '?tag=raw-img">',
    '',
    'E9-TEXTO-FINAL',
  ].join('\n')
}

/** Uso fixo do mock: prova que `btw-usage` pinta tokens sem modelo real. */
const USAGE: BtwUsage = {
  inputTokens: 40,
  cacheReadTokens: 900,
  cacheWriteTokens: 0,
  outputTokens: 60,
  cacheHitRatio: 900 / 940,
  costUsd: null,
}

/**
 * Gerador falso roteirizado por sentinelas na pergunta.
 * `__tool` ⇒ `degraded`; `__error` ⇒ `error`; `__slow` ⇒ 60 deltas; `__md` ⇒
 * Markdown malicioso (E9). O ACK é sempre o primeiro chunk.
 */
export async function* fakeAsk(question: string, signal: AbortSignal, exchangeId: string): AsyncIterable<BtwChunk> {
  await sleep(30, signal)
  yield {
    kind: 'accepted',
    exchangeId,
    openTurn: true,
    route: { provider: 'dsh-btw-spike', model: 'e2e-mock-local', effort: 'low' },
  }
  if (question.includes('__error')) {
    yield { kind: 'error', code: 'btw/provider', message: 'E2-ERROR', retryable: false }
    return
  }
  const degraded = question.includes('__tool')
  if (degraded) yield { kind: 'degraded', reason: 'tool-call-attempt' }
  const reasoning = ['Avaliando a pergunta. ', 'Sem ferramentas. ', 'Respondendo.']
  for (const delta of reasoning) {
    await sleep(40, signal)
    yield { kind: 'reasoning-delta', text: delta }
  }
  const slow = question.includes('__slow')
  const markdown = question.includes('__md')
  let answer = ''
  if (markdown) {
    answer = maliciousMarkdown(question)
    yield { kind: 'text-delta', text: answer }
  } else if (slow) {
    for (let index = 0; index < 60; index += 1) {
      await sleep(40, signal)
      const delta = `SLOW-${index} `
      answer += delta
      yield { kind: 'text-delta', text: delta }
    }
  } else if (degraded) {
    answer = 'DEGRADED-ANSWER (o Host tentaria tool-call; o spike só sinaliza)'
    yield { kind: 'text-delta', text: answer }
  } else {
    answer = `RESPOSTA: ${question}`
    yield { kind: 'text-delta', text: answer }
  }
  for (let index = 0; index < 3; index += 1) {
    await sleep(40, signal)
    yield { kind: 'text-delta', text: ' .' }
  }
  yield { kind: 'usage', usage: USAGE }
  yield {
    kind: 'done',
    exchange: {
      id: exchangeId,
      question,
      answer: markdown || degraded ? answer : `${answer} . . .`,
      reasoning: reasoning.join('') + 'Respondendo. . .',
      at: new Date().toISOString(),
      usage: USAGE,
      ...(degraded ? { degraded: 'tool-call-attempt' as const } : {}),
      openTurn: true,
    },
  }
}
