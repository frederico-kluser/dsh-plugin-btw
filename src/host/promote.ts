/**
 * Promoção `f` do `/btw` (ROADMAP F3-04; requisitos R8/P4/A5; ADR-10, RC-13,
 * Q13, Q15/D-06).
 *
 * `BtwPromoter` cria um **subagente fork** ancorado na sessão-pai com
 * `ctx.subagents.startActivation({ provider: 'fork', … })`. A troca lateral
 * (e, quando o pai está `running`, um *snapshot* textual do passo em curso) vai
 * no `prompt` porque a semente do fork **exclui o turno em curso**; o filho
 * herda `cwd`, modelo e override de *sandbox* do pai, mas **nunca amplia**
 * permissões (a aprovação é fixada em `never` pelo DSH).
 *
 * Contratos do arquivo:
 * - **Sem `import` de valor de `@deepseek-ai/*`**: o DSH entra por dependências
 *   injetadas (`SubagentsLike`/`PromoteAgentLike`), montadas pelo `dsh-compat`
 *   em `src/index.ts` (ADR-11). Assim o módulo roda direto no `node --test`.
 * - **`AbortController` próprio** (Q13): o `signal` é o do ciclo de vida do
 *   promoter, nunca o `signal` da chamada Remote (a porta não tem `signal`).
 * - **Sem `agentPreset`/`agentOptions`/`name`/`cwd`/`childId`/`outputSchema`**:
 *   o spec tem exatamente `provider`, `label`, `delivery`, `signal`, `parent`,
 *   `prompt` e, só quando resolvido, `maxDepth`.
 * - **Sem `await` entre a leitura do pai e o `startActivation`**: o DSH exige o
 *   objeto do pai vivo exato na chamada (`UNAUTHORIZED` se foi substituído);
 *   `findExchange`/`snapshotOf` são síncronos.
 * - **Falha de captura nunca vira *unhandled rejection***: `activation.result`
 *   recebe `.then(ok, fail)` com os DOIS argumentos (o `result` já tem catch
 *   interno, mas um `.then(ok)` sozinho criaria promessa derivada rejeitada).
 *
 * Escritas no log do pai (G7 só é relaxado aqui, R8): APENAS `subagent/catalog`
 * no `startActivation` e, com `delivery: 'parent'`, o aviso de conclusão
 * (`user/message` com `source.kind === 'subagent-settled'`) que acorda o pai
 * ocioso. Nada de `session.append`/`agent.inject`/`agent.followup`.
 */

import type { BtwConfig, PromotionDelivery } from '../shared/config.ts'
import type { BtwPromoteReason } from '../shared/errors.ts'
import { BtwError, oneLine } from '../shared/errors.ts'
import type { BtwErrorCode, BtwExchange, BtwPromoteReceipt } from '../shared/wire.ts'
import { escapeFramingTags } from './framing.ts'
import { redactSecrets } from './inflight.ts'
import type { InflightSummary } from './inflight.ts'
import type { BtwPromotePort } from './remote.ts'

// ────────────────────────────────────────────────────────────────────────────
// Prompt da tarefa promovida (Apêndice E.3)
// ────────────────────────────────────────────────────────────────────────────

/** Teto de chars de `<q>` e `<a>` (Apêndice E.3). */
export const PROMOTED_QUESTION_MAX = 8000
/** Teto de chars de `<q>` e `<a>` (Apêndice E.3). */
export const PROMOTED_ANSWER_MAX = 8000
/** Teto de chars de `argsPreview` de cada chamada pendente (E.1/E.3). */
export const PROMOTED_ARGS_MAX = 400
/** Teto de chars do texto parcial no *snapshot* (E.1/E.3). */
export const PROMOTED_PARTIAL_MAX = 1200
/** Teto de chars do NOME da ferramenta no *snapshot* (defensivo). */
export const PROMOTED_TOOL_NAME_MAX = 120

/**
 * Modelo do prompt copiado **literalmente** do Apêndice E.3 do `ROADMAP.md`
 * (`{{question}}`, `{{answer}}`, `{{snapshot}}` são preenchidos por
 * {@link renderPromotedTask}). Ajustes de redação são feitos primeiro no E.3.
 */
