/**
 * METADE HOST do `dsh-btw-sidecar` — o serviço Cordis `ctx.btw` e a sua face
 * **Typert Remote** (namespace `btw`), no transporte `(b)` do ADR-02:
 * `start` unário (ACK) + `watch` em stream (baseline retomável) + `cancel`
 * unário, mais `list`, `clear`, `status` e `promote` (promoção `f`, F3-04).
 *
 * Forma de entrega: **a classe de serviço é o `export default`** (o DSH aceita
 * um default class como plugin; o `cordis.patch.yml` continua com o mesmo
 * `id`/`name` `dsh-btw-sidecar`). As dependências reais do Host ficam na
 * instância de `BtwCore` (F1-07) e no seam `BtwServiceSeams` — os métodos
 * decorados aqui são FINOS (só delegam para `BtwRemoteApi`).
 *
 * Exceção declarada ao ADR-11: este arquivo importa VALORES de
 * `@deepseek-ai/dsh-typert-protocol` (`Remote`, `RemoteError`,
 * `TypertRemoteService`). O R16 do `lint:banned` isenta esse pacote de
 * propósito, porque é a base do serviço (o `dsh-compat` cobre os demais).
 *
 * D1/Q14: **todo método Remote tem `sessionId: string` como 1º parâmetro de
 * topo** — nunca o *lookup* `agent` (o lookup faz *cold-resume* e recusa
 * subagente com `session/agent-busy` antes do nosso código). O nome literal
 * `sessionId` é o que faz o Gateway derivar o recurso `session` da ACL
 * (`api/session-controller/src/session-resource.ts:22-25`); o teste S2 trava
 * esse nome porque renomear para `id` desligaria a autorização em silêncio.
 *
 * F4-01: além do Remote, a classe É a API pública `ctx.btw` ({@link BtwApi})
 * para TUI/CLI/harnesses headless — mesmos núcleo e fio, **sem transporte**.
 * Como uma classe não pode ter dois `ask`, o nome TS dos métodos `@Remote`
 * conflitantes virou `remoteList`/`remoteClear`/`remoteStatus`/`remotePromote`
 * e o nome de FIO foi fixado no decorador (`@Remote('list')` etc.); o
 * descritor Typert e o cliente ficam intactos (`btw/list`, `btw/clear`,
 * `btw/status`, `btw/promote`).
 */

import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { BtwPromoter, toPromotedSnapshot } from './host/promote.ts'
import type { SubagentsLike } from './host/promote.ts'
import { createBtwRemoteApi } from './host/remote.ts'
import type { BtwCorePort, BtwPromotePort, BtwRemoteApi, BtwThreadPort } from './host/remote.ts'
import { BtwCore } from './host/service.ts'
import { analyzeConfig, BtwConfigSchema, createConfigReader } from './host/config.ts'
import type { BtwPluginConfig } from './host/config.ts'
import {
  detectWebSurface,
  getAgent,
  getCommands,
  getHomeDir,
  getSubagents,
  observeAgentDisposed,
  whenSettled,
} from './host/dsh-compat.ts'
import { installFallbackCommand } from './host/fallback-command.ts'
import type { FallbackCommandHandle } from './host/fallback-command.ts'
import { createPrivateJsonlPort } from './host/persistence.ts'
import { createThreadStore } from './host/store.ts'
import type { BtwThreadStore } from './host/store.ts'
import { DEFAULT_BTW_CONFIG } from './shared/config.ts'
import type { BtwConfig, DeepPartial } from './shared/config.ts'
import type { BtwApi, BtwApiStatus, BtwAskOptions } from './shared/api.ts'
import type {
  BtwAskRequest,
  BtwChunk,
  BtwErrorCode,
  BtwExchange,
  BtwPromoteReceipt,
  BtwStartResult,
  BtwStatus,
} from './shared/wire.ts'
import type { BtwErrorDetails } from './shared/errors.ts'

/**
 * O serviço é o dono do namespace Cordis `btw` (`ctx.btw`) e a superfície
 * pública que TUI/CLI consomem é {@link BtwApi} (F4-01) — NÃO a classe
 * concreta (que expõe detalhes internos como `BtwCore`/seams).
 */
declare module '@deepseek-ai/cordis' {
  interface Context {
    btw: BtwApi
  }
}

