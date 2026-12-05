/**
 * Núcleo do `ask()` do `/btw` (ROADMAP F1-07+F1-08; requisitos R1–R4, N8, P1,
 * A4; ADR-03/04/05/06/08/14): um *async generator* de {@link BtwChunk} que lê a
 * sessão-pai de forma SÍNCRONA e consistente, monta o pedido lateral
 * cache-safe (F1-03), resolve a rota com `prepareCall`, consome o *stream* sem
 * executar ferramenta (aborta no 1.º sinal de *tool-call* e degrada), expõe
 * `usage`/taxa de acerto/custo e **nunca escreve** na sessão-pai.
 *
 * Resiliência (F1-08): retry próprio (ALLOWLIST transitória, teto 3, honra
 * `providerRetryAfterMs` e faz NOVO `prepareCall` + releitura fresca por
 * tentativa), limites de pergunta/resposta e de concorrência por sessão/global
 * (`LimitsGuard`, `btw/busy` imediato e SEM fila), watchdog de duração total
 * (`limits.watchdogMs`) e limpeza total no `dispose()`.
 *
 * Contratos para as tarefas seguintes:
 * - F4-03 (esta tarefa) emite `status{retrying}` antes de cada espera,
 *   `status{waiting}` no silêncio do provedor (`withStallTicks`), o terminal
 *   `first-chunk-timeout` sem retry automático e o catálogo de `reason`/
 *   `httpStatus`/`retryAfterMs` em todo `error`; a FILA (`status{queued}`, RC-06)
 *   continua NÃO existindo: a admissão da F1-08 recusa `btw/busy` na hora;
 * - `deps.onRetry` continua a superfície de diagnóstico (1 chamada por espera);
 * - F2-01 compõe o serviço Cordis `ctx.btw` sobre a MESMA instância e o mesmo
 *   gerador (sem transporte);
 * - F3-01 liga `onExchangeDone` ao *store* do fio lateral e relê
 *   `completeExchange`;
 * - F3-04 usa a troca devolvida para a promoção.
 *
 * Regras do arquivo (G6/G7): nenhuma escrita na sessão-pai, nenhuma sessão
 * filha, nenhum serviço do DSH acessado fora do `dsh-compat`; `import type`
 * apenas de `@deepseek-ai/*`; limites e políticas SOMENTE de `this.config`.
 */

