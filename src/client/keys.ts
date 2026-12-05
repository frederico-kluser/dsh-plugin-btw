/**
 * Atalhos, cópia e inserção no rascunho do `/btw` — **F3-03, PASSO 2**.
 *
 * Módulo **puro**: sem DSH, sem React e sem timers reais (o relógio e o
 * `setTimeout`/`clearTimeout` são injetados em {@link createClearConfirm}; nos
 * testes de cliente os timers manuais da suíte substituem os globais). Os
 * tipos do compositor são **estruturais** (`InputActionsLike`/`InputStateLike`)
 * para o cartão continuar sem importar `@deepseek-ai/*` (critério da F2-04).
 *
 * Regras de teclado (ROADMAP F3-03/PASSO 2):
 * - `c`/`x`/`f` só **sem** modificadores, sem `repeat`, e só com `hasRows`;
 *   `f` só quando a promoção existe;
 * - `[`/`]` vêm do `event.key` (no layout ABNT2 o AltGr produz Ctrl+Alt ⇒
 *   aceitos como `prev`/`next`; só `metaKey` invalida);
 * - `Shift+ArrowLeft/Right` ⇒ `prev`/`next`;
 * - `Escape` ⇒ `cancel` durante o *stream*, senão `hide` — e é o **único**
 *   atalho tratado com o alvo editável (o compositor de follow-up do cartão).
 * - `defaultPrevented`, composição IME (`isComposing`/`keyCode 229`) nunca são
 *   consumidos.
 *
 * Cópia (`copyText`) reimplementa o *fallback* do `ui-primitives` do DSH sem
 * importá-lo: Clipboard API → `execCommand('copy')` com `<textarea readonly>`
 * fora da tela em contexto inseguro (HTTP de LAN, o caso normal do `/btw`),
 * restaurando o foco e **nunca lançando**.
 */

/** Evento de teclado estrutural (o `KeyboardEvent` do DOM serve). */
export interface KeyLike {
  readonly key: string
  readonly ctrlKey?: boolean
  readonly altKey?: boolean
  readonly metaKey?: boolean
  readonly shiftKey?: boolean
  readonly repeat?: boolean
  readonly defaultPrevented?: boolean
  readonly isComposing?: boolean
  readonly keyCode?: number
}

/** Ação local do cartão resolvida a partir de uma tecla. */
export type BtwKeyAction = 'copy' | 'clear' | 'hide' | 'cancel' | 'promote' | 'prev' | 'next'

/** Contexto da resolução de tecla (calculado pelo cartão a cada `keydown`). */
export interface KeyContext {
  /** Alvo editável (`input`/`textarea`/`select`/`contentEditable`/`role=textbox`). */
  readonly inEditable: boolean
  /** Há uma troca ativa (`accepting|streaming`): `Escape` cancela. */
  readonly streaming: boolean
  /** A promoção `f` está disponível (a F3-05 injeta `promote`). */
  readonly canPromote: boolean
  /** Há linhas no fio (troca em foco): `c`/`x`/`f` só existem com elas. */
  readonly hasRows: boolean
}

/** Teclas de ação que nunca repetem por `repeat` (segurar a tecla não dispara). */
const REPEATABLE_IGNORED = new Set(['c', 'x', 'f'])

/**
 * `true` quando o alvo do evento é editável (o texto do compositor não pode
 * virar atalho destrutivo: `x` limpa, `f` promove).
 * @param target - `event.target` (qualquer valor; só `Element` conta).
 * @returns se o alvo é um campo editável.
 */
export function isEditableTarget(target: unknown): boolean {
  if (target === null || target === undefined) return false
  if (typeof target !== 'object') return false
  const element = target as {
    readonly tagName?: unknown
    readonly isContentEditable?: unknown
    readonly getAttribute?: unknown
  }
  const tag = typeof element.tagName === 'string' ? element.tagName.toLowerCase() : ''
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true
  if (element.isContentEditable === true) return true
  if (typeof element.getAttribute === 'function') {
    try {
      const role = (element.getAttribute as (name: string) => string | null)('role')
      if (role === 'textbox') return true
    } catch {
      /* getAttribute hostil não pode derrubar a resolução da tecla */
    }
  }
  return false
}

