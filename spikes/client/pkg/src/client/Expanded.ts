/**
 * Modo expandido do spike — as DUAS candidatas do ADR-07:
 *
 * A) `sidebarRight.openContent(kind, content, { key, destination: 'float' })`
 *    — corpo em `sidebar.right.pane.tab` (key = id do tipo) e título em
 *    `sidebar.right.pane.tab.title`; `useTabInfo()` entrega
 *    `tab.navigation.params` + `tab.actions.close()` + `panel.isFloating`.
 *    A aba é efêmera (reload fecha) e o layout é POR SESSÃO (`key =
 *    sessionId`), o que é a base do P2.
 * B) `shell.overlay` (escopo root, SEM `sessionId`) — resolve a sessão por
 *    `ctx.sidebarRight.mounted` e CEDE (renderiza `null`) enquanto
 *    `ctx.uiSession.pendingInteractions` tem pendência para ela (P4/E5c).
 *
 * Nunca `role="dialog"` (bloquearia a parada) e nunca `conversation.composer`.
 */
import { createElement } from 'react'
import { MarkdownText as PrimitiveMarkdownText } from '@deepseek-ai/dsh-client-ui-primitives'
import type { BtwSnapshot, BtwState } from './store'
import type { MarkdownLabels } from './Card'
import { sanitizeMarkdown } from './markdown-safe'

/** Assinatura mínima do `MarkdownText` de plataforma. */
type MarkdownComponent = (props: { text: string; labels: MarkdownLabels }) => unknown

/** Props comuns das três faces do expandido. */
interface ExpandedProps {
  t: (key: string, params?: Record<string, unknown>) => string
  useBtw: <T>(selector: (snapshot: BtwSnapshot) => T) => T
}

/** Props do corpo ligado a uma aba do sidebar float (escopo session, keyed). */
export interface SidebarTabBodyProps extends ExpandedProps {
  sessionId: string
  useTabInfo: () => {
    panel: { isFloating: boolean }
    tab: {
      navigation: { params?: { sessionId?: string } }
      actions: { close: () => void }
    }
  } | undefined
}

/** Props do título da aba (`sidebar.right.pane.tab.title`). */
export interface SidebarTabTitleProps {
  t: (key: string, params?: Record<string, unknown>) => string
}

/** Props do overlay root (sem `sessionId`: resolve por `mounted`). */
export interface OverlayProps extends ExpandedProps {
  usePending: <T>(selector: (map: ReadonlyMap<string, unknown>) => T) => T
  useMounted: <T>(selector: (sessionId: string | undefined) => T) => T
  closeOverlay: () => void
}

/** Props do indicador opcional em `conversation.composer.dock` (E13). */
export interface IndicatorProps extends ExpandedProps {
  sessionId: string
}

/** Labels de Markdown montados com o `t` do namespace. */
function labelsOf(t: ExpandedProps['t']): MarkdownLabels {
  return { code: { copyLabel: t('md.copy'), copiedLabel: t('md.copied') }, footnotes: t('md.footnotes') }
}

