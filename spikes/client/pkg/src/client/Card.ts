/**
 * Cartão no `conversation.input.dock` (superfície PRIMÁRIA do ADR-07).
 *
 * Contrato de DOM com a F2-04/F2-05/F2-08 (não renomear):
 * raiz `<section role="region" data-btw-card data-btw-session data-btw-state>`
 * + filhos `data-testid` (`btw-question`, `btw-reasoning`,
 * `btw-reasoning-toggle`, `btw-answer`, `btw-usage`, `btw-degraded`,
 * `btw-error`, `btw-stop`, `btw-hide`, `btw-expand`).
 *
 * Teclado LOCAL no cartão (`tabIndex={-1}`, RC-36): `Esc` chama
 * `preventDefault()` — sem isso o gesto alimenta a sequência Esc-Esc de parada
 * do turno (`stop-shortcut.ts:31-55`, que ignora `defaultPrevented`).
 * `c` copia, `x` limpa (o spike não implementa `f` nem "inserir no rascunho").
 */
import { createElement, useState } from 'react'
// Valor de PLATAFORMA (`PLATFORM_MODULES` do shell): o build o deixa externo.
import { MarkdownText as PrimitiveMarkdownText } from '@deepseek-ai/dsh-client-ui-primitives'
import { idleSession } from './store'
import type { BtwSnapshot, BtwState } from './store'
import { sanitizeMarkdown } from './markdown-safe'

/** Textos que o `MarkdownText` exige (ele não tem i18n embutido). */
export interface MarkdownLabels {
  code: { copyLabel: string; copiedLabel: string }
  footnotes: string
}

/** Assinatura mínima do componente de plataforma (o spike não checa tipos). */
type MarkdownComponent = (props: { text: string; labels: MarkdownLabels }) => unknown

/** Renderiza Markdown pelo componente REAL do DSH (RC-35), já pré-sanitizado. */
export function markdown(text: string, labels: MarkdownLabels): unknown {
  return createElement(PrimitiveMarkdownText as unknown as MarkdownComponent, { text, labels })
}

/** Props do cartão: runtime (`sessionId`) + locale (`t`) + face injetada. */
export interface CardProps {
  sessionId: string
  t: (key: string, params?: Record<string, unknown>) => string
  useBtw: <T>(selector: (snapshot: BtwSnapshot) => T) => T
  actions: {
    cancel: () => void
    hide: () => void
    clear: () => void
    copy: () => void
  }
  expand: (surface?: 'sidebar' | 'overlay') => { ok: boolean; error?: string }
  canExpand: () => boolean
}

/** Estilo de um botão-fantasma pequeno do cartão. */
function ghostButton(): Record<string, string | number> {
  return {
    appearance: 'none',
    border: '1px solid var(--dsw-alias-border-l2)',
    background: 'transparent',
    color: 'var(--dsw-alias-label-secondary)',
    borderRadius: 'var(--dsw-radius-sm)',
    padding: '1px 6px',
    fontSize: 12,
    cursor: 'pointer',
    lineHeight: 1.4,
  }
}

/** Estilo de uma linha de metadados. */
function metaStyle(): Record<string, string | number> {
  return { color: 'var(--dsw-alias-label-tertiary)', fontSize: 11 }
}

/**
 * Cartão do dock. Sem estado no Host: tudo vem do store falso por `useBtw`.
 * @param props - identidade da sessão, tradução, hook do store e ações injetadas.
 */
