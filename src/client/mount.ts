/**
 * Montagem da UI do `/btw` no cliente (F2-02, PASSO 6; face estendida na
 * F3-03, PASSO 4).
 *
 * Duas camadas, como o molde `mountModsBand` do DSH:
 * 1. `apply`/`mountBtw` exige os serviços-base (`remote`, `slots`, `locale`),
 *    monta a contribuição Remote (`ctx.remote.$mount`) e só então cria o
 *    segundo `ctx.inject`;
 * 2. o `ctx.inject` tardio espera `remote.btw`, `sessions` e `inputTriggers`
 *    sem bloquear o boot (o `await` do fiber resolve mesmo PENDING) e roda
 *    `registerUi`, que é **tudo-ou-nada** com uma lista de desfazer explícita.
 *
 * Qualquer falha degrada com **no máximo UMA linha** `[dsh-btw] …` (nunca com
 * a pergunta nem dados de sessão) e **sem lançar**: o shell do DSH nunca cai
 * por causa do plugin.
 */

import { BASE_SERVICES, LATE_SERVICES, createWarner, isComplete, probeClient } from './compat.ts'
import type { BtwBaseService, ClientProbe } from './compat.ts'
import { BtwCard } from './BtwCard.tsx'
import { BtwIndicator, createExpandedHub, mountExpanded } from './BtwExpanded.tsx'
import type { ExpandedScope, ExpandedState } from './BtwExpanded.tsx'
import { newRequestId } from './ids.ts'
import { NS, dictionaries } from './locales.ts'
import { continuableAddress, createPromoteController } from './promote-ui.ts'
import type { PromoteController, PromoteSnapshot } from './promote-ui.ts'
import { createBtwSource } from './source.ts'
import { BtwStores } from './store.ts'
import type { BtwObservable, BtwRemoteApi, BtwTimers, BtwView } from './store.ts'

/**
 * Face que o slot entrega ao cartão via `inject.hooks` (a F2-05 amplia com o
 * expandido; a F3-03 com o fio lateral/follow-up).
 */
export interface BtwInjected {
  readonly hooks: {
    readonly btw: BtwObservable<BtwView>
    /** Estado do modo expandido (F2-05: o slot sintetiza `useExpanded`). */
    readonly expanded: BtwObservable<ExpandedState>
    /**
     * Estado da promoção `f` por troca (F3-05: o slot sintetiza `usePromote`).
     * Só existe quando o Remote do cliente expõe `promote`.
     */
    readonly promote?: BtwObservable<PromoteSnapshot>
  }
  cancel(): void
  hide(): void
  /** Reabre o cartão oculto (indicador "BTW em andamento…", F2-05). */
  reopen(): void
  /** Abre o modo expandido (botão `btw-expand`, F2-05). */
  expand(): void
  /** Envia um follow-up pelo mesmo fio (`store.ask`, F3-03). */
  follow(question: string): Promise<void>
  /** Limpa o fio (tecla `x`/botão `btw-clear`). */
  clear(): void
  /** Foca a linha `index` do fio (clique numa linha da *thread*). */
  focusAt(index: number): void
  /** Foca a troca anterior (`[`, `Shift+←`). */
  focusPrev(): void
  /** Foca a próxima troca (`]`, `Shift+→`). */
  focusNext(): void
  /** Hidrata `status` + `list` do Host (a store já chama em `reopen()`/ACK). */
  hydrate(): Promise<void>
  /** Descarta o fio local (modo `none`). */
  discard(): void
  /** Reenvia a mesma pergunta de um erro retentável (F4-03; botão `btw-retry`). */
  retry(): void
  /** Atualiza o rascunho do follow-up (sobrevive a ocultar/reabrir). */
  setFollowUpDraft(text: string): void
  /**
   * Promoção `f` da troca (F3-05; ausente quando o Remote não expõe `promote`
   * ⇒ a tecla e o botão não existem).
   */
  readonly promote?: (exchangeId: string) => void
  /**
   * Abre a conversa do subagente promovido (F3-05; ausente quando o serviço
   * `uiWorkspace` não está composto ⇒ a ação "Abrir subagente" não aparece).
   */
  readonly openSubagent?: (parentSessionId: string, childId: string) => void
}