import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { FinishReason, GenerateOptions, LlmCallConfig, PreparedLlmCall, StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm'
import type { EpochHeader } from '@deepseek-ai/dsh-session'
import {
  getAgent,
  getDeepSeekApiExtensions,
  getLlm,
  getTurnBoundary,
  headersEqual,
  initDshCompat,
  readSessionSnapshot,
  registerBtwExclusion,
} from './dsh-compat.ts'
import type { CompatHandle, DshAgent, SessionSnapshot } from './dsh-compat.ts'
import { balancedPrefix } from './snapshot.ts'
import { attachInflightTracker, InflightTracker, redactSecrets } from './inflight.ts'
import type { InflightSummary } from './inflight.ts'
import { estimateCost, hitRatio, normalizePriceOverride } from './cost.ts'
import type { PriceTable } from './cost.ts'
import { AnswerBudget, LimitsGuard } from './limits.ts'
import { decideRetry, retryAllowance } from './retry.ts'
import type { RetryPolicyLike } from './retry.ts'
import { FirstChunkTimeoutError, describeFailure, statusChunk, withStallTicks } from './errors.ts'
import { armWatchdog, realScheduler } from './watchdog.ts'
import type { Scheduler, Watchdog } from './watchdog.ts'
import { buildSideRequest, BtwBuildError } from './request-builder.ts'
import type { SideRequest, SideRequestConfig } from './request-builder.ts'
import {
  deriveProviderPolicy,
  installToolChoiceExtension,
  planSideCall,
  providerPolicyInfo,
  resolveRoute,
} from './provider-policy.ts'
import type { SidePlan, ToolChoiceExtensionHandle } from './provider-policy.ts'
import { resolveConfig } from '../shared/config.ts'
import type { BtwConfig, SessionIdPolicy } from '../shared/config.ts'
import type {
  BtwChunk,
  BtwErrorCode,
  BtwExchange,
  BtwProviderPolicyInfo,
  BtwRoute,
  BtwUsage,
} from '../shared/wire.ts'
import { errorChunk, oneLine } from '../shared/errors.ts'

/** Motivo de degradação da troca (`wire.ts`): sem ferramentas ou teto de saída. */
type DegradedReason = 'tool-call-attempt' | 'max-tokens'

/** Chunk terminal `error` do fio lateral. */
type ErrorChunk = Extract<BtwChunk, { kind: 'error' }>

/** Opções de uma pergunta lateral (contrato fixo com F2-01/F3-01). */
export interface AskOptions {
  /** Sinal do chamador (Remote/TUI); aborta a tentativa em curso. */
  readonly signal?: AbortSignal
  /** Correlação apenas em log — NÃO entra no pedido (`wire.ts`). */
  readonly clientRequestId?: string
  /** Trocas anteriores do mesmo fio, do mais antigo ao mais novo (só no sufixo). */
  readonly sideHistory?: readonly BtwExchange[]
}

/**
 * Porta ESTRUTURAL do fio lateral consumida pelo núcleo (F3-01): o
 * `BtwThreadStore` a satisfaz. Sem `deps.thread` o núcleo comporta-se como na
 * F1-07 (histórico `[]` e nenhuma troca retida).
 */
export interface BtwCoreThreadPort {
  /** Hidratação da persistência (`private-jsonl`); o `ask()` espera por ela. */
  readonly ready: Promise<void>
  /** Trocas confirmadas da sessão, da mais antiga para a mais nova. */
  snapshot(sessionId: string): readonly BtwExchange[]
  /** Fixa a época da sessão na admissão (id do chunk `accepted`). */
  begin(sessionId: string, exchangeId: string): void
  /** Descarta o pendente no caminho de liberação (erro/aborto/`return` cedo). */
  abandon(sessionId: string, exchangeId: string): void
}

/** Aviso de retry entregue a `deps.onRetry` (a F4-03 usa para indicar espera). */
export interface RetryNotice {
  /** Número da tentativa que VAI acontecer (1 = 1.ª; 2 = 1.º retry). */
  readonly attempt: number
  /** Atraso decidido em ms (já honrando `providerRetryAfterMs`). */
  readonly delayMs: number
  /** Código cru da falha que motivou o retry. */
  readonly code: string
}

/**
 * Dependências injetáveis (testes e composições). Tudo opcional: os padrões são
 * os módulos de produção (`dsh-compat`, `request-builder`, `inflight`).
 */
export interface BtwCoreDeps {
  /** Relógio em ms (padrão `Date.now`); usado em `at`/custo — nunca dorme. */
  now?: () => number
  /** Gerador de ids de troca (padrão `` `bx_` + 8 bytes hex ``). */
  newId?: () => string
  /** Tracker injetado; se omitido, o serviço cria um e liga os 3 observadores. */
  tracker?: InflightTracker
  /** Compat injetado (testes de degradação); se omitido, `initDshCompat(ctx)`. */
  compat?: Pick<CompatHandle, 'degraded' | 'problemSummary' | 'compatError' | 'reprobe' | 'dispose'>
  /** Construtor do pedido lateral injetável (paridade com F1-03). */
  buildRequest?: typeof buildSideRequest
  /** Seam do *stream* lateral (§7.4.2): padrão `(prepared, options) => prepared.stream(options)`. */
  streamSide?: (prepared: PreparedLlmCall, options: GenerateOptions) => AsyncIterable<StreamChunk>
  /** Relógio/timer do watchdog e do *backoff* (padrão {@link realScheduler}). */
  scheduler?: Scheduler
  /** Fonte de aleatoriedade do *jitter* do backoff (padrão `Math.random`). */
  random?: () => number
  /** Chamado UMA vez antes de cada espera de retry (F4-03: indicador de espera). */
  onRetry?: (info: RetryNotice) => void
  /** Chamado UMA vez, imediatamente antes do chunk `done` (F3-01 liga o *store*). */
  onExchangeDone?: (sessionId: string, exchange: BtwExchange) => void
  /**
   * Fio lateral (F3-01): janela de trocas anteriores por sessão. Sem ele, o
   * histórico é sempre `[]` (comportamento da F1-07) e nenhuma troca é retida.
   */
  thread?: BtwCoreThreadPort
  /**
   * Leitor reativo da config (F3-06): quando presente, `core.config` é lido a
   * cada uso (campos voláteis valem na próxima operação, sem remontar). Sem
   * ele, o núcleo resolve o parcial recebido UMA vez (comportamento da F1-07).
   */
  getConfig?: () => BtwConfig
  /**
   * Logger de UMA linha para diagnóstico (F4-02): os avisos nomeados da
   * política (`side-effort-unsupported`, `unknown-route-mirror`, …) passam por
   * aqui; padrão `ctx.logger.warn` (última instância, silêncio). Injetável para
   * os testes provarem a deduplicação sem depender do logger do Cordis.
   */
  warn?: (line: string) => void
}

/**
 * Falha de uma tentativa antes do mapeamento provisório para o fio. `code` é o
 * código cru (`LlmFailure.code` ou interno); `btwCode`/`retryable` permitem ao
 * serviço fixar a classificação sem esperar a F1-08.
 */
interface AttemptFailure {
  /** Código cru da falha (ex.: `AUTH`, `RATE_LIMIT`, `btw/internal`). */
  readonly code: string
  /** Mensagem acionável (a UI a exibe como está). */
  readonly message: string
  /** Código de fio já decidido (vence o mapeamento provisório). */
  readonly btwCode?: BtwErrorCode
  /** Sobrepõe o `retryable` do mapeamento provisório. */
  readonly retryable?: boolean
  /** Status HTTP quando o adaptador o carrega. */
  readonly status?: number
  /** `Retry-After` do provedor em ms, quando houver. */
  readonly providerRetryAfterMs?: number
}

/**
 * Resultado interno de UMA tentativa — o `ask()` envolve isto num laço de retry.
 * `refused` é uma recusa JÁ pronta para o fio (o pedido nunca foi enviado);
 * `cancelled` significa abort do chamador/ciclo de vida/dispose/watchdog;
 * `failed.policy` é a política de retry do `prepareCall` desta tentativa (sem
 * política — ex.: falha no próprio `prepareCall` — NÃO retenta).
 */
type AttemptOutcome =
  | {
    readonly kind: 'completed'
    readonly answer: string
    readonly reasoning: string
    readonly usage?: TokenUsage
    readonly finish?: FinishReason
    readonly toolAttempt: boolean
    readonly contentEmitted: boolean
    /** `true` quando `AnswerBudget` cortou a resposta (degrada `max-tokens`). */
    readonly budgetTruncated: boolean
    readonly built: SideRequest
  }
  | {
    readonly kind: 'failed'
    readonly failure: AttemptFailure
    readonly contentEmitted: boolean
    readonly policy?: RetryPolicyLike
    readonly usage?: TokenUsage
  }
  | { readonly kind: 'refused'; readonly chunk: ErrorChunk }
  | { readonly kind: 'cancelled' }

/** Entrada interna de `#attempt` (montada pela admissão de `ask`). */
interface AttemptInput {
  /** Snapshot ÚNICO da config deste pedido (F3-06: voláteis fixos até o fim). */
  readonly config: BtwConfig
  /** Controles do request builder montados do mesmo snapshot. */
  readonly sideConfig: SideRequestConfig
  readonly agent: DshAgent
  readonly header: EpochHeader
  readonly question: string
  readonly signal: AbortSignal
  readonly controller: AbortController
  readonly sideHistory: readonly BtwExchange[]
}

/** Entrada de `#completeExchange` (ponto ÚNICO em que a troca é montada). */
interface CompleteExchangeInput {
  /** Snapshot ÚNICO da config deste pedido (custo/uso). */
  readonly config: BtwConfig
  readonly sessionId: string
  readonly exchangeId: string
  readonly question: string
  readonly answer: string
  readonly reasoning: string
  readonly usage?: TokenUsage
  readonly degraded?: DegradedReason
  readonly built: SideRequest
}

/** Tarefa ativa observável pelo `dispose()` (resolvida no `release`). */
interface ActiveTask {
  /** Resolve quando o *slot* é liberado (abort/fim/abandono+abort). */
  readonly promise: Promise<void>
  /** Idempotente. */
  resolve(): void
}

/** Cria um {@link ActiveTask} já resolvível. */
function activeTask(): ActiveTask {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((settle) => { resolve = settle })
  return { promise, resolve }
}

/** Extrai uma mensagem legível de qualquer `unknown` (nunca lança). */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message === '' ? error.name : error.message
  if (typeof error === 'string') return error
  try {
    return String(error)
  } catch {
    return 'unknown error'
  }
}

/**
 * Remove de um texto de DIAGNÓSTICO qualquer eco da pergunta/histórico lateral
 * (F5-04, achado F-02): uma falha do provedor pode repetir o prompt na
 * `message`; a `message` do fio e as linhas de log são TEXTO PRÓPRIO e nunca
 * incluem a pergunta/histórico. Aplica `redactSecrets` (defesa em profundidade
 * para segredos rotulados) e achata/corta em UMA linha ≤ `max`.
 * @param text - mensagem crua (ex.: `Error.message` do adaptador).
 * @param fragments - pergunta e textos do histórico lateral (>= 8 chars).
 * @param max - teto de chars da linha resultante (padrão 300).
 * @returns a linha limpa.
 */
