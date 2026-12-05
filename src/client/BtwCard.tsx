/**
 * Cartão do `/btw` no slot `conversation.input.dock` — **F2-04**.
 *
 * Entrega o cartão completo: pergunta, raciocínio colapsável, resposta em
 * *streaming* com Markdown pré-sanitizado ({@link sanitizeMarkdown}), rodapé de
 * métricas (tokens, *cache hit*, custo estimado), degradação por tentativa de
 * ferramenta / `max-tokens`, estados `data-btw-state` (`idle|accepting|
 * streaming|done|error|degraded`), `Esc` local e a11y. O cartão **nunca rouba
 * foco** e **nunca** usa `role="dialog"`/`aria-modal`/`autoFocus` — as camadas
 * modais do DSH bloqueiam os comandos de aplicação, inclusive a parada do
 * turno.
 *
 * Contrato fixo da F0-10 que NÃO pode ser renomeado: raiz `[data-btw-card]`
 * com `data-btw-session`, `data-btw-state` e `role="region"`; filhos
 * `data-testid` de {@link BTW_TEST_IDS}. Só `data-*`/`role`/classes
 * `dsh-btw-*` são âncoras (nada de seletor ligado à estrutura do DSH) e o CSS
 * usa só tokens `--dsw-alias-*`.
 *
 * Markdown: a resposta e o raciocínio passam pelo Factory
 * `conversation.chat.reasoning.content` do DSH (via `renderFactorySlot`) dentro
 * de um `ErrorBoundary`; sem o Factory (ou se ele lançar) o fallback é o texto
 * **cru** num nó de texto do React (seguro por construção). Acima de
 * {@link STREAM_MARKDOWN_LIMIT} caracteres, enquanto o *stream* corre, só o
 * fallback é renderizado (cada atualização custaria um parse completo).
 */

import { Component, memo, useDeferredValue, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode, UIEvent } from 'react'
import type { BtwUsage } from '../shared/wire.ts'
import { describeError } from './locales.ts'
import type { BtwKey } from './locales.ts'
import { sanitizeMarkdown } from './markdown-safe.ts'
import { CARD_CSS } from './styles.ts'
import type { BtwView } from './store.ts'

/** Props do cartão entregues pelo slot do dock (F2-04). */
export interface BtwCardProps {
  /** Sessão em tela (escopo `session` do dock). */
  readonly sessionId: string
  /** Hook seletor sintetizado pelo slot a partir de `inject.hooks.btw`. */
  readonly useBtw: <T>(select: (view: BtwView) => T, equal?: (left: T, right: T) => boolean) => T
  /** Aborta a pergunta lateral em voo (botão `btw-stop` ou `Esc`). */
  cancel(): void
  /** Esconde o cartão (o stream continua; `Esc` quando não está ativo). */
  hide(): void
  /** Texto localizado do namespace `dsh-btw` (o slot já entrega o `t` ligado). */
  t(key: BtwKey, params?: Record<string, unknown>): string
  /**
   * Hook seletor do modo expandido (F2-05; sintetizado de `inject.hooks.expanded`).
   * Ausente no cartão da F2-04 sem a F2-05: o botão `btw-expand` não aparece.
   */
  readonly useExpanded?: <T>(select: (state: BtwCardExpandedState) => T, equal?: (left: T, right: T) => boolean) => T
  /** Abre o modo expandido (F2-05; botão `btw-expand`). */
  readonly expand?: () => void
  /** Renderizador de Factory do DSH (presente no slot real; omitido nos testes). */
  renderFactorySlot?: (name: string, props: object, options?: { fallback?: ReactNode }) => ReactNode
}

/** Estado mínimo do modo expandido que o cartão observa (contrato do `ExpandedHub`). */
export interface BtwCardExpandedState {
  readonly supported: boolean
  readonly open: boolean
}

/** Estado do hub expandido quando o slot não entrega `useExpanded` (F2-04 puro). */
const NO_EXPANDED_STATE: BtwCardExpandedState = { supported: false, open: false }

/**
 * Seletor de emergência do modo expandido (sem hooks: o slot o substitui pelo
 * hook sintetizado da F2-05; a presença de `useExpanded` é estável por face).
 * @param select - projeção sobre o estado "sem expandido".
 * @returns o valor projetado.
 */
