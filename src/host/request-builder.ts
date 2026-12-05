/**
 * Construtor do pedido lateral cache-safe do `/btw` (ROADMAP F1-03; ADR-03/04/
 * 05/06; requisitos R3, R4, P3, A3, A4, R5, R7).
 *
 * O pedido lateral é um **espelho do pedido do loop** (`agent-loop/src/agent.ts`):
 * `messages = [...deriveMessages().slice(0, cut), RequestUserInput]`, `tools` e
 * `toolHistory` **idênticos** aos do pai (mesma referência), **sem** `system` e
 * **sem** `tool_choice`, `purpose: 'btw'` e a política de `sessionId` do ADR-04.
 * O sufixo renderizado por `./framing.ts` é o ÚNICO ponto de variação (G6): o
 * prefixo compartilhado mantém as MESMAS referências de mensagem e é validado
 * contra as regras do serializador antes de qualquer envio (falha fechado).
 *
 * Funções PURAS e SÍNCRONAS: sem `await`, sem sessão viva, sem rede e sem
 * `import` de valor do DSH (`import type` apenas). As leituras síncronas
 * (`readSessionSnapshot`) e o `prepareCall`/`stream` ficam no chamador (F1-07).
 */

import type {
  GenerateOptions,
  LlmCallConfig,
  LlmCallControls,
  Message,
  ReasoningEffortId,
  RequestMessage,
  RequestUserInput,
  ToolHistory,
} from '@deepseek-ai/dsh-llm'
import type { EpochHeader, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionIdPolicy, SuffixFraming } from '../shared/config.ts'
import { DEFAULT_FRAMING_LIMITS, renderFraming, renderTailText } from './framing.ts'
import type { FramingExchange, FramingInflight, FramingLimits } from './framing.ts'
import { balancedPrefix, sanitizeClosedOrphansDetailed, validateAgainstSerializerRules } from './snapshot.ts'
import type { PendingCall } from './snapshot.ts'

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    'btw': true
  }
}

export type { SessionIdPolicy, SuffixFraming }

/** Códigos de erro do construtor (mapeados para `BtwErrorCode` pelo serviço). */
export type BtwBuildErrorCode = 'btw/invalid-request' | 'btw/too-long' | 'btw/no-header'

/**
 * Falha do `buildSideRequest`: o pedido NUNCA é devolvido inválido (falha
 * fechado). `line` é a linha do `serialize.ts` real quando a rejeição veio da
 * validação do serializador (136/140/142/146).
 */
export class BtwBuildError extends Error {
  /** Código estável para o serviço/cliente. */
  readonly code: BtwBuildErrorCode
  /** Linha do `serialize.ts` (só em `btw/invalid-request` vindo da validação). */
  readonly line?: 136 | 140 | 142 | 146

  /**
   * Construtor EXPLÍCITO (sem *parameter properties*: `erasableSyntaxOnly`).
   * @param code - código estável do erro.
   * @param message - mensagem acionável (já formatada).
   * @param line - linha do serializador que rejeitou o pedido, quando houver.
   */
  constructor(code: BtwBuildErrorCode, message: string, line?: 136 | 140 | 142 | 146) {
    super(message)
    this.name = 'BtwBuildError'
    this.code = code
    if (line !== undefined) this.line = line
  }
}

/**
 * Configuração efetiva do construtor (subconjunto da config do plugin, §5.4).
 * `limits.maxQuestionChars` é o teto que o serviço usa para `btw/too-long`;
 * `framing` sobrepõe {@link import('./framing.ts').DEFAULT_FRAMING_LIMITS}.
 */
export interface SideRequestConfig {
  /** Política de `sessionId` (ADR-04: D1 `omit` é o padrão vigente). */
  readonly sessionIdPolicy: SessionIdPolicy
  /** Enquadramento do sufixo (ADR-06: D0 `append` é o padrão vigente). */
  readonly suffixFraming: SuffixFraming
  /** Limites de entrada do serviço (só o que o builder aplica). */
  readonly limits: { readonly maxQuestionChars: number }
  /** Overrides dos limites do framing (opcional). */
  readonly framing?: Partial<FramingLimits>
}

/**
 * Padrão vigente dos ADRs: **ADR-04 D1** (`sessionId` omitido, 0,015 p.p. de
 * ganho não justifica D0), **ADR-06 D0** (`append`; Δ_pool = −0,14 p.p. não
 * troca para D1) e o teto de caracteres da pergunta do §5.4/ADR-14.
 */
