/**
 * Fonte da *pipeline* `/btw` (ui-input-trigger) — **esqueleto da F2-02**.
 *
 * A F2-03 substitui este arquivo por inteiro (gatilho completo: `matchSpace`,
 * `matchEnter`, claim/submit com ACK, recusas e reabertura), sem precisar mexer
 * em `mount.ts`: as assinaturas públicas (`createBtwSource`, `BtwSourceDeps`)
 * são o contrato entre as duas tarefas.
 *
 * O mínimo daqui já cumpre a regra de ouro do RC-26: `matchEnter` **sempre
 * reclama** `/btw …` (nunca devolve `undefined`), para um `/btw …` digitado não
 * cair no modelo como mensagem comum. O `submit` é um *placeholder* explícito
 * (devolve erro localizado) até a F2-03 ligar o `ask` da store.
 */

import type { BtwStores } from './store.ts'
import type { BtwKey } from './locales.ts'

/** Projeção de sessão que a *pipeline* entrega a uma fonte. */
export interface BtwSourceSession {
  readonly sessionId: string
}

/** Requisição de candidatos do menu `/`. */
export interface BtwSourceCandidateRequest {
  readonly query: string
  readonly position: string
  readonly signal: AbortSignal
}

/** Um candidato do menu `/`. */
export interface BtwSourceCandidate {
  readonly name: string
  readonly label?: string
  readonly description?: string
  readonly hint?: string
}

/** Resultado de uma submissão de claim (`SubmitOutcome` do DSH). */
export interface BtwSourceSubmitOutcome {
  readonly kind: 'success' | 'error'
  readonly text?: string
}

/** Claim de comando entregue ao compositor (chip `/btw`). */
export interface BtwSourceClaim {
  readonly name: string
  readonly token: string
  readonly hint?: string
  readonly submit: (args: string) => Promise<BtwSourceSubmitOutcome>
}

/** Resultado de adjudicação (`PickOutcome` do DSH, subconjunto mínimo). */
export type BtwSourcePick = { readonly claim: BtwSourceClaim } | 'handled' | undefined

/** Dependências injetadas na fonte (a F2-03 acrescenta o `ask`, não as remove). */
export interface BtwSourceDeps {
  readonly stores: Pick<BtwStores, 'of'>
  readonly t: (key: BtwKey, params?: Record<string, unknown>) => string
  readonly isSubagent: (id: string) => boolean
  readonly maxQuestionChars: number
}

/** Fonte registrada em `inputTriggers.registerSource` (nome único `dsh-btw`). */
export interface BtwSource {
  readonly trigger: '/'
  readonly name: 'dsh-btw'
  readonly order: -10
  readonly showGroupTitle: false
  candidates(session: BtwSourceSession, request: BtwSourceCandidateRequest): Promise<readonly BtwSourceCandidate[]>
  onPick(): BtwSourcePick
  matchSpace(): BtwSourcePick
  matchClaim(): Promise<BtwSourceClaim | undefined>
  matchEnter(
    session: BtwSourceSession,
    line: string,
    signal: AbortSignal,
    envelope: { readonly attachments: number },
  ): Promise<BtwSourcePick>
}

/** `/btw` seguido de espaço ou fim de linha (a linha inteira é reclamada). */
const BTW_LINE = /^\/btw(?:\s|$)/

/**
 * Claim mínimo do `/btw` (placeholder F2-03: o submit ainda não chama o Host).
 * @param deps - dependências da fonte.
 * @returns o claim que o compositor exibe como chip.
 */
function placeholderClaim(deps: BtwSourceDeps): BtwSourceClaim {
  return {
    name: 'btw',
    token: '/btw ',
    hint: deps.t('btw.placeholder'),
    // Placeholder F2-03: o submit real responde `{kind:'success'}` no ACK.
    submit: async (): Promise<BtwSourceSubmitOutcome> => ({ kind: 'error', text: deps.t('btw.error.generic') }),
  }
}

/**
 * Cria a fonte `/btw` mínima (a F2-03 substitui o corpo, não as assinaturas).
 * @param deps - stores por sessão, i18n, detecção de subagente e limite de
 * caracteres da pergunta.
 * @returns a fonte registrável em `inputTriggers`.
 */
export function createBtwSource(deps: BtwSourceDeps): BtwSource {
  return {
    trigger: '/',
    name: 'dsh-btw',
    order: -10,
    showGroupTitle: false,
    // Placeholder F2-03: o menu `/` com o candidato `btw` entra com o gatilho.
    candidates: async (): Promise<readonly BtwSourceCandidate[]> => [],
    onPick: (): BtwSourcePick => undefined,
    matchSpace: (): BtwSourcePick => undefined,
    matchClaim: async (): Promise<BtwSourceClaim | undefined> => undefined,
    matchEnter: async (
      session: BtwSourceSession,
      line: string,
    ): Promise<BtwSourcePick> => {
      if (!BTW_LINE.test(line.trim())) return undefined
      // Recusa subagente já no mínimo (a F2-03 devolve a mensagem completa).
      if (deps.isSubagent(session.sessionId)) {
        return { claim: { ...placeholderClaim(deps), submit: async () => ({ kind: 'error', text: deps.t('btw.error.subagent') }) } }
      }
      return { claim: placeholderClaim(deps) }
    },
  }
}
