/**
 * Fonte `/btw` na pipeline oficial `ui-input-trigger` (RC-25/RC-26) + a fonte
 * RIVAL do E3.
 *
 * Regras do contrato que o spike exercita:
 * - `matchSpace` é síncrono e pollado por `order` (nossa fonte = −10 ⇒ vence no
 *   Espaço; é o que cria o "chip" de comando);
 * - `matchEnter` é pollado por ORDEM DE REGISTRO e o primeiro ≠ `undefined`
 *   vence; a fonte SEMPRE reclama `/btw…` (nunca `undefined`) para o rascunho
 *   não cair no modelo;
 * - `{ claim }` + `submit()` resolvendo `{ kind: 'success' }` limpa o
 *   rascunho; `{ kind: 'error' }`/exceção retém o rascunho e mostra aviso;
 * - `submit()` resolve no ACK (1º chunk `accepted`), nunca no fim do stream.
 *
 * O CASO DA ORDEM: `localStorage.btwSpikeOrder = 'early' | 'late'` registra a
 * fonte direto no `apply` (cedo) ou dentro de `ctx.inject(['commandUi'], …)`
 * (tarde, depois do serviço de comandos); `localStorage.btwSpikeRival =
 * 'before' | 'after'` registra a fonte rival ANTES ou DEPOIS da nossa (ausente
 * = não registrada). Ver E3.
 */
import type { BtwStore } from './store'

/** Tradução já bindada do namespace `dsh-btw`. */
export type Translate = (key: string, params?: Record<string, unknown>) => string

/** Um `CommandClaim` mínimo (§5.3 / contrato de `ui-conversation`). */
export interface SpikeClaim {
  readonly name: string
  readonly token: string
  readonly hint?: string
  submit: (args: string) => Promise<{ kind: 'success' | 'error'; text?: string }>
}

/** Contexto da sessão que os hooks da fonte recebem (só `sessionId`). */
interface SessionProjection {
  readonly sessionId: string
}

/** Serviço `sessions` do cliente (o spike só lê o snapshot da sessão). */
interface SessionsLike {
  binding?: (sessionId: string) => { session?: { getSnapshot?: () => { subagent?: unknown } } } | undefined
}

/** Serviço `inputTriggers` (não catalogado; RC-25). */
interface InputTriggersLike {
  registerSource: (source: Record<string, unknown>) => () => void
}

/** Contexto mínimo de um `ctx.inject` (derived scope do cordis). */
interface ScopeLike {
  inputTriggers: InputTriggersLike
  effect: (callback: () => () => void, label: string) => void
  get: (name: string) => unknown
}

/** Lê uma preferência do E3 sem explodir em contexto sem `localStorage`. */
function preference(key: string): string | undefined {
  try {
    const value = globalThis.localStorage?.getItem(key)
    return value === null || value === undefined ? undefined : value
  } catch {
    return undefined
  }
}

/** `true` para sessão de subagente (o ADR-14 recusa por padrão). */
function isSubagent(sessions: SessionsLike | undefined, sessionId: string): boolean {
  try {
    const binding = sessions?.binding?.(sessionId)
    const snapshot = binding?.session?.getSnapshot?.()
    return snapshot !== undefined && snapshot.subagent !== null && snapshot.subagent !== undefined
  } catch {
    return false
  }
}

/** Monta os registros da fonte de acordo com `btwSpikeOrder`/`btwSpikeRival` (E3). */
export function mountSources(
  ctx: { inject: (deps: string[], callback: (scope: ScopeLike) => void) => unknown; get: (name: string) => unknown },
  store: BtwStore,
  t: Translate,
): void {
  const order = preference('btwSpikeOrder') === 'late' ? 'late' : 'early'
  const rivalPreference = preference('btwSpikeRival')
  const rival = rivalPreference === 'before' ? 'before' : rivalPreference === 'after' ? 'after' : undefined
  const sessions = (): SessionsLike | undefined => ctx.get('sessions') as SessionsLike | undefined

  const registerPair = (scope: ScopeLike): (() => void) => {
    const disposers: Array<() => void> = []
    if (rival === 'before') disposers.push(registerRival(scope))
    disposers.push(registerOurs(scope, store, t, sessions))
    if (rival === 'after') disposers.push(registerRival(scope))
    return () => {
      for (const dispose of disposers.reverse()) dispose()
    }
  }

  if (order === 'late') {
    // "late": o serviço `commandUi` já existe ⇒ o registro sai depois da fonte
    // de comandos (a ordem de registro do matchEnter muda de lugar).
    ctx.inject(['inputTriggers', 'commandUi'], (scope) => {
      scope.effect(() => registerPair(scope), 'dsh-btw-spike: fonte /btw (late)')
    })
    return
  }
  ctx.inject(['inputTriggers'], (scope) => {
    scope.effect(() => registerPair(scope), 'dsh-btw-spike: fonte /btw (early)')
  })
}

