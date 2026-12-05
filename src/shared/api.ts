/**
 * API PÚBLICA do `/btw` para consumidores sem a UI Web/Desktop (TUI, CLI,
 * harnesses headless) — ROADMAP F4-01, §5.3, N1, ADR-09.
 *
 * O consumidor recomendado fala com o serviço Cordis `ctx.btw` (uma
 * {@link BtwApi}) e consome o MESMO gerador de chunks do Remote, sem transporte
 * e **sem** gravar nada no log da sessão-pai (R2): quem grava
 * `command/run`/`command/done` é o fallback opt-in (`fallbackCommand.enabled`),
 * nunca este caminho.
 *
 * Regras deste módulo (ADR-11, G5):
 * - **nenhum import do DSH** e nenhum valor em runtime: só `import type` dos
 *   contratos de fio (`wire.ts`, JSON-only). Ele é compilado pelo `typecheck`
 *   do Host E pelo programa `src/shared` (neutro), inclusive sem o checkout;
 * - **estabilidade**: os tipos são a superfície pública. **Adicionar** campo a
 *   `BtwChunk`/`BtwStatus`/`BtwApiStatus` é compatível; **remover/renomear** um
 *   campo ou método exige `apiVersion` novo e nota no CHANGELOG. O consumidor
 *   nunca deve usar `switch` exaustivo sobre `chunk.kind` (o fio é
 *   extensível — trate o desconhecido em `default`);
 * - a forma do FIO (`BtwStatus`, `BtwChunk`, `BtwExchange`) NÃO muda aqui: o
 *   `status()` público é o do fio + `apiVersion`/`fallbackCommand`, então os
 *   artefatos Typert do Remote não ganham campos.
 */

import type { BtwChunk, BtwErrorCode, BtwExchange, BtwPromoteReceipt, BtwStatus } from './wire.ts'

/** Reexport do código de erro estável, para o consumidor tipar falhas. */
export type { BtwErrorCode }

/** Opções de uma pergunta lateral feita pelo serviço público. */
export interface BtwAskOptions {
  /**
   * Sinal do CHAMADOR (TUI/CLI): aborta a tentativa em curso e termina o
   * stream com o chunk terminal `error` `btw/aborted` (ou com
   * `btw/provider` quando o *watchdog* venceu). Nunca lança por abortar.
   */
  readonly signal?: AbortSignal
  /**
   * Trocas anteriores do MESMO fio, da mais antiga para a mais nova (R7).
   *
   * - **indefinido** (padrão): o STORE interno é dono do fio — as trocas
   *   anteriores entram no sufixo e a troca concluída é gravada no anel
   *   interno (`history.maxExchanges`), exatamente como no Remote;
   * - **definido**: o CHAMADOR é dono do fio — a lista entra no sufixo
   *   (limitada a `history.maxExchanges`) e a troca concluída **não** vai ao
   *   anel interno (um `[]` explícito significa "sem histórico").
   */
  readonly sideHistory?: readonly BtwExchange[]
  /**
   * Correlação só de log (nunca entra no pedido). Padrão: um id gerado com
   * `crypto.getRandomValues` no Host (nunca `crypto.randomUUID` — RC-38/N6).
   */
  readonly clientRequestId?: string
}

/** Por que o comando de fallback NÃO foi registrado (estado observável). */
export type FallbackCommandReason =
  /** `fallbackCommand.enabled: false` (o padrão): nenhum registro foi tentado. */
  | 'disabled'
  /** A árvore de plugins ainda não assentou (`loader.await()` pendente). */
  | 'pending-settle'
  /** O perfil não monta `ctx.commands` (ex.: perfil sem o serviço de comandos). */
  | 'commands-unavailable'
  /** O perfil tem superfície Web (`webApp`/`clientModules`): o fallback é ignorado. */
  | 'web-surface'
  /** Outro plugin já registrou um comando com o mesmo nome: degradação segura. */
  | 'name-conflict'

/**
 * Estado do serviço visto pela API pública: o `status` do FIO + os campos que
 * só existem no lado Host (nunca serializados no Remote).
 */
