/**
 * Cartão do `/btw` no slot `conversation.input.dock` — **F2-04 + F3-03 + F3-05**.
 *
 * Entrega o cartão completo: fio lateral (as 5 trocas mais recentes + contagem
 * das antigas, até `historyMax` guardadas), campo de **follow-up** (Enter envia
 * pelo mesmo `ask`; `Shift+Enter` quebra a linha; IME não envia), navegação
 * `[`/`]` e `Shift+←/→` por TODAS as trocas, ação **"Inserir no rascunho"**
 * (sem enviar), atalhos locais `c` (copiar Markdown bruto), `x` (limpar — com
 * confirmação quando há mais de uma troca) e `Escape` (cancelar o *stream* ou
 * ocultar preservando o estado) e **`f` promove** a troca em foco a um
 * subagente (F3-05: `promote(exchangeId)`, estados, aviso de aprovações,
 * fluxo do resultado, "Abrir subagente" e degradação por tool-call), pergunta,
 * raciocínio colapsável, resposta em *streaming* com Markdown pré-sanitizado
 * ({@link sanitizeMarkdown}), rodapé de métricas, degradação/erro da linha em
 * foco e a11y.
 *
 * Resiliência operacional (F4-03): o banner `btw-banner` (`role="status"`,
 * `aria-live="polite"`, `data-btw-substate`) mostra retry/fila/espera do
 * provedor e o botão `btw-retry` reenvia a MESMA pergunta quando o erro é
 * `retryable` — sem criar um 2.º botão de cancelar (`btw-stop` continua
 * visível nos estados de espera).
 *
 * O cartão **nunca rouba foco** (sem `.focus()` automático/`autoFocus`), nunca
 * é uma camada modal — as camadas modais do DSH bloqueiam os
 * comandos de aplicação, inclusive a parada do turno — e os atalhos vivem num
 * `onKeyDown` LOCAL (nunca nos atalhos globais do shell): só valem com o foco dentro
 * do cartão e nunca com o alvo editável (exceto `Escape`). O `Esc` sempre faz
 * `preventDefault()` (o `stop-shortcut` global lê `defaultPrevented`) e devolve
 * o foco ao compositor.
 *
 * Contrato fixo da F0-10 que NÃO pode ser renomeado: raiz `[data-btw-card]`
 * com `data-btw-session`, `data-btw-state` e `role="region"`; filhos
 * `data-testid` de {@link BTW_TEST_IDS}; linhas com `data-btw-exchange-id` e
 * `data-btw-focused`. Só `data-*`/`role`/classes `dsh-btw-*` são âncoras (nada
 * de seletor ligado à estrutura do DSH) e o CSS usa só tokens `--dsw-alias-*`.
 *
 * Layout (redesign de UX): cabeçalho enxuto (marca + título + Parar/Expandir/
 * Ocultar), pergunta como citação, resposta em cor primária, avisos como
 * *callouts* com ícone, barra de ações da resposta (métricas à esquerda;
 * copiar, inserir, promover e limpar à direita), aviso da promoção logo abaixo
 * do botão e o follow-up num campo próprio com botão de envio — distinto do
 * compositor. O fio só aparece a partir de 2 trocas (com 1 ele repetiria a
 * pergunta; o DOM continua lá para os contratos de teste).
 *
 * Markdown: a resposta e o raciocínio passam pelo Factory
 * `conversation.chat.reasoning.content` do DSH (via `renderFactorySlot`) dentro
 * de um `ErrorBoundary`; sem o Factory (ou se ele lançar) o fallback é o texto
 * **cru** num nó de texto do React (seguro por construção). Acima de
 * {@link STREAM_MARKDOWN_LIMIT} caracteres, enquanto o *stream* corre, só o
 * fallback é renderizado (cada atualização custaria um parse completo).
 */

import { Component, memo, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FocusEvent, KeyboardEvent, ReactNode, UIEvent } from 'react'
import type { BtwUsage } from '../shared/wire.ts'
import { restoreComposerFocus } from './focus.ts'
import { Glyph } from './icons.tsx'
import type { GlyphName } from './icons.tsx'
import { copyText, createClearConfirm, insertIntoDraft, isEditableTarget, resolveKey } from './keys.ts'
import type { InputActionsLike, InputStateLike } from './keys.ts'
import { describeError } from './locales.ts'
import type { BtwKey } from './locales.ts'
import { sanitizeMarkdown } from './markdown-safe.ts'
import { EMPTY_PROMOTE_SNAPSHOT, PROMOTE_IDLE, canPromote, describePromoteError } from './promote-ui.ts'
import type { PromoteSnapshot, PromoteState } from './promote-ui.ts'
import { CARD_CSS } from './styles.ts'
import { DEFAULT_HISTORY_MAX, buildRows } from './store.ts'
import type { BtwView, BtwViewError, Row } from './store.ts'