/**
 * Resolve uma tecla do cartão em {@link BtwKeyAction}.
 *
 * O cartão chama esta função **apenas** no `onKeyDown` local da raiz
 * `[data-btw-card]` (nunca em `ctx.shortcuts`, que é global): atalhos só valem
 * com o foco dentro do cartão.
 * @param ev - tecla (estrutural: `KeyboardEvent` do DOM ou fake dos testes).
 * @param ctx - alvo editável, streaming, promoção e existência de linhas.
 * @returns a ação, ou `undefined` quando a tecla não é do `/btw`.
 */
export function resolveKey(ev: KeyLike, ctx: KeyContext): BtwKeyAction | undefined {
  if (ev.defaultPrevented === true) return undefined
  // IME (zh/ja): a tecla pertence à composição, nunca ao cartão.
  if (ev.isComposing === true || ev.keyCode === 229) return undefined
  if (ev.key === 'Escape') return ctx.streaming ? 'cancel' : 'hide'
  // Com o alvo editável SÓ o `Escape` é tratado (o resto é texto do compositor).
  if (ctx.inEditable) return undefined
  if (ev.repeat === true && REPEATABLE_IGNORED.has(ev.key)) return undefined
  const plain = ev.ctrlKey !== true && ev.altKey !== true && ev.metaKey !== true && ev.shiftKey !== true
  if (ev.key === 'c' || ev.key === 'x' || ev.key === 'f') {
    if (!plain || !ctx.hasRows) return undefined
    if (ev.key === 'f') return ctx.canPromote ? 'promote' : undefined
    return ev.key === 'c' ? 'copy' : 'clear'
  }
  if (ev.key === '[' || ev.key === ']') {
    // ABNT2: `[`/`]` chegam como AltGr (Ctrl+Alt). Só `metaKey` invalida.
    if (ev.metaKey === true) return undefined
    if (ev.shiftKey === true) return undefined
    const altGraph = ev.ctrlKey === true && ev.altKey === true
    if ((ev.ctrlKey === true || ev.altKey === true) && !altGraph) return undefined
    return ev.key === '[' ? 'prev' : 'next'
  }
  if (ev.shiftKey === true) {
    if (ev.key === 'ArrowLeft') return 'prev'
    if (ev.key === 'ArrowRight') return 'next'
  }
  return undefined
}

/** Face estrutural da Clipboard API (ausente em HTTP de LAN). */
interface ClipboardLike {
  writeText?(text: string): Promise<void>
}

/**
 * Copia `text` para a área de transferência: Clipboard API, senão o
 * *fallback* `execCommand('copy')`. Restaura o foco anterior e **nunca lança**.
 * @param text - texto (Markdown bruto da resposta em foco).
 * @returns `true` quando alguma das duas vias copiou.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    const clipboard = clipboardOf()
    if (clipboard !== undefined && typeof clipboard.writeText === 'function') {
      try {
        await clipboard.writeText(text)
        return true
      } catch {
        /* contexto inseguro/permissão negada: cai no fallback */
      }
    }
  } catch {
    /* acesso hostil a `navigator.clipboard` também cai no fallback */
  }
  return execCommandCopy(text)
}

/**
 * Lê a Clipboard API sem lançar (indefinida em HTTP simples de LAN).
 * @returns a face da Clipboard API, ou `undefined`.
 */
function clipboardOf(): ClipboardLike | undefined {
  try {
    if (typeof navigator === 'undefined') return undefined
    const candidate = (navigator as Navigator & { readonly clipboard?: unknown }).clipboard
    if (typeof candidate !== 'object' || candidate === null) return undefined
    return candidate as ClipboardLike
  } catch {
    return undefined
  }
}

