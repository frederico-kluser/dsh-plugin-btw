/**
 * Declarações mínimas do descritor MANUAL do plano B (sem gerador Typert).
 *
 * Reproduz o que o gerador emitiria no plano A: a contribuição montável com o
 * namespace `btw` e os métodos tipados, para o consumidor compilar contra o
 * MESMO especificador `dsh-btw-spike-typert/remote` nos dois planos.
 */

import type {
  RemoteResult,
  RemoteStreamHandle,
  TypertRemoteInfo,
} from '@deepseek-ai/dsh-typert-protocol'
import type {
  BtwAskRequest,
  BtwChunk,
  BtwExchange,
  BtwPromoteReceipt,
  BtwStatus,
  ProbeLog,
  SpikeStartResult,
  SpikeUnaryResult,
  SpikeWatchItem,
} from 'dsh-btw-spike-typert/types'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteNamespace$627477 {
    ask: (sessionId: string, request: BtwAskRequest, signal?: AbortSignal) => RemoteStreamHandle<BtwChunk, never>
    list: (sessionId: string) => Promise<RemoteResult<BtwExchange[]>>
    clear: (sessionId: string) => Promise<RemoteResult<void>>
    status: (sessionId: string) => Promise<RemoteResult<BtwStatus>>
    promote: (sessionId: string, exchangeId: string) => Promise<RemoteResult<BtwPromoteReceipt>>
    spikeProbe: (sessionId: string) => Promise<RemoteResult<ProbeLog>>
    spikeStart: (sessionId: string, count: number, delayMs: number) => Promise<RemoteResult<SpikeStartResult>>
    spikeWatch: (sessionId: string, exchangeId: string, signal?: AbortSignal) => RemoteStreamHandle<SpikeWatchItem, never>
    spikeCancel: (sessionId: string, exchangeId: string) => Promise<RemoteResult<boolean>>
    spikeUnary: (sessionId: string, delayMs: number, signal?: AbortSignal) => Promise<RemoteResult<SpikeUnaryResult>>
  }

  interface TypertRemoteNamespaceMap {
    btw: TypertRemoteNamespace$627477
  }
}

export declare const TYPERT_REMOTE: TypertRemoteInfo
export default TYPERT_REMOTE