export const PROMOTED_TASK_TEMPLATE: string = [
  'You were started from a side conversation ("/btw") in this session and must continue that work now, WITH tools, in the same working directory.',
  '',
  '<side-exchange>',
  '<q>{{question}}</q>',
  '<a>{{answer}}</a>',
  '</side-exchange>',
  '{{snapshot}}',
  '',
  'What to do:',
  '1. Carry out what the side exchange was leading to (investigate, edit files, run commands), keeping changes minimal and within the working directory.',
  '2. You cannot ask for approvals: any operation that needs approval is rejected automatically. If one is required, stop and state exactly which operation and why.',
  '3. Finish with a short report: what you did, what you found, and anything the user must decide.',
].join('\n')

/** Abertura do bloco `<main-turn-snapshot>` (só com o pai `running`). */
export const PROMOTED_SNAPSHOT_OPEN = '<main-turn-snapshot>'

/** Resumo factual do passo em curso do pai levado ao *prompt* da promoção. */
export interface PromotedSnapshot {
  /** Chamadas de ferramenta sem resultado, na ordem do modelo. */
  readonly pendingCalls: readonly { readonly name: string; readonly argsPreview: string }[]
  /** Texto do assistente já emitido (redigido e limitado pelo `inflight`). */
  readonly partialText?: string
}

/** Entrada de {@link renderPromotedTask}. */
export interface RenderPromotedTaskInput {
  /** Pergunta da troca lateral. */
  readonly question: string
  /** Resposta da troca lateral (pode ser vazia em troca degradada). */
  readonly answer: string
  /** Snapshot do passo em curso (só quando o pai estava `running`). */
  readonly snapshot?: PromotedSnapshot
}

/**
 * Sanitiza UM dado interpolado no prompt: redige segredos, escapa as tags
 * estruturais do framing E.1/E.3 e corta no teto (mantendo o início, com
 * `…[truncated]`). O resultado tem no MÁXIMO `max` chars.
 * @param text - texto cru (pergunta, resposta, nome de ferramenta ou args).
 * @param max - teto em chars (> 0).
 * @returns o texto pronto para interpolar.
 */
function sanitize(text: unknown, max: number): string {
  const raw = typeof text === 'string' ? text : ''
  const escaped = escapeFramingTags(redactSecrets(raw))
  if (escaped.length <= max) return escaped
  // Mesmo corte de `clipText` (framing.ts): início + marcador de 12 chars,
  // sem partir um par substituto. Replicado para garantir `≤ max` DEPOIS do
  // escape (escapar expande `<tag>` para `&lt;tag>`, o que poderia estourar).
  const marker = '…[truncated]'
  let head = escaped.slice(0, max - marker.length)
  const last = head.charCodeAt(head.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1)
  return `${head}${marker}`
}

/** Bloco `<main-turn-snapshot>` do E.3 (sem o marcador editorial de condição). */
function renderSnapshotBlock(snapshot: PromotedSnapshot): string {
  const lines = [PROMOTED_SNAPSHOT_OPEN, 'At the time of the promotion the main agent was mid-turn:']
  for (const call of snapshot.pendingCalls) {
    const name = sanitize(call.name, PROMOTED_TOOL_NAME_MAX)
    const argsPreview = sanitize(call.argsPreview, PROMOTED_ARGS_MAX)
    lines.push(`- tool call in progress: ${name} (arguments, truncated: ${argsPreview})`)
  }
  const partialText = snapshot.partialText === undefined ? '' : sanitize(snapshot.partialText, PROMOTED_PARTIAL_MAX)
  if (partialText !== '') lines.push(`- assistant text streamed so far, truncated: ${partialText}`)
  lines.push(
    'Do not assume the outcome of that work; inspect the repository state before relying on it.',
    '</main-turn-snapshot>',
  )
  return lines.join('\n')
}

/**
 * Renderiza o `prompt` da tarefa promovida a partir do modelo do E.3.
 *
 * Regras: escapar as tags estruturais como no E.1; ≤ 8.000 chars por
 * `<q>`/`<a>`; `argsPreview` ≤ 400 e `partialText` ≤ 1.200; segredos óbvios
 * redigidos; o bloco `<main-turn-snapshot>` só existe quando há `snapshot`.
 * @param input - pergunta, resposta e (opcional) snapshot do passo em curso.
 * @returns o texto do ÚNICO `ContentBlock` de texto passado ao `startActivation`.
 */