/**
 * *Fallback* de cópia por `execCommand('copy')` com um `<textarea readonly>`
 * fora da tela (o gesto do usuário — tecla/clique — conta como ativação).
 * @param text - texto a copiar.
 * @returns `true` quando `document.execCommand('copy')` devolveu `true`.
 */
function execCommandCopy(text: string): boolean {
  try {
    if (typeof document === 'undefined') return false
    const doc = document
    const body = doc.body
    if (body === null) return false
    const active = doc.activeElement
    const area = doc.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.setAttribute('aria-hidden', 'true')
    area.style.position = 'fixed'
    area.style.top = '-1000px'
    area.style.left = '-1000px'
    area.style.opacity = '0'
    body.append(area)
    try {
      try {
        area.focus({ preventScroll: true })
      } catch {
        area.focus()
      }
      area.select()
      const exec = (doc as Document & { execCommand?: (command: string) => boolean }).execCommand
      return typeof exec === 'function' && exec.call(doc, 'copy') === true
    } finally {
      area.remove()
      restoreFocus(active, doc)
    }
  } catch {
    return false
  }
}

/**
 * Devolve o foco ao elemento anterior quando ele ainda está no documento.
 * @param element - elemento que tinha o foco antes da cópia.
 * @param doc - documento da página.
 */
function restoreFocus(element: Element | null, doc: Document): void {
  if (element === null || element === doc.body) return
  if (!element.isConnected) return
  const focusable = element as { focus?: unknown }
  if (typeof focusable.focus !== 'function') return
  try {
    ;(focusable.focus as (options?: { preventScroll?: boolean }) => void).call(element, { preventScroll: true })
  } catch {
    try {
      ;(focusable.focus as () => void).call(element)
    } catch {
      /* devolver o foco nunca pode lançar */
    }
  }
}

/** Fases do compositor em que o editor está travado (`InputState.phase`). */
const BUSY_PHASES = new Set(['adjudicating', 'submitting', 'sending'])

/** Span de inserção capturado (estrutural: o `TokenSpan` do DSH é opaco). */
export type TokenSpanLike = unknown

/**
 * Face usada da `InputActions` do DSH — estrutural, sem importar o contrato.
 *
 * `captureInsertion()` devolve o span da seleção; `insertText(text, span)`
 * substitui esse span e devolve `false` se o rascunho mudou ou o editor travou
 * (mesma semântica de uma colagem).
 */
export interface InputActionsLike {
  captureInsertion?(): TokenSpanLike
  insertText?(text: string, span: TokenSpanLike): boolean
}

/** Estado mínimo do compositor usado pelo cartão (`InputState.phase`). */
export interface InputStateLike {
  readonly phase?: string
}

/** Resultado de {@link insertIntoDraft}. */
export type InsertOutcome = 'inserted' | 'busy' | 'fallback' | 'failed'

/**
 * Insere o Markdown da resposta no rascunho do compositor, **sem enviar**.
 *
 * Sem `captureInsertion`/`insertText` cai na cópia para a área de
 * transferência (`fallback`); com o compositor travado (`phase` em
 * `adjudicating|submitting|sending`) devolve `busy` sem tocar no editor; senão
 * captura o span e insere **na mesma tick** (`insertText` devolvendo `false`
 * também é `busy`: o rascunho mudou). Nunca chama `submit`.
 * @param text - Markdown bruto da resposta em foco.
 * @param actions - `InputActions` do dock (opcional).
 * @param input - `InputState` do dock (opcional).
 * @returns o desfecho da inserção.
 */