/** Props do cartão entregues pelo slot do dock (F2-04 + F3-03). */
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
   * Ausente no cartão sem a F2-05: o botão `btw-expand` não aparece.
   */
  readonly useExpanded?: <T>(select: (state: BtwCardExpandedState) => T, equal?: (left: T, right: T) => boolean) => T
  /** Abre o modo expandido (F2-05; botão `btw-expand`). */
  readonly expand?: () => void
  /** Renderizador de Factory do DSH (presente no slot real; omitido nos testes). */
  renderFactorySlot?: (name: string, props: object, options?: { fallback?: ReactNode }) => ReactNode
  /**
   * Envia um follow-up (F3-03): `store.ask` do mesmo fio. A pergunta anterior
   * (até `historyMax`) vai no SUFIXO do pedido do Host (F3-01).
   */
  readonly follow?: (question: string) => Promise<void>
  /** Limpa o fio (tecla `x`, com confirmação quando há mais de uma troca). */
  readonly clear?: () => void
  /** Foca a linha `index` de {@link buildRows} (clique numa linha da *thread*). */
  readonly focusAt?: (index: number) => void
  /** Foca a troca anterior (`[`, `Shift+←`). */
  readonly focusPrev?: () => void
  /** Foca a próxima troca (`]`, `Shift+→`). */
  readonly focusNext?: () => void
  /** Hidrata `status` + `list` do Host (chamado em `reopen()` pela store). */
  readonly hydrate?: () => Promise<void>
  /** Descarta o fio local (modo `none`). */
  readonly discard?: () => void
  /**
   * Reenvia a mesma pergunta depois de um erro retentável (F4-03). Ausente ⇒ o
   * botão `btw-retry` não aparece (fixtures antigas continuam válidas).
   */
  readonly retry?: () => void
  /** Atualiza o rascunho do follow-up (sobrevive a `hide()`/`reopen()`). */
  readonly setFollowUpDraft?: (text: string) => void
  /**
   * Hook seletor do estado da promoção por troca (F3-05; sintetizado de
   * `inject.hooks.promote` pelo slot). Ausente ⇒ a tecla `f` e o botão
   * `btw-promote` não existem.
   */
  readonly usePromote?: <T>(select: (snapshot: PromoteSnapshot) => T, equal?: (left: T, right: T) => boolean) => T
  /**
   * Promove a troca `exchangeId` a um subagente (F3-05: `f`/botão). O
   * controlador por sessão garante UMA chamada por troca em voo.
   */
  readonly promote?: (exchangeId: string) => void
  /**
   * Abre a conversa do subagente criado (`ctx.uiWorkspace.openSession` com o
   * endereço `continuable`). Ausente ⇒ a ação "Abrir subagente" não aparece
   * (serviço de navegação pré-estável: degrada sem erro).
   */
  readonly openSubagent?: (parentSessionId: string, childId: string) => void
  /**
   * `InputActions` do `InputZone` (prop PADRÃO do dock, sem fiação extra):
   * `captureInsertion()`/`insertText(text, span)` — usados por "Inserir no
   * rascunho". Ausente ⇒ o cartão cai no fallback de cópia.
   */
  readonly inputActions?: InputActionsLike
  /** `InputState` do `InputZone` (fase do editor: `adjudicating|submitting|…`). */
  readonly input?: InputStateLike
  /** Sessão do `InputZone` (`subagent`/`running`; o cartão só lê a forma). */
  readonly session?: BtwCardSessionLike
}

/** Subconjunto da sessão do `InputZone` que o cartão conhece (estrutural). */
export interface BtwCardSessionLike {
  /**
   * `session.subagent` do `InputZone`: `{ address } | null` no DSH (booleano
   * nas fixtures antigas). Qualquer valor não nulo ⇒ sessão de subagente.
   */
  readonly subagent?: boolean | { readonly address?: unknown } | null
  readonly running?: boolean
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

/**
 * Seletor de emergência da promoção quando a face não injeta o hook (Remote
 * sem `promote`): o snapshot vazio deixa tudo em `idle` e nada é oferecido.
 * @param select - projeção sobre o snapshot vazio.
 * @returns o valor projetado.
 */
function useNoPromoteSnapshot<T>(select: (snapshot: PromoteSnapshot) => T): T {
  return select(EMPTY_PROMOTE_SNAPSHOT)
}

/** `data-testid` estáveis do cartão para os E2E da F2-08/F5-02 (não renomear). */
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
  thread: 'btw-thread',
  row: 'btw-thread-row',
  older: 'btw-older',
  counter: 'btw-counter',
  followup: 'btw-followup',
  copy: 'btw-copy',
  insert: 'btw-insert',
  clear: 'btw-clear',
  live: 'btw-live',
  keysHint: 'btw-keys-hint',
  promote: 'btw-promote',
  openSubagent: 'btw-open-subagent',
  promoteNote: 'btw-promote-note',
  promoteRetry: 'btw-promote-retry',
  banner: 'btw-banner',
  retry: 'btw-retry',
} as const