/** Detalhes tipados de TODOS os erros `btw/*` do fio (F2-01, §5.3). */
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends Record<BtwErrorCode, BtwErrorDetails> {}
}

/**
 * Seams de teste/decomposição (F2-06/F3-01/F3-04 injetam porta):
 * `core` substitui o `BtwCore` real; `thread` liga o fio lateral (F3-01);
 * `promote` liga a promoção `f` (F3-04).
 */
export interface BtwServiceSeams {
  readonly core?: BtwCorePort
  readonly thread?: BtwThreadPort
  readonly promote?: BtwPromotePort
}

/**
 * Opções do `ask` Cordis (TUI/CLI) — o Remote usa `start`/`watch`.
 * @deprecated F4-01: use {@link BtwAskOptions} (aceita `sideHistory`); este
 *   alias existe só para não quebrar importadores da F2-01.
 */
export type BtwCordisAskOptions = BtwAskOptions

/** Logger de uma linha: `ctx.logger.warn` quando existir; nunca lança. */
function logLine(ctx: Context, line: string): void {
  logAt(ctx, 'warn', line)
}

/** Logger de uma linha no nível pedido (`info`/`warn`/`error`); nunca lança. */
function logAt(ctx: Context, level: 'info' | 'warn' | 'error', line: string): void {
  try {
    const logger = (ctx as unknown as {
      readonly logger?: {
        readonly warn?: (text: string) => void
        readonly info?: (text: string) => void
        readonly error?: (text: string) => void
      }
    }).logger
    const write = logger?.[level]
    if (write !== undefined) write.call(logger, line)
  } catch {
    /* diagnóstico nunca derruba o fluxo */
  }
}

/** Linha INFORMATIVA: `ctx.logger.info`; nunca lança. */
function logInfoLine(ctx: Context, line: string): void {
  logAt(ctx, 'info', line)
}

/** Linha de ERRO: `ctx.logger.error`; nunca lança. */
function logErrorLine(ctx: Context, line: string): void {
  logAt(ctx, 'error', line)
}

/** Extrai `agent.session.id` do payload de `agent/disposed` (nunca lança). */
function disposedSessionId(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const agent = (payload as { readonly agent?: unknown }).agent
  if (typeof agent !== 'object' || agent === null) return undefined
  const session = (agent as { readonly session?: unknown }).session
  if (typeof session !== 'object' || session === null) return undefined
  const id = (session as { readonly id?: unknown }).id
  if (typeof id === 'string') return id
  if (typeof id === 'number') return String(id)
  return undefined
}

/**
 * Gera o `clientRequestId` padrão da API pública (F4-01): 16 bytes aleatórios
 * com `crypto.getRandomValues` — **nunca** `crypto.randomUUID` (indefinido em
 * HTTP de LAN, RC-38/N6). O formato casa com o do fio (`/^[A-Za-z0-9._:-]{1,128}$/`).
 * @returns um id de correlação (só de log; nunca entra no pedido).
 */
function newClientRequestId(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  let id = 'crid-'
  for (const byte of bytes) id += byte.toString(16).padStart(2, '0')
  return id
}

/**
 * Serviço Cordis `btw` + Remote Typert (namespace `btw`).
 *
 * `static inject` lista só os 2 serviços essenciais (RC-15): eles garantem a
 * ORDEM de carga; drift de FORMA é tratado pelo `dsh-compat` em modo
 * `degraded`, e `sessions`/`subagents`/`sessionLogDeepSeek` são lidos sob
 * demanda. Nenhum serviço do gateway é injetado: ele descobre este serviço pelo
 * binding `typertRemote` que `TypertRemoteService` publica sozinho.
 */
export class BtwSidecarService extends TypertRemoteService implements BtwApi {
  /**
   * Schema Cordis da config (F3-06, Plano A): defaults/faixas do §5.4 vêm de
   * `src/shared/config.ts`; campos voláteis são aplicados sem remontar o plugin.
   */
  static Config = BtwConfigSchema

  static inject = ['llm', 'agents']