export function renderPromotedTask(input: RenderPromotedTaskInput): string {
  const question = sanitize(input.question, PROMOTED_QUESTION_MAX)
  const answer = sanitize(input.answer, PROMOTED_ANSWER_MAX)
  const snapshot = input.snapshot === undefined ? '' : renderSnapshotBlock(input.snapshot)
  const template = snapshot === ''
    ? PROMOTED_TASK_TEMPLATE.replace('{{snapshot}}\n', '')
    : PROMOTED_TASK_TEMPLATE.replace('{{snapshot}}', snapshot)
  return template
    .replace('{{question}}', question)
    .replace('{{answer}}', answer)
}

/** Teto de chars da pergunta no `label` do subagente (E.3). */
export const PROMOTED_LABEL_QUESTION_CHARS = 40

/** Prefixo do `label` do subagente promovido (E.3). */
const PROMOTED_LABEL_PREFIX = 'btw: '

/**
 * `label` do subagente promovido: `btw: ` + os primeiros 40 caracteres da
 * pergunta, com espaços/quebras colapsados (nunca multilinha).
 * @param question - pergunta da troca lateral.
 * @returns o rótulo curto exibido no catálogo de subagentes.
 */
export function promotedLabel(question: string): string {
  const raw = typeof question === 'string' ? question : ''
  const flat = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const head = Array.from(flat).slice(0, PROMOTED_LABEL_QUESTION_CHARS).join('')
  return `${PROMOTED_LABEL_PREFIX}${head}`
}

/**
 * Converte o resumo do `InflightTracker` no *snapshot* do E.3.
 *
 * Devolve `undefined` quando não há NADA a dizer (`summary.empty`: nenhuma
 * chamada pendente e nenhum texto parcial) — nesse caso o prompt não ganha o
 * bloco `<main-turn-snapshot>`.
 * @param summary - resumo factual do passo em curso (F1-04) ou `undefined`.
 * @returns o snapshot achatado (nome + `argsPreview` + texto parcial) ou `undefined`.
 */