export const DEFAULT_SIDE_CONFIG: SideRequestConfig = Object.freeze({
  sessionIdPolicy: 'omit',
  suffixFraming: 'append',
  limits: Object.freeze({ maxQuestionChars: 8000 }),
})

/** Entrada de {@link buildSideRequest}: um snapshot JÁ lido de forma síncrona. */
export interface SideRequestInput {
  /** Sessão-pai (só `id` é lido; nenhum método é chamado aqui). */
  readonly session: { readonly id: SessionId }
  /** Cabeçalho do último pedido do painel; `undefined` ⇒ `btw/no-header`. */
  readonly header: EpochHeader | undefined
  /** `session.deriveMessages()` na mesma tick das outras duas leituras. */
  readonly derived: readonly Message[]
  /** `session.toolHistory()` na mesma tick. */
  readonly toolHistory: ToolHistory
  /** `prepared.config` (rota já resolvida); padrão `header.config`. */
  readonly route?: LlmCallConfig
  /** Pergunta lateral (já validada quanto a vazio/tamanho). */
  readonly question: string
  /** Trocas anteriores do fio lateral (do mais antigo ao mais novo). */
  readonly sideHistory?: readonly FramingExchange[]
  /** Resumo factual do passo em curso do pai (F1-04). */
  readonly inflight?: FramingInflight
  /** Configuração efetiva (políticas, limites e framing). */
  readonly config: SideRequestConfig
  /** Sinal de cancelamento (repassado como está ao pedido; pode ser abortado). */
  readonly signal?: AbortSignal
  /** Dependências injetáveis (testes trocam o validador). */
  readonly deps?: { readonly validate?: typeof validateAgainstSerializerRules }
}

/** Um pedido lateral pronto para `prepared.stream(options)` (F1-07). */
export interface SideRequest {
  /** `GenerateOptions` congelado; espalhe `route`/`prepared.config`, nunca `header.config`. */
  readonly options: GenerateOptions
  /** Índice do corte no histórico derivado (após o D1, se aplicado). */
  readonly cut: number
  /** Quantas mensagens de prefixo foram enviadas (`messages.length - 1`). */
  readonly kept: number
  /** `true` quando o pai está com turno/passo aberto (corte descartou cauda ou `inflight`). */
  readonly openTurn: boolean
  /** Enquadramento EFETIVO: `append` (D0) ou `cut-to-assistant` (D1). */
  readonly framing: SuffixFraming
  /** Calls do último `assistant` da cauda descartada (resumo factual, R5). */
  readonly pendingCalls: readonly PendingCall[]
  /** Contagens de saneamento de órfãos em turno fechado (zeros quando não houve). */
  readonly sanitized: {
    readonly removedCalls: number
    readonly removedResults: number
    readonly droppedAssistants: number
  }
  /** Avisos NÃO fatais, na ordem em que ocorreram. */
  readonly warnings: readonly string[]
}

/** `true` quando a mensagem é um assistant FECHADO (sem bloco `tool-call`). */
function isClosedAssistant(message: Message): boolean {
  if (message.role !== 'assistant') return false
  for (const block of message.content) {
    if (block.type === 'tool-call') return false
  }
  return true
}

/** Índice do ÚLTIMO assistant sem `tool-call` em `messages`, ou `-1`. */
function lastClosedAssistantIndex(messages: readonly Message[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message !== undefined && isClosedAssistant(message)) return index
  }
  return -1
}

/** Ids das mensagens (como string: `MessageId` é um *brand* de `string`). */
function messageIds(messages: readonly Message[]): Set<string> {
  const ids = new Set<string>()
  for (const message of messages) ids.add(message.id as string)
  return ids
}

/**
 * `true` quando algum `toolHistory.updates[i].messageId` não está em `messages`.
 * Nesse caso `projectToolUpdates` do runtime cai nas `tools` atuais SEM as
 * mensagens `developer` ⇒ o prefixo muda e o cache é perdido desde o token 0.
 */
function toolHistoryNeedsTail(toolHistory: ToolHistory, messages: readonly Message[]): boolean {
  const updates = Array.isArray(toolHistory.updates) ? toolHistory.updates : []
  if (updates.length === 0) return false
  const ids = messageIds(messages)
  return updates.some(update => !ids.has(update.messageId as string))
}