  private readonly api: BtwRemoteApi
  private readonly core: BtwCorePort
  /** Fio lateral efêmero (F3-01); uma instância por serviço. */
  private readonly thread: BtwThreadStore
  /** Porta da promoção `f` (F3-04); `undefined` = promoção indisponível. */
  private readonly promotePort: BtwPromotePort | undefined
  /** Comando de fallback opt-in (F4-01); o handle existe mesmo desligado. */
  private readonly fallback: FallbackCommandHandle
  private readonly ctxOfPlugin: Context

  /**
   * Monta o serviço, o núcleo (ou o seam) e a API Remote; registra a limpeza
   * na fibra do Cordis.
   * @param ctx - contexto Cordis do plugin.
   * @param config - config validada pelo schema (F3-06); um parcial plano
   *   também é aceito (testes/construção direta, como na F2-01).
   * @param seams - substituições de teste/decomposição (F2-06/F3-01/F3-04).
   */
  constructor(
    ctx: Context,
    config?: BtwPluginConfig | DeepPartial<BtwConfig>,
    seams: BtwServiceSeams = {},
  ) {
    super(ctx, 'btw', { namespace: 'btw' })
    this.ctxOfPlugin = ctx
    // F3-06: leitor reativo — cada uso lê o snapshot válido (voláteis valem na
    // próxima operação). A 1.ª leitura LANÇA `BtwConfigError` se a config for
    // inválida: só ESTE plugin falha o load, com mensagem acionável.
    const getConfig = createConfigReader(config, {
      onInvalid: (error) => { logErrorLine(this.ctxOfPlugin, error.message) },
      onChange: (keys) => { logInfoLine(this.ctxOfPlugin, `[dsh-btw] config updated: ${keys.join(', ')}`) },
    })
    const initial = getConfig()
    for (const warning of analyzeConfig(initial).warnings) logLine(this.ctxOfPlugin, warning)
    // F3-02 (ADR-09): a persistência é OPT-IN — a porta private-jsonl só é
    // criada no modo explícito; `memory`/`none` nem carregam o módulo no fluxo
    // (e ele nunca é o padrão). `homeDir` é o real do processo (F1-01).
    const persistence = initial.persistence === 'private-jsonl'
      ? createPrivateJsonlPort({
          homeDir: getHomeDir(ctx),
          getConfig,
          warn: (line) => { logLine(this.ctxOfPlugin, line) },
          info: (line) => { logInfoLine(this.ctxOfPlugin, line) },
        })
      : undefined
    const store = createThreadStore({
      getConfig,
      warn: (line) => { logLine(this.ctxOfPlugin, line) },
      ...(persistence === undefined ? {} : { persistence }),
    })
    this.thread = store
    // `core.inflightSummary` (F3-04) só existe no núcleo REAL; um seam de teste
    // que substitui o núcleo simplesmente não fornece snapshot da promoção.
    const realCore = seams.core === undefined ? new BtwCore(ctx, undefined, {
      getConfig,
      thread: store,
      onExchangeDone: (sessionId, exchange) => { store.commit(sessionId, exchange) },
    }) : undefined
    this.core = seams.core ?? realCore as BtwCore
    // F3-04: promoção `f` — o portão de escrita permitido pela R8. Monta as
    // dependências reais (`getAgent`/`getSubagents` do `dsh-compat`, o MESMO
    // fio lateral do serviço, `inflightSummary` do núcleo e o ponto único de
    // leitura da config). Um seam de teste (F2-06) substitui a porta inteira.
    const promoter = seams.promote === undefined
      ? new BtwPromoter({
        // O serviço REAL do DSH é adaptado ao contrato estrutural da promoção
        // num único ponto: a criação do subagente no DSH recebe o `Agent` completo
        // (a promoção passa o objeto vivo devolvido por `getAgent`).
        getSubagents: () => getSubagents(this.ctxOfPlugin) as unknown as SubagentsLike | undefined,
        getAgent: (sessionId) => getAgent(this.ctxOfPlugin, sessionId),
        findExchange: (sessionId, exchangeId) => store.list(sessionId).find(exchange => exchange.id === exchangeId),
        snapshotOf: (sessionId) => realCore === undefined
          ? undefined
          : toPromotedSnapshot(realCore.inflightSummary(sessionId)),
        getConfig,
        logger: {
          info: (line) => { logAt(this.ctxOfPlugin, 'info', line) },
          warn: (line) => { logAt(this.ctxOfPlugin, 'warn', line) },
        },
      })
      : undefined
    const promote: BtwPromotePort | undefined = seams.promote ?? promoter
    this.promotePort = promote
    this.api = createBtwRemoteApi({
      core: this.core,
      // `seams.thread` (teste) substitui SÓ a porta do Remote; o store real
      // continua alimentando o núcleo (anel/follow-ups).
      thread: seams.thread ?? store,
      ...(promote === undefined ? {} : { promote }),
      fail: (code, message, details) => {
        throw new RemoteError(code, message, details)
      },
      log: (line) => { logLine(this.ctxOfPlugin, line) },
    })
    // F4-01 (ADR-09): comando de fallback para TUI/CLI — OPT-IN, desligado por
    // padrão, NUNCA em perfil com superfície Web. A decisão acontece só depois
    // de `loader.await()` (o `webApp`/`clientModules` pode montar depois do
    // `apply`). O handler consome a API PÚBLICA (`this.ask`/`this.list`): o
    // fallback nunca toca o núcleo direto. A config do bloco é ORDINÁRIA (mudá-la
    // exige remontar o plugin), por isso o snapshot inicial.
    this.fallback = installFallbackCommand({
      getCommands: () => getCommands(this.ctxOfPlugin),
      detectWebSurface: () => detectWebSurface(this.ctxOfPlugin),
      whenSettled: () => whenSettled(this.ctxOfPlugin),
      btw: {
        ask: (sessionId, question, options) => this.ask(sessionId, question, options),
        list: (sessionId) => this.list(sessionId),
      },
      logger: { warn: (line) => { logLine(this.ctxOfPlugin, line) } },
      effect: (body) => {
        const effect = (ctx as unknown as { readonly effect?: unknown }).effect
        if (typeof effect !== 'function') return undefined
        try {
          return (effect as (body: () => () => void, label?: string) => unknown)
            .call(ctx, body, 'dsh-btw: fallback command')
        } catch {
          return undefined
        }
      },
    }, initial.fallbackCommand)
    const effect = (ctx as unknown as { readonly effect?: unknown }).effect
    if (typeof effect === 'function') {
      try {
        ;(effect as (body: () => () => void, label?: string) => unknown).call(ctx, () => {
          // `agent/disposed` não é escopado: o listener recebe TODOS os agentes
          // e o store separa por `session.id` (precedente do tracker F1-04).
          const disposeDisposed = observeAgentDisposed(ctx, (payload) => {
            const sessionId = disposedSessionId(payload)
            if (sessionId !== undefined) store.dropSession(sessionId)
          }, (line) => { logLine(this.ctxOfPlugin, line) })
          return () => {
            disposeDisposed()
            this.api.dispose()
            if (promoter !== undefined) void promoter.dispose()
            void store.dispose()
          }
        }, 'dsh-btw: close remote api and thread store')
      } catch {
        /* fibra já descartada: o serviço não pode derrubar o boot */
      }
    }
  }

