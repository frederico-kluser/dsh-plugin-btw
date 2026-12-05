/**
 * Modo expandido do `/btw` na **sidebar float** — F2-05 (ADR-07, N6).
 *
 * O ADR-07 (✅ Aceito, hash `6d9e13a5…`) decidiu o modo expandido como
 * `sidebarRight.openContent(kind, { sessionId }, { key: sessionId, destination:
 * 'float' })` com tipo de aba próprio (`sidebarRightTabs.register`) e corpo no
 * slot `sidebar.right.pane.tab` (key = id do tipo). O `shell.overlay` fica como
 * alternativa documentada; esta implementação é **só** o ramo A.
 *
 * ## Contrato estável (E2E F2-08/F2-09 — NÃO renomear)
 *
 * O corpo expandido expõe:
 * - `[data-btw-expanded]` — raiz (`role="region"`, `tabIndex={-1}`, **nunca**
 *   uma camada modal do shell — diálogo/menu modal bloquearia a parada do turno);
 * - `data-btw-session` — `sessionId` dono do estado;
 * - `data-btw-surface="sidebar-float"` — superfície em uso;
 * - `data-btw-state` — `idle|accepting|streaming|done|error|degraded`;
 * - filhos com `data-testid`: `btw-question`, `btw-reasoning`,
 *   `btw-reasoning-toggle`, `btw-answer`, `btw-usage`, `btw-degraded`,
 *   `btw-error`, `btw-stop` (só em `accepting|streaming`),
 *   `btw-expanded-close` (reusa {@link BTW_TEST_IDS} da F2-04).
 *
 * A moldura da aba (doca do DSH) já desenha o título, o "Send back to the
 * sidebar" e o "Close": o corpo NÃO repete título nem glifo-marca. A barra do
 * corpo leva só o que a moldura não tem — o chip de turno aberto, o Stop e o
 * `btw-expanded-close` como **Recolher** (glifo `collapse`, o inverso do
 * `btw-expand` do cartão), nunca um segundo "x".
 *
 * O botão `btw-expand` do cartão e o indicador `btw-indicator`
 * (`data-btw-indicator`) completam o contrato (ver `BtwCard.tsx`/`mount.ts`).
 *
 * ## Invariantes
 * - nunca ocupa `conversation.composer` (o indicador vive em
 *   `conversation.composer.dock`, que cede sozinho sob takeover);
 * - nenhum listener GLOBAL de teclado: `Escape` é `onKeyDown` local do corpo,
 *   com `preventDefault()` (não alimenta a sequência Esc-Esc de parada);
 * - todo estado vive no `BtwStores`: fechar/reabrir o expandido (inclusive na
 *   cessão a aprovações/perguntas) nunca perde texto;
 * - cede o foco a `uiSession.pendingInteractions` (`focus.ts`), fecha sem
 *   camada modal e devolve o teclado ao compositor quando a interação acaba;
 * - sem `import` de `@deepseek-ai/*` (tipos estruturais) e Markdown só pelo
 *   pré-sanitizador de F2-04 ({@link sanitizeMarkdown}) + Factory do cartão.
 */