/** Opções de montagem (injetáveis para teste; todas opcionais em produção). */
export interface MountOptions {
  newId?: () => string
  ackTimeoutMs?: number
  warn?: (line: string) => void
  waitMs?: number
  timers?: BtwTimers
  onState?: (state: 'ok' | 'waiting' | 'degraded', detail: string) => void
}

/** Chave do slot do compositor (declarado pelo `ui-conversation`). */
const SLOT_KEY = 'conversation.input.dock'
/** Id estável da célula do plugin no dock (prefixo `dsh-btw`). */
const SLOT_ID = 'dsh-btw'
/** Nome estável da fonte `/btw` (duplicata lança no DSH). */
const SOURCE_NAME = 'dsh-btw'
/** Ordem no dock (depois das entradas nativas; o spike F0-10 fixou 30). */
const SLOT_ORDER = 30
/** Slot do indicador "BTW em andamento…" (F2-05/E13). */
const INDICATOR_SLOT_KEY = 'conversation.composer.dock'
/** Ordem do indicador no dock do compositor (F2-05, PASSO 3). */
const INDICATOR_ORDER = 100
/** Espera padrão pelo segundo `inject` antes do aviso de serviço tardio. */
const DEFAULT_WAIT_MS = 15_000
/** Teto de caracteres da pergunta (ADR-14; a fonte F2-03 aplica). */
const MAX_QUESTION_CHARS = 8000

/** Temporizador padrão do cliente (browser/jsdom; os testes injetam outro). */
const DEFAULT_TIMERS: BtwTimers = {
  set(fn: () => void, ms: number): () => void {
    const handle = setTimeout(fn, ms)
    return () => { clearTimeout(handle) }
  },
}

/** Contexto Cordis mínimo que a montagem usa (sem tipos do DSH, ADR-11). */
interface MountContext {
  get(name: string): unknown
  effect?(body: () => () => void, label?: string): () => void
  inject?(deps: readonly string[], callback: (scope: unknown) => void): UiFiber
}

/** Fiber devolvido por `ctx.inject` (thenable + disposer). */
interface UiFiber extends PromiseLike<unknown> {
  dispose(): Promise<void> | void
}

/** `true` para objeto (funções inclusive). */
function isObjectLike(value: unknown): value is Record<string, unknown> {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
}

/** Nome da classe do erro, sem mensagem/stack (diagnóstico de 1 linha). */
function errorNameOf(error: unknown): string {
  if (error instanceof Error && error.name !== '') return error.name
  return 'Error'
}

/** Descarta um fiber de `ctx.inject` sem deixar rejeição solta (idempotente). */
function disposeFiber(fiber: UiFiber): void {
  try {
    const result = fiber.dispose()
    if (result !== undefined) void Promise.resolve(result).catch(() => {})
  } catch {
    /* o disposer do fiber já rodou */
  }
}

/** Lê o namespace `remote.btw`, sem lançar quando o getter do Cordis recusa. */
function btwNamespaceOf(ctx: unknown): BtwRemoteApi | undefined {
  if (!isObjectLike(ctx)) return undefined
  let candidate: unknown
  try {
    candidate = (ctx as { readonly remote?: { readonly btw?: unknown } }).remote?.btw
  } catch {
    candidate = undefined
  }
  if (candidate === undefined) {
    try {
      const get = (ctx as { get?: unknown }).get
      candidate = typeof get === 'function' ? (get as (name: string) => unknown).call(ctx, 'remote.btw') : undefined
    } catch {
      candidate = undefined
    }
  }
  if (!isObjectLike(candidate)) return undefined
  const api = candidate as Partial<BtwRemoteApi>
  if (typeof api.start !== 'function' || typeof api.watch !== 'function' || typeof api.cancel !== 'function'
    || typeof api.clear !== 'function') return undefined
  return candidate as unknown as BtwRemoteApi
}

/** Face mínima usada do serviço público `uiWorkspace` (navegação, F3-05). */
interface UiWorkspaceLike {
  openSession(target: unknown): void
}