export function toPromotedSnapshot(summary: InflightSummary | undefined): PromotedSnapshot | undefined {
  if (summary === undefined || summary.empty === true) return undefined
  const pendingCalls = summary.pendingCalls.map(call => ({ name: call.name, argsPreview: call.argsPreview }))
  const partialText = summary.partialText
  if (pendingCalls.length === 0 && partialText === '') return undefined
  return {
    pendingCalls,
    ...partialText === '' ? {} : { partialText },
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Mapa de erros do subagente → `btw/*`
// ────────────────────────────────────────────────────────────────────────────

/** Resultado de {@link mapSubagentError}: código do fio, motivo e retryable. */
export interface PromotedErrorMapping {
  /** Código estável do fio (`BTW_ERROR_CODES`). */
  readonly code: BtwErrorCode
  /** Rótulo estável do motivo (`details.reason`). */
  readonly reason: BtwPromoteReason
  /** `true` quando repetir a promoção faz sentido (ex.: capacidade). */
  readonly retryable: boolean
  /** Mensagem de diagnóstico em inglês (1 linha, sem conteúdo de troca). */
  readonly message: string
}

/** Mensagens dos motivos (diagnóstico em inglês, nunca conteúdo da troca). */
const MAPPED_MESSAGES: Readonly<Record<BtwPromoteReason, string>> = Object.freeze({
  'promotion-disabled': 'promotion is disabled by configuration',
  'subagent-session': 'promotion is not available from a sub-agent session',
  'exchange-not-found': 'the side exchange does not exist in this session',
  'parent-not-live': 'the parent session is not live',
  'parent-running': 'the parent session is busy; wait for the current turn to finish',
  'depth-exceeded': 'the sub-agent delegation depth limit was reached',
  'capacity-reached': 'the sub-agent capacity is exhausted; retry when a running sub-agent finishes',
  'draining': 'the sub-agent runtime is draining; retry shortly',
  'closing': 'the sub-agent activation is closing; retry shortly',
  'provider-changed': 'the fork sub-agent provider changed; retry',
  'persistence-unavailable': 'parent delivery requires session persistence; use promotion.delivery "caller" or load a session persistence backend',
  'no-delegation': 'sub-agent delegation with an inherited context is unavailable in this profile',
  'model-unavailable': 'the sub-agent model route is unavailable',
  'aborted': 'the promotion was cancelled',
  'unexpected': 'the sub-agent activation failed unexpectedly',
})

/** Linha da tabela de mapeamento (código/`reason`/`retryable`). */
type MappingRow = readonly [BtwErrorCode, BtwPromoteReason, boolean]

/**
 * Tabela do PASSO 4 do ROADMAP: `SubagentError.code` → (`btw/…`, `reason`,
 * `retryable`). Códigos fora da tabela caem em `internal`/`unexpected`.
 */
const ERROR_TABLE: Readonly<Record<string, MappingRow>> = Object.freeze({
  DEPTH_EXCEEDED: ['btw/disabled', 'depth-exceeded', false],
  INVALID_DEPTH: ['btw/disabled', 'depth-exceeded', false],
  ACTIVATION_LIMIT_REACHED: ['btw/busy', 'capacity-reached', true],
  DRAINING: ['btw/busy', 'draining', true],
  ACTIVATION_CLOSING: ['btw/busy', 'closing', true],
  PROVIDER_CHANGED: ['btw/busy', 'provider-changed', true],
  PERSISTENCE_UNAVAILABLE: ['btw/disabled', 'persistence-unavailable', false],
  NO_PROVIDER: ['btw/disabled', 'no-delegation', false],
  UNSUPPORTED_CAPABILITY: ['btw/disabled', 'no-delegation', false],
  CONTINUATION_UNAVAILABLE: ['btw/disabled', 'no-delegation', false],
  WORKING_DIRECTORY_UNAVAILABLE: ['btw/disabled', 'no-delegation', false],
  UNAUTHORIZED: ['btw/invalid-request', 'parent-not-live', false],
  MODEL_UNAVAILABLE: ['btw/provider', 'model-unavailable', false],
  LLM_PROVIDER_NOT_FOUND: ['btw/provider', 'model-unavailable', false],
  MODEL_ROUTE_NOT_ALLOWED: ['btw/provider', 'model-unavailable', false],
  CANCELLED: ['btw/aborted', 'aborted', false],
  DUPLICATE_AGENT_NAME: ['btw/internal', 'unexpected', false],
  INVALID_AGENT_NAME: ['btw/internal', 'unexpected', false],
  DUPLICATE_CHILD: ['btw/internal', 'unexpected', false],
})

/** Mapeamento padrão (código desconhecido/falha inesperada). */
const UNEXPECTED_MAPPING: MappingRow = ['btw/internal', 'unexpected', false]

/** Lê `error.code` sem nunca lançar (acessores hostis). */
function errorCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  try {
    const code = (error as { readonly code?: unknown }).code
    return typeof code === 'string' ? code : undefined
  } catch {
    return undefined
  }
}

/** Lê `error.name` sem nunca lançar. */
function errorNameOf(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    try {
      const name = (error as { readonly name?: unknown }).name
      if (typeof name === 'string' && name !== '') return name
    } catch {
      /* cai no fallback */
    }
  }
  return 'Error'
}

/**
 * Mapeia uma falha do `startActivation` (ou da captura do filho) para o
 * vocabulário `btw/*`. Discrimina por `code`/`name`, **nunca** `instanceof`
 * (o plugin não importa a classe e há 2 cópias de módulo).
 * @param error - falha crua do DSH (qualquer `unknown`).
 * @returns `{ code, reason, retryable, message }` do fio.
 */
export function mapSubagentError(error: unknown): PromotedErrorMapping {
  const code = errorCodeOf(error)
  const name = errorNameOf(error)
  if ((code === undefined && name === 'AbortError') || code === 'ABORTED') {
    return {
      code: 'btw/aborted',
      reason: 'aborted',
      retryable: false,
      message: MAPPED_MESSAGES.aborted,
    }
  }
  const row = code === undefined ? UNEXPECTED_MAPPING : ERROR_TABLE[code] ?? UNEXPECTED_MAPPING
  const [btwCode, reason, retryable] = row
  return { code: btwCode, reason, retryable, message: MAPPED_MESSAGES[reason] }
}

