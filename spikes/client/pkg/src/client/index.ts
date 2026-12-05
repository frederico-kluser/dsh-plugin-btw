/**
 * METADE CLIENTE do spike da F0-10 — descartável, roda na instância de dev da
 * F0-06 (DSH 0.2.3-alpha.3).
 *
 * Registra (PASSO 3 do ROADMAP):
 * - 3.1 `fake-stream.ts` + `store.ts` (stream FALSO no navegador, estado por
 *   sessão, trilha de estados);
 * - 3.2 `source.ts` (fonte `/btw` em `ui-input-trigger` + fonte rival do E3);
 * - 3.3 cartão em `conversation.input.dock`;
 * - 3.4 expandido A (`sidebarRightTabs` + `sidebar.right.pane.tab` com
 *   `destination: 'float'`) e B (`shell.overlay`, cedendo por
 *   `pendingInteractions`);
 * - 3.5 `globalThis.__btwSpike` (introspect/state/trail/openExpanded/rev).
 *
 * Serviços: `inject` exporta SÓ os catalogados (`slots`, `locale`, `sessions`);
 * cada serviço não catalogado (RC-25) tem UM `ctx.inject([...], …)` próprio
 * para que a ausência de um não desative os demais.
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: faz merge do SlotMap (`conversation.input.dock` etc.).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createStore } from './store'
import { mountSources } from './source'
import { Card } from './Card'
import {
  BtwIndicator,
  ExpandedOverlay,
  ExpandedSidebarBody,
  ExpandedSidebarTitle,
} from './Expanded'
import { en, pt, zh } from './locales'

/** Injetado pelo `define` do tsdown (E8 troca a revisão por `SPIKE_REV=rev2`). */
declare const __SPIKE_REV__: string

/** Serviços catalogados no cliente (RC-25) — o resto entra por `ctx.inject`. */
export const inject = ['slots', 'locale', 'sessions']

/** Namespace de locale (contrato F2-04/F2-05): `dsh-btw`. */
const NS = 'dsh-btw'
/** Id do tipo de aba do sidebar float (estável, prefixado). */
const TAB_ID = 'dsh-btw-spike/expanded'
/** Kind do tipo de aba (discriminador do `openContent`). */
const TAB_KIND = 'dsh-btw-spike'

/** Serviços observados no boot (só diagnóstico; nunca derrubam o plugin). */
const WATCHED_SERVICES = [
  'slots',
  'locale',
  'sessions',
  'inputTriggers',
  'commandUi',
  'sidebarRight',
  'sidebarRightTabs',
  'uiSession',
  'remote',
  'shortcuts',
] as const

/** Resultado de `openExpanded` (o E6 registra também a falha). */
interface OpenResult {
  ok: boolean
  surface?: 'sidebar-float' | 'overlay'
  sessionId?: string
  error?: string
}

/** Coisas observáveis do spike para o driver (3.5). */
interface SpikeFlags {
  sidebar: boolean
  overlay: boolean
  lastOpenError: string | undefined
}

/**
 * Aplicação do cliente do spike.
 * @param ctx - Context de cliente (root do plugin).
 */