export interface BtwApiStatus extends BtwStatus {
  /**
   * Versão da API pública (não do fio). `1` é a primeira: campos novos são
   * compatíveis; remoção/renomeação exige `apiVersion` novo.
   */
  readonly apiVersion: 1
  /**
   * Estado do comando de fallback opt-in (`fallbackCommand.enabled`).
   *
   * `registered: true` ⇒ o comando Host existe em `ctx.commands` (grava
   * `command/run`/`command/done` no log — R2 violado por design). Caso
   * contrário, `reason` explica por que ele NÃO existe.
   */
  readonly fallbackCommand: {
    readonly registered: boolean
    readonly reason?: FallbackCommandReason
  }
}

/**
 * Superfície consumível por TUI/CLI/harness headless, disponível como serviço
 * Cordis `ctx.btw` (ROADMAP §5.3; N1; ADR-09).
 *
 * ```ts
 * // plugin de TUI/CLI:
 * export const inject = ['btw']
 * for await (const chunk of ctx.btw.ask(sessionId, question, { signal })) { … }
 * ```
 *
 * Semântica comum aos métodos: `sessionId` é a sessão-pai VIVA (o Host recusa
 * com `btw/invalid-request` quando ela não existe). O caminho recomendado para
 * perguntas laterais é {@link BtwApi.ask} — nunca `ctx.commands`.
 */
export interface BtwApi {
  /**
   * Faz UMA pergunta lateral sobre a sessão-pai e devolve o stream de chunks
   * (`accepted` primeiro, salvo recusa). O corpo só roda no 1.º `next()`.
   *
   * **Nunca lança por falha esperada**: toda falha vira o ÚNICO chunk terminal
   * `{ kind: 'error', code, message, retryable }` e o iterador termina. O
   * consumidor deve parar no chunk terminal (`done`/`error`).
   * @param sessionId - sessão-pai viva (`ctx.agents`).
   * @param question - pergunta em texto (validada por `limits.maxQuestionChars`).
   * @param options - sinal do chamador, histórico do fio e correlação (ver {@link BtwAskOptions}).
   * @returns o gerador de chunks do MESMO núcleo que serve o Remote.
   */
  ask(sessionId: string, question: string, options?: BtwAskOptions): AsyncIterable<BtwChunk>

  /**
   * Trocas guardadas da sessão, da mais antiga para a mais nova.
   *
   * Síncrono e sem efeitos (é a porta da F2-01 sobre o anel da F3-01): devolve
   * uma cópia CONGELADA; `[]` para sessão sem fio, modo `none` ou antes da
   * hidratação da persistência. **Nunca lança** por sessão desconhecida.
   * @param sessionId - sessão-pai.
   */
  list(sessionId: string): readonly BtwExchange[]

  /**
   * Descarta o fio da sessão e aborta as trocas em voo dela (epoch do store).
   *
   * Síncrono na prática (o store é limpo antes do retorno) e **nunca lança**
   * por sessão desconhecida. Um `ask()` em voo não ressuscita a troca depois
   * do `clear`.
   * @param sessionId - sessão-pai.
   */
  clear(sessionId: string): void

  /**
   * Promove a troca a subagente fork (promoção `f`, ADR-10/F3-04).
   *
   * Rejeita com `Error & { code: BtwErrorCode }` (ex.: `btw/disabled` em
   * perfil sem promotor, `btw/invalid-request` para troca/sessão inválidas) —
   * **nunca** com um erro cru. Quando a porta da promoção não está ligada
   * (perfil sem `subagents`/F3-04), rejeita com `btw/disabled`.
   * @param sessionId - sessão-pai viva.
   * @param exchangeId - id de uma troca DESTA sessão.
   * @param options - reservado; `signal` NÃO cancela a promoção (o
   *   subagente tem `AbortController` próprio — Q13/ADR-10).
   */
  promote(
    sessionId: string,
    exchangeId: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<BtwPromoteReceipt>

  /**
   * Estado observável do serviço (síncrono).
   *
   * Devolve o `BtwStatus` do fio + `apiVersion`/`fallbackCommand`. Sem
   * `sessionId`, `busy` é `false` e `promotion` é `'unavailable'` (o estado é
   * por sessão). **Nunca lança**.
   * @param sessionId - sessão-pai (opcional).
   */
  status(sessionId?: string): BtwApiStatus
}

/** Reexport do recibo da promoção e dos contratos de fio usados na API. */
export type { BtwChunk, BtwExchange, BtwPromoteReceipt, BtwStatus }