/** Corpo visual compartilhado: pergunta, resposta (Markdown pré-sanitizado), uso. */
function ExchangeView(props: {
  t: ExpandedProps['t']
  snapshot: BtwSnapshot
  sessionId: string
  surface: 'sidebar-float' | 'overlay'
  onClose: () => void
}): unknown {
  const session = props.snapshot.sessions[props.sessionId]
  const state: BtwState = session?.state ?? 'idle'
  const raw = session?.answer ?? ''
  const answer = props.snapshot.rawMode ? raw : sanitizeMarkdown(raw)
  // O `shell.overlay` é uma CAMADA `pointer-events: none` com filhos
  // `pointer-events: auto` (AppFrame.module.css): um corpo `height:100%`
  // cobriria a página inteira e interceptaria cliques do compositor. O overlay
  // do spike é um cartão flutuante ancorado no canto — nunca uma tela cheia.
  const baseStyle: Record<string, string | number> = {
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    padding: 12,
    color: 'var(--dsw-alias-label-primary)',
    fontSize: 13,
    overflowY: 'auto',
  }
  const layoutStyle: Record<string, string | number> =
    props.surface === 'overlay'
      ? {
        position: 'absolute',
        top: 'var(--dsh-frame-overlay-top, 72px)',
        right: 16,
        width: 420,
        maxWidth: '92vw',
        maxHeight: '70vh',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-lg)',
        background: 'var(--dsw-alias-bg-layer-1)',
        boxShadow: '0 12px 32px var(--dsw-alias-bg-mask-1)',
      }
      : { height: '100%' }
  return createElement(
    'section',
    {
      role: 'region',
      'aria-label': props.t('expanded.title'),
      'data-btw-expanded': '',
      'data-btw-session': props.sessionId,
      'data-btw-surface': props.surface,
      'data-btw-state': state,
      style: { ...baseStyle, ...layoutStyle },
    },
    createElement(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 8 } },
      createElement('strong', { style: { flex: 1 } }, session?.question ?? props.t('expanded.empty')),
      createElement('span', { style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 11 } }, state),
      createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'btw-expanded-close',
          onClick: () => props.onClose(),
          style: {
            appearance: 'none',
            border: '1px solid var(--dsw-alias-border-l2)',
            background: 'transparent',
            color: 'var(--dsw-alias-label-secondary)',
            borderRadius: 'var(--dsw-radius-sm)',
            padding: '2px 8px',
            fontSize: 12,
            cursor: 'pointer',
          },
        },
        props.t('expanded.close'),
      ),
    ),
    createElement(
      'div',
      { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } },
      answer === ''
        ? props.t('expanded.empty')
        : createElement(PrimitiveMarkdownText as unknown as MarkdownComponent, { text: answer, labels: labelsOf(props.t) }),
    ),
    session?.usage === undefined
      ? null
      : createElement(
        'div',
        { style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 11 } },
        `${props.t('card.usage')}: in=${session.usage.inputTokens} cache=${session.usage.cacheReadTokens} out=${session.usage.outputTokens}`,
      ),
  )
}

/**
 * Corpo da aba do sidebar float (candidata A).
 * @param props - `useTabInfo` dá a sessão/parâmetros da aba; `useBtw` dá o estado.
 */
export function ExpandedSidebarBody(props: SidebarTabBodyProps): unknown {
  const snapshot = props.useBtw((value) => value)
  const info = props.useTabInfo()
  const target = info?.tab?.navigation?.params?.sessionId ?? props.sessionId
  return ExchangeView({
    t: props.t,
    snapshot,
    sessionId: target,
    surface: 'sidebar-float',
    onClose: () => info?.tab?.actions?.close(),
  })
}

/**
 * Título da aba do sidebar float.
 * @param props - só a tradução é usada (`t('expanded.title')`).
 */
export function ExpandedSidebarTitle(props: SidebarTabTitleProps): unknown {
  return createElement('span', null, props.t('expanded.title'))
}

/**
 * Overlay B: cede por `pendingInteractions` e não recebe `sessionId` do slot
 * (root scope) — a sessão vem de `sidebarRight.mounted`.
 * @param props - hooks de store/pendências/sessão em tela + fechamento.
 */
export function ExpandedOverlay(props: OverlayProps): unknown {
  const snapshot = props.useBtw((value) => value)
  const pending = props.usePending((map) => map)
  const mounted = props.useMounted((sessionId) => sessionId)
  const target = snapshot.overlaySession
  if (target === undefined) return null
  if (mounted !== target) return null
  // E5(c): aprovação/pergunta pendente NÃO pode ser encoberta por painel overlay.
  if (pending.get(target) !== undefined) return null
  return ExchangeView({
    t: props.t,
    snapshot,
    sessionId: target,
    surface: 'overlay',
    onClose: props.closeOverlay,
  })
}

/**
 * Indicador opcional "BTW em andamento…" em `conversation.composer.dock` (E13):
 * existe só em `accepting|streaming` e some com o *fallback* do compositor sob
 * takeover (é filho dele).
 * @param props - `useBtw` decide a visibilidade.
 */
export function BtwIndicator(props: IndicatorProps): unknown {
  const snapshot = props.useBtw((value) => value)
  const session = snapshot.sessions[props.sessionId] ?? undefined
  const state = session?.state
  if (state !== 'accepting' && state !== 'streaming') return null
  return createElement(
    'span',
    {
      'data-btw-indicator': '',
      'data-btw-state': state,
      style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 11, padding: '0 6px' },
    },
    props.t('indicator.running'),
  )
}