/** Quantas linhas do fio ficam visíveis na lista (as demais viram contagem). */
export const THREAD_VISIBLE_ROWS = 5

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
        <Glyph name="chevron" className="dsh-btw-chevron" size={14} />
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
      <span className="dsh-btw-footer-text">{text}</span>
    </div>
  )
})

/** Props de um botão só de ícone. */
interface IconButtonProps {
  readonly glyph: GlyphName
  /** Nome acessível (texto oculto) e dica (`title`), com o atalho entre parênteses. */
  readonly label: string
  readonly testId?: string
  readonly shortcut?: string
  readonly disabled?: boolean
  /** `danger` pinta o hover com o tom destrutivo (limpar). */
  readonly tone?: 'danger'
  readonly ariaLabel?: string
  readonly ariaExpanded?: boolean
  onClick(): void
}

/**
 * Botão só de ícone (28 px, alvo confortável): o nome acessível é texto real
 * oculto (`.dsh-btw-sr`) — o `textContent` nunca fica vazio — e o `title` mostra
 * o mesmo rótulo com o atalho no hover.
 * @param props - glifo, rótulo e ação.
 * @returns o botão.
 */
function IconButton(props: IconButtonProps): ReactNode {
  return (
    <button
      type="button"
      className="dsh-btw-icon"
      data-testid={props.testId}
      data-btw-tone={props.tone}
      aria-keyshortcuts={props.shortcut}
      aria-label={props.ariaLabel}
      aria-expanded={props.ariaExpanded}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Glyph name={props.glyph} />
      <span className="dsh-btw-sr">{props.label}</span>
    </button>
  )
}

/** Props de um botão com ícone e rótulo visível. */
interface LabeledButtonProps {
  readonly glyph: GlyphName
  readonly label: string
  /** Classes extras (`dsh-btw-btn-primary`, `dsh-btw-btn-outline`, …). */
  readonly variant?: string
  readonly testId?: string
  readonly shortcut?: string
  readonly disabled?: boolean
  readonly busy?: boolean
  readonly emphasis?: 'primary'
  readonly glyphClassName?: string
  onClick(): void
}

/**
 * Botão com ícone + rótulo; em cartões estreitos o rótulo vira texto oculto
 * (container query) e o botão fica só com o ícone, sem perder o nome acessível.
 * @param props - glifo, rótulo, variante e ação.
 * @returns o botão.
 */
function LabeledButton(props: LabeledButtonProps): ReactNode {
  return (
    <button
      type="button"
      className={props.variant === undefined ? 'dsh-btw-btn' : `dsh-btw-btn ${props.variant}`}
      data-testid={props.testId}
      data-btw-emphasis={props.emphasis}
      aria-keyshortcuts={props.shortcut}
      aria-busy={props.busy === true ? true : undefined}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Glyph name={props.glyph} className={props.glyphClassName} />
      <span className="dsh-btw-btn-label">{props.label}</span>
    </button>
  )
}

/** Props de uma linha da *thread*. */
interface ThreadRowProps {
  readonly row: Row
  readonly index: number
  readonly focused: boolean
  /** `true` quando ESTA troca já virou subagente (`data-btw-promoted`). */
  readonly promoted: boolean
  onFocusRow(index: number): void
}

/**
 * Uma linha da *thread*: a pergunta numa linha com reticências (CSS) e o
 * clique focando aquela troca. `React.memo` para as atualizações do *stream*
 * não recriarem a lista inteira (R14).
 * @param props - linha, índice absoluto, foco e callback.
 * @returns o botão da linha.
 */
const ThreadRow = memo(function ThreadRow(props: ThreadRowProps): ReactNode {
  const onFocus = (): void => { props.onFocusRow(props.index) }
  return (
    <button
      type="button"
      className="dsh-btw-row"
      data-testid={BTW_TEST_IDS.row}
      data-btw-exchange-id={props.row.id}
      data-btw-focused={props.focused ? 'true' : 'false'}
      data-btw-promoted={props.promoted ? '' : undefined}
      aria-current={props.focused ? 'true' : undefined}
      title={props.row.question}
      onClick={onFocus}
    >
      <span className="dsh-btw-row-text">{props.row.question}</span>
      {props.promoted ? <Glyph name="branch" size={14} /> : null}
    </button>
  )
})

/** Linha em foco calculada a partir da view (índice absoluto + linha). */
interface FocusedRow {
  readonly row: Row
  readonly index: number
}

/**
 * Resolve a linha em foco: `focusIndex` quando válido, senão a mais nova.
 * @param view - snapshot corrente.
 * @param rows - linhas montadas por {@link buildRows}.
 * @returns a linha e o índice absoluto, ou `undefined` sem linhas.
 */