export async function insertIntoDraft(
  text: string,
  actions: InputActionsLike | undefined,
  input: InputStateLike | undefined,
): Promise<InsertOutcome> {
  const capture = actions?.captureInsertion
  const insert = actions?.insertText
  if (actions === undefined || typeof capture !== 'function' || typeof insert !== 'function') {
    return (await copyText(text)) ? 'fallback' : 'failed'
  }
  if (input !== undefined && typeof input.phase === 'string' && BUSY_PHASES.has(input.phase)) return 'busy'
  let span: TokenSpanLike
  try {
    span = capture.call(actions)
  } catch {
    return 'busy'
  }
  try {
    return insert.call(actions, text, span) === true ? 'inserted' : 'busy'
  } catch {
    return 'busy'
  }
}

/** Janela da confirmação do `x` (> 1 troca exige um segundo `x`). */
export const CLEAR_CONFIRM_MS = 3_000

/** Temporizadores injetáveis da confirmação do `x` (testes usam os manuais). */
export interface ClearConfirmOptions {
  /** Relógio em ms (padrão `Date.now`; o prazo real é do timer). */
  readonly now?: () => number
  /** Agenda o desarme (padrão `setTimeout` global). */
  readonly setTimeout?: (fn: () => void, ms: number) => unknown
  /** Cancela o desarme (padrão `clearTimeout` global). */
  readonly clearTimeout?: (handle: unknown) => void
}

/** Máquina do `x` (limpar com confirmação quando há mais de uma troca). */
export interface ClearConfirm {
  /**
   * Pressiona o `x`.
   * @param count - trocas em tela na hora do `x`.
   * @returns `cleared` para limpar agora, `armed` quando falta o 2.º `x`.
   */
  press(count: number): 'cleared' | 'armed'
  /** Desarma (outra tecla/ação ou desmonte). */
  disarm(): void
  /** `true` quando o 2.º `x` dentro do prazo confirmaria. */
  isArmed(): boolean
  /** Assina as mudanças de `isArmed`; devolve o desassinador. */
  subscribe(listener: () => void): () => void
}

/**
 * Cria a máquina do `x` (≤ 1 troca limpa na hora; > 1 arma por 3 s).
 *
 * O prazo vem do timer injetado; `now()` é um segundo relógio para o caso de
 * o timer atrasar e o usuário apertar `x` já fora da janela (o `press` desarma
 * antes de decidir quando `now()` mostra que o prazo passou).
 * @param options - relógio e timers (padrão: globais do browser/jsdom).
 * @returns a máquina pronta para o cartão.
 */
export function createClearConfirm(options: ClearConfirmOptions = {}): ClearConfirm {
  const now = options.now ?? (() => Date.now())
  const schedule = options.setTimeout ?? ((fn: () => void, ms: number): unknown => setTimeout(fn, ms))
  const cancelHandle = options.clearTimeout ?? ((handle: unknown): void => {
    clearTimeout(handle as ReturnType<typeof setTimeout>)
  })
  const listeners = new Set<() => void>()
  let handle: unknown
  let armedAt = 0
  let armed = false

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        /* um assinante quebrado não pode derrubar o cartão */
      }
    }
  }

  const disarm = (): void => {
    if (!armed && handle === undefined) return
    armed = false
    armedAt = 0
    if (handle !== undefined) {
      const pending = handle
      handle = undefined
      try {
        cancelHandle(pending)
      } catch {
        /* cancelar um timer já disparado nunca lança por contrato */
      }
    }
    notify()
  }

  return {
    press(count: number): 'cleared' | 'armed' {
      const total = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0
      if (total <= 1) {
        disarm()
        return 'cleared'
      }
      if (armed && now() - armedAt > CLEAR_CONFIRM_MS) disarm()
      if (armed) {
        disarm()
        return 'cleared'
      }
      armed = true
      armedAt = now()
      const timer = schedule(() => {
        handle = undefined
        if (!armed) return
        armed = false
        armedAt = 0
        notify()
      }, CLEAR_CONFIRM_MS)
      handle = timer
      notify()
      return 'armed'
    },
    disarm,
    isArmed(): boolean {
      return armed
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
