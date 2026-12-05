/**
 * Fonte `/btw` da pipeline `ui-input-trigger` do cliente (F2-03).
 *
 * A fonte intercepta `/btw …` nos DOIS caminhos do DSH:
 * - **chip** (Espaço depois de `/btw`): `matchSpace` responde de forma
 *   síncrona, e o Enter seguinte vai direto ao `claim.submit` — o
 *   `matchEnter` não é consultado (`machine.ts:141-145`);
 * - **linha inteira digitada** (`/btw pergunta` + Enter): `matchEnter` reclama
 *   a linha. A ordem do `matchEnter`/`matchClaim` é a de REGISTRO das fontes
 *   (`ui-input-trigger/src/client/controller.ts`), não a de `order`: por isso
 *   `matchEnter` **sempre** reivindica `/btw…` (nunca devolve `undefined` para
 *   ele — o `/btw` cairia no modelo, RC-26) e **nunca** devolve `'handled'` /
 *   `{text}`, que não limpariam o rascunho (`machine.ts:172-175`).
 *
 * O `claim.submit` resolve no ACK do Host (a promessa do `ask` da store), JAMAIS
 * no fim do *stream*: é isso que libera o rascunho em ≤ 1 *round-trip*. Recusa
 * (`{kind:'error'}`) e exceção retêm o rascunho e restauram o chip.
 *
 * Invariantes (G6/G7/N6):
 * - a fonte não executa comando do Host nem escreve no log da sessão;
 * - o ACK é o limite do `submit` (nada de esperar o *stream*);
 * - a pergunta nunca vai para o diagnóstico nem para mensagem de erro;
 * - zero tipos/valores do DSH aqui: o contrato é estrutural (`ADR-11`), e as
 *   importações locais levam a extensão `.ts`.
 */

import { BtwAskError } from './store.ts'
import type { BtwStores } from './store.ts'
import type { BtwKey } from './locales.ts'

/**
 * `/btw` seguido de espaço, tab, quebra de linha ou fim da linha inteira.
 *
 * A comparação é sensível à caixa de propósito: `/BTW x`, `/btwx` e `/side`
 * pertencem ao modelo ou a outra fonte. Vale lembrar que o `line` que o
 * `matchEnter` recebe já vem aparado pelo compositor.
 */
export const BTW_LINE = /^\/btw(?:\s|$)/u

/**
 * Espelho cliente de `limits.maxQuestionChars` (ROADMAP §5.4).
 *
 * O Host é **autoritativo** (`btw/too-long`); este teto existe para a recusa
 * barata antes do *round-trip*. A montagem real injeta o valor configurado via
 * {@link BtwSourceDeps.maxQuestionChars}; a constante fica como o padrão
 * documentado do contrato.
 */
export const BTW_CLIENT_MAX_QUESTION_CHARS = 8_000

/** Projeção de sessão que a pipeline entrega a uma fonte (subconjunto estável). */
interface SourceSession {
  readonly sessionId: string
}

/** Requisição de candidatos do menu `/` (subconjunto estável do contrato). */
interface CandidateRequest {
  readonly query: string
  readonly position: string
  readonly signal: AbortSignal
}

/** Um candidato do menu `/`. */
interface Candidate {
  readonly name: string
  readonly label?: string
  readonly description?: string
  readonly hint?: string
}

/** Resultado de submissão de um claim (`SubmitOutcome` do DSH, subconjunto). */
interface SubmitOutcome {
  readonly kind: 'success' | 'error'
  readonly text?: string
}

/**
 * Claim de comando entregue ao compositor (chip `/btw `).
 *
 * `submit` aceita os três argumentos do contrato real (`args`, `actx`,
 * `attachments`); a fonte só lê `args` — os outros existem para a assinatura
 * continuar estruturalmente compatível com o `CommandClaim` do DSH.
 */
interface BtwClaim {
  readonly name: string
  readonly token: string
  readonly hint?: string
  readonly submit: (
    args: string,
    actx?: unknown,
    attachments?: readonly unknown[],
  ) => Promise<SubmitOutcome>
}

/** Resultado de adjudicação (`PickOutcome` do DSH, subconjunto mínimo). */
type PickOutcome = { readonly claim: BtwClaim } | 'handled' | undefined

