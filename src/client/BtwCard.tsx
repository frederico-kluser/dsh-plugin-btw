/**
 * Cartão do `/btw` no slot `conversation.input.dock` — **esqueleto da F2-02**.
 *
 * A F2-04 substitui este arquivo por inteiro (thread, ações, Markdown
 * pré-sanitizado, estados completos) **sem editar `mount.ts`**: o slot é
 * registrado com `inject: sessionId => faceOf(sessionId)` e a face entrega a
 * view por `hooks: { btw }`, que o DSH converte na prop `useBtw`.
 *
 * Contrato fixo da F0-10 que NÃO pode ser renomeado: raiz `[data-btw-card]`
 * com `data-btw-session`, `data-btw-state` (`idle|accepting|streaming|done|
 * error|degraded`) e `role="region"`. Nunca `role="dialog"` (bloquearia os
 * comandos de aplicação, inclusive a parada do turno).
 */

import type { ReactElement } from 'react'
import type { BtwView } from './store.ts'

/** Props mínimas do cartão (a F2-04 amplia: thread, ações, atalhos). */
export interface BtwCardProps {
  /** Sessão em tela (escopo `session` do dock). */
  readonly sessionId: string
  /** Hook seletor sintetizado pelo slot a partir de `inject.hooks.btw`. */
  readonly useBtw: <T>(select: (view: BtwView) => T) => T
}

/**
 * Raiz do cartão do `/btw` no dock do compositor.
 * @param props - sessão e hook seletor da view.
 * @returns o cartão, ou `null` quando ele está oculto (o dock não renderiza).
 */
export function BtwCard(props: BtwCardProps): ReactElement | null {
  const view = props.useBtw((current) => current)
  if (view.visible !== true) return null
  return (
    <div
      data-btw-card=""
      data-btw-session={props.sessionId}
      data-btw-state={view.state}
      role="region"
      aria-live="polite"
    >
      {view.text}
    </div>
  )
}