import { Component, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { BtwUsage } from '../shared/wire.ts'
import { BTW_TEST_IDS, cachePercent, compactTokens, formatUsdAmount } from './BtwCard.tsx'
import type { BtwCardProps } from './BtwCard.tsx'
import { createFocusCoordinator, restoreComposerFocus, verdictOf } from './focus.ts'
import type { FocusCoordinator, PendingSource } from './focus.ts'
import { describeError } from './locales.ts'
import type { BtwKey } from './locales.ts'
import { sanitizeMarkdown } from './markdown-safe.ts'
import { Glyph } from './icons.tsx'
import { CARD_CSS, INDICATOR_CSS } from './styles.ts'
import type { BtwObservable, BtwStore, BtwStores, BtwView } from './store.ts'

/** Snapshot do modo expandido de UMA sessão. */
export interface ExpandedState {
  /** `true` quando os serviços opcionais do sidebar estão montados e registrados. */
  readonly supported: boolean
  /** `true` quando o painel float desta sessão está aberto. */
  readonly open: boolean
}

/** Driver de superfície: quem sabe abrir/fechar o expandido (sidebar float). */
export interface SurfaceDriver {
  /**
   * Abre o expandido da sessão.
   * @param sessionId - sessão dona do painel.
   * @returns `true` quando o float abriu (ou foi reaproveitado).
   */
  open(sessionId: string): boolean
  /**
   * Fecha o expandido da sessão (sem descartar o estado do `/btw`).
   * @param sessionId - sessão dona do painel.
   */
  close(sessionId: string): void
}

/** Hub estável do modo expandido (identidade memoizada por sessão). */
export interface ExpandedHub {
  /**
   * Estado observável da sessão (memoizado: mesma referência a cada chamada).
   * @param sessionId - sessão dona do painel.
   * @returns a fonte observável de {@link ExpandedState}.
   */
  state(sessionId: string): BtwObservable<ExpandedState>
  /**
   * Abre o expandido pelo driver ativo.
   * @param sessionId - sessão dona do painel.
   * @returns `true` se abriu; `false` sem driver ou quando o driver recusa.
   */
  open(sessionId: string): boolean
  /**
   * Liga/desliga o driver; atualiza `supported` de TODAS as sessões.
   * @param driver - driver ativo, ou `undefined` para desligar.
   */
  attach(driver: SurfaceDriver | undefined): void
  /**
   * Registra o estado `open` de uma sessão (o corpo chama no mount/unmount).
   * @param sessionId - sessão dona do painel.
   * @param open - se o painel está aberto agora.
   */
  setOpen(sessionId: string, open: boolean): void
}

/** Definição de tipo de aba aceita por `sidebarRightTabs.register` (estrutural). */
interface ExpandedTabDefinition {
  readonly id: string
  readonly kind: string
  title(address: string): string
  readonly keepMounted?: boolean
}

/** Serviço `sidebarRight` (não catalogado; forma do DSH 0.2.3-alpha.3). */
interface ExpandedSidebarRight {
  readonly mounted: BtwObservable<string | undefined>
  openContent(kind: string, content: unknown, options?: { readonly key?: string; readonly destination?: 'float' | 'sidebar' }): void
}

/** Serviço `sidebarRightTabs` (não catalogado). */
interface ExpandedTabs {
  register(definition: ExpandedTabDefinition): () => void
}

/** Serviço `slots` (catalogado; aqui só a face que o expandido usa). */
interface ExpandedSlots {
  inject(key: string, factory: () => unknown): () => void
  register(options: Record<string, unknown>, component: unknown): unknown
}

/**
 * Contexto estrutural injetado para o modo expandido (`ctx.inject([...])`
 * separado da injeção principal, para a ausência destes serviços NÃO desativar
 * o `/btw`).
 */
export interface ExpandedScope {
  readonly sidebarRight: ExpandedSidebarRight
  readonly sidebarRightTabs: ExpandedTabs
  readonly uiSession: { readonly pendingInteractions: PendingSource }
  readonly slots: ExpandedSlots
  effect(fn: () => () => void, name?: string): unknown
}

/** Renderizador de Factory do DSH (prop padrão do slot; omitido nos testes). */
export type BtwExpandedRenderFactory = NonNullable<BtwCardProps['renderFactorySlot']>

/** Informação de aba que `useTabInfo()` entrega ao corpo (subconjunto estrutural). */
export interface ExpandedTabInfo {
  readonly tab: {
    readonly id: string
    readonly navigation: { readonly params: unknown }
    readonly actions: { close(): void }
  }
}

/** Props do corpo expandido (injetadas pelo slot `sidebar.right.pane.tab`). */
export interface BtwExpandedBodyProps {
  /** Store da sessão dona do painel (vem do `inject` do slot). */
  storeOf(sessionId: string): BtwStore
  /** Hub do modo expandido (vem do `inject` do slot). */
  readonly hub: ExpandedHub
  /** Hook de aba sintetizado pelo slot (`inject.hooks.tabInfo`). */
  useTabInfo(): ExpandedTabInfo
  /** Texto localizado do namespace `dsh-btw` (o slot entrega o `t` ligado). */
  t(key: BtwKey, params?: Record<string, unknown>): string
  /** Factory de Markdown do DSH (presente no slot real; omitido nos testes). */
  readonly renderFactorySlot?: BtwExpandedRenderFactory
}

/** Props do indicador "BTW em andamento…" (`conversation.composer.dock`). */
export interface BtwIndicatorProps {
  /** Sessão em tela (escopo `session` do dock). */
  readonly sessionId: string
  /** Hook seletor sintetizado pelo slot a partir de `inject.hooks.btw`. */
  useBtw: <T>(select: (view: BtwView) => T, equal?: (left: T, right: T) => boolean) => T
  /** Reabre o cartão (o stream continua; o cartão volta visível). */
  reopen(): void
  /** Texto localizado do namespace `dsh-btw`. */
  t(key: BtwKey, params?: Record<string, unknown>): string
}

/** `data-testid` estáveis do modo expandido (não renomear; os demais vêm de F2-04). */
export const BTW_EXPANDED_TEST_IDS = {
  close: 'btw-expanded-close',
  indicator: 'btw-indicator',
} as const

/** Id do tipo de aba na sidebar (== nome do pacote: único entre plugins). */
const TAB_ID = 'dsh-btw-sidecar'
/** Kind (discriminador) do tipo de aba; o `openContent` o referencia. */
const TAB_KIND = 'dsh-btw'
/** Namespace de locale (o slot resolve o `t` por ele). */
const LOCALE = 'dsh-btw'
/** Slot da sidebar que despacha o corpo por id do tipo de aba. */
const TAB_SLOT = 'sidebar.right.pane.tab'
/** Nome do Factory de Markdown do DSH (o mesmo do cartão da F2-04). */
const MARKDOWN_FACTORY = 'conversation.chat.reasoning.content'

/** Estado interno de UMA sessão no hub. */
interface HubEntry {
  supported: boolean
  open: boolean
  snapshot: ExpandedState
  readonly listeners: Set<() => void>
}

/** Fio interno compartilhado entre `mountExpanded` e o corpo (o contrato é {@link ExpandedHub}). */
interface HubWiring {
  readonly entries: Map<string, HubEntry>
  readonly closers: Map<string, () => void>
  readonly roots: Map<string, Element | null>
  readonly coordinators: Map<string, FocusCoordinator>
}

/** Fio interno por hub; o objeto público `ExpandedHub` não muda. */
const WIRING = new WeakMap<ExpandedHub, HubWiring>()

/** `true` para objeto (funções inclusive). */
function isObjectLike(value: unknown): value is Record<string, unknown> {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
}

/** `true` quando o valor tem a forma de um `HostObservable`. */
function isObservableOf<T>(value: unknown): value is BtwObservable<T> {
  if (!isObjectLike(value)) return false
  return typeof value['getSnapshot'] === 'function' && typeof value['subscribe'] === 'function'
}

/** Publica `supported`/`open` de uma entrada (notifica só quando algo mudou). */
function publish(entry: HubEntry): void {
  const next: ExpandedState = { supported: entry.supported, open: entry.open }
  if (next.supported === entry.snapshot.supported && next.open === entry.snapshot.open) return
  entry.snapshot = next
  for (const listener of [...entry.listeners]) {
    try {
      listener()
    } catch {
      /* um assinante quebrado não derruba o hub */
    }
  }
}

/**
 * Cria o hub do modo expandido (um por montagem do plugin).
 *
 * `state(sessionId)` é memoizado por sessão (identidade estável: a face do dock
 * também é); `attach(driver)` atualiza `supported` de TODAS as sessões e
 * `setOpen` só altera a sessão indicada. Assinantes são notificados no máximo
 * uma vez por mudança real.
 * @returns o hub (uma instância por `registerUi`).
 */
export function createExpandedHub(): ExpandedHub {
  const wiring: HubWiring = {
    entries: new Map<string, HubEntry>(),
    closers: new Map<string, () => void>(),
    roots: new Map<string, Element | null>(),
    coordinators: new Map<string, FocusCoordinator>(),
  }
  const observables = new Map<string, BtwObservable<ExpandedState>>()
  let driver: SurfaceDriver | undefined

  const entryOf = (sessionId: string): HubEntry => {
    const existing = wiring.entries.get(sessionId)
    if (existing !== undefined) return existing
    const supported = driver !== undefined
    const created: HubEntry = {
      supported,
      open: false,
      snapshot: { supported, open: false },
      listeners: new Set<() => void>(),
    }
    wiring.entries.set(sessionId, created)
    observables.set(sessionId, {
      getSnapshot: (): ExpandedState => created.snapshot,
      subscribe: (listener: () => void): (() => void) => {
        created.listeners.add(listener)
        return () => { created.listeners.delete(listener) }
      },
    })
    return created
  }

  const hub: ExpandedHub = {
    state(sessionId: string): BtwObservable<ExpandedState> {
      entryOf(sessionId)
      const observable = observables.get(sessionId)
      if (observable === undefined) throw new Error('hub: estado ausente')
      return observable
    },
    open(sessionId: string): boolean {
      if (driver === undefined) return false
      try {
        return driver.open(sessionId)
      } catch {
        return false
      }
    },
    attach(next: SurfaceDriver | undefined): void {
      driver = next
      const supported = next !== undefined
      for (const entry of wiring.entries.values()) {
        entry.supported = supported
        publish(entry)
      }
    },
    setOpen(sessionId: string, open: boolean): void {
      const entry = entryOf(sessionId)
      if (entry.open === open) return
      entry.open = open
      publish(entry)
    },
  }
  WIRING.set(hub, wiring)
  return hub
}

/**
 * Fio interno do hub (o corpo e `mountExpanded` compartilham; o contrato
 * público {@link ExpandedHub} continua sendo o único exportado).
 * @param hub - hub criado por {@link createExpandedHub}.
 * @returns o fio interno, ou `undefined` para um objeto estranho.
 */
function wiringOf(hub: ExpandedHub): HubWiring | undefined {
  return WIRING.get(hub)
}

/** Descarta todos os coordenadores de foco do hub. */
function disposeCoordinators(wiring: HubWiring): void {
  for (const coordinator of wiring.coordinators.values()) {
    try {
      coordinator.dispose()
    } catch {
      /* idempotente por contrato */
    }
  }
  wiring.coordinators.clear()
}

/** Erro controlado de montagem (vira UMA linha `warn`, nunca exceção). */
class ExpandedMountError extends Error {
  /**
   * @param reason - motivo curto e sem dados de sessão.
   */
  constructor(reason: string) {
    super(reason)
    this.name = 'ExpandedMountError'
  }
}

/** Props de um bloco de Markdown do corpo. */
interface MarkdownProps {
  readonly text: string
  readonly running: boolean
  readonly renderFactorySlot?: BtwExpandedRenderFactory
}

/** Props do bloco de raciocínio colapsável. */
interface ReasoningProps extends MarkdownProps {
  readonly toggleLabel: string
}

/** Props do ErrorBoundary de Markdown. */
interface BoundaryProps {
  readonly fallback: ReactNode
  readonly children?: ReactNode
}

/** Estado do ErrorBoundary de Markdown. */
interface BoundaryState {
  readonly failed: boolean
}

/**
 * ErrorBoundary de classe para o Factory de Markdown (se ele lançar, o corpo cai
 * no texto cru e nunca fica em branco).
 */
class MarkdownBoundary extends Component<BoundaryProps, BoundaryState> {
  /** Estado inicial: sem falha. */
  state: BoundaryState = { failed: false }

  /**
   * Marca a falha do Factory (contrato do React para error boundaries).
   * @returns o próximo estado.
   */
  static getDerivedStateFromError(): BoundaryState {
    return { failed: true }
  }

  /**
   * Renderiza o fallback depois da falha, ou os filhos.
   * @returns o nó escolhido.
   */
  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/**
 * Markdown do Factory: sanitiza o texto e chama `renderFactorySlot` com o
 * fallback CRU (nunca o texto sanitizado).
 * @param props - texto e estado de *streaming*.
 * @returns o nó do Factory (ou o fallback devolvido por ele).
 */
function FactoryMarkdown(props: MarkdownProps & { readonly renderFactorySlot: BtwExpandedRenderFactory }): ReactNode {
  const safe = useMemo(() => sanitizeMarkdown(props.text), [props.text])
  const plain = <div className="dsh-btw-plain">{props.text}</div>
  return <>{props.renderFactorySlot(MARKDOWN_FACTORY, { text: safe, running: props.running }, { fallback: plain })}</>
}

/**
 * Corpo de Markdown de um bloco: sem o Factory devolve o texto cru (nó de texto
 * do React, seguro por construção).
 * @param props - texto e estado de *streaming*.
 * @returns o nó do Markdown ou o fallback cru.
 */
function MarkdownBody(props: MarkdownProps): ReactNode {
  const plain = <div className="dsh-btw-plain">{props.text}</div>
  const factory = props.renderFactorySlot
  if (factory === undefined) return plain
  return (
    <MarkdownBoundary fallback={plain}>
      <FactoryMarkdown text={props.text} running={props.running} renderFactorySlot={factory} />
    </MarkdownBoundary>
  )
}

/**
 * Raciocínio colapsável do corpo expandido (começa FECHADO; o estado aberto
 * sobrevive às atualizações do stream enquanto o corpo estiver montado).
 * @param props - texto, *streaming* e rótulo localizado.
 * @returns o bloco de raciocínio.
 */
function Reasoning(props: ReasoningProps): ReactNode {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  return (
    <div className="dsh-btw-reasoning" data-testid={BTW_TEST_IDS.reasoning} data-open={open ? 'true' : 'false'}>
      <button
        type="button"
        className="dsh-btw-reasoning-toggle"
        data-testid={BTW_TEST_IDS.reasoningToggle}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => { setOpen((value) => !value) }}
      >
        <Glyph name="chevron" className="dsh-btw-chevron" size={14} />
        {props.toggleLabel}
      </button>
      <div className="dsh-btw-reasoning-body" id={bodyId} hidden={!open}>
        {open ? <MarkdownBody text={props.text} running={props.running} renderFactorySlot={props.renderFactorySlot} /> : null}
      </div>
    </div>
  )
}

/**
 * Texto do rodapé de métricas (mesmas variantes do cartão da F2-04).
 * @param usage - uso da troca.
 * @param t - `t` do namespace.
 * @returns a mensagem localizada e o `title` com os números completos.
 */
function usageTextOf(usage: BtwUsage, t: (key: BtwKey, params?: Record<string, unknown>) => string): { text: string; title: string } {
  const input = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
  const hit = cachePercent(usage.cacheHitRatio)
  const cost = formatUsdAmount(usage.costUsd)
  const params: Record<string, unknown> = { in: compactTokens(input), out: compactTokens(usage.outputTokens) }
  let key: BtwKey = 'btw.footer.usageBasic'
  if (hit !== undefined && cost !== undefined) {
    key = 'btw.footer.usage'
    params['hit'] = hit
    params['cost'] = cost
  } else if (hit !== undefined) {
    key = 'btw.footer.usageNoCost'
    params['hit'] = hit
  } else if (cost !== undefined) {
    key = 'btw.footer.usageNoCache'
    params['cost'] = cost
  }
  const title = `in ${input} (${usage.inputTokens} uncached + ${usage.cacheReadTokens} cache read + ${usage.cacheWriteTokens} cache write) · out ${usage.outputTokens}`
    + `${hit === undefined ? '' : ` · cache ${hit}%`}`
    + `${cost === undefined ? '' : ` · US$ ${cost}`}`
  return { text: t(key, params), title }
}

/** Parâmetros de navegação esperados no corpo (`{ sessionId }`). */
function sessionIdOf(params: unknown): string | undefined {
  if (!isObjectLike(params)) return undefined
  const candidate = params['sessionId']
  return typeof candidate === 'string' && candidate !== '' ? candidate : undefined
}

/** Props do conteúdo interno do corpo (sessão resolvida). */
interface BtwExpandedContentProps extends BtwExpandedBodyProps {
  readonly sessionId: string
  readonly tab: ExpandedTabInfo
}

/**
 * Conteúdo do expandido com a sessão já resolvida (hooks sempre na mesma ordem).
 * @param props - face do slot, sessão e aba.
 * @returns o painel, ou `null` sem sessão nos parâmetros.
 */
function BtwExpandedContent(props: BtwExpandedContentProps): ReactNode {
  const { hub, sessionId, storeOf, t } = props
  const store = useMemo(() => storeOf(sessionId), [storeOf, sessionId])
  const view = useSyncExternalStore(store.view.subscribe, store.view.getSnapshot, store.view.getSnapshot)
  const rootRef = useRef<HTMLElement | null>(null)
  const wiring = useMemo(() => wiringOf(hub), [hub])
  const actions = props.tab.tab.actions

  useEffect(() => {
    if (wiring === undefined) return
    wiring.closers.set(sessionId, () => {
      try {
        actions.close()
      } catch {
        /* aba já fechada (reload/desmonte) */
      }
    })
    wiring.roots.set(sessionId, rootRef.current)
    hub.setOpen(sessionId, true)
    return () => {
      wiring.closers.delete(sessionId)
      wiring.roots.delete(sessionId)
      hub.setOpen(sessionId, false)
      // Fechamento pelo USUÁRIO (x ou Esc ocioso) descarta o coordenador; na
      // cessão (ceded) ele fica para reabrir quando a pendência terminar.
      const coordinator = wiring.coordinators.get(sessionId)
      if (coordinator !== undefined && !coordinator.ceded) {
        wiring.coordinators.delete(sessionId)
        try {
          coordinator.dispose()
        } catch {
          /* idempotente por contrato */
        }
      }
    }
  }, [actions, hub, sessionId, wiring])

  const state = view.state
  const active = state === 'accepting' || state === 'streaming'
  const streaming = state === 'streaming'
  const reasoningLabel = t('btw.reasoning.toggle', { tokens: `~${Math.max(1, Math.ceil(view.reasoning.length / 4))}` })
  const closeExpanded = (): void => {
    const closer = wiring?.closers.get(sessionId)
    if (closer !== undefined) {
      closer()
      return
    }
    try {
      actions.close()
    } catch {
      /* aba já fechada */
    }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape') return
    if (event.nativeEvent.isComposing) return
    // Esc local: não alimenta a sequência Esc-Esc de parada do turno.
    event.preventDefault()
    if (active) store.cancel()
    else closeExpanded()
  }
  const usage = view.usage === undefined ? undefined : usageTextOf(view.usage, t)
  return (
    <section
      ref={rootRef}
      className="dsh-btw-card dsh-btw-expanded"
      role="region"
      aria-label={t('btw.expanded.title')}
      data-btw-expanded=""
      data-btw-session={sessionId}
      data-btw-surface="sidebar-float"
      data-btw-state={state}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <style data-btw-style="">{CARD_CSS}</style>
      <header className="dsh-btw-header">
        {view.openTurn === true ? (
          <span className="dsh-btw-chip" title={t('btw.card.openTurn')}>
            <span className="dsh-btw-chip-text">{t('btw.card.openTurn')}</span>
          </span>
        ) : null}
        <span className="dsh-btw-actions">
          {active ? (
            <button
              type="button"
              className="dsh-btw-btn dsh-btw-btn-outline"
              data-testid={BTW_TEST_IDS.stop}
              title={t('btw.action.stop')}
              onClick={() => { store.cancel() }}
            >
              <Glyph name="stop" />
              <span className="dsh-btw-btn-label">{t('btw.action.stop')}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="dsh-btw-icon"
            data-testid={BTW_EXPANDED_TEST_IDS.close}
            title={t('btw.expanded.close')}
            onClick={closeExpanded}
          >
            <Glyph name="collapse" />
            <span className="dsh-btw-sr">{t('btw.expanded.close')}</span>
          </button>
        </span>
      </header>
      {active ? (
        <div className="dsh-btw-progress" role="progressbar" aria-label={state === 'accepting' ? t('btw.status.accepting') : t('btw.status.streaming')} />
      ) : null}
      <div className="dsh-btw-question" data-testid={BTW_TEST_IDS.question}>
        {view.question !== '' ? view.question : (state === 'idle' ? t('btw.card.empty') : null)}
      </div>
      <div className="dsh-btw-body">
        {view.reasoning !== '' ? (
          <Reasoning
            text={view.reasoning}
            running={streaming}
            toggleLabel={reasoningLabel}
            renderFactorySlot={props.renderFactorySlot}
          />
        ) : null}
        {active && view.text === '' ? <div className="dsh-btw-thinking">{t('btw.card.thinking')}</div> : null}
        <div className="dsh-btw-answer" data-testid={BTW_TEST_IDS.answer} aria-live="polite" aria-busy={active}>
          <MarkdownBody text={view.text} running={streaming} renderFactorySlot={props.renderFactorySlot} />
        </div>
      </div>
      {view.degraded !== undefined ? (
        <div className="dsh-btw-callout dsh-btw-degraded" data-testid={BTW_TEST_IDS.degraded} role="status">
          <Glyph name="warning" />
          <span className="dsh-btw-callout-text">
            {view.degraded === 'max-tokens' ? t('btw.degraded.maxTokens') : t('btw.degraded.tool')}
          </span>
        </div>
      ) : null}
      {view.error !== undefined ? (
        <div className="dsh-btw-callout dsh-btw-error" data-testid={BTW_TEST_IDS.error} role="alert" data-code={view.error.code}>
          <Glyph name="warning" />
          <span className="dsh-btw-callout-text">{describeError(view.error.code, view.error.message, t)}</span>
        </div>
      ) : null}
      {usage !== undefined ? (
        <div className="dsh-btw-toolbar">
          <div className="dsh-btw-footer" data-testid={BTW_TEST_IDS.usage} title={usage.title}>
            <span className="dsh-btw-footer-text">{usage.text}</span>
          </div>
        </div>
      ) : null}
      {view.cancelled === true ? <div className="dsh-btw-cancelled">{t('btw.card.cancelled')}</div> : null}
    </section>
  )
}

/**
 * Corpo do modo expandido no slot `sidebar.right.pane.tab` (key = id do tipo de
 * aba). Lê a sessão de `useTabInfo().tab.navigation.params.sessionId` — o
 * `inject` do slot é chamado **sem** `sessionId`.
 * @param props - face injetada (`storeOf`/`hub`), hook de aba, `t` e Factory.
 * @returns o painel, ou `null` sem sessão nos parâmetros.
 */
export function BtwExpandedBody(props: BtwExpandedBodyProps): ReactNode {
  const tab = props.useTabInfo()
  const sessionId = sessionIdOf(tab.tab.navigation.params)
  if (sessionId === undefined) return null
  return <BtwExpandedContent {...props} sessionId={sessionId} tab={tab} />
}

/**
 * Indicador "BTW em andamento…" no `conversation.composer.dock` (E13/ADR-07):
 * aparece só com o cartão **oculto** e o `/btw` em `accepting|streaming`; o
 * slot fica dentro do fallback do compositor, logo some sozinho sob *takeover*
 * de aprovação/pergunta.
 * @param props - sessão, hook seletor, ação de reabrir e `t`.
 * @returns o botão do indicador, ou `null` quando não é o caso.
 */
export function BtwIndicator(props: BtwIndicatorProps): ReactNode {
  const visible = props.useBtw((view) => view.visible)
  const state = props.useBtw((view) => view.state)
  if (visible !== false) return null
  if (state !== 'accepting' && state !== 'streaming') return null
  return (
    <>
      <style data-btw-style="">{INDICATOR_CSS}</style>
      <button
        type="button"
        className="dsh-btw-indicator"
        data-btw-indicator=""
        data-btw-session={props.sessionId}
        data-testid={BTW_EXPANDED_TEST_IDS.indicator}
        title={props.t('btw.indicator.reopen')}
        onClick={() => { props.reopen() }}
      >
        {props.t('btw.indicator.running')}
        <Glyph name="show" size={14} />
      </button>
    </>
  )
}

/** Valor pendente de uma sessão na fonte, sem lançar. */
function pendingOf(source: PendingSource, sessionId: string): unknown {
  try {
    return source.getSnapshot().get(sessionId)
  } catch {
    return undefined
  }
}

/**
 * Monta o modo expandido (ramo A do ADR-07: **sidebar float**).
 *
 * Nunca lança: valida a forma dos serviços opcionais, registra o tipo de aba e
 * o corpo por `scope.effect` e, ao fim, liga o driver ao hub. Qualquer falha
 * (serviço malformado, `register` que lança por id/kind duplicado) desfaz o que
 * foi registrado, chama `hub.attach(undefined)` (⇒ `supported=false`, o botão
 * `btw-expand` some) e emite **no máximo uma** linha de diagnóstico — o dock e a
 * fonte `/btw` continuam funcionando.
 *
 * O primeiro `open` de uma sessão cria o `FocusCoordinator` (cessão a
 * aprovações/perguntas); ele é descartado quando o usuário fecha o painel, no
 * desmonte sem cessão e no desfazer desta montagem.
 * @param scope - contexto injetado com `sidebarRight`, `sidebarRightTabs`,
 *   `uiSession`, `slots` e `effect`.
 * @param stores - raiz das stores (`of(sessionId)`).
 * @param hub - hub criado por {@link createExpandedHub}.
 * @param t - `t` do namespace (`locale.bind('dsh-btw')`).
 * @param warn - emissor de diagnóstico (o `createWarner` da montagem).
 */
export function mountExpanded(
  scope: ExpandedScope,
  stores: Pick<BtwStores, 'of'>,
  hub: ExpandedHub,
  t: (key: string, params?: Record<string, unknown>) => string,
  warn: (line: string) => void,
): void {
  let warned = false
  const warnOnce = (reason: string): void => {
    if (warned) return
    warned = true
    try {
      warn(`modo expandido desativado: ${reason}`)
    } catch {
      /* o sink de aviso nunca derruba a montagem */
    }
  }
  const undo: (() => void)[] = []
  const drain = (): void => {
    while (undo.length > 0) {
      const dispose = undo.pop()
      if (dispose === undefined) continue
      try {
        dispose()
      } catch {
        /* um registro quebrado não impede os outros */
      }
    }
  }
  const internals = wiringOf(hub)
  try {
    if (internals === undefined) throw new ExpandedMountError('hub inválido')
    if (!isObjectLike(scope)) throw new ExpandedMountError('escopo inválido')
    const sidebarRight = (scope as Partial<ExpandedScope>).sidebarRight
    if (!isObjectLike(sidebarRight) || typeof sidebarRight['openContent'] !== 'function'
      || !isObservableOf<string | undefined>(sidebarRight['mounted'])) {
      throw new ExpandedMountError('sidebarRight malformado')
    }
    const tabs = (scope as Partial<ExpandedScope>).sidebarRightTabs
    if (!isObjectLike(tabs) || typeof tabs['register'] !== 'function') throw new ExpandedMountError('sidebarRightTabs malformado')
    const uiSession = (scope as Partial<ExpandedScope>).uiSession
    const pendingSource = isObjectLike(uiSession) ? uiSession['pendingInteractions'] : undefined
    if (!isObservableOf<ReadonlyMap<string, unknown>>(pendingSource)) throw new ExpandedMountError('uiSession.pendingInteractions ausente')
    const slots = (scope as Partial<ExpandedScope>).slots
    if (!isObjectLike(slots) || typeof slots['inject'] !== 'function' || typeof slots['register'] !== 'function') {
      throw new ExpandedMountError('slots malformado')
    }
    const effect = (scope as Partial<ExpandedScope>).effect
    if (typeof effect !== 'function') throw new ExpandedMountError('effect ausente')

    const side = sidebarRight as unknown as ExpandedSidebarRight
    const tabsService = tabs as unknown as ExpandedTabs
    const slotService = slots as unknown as ExpandedSlots
    const source = pendingSource as unknown as PendingSource
    const effectFn = effect as ExpandedScope['effect']
    const track = (label: string, body: () => () => void): void => {
      const disposer = effectFn.call(scope, body, label)
      if (typeof disposer === 'function') undo.push(disposer as () => void)
    }

    // Desfazer-mestre (PRIMEIRO registro): desliga o driver e descarta foco/closers.
    track('dsh-btw: expanded view', () => () => {
      hub.attach(undefined)
      disposeCoordinators(internals)
      internals.closers.clear()
      internals.roots.clear()
    })

    // 1. Tipo de aba (id estável prefixado; duplicata lança no DSH).
    track('dsh-btw: expanded tab type', () => tabsService.register({
      id: TAB_ID,
      kind: TAB_KIND,
      keepMounted: true,
      title: () => t('btw.expanded.title'),
    }))

    // 2. Corpo no slot da sidebar (key = id do tipo; inject SEM sessionId/t).
    track('dsh-btw: expanded tab body', () => slotService.inject(TAB_SLOT, () => slotService.register({
      name: TAB_SLOT,
      key: TAB_ID,
      locale: LOCALE,
      inject: (): { storeOf: (sessionId: string) => BtwStore; hub: ExpandedHub } => ({
        storeOf: (sessionId: string) => stores.of(sessionId),
        hub,
      }),
    }, BtwExpandedBody)))

    const closeSession = (sessionId: string): void => {
      const closer = internals.closers.get(sessionId)
      if (closer === undefined) return
      try {
        closer()
      } catch {
        /* aba já fechada */
      }
    }
    const ensureCoordinator = (sessionId: string): void => {
      if (internals.coordinators.has(sessionId)) return
      const coordinator = createFocusCoordinator(source, sessionId, {
        isOpen: () => internals.closers.has(sessionId),
        close: () => { closeSession(sessionId) },
        reopen: () => { void driver.open(sessionId) },
        restoreFocus: () => {
          const doc = (globalThis as { document?: Document }).document
          if (doc === undefined) return false
          return restoreComposerFocus(doc, sessionId, internals.roots.get(sessionId) ?? null)
        },
      })
      internals.coordinators.set(sessionId, coordinator)
    }
    // 3. Driver A: só abre com a sessão em tela e sem pendência ativa.
    const driver: SurfaceDriver = {
      open(sessionId: string): boolean {
        if (verdictOf(pendingOf(source, sessionId)) === 'yield') return false
        if (side.mounted.getSnapshot() !== sessionId) return false
        try {
          side.openContent(TAB_KIND, { sessionId }, { key: sessionId, destination: 'float' })
        } catch {
          return false
        }
        ensureCoordinator(sessionId)
        return true
      },
      close(sessionId: string): void {
        closeSession(sessionId)
      },
    }
    hub.attach(driver)
  } catch (error) {
    drain()
    try {
      hub.attach(undefined)
    } catch {
      /* hub estranho: nada a desligar */
    }
    if (internals !== undefined) disposeCoordinators(internals)
    const reason = error instanceof ExpandedMountError ? error.message : 'falha ao registrar a superfície'
    warnOnce(reason)
  }
}