/** Dependências injetadas na fonte (montadas uma vez em `mount.ts`). */
export interface BtwSourceDeps {
  /** Stores por sessão (`store.ts`); a fonte não guarda cópia de estado. */
  readonly stores: Pick<BtwStores, 'of'>
  /** Tradutor do namespace `dsh-btw` (dicionários de `locales.ts`). */
  readonly t: (key: BtwKey, params?: Record<string, unknown>) => string
  /** `true` quando a sessão é de subagente (recusa do `/btw`). */
  readonly isSubagent: (sessionId: string) => boolean
  /** Teto de caracteres da pergunta (o Host também recusa: `btw/too-long`). */
  readonly maxQuestionChars: number
}

/**
 * Fonte registrada em `inputTriggers.registerSource` (tipo estrutural próprio,
 * sem tipos do DSH).
 */
interface BtwSource {
  readonly trigger: '/'
  readonly name: 'dsh-btw'
  readonly order: -10
  readonly showGroupTitle: false
  candidates(session: SourceSession, request: CandidateRequest): Promise<readonly Candidate[]>
  onPick(pick: { readonly session: SourceSession }): PickOutcome
  matchSpace(session: SourceSession, token: string): PickOutcome
  matchClaim(session: SourceSession, token: string, signal?: AbortSignal): Promise<BtwClaim | undefined>
  matchEnter(
    session: SourceSession,
    line: string,
    signal: AbortSignal,
    envelope: { readonly attachments: number },
  ): Promise<PickOutcome>
}

/**
 * `true` quando a consulta do menu casa o candidato do `/btw`.
 *
 * O token `btw` casa por prefixo, sem diferenciar caixa ('' lista o `btw`).
 * O rótulo localizado casa a partir da SEGUNDA palavra: o primeiro termo é
 * genérico ("Side"/"Pergunta") e coincide com o token rival `/side`, então
 * mostrar o `/btw` para a consulta `side` criaria um menu com dois donos — T6
 * exige `[]` nesse caso.
 * @param query - consulta digitada depois de `/`.
 * @param label - rótulo localizado do comando (`btw.command`).
 * @returns se o candidato entra no menu.
 */
function matchesQuery(query: string, label: string): boolean {
  const needle = query.toLowerCase()
  if (needle === '') return true
  if ('btw'.startsWith(needle)) return true
  const words = label.toLowerCase().split(/\s+/u)
  return words.slice(1).some((word) => word.startsWith(needle))
}

/**
 * Cria o claim `/btw` de uma sessão (o mesmo objeto serve chip, Enter e a
 * restauração de chip persistido).
 * @param deps - dependências da fonte.
 * @param sessionId - sessão-pai dona da pergunta.
 * @returns o claim com o `submit` que resolve no ACK.
 */
function claimFor(deps: BtwSourceDeps, sessionId: string): BtwClaim {
  return {
    name: 'btw',
    // O chip mostra `/btw ` e o separador entra depois dele no compositor.
    token: '/btw ',
    hint: deps.t('btw.placeholder'),
    submit: async (args: string): Promise<SubmitOutcome> => {
      const question = args.trim()
      const store = deps.stores.of(sessionId)
      // `/btw` vazio (ou só espaços) reabre a última troca: ZERO asks ao Host.
      if (question === '') {
        store.reopen()
        return { kind: 'success' }
      }
      if (deps.isSubagent(sessionId)) {
        return { kind: 'error', text: deps.t('btw.error.subagent') }
      }
      if (question.length > deps.maxQuestionChars) {
        return { kind: 'error', text: deps.t('btw.error.tooLong', { max: deps.maxQuestionChars }) }
      }
      try {
        // O `ask` resolve no ACK do Host; o stream é consumido pela store.
        await store.ask(question)
        return { kind: 'success' }
      } catch (error) {
        return {
          kind: 'error',
          text: error instanceof BtwAskError ? error.message : deps.t('btw.error.generic'),
        }
      }
    },
  }
}