/** Mensagem `RequestMessage` (o `RequestUserInput` congelado do sufixo). */
function buildUserInput(text: string): RequestUserInput {
  return Object.freeze({
    role: 'user',
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
  }) as RequestUserInput
}

/** Forma vazia das contagens de saneamento. */
function noSanitize(): SideRequest['sanitized'] {
  return { removedCalls: 0, removedResults: 0, droppedAssistants: 0 }
}

/**
 * Aplica os controles do lado lateral SOBRE os controles resolvidos pelo
 * `prepareCall` (ADR-03; F1-07): `maxTokens` é limitado pelo teto do lateral
 * (nunca aumenta o do pai) e `sideEffort` ≠ `'inherit'` troca o
 * `reasoningEffort` (opt-in auditado — Q3: mudar o esforço quebra o cache).
 *
 * Puro: a entrada vem congelada do `prepareCall` e NÃO é mutada; devolve objeto
 * novo. Use como `ctx.llm.prepareCall(header.config, signal, controls => applySideControls(controls, …))`.
 * @param controls - controles resolvidos (`prepareCall` os congela antes).
 * @param s - `{ maxTokens?: teto do lateral; sideEffort?: esforço do lateral }`.
 * @returns controles novos com o teto aplicado e o esforço decidido.
 */
export function applySideControls(
  controls: Readonly<LlmCallControls>,
  s: { readonly maxTokens?: number; readonly sideEffort?: string },
): LlmCallControls {
  const cap = s.maxTokens
  const maxTokens = cap === undefined
    ? controls.maxTokens
    : controls.maxTokens === undefined ? cap : Math.min(controls.maxTokens, cap)
  const effort = s.sideEffort
  const reasoningEffort = effort !== undefined && effort !== 'inherit'
    ? effort as ReasoningEffortId
    : controls.reasoningEffort
  return {
    ...controls,
    ...maxTokens === undefined ? {} : { maxTokens },
    ...reasoningEffort === undefined ? {} : { reasoningEffort },
  }
}

/**
 * Constrói o pedido lateral cache-safe a partir de um snapshot JÁ lido de
 * forma síncrona (F1-01) e da pergunta do usuário.
 *
 * Algoritmo (ROADMAP F1-03, nesta ordem): guardas; corte balanceado (F1-02);
 * enquadramento D1 com fallbacks nomeados para D0; renderização do sufixo
 * (framing); validação contra as regras do serializador com saneamento de
 * órfãos em turno fechado e falha fechado; guarda de `toolHistory`; e montagem
 * do `GenerateOptions` congelado — espalhando `route ?? header.config`, sem
 * `system` nem `tool_choice`, com `tools`/`toolHistory` pela MESMA referência.
 *
 * @param input - snapshot do pai, pergunta e configuração efetiva.
 * @returns o pedido pronto e seus metadados (corte, enquadramento, avisos).
 * @throws {BtwBuildError} `btw/no-header`, `btw/invalid-request` (vazio ou
 *   rejeitado pelo serializador) ou `btw/too-long` — nunca devolve pedido
 *   potencialmente inválido.
 */
