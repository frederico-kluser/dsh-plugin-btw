/**
 * Rastreador de atividade **em curso** do pai e resumo factual do passo aberto
 * (ROADMAP F1-04; ADR-08; requisitos R5/A3) — a parte "resumo" do turno aberto.
 *
 * Quando o `/btw` é perguntado no meio de um turno, o corte balanceado (F1-02)
 * remove do prefixo o `assistant` aberto e os resultados parciais. Este módulo
 * devolve, **só para o sufixo** do pedido lateral (G6), o que o pai está fazendo
 * agora: as ferramentas ainda sem resultado (nome + argumentos ≤ 400 chars,
 * com segredos óbvios redigidos), o texto parcial que o assistente já emitiu e
 * as flags `turnOpen`/`stepOpen`.
 *
 * Fontes (todas leituras, nenhuma escrita — R2/G7):
 * - `agent/assistant-stream` — única fonte do texto parcial do assistente em
 *   curso (fica só em memória; não está na sessão). Roda no *hot path* do
 *   stream: o ingest é **O(tamanho do delta)** por frame, sem regex, sem rede,
 *   sem FS e sem timers, e nada aqui lança.
 * - `session/event` — observador pós-commit: `turn/start|end`,
 *   `step/start|end`, `tool/call` (gravado só quando a chamada **começa** a
 *   executar) e `tool/result`. Os nomes/argumentos de TODAS as chamadas do
 *   passo vêm do `assistant` do `tail`; o `tool/call` serve só para distinguir
 *   `running` de `queued`.
 * - `agent/disposed` — limpa o estado da sessão.
 *
 * Isolamento: todo o acesso a eventos/serviços do DSH passa pelo
 * `src/host/dsh-compat.ts` (ADR-11, N3/G5) — este arquivo só importa **tipos**
 * do DSH e usa os observadores da F1-01.
 *
 * Memória: no máximo {@link DEFAULT_INFLIGHT_LIMITS.maxSessions} sessões (LRU por
 * contador de acesso, nunca por relógio), anel de texto ≤ 2×`maxPartialChars`,
 * `started` ≤ `maxStartedCalls`; o tracker guarda só strings copiadas (nunca o
 * `payload`/`frame` do DSH) e `agent/disposed`/`turn/end` limpam a sessão.
 *
 * `redactSecrets` é heurística de **mitigação**, não DLP: cobre formatos e
 * rótulos conhecidos (ver a TSDoc da função), mas não encontra segredo sem
 * rótulo, formato desconhecido ou partido pelo teto de caracteres — esses
 * limites estão documentados e são aceitos pelo ROADMAP.
 */

import type { Message } from '@deepseek-ai/dsh-llm'
import {
  observeAgentDisposed,
  observeAssistantStream,
  observeSessionEvents,
  type Disposer,
} from './dsh-compat.ts'

/** Limites de memória/comportamento do tracker e do resumo (todos em chars ou ms). */
export interface InflightLimits {
  /** Sessões simultâneas com estado (despejo LRU por contador de acesso). */
  readonly maxSessions: number
  /** Teto do texto parcial devolvido por `summarize` (o anel guarda até 2×). */
  readonly maxPartialChars: number
  /** Teto do `argsPreview` de cada chamada pendente (Apêndice E.1). */
  readonly maxArgsPreviewChars: number
  /** Chamadas pendentes listadas; o excedente vira `pendingOverflow`. */
  readonly maxPendingCalls: number
  /** Ids de `tool/call` começados, por sessão (descarta os mais antigos primeiro). */
  readonly maxStartedCalls: number
  /** Stream sem frame por mais que isto é considerado *stale* e ignorado. */
  readonly staleAfterMs: number
}

/**
 * Padrões do tracker (ROADMAP F1-04): 64 sessões · 1.200 chars de texto
 * parcial · 400 chars de `argsPreview` · 8 chamadas listadas · 64 chamadas
 * começadas · 300.000 ms (= *idle timeout* do adaptador).
 */
export const DEFAULT_INFLIGHT_LIMITS: InflightLimits = Object.freeze({
  maxSessions: 64,
  maxPartialChars: 1200,
  maxArgsPreviewChars: 400,
  maxPendingCalls: 8,
  maxStartedCalls: 64,
  staleAfterMs: 300_000,
})

/** Estado de uma chamada sem resultado (só o tracker distingue as três formas). */
export type PendingState = 'running' | 'queued' | 'unknown'

/** Uma chamada de ferramenta ainda sem resultado no `tail` (formato do Apêndice E.1). */
export interface PendingCallSummary {
  /** Id emitido pelo modelo (`ToolCallBlock.id` como string). */
  readonly id: string
  /** Nome da ferramenta pedida (ex.: `bash`). */
  readonly name: string
  /** Argumentos crus em UMA linha, redigidos e ≤ `maxArgsPreviewChars`. */
  readonly argsPreview: string
  /** `running` (já começou), `queued` (na fila) ou `unknown` (tracker sem dados). */
  readonly state: PendingState
}

/**
 * Flags autoritativas de turno/passo abertos — normalmente de
 * `getTurnBoundary` (F1-01), que tem precedência sobre o tracker no `summarize`.
 */
export interface BoundaryFlags {
  /** `true` quando há turno aberto no pai. */
  readonly turnOpen: boolean
  /** `true` quando há passo aberto no pai. */
  readonly stepOpen: boolean
}