/**
 * Cria a fonte `/btw` registrada em `inputTriggers`.
 *
 * `order: -10` é o que garante o chip `/btw ` no poll de `matchSpace`
 * (ordenado por `order`) mesmo que outro plugin registre um comando `btw`;
 * `matchEnter`/`matchClaim` seguem a ordem de REGISTRO e não são controláveis
 * por este campo.
 * @param deps - stores por sessão, i18n, detecção de subagente e teto de
 * caracteres da pergunta.
 * @returns a fonte pronta para `inputTriggers.registerSource`.
 */
export function createBtwSource(deps: BtwSourceDeps): BtwSource {
  return {
    trigger: '/',
    name: 'dsh-btw',
    order: -10,
    showGroupTitle: false,

    /**
     * Candidatos do menu `/`: só `/btw` (com o rótulo localizado). Sem menu em
     * posição `inline`, em sessão de subagente ou com a requisição abortada.
     * @param session - projeção da sessão dona do compositor.
     * @param request - consulta, posição do token e sinal de cancelamento.
     * @returns zero ou um candidato (`btw`).
     */
    async candidates(session: SourceSession, request: CandidateRequest): Promise<readonly Candidate[]> {
      if (request.position !== 'leading') return []
      if (deps.isSubagent(session.sessionId)) return []
      if (request.signal.aborted) return []
      const label = deps.t('btw.command')
      if (!matchesQuery(request.query, label)) return []
      return [{
        name: 'btw',
        label,
        description: deps.t('btw.command.description'),
        hint: deps.t('btw.placeholder'),
      }]
    },

    /**
     * Pick do menu `/btw` ⇒ o compositor entra no modo de comando (chip).
     * @param pick - candidato escolhido e sessão de origem.
     * @returns o claim que vira chip.
     */
    onPick(pick: { readonly session: SourceSession }): PickOutcome {
      return { claim: claimFor(deps, pick.session.sessionId) }
    },

    /**
     * Espaço depois de `/btw`: adjudicação síncrona do chip.
     * @param session - projeção da sessão.
     * @param token - token recém-completado (ex.: `/btw`).
     * @returns o claim só para o token exato `/btw` (subagente recusa o submit).
     */
    matchSpace(session: SourceSession, token: string): PickOutcome {
      if (token !== '/btw') return undefined
      if (deps.isSubagent(session.sessionId)) return undefined
      return { claim: claimFor(deps, session.sessionId) }
    },

    /**
     * Restauração do chip persistido: responde o mesmo claim que `matchSpace`
     * faria, sem agir. O `submit` é quem recusa a sessão de subagente (assim o
     * chip persistido continua restaurável).
     * @param session - projeção da sessão.
     * @param token - token do chip (ex.: `/btw`).
     * @returns o claim para `/btw`, ou `undefined` para outro token.
     */
    async matchClaim(session: SourceSession, token: string): Promise<BtwClaim | undefined> {
      if (token !== '/btw') return undefined
      return claimFor(deps, session.sessionId)
    },

    /**
     * Adjudicação do Enter sobre a linha inteira digitada.
     *
     * Sempre reclama `^/btw(?:\s|$)` — o caminho do chip e o da linha são os
     * dois únicos jeitos de o `/btw` chegar ao modelo, e o da linha passa aqui.
     * Recusas lançam (o `adjudication-failed` do compositor mostra o aviso e
     * retém o rascunho): anexos, sessão de subagente e pergunta longa.
     * @param session - projeção da sessão.
     * @param line - rascunho aparado entregue pelo compositor.
     * @param _signal - sinal da tentativa de submit (o recorte é síncrono).
     * @param envelope - anexos que acompanham a submissão.
     * @returns o claim para `/btw…`, ou `undefined` para qualquer outra linha.
     */
    async matchEnter(
      session: SourceSession,
      line: string,
      _signal: AbortSignal,
      envelope: { readonly attachments: number },
    ): Promise<PickOutcome> {
      if (!BTW_LINE.test(line)) return undefined
      if (envelope.attachments > 0) throw new Error(deps.t('btw.error.attachments'))
      if (deps.isSubagent(session.sessionId)) throw new Error(deps.t('btw.error.subagent'))
      if (line.slice(4).trim().length > deps.maxQuestionChars) {
        throw new Error(deps.t('btw.error.tooLong', { max: deps.maxQuestionChars }))
      }
      return { claim: claimFor(deps, session.sessionId) }
    },
  }
}