function useNoExpandedState<T>(select: (state: BtwCardExpandedState) => T): T {
  return select(NO_EXPANDED_STATE)
}

/** `data-testid` estáveis do cartão para os E2E da F2-08 (não renomear). */
export const BTW_TEST_IDS = {
  question: 'btw-question',
  reasoning: 'btw-reasoning',
  reasoningToggle: 'btw-reasoning-toggle',
  answer: 'btw-answer',
  usage: 'btw-usage',
  degraded: 'btw-degraded',
  error: 'btw-error',
  stop: 'btw-stop',
  hide: 'btw-hide',
  expand: 'btw-expand',
} as const

/** Teto de caracteres para renderizar Markdown durante o *stream* (R14). */
export const STREAM_MARKDOWN_LIMIT = 50_000

/** Nome do Factory de Markdown do DSH usado pela resposta e pelo raciocínio. */
const MARKDOWN_FACTORY = 'conversation.chat.reasoning.content'

/** `t` do namespace (assinatura local, igual à do slot). */
type Translate = (key: BtwKey, params?: Record<string, unknown>) => string

/** Props de um bloco de Markdown (resposta ou raciocínio). */
interface MarkdownProps {
  readonly text: string
  readonly running: boolean
  readonly renderFactorySlot?: BtwCardProps['renderFactorySlot']
}

/** Props do bloco de raciocínio. */
interface ReasoningProps extends MarkdownProps {
  readonly toggleLabel: string
}

/** Props do rodapé de métricas. */
interface UsageProps {
  readonly usage: BtwUsage
  readonly t: Translate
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
 * Formata uma contagem de tokens de forma compacta para o rodapé.
 *
 * `999 → '999'`, `1234 → '1.2K'`, `12345 → '12K'`, `1_500_000 → '1.5M'`;
 * valores não finitos/negativos valem `'0'`.
 * @param n - contagem de tokens.
 * @returns o texto compacto.
 */
export function compactTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  if (n < 1000) return String(Math.round(n))
  let factor = 1000
  let suffix = 'K'
  if (n >= 1_000_000_000) {
    factor = 1_000_000_000
    suffix = 'B'
  } else if (n >= 1_000_000) {
    factor = 1_000_000
    suffix = 'M'
  }
  let scaled = n / factor
  if (Math.round(scaled) >= 1000 && factor === 1000) {
    factor = 1_000_000
    suffix = 'M'
    scaled = n / factor
  }
  if (scaled >= 10) return `${Math.round(scaled)}${suffix}`
  const fixed = scaled.toFixed(1)
  return `${fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed}${suffix}`
}

/**
 * Formata um custo em US$ **sem símbolo** (o catálogo E.2 já traz `≈ $`).
 *
 * `null/undefined → undefined`, `0 → '0'`, `0 < v < 0,0001 → '<0.0001'`,
 * `v < 0,01 → 4 casas`, senão 2 casas. Nunca usa `Intl`.
 * @param c - custo estimado em US$.
 * @returns o valor formatado, ou `undefined` quando não há custo.
 */
export function formatUsdAmount(c: number | null | undefined): string | undefined {
  if (typeof c !== 'number' || !Number.isFinite(c) || c < 0) return undefined
  if (c === 0) return '0'
  if (c < 0.0001) return '<0.0001'
  if (c < 0.01) return c.toFixed(4)
  return c.toFixed(2)
}

/**
 * Converte a razão de *cache hit* em percentual inteiro limitado a 0–100.
 * @param r - razão (`cacheHitRatio`) ou `null`.
 * @returns o percentual, ou `undefined` sem razão.
 */
export function cachePercent(r: number | null | undefined): number | undefined {
  if (typeof r !== 'number' || !Number.isFinite(r)) return undefined
  return Math.min(100, Math.max(0, Math.round(r * 100)))
}

/**
 * Texto do rodapé de métricas para o uso informado (mensagem + `title`).
 * @param usage - uso da troca.
 * @param t - `t` do namespace.
 * @returns a mensagem localizada e o `title` com os números completos.
 */