export function apply(ctx: Context): void {
  const loose = ctx as unknown as {
    locale: {
      bind: (ns: string) => (key: string, params?: Record<string, unknown>) => string
      register: (ns: string, dicts: Record<string, Record<string, string>>) => () => void
    }
    slots: {
      inject: (key: string, callback: () => () => void) => () => void
      register: (options: Record<string, unknown>, component: unknown) => () => void
    }
    effect: (callback: () => () => void, label: string) => void
    inject: (deps: string[], callback: (scope: unknown) => void) => unknown
    get: (name: string) => unknown
    reflect?: { props?: Record<string, unknown> }
  }
  const store = createStore()
  const t = loose.locale.bind(NS)
  const flags: SpikeFlags = { sidebar: false, overlay: false, lastOpenError: undefined }

  loose.effect(() => loose.locale.register(NS, { zh, en, pt }), 'dsh-btw-spike: dicionários')

  /** Abre o expandido A no sidebar float (`key = sessionId`: efêmero por sessão). */
  const openSidebar = (sessionId?: string): OpenResult => {
    const sidebarRight = loose.get('sidebarRight') as
      | {
        mounted?: { getSnapshot?: () => string | undefined }
        openContent: (kind: string, content: unknown, options: { key?: string; destination?: string }) => void
      }
      | undefined
    if (sidebarRight === undefined) {
      flags.lastOpenError = 'sidebarRight: service unavailable'
      return { ok: false, error: flags.lastOpenError }
    }
    const target = sessionId ?? sidebarRight.mounted?.getSnapshot?.()
    try {
      sidebarRight.openContent(TAB_KIND, { sessionId: target }, { key: target, destination: 'float' })
      return { ok: true, surface: 'sidebar-float', sessionId: target }
    } catch (error) {
      flags.lastOpenError = error instanceof Error ? error.message : String(error)
      console.warn('[dsh-btw-spike] openContent falhou:', flags.lastOpenError)
      return { ok: false, error: flags.lastOpenError }
    }
  }

  /** Abre o expandido B no overlay root, resolvendo a sessão por `mounted`. */
  const openOverlay = (sessionId?: string): OpenResult => {
    const sidebarRight = loose.get('sidebarRight') as
      | { mounted?: { getSnapshot?: () => string | undefined } }
      | undefined
    const target = sessionId ?? sidebarRight?.mounted?.getSnapshot?.()
    if (target === undefined) {
      flags.lastOpenError = 'sidebarRight: no session surface is mounted'
      return { ok: false, error: flags.lastOpenError }
    }
    store.openOverlay(target)
    return { ok: true, surface: 'overlay', sessionId: target }
  }

  const openExpanded = (surface: 'sidebar' | 'overlay', sessionId?: string): OpenResult =>
    surface === 'overlay' ? openOverlay(sessionId) : openSidebar(sessionId)

  // 3.3 — CARTÃO no dock (superfície primária; cede sozinho a aprovações).
  loose.slots.inject('conversation.input.dock', () =>
    loose.slots.register(
      {
        name: 'conversation.input.dock',
        id: 'dsh-btw',
        order: 30,
        locale: NS,
        inject: (sessionId: string) => ({
          hooks: { btw: store },
          actions: {
            cancel: () => store.cancel(sessionId),
            hide: () => store.hide(sessionId),
            clear: () => store.clear(sessionId),
            copy: () => store.copy(sessionId),
          },
          expand: (surface?: 'sidebar' | 'overlay') => openExpanded(surface ?? 'sidebar', sessionId),
          canExpand: () => flags.sidebar,
        }),
      },
      Card,
    ),
  )

  // 3.2 — fonte `/btw` na pipeline (serviço NÃO catalogado: um inject próprio).
  mountSources(
    {
      inject: (deps, callback) => loose.inject(deps, callback as (scope: unknown) => void),
      get: (name) => loose.get(name),
    },
    store,
    t,
  )

  // 3.4 A — sidebar float: tipo de aba + corpo + título (serviços não catalogados).
  loose.inject(['sidebarRight', 'sidebarRightTabs'], (scope) => {
    const scoped = scope as {
      effect: (callback: () => () => void, label: string) => void
      sidebarRightTabs: { register: (definition: Record<string, unknown>) => () => void }
    }
    flags.sidebar = true
    scoped.effect(
      () => scoped.sidebarRightTabs.register({ id: TAB_ID, kind: TAB_KIND, title: () => t('expanded.title') }),
      'dsh-btw-spike: tipo de aba do expandido',
    )
    loose.slots.inject('sidebar.right.pane.tab', () =>
      loose.slots.register(
        {
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
          locale: NS,
          inject: () => ({ hooks: { btw: store } }),
        },
        ExpandedSidebarBody,
      ),
    )
    loose.slots.inject('sidebar.right.pane.tab.title', () =>
      loose.slots.register({ name: 'sidebar.right.pane.tab.title', key: TAB_ID, locale: NS }, ExpandedSidebarTitle),
    )
  })

  // 3.4 B — overlay root: cede por `pendingInteractions` (dois serviços não catalogados).
  loose.inject(['uiSession', 'sidebarRight'], (scope) => {
    const scoped = scope as {
      uiSession: { pendingInteractions: unknown }
      sidebarRight: { mounted: unknown }
    }
    flags.overlay = true
    loose.slots.inject('shell.overlay', () =>
      loose.slots.register(
        {
          name: 'shell.overlay',
          id: 'dsh-btw.overlay',
          locale: NS,
          inject: () => ({
            hooks: {
              btw: store,
              pending: scoped.uiSession.pendingInteractions,
              mounted: scoped.sidebarRight.mounted,
            },
            closeOverlay: () => store.closeOverlay(),
          }),
        },
        ExpandedOverlay,
      ),
    )
  })

  // E13 (opcional) — indicador "BTW em andamento…" abaixo do cartão do compositor.
  loose.slots.inject('conversation.composer.dock', () =>
    loose.slots.register(
      { name: 'conversation.composer.dock', id: 'dsh-btw-indicator', order: 60, locale: NS, inject: (sessionId: string) => ({ hooks: { btw: store } }) },
      BtwIndicator,
    ),
  )

  // 3.5 — superfície de introspecção para o driver (E3/E8/E10/E12).
  const introspect = (): Record<string, unknown> => {
    const has: Record<string, boolean> = {}
    for (const name of WATCHED_SERVICES) {
      try {
        has[name] = loose.get(name) !== undefined
      } catch {
        has[name] = false
      }
    }
    return {
      rev: __SPIKE_REV__,
      services: Object.keys(loose.reflect?.props ?? {}),
      has,
      flags: { ...flags },
      bootRows: ((globalThis as unknown as { __DSH_BOOT__?: { entries?: Array<{ id: string }> } }).__DSH_BOOT__?.entries ?? []).map(
        (entry) => entry.id,
      ),
    }
  }

  ;(globalThis as unknown as Record<string, unknown>).__btwSpike = {
    rev: __SPIKE_REV__,
    introspect,
    state: (sessionId: string) => store.getSnapshot().sessions[sessionId] ?? null,
    trail: (sessionId: string) => store.getSnapshot().sessions[sessionId]?.trail ?? [],
    last: (sessionId: string) => store.getSnapshot().last[sessionId] ?? null,
    openExpanded,
    closeExpanded: () => store.closeOverlay(),
    rawMode: (on: boolean) => store.setRawMode(on),
    clear: (sessionId: string) => store.clear(sessionId),
    hide: (sessionId: string) => store.hide(sessionId),
    reopen: (sessionId: string) => store.reopen(sessionId),
    lastOpenError: () => flags.lastOpenError,
  }
}