/**
 * Resumo factual do passo aberto devolvido por `summarize` (R5, Apêndice E.1).
 * Estruturalmente atribuível ao `FramingInflight` de `src/host/framing.ts`
 * (F1-03) — os campos extras (`answeredCalls`, `partialTruncated`, `empty`)
 * ficam fora do framing.
 */
export interface InflightSummary {
  /** Turno aberto (boundary > tracker > derivado do `tail`). */
  readonly turnOpen: boolean
  /** Passo aberto; com `false`, `pendingCalls`/`partialText` ficam vazios. */
  readonly stepOpen: boolean
  /** Chamadas sem resultado do ÚLTIMO `assistant` do `tail`, na ordem do modelo. */
  readonly pendingCalls: readonly PendingCallSummary[]
  /** Chamadas pendentes omitidas além de `maxPendingCalls`. */
  readonly pendingOverflow: number
  /** Quantas chamadas do último `assistant` já têm `tool` no `tail`. */
  readonly answeredCalls: number
  /** Texto parcial redigido e limitado a `maxPartialChars` (últimos chars). */
  readonly partialText: string
  /** `true` quando o texto parcial foi cortado/redigido a partir de estado incompleto. */
  readonly partialTruncated: boolean
  /** `true` quando não há NADA a dizer: sem pendências e sem texto parcial. */
  readonly empty: boolean
}

/** Cópia imutável do estado de UMA sessão no tracker. */
export interface InflightSnapshot {
  /** Turno aberto segundo os eventos de sessão observados. */
  readonly turnOpen: boolean
  /** Passo aberto segundo os eventos de sessão observados. */
  readonly stepOpen: boolean
  /** `true` depois de ver um `step/start` (distingue `queued` de `unknown`). */
  readonly stepObserved: boolean
  /** Stream vivo do assistente; ausente quando não há stream ou ele está *stale*. */
  readonly stream?:
    | {
      /** Id da tentativa corrente do DSH. */
      readonly attemptId: string
      /** Texto parcial acumulado (só `text-delta`; raciocínio fica de fora). */
      readonly text: string
      /** `text.length` (≤ 2×`maxPartialChars`). */
      readonly bufferChars: number
      /** `true` quando o começo do texto foi descartado pelo teto do anel. */
      readonly truncatedHead: boolean
      /** `true` quando o stream foi adotado sem `start`/com `attemptId` novo. */
      readonly incomplete: boolean
      /** Instante (do `clock` injetado) do último frame `chunk`/`start`. */
      readonly at: number
    }
  /** Chamadas que já começaram a executar (`tool/call` sem `tool/result` ainda). */
  readonly started: ReadonlyMap<string, { readonly name: string; readonly at: number }>
}

// ────────────────────────────────────────────────────────────────────────────
// Helpers de introspecção — nunca lançam em valores hostis.
// ────────────────────────────────────────────────────────────────────────────

type AnyRecord = Record<string, unknown>

/** `true` para objeto não-nulo (arrays inclusive). */
function isRecord(value: unknown): value is AnyRecord {
  return typeof value === 'object' && value !== null
}

/** Lê uma propriedade com `try/catch` (acessores hostis não podem lançar). */
function readMember(value: unknown, name: string): unknown {
  if (!isRecord(value)) return undefined
  try {
    return value[name]
  } catch {
    return undefined
  }
}

/** Extrai uma mensagem legível de qualquer `unknown`. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message === '' ? error.name : error.message
  if (typeof error === 'string') return error
  try {
    return String(error)
  } catch {
    return 'unknown error'
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Redação de segredos (só no resumo, nunca no hot path do stream).
// ────────────────────────────────────────────────────────────────────────────

/** Marcador de texto parcial cortado no INÍCIO (mantém os ÚLTIMOS chars). */
const TRUNCATED_PREFIX = '[truncated]…'

/** Marcador de argumentos cortados no FIM (mantém os PRIMEIROS chars). */
const TRUNCATED_SUFFIX = '…[truncated]'

/**
 * Regras de redação, na ordem em que são aplicadas. Cada `pattern` casa o
 * SEGREDO e o `replacement` preserva a chave/rótulo quando o padrão o captura.
 * São globais e usados só com `String.prototype.replace` (que zera o
 * `lastIndex`), então não há estado compartilhado entre chamadas.
 */
