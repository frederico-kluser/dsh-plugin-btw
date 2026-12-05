/**
 * Consumidor de TIPOS do artefato instalado — o mesmo arquivo vale nos dois
 * planos (`dsh-btw-spike-typert/remote` é o especificador importado pelo
 * cliente). Compilado com `tsc --noEmit` contra a instalação em
 * `spikes/typert/node_modules/dsh-btw-spike-typert` (symlink para o pacote
 * construído): é o teste de que `exports`/`types` estão corretos.
 */

import type { TypertClientRemote, TypertRemoteMethod } from '@deepseek-ai/dsh-typert-protocol'
import remote from 'dsh-btw-spike-typert/remote'
import type { BtwAskRequest, BtwChunk, BtwExchange, BtwStatus } from 'dsh-btw-spike-typert/types'

/** O handle bruto do `ask`: AsyncIterable + dispose (contrato do cliente). */
export async function askRaw(client: TypertClientRemote, sessionId: string): Promise<BtwChunk[]> {
  const request: BtwAskRequest = { question: 'echo:2:0', clientRequestId: 'consumer-1' }
  const handle = client.btw.ask(sessionId, request)
  const chunks: BtwChunk[] = []
  try {
    for await (const chunk of handle) chunks.push(chunk)
  } finally {
    handle.dispose()
  }
  return chunks
}

/** O helper `invoke` do artefato, com a entrada nomeada que o Typert gera. */
export async function askViaMethods(client: TypertClientRemote, sessionId: string): Promise<void> {
  const ask = remote.methods['btw/ask'] as TypertRemoteMethod<object, unknown, 'stream'>
  const handle = ask.invoke(client, {
    sessionId,
    request: { question: 'echo:2:0', clientRequestId: 'consumer-2' },
  })
  for await (const chunk of handle) void chunk
  handle.dispose()
}

/** Unários tipados: o `RemoteResult` força o branch de erro no lugar. */
export async function statusOf(client: TypertClientRemote, sessionId: string): Promise<BtwStatus | undefined> {
  const result = await client.btw.status(sessionId)
  return result.ok ? result.value : undefined
}

/** O tipo do resultado unário atravessa o artefato. */
export async function listOf(client: TypertClientRemote, sessionId: string): Promise<BtwExchange[]> {
  const result = await client.btw.list(sessionId)
  return result.ok ? result.value : []
}