/**
 * Lê `ctx.uiWorkspace.openSession` (catálogo público do cliente; F3-05) sem
 * lançar e SEM tornar o serviço obrigatório: um perfil sem ele degrada a ação
 * "Abrir subagente" (o subagente continua na seção Subagents do painel).
 * @param ctx - contexto do cliente (Cordis real ou falso nos testes).
 * @returns a face de navegação, ou `undefined` quando o serviço falta/malforma.
 */
function uiWorkspaceOf(ctx: unknown): UiWorkspaceLike | undefined {
  let candidate: unknown
  try {
    candidate = (ctx as { readonly uiWorkspace?: unknown }).uiWorkspace
  } catch {
    candidate = undefined
  }
  if (candidate === undefined) {
    try {
      const get = (ctx as { get?: unknown }).get
      candidate = typeof get === 'function' ? (get as (name: string) => unknown).call(ctx, 'uiWorkspace') : undefined
    } catch {
      candidate = undefined
    }
  }
  if (!isObjectLike(candidate)) return undefined
  const openSession = (candidate as { readonly openSession?: unknown }).openSession
  if (typeof openSession !== 'function') return undefined
  const workspace = candidate as { openSession: (target: unknown) => void }
  return {
    openSession(target: unknown): void {
      workspace.openSession(target)
    },
  }
}

/** Controlador + fonte observável da promoção de UMA sessão (F3-05). */
interface PromoteEntry {
  readonly controller: PromoteController
  readonly observable: BtwObservable<PromoteSnapshot>
}

/** Snapshot mínimo do catálogo `sessions.list` (campos usados pela UI). */
interface SessionListSnapshotLike {
  readonly ids: readonly string[]
  readonly phase: string
  /** `SessionSummary` por id — `retainedBy.mainView` diz quem está em tela. */
  readonly byId?: unknown
}

/** Catálogo observável de sessões (`sessions.list`). */
interface SessionListLike {
  getSnapshot(): SessionListSnapshotLike
  subscribe(listener: () => void): () => void
}

/** `true` quando o `sessions.list` tem a forma observável esperada. */
function isUsableList(value: unknown): value is SessionListLike {
  if (!isObjectLike(value)) return false
  const record = value as Record<string, unknown>
  return typeof record['getSnapshot'] === 'function' && typeof record['subscribe'] === 'function'
}

/** `true` quando os dois conjuntos têm exatamente os mesmos ids. */
function sameIds(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false
  for (const id of left) {
    if (!right.has(id)) return false
  }
  return true
}

/**
 * Deriva o conjunto observável de sessões NA TELA PRINCIPAL do catálogo
 * `sessions.list` (F2-06): `byId[id].retainedBy.mainView > 0`, o mesmo critério
 * do `ui-open-in-app`. O snapshot é memoizado por conteúdo (o consumidor pode
 * usá-lo como snapshot de `useSyncExternalStore` sem re-render infinito).
 * @param list - catálogo observável de sessões (já validado).
 * @returns o observável de ids em tela.
 */
function createOnScreenObservable(list: SessionListLike): BtwObservable<ReadonlySet<string>> {
  let cached: ReadonlySet<string> = new Set<string>()
  return {
    getSnapshot(): ReadonlySet<string> {
      const snapshot = list.getSnapshot()
      const byId = snapshot.byId
      const next = new Set<string>()
      if (isObjectLike(byId)) {
        for (const [sessionId, row] of Object.entries(byId)) {
          if (!isObjectLike(row)) continue
          const retainedBy = row['retainedBy']
          const mainView = isObjectLike(retainedBy) ? retainedBy['mainView'] : undefined
          if (typeof mainView === 'number' && mainView > 0) next.add(sessionId)
        }
      }
      if (!sameIds(cached, next)) cached = next
      return cached
    },
    subscribe(listener: () => void): () => void {
      return list.subscribe(listener)
    },
  }
}

/** `true` quando o serviço-base está entre os nomes quebrados do probe. */
function baseBroken(probe: ClientProbe, name: BtwBaseService): boolean {
  return probe.services[name] === undefined
}