/** A fonte `/btw` do spike. */
function registerOurs(
  scope: ScopeLike,
  store: BtwStore,
  t: Translate,
  sessions: () => SessionsLike | undefined,
): () => void {
  const claimFor = (sessionId: string): SpikeClaim => ({
    name: 'btw',
    token: '/btw ',
    hint: t('source.hint'),
    submit: async (args: string) => {
      const question = args.trim()
      if (question.includes('__fail')) return { kind: 'error', text: 'E2-FAIL' }
      if (question === '') {
        // `/btw` vazio reabre a última troca e limpa o rascunho.
        store.reopen(sessionId)
        return { kind: 'success' }
      }
      try {
        // Resolve no ACK: o rascunho limpa em ≤ 1 round-trip, o stream continua.
        await store.start(sessionId, question)
        return { kind: 'success' }
      } catch (error) {
        return { kind: 'error', text: `E2-SUBMIT:${error instanceof Error ? error.message : String(error)}` }
      }
    },
  })

  const source = {
    trigger: '/',
    name: 'dsh-btw',
    order: -10,
    showGroupTitle: false,
    candidates: async (session: SessionProjection, request: { position?: string; query: string }) => {
      if (request.position !== undefined && request.position !== 'leading') return []
      if (isSubagent(sessions(), session.sessionId)) return []
      const query = request.query.toLowerCase()
      if (query !== '' && !'btw'.startsWith(query)) return []
      return [
        {
          name: 'btw',
          label: 'btw',
          description: t('source.desc'),
          hint: t('source.hint'),
        },
      ]
    },
    onPick: (pick: { candidate: { name: string }; action?: string; session: SessionProjection }) => {
      if (pick.candidate.name !== 'btw') return undefined
      if (pick.action !== undefined && pick.action !== 'pick') return undefined
      return { claim: claimFor(pick.session.sessionId) }
    },
    // `matchSpace` é síncrono e pollado por `order`: token '/btw' ⇒ claim.
    matchSpace: (session: SessionProjection, token: string) => {
      if (token !== '/btw') return undefined
      return { claim: claimFor(session.sessionId) }
    },
    matchClaim: async (session: SessionProjection, token: string) => {
      if (token !== '/btw') return undefined
      return claimFor(session.sessionId)
    },
    // `matchEnter` SEMPRE reclama `/btw…` (erro, nunca `undefined`).
    matchEnter: async (
      session: SessionProjection,
      line: string,
      _signal: AbortSignal,
      envelope: { attachments: number },
    ) => {
      if (!/^\/btw(?:\s|$)/u.test(line)) return undefined
      if (isSubagent(sessions(), session.sessionId)) throw new Error('E2-SUBAGENT')
      if (envelope.attachments > 0) throw new Error('E2-ATTACH')
      if (line.includes('__throw')) throw new Error('E2-THROW')
      return { claim: claimFor(session.sessionId) }
    },
  }
  return scope.inputTriggers.registerSource(source)
}

/** Fonte rival do E3: mesmo gatilho, `order` 0 (perde o Espaço por `order`). */
function registerRival(scope: ScopeLike): () => void {
  const rivalClaim = (): SpikeClaim => ({
    name: 'rival',
    token: '/btw ',
    hint: 'rival',
    submit: async () => {
      try {
        globalThis.__rivalHit = true
      } catch {
        /* sem window: nada a marcar */
      }
      return { kind: 'success' }
    },
  })
  const source = {
    trigger: '/',
    name: 'dsh-btw-rival',
    order: 0,
    showGroupTitle: false,
    candidates: async () => [{ name: 'btw', label: 'btw rival' }],
    onPick: (pick: { candidate: { name: string }; session: SessionProjection }) =>
      pick.candidate.name === 'btw' ? { claim: rivalClaim() } : undefined,
    matchSpace: (session: SessionProjection, token: string) =>
      token === '/btw' ? { claim: rivalClaim() } : undefined,
    matchClaim: async (session: SessionProjection, token: string) =>
      token === '/btw' ? rivalClaim() : undefined,
    matchEnter: async (session: SessionProjection, line: string) =>
      /^\/btw(?:\s|$)/u.test(line) ? { claim: rivalClaim() } : undefined,
  }
  return scope.inputTriggers.registerSource(source)
}

declare global {
  // eslint-disable-next-line no-var
  var __rivalHit: boolean | undefined
}