function scrubPromptEcho(text: string, fragments: readonly string[], max = 300): string {
  let scrubbed = typeof text === 'string' ? text : String(text)
  for (const fragment of fragments) {
    if (typeof fragment !== 'string' || fragment.length < 8) continue
    scrubbed = scrubbed.split(fragment).join('[prompt omitted]')
  }
  return oneLine(redactSecrets(scrubbed), max)
}

/** Reconhece uma falha com `.code` string (`LlmError`/`LlmFailure`) por duck typing. */
function failureOf(error: unknown): AttemptFailure | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const candidate = error as {
    readonly code?: unknown
    readonly message?: unknown
    readonly status?: unknown
    readonly providerRetryAfterMs?: unknown
  }
  if (typeof candidate.code !== 'string' || candidate.code === '') return undefined
  const message = typeof candidate.message === 'string' && candidate.message !== ''
    ? candidate.message
    : candidate.code
  return {
    code: candidate.code,
    message,
    ...typeof candidate.status === 'number' ? { status: candidate.status } : {},
    ...typeof candidate.providerRetryAfterMs === 'number'
      ? { providerRetryAfterMs: candidate.providerRetryAfterMs }
      : {},
  }
}

/**
 * Monta o chunk terminal de uma tentativa falha: falhas INTERNAS com código de
 * fio explícito (`btwCode`, ex.: `btw/compat`/`btw/internal` do serviço) vencem
 * o mapa; todas as demais passam por `describeFailure` (tabela total da F1-08 +
 * `reason`/`httpStatus`/`retryAfterMs` da F4-03).
 * @param failure - a falha crua da tentativa.
 * @returns o chunk `error` pronto.
 */
function failureChunk(failure: AttemptFailure): ErrorChunk {
  if (failure.btwCode !== undefined) {
    return errorChunk(failure.btwCode, oneLine(failure.message), failure.retryable ?? false)
  }
  const described = describeFailure(failure)
  return errorChunk(described.code, described.message, described.retryable, {
    ...described.reason === undefined ? {} : { reason: described.reason },
    ...described.httpStatus === undefined ? {} : { httpStatus: described.httpStatus },
    ...described.retryAfterMs === undefined ? {} : { retryAfterMs: described.retryAfterMs },
  })
}

/**
 * Devolve uma CÓPIA do chunk de erro com a `message` limpa por `scrub`
 * (F-02). O chunk original é congelado; o novo objeto preserva code/retryable.
 * @param chunk - chunk de erro da classificação.
 * @param scrub - funil de limpeza (pergunta/histórico/segredos).
 * @returns o chunk seguro para o fio.
 */
function scrubChunk(chunk: ErrorChunk, scrub: (text: string, max?: number) => string): ErrorChunk {
  return { ...chunk, message: scrub(chunk.message) }
}

/** Soma dois contadores opcionais de `TokenUsage`. */
function sumOptional(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined && b === undefined) return undefined
  return (a ?? 0) + (b ?? 0)
}

/**
 * Agrega o `usage` de várias tentativas (tokens gastos mesmo nas descartadas);
 * `undefined` quando nenhuma tentativa reportou uso.
 * @param total - acumulado até agora.
 * @param next - uso da tentativa recém-concluída.
 * @returns o novo acumulado (objeto NOVO).
 */
function addUsage(total: TokenUsage | undefined, next: TokenUsage | undefined): TokenUsage | undefined {
  if (next === undefined) return total
  if (total === undefined) return next
  const totalTokens = sumOptional(total.totalTokens, next.totalTokens)
  const cacheReadTokens = sumOptional(total.cacheReadTokens, next.cacheReadTokens)
  const cacheWriteTokens = sumOptional(total.cacheWriteTokens, next.cacheWriteTokens)
  const reasoningTokens = sumOptional(total.reasoningTokens, next.reasoningTokens)
  return {
    inputTokens: total.inputTokens + next.inputTokens,
    outputTokens: total.outputTokens + next.outputTokens,
    ...totalTokens === undefined ? {} : { totalTokens },
    ...cacheReadTokens === undefined ? {} : { cacheReadTokens },
    ...cacheWriteTokens === undefined ? {} : { cacheWriteTokens },
    ...reasoningTokens === undefined ? {} : { reasoningTokens },
  }
}

/**
 * Núcleo do `/btw`: admite, envia e acompanha UMA pergunta lateral por vez em
 * nome de uma sessão-pai. O mesmo gerador serve o serviço Cordis `ctx.btw`
 * (F4-01) e o Remote (F2-01) — o corpo só roda no 1.º `next()`.
 */
export class BtwCore {
  readonly #getConfig: (() => BtwConfig) | undefined
  readonly #staticConfig: BtwConfig | undefined
  readonly #ctx: Context
  readonly #now: () => number
  readonly #newId: () => string
  readonly #buildRequest: typeof buildSideRequest
  readonly #streamSide: (prepared: PreparedLlmCall, options: GenerateOptions) => AsyncIterable<StreamChunk>
  readonly #onExchangeDone: ((sessionId: string, exchange: BtwExchange) => void) | undefined
  readonly #thread: BtwCoreThreadPort | undefined
  readonly #compat: NonNullable<BtwCoreDeps['compat']>
  readonly #tracker: InflightTracker
  readonly #limits: LimitsGuard
  readonly #scheduler: Scheduler
  readonly #random: () => number
  readonly #onRetry: ((info: RetryNotice) => void) | undefined
  readonly #warnOverride: ((line: string) => void) | undefined
  /** Estado do opt-in experimental do `tool_choice: none` (F4-02). */
  readonly #toolPolicy: ToolChoiceExtensionHandle
  /** Avisos de política já logados (uma linha por aviso por instância ≈ processo). */
  readonly #policyWarnings = new Set<string>()
  #trackerDispose: () => void = () => {}
  #exclusionDispose: () => void = () => {}
  #priceOverrideSource: unknown
  #priceOverride: PriceTable | undefined
  #exclusionRegistered = false
  readonly #tasks = new Set<ActiveTask>()
  readonly #lifecycle = new AbortController()
  #disposePromise: Promise<void> | undefined
  #disposed = false

