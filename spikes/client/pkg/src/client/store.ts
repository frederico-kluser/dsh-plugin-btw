/**
 * Estado do spike, por `sessionId` (o dock também aparece em conversas
 * embedded: nada de estado global de sessão). Snapshot imutável + listeners é a
 * forma `HostObservable` que o slot transforma em hook `useBtw`.
 *
 * Máquina: `idle → accepting → streaming → done | error | degraded`; a trilha
 * de estados (`trail`) é o oráculo de E1 e sai em `__btwSpike.trail(sessionId)`.
 */
import { fakeAsk, type BtwChunk, type BtwExchange, type BtwUsage } from './fake-stream'

/** Os SEIS valores de `data-btw-state` (contrato da F2-04). */
export type BtwState = 'idle' | 'accepting' | 'streaming' | 'done' | 'error' | 'degraded'

/** Uma sessão no store. */
export interface BtwSessionState {
  state: BtwState
  question: string
  reasoning: string
  answer: string
  usage?: BtwUsage
  error?: { code: string; message: string }
  degraded?: 'tool-call-attempt' | 'max-tokens'
  exchangeId?: string
  hidden: boolean
  trail: BtwState[]
}

/** Snapshot inteiro do store (referência nova a cada mudança). */
export interface BtwSnapshot {
  sessions: Record<string, BtwSessionState>
  last: Record<string, BtwExchange>
  rawMode: boolean
  overlaySession: string | undefined
  rev: number
}

/** Estado inicial/limpo de uma sessão (também é o cartão ocioso no hero). */
export function idleSession(): BtwSessionState {
  return { state: 'idle', question: '', reasoning: '', answer: '', hidden: false, trail: [] }
}