  /**
   * API Cordis do `/btw` para TUI/CLI (F4-01): mesmo gerador do núcleo, sem
   * transporte. NÃO é um método Remote. **Nunca lança** por falha esperada.
   * @param sessionId - sessão-pai viva.
   * @param question - pergunta lateral.
   * @param options - sinal do chamador, histórico do fio e correlação.
   * @returns o gerador de chunks (`accepted` primeiro).
   */
  ask(sessionId: string, question: string, options: BtwCordisAskOptions = {}): AsyncIterable<BtwChunk> {
    return this.core.ask(sessionId, question, {
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      clientRequestId: options.clientRequestId ?? newClientRequestId(),
      ...(options.sideHistory === undefined ? {} : { sideHistory: options.sideHistory }),
    })
  }

  /**
   * Trocas guardadas da sessão (cópia congelada do anel; F3-01).
   * @param sessionId - sessão-pai.
   * @returns as trocas da mais antiga para a mais nova (`[]` sem fio).
   */
  list(sessionId: string): readonly BtwExchange[] {
    return this.thread.list(sessionId)
  }

  /**
   * Descarta o fio da sessão e aborta as trocas em voo dela.
   * @param sessionId - sessão-pai.
   */
  clear(sessionId: string): void {
    // O `clear` do Remote (que também aborta os buffers) é síncrono por dentro;
    // engolimos a rejeição para preservar "nunca lança" em sessão inválida.
    void this.api.clear(sessionId).catch(() => {})
  }