  /**
   * Monta o núcleo: resolve a config (ou usa o leitor reativo da F3-06), o
   * compat degradável, o tracker (com os observadores da F1-04) e a política de
   * `sessionId` (ADR-04). Registra a limpeza na fibra do Cordis (`ctx.effect`).
   * @param ctx - contexto Cordis do plugin.
   * @param config - parcial de `BtwConfig` (validado por `resolveConfig`;
   *   ignorado quando `deps.getConfig` é injetado).
   * @param deps - dependências injetáveis (relógio, ids, tracker, compat, seams).
   */
  constructor(ctx: Context, config?: Parameters<typeof resolveConfig>[0], deps: BtwCoreDeps = {}) {
    this.#getConfig = deps.getConfig
    this.#staticConfig = deps.getConfig === undefined ? resolveConfig(config) : undefined
    this.#ctx = ctx
    this.#now = deps.now ?? (() => Date.now())
    this.#newId = deps.newId ?? (() => `bx_${randomBytes(8).toString('hex')}`)
    this.#buildRequest = deps.buildRequest ?? buildSideRequest
    this.#streamSide = deps.streamSide ?? ((prepared, options) => prepared.stream(options))
    this.#onExchangeDone = deps.onExchangeDone
    this.#thread = deps.thread
    this.#compat = deps.compat ?? initDshCompat(ctx)
    // F3-06: limites VOLÁTEIS — o guard lê o bloco a cada admissão.
    this.#limits = new LimitsGuard(() => this.config.limits)
    this.#scheduler = deps.scheduler ?? realScheduler
    this.#random = deps.random ?? Math.random
    this.#onRetry = deps.onRetry
    this.#warnOverride = deps.warn

    this.#tracker = deps.tracker ?? new InflightTracker()
    const trackerDispose = deps.tracker === undefined ? attachInflightTracker(ctx, this.#tracker) : undefined
    if (trackerDispose !== undefined) this.#trackerDispose = trackerDispose

    const initial = this.config
    // F4-02: opt-in EXPERIMENTAL do `tool_choice: none` (DeepSeek oficial). A
    // instalação lê o registro de extensões UMA vez; ausência/duplicata
    // degrada para `unavailable` com UMA linha de aviso (nunca lança).
    this.#toolPolicy = installToolChoiceExtension({
      getExtensions: () => getDeepSeekApiExtensions(ctx),
      effect: (body, label) => {
        const effect = (ctx as unknown as { readonly effect?: unknown }).effect
        if (typeof effect !== 'function') throw new Error('ctx.effect is unavailable')
        ;(effect as (body: () => () => void, label?: string) => unknown).call(ctx, body, label)
      },
      logger: { warn: line => { this.#warn(line) } },
    }, deriveProviderPolicy(initial))
    // Aviso de `pricingOverride` no load; o valor volátil é relido por pedido.
    void this.#priceTable(initial)
    if (initial.sessionIdPolicy === 'pass-and-exclude') {
      const exclusion = registerBtwExclusion(ctx, 'btw')
      this.#exclusionDispose = exclusion.dispose
      this.#exclusionRegistered = exclusion.registered
      if (!exclusion.registered) {
        this.#warn('[dsh-btw] session-log exclusion is unavailable; side requests fall back to omitting the session id')
      }
    }

    const effect = (ctx as unknown as { readonly effect?: unknown }).effect
    if (typeof effect === 'function') {
      try {
        ;(effect as (body: () => () => void) => unknown).call(ctx, () => () => {
          this.#trackerDispose()
          void this.dispose()
        })
      } catch {
        /* fibra já descartada: nada a registrar (nunca lança no construtor) */
      }
    }
  }

  /** Estado de compatibilidade do DSH: `'degraded'` faz `ask` recusar com `btw/compat`. */
  get compat(): 'ok' | 'degraded' {
    return this.#compat.degraded ? 'degraded' : 'ok'
  }

  /**
   * Configuração efetiva e congelada. Com `deps.getConfig` (F3-06) cada leitura
   * vem do leitor reativo (voláteis por operação); sem ele é o `resolveConfig`
   * do construtor (comportamento da F1-07).
   */
  get config(): BtwConfig {
    if (this.#getConfig !== undefined) return this.#getConfig()
    if (this.#staticConfig === undefined) throw new Error('dsh-btw-sidecar: config is not initialized')
    return this.#staticConfig
  }

  /**
   * Estado do opt-in EXPERIMENTAL de `tool_choice` (F4-02) — campo aditivo do
   * `status()` no fio e na API pública. Nunca lança.
   */
  providerPolicy(): BtwProviderPolicyInfo {
    return providerPolicyInfo(this.#toolPolicy.state())
  }

  /**
   * Quantas perguntas laterais estão ativas (globais ou de uma sessão).
   * Delega ao {@link LimitsGuard} (o contador interno da F1-07 saiu).
   * @param sessionId - sessão a contar; omitida ⇒ total global.
   */
  activeCount(sessionId?: string): number {
    return this.#limits.activeCount(sessionId)
  }

  /**
   * `true` quando a sessão atingiu `limits.maxActivePerSession` (a próxima
   * pergunta receberia `btw/busy`).
   * @param sessionId - sessão do pai.
   */
  isBusy(sessionId: string): boolean {
    return this.activeCount(sessionId) >= this.config.limits.maxActivePerSession
  }

  /**
   * Resumo factual do passo em curso do pai (F1-04) — a MESMA leitura síncrona
   * do passo (iii) do `ask()` (F1-07), exposta para a promoção `f` (F3-04)
   * montar o *snapshot* textual do E.3 quando o pai está `running`.
   *
   * Síncrono e sem efeitos: `undefined` quando a sessão não está viva ou o
   * estado não pode ser lido; nunca lança.
   * @param sessionId - sessão-pai viva (`ctx.agents`).
   * @returns o resumo do `InflightTracker` (já limitado e redigido), ou `undefined`.
   */
  inflightSummary(sessionId: string): InflightSummary | undefined {
    const agent = getAgent(this.#ctx, sessionId)
    if (agent === undefined) return undefined
    const snapshot = readSessionSnapshot(agent.session)
    if (!snapshot.ok) return undefined
    try {
      const balanced = balancedPrefix(snapshot.snapshot.derived)
      return this.#tracker.summarize(
        agent.session,
        balanced.tail,
        getTurnBoundary(this.#ctx, agent.session),
      )
    } catch {
      return undefined
    }
  }

  /**
   * Encerra o núcleo: aborta o sinal de ciclo de vida (todas as tentativas em
   * voo), solta os observadores e aguarda a liberação dos *slots*. Idempotente.
   */
  async dispose(): Promise<void> {
    if (this.#disposePromise === undefined) this.#disposePromise = this.#dispose()
    await this.#disposePromise
  }

  /**
   * Pergunta lateral sobre a sessão-pai. Nunca lança: toda falha vira o ÚNICO
   * chunk terminal `error` (precedido de `accepted` quando a sessão foi
   * admitida). O corpo só roda no 1.º `next()`.
   * @param sessionId - sessão-pai viva (`ctx.agents`).
   * @param question - pergunta já em texto (validada por `limits.maxQuestionChars`).
   * @param options - sinal do chamador, correlação e histórico do fio lateral.
   * @returns o gerador de chunks (`accepted` primero, salvo recusa).
   */
  async *ask(sessionId: string, question: string, options: AskOptions = {}): AsyncGenerator<BtwChunk, void, void> {
    const task = activeTask()
    let release: (() => void) | undefined
    /** F3-01: o STORE é dono do fio (sem `sideHistory` do chamador). */
    let ownsThread = false
    let threadExchangeId: string | undefined
    /**
     * F-02: fragmentos do prompt que NUNCA podem voltar numa `message`/log.
     * Vazio até a admissão; `scrub` fica fora do `try` para valer também no
     * `catch` interno.
     */
    let promptFragments: readonly string[] = []
    const scrub = (text: string, max?: number): string => scrubPromptEcho(text, promptFragments, max)
    try {
      // F3-01: hidratação da persistência (`private-jsonl`) ANTES da admissão.
      await this.#thread?.ready
      // F3-06: SNAPSHOT ÚNICO por pedido — mudanças voláteis valem no próximo
      // `ask`, nunca no meio deste ("a request captures its values once").
      const config = this.config
      const sideConfig: SideRequestConfig = {
        sessionIdPolicy: this.#effectivePolicy(config),
        suffixFraming: config.suffixFraming,
        limits: { maxQuestionChars: config.limits.maxQuestionChars },
      }
      // A. Admissão SÍNCRONA (sem `await` entre a checagem e a aquisição do slot).
      if (this.#disposed) {
        yield errorChunk('btw/disabled', 'o serviço /btw foi descarregado')
        return
      }
      if (!config.enabled) {
        yield errorChunk('btw/disabled', 'the /btw sidecar is disabled by configuration')
        return
      }
      if (this.#compat.degraded) {
        this.#compat.reprobe()
        if (this.#compat.degraded) {
          const compatFailure = this.#compat.compatError()
          yield errorChunk(
            'btw/compat',
            compatFailure?.message ?? `DSH seam missing: ${this.#compat.problemSummary}`,
            false,
          )
          return
        }
      }
      const questionCheck = this.#limits.checkQuestion(question)
      if (!questionCheck.ok) {
        yield errorChunk(questionCheck.code, questionCheck.message, questionCheck.retryable)
        return
      }
      const agent = getAgent(this.#ctx, sessionId)
      if (agent === undefined) {
        yield errorChunk('btw/invalid-request', 'session not found or not active')
        return
      }
      if (!config.allowSubagentSessions && agent.session.header.origin === 'subagent') {
        yield errorChunk('btw/subagent-unsupported', 'side questions in subagent sessions are disabled by configuration')
        return
      }
      const initial = readSessionSnapshot(agent.session)
      if (!initial.ok) {
        yield errorChunk(
          'btw/compat',
          initial.error ?? `session state unavailable: ${initial.missing.join(', ')}`,
          false,
        )
        return
      }
      const initialHeader = initial.snapshot.header
      if (initialHeader === undefined) {
        yield errorChunk(
          'btw/no-header',
          'no request header yet: the parent has not sent a request, so there is no cache to preserve',
        )
        return
      }
      const slot = this.#limits.acquire(sessionId)
      if (!slot.ok) {
        yield errorChunk(slot.code, slot.message, slot.retryable)
        return
      }
      this.#tasks.add(task)
      const exchangeId = this.#newId()
      const controller = new AbortController()
      let watchdog: Watchdog | undefined
      let detachAbort: (() => void) | undefined
      let released = false
      release = (): void => {
        if (released) return
        released = true
        detachAbort?.()
        detachAbort = undefined
        watchdog?.disarm()
        slot.release()
        this.#tasks.delete(task)
        task.resolve()
      }
      // F3-01: sem `sideHistory` do chamador (ctx.btw.ask, F4-01), o STORE é o
      // dono do fio — a janela é lida aqui (admissão síncrona, depois do await
      // de `ready`) e a época é fixada; o `ask` em voo não a repõe após `clear`.
      ownsThread = options.sideHistory === undefined
      threadExchangeId = exchangeId
      const sideHistory = options.sideHistory ?? this.#thread?.snapshot(sessionId) ?? []
      if (ownsThread) this.#thread?.begin(sessionId, exchangeId)
      promptFragments = [
        question,
        ...sideHistory.flatMap(exchange => [exchange.question, exchange.answer]),
      ]

      // C. Controle: watchdog de duração total (armado DEPOIS do slot, antes do
      // `accepted`) + sinal combinado (chamador + ciclo de vida + tentativa +
      // watchdog) e `release` ligado ao `finally` E ao abort — gerador
      // abandonado não vaza slot/timer.
      watchdog = armWatchdog(this.#scheduler, config.limits.watchdogMs)
      const combined = AbortSignal.any([
        ...options.signal === undefined ? [] : [options.signal],
        this.#lifecycle.signal,
        controller.signal,
        watchdog.signal,
      ])
      const onAbort = (): void => { release?.() }
      if (!combined.aborted) combined.addEventListener('abort', onAbort, { once: true })
      detachAbort = () => { combined.removeEventListener('abort', onAbort) }

      // B. Aceite: id + rota + dica de turno aberto, ANTES de qualquer `await`.
      const balanced = balancedPrefix(initial.snapshot.derived)
      const summary = this.#tracker.summarize(
        agent.session,
        balanced.tail,
        getTurnBoundary(this.#ctx, agent.session),
      )
      const route: BtwRoute = {
        provider: initialHeader.config.provider,
        model: initialHeader.config.model,
        ...initialHeader.config.reasoningEffort === undefined
          ? {}
          : { effort: String(initialHeader.config.reasoningEffort) },
      }
      yield {
        kind: 'accepted',
        exchangeId,
        openTurn: balanced.droppedTail > 0 || summary.turnOpen || summary.stepOpen,
        route,
      }

      // D. Laço de tentativas: só deltas saem daqui; o resultado é classificado
      // abaixo. Cada retentativa faz NOVO `prepareCall` e nova leitura síncrona
      // do header (F1-01) — nunca reusa o `PreparedLlmCall` (despacha 1×).
      let header = initialHeader
      let retriesDone = 0
      let usageTotal: TokenUsage | undefined
      for (;;) {
        const fresh = readSessionSnapshot(agent.session)
        if (fresh.ok && fresh.snapshot.header !== undefined) header = fresh.snapshot.header
        const iterator = this.#attempt({
          config,
          sideConfig,
          agent,
          header,
          question,
          signal: combined,
          controller,
          sideHistory,
        })[Symbol.asyncIterator]()
        let outcome: AttemptOutcome | undefined
        while (outcome === undefined) {
          const step = await iterator.next()
          if (step.done === true) outcome = step.value
          else yield step.value
        }

        // E. Terminal por tentativa: abort/recusa são finais; sucesso conclui.
        if (outcome.kind === 'cancelled') {
          yield this.#terminalAbort(watchdog, config)
          return
        }
        if (outcome.kind === 'refused') {
          yield outcome.chunk
          return
        }
        usageTotal = addUsage(usageTotal, outcome.usage)
        if (outcome.kind === 'completed') {
          const toolAttempt = outcome.toolAttempt || outcome.finish?.kind === 'tool-calls'
          if (!outcome.contentEmitted && !toolAttempt && outcome.finish?.kind !== 'max-tokens') {
            yield errorChunk('btw/provider', 'the provider returned an empty answer', true, {
              reason: 'empty-response',
            })
            return
          }
          const degraded: DegradedReason | undefined = toolAttempt
            ? 'tool-call-attempt'
            : outcome.budgetTruncated || outcome.finish?.kind === 'max-tokens' ? 'max-tokens' : undefined
          yield* this.#completeExchange({
            config,
            sessionId,
            exchangeId,
            question,
            answer: outcome.answer,
            reasoning: outcome.reasoning,
            ...usageTotal === undefined ? {} : { usage: usageTotal },
            ...degraded === undefined ? {} : { degraded },
            built: outcome.built,
          })
          return
        }

        // F. Falha: decide o retry próprio (antes do 1.º delta, ALLOWLIST, teto 3).
        const policy = outcome.policy
        if (policy === undefined) {
          // Falha no próprio `prepareCall`: sem política ⇒ NUNCA retenta.
          yield scrubChunk(failureChunk(outcome.failure), scrub)
          return
        }
        const verdict = decideRetry({
          failure: outcome.failure,
          retriesDone,
          policy,
          contentEmitted: outcome.contentEmitted,
          aborted: combined.aborted,
          random: this.#random,
        })
        if (!verdict.retry) {
          // Abort que correu junto da falha: watchdog vence `btw/aborted`.
          yield combined.aborted
            ? this.#terminalAbort(watchdog, config)
            : scrubChunk(failureChunk(outcome.failure), scrub)
          return
        }
        // F4-03 (a): status VISÍVEL antes de dormir — `attempt` é o número da
        // REPETIÇÃO (1 = 1.º retry; o 1.º pedido não emite status) e
        // `maxAttempts` é o teto EFETIVO (teto próprio da F1-08 em `always`).
        const described = describeFailure(outcome.failure)
        yield statusChunk({
          state: 'retrying',
          attempt: retriesDone + 1,
          maxAttempts: retryAllowance(policy),
          retryAfterMs: verdict.delayMs,
          ...described.reason === undefined ? {} : { reason: described.reason },
          ...described.httpStatus === undefined ? {} : { httpStatus: described.httpStatus },
        })
        this.#onRetry?.({ attempt: retriesDone + 2, delayMs: verdict.delayMs, code: outcome.failure.code })
        const slept = await this.#scheduler.sleep(verdict.delayMs, combined)
        if (!slept) {
          // Abort do chamador/ciclo de vida OU watchdog durante o backoff (W3/R8).
          yield this.#terminalAbort(watchdog, config)
          return
        }
        retriesDone += 1
      }
    } catch (error) {
      // F. Falha inesperada: um ÚNICO terminal `btw/internal`, nunca stack/prompt.
      // F-02: o texto passa pelo scrub (pergunta/histórico/segredos fora).
      this.#warn(`[dsh-btw] internal error: ${scrub(messageOf(error), 160)}`)
      yield errorChunk('btw/internal', scrub(messageOf(error)))
    } finally {
      // F3-01: o `abandon` fica no `finally` (e NÃO no `release`, que dispara
      // no abort interno do controller para tool-call/orçamento): num sucesso
      // degradado o `commit` já aconteceu e o `abandon` é no-op; em erro,
      // aborto ou consumidor que chama `return()` cedo o pendente é descartado.
      if (ownsThread && threadExchangeId !== undefined) this.#thread?.abandon(sessionId, threadExchangeId)
      release?.()
    }
  }

  // ── internos ─────────────────────────────────────────────────────────────

  /** Política de `sessionId` efetiva: sem exclusão registrada, degrada para omitir (ADR-04). */
  #effectivePolicy(config: BtwConfig): SessionIdPolicy {
    if (config.sessionIdPolicy !== 'pass-and-exclude') return config.sessionIdPolicy
    return this.#exclusionRegistered ? config.sessionIdPolicy : 'omit'
  }

  /**
   * Tabela de override de preços do snapshot de config dado (volátil): normaliza
   * uma vez por identidade do `pricingOverride` e avisa os problemas no load.
   * @param config - snapshot do pedido efetivo.
   * @returns a tabela normalizada (ou `undefined` sem override).
   */
  #priceTable(config: BtwConfig): PriceTable | undefined {
    const raw = config.cost.pricingOverride
    if (raw === this.#priceOverrideSource) return this.#priceOverride
    this.#priceOverrideSource = raw
    if (raw === undefined) {
      this.#priceOverride = undefined
      return undefined
    }
    const normalized = normalizePriceOverride(raw)
    this.#priceOverride = normalized.table
    if (normalized.problems.length > 0) {
      this.#warn(`[dsh-btw] cost.pricingOverride: ${oneLine(normalized.problems.join('; '), 160)}`)
    }
    return this.#priceOverride
  }

  /**
   * Terminal de abort: o watchdog vence (mensagem própria, `retryable: true`);
   * caso contrário é `btw/aborted` do chamador/ciclo de vida (W4).
   * @param watchdog - watchdog desta pergunta (indefinido antes de armar).
   * @returns o chunk `error` terminal.
   */
  #terminalAbort(watchdog: Watchdog | undefined, config: BtwConfig): ErrorChunk {
    if (watchdog?.expired === true) {
      const seconds = Math.max(1, Math.round(config.limits.watchdogMs / 1000))
      return errorChunk(
        'btw/provider',
        `A resposta excedeu o limite de tempo (watchdog de ${seconds} s).`,
        true,
        { reason: 'timeout' },
      )
    }
    return errorChunk('btw/aborted', 'the side question was aborted', false)
  }

  /** Uma linha de aviso (logger do Cordis quando existir; nunca lança). */
  #warn(line: string): void {
    if (this.#warnOverride !== undefined) {
      try {
        this.#warnOverride(line)
      } catch {
        /* logger injetado que lança não derruba o fluxo */
      }
      return
    }
    try {
      const logger = (this.#ctx as unknown as { readonly logger?: { readonly warn?: (text: string) => void } }).logger
      if (logger !== undefined && typeof logger.warn === 'function') logger.warn(line)
    } catch {
      /* diagnóstico nunca derruba o fluxo */
    }
  }

  /**
   * Política efetiva do pedido (F4-02), derivada do snapshot de config: a
   * política de `sessionId` degrada para `omit` quando a exclusão do log não
   * pôde ser registrada (ADR-04), como a F1-07 já fazia.
   * @param config - snapshot do pedido.
   * @returns a política pronta para `resolveRoute`/`planSideCall`.
   */
  #policyFor(config: BtwConfig) {
    const effective: BtwConfig = config.sessionIdPolicy === 'pass-and-exclude' && !this.#exclusionRegistered
      ? { ...config, sessionIdPolicy: 'omit' }
      : config
    return deriveProviderPolicy(effective)
  }

  /**
   * Emite UMA linha `[dsh-btw] <aviso> (<provider>/<modelo>)` por aviso de
   * política (deduplicado na instância ≈ processo).
   * @param plan - plano da tentativa (ler o `outcome()` DEPOIS do `prepareCall`).
   */
  #emitPlanWarnings(plan: SidePlan): void {
    const outcome = plan.outcome()
    for (const warning of outcome.warnings) {
      if (this.#policyWarnings.has(warning)) continue
      this.#policyWarnings.add(warning)
      this.#warn(`[dsh-btw] ${warning} (${plan.route.provider}/${plan.route.model})`)
    }
  }

  /**
   * Libera *slots* (resolvidos no `release()`, não no `finally` — gerador
   * abandonado não trava o `dispose`), observadores e compat; aguarda as
   * tarefas ativas. Idempotente via `dispose()` pública.
   */
  async #dispose(): Promise<void> {
    this.#disposed = true
    const pending = [...this.#tasks].map(task => task.promise)
    this.#lifecycle.abort()
    this.#trackerDispose()
    this.#exclusionDispose()
    await Promise.allSettled(pending)
    this.#compat.dispose()
  }

  /** Converte `TokenUsage` real em `BtwUsage` (hit-rate + custo quando mostrado). */
  #toUsage(config: BtwConfig, usage: TokenUsage, route: { readonly provider: string; readonly model: string }): BtwUsage {
    const priceOverride = this.#priceTable(config)
    const costUsd = config.cost.show
      ? estimateCost(
        usage,
        route,
        this.#now(),
        priceOverride === undefined ? undefined : { pricingOverride: priceOverride },
      )
      : null
    return Object.freeze({
      inputTokens: usage.inputTokens,
      cacheReadTokens: usage.cacheReadTokens ?? 0,
      cacheWriteTokens: usage.cacheWriteTokens ?? 0,
      outputTokens: usage.outputTokens,
      cacheHitRatio: hitRatio(usage),
      costUsd,
    })
  }