/**
 * Gera o `clientRequestId` de fallback (F2-07): `btw-<UUID v4>` por
 * `getRandomValues`, que funciona também em HTTP simples de LAN (o UUID nativo
 * do browser é indefinido fora de contexto seguro — RC-38).
 * @returns o id da requisição (`btw-…`).
 */
const fallbackNewId = (): string => newRequestId()

/**
 * Monta a metade cliente do `/btw`.
 * @param ctx - contexto do cliente (Cordis real ou falso nos testes).
 * @param contribution - contribuição Typert (`dsh-btw-sidecar/remote`).
 * @param options - ids, tempos, timers, avisos e observador de estado.
 * @returns disposer idempotente (nunca lança).
 */
export async function mountBtw(ctx: unknown, contribution: unknown, options: MountOptions = {}): Promise<() => Promise<void>> {
  const warn = createWarner(options.warn ?? ((line) => { console.warn(line) }))
  const onState = options.onState
  const timers = options.timers ?? DEFAULT_TIMERS
  let disposed = false
  const emptyDisposer = async (): Promise<void> => {}

  const probe = probeClient(ctx)
  const broken = BASE_SERVICES.filter((name) => baseBroken(probe, name))
  if (broken.length > 0) {
    warn(`serviço do DSH ausente ou com forma inesperada: ${broken.join(', ')} — /btw desativado`)
    onState?.('degraded', `serviços-base ausentes: ${broken.join(', ')}`)
    return emptyDisposer
  }
  const context = ctx as Partial<MountContext>
  const injectLate = context.inject
  if (typeof injectLate !== 'function') {
    warn('contexto do cliente sem inject() — /btw desativado')
    onState?.('degraded', 'ctx.inject ausente')
    return emptyDisposer
  }

  let disposeRemote: (() => Promise<void>) | undefined
  try {
    const remote = probe.services.remote
    if (remote === undefined) throw new Error('remote ausente')
    disposeRemote = await remote.$mount(contribution)
  } catch (error) {
    warn(`não foi possível montar o Remote: ${errorNameOf(error)}`)
    onState?.('degraded', 'falha ao montar o Remote')
    return emptyDisposer
  }

  /** `registerUi` roda uma única vez (o fiber tardio não recarrega a UI). */
  let registered = false
  const cancelWait = timers.set(() => {
    if (registered || disposed) return
    const late = probeClient(ctx)
    const pending = [...late.missing, ...late.malformed].filter((name) =>
      LATE_SERVICES.some((base) => name === base || name.startsWith(`${base}.`)))
    const detail = pending.length > 0 ? pending.join(', ') : LATE_SERVICES.join(', ')
    warn(`serviços do DSH ainda ausentes: ${detail} — /btw aguardando`)
    onState?.('waiting', detail)
  }, options.waitMs ?? DEFAULT_WAIT_MS)

  /**
   * Registro tudo-ou-nada: ou os quatro passos entram, ou a lista `undo` é
   * drenada em ordem inversa e o plugin degrada com um aviso.
   */
  const registerUi = (scope: unknown): void => {
    const undo: (() => void)[] = []
    const drain = (): void => {
      while (undo.length > 0) {
        const dispose = undo.pop()
        if (dispose === undefined) continue
        try {
          dispose()
        } catch {
          /* drenagem tolerante: um passo quebrado não impede os outros */
        }
      }
    }
    try {
      const scopeContext = scope as Partial<MountContext>
      const effect = scopeContext.effect
      if (typeof effect !== 'function') throw new Error('effect ausente')
      // O efeito-mestre é o PRIMEIRO registro; desmontar o fiber drena `undo`.
      effect.call(scope, () => () => { drain() }, 'dsh-btw: ui')
      const current = probeClient(scope)
      const brokenLate = [...current.missing, ...current.malformed]
      if (brokenLate.length > 0) throw new Error(`compat: ${brokenLate.join(',')}`)
      if (!isComplete(current)) throw new Error('serviços incompletos')
      const services = current.services

      // 1. Dicionários (duplicata `(ns, locale)` lança; ids de slot iguais substituem).
      undo.push(services.locale.register(NS, dictionaries))
      const t = services.locale.bind(NS)
      if (typeof t !== 'function') throw new Error('bind inválido')

      // 2. Catálogo de sessões, stores por sessão e Remote `btw` montado.
      const sessions = services.sessions
      const list = sessions.list
      // F2-06: política de saída de tela (só sessões com `mainView > 0`).
      const onScreen = isUsableList(list) ? createOnScreenObservable(list) : undefined
      const btw = btwNamespaceOf(scope)
      if (btw === undefined) throw new Error('remote.btw ausente')
      const stores = new BtwStores({
        remote: btw,
        newId: options.newId ?? fallbackNewId,
        t,
        ...(options.ackTimeoutMs === undefined ? {} : { ackTimeoutMs: options.ackTimeoutMs }),
        timers,
        warn: (line) => { warn(line) },
        ...(onScreen === undefined ? {} : { onScreen }),
      })
      undo.push(() => { stores.disposeAll() })

      // 2a. Promoção `f` (F3-05): UM controlador POR SESSÃO (nunca estado de
      // módulo), criado sob demanda na face e descartado junto com ela. Sem o
      // Remote `promote` a face não ganha a ação — a tecla/botão não existem.
      const promoteRemote = (btw as Partial<BtwRemoteApi>).promote
      const canPromoteRemote = typeof promoteRemote === 'function'
      const promoteEntries = new Map<string, PromoteEntry>()
      const uiWorkspace = uiWorkspaceOf(scope)

      // 2b. Modo expandido (F2-05): hub próprio + injeção OPCIONAL separada dos
      // serviços não catalogados do sidebar — a ausência deles NÃO desativa o
      // /btw (o cartão, a fonte e o indicador seguem; o `btw-expand` some).
      const hub = createExpandedHub()
      let expandedFiber: UiFiber | undefined
      try {
        expandedFiber = scopeContext.inject?.call(
          scope,
          ['sidebarRight', 'sidebarRightTabs', 'uiSession'],
          (expandedScope) => {
            mountExpanded(expandedScope as ExpandedScope, stores, hub, t, warn)
          },
        )
      } catch {
        expandedFiber = undefined
      }
      if (expandedFiber !== undefined) {
        const fiber = expandedFiber
        undo.push(() => { disposeFiber(fiber) }, () => { hub.attach(undefined) })
      }

      // 3. Fonte `/btw` (duplicata de nome lança).
      const subagentAddress = sessions.subagentAddress
      const isSubagent = (id: string): boolean => {
        if (typeof subagentAddress !== 'function') return false
        try {
          return subagentAddress.call(sessions, id) !== undefined
        } catch {
          return false
        }
      }
      undo.push(services.inputTriggers.registerSource(createBtwSource({
        stores,
        t,
        isSubagent,
        maxQuestionChars: MAX_QUESTION_CHARS,
      })))

      // 4. Faces memoizadas por sessão + slot do dock (id `dsh-btw`).
      const faces = new Map<string, BtwInjected>()
      /** Controlador da promoção da sessão (memoizado com o ciclo da face). */
      const promoteEntryOf = (sessionId: string): PromoteEntry => {
        const cached = promoteEntries.get(sessionId)
        if (cached !== undefined) return cached
        const store = stores.of(sessionId)
        const call = promoteRemote as NonNullable<BtwRemoteApi['promote']>
        const controller = createPromoteController({
          call: (exchangeId: string) => call.call(btw, sessionId, exchangeId),
          refreshStatus: () => store.hydrate(),
        })
        const observable: BtwObservable<PromoteSnapshot> = {
          getSnapshot: () => controller.snapshot(),
          subscribe: (listener: () => void) => controller.subscribe(listener),
        }
        const entry: PromoteEntry = { controller, observable }
        promoteEntries.set(sessionId, entry)
        return entry
      }
      const faceOf = (sessionId: string): BtwInjected => {
        const cached = faces.get(sessionId)
        if (cached !== undefined) return cached
        const store = stores.of(sessionId)
        const promoteEntry = canPromoteRemote ? promoteEntryOf(sessionId) : undefined
        const face: BtwInjected = {
          hooks: {
            btw: store.view,
            expanded: hub.state(sessionId),
            ...(promoteEntry === undefined ? {} : { promote: promoteEntry.observable }),
          },
          cancel: () => { store.cancel() },
          hide: () => { store.hide() },
          retry: () => { store.retry() },
          reopen: () => { store.reopen() },
          expand: () => { hub.open(sessionId) },
          follow: (question: string) => store.ask(question),
          clear: () => { store.clear() },
          focusAt: (index: number) => { store.focusAt(index) },
          focusPrev: () => { store.focusPrev() },
          focusNext: () => { store.focusNext() },
          hydrate: () => store.hydrate(),
          discard: () => { store.discard() },
          setFollowUpDraft: (text: string) => { store.setFollowUpDraft(text) },
          ...(promoteEntry === undefined ? {} : {
            promote: (exchangeId: string): void => { void promoteEntry.controller.promote(exchangeId) },
          }),
          ...(uiWorkspace === undefined ? {} : {
            openSubagent: (parentSessionId: string, childId: string): void => {
              try {
                uiWorkspace.openSession(continuableAddress(parentSessionId, childId))
              } catch {
                // Navegação é opcional: o subagente continua acessível pela
                // seção Subagents do painel da sessão (risco do ROADMAP).
              }
            },
          }),
        }
        faces.set(sessionId, face)
        return face
      }
      if (isUsableList(list)) {
        const readyList = list
        const sync = (): void => {
          const snapshot = readyList.getSnapshot()
          if (snapshot.phase !== 'ready') return
          const removed = stores.sweep(new Set(snapshot.ids))
          for (const sessionId of removed) {
            faces.delete(sessionId)
            promoteEntries.delete(sessionId)
          }
        }
        undo.push(readyList.subscribe(sync))
        sync()
      }
      undo.push(services.slots.inject(SLOT_KEY, () => services.slots.register({
        name: SLOT_KEY,
        id: SLOT_ID,
        order: SLOT_ORDER,
        locale: NS,
        inject: (sessionId: string): BtwInjected => faceOf(sessionId),
      }, BtwCard)))

      // 4b. Indicador "BTW em andamento…" no dock do compositor (F2-05/E13).
      // Slot OPCIONAL: se o host não declarar o slot, o indicador não aparece e
      // o /btw segue normalmente.
      try {
        undo.push(services.slots.inject(INDICATOR_SLOT_KEY, () => services.slots.register({
          name: INDICATOR_SLOT_KEY,
          id: SLOT_ID,
          order: INDICATOR_ORDER,
          locale: NS,
          inject: (sessionId: string): BtwInjected => faceOf(sessionId),
        }, BtwIndicator)))
      } catch {
        /* indicador opcional: a ausência do slot não desativa o /btw */
      }
      onState?.('ok', 'montado')
    } catch (error) {
      drain()
      warn(`não foi possível montar a UI: ${errorNameOf(error)}`)
      onState?.('degraded', 'falha ao montar a UI')
    }
  }

  let ui: UiFiber
  try {
    ui = injectLate.call(ctx, ['remote.btw', ...LATE_SERVICES, 'slots', 'locale'], (scope) => {
      registered = true
      cancelWait()
      registerUi(scope)
    })
  } catch (error) {
    warn(`não foi possível registrar a UI: ${errorNameOf(error)}`)
    onState?.('degraded', 'falha no inject tardio')
    const mounted = disposeRemote
    disposeRemote = undefined
    if (mounted !== undefined) {
      try {
        await mounted()
      } catch {
        /* desmonte best-effort */
      }
    }
    return emptyDisposer
  }
  try {
    await ui
  } catch {
    /* o fiber já reporta o erro próprio; a montagem continua com o que entrou */
  }

  return async (): Promise<void> => {
    if (disposed) return
    disposed = true
    try {
      await ui.dispose()
    } catch {
      /* disposer do fiber é idempotente */
    }
    try {
      cancelWait()
    } catch {
      /* temporizador já disparado/cancelado */
    }
    const mounted = disposeRemote
    disposeRemote = undefined
    if (mounted !== undefined) {
      try {
        await mounted()
      } catch {
        /* desmonte best-effort do Remote */
      }
    }
  }
}
