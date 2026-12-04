/**
 * Variante SÓ do experimento M9 (`gen-typert.mjs --with-lookup`): o lookup
 * `agent: Agent` que o Gateway resolve por cold-resume. O plugin real usa
 * `sessionId: string` (Q14); esta classe existe para registrar se o gerador
 * aceita o lookup fora do monorepo — e, se aceitar, comparar no runtime.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { BtwAskRequest, BtwChunk } from './types.ts'

/** Serviço de comparação: namespace próprio para não colidir com `btw`. */
export class BtwLookupVariant extends TypertRemoteService {
  static inject = ['agents', 'typert']

  constructor(ctx: Context) {
    super(ctx, 'btwLookup', { namespace: 'btwLookup' })
  }

  /** Espelho do `ask` com lookup `agent` (wire `agentId`) em vez de `sessionId`. */
  @Remote({ mode: 'stream' })
  async *spikeAskViaAgent(agent: Agent, request: BtwAskRequest, signal: AbortSignal): AsyncIterable<BtwChunk> {
    signal.throwIfAborted()
    yield { kind: 'accepted', exchangeId: `lookup-${String(agent.id)}`, openTurn: false, route: { provider: 'spike', model: 'lookup' } }
    yield {
      kind: 'done',
      exchange: {
        id: `lookup-${String(agent.id)}`,
        question: typeof request.question === 'string' ? request.question : '',
        answer: 'lookup-variant',
        at: new Date().toISOString(),
        openTurn: false,
      },
    }
  }
}

export default BtwLookupVariant

