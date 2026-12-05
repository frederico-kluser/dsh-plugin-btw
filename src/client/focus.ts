/**
 * Cessão de foco do modo expandido do `/btw` — **puro** (F2-05, N6/RC-29).
 *
 * Quando uma **aprovação, pergunta ou revisão de plano** fica pendente na sessão
 * (`uiSession.pendingInteractions`), o expandido precisa sair da frente sem
 * perder estado e sem disputar teclado: o `Enter`/`Escape` dessas interações são
 * `onKeyDown` locais do cartão de aprovação, e a camada modal do DSH
 * (`role="dialog"`/`aria-modal`) bloquearia a parada do turno. A regra da casa é
 * simples:
 *
 * - `active` — nada pendente: o expandido pode estar aberto e o foco é livre;
 * - `yield` — existe interação pendente (`pendingInteraction !== undefined`): o
 *   expandido **fecha** (a superfície de aprovação aparece) e nada no `/btw` pode
 *   tomar o teclado; quando a pendência termina, o painel reabre e o foco volta
 *   ao compositor **de forma adiada** (o dock kit foca painéis depois do commit
 *   do DOM).
 *
 * Este arquivo não importa o DSH (nem `import type`): os serviços entram como
 * tipos estruturais. Também não registra listener global: o coordenador só
 * assina a fonte observável e reage a mudanças.
 */

/** Veredito de foco de uma sessão: sem pendência (`active`) ou ceder (`yield`). */
export type FocusVerdict = 'active' | 'yield'

/**
 * Calcula o veredito a partir do valor de `pendingInteraction`.
 *
 * `undefined` = nada pendente ⇒ `active`; QUALQUER outro valor (aprovação,
 * pergunta, revisão de plano — o DSH não promete a forma aqui) ⇒ `yield`.
 * @param pending - `pendingInteraction` da sessão (ou `undefined`).
 * @returns o veredito de foco.
 */
export function verdictOf(pending: unknown): FocusVerdict {
  return pending === undefined ? 'active' : 'yield'
}

/**
 * Fonte observável de pendências (`uiSession.pendingInteractions`).
 *
 * É o `HostObservable<ReadonlyMap<SessionId, PendingInteraction>>` do DSH visto
 * de forma estrutural: `getSnapshot()` devolve o mapa atual e `subscribe()`
 * notifica a cada mudança (o listener não recebe o mapa).
 */
export interface PendingSource {
  getSnapshot(): ReadonlyMap<string, unknown>
  subscribe(listener: () => void): () => void
}

/** Portas que o coordenador aciona ao ceder e ao retomar o foco. */
export interface YieldPorts {
  /** `true` quando a superfície expandida está aberta agora. */
  isOpen(): boolean
  /** Fecha a superfície cedendo o espaço (sem descartar o estado do `/btw`). */
  close(): void
  /** Reabre a superfície quando a pendência termina. */
  reopen(): void
  /** Devolve o foco ao compositor da mesma sessão (`false` se não deve roubar). */
  restoreFocus(): boolean
}

/** Coordenador de foco de UMA sessão (criado no primeiro `open` do expandido). */
export interface FocusCoordinator {
  /** Veredito corrente (recalculado só para a sessão dona). */
  readonly verdict: FocusVerdict
  /** `true` enquanto o expandido está fechado por cessão (reabrir ao voltar). */
  readonly ceded: boolean
  /** Cancela a assinatura e silencia as chamadas adiadas (idempotente). */
  dispose(): void
}

/**
 * Adiamento padrão de {@link createFocusCoordinator}: **2× rAF**; sem
 * `requestAnimationFrame` (Node/jsdom sem `pretendToBeVisual`), `setTimeout(0)`.
 * @param fn - trabalho a executar depois do commit do DOM.
 */
function defaultDefer(fn: () => void): void {
  const globals = globalThis as {
    requestAnimationFrame?: (callback: FrameRequestCallback) => number
  }
  const frame = globals.requestAnimationFrame
  if (typeof frame === 'function') {
    frame(() => { frame(() => { fn() }) })
    return
  }
  setTimeout(fn, 0)
}

/**
 * `pendingInteraction` de uma sessão na fonte, sem lançar.
 * @param source - fonte observável de pendências.
 * @param sessionId - sessão dona do expandido.
 * @returns o valor pendente, ou `undefined`.
 */
function pendingOf(source: PendingSource, sessionId: string): unknown {
  try {
    return source.getSnapshot().get(sessionId)
  } catch {
    return undefined
  }
}

/**
 * Cria o coordenador de foco de uma sessão.
 *
 * O veredito inicial é calculado na criação; a cada notificação da fonte ele é
 * recalculado **só** para `sessionId` e o coordenador age apenas na mudança:
 * `active → yield` fecha a superfície UMA vez (`ceded = ports.isOpen()`);
 * `yield → active` reabre (se algo foi cedido) e agenda `restoreFocus` para
 * depois do commit do DOM.
 * @param source - fonte observável de pendências do DSH.
 * @param sessionId - sessão dona do expandido.
 * @param ports - portas de fechar/reabrir/restaurar foco.
 * @param defer - agendador injetável (padrão: 2× rAF ou `setTimeout(0)`).
 * @returns o coordenador (nunca lança nas portas; `dispose()` é idempotente).
 */