/**
 * Monta o `BtwError` de um mapeamento (o Remote traduz para `RemoteError`).
 * @param mapping - resultado de {@link mapSubagentError}.
 * @returns o erro tipado pronto para o `promote` da porta.
 */
function mappedError(mapping: PromotedErrorMapping): BtwError {
  return new BtwError(mapping.code, oneLine(mapping.message), mapping.retryable, mapping.reason)
}

// ────────────────────────────────────────────────────────────────────────────
// `BtwPromoter`
// ────────────────────────────────────────────────────────────────────────────

/** Provider de subagente visto pela promoção (estrutural: sem import do DSH). */
export interface PromoteProviderLike {
  /** `true` quando o provider herda o contexto do pai (fork). */
  readonly inheritsParentContext?: boolean
}

/** Spec aceito por {@link SubagentsLike.startActivation} (subconjunto do DSH). */
export interface StartSpecLike {
  /** Nome do provider registrado (`'fork'`). */
  readonly provider: string
  /** Pai vivo EXATO (`ctx.agents.get(parent.id) === parent` no DSH). */
  readonly parent: PromoteAgentLike
  /** Blocos de texto da tarefa; a promoção usa UM bloco de texto. */
  readonly prompt: readonly { readonly type: 'text'; readonly text: string }[]
  /** Rótulo curto retido no catálogo de subagentes. */
  readonly label: string
  /** Entrega do resultado: acorda o pai (`parent`) ou só devolve (`caller`). */
  readonly delivery: PromotionDelivery
  /** Sinal do ciclo de vida do promoter (Q13: nunca o da chamada Remote). */
  readonly signal: AbortSignal
  /** Teto de profundidade (omitido quando o DSH devolve `undefined`). */
  readonly maxDepth?: number
}

/** Ativação devolvida pelo DSH (subconjunto estrutural). */
export interface ActivationLike {
  /** Id durável da sessão-filha. */
  readonly childId: string
  /** Nome do filho no catálogo (caminho a partir da raiz). */
  readonly name: string
  /** Resultado da execução; **rejeita** em falha de captura. */
  readonly result: Promise<{ readonly stopReason: string }>
  /** Libera ESTA ativação (a promoção não descarta filhos publicados). */
  dispose(): Promise<void>
}

/** Serviço `ctx.subagents` visto pela promoção (estrutural). */
export interface SubagentsLike {
  /** Provider registrado por nome (`'fork'`), ou `undefined`. */
  getProvider(name: string): PromoteProviderLike | undefined
  /** Teto de profundidade configurado (`undefined` = gerenciado pelo provider). */
  resolveMaxDepth(configured?: number | 'provider-managed'): number | undefined
  /** Cria o subagente (única escrita permitida no pai: `subagent/catalog`). */
  startActivation(spec: StartSpecLike): Promise<ActivationLike>
}

/** Agente do pai visto pela promoção (estrutural: sem import do DSH). */
export interface PromoteAgentLike {
  /** `'idle' | 'running'` (implementação do DSH). */
  readonly status: string
  /** Sessão do pai: só o cabeçalho é lido (origem do subagente). */
  readonly session: { readonly header: { readonly origin?: string } }
}

/** Dormente de diagnóstico do promoter (1 linha, sem conteúdo de troca). */
export interface PromoteLogger {
  /** Linha informativa (ex.: filho concluído). */
  info(message: string): void
  /** Linha de aviso (ex.: filho falhou; NUNCA inclui conteúdo). */
  warn(message: string): void
}

/** Dependências injetáveis do {@link BtwPromoter} (montadas em `src/index.ts`). */
export interface PromoteDeps {
  /** `dsh-compat: getSubagents(ctx)` (re-lido a cada promoção). */
  readonly getSubagents: () => SubagentsLike | undefined
  /** `dsh-compat: getAgent(ctx, sessionId)` (agente vivo exato). */
  readonly getAgent: (sessionId: string) => PromoteAgentLike | undefined
  /** Localiza a troca NO fio desta sessão (`store.list(sessionId).find(…)`). */
  readonly findExchange: (sessionId: string, exchangeId: string) => BtwExchange | undefined
  /** Resumo factual do passo em curso (`core.inflightSummary` + `toPromotedSnapshot`). */
  readonly snapshotOf: (sessionId: string) => PromotedSnapshot | undefined
  /** Ponto ÚNICO de leitura da configuração (`config.promotion.delivery` etc.). */
  readonly getConfig: () => BtwConfig
  /** Diagnóstico de 1 linha. */
  readonly logger: PromoteLogger
}