function usageTextOf(usage: BtwUsage, t: Translate): { text: string; title: string } {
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

/**
 * ErrorBoundary de classe para o Factory de Markdown (a Factory é *pre-stable*:
 * se ela lançar, o cartão cai no fallback cru e nunca fica em branco).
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
 * fallback CRU (nunca o texto sanitizado) para o caso de o DSH não ter a
 * Factory registrada.
 * @param props - texto já *deferred* e estado de *streaming*.
 * @returns o nó do Factory (ou o fallback devolvido por ele).
 */
function FactoryMarkdown(props: MarkdownProps & { readonly renderFactorySlot: NonNullable<BtwCardProps['renderFactorySlot']> }): ReactNode {
  const safe = useMemo(() => sanitizeMarkdown(props.text), [props.text])
  const plain = <div className="dsh-btw-plain">{props.text}</div>
  return <>{props.renderFactorySlot(MARKDOWN_FACTORY, { text: safe, running: props.running }, { fallback: plain })}</>
}

/**
 * Corpo de Markdown de um bloco: `useDeferredValue` + limite de *stream*.
 *
 * Sem o Factory (ou acima do limite durante o *stream*) devolve o fallback de
 * texto cru — um nó de texto do React, seguro por construção.
 * @param props - texto, estado de *streaming* e Factory opcional.
 * @returns o nó do Markdown ou o fallback cru.
 */
function MarkdownBody(props: MarkdownProps): ReactNode {
  const deferred = useDeferredValue(props.text)
  const plain = <div className="dsh-btw-plain">{deferred}</div>
  const factory = props.renderFactorySlot
  if (factory === undefined) return plain
  if (props.running && deferred.length > STREAM_MARKDOWN_LIMIT) return plain
  return (
    <MarkdownBoundary fallback={plain}>
      <FactoryMarkdown text={deferred} running={props.running} renderFactorySlot={factory} />
    </MarkdownBoundary>
  )
}

/** Resposta em *streaming* (memo: a atualização do `usage` não a re-renderiza). */
const Answer = memo(function Answer(props: MarkdownProps): ReactNode {
  return <MarkdownBody text={props.text} running={props.running} renderFactorySlot={props.renderFactorySlot} />
})

/** Raciocínio colapsável (fechado por padrão; estado preservado enquanto montado). */
const Reasoning = memo(function Reasoning(props: ReasoningProps): ReactNode {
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
        {props.toggleLabel}
      </button>
      <div className="dsh-btw-reasoning-body" id={bodyId} hidden={!open}>
        {open ? <MarkdownBody text={props.text} running={props.running} renderFactorySlot={props.renderFactorySlot} /> : null}
      </div>
    </div>
  )
})

/** Rodapé de métricas (tokens, *cache hit* e custo) com `title` completo. */
const Usage = memo(function Usage(props: UsageProps): ReactNode {
  const { text, title } = usageTextOf(props.usage, props.t)
  return (
    <div className="dsh-btw-footer" data-testid={BTW_TEST_IDS.usage} title={title}>
      {text}
    </div>
  )
})

/**
 * Corpo do cartão do `/btw` (componente puro antes do `memo`).
 * @param props - sessão, hook seletor, ações, `t` e Factory.
 * @returns o cartão, ou `null` quando ele está oculto.
 */