export function createFocusCoordinator(
  source: PendingSource,
  sessionId: string,
  ports: YieldPorts,
  defer: (fn: () => void) => void = defaultDefer,
): FocusCoordinator {
  let verdict: FocusVerdict = verdictOf(pendingOf(source, sessionId))
  let ceded = false
  let disposed = false

  const onChange = (): void => {
    if (disposed) return
    const next = verdictOf(pendingOf(source, sessionId))
    if (next === verdict) return
    verdict = next
    if (next === 'yield') {
      ceded = ports.isOpen()
      if (!ceded) return
      try {
        ports.close()
      } catch {
        /* fechar a superfície não pode derrubar a UI */
      }
      return
    }
    // yield → active: sem algo cedido, não há nada a reabrir nem foco a devolver.
    if (!ceded) return
    ceded = false
    try {
      ports.reopen()
    } catch {
      /* reabrir é best-effort; o foco ainda pode voltar */
    }
    defer(() => {
      if (disposed) return
      try {
        ports.restoreFocus()
      } catch {
        /* devolver o foco nunca pode lançar */
      }
    })
  }

  let unsubscribe: () => void = () => {}
  try {
    unsubscribe = source.subscribe(onChange)
  } catch {
    unsubscribe = () => {}
  }

  return {
    get verdict(): FocusVerdict {
      return verdict
    },
    get ceded(): boolean {
      return ceded
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      try {
        unsubscribe()
      } catch {
        /* assinatura já cancelada */
      }
    },
  }
}

/**
 * Acha o compositor da sessão no DOM.
 *
 * O compositor é `[data-composer-input]` (o `contenteditable`) dentro de
 * `[data-conversation-session="<id>"]`. Compara atributos (sem `CSS.escape`,
 * que o browser de LAN/HTTP simples pode não ter para ids arbitrários).
 * @param doc - documento da página.
 * @param sessionId - sessão dona do compositor.
 * @returns o compositor, ou `null`.
 */
function findComposer(doc: Document, sessionId: string): HTMLElement | null {
  const inputs = doc.querySelectorAll<HTMLElement>('[data-composer-input]')
  for (const input of inputs) {
    const scope = input.closest<HTMLElement>('[data-conversation-session]')
    if (scope !== null && scope.getAttribute('data-conversation-session') === sessionId) return input
  }
  return null
}

/**
 * Devolve o foco ao compositor da sessão, **sem roubar** foco do usuário.
 *
 * Regras (N6): compositor ausente ou `contenteditable="false"` (o DSH desabilita
 * o editor durante `submitting`) ⇒ `false` sem focar; `document.activeElement`
 * já é outro elemento que não é `body`, não está dentro de `own` (a raiz do
 * corpo expandido) e não é o próprio compositor ⇒ `false` (o usuário deu foco a
 * outra coisa). Caso contrário foca o compositor com `preventScroll`.
 * @param doc - documento da página.
 * @param sessionId - sessão dona do compositor.
 * @param own - raiz do corpo expandido (foco aí dentro pode ser devolvido).
 * @returns `true` quando o foco foi devolvido ao compositor.
 */
export function restoreComposerFocus(doc: Document, sessionId: string, own?: Element | null): boolean {
  const composer = findComposer(doc, sessionId)
  if (composer === null) return false
  if (composer.getAttribute('contenteditable') === 'false') return false
  const active = doc.activeElement
  const outsideOwn = own === undefined || own === null || !own.contains(active)
  if (active !== null && active !== doc.body && active !== composer && outsideOwn) return false
  try {
    composer.focus({ preventScroll: true })
  } catch {
    try {
      composer.focus()
    } catch {
      return false
    }
  }
  return true
}

/**
 * Forma estrutural do `useSessionStatus` do DSH (`ui-session-status`): hook que
 * recebe um seletor sobre o mapa de estado das sessões.
 */
export type UseSessionStatusLike = <T>(
  select: (sessions: ReadonlyMap<string, { readonly pendingInteraction: unknown }>) => T,
) => T

/**
 * Hook de leitura do veredito de foco a partir do `useSessionStatus` do DSH.
 *
 * O hook de verdade é INJETADO (o cliente do plugin não importa `ui-session`):
 * assim a regra fica testável com um hook falso e o componente não precisa
 * saber de onde o `pendingInteraction` vem.
 * @param useSessionStatus - `useSessionStatus` do DSH (ou um falso nos testes).
 * @param sessionId - sessão dona do expandido.
 * @returns o veredito corrente.
 */
export function useFocusVerdict(useSessionStatus: UseSessionStatusLike, sessionId: string): FocusVerdict {
  const pending = useSessionStatus((sessions) => sessions.get(sessionId)?.pendingInteraction)
  return verdictOf(pending)
}