/** Teto de promoções (idempotência) retidas no mapa (LRU). */
const PROMOTION_MEMORY_LIMIT = 200

/** Chave composta da idempotência (`sessionId + exchangeId`). */
function promotionKey(sessionId: string, exchangeId: string): string {
  return `${sessionId}\u0000${exchangeId}`
}

/**
 * Promoção `f`: transforma UMA troca lateral em um subagente **fork** ancorado
 * na sessão-pai (ADR-10). Implementa a porta `BtwPromotePort` da F2-01.
 *
 * Ciclo de vida: `dispose()` aborta starts ainda não publicados; um filho já
 * publicado pertence à árvore de subagentes do usuário e NÃO é descartado ao
 * descarregar o plugin.
 */
export class BtwPromoter implements BtwPromotePort {
  readonly #deps: PromoteDeps
  /** Sinal do ciclo de vida do promoter (Q13: `AbortController` próprio). */
  readonly #lifecycle = new AbortController()
  /** Idempotência: `sessionId+exchangeId → Promise<recibo>` (LRU 200). */
  readonly #promotions = new Map<string, Promise<BtwPromoteReceipt>>()
  #disposed = false

  /**
   * @param deps - getters do `dsh-compat`, fio lateral, snapshot, config e logger.
   */
  constructor(deps: PromoteDeps) {
    this.#deps = deps
  }

  /**
   * Estado observável da promoção para a sessão (usado por `status().promotion`).
   * `'available'` ⇔ config ligada ∧ provider `fork` com contexto herdado ∧
   * sessão viva e não-subagente. Nunca lança.
   * @param sessionId - sessão-pai.
   */
  availability(sessionId: string): 'available' | 'unavailable' {
    try {
      const config = this.#deps.getConfig()
      if (!config.enabled || !config.promotion.enabled) return 'unavailable'
      const agent = this.#deps.getAgent(sessionId)
      if (agent === undefined) return 'unavailable'
      if (agent.session.header.origin === 'subagent') return 'unavailable'
      const subagents = this.#deps.getSubagents()
      if (subagents === undefined) return 'unavailable'
      return subagents.getProvider('fork')?.inheritsParentContext === true ? 'available' : 'unavailable'
    } catch {
      return 'unavailable'
    }
  }