export function buildSideRequest(input: SideRequestInput): SideRequest {
  // 1. Guardas (a ordem importa para o mapeamento de erro do serviço).
  const header = input.header
  if (header === undefined) {
    throw new BtwBuildError('btw/no-header', 'no request header yet: the parent has not sent a request, so there is no cache to preserve')
  }
  const question = input.question
  if (typeof question !== 'string' || question.trim() === '') {
    throw new BtwBuildError('btw/invalid-request', 'empty side question')
  }
  const maxQuestionChars = Math.floor(input.config.limits.maxQuestionChars)
  if (question.length > maxQuestionChars) {
    throw new BtwBuildError('btw/too-long', `side question is ${question.length} chars; the limit is ${maxQuestionChars}`)
  }

  // 2. Corte balanceado do turno aberto (F1-02) — mesmas referências do pai.
  const balanced = balancedPrefix(input.derived)
  let kept: readonly Message[] = balanced.prefix
  let cut = balanced.cut
  let framing: SuffixFraming = 'append'
  let reinjectedTail: readonly Message[] | undefined
  const warnings: string[] = []

  // 3. D1 (`cut-to-assistant`, ADR-06): cortar até o último assistant FECHADO e
  //    reinjetar a cauda no sufixo. Qualquer impedimento volta para D0 (append)
  //    com um aviso nomeado (e nenhuma escrita é feita).
  if (input.config.suffixFraming === 'cut-to-assistant') {
    const lastClosed = lastClosedAssistantIndex(kept)
    if (lastClosed < 0) {
      warnings.push('framing-fallback-append:no-closed-assistant')
    } else if (lastClosed !== kept.length - 1) {
      const closedPrefix = kept.slice(0, lastClosed + 1)
      const tail = kept.slice(lastClosed + 1)
      const fallbackReason = tail.some(message => message.role === 'system' || message.role === 'developer')
        ? 'tail-has-system-or-developer'
        : toolHistoryNeedsTail(input.toolHistory, closedPrefix)
        ? 'tool-history-needs-tail'
        : renderTailText(tail, input.config.framing).truncated
          ? 'tail-too-large'
          : undefined
      if (fallbackReason === undefined) {
        kept = closedPrefix
        cut = lastClosed + 1
        framing = 'cut-to-assistant'
        reinjectedTail = tail
      } else {
        warnings.push(`framing-fallback-append:${fallbackReason}`)
      }
    }
  }

  // 4. Sufixo: UMA mensagem `RequestUserInput` (só `role` e `content`), congelada.
  const limits: FramingLimits = {
    ...DEFAULT_FRAMING_LIMITS,
    ...(input.config.framing ?? {}),
    maxQuestionChars,
  }
  const text = renderFraming({
    question,
    ...input.sideHistory === undefined ? {} : { sideHistory: input.sideHistory },
    ...input.inflight === undefined ? {} : { inflight: input.inflight },
    ...reinjectedTail === undefined ? {} : { reinjectedTail },
    limits,
  })
  const userInput = buildUserInput(text)
  let messages: RequestMessage[] = [...kept, userInput]

  // 5. Revalidação contra as regras do serializador: falha fechado. Órfãos em
  //    turno FECHADO são saneados (ADR-08) e o pedido é revalidado; o caminho
  //    feliz mantém o prefixo byte-idêntico (nunca sanea preventivamente).
  const validate = input.deps?.validate ?? validateAgainstSerializerRules
  let sanitized = noSanitize()
  const first = validate(messages)
  if (!first.ok) {
    const result = sanitizeClosedOrphansDetailed(kept)
    if (result.changed) {
      kept = result.messages
      messages = [...kept, userInput]
      const second = validate(messages)
      if (!second.ok) {
        throw new BtwBuildError(
          'btw/invalid-request',
          `side request rejected before send: ${second.reason} (serialize.ts:${second.line})`,
          second.line,
        )
      }
      warnings.push('sanitized-orphans')
      sanitized = {
        removedCalls: result.removedCalls,
        removedResults: result.removedResults,
        droppedAssistants: result.droppedAssistants,
      }
    } else {
      throw new BtwBuildError(
        'btw/invalid-request',
        `side request rejected before send: ${first.reason} (serialize.ts:${first.line})`,
        first.line,
      )
    }
  }

  // 6. Guarda de `toolHistory` (não fatal: envia mesmo assim, com aviso).
  if (toolHistoryNeedsTail(input.toolHistory, kept)) warnings.push('tool-history-references-dropped-message')

  // 7. Montagem do pedido: espelho do loop + sufixo. `Object.freeze(messages)` é
  //    instrução separada (como `agent.ts`), preservando o tipo mutável do
  //    `GenerateOptions.messages`; `route` é o `prepared.config` (F1-07).
  Object.freeze(messages)
  const options = Object.freeze({
    ...(input.route ?? header.config),
    messages,
    ...header.tools === undefined ? {} : { tools: header.tools },
    toolHistory: input.toolHistory,
    ...input.config.sessionIdPolicy === 'pass-and-exclude' ? { sessionId: input.session.id } : {},
    purpose: 'btw',
    ...input.signal === undefined ? {} : { signal: input.signal },
  }) as GenerateOptions

  // 8. Metadados para telemetria/UI (nunca entram no corpo do pedido).
  const keptCount = messages.length - 1
  return Object.freeze({
    options,
    cut,
    kept: keptCount,
    openTurn: balanced.droppedTail > 0 || input.inflight?.turnOpen === true || input.inflight?.stepOpen === true,
    framing,
    pendingCalls: Object.freeze([...balanced.pendingCalls]),
    sanitized: Object.freeze(sanitized),
    warnings: Object.freeze([...warnings]),
  })
}