function focusedRowOf(view: BtwView, rows: readonly Row[]): FocusedRow | undefined {
  if (rows.length === 0) return undefined
  const requested = view.focusIndex
  const index = requested !== undefined && Number.isInteger(requested) && requested >= 0 && requested < rows.length
    ? requested
    : rows.length - 1
  const row = rows[index]
  return row === undefined ? undefined : { row, index }
}

/**
 * Linha de fallback quando `buildRows` está vazio (cartão da F2-04 sem fio:
 * fixtures/expansão leem direto a `view`). Espelha os campos da view.
 * @param view - snapshot corrente.
 * @returns a linha-síntese da view.
 */
function paneRowOf(view: BtwView): Row {
  return {
    id: view.exchangeId ?? '',
    question: view.question,
    answer: view.text,
    ...(view.reasoning === '' ? {} : { reasoning: view.reasoning }),
    ...(view.usage === undefined ? {} : { usage: view.usage }),
    ...(view.degraded === undefined ? {} : { degraded: view.degraded }),
    live: true,
    ...(view.error === undefined ? {} : { error: view.error }),
  }
}

/**
 * Erro localizado do follow-up (o `BtwAskError` da store já traz a mensagem do
 * catálogo; um erro cru vira `btw.error.generic`).
 * @param error - rejeição de `follow`.
 * @param t - `t` do namespace.
 * @returns código estável e mensagem pronta para a UI.
 */
function followErrorOf(error: unknown, t: Translate): BtwViewError {
  const message = error instanceof Error && error.message !== '' ? error.message : t('btw.error.generic')
  const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : 'btw/internal'
  return { code, message }
}

/**
 * Corpo do cartão do `/btw` (componente puro antes do `memo`).
 * @param props - sessão, hook seletor, ações, `t`, Factory e ações do fio.
 * @returns o cartão, ou `null` quando ele está oculto.
 */