  /**
   * Monta a troca UMA vez e emite `degraded` → `usage` → `onExchangeDone` →
   * `done` (F3-01 relê este método). `openTurn` é SEMPRE `built.openTurn`.
   */
  async *#completeExchange(input: CompleteExchangeInput): AsyncGenerator<BtwChunk, void, void> {
    const options = input.built.options
    const usage = input.usage === undefined
      ? undefined
      : this.#toUsage(input.config, input.usage, { provider: options.provider, model: options.model })
    const exchange: BtwExchange = Object.freeze({
      id: input.exchangeId,
      question: input.question,
      answer: input.answer,
      ...input.reasoning === '' ? {} : { reasoning: input.reasoning },
      at: new Date(this.#now()).toISOString(),
      ...usage === undefined ? {} : { usage },
      ...input.degraded === undefined ? {} : { degraded: input.degraded },
      openTurn: input.built.openTurn,
    })
    if (input.degraded !== undefined) yield { kind: 'degraded', reason: input.degraded }
    if (usage !== undefined) yield { kind: 'usage', usage }
    this.#onExchangeDone?.(input.sessionId, exchange)
    yield { kind: 'done', exchange }
  }

  /**
   * Tenta UMA vez: `prepareCall` (com releitura fresca e uma refeita se o header
   * mudou), pedido cache-safe da F1-03, *stream* sem ferramentas. Só *yielda*
   * deltas; devolve o resultado para `ask` classificar.
   */
  async *#attempt(input: AttemptInput): AsyncGenerator<BtwChunk, AttemptOutcome, void> {
    const llm = getLlm(this.#ctx)
    if (llm === undefined) {
      return {
        kind: 'failed',
        failure: { code: 'btw/compat', message: 'the llm service is unavailable', btwCode: 'btw/compat' },
        contentEmitted: false,
      }
    }

    let header: EpochHeader = input.header
    let prepared: PreparedLlmCall | undefined
    let fresh: SessionSnapshot | undefined
    /** Plano da política por provedor (F4-02) da ÚLTIMA preparação do header. */
    let plan: SidePlan | undefined
    const providerPolicy = this.#policyFor(input.config)
    for (let round = 0; round < 2; round += 1) {
      // Rota resolvida do cabeçalho ATUAL (refeita se ele mudar no `prepareCall`).
      const candidatePlan = planSideCall(
        resolveRoute(header.config, providerPolicy),
        providerPolicy,
        this.#toolPolicy.state(),
      )
      let candidate: PreparedLlmCall
      try {
        candidate = await llm.prepareCall(
          header.config,
          input.signal,
          (controls, model) => candidatePlan.configure(controls, model),
        )
      } catch (error) {
        if (input.signal.aborted) return { kind: 'cancelled' }
        return {
          kind: 'failed',
          failure: failureOf(error) ?? { code: 'btw/internal', message: messageOf(error) },
          contentEmitted: false,
        }
      }
      if (input.signal.aborted) return { kind: 'cancelled' }
      const read = readSessionSnapshot(input.agent.session)
      if (!read.ok) {
        if (input.signal.aborted) return { kind: 'cancelled' }
        return {
          kind: 'failed',
          failure: {
            code: 'btw/internal',
            message: read.error ?? `session state unavailable: ${read.missing.join(', ')}`,
          },
          contentEmitted: false,
        }
      }
      if (headersEqual(header, read.snapshot.header)) {
        prepared = candidate
        fresh = read.snapshot
        plan = candidatePlan
        break
      }
      if (round >= 1) {
        return {
          kind: 'failed',
          failure: {
            code: 'btw/internal',
            message: 'the request header changed while preparing the side call',
            btwCode: 'btw/internal',
            retryable: true,
          },
          contentEmitted: false,
        }
      }
      const nextHeader = read.snapshot.header
      if (nextHeader === undefined) {
        return {
          kind: 'refused',
          chunk: errorChunk('btw/no-header', 'no request header yet: there is no cache to preserve', false),
        }
      }
      header = nextHeader
    }
    if (prepared === undefined || fresh === undefined) {
      return {
        kind: 'failed',
        failure: { code: 'btw/internal', message: 'could not prepare the side call' },
        contentEmitted: false,
      }
    }
    if (plan === undefined) {
      return {
        kind: 'failed',
        failure: { code: 'btw/internal', message: 'could not resolve the provider policy' },
        contentEmitted: false,
      }
    }
    // F4-02: avisos nomeados da política, UMA linha por aviso por processo.
    this.#emitPlanWarnings(plan)
    // F4-02: a política EFETIVA de `sessionId` vem do plano (família × config),
    // não do snapshot de admissão; `pass` mapeia para `pass-and-exclude`, que é
    // o formato que o construtor (ADR-04) entende.
    const sessionIdPolicy: SessionIdPolicy = plan.sessionId === 'pass' ? 'pass-and-exclude' : 'omit'
    /** Política de retry DESTA tentativa (sem `prepareCall` não há política). */
    const policy: RetryPolicyLike = prepared.retryPolicy

    const balanced = balancedPrefix(fresh.derived)
    const summary = this.#tracker.summarize(
      input.agent.session,
      balanced.tail,
      getTurnBoundary(this.#ctx, input.agent.session),
    )
    let built: SideRequest
    try {
      built = this.#buildRequest({
        session: input.agent.session,
        header: fresh.header,
        derived: fresh.derived,
        toolHistory: fresh.toolHistory,
        route: prepared.config,
        question: input.question,
        sideHistory: input.sideHistory,
        inflight: summary,
        config: { ...input.sideConfig, sessionIdPolicy },
        signal: input.signal,
      })
    } catch (error) {
      if (error instanceof BtwBuildError) {
        return { kind: 'refused', chunk: errorChunk(error.code, oneLine(error.message), false) }
      }
      return {
        kind: 'failed',
        failure: { code: 'btw/internal', message: messageOf(error) },
        contentEmitted: false,
        policy,
      }
    }

    let source: AsyncIterable<StreamChunk>
    try {
      source = this.#streamSide(prepared, built.options)
    } catch (error) {
      return {
        kind: 'failed',
        failure: failureOf(error) ?? { code: 'btw/internal', message: messageOf(error) },
        contentEmitted: false,
        policy,
      }
    }

    let answer = ''
    let reasoning = ''
    let contentEmitted = false
    let toolAttempt = false
    let usage: TokenUsage | undefined
    let finish: FinishReason | undefined
    let budgetTruncated = false
    /** F4-03 (b): o relógio de 1.º chunk estourou nesta tentativa (sem retry). */
    let firstChunkTimedOut = false
    const budget = new AnswerBudget(input.config.limits.maxAnswerBytes)
    try {
      for await (const event of withStallTicks(source, this.#scheduler, input.config.resilience)) {
        if (event.kind === 'tick') {
          // Silêncio do provedor (keep-alive do SSE zera o idle timeout do
          // adaptador): o relógio próprio avisa a UI com `waiting` e o tempo
          // decorrido; não retenta, não conta como conteúdo.
          yield statusChunk({ state: 'waiting', elapsedMs: event.elapsedMs })
          continue
        }
        if (event.kind === 'timeout') {
          // Aborta a tentativa (o abort chega ao adaptador) e termina SEM
          // retry automático: `policy` fica indefinido no retorno abaixo.
          firstChunkTimedOut = true
          input.controller.abort()
          break
        }
        const chunk = event.chunk
        if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
          const pushed = budget.push(chunk.text)
          if (pushed.text !== '') {
            contentEmitted = true
            if (chunk.type === 'text-delta') {
              answer += pushed.text
              yield { kind: 'text-delta', text: pushed.text }
            } else {
              reasoning += pushed.text
              yield { kind: 'reasoning-delta', text: pushed.text }
            }
          }
          if (pushed.truncated) {
            // Orçamento estourado: aborta o socket e conclui DEGRADADO
            // (`degraded: 'max-tokens'`, reuso do motivo do contrato de fio).
            budgetTruncated = true
            input.controller.abort()
            break
          }
          continue
        }
        if (chunk.type === 'block-start') {
          if (chunk.blockType === 'tool-call') {
            toolAttempt = true
            input.controller.abort()
            break
          }
          continue
        }
        if (chunk.type === 'tool-call-delta') {
          toolAttempt = true
          input.controller.abort()
          break
        }
        if (chunk.type === 'usage') {
          usage = chunk.usage
          continue
        }
        if (chunk.type === 'finish') {
          finish = chunk.reason
          if (chunk.reason.kind === 'tool-calls') {
            toolAttempt = true
            input.controller.abort()
          }
          continue
        }
        // `block-end` e variantes desconhecidas (merge-extensível): ignorar.
      }
    } catch (error) {
      // O adapter do DSH normaliza falhas em `finish`, mas o seam é injetável:
      // exceção só vira falha se não for o abort que NÓS disparamos.
      if (!toolAttempt && !budgetTruncated && !firstChunkTimedOut && !input.signal.aborted) {
        return {
          kind: 'failed',
          failure: failureOf(error) ?? { code: 'btw/internal', message: messageOf(error) },
          contentEmitted,
          policy,
          ...usage === undefined ? {} : { usage },
        }
      }
    }

    if (firstChunkTimedOut) {
      // Terminal `first-chunk-timeout`: o código interno é reconhecido por
      // `describeFailure` (reason `first-chunk-timeout`, retryable) e o laço de
      // retry NÃO continua (sem `policy`).
      const timeoutError = new FirstChunkTimeoutError(input.config.resilience.firstChunkTimeoutMs)
      return {
        kind: 'failed',
        failure: failureOf(timeoutError) ?? { code: 'FIRST_CHUNK_TIMEOUT', message: timeoutError.message },
        contentEmitted: false,
      }
    }

    if (budgetTruncated) {
      return {
        kind: 'completed',
        answer,
        reasoning,
        ...usage === undefined ? {} : { usage },
        ...finish === undefined ? {} : { finish },
        toolAttempt,
        contentEmitted,
        budgetTruncated: true,
        built,
      }
    }
    if (input.signal.aborted && !toolAttempt) return { kind: 'cancelled' }
    const finishKind = finish?.kind
    if (finishKind === 'tool-calls') toolAttempt = true
    if (finishKind === 'error' || finishKind === 'aborted') {
      const failure: AttemptFailure = finish !== undefined && (finish.kind === 'error' || finish.kind === 'aborted')
        ? {
            code: finish.failure.code,
            message: finish.failure.message,
            ...finish.failure.status === undefined ? {} : { status: finish.failure.status },
            ...finish.failure.providerRetryAfterMs === undefined
              ? {}
              : { providerRetryAfterMs: finish.failure.providerRetryAfterMs },
          }
        : { code: 'btw/internal', message: 'the side stream ended without a terminal reason' }
      return {
        kind: 'failed',
        failure,
        contentEmitted,
        policy,
        ...usage === undefined ? {} : { usage },
      }
    }
    if (!contentEmitted && !toolAttempt && finishKind !== 'max-tokens') {
      return {
        kind: 'refused',
        chunk: errorChunk('btw/provider', 'the provider returned an empty answer', true, {
          reason: 'empty-response',
        }),
      }
    }
    return {
      kind: 'completed',
      answer,
      reasoning,
      ...usage === undefined ? {} : { usage },
      ...finish === undefined ? {} : { finish },
      toolAttempt,
      contentEmitted,
      budgetTruncated: false,
      built,
    }
  }
}