const SECRET_RULES: readonly { readonly pattern: RegExp; readonly replacement: string }[] = Object.freeze([
  // 1. Bloco PEM de chave privada (cabeçalho + corpo + rodapé).
  Object.freeze({
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[redacted:private-key]',
  }),
  // 2. Esquema Bearer (o valor é removido; o rótulo "Bearer" fica).
  Object.freeze({
    pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi,
    replacement: 'Bearer [redacted]',
  }),
  // 3. Pares chave/valor rotulados: JSON, --flag=valor, cabeçalho, Basic/Bearer/…
  Object.freeze({
    pattern: /\b(authorization|x-api-key|api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password|passwd|client[_-]?secret)("?\s*[:=]\s*"?(?:(?:Basic|Bearer|Token|Digest)\s+)?)(?!\[redacted)(?!Basic\b|Bearer\b|Token\b|Digest\b)([^"'\s,;&)\]}]+)/gi,
    replacement: '$1$2[redacted]',
  }),
  // 4. Query string com nomes sensíveis (?token=, &key=, access_token=, …).
  Object.freeze({
    pattern: /([?&])((?:token|key|access_token|api_key|secret|password|sig)=)[^&\s"']+/gi,
    replacement: '$1$2[redacted]',
  }),
  // 5. Formatos de chave/credencial conhecidos (sem rótulo).
  Object.freeze({ pattern: /\bsk-[A-Za-z0-9_-]{16,}/g, replacement: '[redacted:api-key]' }),
  Object.freeze({ pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, replacement: '[redacted:github-token]' }),
  Object.freeze({ pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}/g, replacement: '[redacted:github-token]' }),
  Object.freeze({ pattern: /\bAKIA[0-9A-Z]{16}\b/g, replacement: '[redacted:aws-key]' }),
  Object.freeze({ pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g, replacement: '[redacted:slack-token]' }),
  Object.freeze({ pattern: /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, replacement: '[redacted:jwt]' }),
])

/**
 * Redige segredos **óbvios** de um texto (heurística, NÃO é DLP).
 *
 * Cobre: blocos PEM de chave privada; `Bearer <token≥8>`; pares rotulados
 * `authorization|x-api-key|api_key|access_token|auth_token|token|secret|password|
 * passwd|client_secret` seguidos de `:` ou `=` (JSON, `--flag=valor`, cabeçalho,
 * valor opcionalmente citado e precedido de `Basic|Bearer|Token|Digest`); query
 * `?token=`, `&key=`, `access_token=`, `api_key=`, `secret=`, `password=`,
 * `sig=`; e os formatos `sk-…(≥16)`, `ghp_/gho_/ghu_/ghs_/ghr_…(≥20)`,
 * `github_pat_…`, `AKIA…(16)`, `xox[baprs]-…` e JWT `eyJ….….…`. O VALOR é
 * substituído por `[redacted]`/`[redacted:tipo]` preservando a chave e as aspas.
 *
 * Texto sem segredo sai **idêntico** (`skiing`, `reset password flow`,
 * `ask-me-anything`, `const key = obj.key`) e a função é **idempotente**.
 *
 * **Limites:** sobre-redação é possível e aceitável (ex.: `const token = parse(x)`
 * perde o lado direito); NÃO encontra segredo sem rótulo em formato desconhecido,
 * nem segredo partido entre o histórico e o que o resumo adiciona, nem segredo
 * cortado pelo teto de chars antes de a regra casar. É mitigação de vazamento no
 * sufixo/log, não uma barreira de segurança.
 *
 * @param text - texto de args ou de resposta parcial (o histórico NÃO passa aqui).
 * @returns o mesmo texto com os segredos reconhecidos substituídos.
 */
export function redactSecrets(text: string): string {
  if (typeof text !== 'string' || text === '') return typeof text === 'string' ? text : ''
  let redacted = text
  for (const rule of SECRET_RULES) redacted = redacted.replace(rule.pattern, rule.replacement)
  return redacted
}

// ────────────────────────────────────────────────────────────────────────────
// Corte de texto UTF-16-safe (sem deixar substituto solitário).
// ────────────────────────────────────────────────────────────────────────────

/** `true` para o code unit de uma metade ALTA de par substituto. */
function isHighSurrogate(code: number): boolean {
  return code >= 0xD800 && code <= 0xDBFF
}

/** `true` para o code unit de uma metade BAIXA de par substituto. */
function isLowSurrogate(code: number): boolean {
  return code >= 0xDC00 && code <= 0xDFFF
}

/** Remove um substituto solitário no FIM do texto (corte/stream abandonado no meio de um par). */
function trimLoneTrailingSurrogate(text: string): string {
  let end = text.length
  while (end > 0) {
    const last = text.charCodeAt(end - 1)
    if (isLowSurrogate(last)) {
      if (end >= 2 && isHighSurrogate(text.charCodeAt(end - 2))) return text.slice(0, end)
      end -= 1
      continue
    }
    if (isHighSurrogate(last)) {
      end -= 1
      continue
    }
    return text.slice(0, end)
  }
  return ''
}

/** Últimos `max` chars de `text`, sem começar num substituto baixo solitário. */
function tailSlice(text: string, max: number): string {
  if (max <= 0) return ''
  let slice = text.slice(-max)
  if (slice.length > 0 && isLowSurrogate(slice.charCodeAt(0))) slice = slice.slice(1)
  return trimLoneTrailingSurrogate(slice)
}

/** Primeiros `max` chars de `text`, sem terminar num substituto alto solitário. */
function headSlice(text: string, max: number): string {
  if (max <= 0) return ''
  const slice = text.slice(0, max)
  if (slice.length === 0) return slice
  const last = slice.charCodeAt(slice.length - 1)
  if (isHighSurrogate(last)) return slice.slice(0, -1)
  return slice
}

/** Corta `text` mantendo os ÚLTIMOS chars, prefixando o marcador quando corta. */
function clipTail(text: string, max: number): { readonly text: string; readonly cut: boolean } {
  if (text.length <= max) return { text: trimLoneTrailingSurrogate(text), cut: false }
  if (max <= TRUNCATED_PREFIX.length) return { text: tailSlice(text, max), cut: true }
  const kept = tailSlice(text, max - TRUNCATED_PREFIX.length)
  return { text: `${TRUNCATED_PREFIX}${kept}`, cut: true }
}

/** Achata espaços (`\s+` → `' '`) e apara as pontas — sempre UMA linha. */
function flattenLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * Prévia de argumentos de ferramenta em UMA linha, redigida e ≤ `max` chars.
 *
 * Achata qualquer espaço/quebra (`\s+` → `' '`), aplica {@link redactSecrets} e,
 * quando corta, termina em `…[truncated]` (marcador do Apêndice E.1 **incluído**
 * no teto). O corte preserva os PRIMEIROS chars e nunca deixa substituto UTF-16
 * solitário.
 *
 * @param raw - argumentos crus (`ToolCallBlock.arguments`), como o modelo produziu.
 * @param max - teto em chars (padrão 400).
 * @returns uma linha redigida com no máximo `max` chars.
 */
export function previewArguments(raw: string, max: number = DEFAULT_INFLIGHT_LIMITS.maxArgsPreviewChars): string {
  const text = typeof raw === 'string' ? raw : ''
  const flat = redactSecrets(flattenLine(text))
  const limit = normalizeLimit(max, DEFAULT_INFLIGHT_LIMITS.maxArgsPreviewChars, 1)
  if (flat.length <= limit) return flat
  if (limit <= TRUNCATED_SUFFIX.length) return headSlice(flat, limit)
  return `${headSlice(flat, limit - TRUNCATED_SUFFIX.length)}${TRUNCATED_SUFFIX}`
}

// ────────────────────────────────────────────────────────────────────────────
// Normalização de limites.
// ────────────────────────────────────────────────────────────────────────────

/** Normaliza UM limite: número finito, inteiro e ≥ `minimum`; senão, o padrão. */
function normalizeLimit(value: unknown, fallback: number, minimum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const rounded = Math.floor(value)
  return rounded < minimum ? minimum : rounded
}

/**
 * Mescla limites parciais sobre {@link DEFAULT_INFLIGHT_LIMITS} (nada lança:
 * valor inválido cai no padrão; mínimo `1` para os tetos de quantidade e `0`
 * para os de comprimento/tempo).
 */
function resolveLimits(partial: Partial<InflightLimits> | undefined): InflightLimits {
  const source: unknown = partial
  return {
    maxSessions: normalizeLimit(readMember(source, 'maxSessions'), DEFAULT_INFLIGHT_LIMITS.maxSessions, 1),
    maxPartialChars: normalizeLimit(readMember(source, 'maxPartialChars'), DEFAULT_INFLIGHT_LIMITS.maxPartialChars, 0),
    maxArgsPreviewChars: normalizeLimit(
      readMember(source, 'maxArgsPreviewChars'),
      DEFAULT_INFLIGHT_LIMITS.maxArgsPreviewChars,
      0,
    ),
    maxPendingCalls: normalizeLimit(readMember(source, 'maxPendingCalls'), DEFAULT_INFLIGHT_LIMITS.maxPendingCalls, 1),
    maxStartedCalls: normalizeLimit(readMember(source, 'maxStartedCalls'), DEFAULT_INFLIGHT_LIMITS.maxStartedCalls, 1),
    staleAfterMs: normalizeLimit(readMember(source, 'staleAfterMs'), DEFAULT_INFLIGHT_LIMITS.staleAfterMs, 0),
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Estado interno do tracker (só strings copiadas — nunca o payload do DSH).
// ────────────────────────────────────────────────────────────────────────────

/** Texto parcial em curso de uma tentativa do assistente. */
interface StreamState {
  attemptId: string
  text: string
  truncatedHead: boolean
  incomplete: boolean
  at: number
}

/** Chamada que o `tool/call` diz estar executando. */
interface StartedCall {
  name: string
  at: number
}

/** Estado de uma sessão (LRU por `lastAccess`, um contador monotônico). */
interface SessionState {
  turnOpen: boolean
  stepOpen: boolean
  stepObserved: boolean
  stream: StreamState | undefined
  started: Map<string, StartedCall>
  lastAccess: number
}

/**
 * Acumula UM `text-delta` no anel: `text += delta` e, quando passa de
 * 2×`maxPartialChars`, mantém só os ÚLTIMOS `maxPartialChars` e marca
 * `truncatedHead`. O custo é O(tamanho do delta) no caso comum.
 */
function appendDelta(stream: StreamState, delta: string, maxPartialChars: number): void {
  stream.text += delta
  if (maxPartialChars <= 0) {
    stream.text = ''
    stream.truncatedHead = true
    return
  }
  if (stream.text.length > 2 * maxPartialChars) {
    stream.text = tailSlice(stream.text, maxPartialChars)
    stream.truncatedHead = true
  }
}

/**
 * Rastreador de atividade em curso do pai, por sessão.
 *
 * Recebe os três observadores do DSH pelas funções `handle*` (os `handler`s de
 * {@link attachInflightTracker}), guarda apenas strings copiadas e expõe
 * {@link InflightTracker.snapshot} (cópia para inspeção/teste) e
 * {@link InflightTracker.summarize} (o resumo factual do sufixo).
 *
 * **Nunca lança** em nenhum método público: os `handle*` rodam no *hot path*
 * do stream/`session.append` (uma exceção viraria aviso por frame no DSH). O
 * `clock` é injetável para testes determinísticos; nenhum timer é criado.
 */
export class InflightTracker {
  readonly #limits: InflightLimits
  readonly #clock: () => number
  readonly #sessions = new Map<string, SessionState>()
  #access = 0

  /**
   * @param options - `limits` parciais (normalizados sobre os padrões) e
   *   `clock` (`() => number`; padrão `Date.now`).
   */
  constructor(options: { limits?: Partial<InflightLimits>; clock?: () => number } = {}) {
    this.#limits = resolveLimits(options.limits)
    this.#clock = typeof options.clock === 'function' ? options.clock : Date.now
  }

  /**
   * Consome um payload de `agent/assistant-stream` (`{ agent, frame }`).
   * `start` abre stream e flags; `chunk` só acrescenta `text-delta` ao anel
   * (raciocínio/tool-call/uso/finish são ignorados) e atualiza `at`; `end`
   * descarta o stream. Payload/frame malformado é ignorado sem criar estado.
   * NUNCA lança.
   * @param payload - payload intacto do evento Cordis.
   */
  handleAssistantStream(payload: unknown): void {
    try {
      this.#onFrame(payload)
    } catch {
      /* hot path do stream: nada pode escapar */
    }
  }

  /**
   * Consome `(session, event)` de `session/event` (pós-commit): flags de
   * turno/passo, `started` (`tool/call`/`tool/result`) e descarte do stream em
   * `assistant/message`/`assistant/attempt`. Payload malformado é ignorado.
   * NUNCA lança.
   * @param session - sessão do DSH (só `session.id` é lido).
   * @param event - evento de sessão intacto.
   */
  handleSessionEvent(session: unknown, event: unknown): void {
    try {
      this.#onSessionEvent(session, event)
    } catch {
      /* feed pós-commit: nada pode escapar */
    }
  }

  /**
   * Consome `(payload: { agent })` de `agent/disposed` e apaga o estado da
   * sessão do agente descartado. NUNCA lança.
   * @param payload - payload intacto do evento Cordis.
   */
  handleAgentDisposed(payload: unknown): void {
    try {
      this.#onDisposed(payload)
    } catch {
      /* lifecycle: nada pode escapar */
    }
  }

  /**
   * Cópia imutável do estado de uma sessão (sem referências vivas). O stream
   * *stale* (mais de `staleAfterMs` sem frame) vem AUSENTE; tocar a sessão
   * conta como acesso para o LRU.
   * @param sessionId - id da sessão do pai.
   * @returns o snapshot, ou `undefined` quando não há estado/`sessionId` inválido.
   */
  snapshot(sessionId: string): InflightSnapshot | undefined {
    try {
      return this.#readSnapshot(sessionId, this.#clock())
    } catch {
      return undefined
    }
  }

  /**
   * Resumo factual do passo aberto — forma de instância de {@link summarize}
   * (usa este tracker e o `clock` dele).
   * @param session - sessão do pai (só `id` é lido).
   * @param tail - `balancedPrefix(messages).tail` (o descartado: assistant aberto + resultados parciais).
   * @param boundary - flags autoritativas (`getTurnBoundary`); precedem o tracker.
   * @returns o resumo para o sufixo do pedido lateral.
   */
  summarize(
    session: { readonly id: string },
    tail: readonly Message[],
    boundary?: BoundaryFlags,
  ): InflightSummary {
    return summarize(session, tail, { tracker: this, boundary })
  }

  /**
   * Apaga o estado de uma sessão (ou de todas, sem argumento). Idempotente;
   * nunca lança.
   * @param sessionId - sessão a esquecer; omitida ⇒ limpa todas.
   */
  clear(sessionId?: string): void {
    try {
      if (typeof sessionId === 'string') this.#sessions.delete(sessionId)
      else this.#sessions.clear()
    } catch {
      /* limpeza nunca lança */
    }
  }

  /** Quantidade de sessões com estado (≤ `maxSessions`). */
  get size(): number {
    return this.#sessions.size
  }

  // ── internos ─────────────────────────────────────────────────────────────

  /** Toca (LRU por contador) a sessão, criando o estado se ainda não existir. */
  #touch(sessionId: string): SessionState {
    const existing = this.#sessions.get(sessionId)
    if (existing !== undefined) {
      existing.lastAccess = ++this.#access
      return existing
    }
    const created: SessionState = {
      turnOpen: false,
      stepOpen: false,
      stepObserved: false,
      stream: undefined,
      started: new Map<string, StartedCall>(),
      lastAccess: ++this.#access,
    }
    this.#sessions.set(sessionId, created)
    while (this.#sessions.size > this.#limits.maxSessions) this.#evictLeastRecent()
    return created
  }

  /** Despeja a sessão com menor `lastAccess` (LRU por acesso, não por relógio). */
  #evictLeastRecent(): void {
    let victim: string | undefined
    let oldest = Number.POSITIVE_INFINITY
    for (const [sessionId, state] of this.#sessions) {
      if (state.lastAccess < oldest) {
        oldest = state.lastAccess
        victim = sessionId
      }
    }
    if (victim !== undefined) this.#sessions.delete(victim)
  }

  /** Implementação sem try/catch de `handleAssistantStream`. */
  #onFrame(payload: unknown): void {
    if (!isRecord(payload)) return
    const agent = readMember(payload, 'agent')
    const session = readMember(agent, 'session')
    const sessionId = readMember(session, 'id')
    if (typeof sessionId !== 'string' || sessionId === '') return
    const frame = readMember(payload, 'frame')
    if (!isRecord(frame)) return
    const type = readMember(frame, 'type')
    if (type === 'start') {
      const attemptId = readMember(frame, 'attemptId')
      if (typeof attemptId !== 'string') return
      const state = this.#touch(sessionId)
      const now = this.#clock()
      state.stream = { attemptId, text: '', truncatedHead: false, incomplete: false, at: now }
      state.turnOpen = true
      state.stepOpen = true
      state.stepObserved = true
      return
    }
    if (type === 'chunk') {
      const attemptId = readMember(frame, 'attemptId')
      if (typeof attemptId !== 'string') return
      const chunk = readMember(frame, 'chunk')
      if (!isRecord(chunk)) return
      const state = this.#touch(sessionId)
      const now = this.#clock()
      let stream = state.stream
      if (stream === undefined || stream.attemptId !== attemptId) {
        // Plugin carregado no meio do passo ou tentativa substituída: adota o
        // stream como INCOMPLETO em vez de inventar o começo que não vimos.
        stream = { attemptId, text: '', truncatedHead: false, incomplete: true, at: now }
        state.stream = stream
        state.turnOpen = true
        state.stepOpen = true
        state.stepObserved = true
      }
      stream.at = now
      if (readMember(chunk, 'type') === 'text-delta') {
        const delta = readMember(chunk, 'text')
        if (typeof delta === 'string' && delta !== '') appendDelta(stream, delta, this.#limits.maxPartialChars)
      }
      return
    }
    if (type === 'end') {
      const state = this.#sessions.get(sessionId)
      if (state === undefined) return
      state.lastAccess = ++this.#access
      state.stream = undefined
    }
  }

  /** Implementação sem try/catch de `handleSessionEvent`. */
  #onSessionEvent(session: unknown, event: unknown): void {
    if (!isRecord(session)) return
    const sessionId = readMember(session, 'id')
    if (typeof sessionId !== 'string' || sessionId === '') return
    if (!isRecord(event)) return
    const type = readMember(event, 'type')
    if (typeof type !== 'string') return
    if (type === 'turn/start') {
      const state = this.#touch(sessionId)
      state.turnOpen = true
      state.stepOpen = false
      state.stepObserved = false
      state.started.clear()
      state.stream = undefined
      return
    }
    if (type === 'turn/end') {
      const state = this.#touch(sessionId)
      state.turnOpen = false
      state.stepOpen = false
      state.stepObserved = false
      state.started.clear()
      state.stream = undefined
      return
    }
    if (type === 'step/start') {
      const state = this.#touch(sessionId)
      state.stepOpen = true
      state.turnOpen = true
      state.stepObserved = true
      state.started.clear()
      return
    }
    if (type === 'step/end') {
      const state = this.#touch(sessionId)
      state.stepOpen = false
      state.started.clear()
      state.stream = undefined
      return
    }
    if (type === 'assistant/message' || type === 'assistant/attempt') {
      // O texto agora está na sessão (o `end` committed vem depois): o stream
      // vivo deixa de ser a fonte do parcial.
      const state = this.#touch(sessionId)
      state.stream = undefined
      return
    }
    if (type === 'tool/call') {
      const data = readMember(event, 'data')
      const callId = readMember(data, 'callId')
      if (typeof callId !== 'string' || callId === '') return
      const name = readMember(data, 'name')
      const state = this.#touch(sessionId)
      state.started.set(callId, { name: typeof name === 'string' ? name : '', at: this.#clock() })
      while (state.started.size > this.#limits.maxStartedCalls) {
        const first = state.started.keys().next()
        if (first.done === true) break
        state.started.delete(first.value)
      }
      return
    }
    if (type === 'tool/result') {
      const data = readMember(event, 'data')
      const message = readMember(data, 'message')
      const callId = readMember(message, 'toolCallId')
      if (typeof callId !== 'string') return
      const state = this.#touch(sessionId)
      state.started.delete(callId)
    }
    // Demais tipos são ignorados de propósito (V4 é extensível; sem switch exaustivo).
  }

  /** Implementação sem try/catch de `handleAgentDisposed`. */
  #onDisposed(payload: unknown): void {
    const agent = readMember(payload, 'agent')
    const session = readMember(agent, 'session')
    const sessionId = readMember(session, 'id')
    if (typeof sessionId !== 'string' || sessionId === '') return
    this.#sessions.delete(sessionId)
  }

  /** Monta a cópia de `snapshot` em um instante de referência. */
  #readSnapshot(sessionId: string, now: number): InflightSnapshot | undefined {
    if (typeof sessionId !== 'string' || sessionId === '') return undefined
    const state = this.#sessions.get(sessionId)
    if (state === undefined) return undefined
    state.lastAccess = ++this.#access
    const started = new Map<string, { readonly name: string; readonly at: number }>()
    for (const [callId, call] of state.started) started.set(callId, { name: call.name, at: call.at })
    const stream = state.stream
    const live = stream !== undefined && now - stream.at <= this.#limits.staleAfterMs
      ? {
          attemptId: stream.attemptId,
          text: stream.text,
          bufferChars: stream.text.length,
          truncatedHead: stream.truncatedHead,
          incomplete: stream.incomplete,
          at: stream.at,
        }
      : undefined
    return {
      turnOpen: state.turnOpen,
      stepOpen: state.stepOpen,
      stepObserved: state.stepObserved,
      ...(live === undefined ? {} : { stream: live }),
      started,
    }
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Resumo factual (função pura sobre o snapshot, o tail e o boundary).
// ────────────────────────────────────────────────────────────────────────────

/** Concatena os blocos `text` de um `assistant` (o que já foi commitado). */
function assistantText(assistant: AnyRecord): string {
  const content = assistant.content
  if (!Array.isArray(content)) return ''
  let text = ''
  for (const block of content) {
    if (!isRecord(block)) continue
    if (readMember(block, 'type') !== 'text') continue
    const value = readMember(block, 'text')
    if (typeof value === 'string') text += value
  }
  return text
}

/** Chamada crua do último `assistant` (id, nome e argumentos como strings). */
interface TailCall {
  readonly id: string
  readonly name: string
  readonly arguments: string
}

/**
 * Lê do `tail` a última mensagem `assistant`, as chamadas dela (1ª ocorrência
 * de cada id, ordem do modelo) e os ids de `tool` já respondidos. Nunca lança e
 * não muta o `tail` (pode vir profundamente congelado).
 */
function readTail(tail: readonly Message[]): {
  readonly calls: readonly TailCall[]
  readonly answered: ReadonlySet<string>
  readonly assistantText: string
} {
  const calls: TailCall[] = []
  const answered = new Set<string>()
  let lastAssistant: AnyRecord | undefined
  for (const message of tail) {
    if (!isRecord(message)) continue
    const role = readMember(message, 'role')
    if (role === 'tool') {
      const toolCallId = readMember(message, 'toolCallId')
      if (typeof toolCallId === 'string') answered.add(toolCallId)
      continue
    }
    if (role === 'assistant') lastAssistant = message
  }
  let text = ''
  if (lastAssistant !== undefined) {
    text = assistantText(lastAssistant)
    const content = lastAssistant.content
    if (Array.isArray(content)) {
      const seen = new Set<string>()
      for (const block of content) {
        if (!isRecord(block)) continue
        if (readMember(block, 'type') !== 'tool-call') continue
        const id = readMember(block, 'id')
        if (typeof id !== 'string' || seen.has(id)) continue
        seen.add(id)
        const name = readMember(block, 'name')
        const rawArguments = readMember(block, 'arguments')
        calls.push({
          id,
          name: typeof name === 'string' ? name : '',
          arguments: typeof rawArguments === 'string' ? rawArguments : '',
        })
      }
    }
  }
  return { calls, answered, assistantText: text }
}

/** Resumo vazio (flags fechadas) — o caso "sem tail e sem tracker". */
function emptySummary(): InflightSummary {
  return {
    turnOpen: false,
    stepOpen: false,
    pendingCalls: [],
    pendingOverflow: 0,
    answeredCalls: 0,
    partialText: '',
    partialTruncated: false,
    empty: true,
  }
}

/**
 * Resumo factual do passo aberto do pai — a parte "resumo" do ADR-08, usada
 * pela F1-07 no sufixo do pedido lateral (`<in-flight>` do Apêndice E.1).
 *
 * Regras (ROADMAP F1-04):
 * 1. `stepOpen` = `boundary` → tracker → "existe chamada sem resultado no
 *    `tail`"; `turnOpen` = `boundary` → tracker → `stepOpen` (o `boundary`
 *    autoritativo vem de `getTurnBoundary`, F1-01).
 * 2. As chamadas vêm do ÚLTIMO `assistant` do `tail` (nome/argumentos como o
 *    modelo produziu; ordem do modelo, 1ª ocorrência por id); `answeredCalls`
 *    conta quantas já têm `tool` no `tail`.
 * 3. `pendingCalls` fica VAZIO quando `!stepOpen` (órfã em passo fechado não
 *    está executando); senão cada chamada sem resultado vira
 *    `{ id, name, argsPreview, state }`: `running` se o `tool/call` já foi
 *    visto, `queued` se o tracker viu o `step/start` e a chamada ainda não
 *    começou, `unknown` sem dados do tracker. O excedente de
 *    `maxPendingCalls` vira `pendingOverflow`.
 * 4. `partialText` vem do stream vivo (se não está *stale*), senão — com passo
 *    aberto — dos blocos `text` do assistant do `tail`; passa por
 *    {@link redactSecrets} e mantém os ÚLTIMOS `maxPartialChars` chars,
 *    prefixando `[truncated]…` quando corta. `partialTruncated` cobre
 *    `truncatedHead`, stream `incomplete` e o corte.
 * 5. `empty` quando não há pendências nem texto parcial. Um `tail` hostil,
 *    congelado ou ausente e a falta de tracker não lançam: devolvem o melhor
 *    resumo disponível (sem tracker, tudo `unknown`).
 *
 * @param session - sessão do pai (só `id` é lido).
 * @param tail - `balancedPrefix(messages).tail` (as `Message[]` descartadas da F1-02).
 * @param options - `tracker` (estado vivo), `boundary` (autoritativo), `limits`
 *   parciais e `now` (instante de referência para revalidar o *stale*).
 * @returns o resumo factual (nunca lança).
 */
export function summarize(
  session: { readonly id: string },
  tail: readonly Message[],
  options: {
    tracker?: InflightTracker
    boundary?: BoundaryFlags
    limits?: Partial<InflightLimits>
    now?: number
  } = {},
): InflightSummary {
  try {
    return summarizeUnsafe(session, tail, options)
  } catch {
    return emptySummary()
  }
}

/** Implementação de {@link summarize} (envolta por try/catch na função pública). */
function summarizeUnsafe(
  session: { readonly id: string },
  tail: readonly Message[],
  options: {
    tracker?: InflightTracker
    boundary?: BoundaryFlags
    limits?: Partial<InflightLimits>
    now?: number
  },
): InflightSummary {
  const limits = resolveLimits(options.limits)
  const sessionId = readMember(session, 'id')
  const live = typeof sessionId === 'string' && options.tracker !== undefined
    ? options.tracker.snapshot(sessionId)
    : undefined
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : undefined
  // `snapshot` já remove o stream *stale* pelo relógio do tracker; o `now`
  // opcional revalida no instante que o chamador congelou (testes/E2E).
  const liveStream = live?.stream !== undefined && (now === undefined || now - live.stream.at <= limits.staleAfterMs)
    ? live.stream
    : undefined
  const messages: readonly Message[] = Array.isArray(tail) ? tail : []
  const { calls, answered, assistantText: committedText } = readTail(messages)
  const pending = calls.filter(call => !answered.has(call.id))
  const stepOpen = options.boundary?.stepOpen ?? live?.stepOpen ?? (pending.length > 0)
  const turnOpen = options.boundary?.turnOpen ?? live?.turnOpen ?? stepOpen

  const pendingCalls: PendingCallSummary[] = []
  let pendingOverflow = 0
  if (stepOpen) {
    const listed = Math.min(pending.length, limits.maxPendingCalls)
    pendingOverflow = pending.length - listed
    for (let index = 0; index < listed; index += 1) {
      const call = pending[index]
      if (call === undefined) continue
      let state: PendingState = 'unknown'
      if (live?.started.has(call.id) === true) state = 'running'
      else if (live?.stepObserved === true) state = 'queued'
      pendingCalls.push({
        id: call.id,
        name: call.name,
        argsPreview: previewArguments(call.arguments, limits.maxArgsPreviewChars),
        state,
      })
    }
  }

  let partialText = ''
  let partialTruncated = false
  if (stepOpen) {
    if (liveStream !== undefined) {
      partialTruncated = liveStream.truncatedHead || liveStream.incomplete
      const clipped = clipTail(redactSecrets(liveStream.text), limits.maxPartialChars)
      partialText = clipped.text
      partialTruncated = partialTruncated || clipped.cut
    } else if (committedText !== '') {
      const clipped = clipTail(redactSecrets(committedText), limits.maxPartialChars)
      partialText = clipped.text
      partialTruncated = clipped.cut
    }
  }

  return {
    turnOpen,
    stepOpen,
    pendingCalls,
    pendingOverflow,
    answeredCalls: calls.length - pending.length,
    partialText,
    partialTruncated,
    empty: pendingCalls.length === 0 && partialText === '',
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Fiação aos três observadores da F1-01.
// ────────────────────────────────────────────────────────────────────────────

/**
 * Liga o `tracker` aos três eventos do DSH — `agent/assistant-stream`,
 * `session/event` e `agent/disposed` — via observadores blindados do
 * `dsh-compat` (F1-01): os listeners nunca lançam nem bloqueiam.
 *
 * Eventos de MAIS de um agente/sessão chegam ao mesmo tracker (os observadores
 * não são escopados); o `session.id` do payload/evento separa o estado.
 *
 * @param ctx - contexto Cordis (aceita `unknown` hostil: sem `on`, o registrador loga).
 * @param tracker - tracker que consome os três eventos (métodos chamados um a um).
 * @param onError - diagnóstico de falha de registro OU de um handler que lança.
 * @returns disposer ÚNICO e idempotente que remove os três listeners.
 */
export function attachInflightTracker(
  ctx: unknown,
  tracker: InflightTracker,
  onError?: (message: string) => void,
): Disposer {
  const disposers: Disposer[] = []
  let active = true
  const report = (message: string): void => {
    if (onError === undefined) return
    try {
      onError(message)
    } catch {
      /* um onError que lança não pode derrubar o listener */
    }
  }
  /** Chama um método do tracker contendo qualquer exceção (hot path). */
  const guard = (run: () => void): void => {
    try {
      run()
    } catch (error) {
      report(messageOf(error))
    }
  }
  try {
    disposers.push(observeAssistantStream(
      ctx,
      (payload) => { guard(() => { tracker.handleAssistantStream(payload) }) },
      report,
    ))
    disposers.push(observeSessionEvents(
      ctx,
      (session, event) => { guard(() => { tracker.handleSessionEvent(session, event) }) },
      report,
    ))
    disposers.push(observeAgentDisposed(
      ctx,
      (payload) => { guard(() => { tracker.handleAgentDisposed(payload) }) },
      report,
    ))
  } catch (error) {
    report(messageOf(error))
  }
  return () => {
    if (!active) return
    active = false
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        /* o disposer do observador já é idempotente; aqui nunca lança */
      }
    }
  }
}