/** Store do spike: uma instância por plugin (raiz), chaveada por sessão. */
export function createStore(): {
  getSnapshot: () => BtwSnapshot
  subscribe: (listener: () => void) => () => void
  start: (sessionId: string, question: string) => Promise<void>
  cancel: (sessionId: string) => void
  hide: (sessionId: string) => void
  clear: (sessionId: string) => void
  reopen: (sessionId: string) => void
  copy: (sessionId: string) => void
  setRawMode: (on: boolean) => void
  openOverlay: (sessionId: string) => void
  closeOverlay: () => void
} {
  let snapshot: BtwSnapshot = { sessions: {}, last: {}, rawMode: false, overlaySession: undefined, rev: 0 }
  const listeners = new Set<() => void>()
  const controllers = new Map<string, AbortController>()
  const ackWaiters = new Map<string, { resolve: () => void; reject: (error: unknown) => void }>()

  const emit = (): void => {
    snapshot = { ...snapshot, rev: snapshot.rev + 1 }
    for (const listener of [...listeners]) listener()
  }
  const sessionOf = (sessionId: string): BtwSessionState => snapshot.sessions[sessionId] ?? idleSession()
  const patch = (sessionId: string, change: (current: BtwSessionState) => BtwSessionState): void => {
    const next = change({ ...sessionOf(sessionId) })
    snapshot = { ...snapshot, sessions: { ...snapshot.sessions, [sessionId]: next } }
    emit()
  }
  /** Transição de estado que também registra a trilha (sem repetições consecutivas). */
  const setState = (
    sessionId: string,
    state: BtwState,
    change: Partial<BtwSessionState> = {},
  ): void => {
    patch(sessionId, (current) => ({
      ...current,
      ...change,
      state,
      trail: current.trail[current.trail.length - 1] === state ? current.trail : [...current.trail, state],
    }))
  }
  const settleAck = (sessionId: string, error?: unknown): void => {
    const waiter = ackWaiters.get(sessionId)
    if (waiter === undefined) return
    ackWaiters.delete(sessionId)
    if (error === undefined) waiter.resolve()
    else waiter.reject(error)
  }

  const applyChunk = (sessionId: string, chunk: BtwChunk, question: string): void => {
    switch (chunk.kind) {
      case 'accepted':
        setState(sessionId, 'streaming', { exchangeId: chunk.exchangeId })
        settleAck(sessionId)
        return
      case 'reasoning-delta':
        patch(sessionId, (current) => ({ ...current, reasoning: current.reasoning + chunk.text }))
        return
      case 'text-delta':
        patch(sessionId, (current) => ({ ...current, answer: current.answer + chunk.text }))
        return
      case 'degraded':
        setState(sessionId, 'degraded', { degraded: chunk.reason })
        return
      case 'usage':
        patch(sessionId, (current) => ({ ...current, usage: chunk.usage }))
        return
      case 'error':
        patch(sessionId, (current) => {
          const state: BtwState = 'error'
          return {
            ...current,
            error: { code: chunk.code, message: chunk.message },
            state,
            trail: current.trail[current.trail.length - 1] === state ? current.trail : [...current.trail, state],
          }
        })
        settleAck(sessionId, new Error(chunk.message))
        return
      case 'done': {
        const exchange = chunk.exchange
        const current = sessionOf(sessionId)
        const degraded = current.degraded
        const finalState: BtwState = degraded === undefined ? 'done' : 'degraded'
        snapshot = {
          ...snapshot,
          last: { ...snapshot.last, [sessionId]: exchange },
          sessions: {
            ...snapshot.sessions,
            [sessionId]: {
              ...current,
              state: finalState,
              question: exchange.question,
              answer: exchange.answer,
              reasoning: exchange.reasoning ?? current.reasoning,
              usage: exchange.usage ?? current.usage,
              trail: current.trail[current.trail.length - 1] === finalState ? current.trail : [...current.trail, finalState],
            },
          },
        }
        emit()
        return
      }
      default: {
        // V4: o chunk é extensível; o desconhecido é registrado, nunca lança.
        console.warn('[dsh-btw-spike] chunk desconhecido', chunk)
        return
      }
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** Dispara o stream falso; a Promise resolve no ACK (`accepted`), NUNCA no fim. */
    start: (sessionId, question) => {
      controllers.get(sessionId)?.abort()
      const controller = new AbortController()
      controllers.set(sessionId, controller)
      const exchangeId = `spike-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      snapshot = {
        ...snapshot,
        sessions: {
          ...snapshot.sessions,
          [sessionId]: {
            ...idleSession(),
            state: 'accepting',
            question,
            exchangeId,
            trail: ['accepting'],
          },
        },
      }
      emit()
      const ack = new Promise<void>((resolve, reject) => {
        ackWaiters.set(sessionId, { resolve, reject })
      })
      void (async () => {
        try {
          for await (const chunk of fakeAsk(question, controller.signal, exchangeId)) {
            if (controller.signal.aborted) break
            applyChunk(sessionId, chunk, question)
          }
        } catch (error) {
          if (controller.signal.aborted) return
          settleAck(sessionId, error)
          console.warn('[dsh-btw-spike] stream falso falhou', error)
        } finally {
          if (controllers.get(sessionId) === controller) controllers.delete(sessionId)
        }
      })()
      return ack
    },
    cancel: (sessionId) => {
      controllers.get(sessionId)?.abort()
      controllers.delete(sessionId)
      settleAck(sessionId, new Error('btw/aborted'))
      const current = sessionOf(sessionId)
      if (current.state === 'accepting' || current.state === 'streaming' || current.state === 'degraded') {
        setState(sessionId, 'done', { answer: current.answer })
      }
    },
    hide: (sessionId) => {
      patch(sessionId, (current) => ({ ...current, hidden: true }))
    },
    clear: (sessionId) => {
      controllers.get(sessionId)?.abort()
      controllers.delete(sessionId)
      settleAck(sessionId, new Error('btw/aborted'))
      patch(sessionId, () => idleSession())
    },
    reopen: (sessionId) => {
      const last = snapshot.last[sessionId]
      if (last === undefined) {
        patch(sessionId, (current) => ({ ...current, hidden: false }))
        setState(sessionId, 'done')
        return
      }
      patch(sessionId, (current) => ({
        ...current,
        hidden: false,
        state: 'done',
        question: last.question,
        answer: last.answer,
        reasoning: last.reasoning ?? '',
        usage: last.usage,
        error: undefined,
        degraded: last.degraded,
        trail: current.trail[current.trail.length - 1] === 'done' ? current.trail : [...current.trail, 'done'],
      }))
    },
    copy: (sessionId) => {
      const text = sessionOf(sessionId).answer
      void globalThis.navigator?.clipboard?.writeText(text).catch(() => {
        /* clipboard pode exigir gesto/permissão: o spike não falha por isso */
      })
    },
    setRawMode: (on) => {
      snapshot = { ...snapshot, rawMode: on }
      emit()
    },
    openOverlay: (sessionId) => {
      snapshot = { ...snapshot, overlaySession: sessionId }
      emit()
    },
    closeOverlay: () => {
      snapshot = { ...snapshot, overlaySession: undefined }
      emit()
    },
  }
}

/** Tipo do store (para os componentes e o `ctx.slots.register({ inject })`). */
export type BtwStore = ReturnType<typeof createStore>