  /**
   * Promove a troca lateral a um subagente fork.
   *
   * Ordem EXATA (ROADMAP F3-04, PASSO 3): config → idempotência → pai vivo →
   * origem não-subagente → troca no fio → delegação disponível → `maxDepth` →
   * snapshot (pai `running`) → `startActivation` → tratamento de `result`.
   * Chamadas concorrentes da MESMA troca compartilham uma única promessa (e um
   * único filho); falha libera a entrada, sucesso a mantém.
   * @param sessionId - sessão-pai viva.
   * @param exchangeId - troca lateral do fio desta sessão.
   * @returns `{ childId, name }` do subagente criado.
   * @throws {BtwError} `btw/*` com `details.reason` do vocabulário da promoção.
   */
  async promote(sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt> {
    const key = promotionKey(sessionId, exchangeId)
    const existing = this.#promotions.get(key)
    if (existing !== undefined) {
      // LRU: move a entrada usada para o fim da ordem de inserção.
      this.#promotions.delete(key)
      this.#promotions.set(key, existing)
      return existing
    }
    const pending = this.#promoteOnce(sessionId, exchangeId)
    this.#promotions.set(key, pending)
    this.#trimMemory()
    try {
      return await pending
    } catch (error) {
      if (this.#promotions.get(key) === pending) this.#promotions.delete(key)
      throw error
    }
  }

  /**
   * Aborta starts ainda não publicados (sinal do ciclo de vida) e libera o
   * mapa de idempotência. NÃO descarta filhos já publicados. Idempotente.
   */
  async dispose(): Promise<void> {
    if (this.#disposed) return
    this.#disposed = true
    this.#lifecycle.abort()
    this.#promotions.clear()
  }

  /** Uma tentativa de promoção (idempotência fica no `promote`). */
  async #promoteOnce(sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt> {
    if (this.#disposed) throw this.#refusal('btw/disabled', 'promotion-disabled')
    const config = this.#deps.getConfig()
    if (!config.enabled) throw this.#refusal('btw/disabled', 'promotion-disabled')
    if (!config.promotion.enabled) throw this.#refusal('btw/disabled', 'promotion-disabled')
    // Daqui até o `startActivation` NÃO pode existir `await`: o DSH exige o
    // objeto do pai vivo exato e as leituras são síncronas.
    const agent = this.#deps.getAgent(sessionId)
    if (agent === undefined) throw this.#refusal('btw/invalid-request', 'parent-not-live')
    if (agent.session.header.origin === 'subagent') {
      throw this.#refusal('btw/subagent-unsupported', 'subagent-session')
    }
    const exchange = this.#deps.findExchange(sessionId, exchangeId)
    if (exchange === undefined) throw this.#refusal('btw/invalid-request', 'exchange-not-found')
    const subagents = this.#deps.getSubagents()
    if (subagents === undefined) throw this.#refusal('btw/disabled', 'no-delegation')
    let provider: PromoteProviderLike | undefined
    try {
      provider = subagents.getProvider('fork')
    } catch {
      provider = undefined
    }
    if (provider?.inheritsParentContext !== true) throw this.#refusal('btw/disabled', 'no-delegation')
    let maxDepth: number | undefined
    try {
      maxDepth = subagents.resolveMaxDepth()
    } catch (error) {
      throw mappedError(mapSubagentError(error))
    }
    // D-06 do titular: pai `running` é ACEITO; a semente do fork exclui o
    // turno em curso, então o passo vira *snapshot* textual no prompt.
    const snapshot = agent.status === 'running' ? this.#deps.snapshotOf(sessionId) : undefined
    const spec: StartSpecLike = {
      provider: 'fork',
      label: promotedLabel(exchange.question),
      delivery: config.promotion.delivery,
      signal: this.#lifecycle.signal,
      parent: agent,
      prompt: [{
        type: 'text',
        text: renderPromotedTask({
          question: exchange.question,
          answer: exchange.answer,
          ...snapshot === undefined ? {} : { snapshot },
        }),
      }],
      ...maxDepth === undefined ? {} : { maxDepth },
    }
    let activation: ActivationLike
    try {
      activation = await subagents.startActivation(spec)
    } catch (error) {
      throw mappedError(mapSubagentError(error))
    }
    // Tratamento OBRIGATÓRIO com os DOIS argumentos: sem o 2.º, uma falha de
    // captura do filho viraria promessa derivada rejeitada (unhandled) e
    // poderia derrubar o Host.
    void activation.result.then(
      (result) => {
        this.#log('info', `[dsh-btw] promotion child ${activation.childId} finished: ${String(result?.stopReason ?? 'unknown')}`)
      },
      (error: unknown) => {
        this.#log('warn', `[dsh-btw] promotion child ${activation.childId} failed: ${errorNameOf(error)}`)
      },
    )
    return { childId: activation.childId, name: activation.name }
  }

  /** `BtwError` de recusa com o motivo do vocabulário da promoção. */
  #refusal(code: BtwErrorCode, reason: BtwPromoteReason): BtwError {
    return new BtwError(code, oneLine(MAPPED_MESSAGES[reason]), false, reason)
  }

  /** Uma linha de diagnóstico engolindo logger que lança. */
  #log(level: 'info' | 'warn', line: string): void {
    try {
      if (level === 'info') this.#deps.logger.info(line)
      else this.#deps.logger.warn(line)
    } catch {
      /* um logger que lança nunca derruba a promoção/filho */
    }
  }

  /** Poda o mapa de idempotência (LRU: remove as entradas mais antigas). */
  #trimMemory(): void {
    while (this.#promotions.size > PROMOTION_MEMORY_LIMIT) {
      const oldest = this.#promotions.keys().next()
      if (oldest.done === true) return
      this.#promotions.delete(oldest.value)
    }
  }
}