function BtwCardView(props: BtwCardProps): ReactNode {
  // Todos os hooks PRIMEIRO; o early return de `visible` vem só no fim.
  const view = props.useBtw((current) => current)
  const useExpanded = props.useExpanded ?? useNoExpandedState
  const expandedSupported = useExpanded((state) => state.supported)
  const expandedOpen = useExpanded((state) => state.open)
  const usePromote = props.usePromote ?? useNoPromoteSnapshot
  const promoteSnapshot = usePromote((snapshot) => snapshot)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const rootRef = useRef<HTMLElement | null>(null)
  // "Gruda no fim" só enquanto o usuário estava a ≤ 24 px do fim do corpo.
  const stickToBottomRef = useRef(true)
  /** Elemento que tinha o foco antes de o foco entrar no cartão (fallback do Esc). */
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const clearConfirm = useMemo(() => createClearConfirm({}), [])
  const [clearArmed, setClearArmed] = useState(false)
  const [liveMessage, setLiveMessage] = useState('')
  const [localDraft, setLocalDraft] = useState('')
  const [followError, setFollowError] = useState<BtwViewError | undefined>(undefined)
  const [followPending, setFollowPending] = useState(false)

  useEffect(() => {
    return clearConfirm.subscribe(() => { setClearArmed(clearConfirm.isArmed()) })
  }, [clearConfirm])
  useEffect(() => {
    return () => { clearConfirm.disarm() }
  }, [clearConfirm])

  const { t } = props
  const state = view.state
  const visible = view.visible
  const active = state === 'accepting' || state === 'streaming'
  const streaming = state === 'streaming'
  const thread = view.thread
  const historyMax = typeof view.historyMax === 'number' && view.historyMax >= 1
    ? Math.floor(view.historyMax)
    : DEFAULT_HISTORY_MAX
  const rows = useMemo(() => buildRows(view), [view])
  const focused = useMemo(() => focusedRowOf(view, rows), [view, rows])
  const pane = focused === undefined ? paneRowOf(view) : focused.row
  const paneIndex = focused?.index
  const streamingPane = pane.live && streaming
  const reasoningLabel = t('btw.reasoning.toggle', {
    tokens: `~${Math.max(1, Math.ceil((pane.reasoning ?? '').length / 4))}`,
  })
  const draftValue = props.setFollowUpDraft === undefined ? localDraft : (view.followUpDraft ?? '')
  const threadCount = thread?.length ?? 0
  const emptyMessage = rows.length === 0 && pane.question === '' && state === 'idle'
    ? (view.persistence === 'none' ? t('btw.thread.none') : t('btw.card.empty'))
    : null
  useLayoutEffect(() => {
    const element = bodyRef.current
    if (element === null || !stickToBottomRef.current) return
    if (element.scrollHeight > element.clientHeight) element.scrollTop = element.scrollHeight
  }, [pane.answer, pane.reasoning])
  const onBodyScroll = (event: UIEvent<HTMLDivElement>): void => {
    const element = event.currentTarget
    stickToBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 24
  }
  if (visible !== true) return null

  // ── Promoção `f` (F3-05) ──────────────────────────────────────────────────
  // A linha em foco define a troca promovida; o controlador por sessão
  // (injetado pelo `mount.ts`) garante UMA chamada por troca em voo.
  const focusedId = pane.id
  const promoteState: PromoteState = focusedId === ''
    ? PROMOTE_IDLE
    : (promoteSnapshot.states[focusedId] ?? PROMOTE_IDLE)
  const promotePromising = promoteState.kind === 'promoting'
  const promoteError = promoteState.kind === 'error' ? describePromoteError(promoteState) : undefined
  const subagentSession = props.session?.subagent
  const isSubagentSession = subagentSession !== undefined && subagentSession !== null && subagentSession !== false
  const promoteOffered = canPromote({
    promotion: view.promotion === 'available' ? 'available' : 'unavailable',
    isSubagent: isSubagentSession,
    rowCommitted: focused !== undefined && !pane.live,
    state: promoteState,
  }) && props.promote !== undefined
  const promoteSection = promoteOffered || promoteState.kind === 'done'
  const promoteErrorMessage = promoteState.kind === 'error' && promoteError !== undefined && !promoteError.silent
    ? t(
      promoteError.key as BtwKey,
      promoteError.key === 'btw.promote.error.generic' ? { hint: promoteState.hostMessage ?? '' } : {},
    )
    : undefined
  const promoteDeliveryKey: BtwKey = view.promotionDelivery === 'caller'
    ? 'btw.promote.callerResult'
    : 'btw.promote.parentWakes'
  const keysHint = promoteOffered
    ? `${t('btw.keys.hint')} · ${t('btw.keys.hintPromote')}`
    : t('btw.keys.hint')

  const docOf = (): Document | undefined => {
    const own = rootRef.current
    if (own !== null) return own.ownerDocument
    return typeof document === 'undefined' ? undefined : document
  }

  /** Devolve o foco ao compositor (ou ao elemento anterior ao cartão). */
  const returnComposerFocus = (): void => {
    const doc = docOf()
    const own = rootRef.current
    if (doc !== undefined && restoreComposerFocus(doc, props.sessionId, own)) return
    const previous = previousFocusRef.current
    if (previous === null || !previous.isConnected) return
    try {
      previous.focus({ preventScroll: true })
    } catch {
      try {
        previous.focus()
      } catch {
        /* devolver o foco nunca pode lançar */
      }
    }
  }

  const disarm = (): void => { clearConfirm.disarm() }

  const doCopy = async (): Promise<void> => {
    if (pane.answer === '') return
    const copied = await copyText(pane.answer)
    setLiveMessage(t(copied ? 'btw.copy.done' : 'btw.copy.failed'))
  }

  const doInsert = async (): Promise<void> => {
    if (pane.answer === '') return
    const outcome = await insertIntoDraft(pane.answer, props.inputActions, props.input)
    if (outcome === 'inserted') {
      setLiveMessage(t('btw.insert.done'))
      returnComposerFocus()
      return
    }
    if (outcome === 'busy') {
      setLiveMessage(t('btw.insert.busy'))
      return
    }
    if (outcome === 'fallback') {
      setLiveMessage(t('btw.insert.fallback'))
      return
    }
    setLiveMessage(t('btw.copy.failed'))
  }

  const doClear = (): void => {
    const total = rows.length
    const outcome = clearConfirm.press(total)
    if (outcome === 'cleared') {
      clearConfirm.disarm()
      setLiveMessage('')
      props.clear?.()
      return
    }
    // O aviso vem de `clearArmed` e some quando a confirmação expira; um texto
    // guardado aqui ficaria na tela depois disso, pedindo um 2.º x que já não limpa.
    setLiveMessage('')
  }

  const submitFollowUp = async (): Promise<void> => {
    if (active || followPending) return
    const question = draftValue.trim()
    if (question === '') return
    const follow = props.follow
    if (follow === undefined) return
    setFollowError(undefined)
    setFollowPending(true)
    try {
      await follow(question)
      if (props.setFollowUpDraft === undefined) setLocalDraft('')
      else props.setFollowUpDraft('')
      // Decisão 1: o cartão ganha foco ao enviar um follow-up (o campo fica
      // desabilitado durante a resposta; os atalhos voltam a valer).
      rootRef.current?.focus({ preventScroll: true })
    } catch (error) {
      // Decisão 6: rejeição MANTÉM o texto e mostra a mensagem localizada.
      setFollowError(followErrorOf(error, t))
    } finally {
      setFollowPending(false)
    }
  }

  const onDraftChange = (value: string): void => {
    if (props.setFollowUpDraft === undefined) setLocalDraft(value)
    else props.setFollowUpDraft(value)
  }

  const onDraftKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter') return
    const native = event.nativeEvent
    // IME (zh/ja): Enter que fecha a composição não envia o follow-up.
    if (native.isComposing === true || native.keyCode === 229) return
    if (event.shiftKey || event.repeat) return
    event.preventDefault()
    void submitFollowUp()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const native = event.nativeEvent
    const action = resolveKey({
      key: native.key,
      ctrlKey: native.ctrlKey,
      altKey: native.altKey,
      metaKey: native.metaKey,
      shiftKey: native.shiftKey,
      repeat: native.repeat,
      defaultPrevented: native.defaultPrevented,
      isComposing: native.isComposing,
      keyCode: native.keyCode,
    }, {
      inEditable: isEditableTarget(native.target),
      streaming: active,
      // A tecla `f` acompanha o botão: existe só quando a promoção é oferecida
      // e fica desabilitada durante `promoting` (idempotência no controlador).
      canPromote: promoteOffered && !promotePromising,
      hasRows: rows.length > 0,
    })
    // "Outra tecla desarma o x" (decisão 3; sem modal — R16).
    if (action !== 'clear') disarm()
    if (action === undefined) return
    event.preventDefault()
    switch (action) {
      case 'cancel':
        props.cancel()
        break
      case 'hide':
        returnComposerFocus()
        props.hide()
        break
      case 'copy':
        void doCopy()
        break
      case 'clear':
        doClear()
        break
      case 'promote':
        props.promote?.(pane.id)
        break
      case 'prev':
        props.focusPrev?.()
        break
      case 'next':
        props.focusNext?.()
        break
      default:
        break
    }
  }

  const onFocus = (event: FocusEvent<HTMLElement>): void => {
    const related = event.relatedTarget
    if (related instanceof Node && rootRef.current?.contains(related) === true) return
    previousFocusRef.current = related instanceof HTMLElement ? related : null
  }

  const visibleRows = rows.length > THREAD_VISIBLE_ROWS ? rows.slice(-THREAD_VISIBLE_ROWS) : rows
  const firstVisibleIndex = rows.length - visibleRows.length
  const counterLabel = t('btw.thread.position', {
    i: (paneIndex ?? 0) + 1,
    n: rows.length,
  })
  const armedMessage = clearArmed ? t('btw.confirm.clear', { n: rows.length }) : ''
  const liveText = armedMessage !== '' ? armedMessage : (promoteErrorMessage ?? liveMessage)
  const liveTone = armedMessage !== '' ? 'warn' : (promoteErrorMessage !== undefined ? 'error' : undefined)
  const retryOffered = !active && pane.error?.retryable === true && props.retry !== undefined
  const promoteRetryOffered = promoteState.kind === 'error' && promoteState.retryable && promoteError?.hidesButton !== true
  // Barra de ações: some só enquanto a pergunta ainda não tem nenhum texto de
  // resposta (o "Pensando…" é o único sinal útil nesse instante).
  const toolbarShown = !active || pane.answer !== ''
  const sendDisabled = active || followPending || props.follow === undefined || draftValue.trim() === ''
  const questionEmpty = pane.question === '' && emptyMessage !== null
  return (
    <section
      ref={rootRef}
      className="dsh-btw-card"
      role="region"
      aria-label={t('btw.card.region')}
      data-btw-card=""
      data-btw-session={props.sessionId}
      data-btw-state={state}
      data-btw-promote={promoteState.kind}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
    >
      <style data-btw-style="">{CARD_CSS}</style>
      <header className="dsh-btw-header">
        <span className="dsh-btw-lead" aria-hidden="true">
          <Glyph name="side" />
        </span>
        <span className="dsh-btw-title">{t('btw.card.title')}</span>
        {view.openTurn === true ? (
          <span className="dsh-btw-chip" title={t('btw.card.openTurn')}>
            <span className="dsh-btw-chip-text">{t('btw.card.openTurn')}</span>
          </span>
        ) : null}
        <span className="dsh-btw-actions">
          {active ? (
            <LabeledButton
              glyph="stop"
              variant="dsh-btw-btn-outline"
              label={t('btw.action.stop')}
              testId={BTW_TEST_IDS.stop}
              onClick={() => { disarm(); props.cancel() }}
            />
          ) : null}
          {expandedSupported ? (
            <IconButton
              glyph="expand"
              label={t('btw.card.expand')}
              ariaLabel={t('btw.card.expand')}
              ariaExpanded={expandedOpen}
              testId={BTW_TEST_IDS.expand}
              onClick={() => { props.expand?.() }}
            />
          ) : null}
          <IconButton
            glyph="hide"
            label={t('btw.action.hide')}
            testId={BTW_TEST_IDS.hide}
            shortcut="Escape"
            onClick={() => { disarm(); returnComposerFocus(); props.hide() }}
          />
        </span>
      </header>
      {active ? (
        <div
          className="dsh-btw-progress"
          role="progressbar"
          aria-label={state === 'accepting' ? t('btw.status.accepting') : t('btw.status.streaming')}
        />
      ) : null}
      {view.banner !== undefined ? (
        <div
          className="dsh-btw-banner"
          data-testid={BTW_TEST_IDS.banner}
          data-btw-substate={view.substate}
          data-tone={view.banner.tone}
          role="status"
          aria-live="polite"
        >
          {t(view.banner.messageKey, view.banner.params)}
        </div>
      ) : null}
      {rows.length > 0 ? (
        <div className="dsh-btw-thread" data-testid={BTW_TEST_IDS.thread} data-btw-thread-count={rows.length}>
          {rows.length > THREAD_VISIBLE_ROWS || threadCount > 0 ? (
            <div className="dsh-btw-thread-meta">
              {rows.length > THREAD_VISIBLE_ROWS ? (
                <span className="dsh-btw-older" data-testid={BTW_TEST_IDS.older}>
                  {t('btw.thread.older', { k: rows.length - THREAD_VISIBLE_ROWS })}
                </span>
              ) : null}
              {threadCount > 0 ? (
                <span className="dsh-btw-counter" data-testid={BTW_TEST_IDS.counter} aria-label={counterLabel}>
                  {t('btw.thread.counter', { n: threadCount, max: historyMax })}
                </span>
              ) : null}
            </div>
          ) : null}
          <div className="dsh-btw-thread-list">
            {visibleRows.map((row, offset) => (
              <ThreadRow
                key={row.id === '' ? `live-${offset}` : row.id}
                row={row}
                index={firstVisibleIndex + offset}
                focused={focused?.index === firstVisibleIndex + offset}
                promoted={promoteSnapshot.states[row.id]?.kind === 'done'}
                onFocusRow={(index) => { disarm(); props.focusAt?.(index) }}
              />
            ))}
          </div>
        </div>
      ) : null}
      <div
        className="dsh-btw-question"
        data-testid={BTW_TEST_IDS.question}
        data-btw-empty={questionEmpty ? '' : undefined}
        title={pane.question !== '' ? pane.question : undefined}
      >
        {pane.question !== '' ? pane.question : emptyMessage}
      </div>
      <div className="dsh-btw-body" ref={bodyRef} onScroll={onBodyScroll}>
        {pane.reasoning !== undefined ? (
          <Reasoning
            text={pane.reasoning}
            running={streamingPane}
            toggleLabel={reasoningLabel}
            renderFactorySlot={props.renderFactorySlot}
          />
        ) : null}
        {streamingPane && pane.answer === '' ? <div className="dsh-btw-thinking">{t('btw.card.thinking')}</div> : null}
        <div
          className="dsh-btw-answer"
          data-testid={BTW_TEST_IDS.answer}
          aria-live="polite"
          aria-busy={active}
        >
          <Answer text={pane.answer} running={streamingPane} renderFactorySlot={props.renderFactorySlot} />
        </div>
      </div>
      {pane.degraded !== undefined ? (
        <div className="dsh-btw-callout dsh-btw-degraded" data-testid={BTW_TEST_IDS.degraded} role="status">
          <Glyph name="warning" />
          <span className="dsh-btw-callout-text">
            {pane.degraded === 'max-tokens' ? t('btw.degraded.maxTokens') : t('btw.degraded.tool')}
          </span>
        </div>
      ) : null}
      {pane.error !== undefined ? (
        <div className="dsh-btw-error-row">
          <div className="dsh-btw-callout dsh-btw-error" data-testid={BTW_TEST_IDS.error} role="alert" data-code={pane.error.code}>
            <Glyph name="warning" />
            <span className="dsh-btw-callout-text">
              {describeError(pane.error.code, pane.error.message, t, pane.error.reason)}
              {pane.answer !== '' ? ` ${t('btw.error.partialNote')}` : null}
            </span>
          </div>
          {retryOffered ? (
            <LabeledButton
              glyph="retry"
              variant="dsh-btw-btn-primary"
              label={t('btw.action.retry')}
              testId={BTW_TEST_IDS.retry}
              onClick={() => { disarm(); props.retry?.() }}
            />
          ) : null}
        </div>
      ) : null}
      {view.cancelled === true ? <div className="dsh-btw-cancelled">{t('btw.card.cancelled')}</div> : null}
      {/* O cartão cresce para CIMA (fica encaixado sobre o compositor): avisos
          entram acima dos controles a que respondem, e nada abaixo deles muda
          de lugar entre um clique e o seguinte (o 2.º clique do limpar). */}
      <div className="dsh-btw-live" data-testid={BTW_TEST_IDS.live} data-btw-tone={liveText === '' ? undefined : liveTone} aria-live="polite">
        {liveText}
      </div>
      {toolbarShown ? (
        <div className="dsh-btw-toolbar">
          {/* Uso e dica de teclas dividem a mesma célula: o foco só troca a
              visibilidade, nunca a altura do cartão. */}
          <div className="dsh-btw-status">
            {pane.usage !== undefined ? <Usage usage={pane.usage} t={t} /> : null}
            <div className="dsh-btw-keys-hint" data-testid={BTW_TEST_IDS.keysHint}>
              {keysHint}
            </div>
          </div>
          <div className="dsh-btw-tools" role="group" aria-label={t('btw.card.actions')}>
            <IconButton
              glyph="copy"
              label={t('btw.action.copy')}
              testId={BTW_TEST_IDS.copy}
              shortcut="c"
              disabled={pane.answer === ''}
              onClick={() => { disarm(); void doCopy() }}
            />
            <IconButton
              glyph="insert"
              label={t('btw.action.insert')}
              testId={BTW_TEST_IDS.insert}
              disabled={pane.answer === ''}
              onClick={() => { disarm(); void doInsert() }}
            />
            {promoteOffered ? (
              <LabeledButton
                glyph="branch"
                label={t('btw.action.promote')}
                testId={BTW_TEST_IDS.promote}
                shortcut="f"
                busy={promotePromising}
                disabled={promotePromising}
                emphasis={pane.degraded === 'tool-call-attempt' ? 'primary' : undefined}
                onClick={() => { disarm(); props.promote?.(pane.id) }}
              />
            ) : null}
            {promoteRetryOffered ? (
              <LabeledButton
                glyph="retry"
                label={t('btw.action.retry')}
                testId={BTW_TEST_IDS.promoteRetry}
                onClick={() => { disarm(); props.promote?.(pane.id) }}
              />
            ) : null}
            <span className="dsh-btw-tools-sep" aria-hidden="true" />
            <IconButton
              glyph="trash"
              label={t('btw.action.clear')}
              testId={BTW_TEST_IDS.clear}
              shortcut="x"
              tone="danger"
              onClick={() => { doClear() }}
            />
          </div>
        </div>
      ) : null}
      {promoteSection ? (
        <div
          className="dsh-btw-promote"
          data-testid={BTW_TEST_IDS.promoteNote}
          data-btw-promote-state={promoteState.kind}
        >
          {promoteState.kind === 'done' ? (
            <>
              <Glyph name="check" />
              <span className="dsh-btw-promote-text dsh-btw-promote-created">
                {t('btw.promote.created', { name: promoteState.name })}
              </span>
              {props.openSubagent !== undefined ? (
                <LabeledButton
                  glyph="open"
                  variant="dsh-btw-btn-outline"
                  label={t('btw.promote.open')}
                  testId={BTW_TEST_IDS.openSubagent}
                  onClick={() => { props.openSubagent?.(props.sessionId, promoteState.childId) }}
                />
              ) : null}
            </>
          ) : (
            <>
              <Glyph name={promotePromising ? 'spinner' : 'warning'} className={promotePromising ? 'dsh-btw-spin' : undefined} />
              <span className="dsh-btw-promote-text">
                {promotePromising ? (
                  <>
                    <span className="dsh-btw-promote-busy" role="status">{t('btw.promote.promoting')}</span>
                    {' '}
                  </>
                ) : null}
                {/* Avisos persistentes e discretos, logo abaixo do botão: o filho NUNCA pede aprovações. */}
                <span className="dsh-btw-promote-warning">{t('btw.promote.warning')}</span>
                {' '}
                <span className="dsh-btw-promote-delivery">{t(promoteDeliveryKey)}</span>
                {props.session?.running === true ? (
                  <>
                    {' '}
                    <span className="dsh-btw-promote-snapshot">{t('btw.promote.snapshot')}</span>
                  </>
                ) : null}
              </span>
            </>
          )}
        </div>
      ) : null}
      {followError !== undefined ? (
        <div
          className="dsh-btw-callout dsh-btw-error"
          data-testid="btw-followup-error"
          role="alert"
          data-code={followError.code}
        >
          <Glyph name="warning" />
          <span className="dsh-btw-callout-text">{followError.message}</span>
        </div>
      ) : null}
      <div className="dsh-btw-compose">
        <textarea
          className="dsh-btw-followup"
          data-testid={BTW_TEST_IDS.followup}
          rows={1}
          aria-label={t('btw.followup.label')}
          placeholder={t('btw.followup.placeholder')}
          value={draftValue}
          disabled={active}
          onChange={(event) => { onDraftChange(event.currentTarget.value) }}
          onKeyDown={onDraftKeyDown}
        />
        <button
          type="button"
          className="dsh-btw-icon dsh-btw-send"
          data-btw-action="send"
          title={t('btw.followup.send')}
          disabled={sendDisabled}
          onClick={() => { disarm(); void submitFollowUp() }}
        >
          <Glyph name="send" />
          <span className="dsh-btw-sr">{t('btw.followup.send')}</span>
        </button>
      </div>
    </section>
  )
}

/**
 * Cartão do `/btw` no dock do compositor (memoizado: o `usage` não reprocessa
 * o Markdown — R14).
 */
export const BtwCard: (props: BtwCardProps) => ReactNode = memo(BtwCardView)
