/**
 * FIXTURE DE COMPILAÇÃO do consumidor da API pública (ROADMAP F4-01, PASSO 7).
 *
 * Este arquivo NÃO é executado por nenhum teste (`node --test` só varre
 * `test/**` com o sufixo de teste): ele existe para o `typecheck` provar que um consumidor
 * TUI/CLI consegue usar `ctx.btw` sem `any` e sem conhecer nada do Host. A
 * F4-05 copia o bloco `consumer-snippet` VERBATIM para `docs/INTEGRATION.md`.
 *
 * O que ele prova:
 * - `import type {} from '../src/index.ts'` faz a augmentação
 *   `interface Context { btw: BtwApi }` valer neste programa;
 * - `ask()` devolve `AsyncIterable<BtwChunk>` e o consumidor usa um `switch`
 *   NÃO exaustivo (`default: break`), porque o fio é extensível (API estável:
 *   campos novos são compatíveis);
 * - `list()`/`clear()`/`status()` são síncronos e tipados; `status()` traz
 *   `apiVersion` e `fallbackCommand`;
 * - `promote()` rejeita com `Error & { code: BtwErrorCode }` (documentado).
 */

// BEGIN consumer-snippet
import type {} from '../src/index.ts'
import type { BtwErrorCode, BtwChunk } from '../src/shared/api.ts'
import type { Context } from '@deepseek-ai/cordis'

/** Plugin de TUI/CLI: o serviço público é injetado pelo Cordis. */
export const inject = ['btw']

/** `true` para o chunk terminal (o consumidor para de ler depois dele). */
export function isTerminal(chunk: BtwChunk): boolean {
  return chunk.kind === 'done' || chunk.kind === 'error'
}

/**
 * Consome UMA pergunta lateral e devolve a resposta final.
 * @param ctx - contexto do plugin de TUI/CLI (com `ctx.btw`).
 * @param sessionId - sessão-pai viva.
 * @param question - pergunta lateral.
 * @param signal - `AbortSignal` do consumidor (cancela a pergunta).
 * @returns a resposta final (`''` quando não houve `text-delta`/`done`).
 */
export async function askOnce(
  ctx: Context,
  sessionId: string,
  question: string,
  signal: AbortSignal,
): Promise<string> {
  let answer = ''
  for await (const chunk of ctx.btw.ask(sessionId, question, { signal })) {
    switch (chunk.kind) {
      case 'text-delta':
        answer += chunk.text
        break
      case 'done':
        answer = chunk.exchange.answer
        break
      case 'error':
        throw new Error(`${chunk.code}: ${chunk.message}`)
      default:
        // NÃO faça switch exaustivo: kinds novos no fio são compatíveis.
        break
    }
  }
  return answer
}

/** Fotografia da API pública para a barra de estado da TUI/CLI. */
export interface BtwTuiSnapshot {
  readonly apiVersion: number
  readonly compat: 'ok' | 'degraded'
  readonly fallbackRegistered: boolean
  readonly total: number
  readonly lastAnswer: string | undefined
}

/**
 * Lê `status`/`list` e usa `clear` quando o fio está vazio (tecla "x" da TUI).
 * @param ctx - contexto do plugin de TUI/CLI (com `ctx.btw`).
 * @param sessionId - sessão-pai.
 * @returns o snapshot da barra de estado.
 */
export function tuiSnapshot(ctx: Context, sessionId: string): BtwTuiSnapshot {
  const status = ctx.btw.status(sessionId)
  const exchanges = ctx.btw.list(sessionId)
  if (exchanges.length === 0) ctx.btw.clear(sessionId)
  return {
    apiVersion: status.apiVersion,
    compat: status.compat,
    fallbackRegistered: status.fallbackCommand.registered,
    total: exchanges.length,
    lastAnswer: exchanges.at(-1)?.answer,
  }
}

/**
 * Promove a última troca a subagente (tecla "f"); `undefined` sem troca.
 * A promoção rejeita com `Error & { code: BtwErrorCode }` — o consumidor
 * apresenta `error.code`/`error.message` e NÃO repete sozinho.
 * @param ctx - contexto do plugin de TUI/CLI (com `ctx.btw`).
 * @param sessionId - sessão-pai viva.
 * @param signal - reservado (a promoção tem `AbortController` próprio).
 * @returns `{ childId, name }` do subagente, ou `undefined` sem troca.
 */
export async function promoteLast(
  ctx: Context,
  sessionId: string,
  signal: AbortSignal,
): Promise<{ readonly childId: string; readonly name: string } | undefined> {
  const last = ctx.btw.list(sessionId).at(-1)
  if (last === undefined) return undefined
  try {
    return await ctx.btw.promote(sessionId, last.id, { signal })
  } catch (error) {
    const code = (error as Error & { code?: BtwErrorCode }).code
    throw new Error(`promoção recusada (${code ?? 'btw/internal'}): ${(error as Error).message}`)
  }
}
// END consumer-snippet