  /**
   * Estado observável do serviço + `apiVersion`/`fallbackCommand` (F4-01).
   * Sem `sessionId`: `busy` = `false` e `promotion` = `'unavailable'`.
   * @param sessionId - sessão-pai (opcional).
   * @returns o `BtwApiStatus` (síncrono; nunca lança).
   */
  status(sessionId?: string): BtwApiStatus {
    const config = this.core.config
    const fallbackState = this.fallback.state()
    // F4-02: aditivo; um seam de núcleo anterior à tarefa apenas o omite.
    const providerPolicy = this.core.providerPolicy?.()
    return {
      enabled: config.enabled,
      compat: this.core.compat,
      busy: sessionId === undefined ? false : this.core.isBusy(sessionId),
      persistence: this.thread.effectiveMode(),
      promotion: sessionId === undefined
        ? 'unavailable'
        : this.promotePort?.availability?.(sessionId) ?? (this.promotePort === undefined ? 'unavailable' : 'available'),
      history: { max: config.history?.maxExchanges ?? DEFAULT_BTW_CONFIG.history.maxExchanges },
      promotionDelivery: config.promotion?.delivery ?? DEFAULT_BTW_CONFIG.promotion.delivery,
      ...providerPolicy === undefined ? {} : { providerPolicy },
      apiVersion: 1,
      fallbackCommand: fallbackState.registered
        ? { registered: true }
        : { registered: false, ...(fallbackState.reason === undefined ? {} : { reason: fallbackState.reason }) },
    }
  }

  /**
   * Promoção `f` (F3-04): delega ao MESMO caminho interno do Remote.
   * Rejeita com `Error & { code: BtwErrorCode }` (ex.: `btw/disabled`).
   * @param sessionId - sessão-pai viva.
   * @param exchangeId - troca da sessão.
   * @param options - reservado; `signal` não cancela a promoção (Q13/ADR-10).
   * @returns `{ childId, name }` do subagente criado.
   */
  promote(
    sessionId: string,
    exchangeId: string,
    options: { readonly signal?: AbortSignal } = {},
  ): Promise<BtwPromoteReceipt> {
    void options.signal
    return this.api.promote(sessionId, exchangeId)
  }

  /** Abre a troca em segundo plano e devolve o ACK (transporte `(b)`). */
  @Remote
  start(sessionId: string, request: BtwAskRequest): Promise<BtwStartResult> {
    return this.api.start(sessionId, request)
  }

  /** Stream retomável: baseline do buffer + chunks ao vivo. */
  @Remote({ mode: 'stream' })
  watch(sessionId: string, exchangeId: string, signal: AbortSignal): AsyncIterable<BtwChunk> {
    return this.api.watch(sessionId, exchangeId, signal)
  }

  /** Aborta a troca e libera o buffer (`false` se não existia). */
  @Remote
  cancel(sessionId: string, exchangeId: string): Promise<boolean> {
    return this.api.cancel(sessionId, exchangeId)
  }

  /**
   * Trocas guardadas da sessão (fio da F3-01) — nome de FIO `list`.
   * O nome TS difere do de fio porque `list` é a API pública síncrona (F4-01).
   */
  @Remote('list')
  remoteList(sessionId: string): Promise<BtwExchange[]> {
    return this.api.list(sessionId)
  }

  /** Descarta o fio da sessão — nome de fio `clear` (API pública síncrona). */
  @Remote('clear')
  remoteClear(sessionId: string): Promise<void> {
    return this.api.clear(sessionId)
  }

  /**
   * Estado observável do serviço no FIO (`BtwStatus` sem os campos públicos)
   * — nome de fio `status`.
   */
  @Remote('status')
  remoteStatus(sessionId: string): Promise<BtwStatus> {
    return this.api.status(sessionId)
  }

  /** Promoção `f` pelo fio — nome de fio `promote` (API pública homônima). */
  @Remote('promote')
  remotePromote(sessionId: string, exchangeId: string): Promise<BtwPromoteReceipt> {
    return this.api.promote(sessionId, exchangeId)
  }
}

export default BtwSidecarService