export function Card(props: CardProps): unknown {
  const snapshot = props.useBtw((value) => value)
  // O hero (sessão em branco) mostra o cartão OCIOSO: sem nenhuma escrita no
  // store ele ainda precisa existir no DOM (E4).
  const session = snapshot.sessions[props.sessionId] ?? idleSession()
  const [reasoningOpen, setReasoningOpen] = useState(false)
  const state: BtwState = session.state
  if (session.hidden) return null
  const streaming = state === 'accepting' || state === 'streaming'
  const labels: MarkdownLabels = {
    code: { copyLabel: props.t('md.copy'), copiedLabel: props.t('md.copied') },
    footnotes: props.t('md.footnotes'),
  }
  const answerText = snapshot.rawMode ? session.answer : sanitizeMarkdown(session.answer)

  const onKeyDown = (event: { key: string; preventDefault: () => void; stopPropagation: () => void }): void => {
    if (event.key === 'Escape') {
      // RC-36: preventDefault impede a sequência Esc-Esc de parada do turno.
      event.preventDefault()
      event.stopPropagation()
      if (streaming) props.actions.cancel()
      else props.actions.hide()
      return
    }
    if (event.key === 'c') {
      event.preventDefault()
      props.actions.copy()
      return
    }
    if (event.key === 'x') {
      event.preventDefault()
      props.actions.clear()
    }
  }

  const head = createElement(
    'div',
    { key: 'head', style: { display: 'flex', alignItems: 'center', gap: 8 } },
    createElement(
      'span',
      {
        key: 'q',
        'data-testid': 'btw-question',
        style: { flex: 1, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      },
      session.question === '' ? props.t('card.placeholder') : session.question,
    ),
    createElement('span', { key: 'state', style: metaStyle() }, state),
    createElement(
      'button',
      {
        key: 'reasoning-toggle',
        type: 'button',
        'data-testid': 'btw-reasoning-toggle',
        'aria-expanded': reasoningOpen,
        onClick: () => setReasoningOpen((open) => !open),
        style: { ...ghostButton(), display: session.reasoning === '' ? 'none' : undefined },
      },
      props.t('card.reasoning'),
    ),
    createElement(
      'button',
      {
        key: 'expand',
        type: 'button',
        'data-testid': 'btw-expand',
        disabled: !props.canExpand(),
        onClick: () => props.expand('sidebar'),
        style: ghostButton(),
      },
      props.t('card.expand'),
    ),
    createElement(
      'button',
      { key: 'hide', type: 'button', 'data-testid': 'btw-hide', onClick: () => props.actions.hide(), style: ghostButton() },
      props.t('card.hide'),
    ),
  )

  const children: unknown[] = [head]
  if (streaming) {
    children.push(
      createElement(
        'button',
        { key: 'stop', type: 'button', 'data-testid': 'btw-stop', onClick: () => props.actions.cancel(), style: ghostButton() },
        props.t('card.stop'),
      ),
    )
  }
  if (session.error !== undefined) {
    children.push(
      createElement(
        'div',
        {
          key: 'error',
          'data-testid': 'btw-error',
          role: 'status',
          style: { color: 'var(--dsw-alias-label-error)', fontSize: 12 },
        },
        `${props.t('card.error')}: ${session.error.code} ${session.error.message}`,
      ),
    )
  }
  if (session.degraded !== undefined) {
    children.push(
      createElement(
        'div',
        {
          key: 'degraded',
          'data-testid': 'btw-degraded',
          role: 'status',
          style: { color: 'var(--dsw-alias-state-warn-primary)', fontSize: 12 },
        },
        `${props.t('card.degraded')} (${session.degraded})`,
      ),
    )
  }
  children.push(
    createElement(
      'div',
      {
        key: 'answer',
        'data-testid': 'btw-answer',
        style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'var(--dsw-alias-label-primary)' },
      },
      state === 'idle'
        ? props.t('card.placeholder')
        : createElement(PrimitiveMarkdownText as unknown as MarkdownComponent, { text: answerText, labels }),
    ),
  )
  if (reasoningOpen) {
    children.push(
      createElement(
        'div',
        {
          key: 'reasoning',
          'data-testid': 'btw-reasoning',
          style: { whiteSpace: 'pre-wrap', color: 'var(--dsw-alias-label-secondary)', fontSize: 12 },
        },
        session.reasoning,
      ),
    )
  }
  if (session.usage !== undefined) {
    children.push(
      createElement(
        'div',
        { key: 'usage', 'data-testid': 'btw-usage', style: metaStyle() },
        `${props.t('card.usage')}: in=${session.usage.inputTokens} cache=${session.usage.cacheReadTokens} out=${session.usage.outputTokens}`,
      ),
    )
  }

  return createElement(
    'section',
    {
      role: 'region',
      'aria-label': props.t('card.region'),
      'data-btw-card': '',
      'data-btw-session': props.sessionId,
      'data-btw-state': state,
      tabIndex: -1,
      onKeyDown,
      style: {
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        margin: '6px 0',
        padding: '8px 10px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-md)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 13,
        maxHeight: 260,
        overflowY: 'auto',
        outline: 'none',
      },
    },
    ...children,
  )
}