function BtwCardView(props: BtwCardProps): ReactNode {
  // Todos os seletores estreitos PRIMEIRO; o early return vem depois (hooks iguais sempre).
  const visible = props.useBtw((view) => view.visible)
  const state = props.useBtw((view) => view.state)
  const question = props.useBtw((view) => view.question)
  const reasoning = props.useBtw((view) => view.reasoning)
  const text = props.useBtw((view) => view.text)
  const usage = props.useBtw((view) => view.usage)
  const error = props.useBtw((view) => view.error)
  const degraded = props.useBtw((view) => view.degraded)
  const cancelled = props.useBtw((view) => view.cancelled)
  const openTurn = props.useBtw((view) => view.openTurn)
  const useExpanded = props.useExpanded ?? useNoExpandedState
  const expandedSupported = useExpanded((state) => state.supported)
  const expandedOpen = useExpanded((state) => state.open)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  // "Gruda no fim" só enquanto o usuário estava a ≤ 24 px do fim do corpo.
  const stickToBottomRef = useRef(true)
  useLayoutEffect(() => {
    const element = bodyRef.current
    if (element === null || !stickToBottomRef.current) return
    if (element.scrollHeight > element.clientHeight) element.scrollTop = element.scrollHeight
  }, [text, reasoning])
  const onBodyScroll = (event: UIEvent<HTMLDivElement>): void => {
    const element = event.currentTarget
    stickToBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 24
  }
  const { t } = props
  if (visible !== true) return null
  const active = state === 'accepting' || state === 'streaming'
  const streaming = state === 'streaming'
  const reasoningLabel = t('btw.reasoning.toggle', { tokens: `~${Math.max(1, Math.ceil(reasoning.length / 4))}` })
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape') return
    if (event.nativeEvent.isComposing) return
    // Não alimenta a sequência Esc-Esc de parada do turno (stop-shortcut).
    event.preventDefault()
    if (active) props.cancel()
    else props.hide()
  }
  return (
    <section
      className="dsh-btw-card"
      role="region"
      aria-label={t('btw.card.region')}
      data-btw-card=""
      data-btw-session={props.sessionId}
      data-btw-state={state}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <style data-btw-style="">{CARD_CSS}</style>
      <header className="dsh-btw-header">
        <span className="dsh-btw-title">{t('btw.card.title')}</span>
        {openTurn === true ? <span className="dsh-btw-subtle">{t('btw.card.openTurn')}</span> : null}
        <span className="dsh-btw-actions">
          {active ? (
            <button
              type="button"
              className="dsh-btw-btn dsh-btw-btn-primary"
              data-testid={BTW_TEST_IDS.stop}
              onClick={() => { props.cancel() }}
            >
              {t('btw.action.stop')}
            </button>
          ) : null}
          <button
            type="button"
            className="dsh-btw-btn"
            data-testid={BTW_TEST_IDS.hide}
            onClick={() => { props.hide() }}
          >
            {t('btw.action.hide')}
          </button>
          {expandedSupported ? (
            <button
              type="button"
              className="dsh-btw-btn"
              data-testid={BTW_TEST_IDS.expand}
              aria-label={t('btw.card.expand')}
              aria-expanded={expandedOpen}
              onClick={() => { props.expand?.() }}
            >
              {t('btw.card.expand')}
            </button>
          ) : null}
        </span>
      </header>
      {active ? (
        <div
          className="dsh-btw-progress"
          role="progressbar"
          aria-label={state === 'accepting' ? t('btw.status.accepting') : t('btw.status.streaming')}
        />
      ) : null}
      <div className="dsh-btw-question" data-testid={BTW_TEST_IDS.question}>
        {question !== '' ? question : (state === 'idle' ? t('btw.card.empty') : null)}
      </div>
      <div className="dsh-btw-body" ref={bodyRef} onScroll={onBodyScroll}>
        {reasoning !== '' ? (
          <Reasoning
            text={reasoning}
            running={streaming}
            toggleLabel={reasoningLabel}
            renderFactorySlot={props.renderFactorySlot}
          />
        ) : null}
        {active && text === '' ? <div className="dsh-btw-subtle">{t('btw.card.thinking')}</div> : null}
        <div className="dsh-btw-answer" data-testid={BTW_TEST_IDS.answer} aria-live="polite" aria-busy={active}>
          <Answer text={text} running={streaming} renderFactorySlot={props.renderFactorySlot} />
        </div>
      </div>
      {degraded !== undefined ? (
        <div className="dsh-btw-degraded" data-testid={BTW_TEST_IDS.degraded} role="status">
          {degraded === 'max-tokens' ? t('btw.degraded.maxTokens') : t('btw.degraded.tool')}
        </div>
      ) : null}
      {error !== undefined ? (
        <div className="dsh-btw-error" data-testid={BTW_TEST_IDS.error} role="alert" data-code={error.code}>
          {describeError(error.code, error.message, t)}
        </div>
      ) : null}
      {usage !== undefined ? <Usage usage={usage} t={t} /> : null}
      {cancelled === true ? <div className="dsh-btw-cancelled">{t('btw.card.cancelled')}</div> : null}
    </section>
  )
}

/**
 * Cartão do `/btw` no dock do compositor (memoizado: o `usage` não reprocessa
 * o Markdown — R14).
 */
export const BtwCard: (props: BtwCardProps) => ReactNode = memo(BtwCardView)
