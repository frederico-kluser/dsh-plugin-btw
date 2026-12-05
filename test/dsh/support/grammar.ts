/**
 * Gramática do stream do `/btw` (ROADMAP F1-09, PASSO 1): oráculo reutilizável
 * por todas as suítes de invariantes.
 *
 * Regras (fonte: `src/shared/wire.ts` + F1-07):
 * - a lista nunca é vazia;
 * - `accepted` é SEMPRE o 1.º chunk, exceto a recusa antes da admissão, que é
 *   UM único chunk `error` (sem `accepted`);
 * - exatamente UM terminal `done`|`error`, e ele é o ÚLTIMO chunk;
 * - existe no máximo um `usage`, e ele vem ANTES do `done`;
 * - nada é emitido depois do terminal (consequência do anterior);
 * - `accepted` nunca reaparece no meio.
 *
 * Este módulo é PURO: nenhum import de valor do DSH (roda no `pnpm test` sem
 * checkout, como o teste estático da F1-09 exige).
 */

import assert from 'node:assert/strict'
import type { BtwChunk } from '../../../src/shared/wire.ts'

/** Handle do gerador devolvido por `BtwCore.ask()`. */
export type BtwStream = AsyncGenerator<BtwChunk, void, void>

/** Tipos de chunk na ordem de chegada (rótulos legíveis para os erros). */
export function kindsOf(chunks: readonly BtwChunk[]): string[] {
  return chunks.map(chunk => chunk.kind)
}

/**
 * Drena um gerador de chunks até o fim.
 * @param gen - o gerador (`BtwCore.ask()`).
 * @returns todos os chunks, na ordem.
 */
export async function collect(gen: BtwStream | AsyncIterable<BtwChunk>): Promise<BtwChunk[]> {
  const chunks: BtwChunk[] = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

/**
 * Valida a gramática do stream; falha nomeando a sequência observada.
 * @param chunks - os chunks colhidos de `BtwCore.ask()`.
 */
export function assertGrammar(chunks: readonly BtwChunk[]): void {
  const kinds = kindsOf(chunks)
  const shown = kinds.join(', ')
  assert.ok(chunks.length > 0, 'stream vazio: o gerador deveria emitir ao menos um chunk')

  const terminals = chunks.filter(chunk => chunk.kind === 'done' || chunk.kind === 'error')
  assert.equal(terminals.length, 1, `exatamente um terminal done|error (kinds: ${shown})`)
  const terminal = terminals[0] as BtwChunk
  assert.equal(chunks.at(-1)?.kind, terminal.kind, `o terminal ${terminal.kind} tem de ser o último chunk (kinds: ${shown})`)

  const acceptedIndices: number[] = []
  chunks.forEach((chunk, index) => {
    if (chunk.kind === 'accepted') acceptedIndices.push(index)
  })
  assert.ok(acceptedIndices.length <= 1, `no máximo um accepted (kinds: ${shown})`)
  if (acceptedIndices.length === 1) {
    assert.equal(acceptedIndices[0], 0, `accepted tem de ser o 1.º chunk (kinds: ${shown})`)
  } else {
    // Sem accepted só existe a recusa antes da admissão: 1 único chunk de erro.
    assert.equal(chunks.length, 1, `sem accepted, a recusa tem de ser UM único chunk (kinds: ${shown})`)
    assert.equal(terminal.kind, 'error', `sem accepted, o único chunk tem de ser error (kinds: ${shown})`)
  }

  const usageIndices: number[] = []
  chunks.forEach((chunk, index) => {
    if (chunk.kind === 'usage') usageIndices.push(index)
  })
  assert.ok(usageIndices.length <= 1, `no máximo um usage (kinds: ${shown})`)
  const doneIndex = chunks.findIndex(chunk => chunk.kind === 'done')
  if (usageIndices.length === 1 && doneIndex >= 0) {
    assert.ok((usageIndices[0] as number) < doneIndex, `usage vem antes de done (kinds: ${shown})`)
  }
}

/** Extrai o `accepted` (exige que seja o primeiro chunk). */
export function asAccepted(chunks: readonly BtwChunk[]): Extract<BtwChunk, { kind: 'accepted' }> {
  const first = chunks[0]
  assert.equal(first?.kind, 'accepted', `esperava accepted, veio ${first?.kind ?? 'nada'}`)
  return first as Extract<BtwChunk, { kind: 'accepted' }>
}

/** Extrai o terminal `done` (exige que seja o último chunk). */
export function asDone(chunks: readonly BtwChunk[]): Extract<BtwChunk, { kind: 'done' }> {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'done', `esperava done, veio ${kindsOf(chunks).join(', ')}`)
  return last as Extract<BtwChunk, { kind: 'done' }>
}

/** Extrai o terminal `error` (exige que seja o último chunk). */
export function asError(chunks: readonly BtwChunk[]): Extract<BtwChunk, { kind: 'error' }> {
  const last = chunks.at(-1)
  assert.equal(last?.kind, 'error', `esperava error, veio ${kindsOf(chunks).join(', ')}`)
  return last as Extract<BtwChunk, { kind: 'error' }>
}

/**
 * Exige a recusa antes da admissão: um único chunk `error` com código e
 * `retryable` dados.
 * @param chunks - chunks colhidos.
 * @param code - código estável esperado.
 * @param retryable - valor esperado de `retryable` (omitido = não checa).
 * @returns o chunk `error`.
 */
export function singleError(
  chunks: readonly BtwChunk[],
  code: string,
  retryable?: boolean,
): Extract<BtwChunk, { kind: 'error' }> {
  assert.equal(chunks.length, 1, `recusa deveria ter 1 chunk (kinds: ${kindsOf(chunks).join(', ')})`)
  const chunk = asError(chunks)
  assert.equal(chunk.code, code)
  if (retryable !== undefined) assert.equal(chunk.retryable, retryable)
  return chunk
}
