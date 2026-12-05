/**
 * Compatibilidade com o Host do DeepSeek Harness — o **único** módulo do Host
 * que toca serviços e eventos do DSH (ADR-11, G5, N3).
 *
 * O DSH é *developer preview*: um *seam* pode desaparecer ou mudar de forma
 * entre versões. Este módulo concentra TODA a dependência e faz três coisas:
 *
 * 1. detecção **estrutural** de recursos no boot ({@link probeDsh}), sem
 *    `import` de valor de `@deepseek-ai/*` e sem lançar;
 * 2. getters tipados que devolvem `undefined` (nunca lançam) para que o resto
 *    do Host receba só o que precisa;
 * 3. degradação segura ({@link initDshCompat}): se faltar um recurso
 *    essencial, o plugin entra em modo `degraded` com **uma** linha de
 *    diagnóstico `[dsh-btw]` e um erro `btw/compat` acionável — sem derrubar
 *    `dsh web`.
 *
 * Contratos (verificados no `0.2.3-alpha.3`; ver `docs/CONTRACTS.md`):
 * - Cordis `ctx.get(nome)` devolve `undefined` sem lançar quando o serviço não
 *   existe/não está ativo (`vendor/cordis/src/reflect.ts`);
 * - `ctx.on(nome, fn)` devolve um disposer e **lança** `INACTIVE_EFFECT` se a
 *   fibra já foi descartada (`vendor/cordis/src/events.ts`);
 * - `ctx.effect(() => disposer)` registra a limpeza na fibra.
 *
 * F4-01 acrescenta os seams de superfície não-web (aditivos, sem tocar no
 * `probeDsh`): `commands` ({@link getCommands}), a presença da Web
 * ({@link detectWebSurface}: `webApp`/`clientModules`) e o assentamento da
 * árvore de plugins ({@link whenSettled}: `loader.await()`).
 *
 * F4-02 acrescenta o seam do registro de extensões de corpo do adaptador
 * DeepSeek ({@link getDeepSeekApiExtensions}) — usado só pelo opt-in
 * experimental do `tool_choice: none`; sem *declaration-merge* global.
 *
 * Regras do arquivo: `import type` apenas para tipos do DSH (`Pick<>` dos tipos
 * reais faz o `typecheck` quebrar se a assinatura mudar); nenhum `await`;
 * nenhuma chamada com efeito (nada de `prepareCall`/`stream`/`append`); e
 * **nada aqui lança** — getter que lança vira `undefined` e entra em
 * `problems`.
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { LlmRuntime, Message, ToolHistory } from '@deepseek-ai/dsh-llm'
import type { EpochHeader, Session } from '@deepseek-ai/dsh-session'
import type { SubagentRuntime } from '@deepseek-ai/dsh-subagent'

/** Disposer síncrono e idempotente (nunca lança). */
export type Disposer = () => void

/** Superfície do serviço `llm` usada pelo plugin (`ctx.llm`). */
export type DshLlm = Pick<LlmRuntime, 'prepareCall' | 'stream'>

/** Superfície do `Session` usada pelo plugin (leitura síncrona do estado). */
export type DshSession = Pick<Session, 'id' | 'header' | 'seq' | 'requestHeader' | 'deriveMessages' | 'toolHistory'>

/** Superfície do agente do DSH usada pelo plugin (`ctx.agents.get`). */
export type DshAgent = Pick<Agent, 'id' | 'session' | 'status'>

/** Superfície do serviço `subagents` usada pelo plugin (promoção `f`). */
export type DshSubagents = Pick<SubagentRuntime, 'getProvider' | 'resolveMaxDepth' | 'startActivation'>

/**
 * Superfície do serviço `sessionLogDeepSeek` usada pelo plugin (ADR-04): excluir
 * o pedido lateral do *upload* do log. O predicado é SÍNCRONO e sem efeitos
 * colaterais sobre `{ sessionId?, purpose? }`; o disposer real é assíncrono
 * (`() => Promise<void>`) e é embrulhado por {@link registerBtwExclusion}.
 */
export type DshSessionLogDeepSeek = {
  registerExclusion(pred: (req: { readonly sessionId?: unknown; readonly purpose?: unknown }) => boolean): () => unknown
}

/**
 * Pedido visível a um provedor de campo do registro de extensões do adaptador
 * DeepSeek ({@link DeepSeekApiExtensionRequest} do DSH, forma estrutural).
 */
export interface DeepSeekApiExtensionRequest {
  /** Corpo Messages serializado ANTES da fusão dos campos de extensão. */
  readonly body: unknown
  /** Cancelamento da preparação do pedido (deve ser honrado). */
  readonly signal: AbortSignal
  /** Sessão do pedido, quando houver (`x-deepseek-harness-session-id`). */
  readonly sessionId?: unknown
  /** Propósito do pedido (`'btw'` para a chamada lateral). */
  readonly purpose?: unknown
}

/**
 * Provedor de UM campo de extensão do corpo DeepSeek (forma estrutural de
 * `DeepSeekLlmApiExtensionProvider`; **sem** *declaration-merge* global — um
 * DSH futuro pode declarar o campo e o tipo global quebraria a compilação).
 */
export interface DeepSeekApiExtensionProvider {
  prepare(request: DeepSeekApiExtensionRequest):
    | { readonly value: unknown }
    | undefined
    | Promise<{ readonly value: unknown } | undefined>
}

/**
 * Superfície do serviço `deepseekLlmApiExtensions` usada pelo plugin (F4-02):
 * registrar UM campo por provedor. O `register` real é *effect-scoped*, devolve
 * um disposer e **lança** quando o campo já está registrado.
 */
export interface DeepSeekApiExtensionsLike {
  register(field: string, provider: DeepSeekApiExtensionProvider): () => unknown
}

/**
 * Agente VISTO por uma invocação de comando (subconjunto estrutural do
 * `Agent` do DSH): o fallback opt-in só lê `agent.session.id`.
 */
export interface CommandAgentLike {
  readonly session: { readonly id: unknown }
}

/**
 * Invocação entregue ao `handler` de um comando Host (subconjunto estrutural
 * de `CommandInvocation` do DSH; o `CommandRuntime` real a satisfaz).
 */
export interface CommandInvocationLike {
  /** Agente que recebeu o comando. */
  readonly agent: CommandAgentLike
  /** Texto após o nome do comando, separador incluso (`rawInput` do DSH). */
  readonly rawInput: string
  /** Sinal de cancelamento da UI que despachou a linha. */
  readonly signal: AbortSignal
}

/** Resultado de um comando Host (subconjunto estrutural de `CommandResult`). */
export type CommandResultLike =
  | { readonly kind: 'success'; readonly text?: string }
  | { readonly kind: 'error'; readonly text: string }

/**
 * Definição de comando aceita por `ctx.commands.register` (subconjunto
 * estrutural de `CommandDefinition`; campos extras são ignorados pelo DSH).
 */
export interface CommandDefinitionLike {
  /** Nome sem a barra inicial (`/^[a-z][a-z0-9_-]*$/`). */
  readonly name: string
  /** Descrição de descoberta exibida na UI. */
  readonly description: string
  /** Dica opcional do input livre. */
  readonly input?: { readonly hint: string; readonly attachments?: boolean }
  /** `false` omite `args` do evento `command/run` (a pergunta não vai ao log). */
  readonly recordInput?: boolean
  /** Handler direto (sem ir ao modelo). */
  readonly handler: (invocation: CommandInvocationLike) => CommandResultLike | Promise<CommandResultLike>
}

/**
 * Superfície do serviço `commands` usada pelo fallback opt-in (F4-01).
 * O único membro necessário é `register` (o Remote `list`/`execute` do DSH
 * não é chamado pelo plugin).
 */
export interface CommandsLike {
  /** Registra um comando global; devolve o disposer exato. */
  register(definition: CommandDefinitionLike): () => unknown
}

/** Presença de superfície Web no Host (F4-01; heurística, ver TSDoc abaixo). */
export interface WebSurface {
  /** `true` quando `webApp` ou `clientModules` existem (`web-app` montado). */
  readonly present: boolean
  /** Serviços que provaram a presença, na ordem `webApp` → `clientModules`. */
  readonly via: readonly ('webApp' | 'clientModules')[]
}

/**
 * Recursos detectados pelo probe. Os de sessão são `'deferred'` quando não há
 * agente vivo para inspecionar no boot — o `ask()` revalida com
 * {@link readSessionSnapshot}; nunca assuma `true`.
 */
export interface DshFeatures {
  /** `typeof llm.prepareCall === 'function'` (essencial). */
  llmPrepareCall: boolean
  /** `typeof llm.stream === 'function'` (essencial). */
  llmStream: boolean
  /** `typeof agents.get === 'function'` (essencial). */
  agentsGet: boolean
  /** `typeof agents.list === 'function'` (detecta agente vivo para a sessão). */
  agentsList: boolean
  /** `typeof agents.turnBoundaryOf === 'function'` (opcional; F1-04). */
  turnBoundaryOf: boolean
  /** `typeof session.requestHeader === 'function'`, ou `'deferred'` sem sessão viva. */
  requestHeader: boolean | 'deferred'
  /** `typeof session.deriveMessages === 'function'`, ou `'deferred'` sem sessão viva. */
  deriveMessages: boolean | 'deferred'
  /** `typeof session.toolHistory === 'function'`, ou `'deferred'` sem sessão viva. */
  toolHistory: boolean | 'deferred'
  /** `getSubagents(ctx) !== undefined` (opcional; promoção `f` indisponível). */
  subagentsStartActivation: boolean
  /** `typeof sessionLogDeepSeek.registerExclusion === 'function'` (opcional). */
  sessionLogDeepSeek: boolean
  /** Serviço `typertGateway` presente (transporte Web disponível). */
  typertRemote: boolean
}

/**
 * Resultado do probe: `ok` só é `true` quando nenhum recurso ESSENCIAL falta.
 * `problems` são fatais (`ok:false`); `warnings` são recursos opcionais
 * ausentes (`ok` continua `true`). `version` é INFORMATIVA e nunca decide nada.
 */
export interface DshProbe {
  readonly ok: boolean
  readonly features: DshFeatures
  readonly version?: string
  readonly problems: readonly string[]
  readonly warnings: readonly string[]
}

/** Dependências injetáveis do probe (testes e ambientes controlados). */
export interface ProbeDeps {
  /** Mapa de ambiente; padrão `process.env`. */
  env?: Record<string, string | undefined>
  /** Leitor de arquivo síncrono; padrão `readFileSync(path, 'utf8')`. */
  readFile?: (path: string) => string
  /** Resolve o *home* do usuário; padrão `os.homedir`. */
  homedir?: () => string
}

/** Snapshot síncrono e consistente do estado da sessão-pai. */
export interface SessionSnapshot {
  /** Cabeçalho do último pedido; `undefined` antes do 1º pedido (vira `btw/no-header`). */
  readonly header: EpochHeader | undefined
  /** Mensagens derivadas do log (inclui o nó 0 de sistema). */
  readonly derived: readonly Message[]
  /** Declarações e atualizações de ferramentas em vigor. */
  readonly toolHistory: ToolHistory
}

/**
 * Resultado de {@link readSessionSnapshot}: ou o snapshot completo, ou os
 * métodos ausentes (sem nenhuma chamada) / o erro da leitura (sem lançar).
 */
export type SnapshotResult =
  | { readonly ok: true, readonly snapshot: SessionSnapshot }
  | { readonly ok: false, readonly missing: readonly string[], readonly error?: string }

/** Opções de {@link initDshCompat}. */
export interface InitDshCompatOptions {
  /** Logger de diagnóstico (padrão: `ctx.logger`; última instância, `console`). */
  logger?: { warn(line: string): void }
  /** Dependências injetáveis do probe (ambiente/FS/`homedir`). */
  deps?: ProbeDeps
}

/**
 * Handle do compat: o probe atual, o modo `degraded` e o diagnóstico de UMA
 * linha que o serviço `ctx.btw` (F2-01) expõe em `status().compat`.
 */
export interface CompatHandle {
  /** Probe atual (atualizado por {@link CompatHandle.reprobe}). */
  readonly probe: DshProbe
  /** `true` quando falta algum recurso essencial. */
  readonly degraded: boolean
  /** Linha de diagnóstico (`[dsh-btw] …`, sem `\n`, ≤ 300 chars). */
  readonly diagnostic: string
  /** Recursos essenciais ausentes, separados por vírgula (vazio quando `ok`). */
  readonly problemSummary: string
  /** `true` depois de {@link CompatHandle.dispose} ou do unload da fibra. */
  readonly disposed: boolean
  /** Erro `btw/compat` pronto para o `ask()` — só em modo degradado. */
  compatError(): { readonly code: 'btw/compat', readonly message: string, readonly retryable: false } | undefined
  /** Reexecuta o probe (serviços podem aparecer depois do boot) SEM logar de novo. */
  reprobe(): DshProbe
  /** Idempotente; nunca lança. */
  dispose(): void
}

/** Códigos fatais que o probe pode reportar (para docs e testes). */
const PROBLEM_SESSION_READS = ['requestHeader', 'deriveMessages', 'toolHistory'] as const

/** Limite duro da linha de diagnóstico logada. */
const DIAGNOSTIC_MAX_CHARS = 300

/** Verifica se um valor é um objeto não-nulo (arrays inclusive). */
function isRecord(value: unknown): value is Record<string, unknown> {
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

/** `true` se a propriedade é função, sem lançar em acessores hostis. */
function hasMethod(value: unknown, name: string): boolean {
  return typeof readMember(value, name) === 'function'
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

/** Chama `onError` engolindo qualquer falha (diagnóstico nunca derruba nada). */
function reportError(onError: ((message: string) => void) | undefined, message: string): void {
  if (onError === undefined) return
  try {
    onError(message)
  } catch {
    /* um onError que lança não pode derrubar o listener */
  }
}

/** `true` para objetos *thenable* (disposer assíncrono do DSH). */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return isRecord(value) && typeof readMember(value, 'then') === 'function'
}

/** Resultado da leitura de UM serviço por `ctx.get`. */
interface ServiceRead {
  /** Valor devolvido por `ctx.get` (pode ser `undefined`). */
  readonly value: unknown
  /** `true` quando `ctx.get` lançou (`probe-error:<nome>`). */
  readonly failed: boolean
}

/**
 * Lê um serviço por `ctx.get(nome)` sem nunca lançar.
 * `ctx` não-objeto ou sem `get` conta como serviço ausente, não como falha.
 */
function readService(ctx: unknown, name: string): ServiceRead {
  const get = readMember(ctx, 'get')
  if (typeof get !== 'function') return { value: undefined, failed: false }
  try {
    const value = get.call(ctx, name) as unknown
    return { value, failed: false }
  } catch {
    return { value: undefined, failed: true }
  }
}

/** Valida estruturalmente o objeto do serviço `subagents` (os 3 membros). */
function subagentsOf(value: unknown): DshSubagents | undefined {
  if (!hasMethod(value, 'getProvider') || !hasMethod(value, 'resolveMaxDepth') || !hasMethod(value, 'startActivation')) {
    return undefined
  }
  return value as DshSubagents
}

/** Valida estruturalmente o objeto do serviço `sessionLogDeepSeek`. */
function sessionLogOf(value: unknown): DshSessionLogDeepSeek | undefined {
  return hasMethod(value, 'registerExclusion') ? value as DshSessionLogDeepSeek : undefined
}

/** Junta os problemas em uma frase curta e determinística. */
function summaryOf(problems: readonly string[]): string {
  return problems.join(', ')
}

/** Normaliza a linha (sem `\n`/`\t`/`\r`, ≤ 300 chars). */
function clipLine(line: string): string {
  const flat = line.replace(/[\r\n\t]+/g, ' ').trim()
  return flat.length <= DIAGNOSTIC_MAX_CHARS ? flat : `${flat.slice(0, DIAGNOSTIC_MAX_CHARS - 1)}…`
}

/** Monta a linha de diagnóstico do handle (degradado ou ok). */
function buildDiagnostic(probe: DshProbe, degraded: boolean): string {
  const version = probe.version ?? 'unknown'
  if (!degraded) return clipLine(`[dsh-btw] compat ok (DSH ${version})`)
  return clipLine(
    `[dsh-btw] degraded: missing ${summaryOf(probe.problems)} (DSH ${version}) — `
    + '/btw answers fail with btw/compat; update the plugin for this DSH (docs/CONTRACTS.md) or check the DSH log.',
  )
}

/** Devolve o primeiro agente da lista viva, ou `undefined` quando não há. */
function firstLiveAgent(agents: unknown): unknown {
  const list = readMember(agents, 'list')
  if (typeof list !== 'function') return undefined
  try {
    const listed = (list as () => unknown).call(agents)
    if (!Array.isArray(listed)) return undefined
    for (const entry of listed) {
      if (isRecord(entry)) return entry
    }
    return undefined
  } catch {
    // `list()` quebrado não é ausência ESSENCIAL: as leituras ficam
    // 'deferred' e readSessionSnapshot revalida a cada `ask()`.
    return undefined
  }
}

/**
 * Lê a versão do DSH a partir de `$DSH_INSTALL_DIR/package.json`
 * (`DSH_INSTALL_DIR` = `<raiz>/apps/cli`, cujo `name` é `@deepseek-ai/dsh`).
 * INFORMATIVA: nunca decide compatibilidade (quem barra versão é `engines.dsh`).
 * @param deps - ambiente/leitor injetáveis (testes usam sem tocar no FS real).
 * @returns a versão do manifesto, ou `undefined` se ausente/ilegível/inesperado.
 */
export function readDshVersion(deps: ProbeDeps = {}): string | undefined {
  const env = deps.env ?? process.env
  const installDir = env['DSH_INSTALL_DIR']
  if (typeof installDir !== 'string' || installDir.trim() === '') return undefined
  const readFile = deps.readFile ?? ((path: string): string => readFileSync(path, 'utf8'))
  try {
    const manifest = JSON.parse(readFile(join(installDir, 'package.json'))) as unknown
    if (!isRecord(manifest)) return undefined
    if (manifest['name'] !== '@deepseek-ai/dsh') return undefined
    const version = manifest['version']
    if (typeof version !== 'string' || version.trim() === '') return undefined
    return version
  } catch {
    return undefined
  }
}

/**
 * Detecta ESTRUTURALMENTE os recursos do DSH (ADR-11, N3, G5). Nunca lança.
 *
 * Essenciais (`problems`, ⇒ `ok:false`): `service:llm`, `llm.prepareCall`,
 * `llm.stream`, `service:agents`, `agents.get`. A sessão só é validada quando
 * `agents.list()` devolve um agente vivo (senão os 3 membros ficam
 * `'deferred'`). Opcionais (`warnings`, `ok` continua `true`):
 * `agents.turnBoundaryOf`, `subagents.startActivation`,
 * `sessionLogDeepSeek.registerExclusion` e `service:typertGateway`. Getter que
 * lança vira `probe-error:<nome>`; serviços/campos extras nunca invalidam.
 * @param ctx - contexto Cordis (aceita `unknown` hostil: `{}`, `null`, `42`).
 * @param deps - ambiente/FS injetáveis para a versão informativa.
 * @returns o probe com `ok`, `features`, `problems`, `warnings` e `version`.
 */
export function probeDsh(ctx: unknown, deps: ProbeDeps = {}): DshProbe {
  const problems: string[] = []
  const warnings: string[] = []

  // ── llm (essencial) ────────────────────────────────────────────────────
  const llmRead = readService(ctx, 'llm')
  if (llmRead.failed) problems.push('probe-error:llm')
  else if (llmRead.value === undefined) problems.push('service:llm')
  const llmPrepareCall = hasMethod(llmRead.value, 'prepareCall')
  const llmStream = hasMethod(llmRead.value, 'stream')
  if (!llmRead.failed && llmRead.value !== undefined) {
    if (!llmPrepareCall) problems.push('llm.prepareCall')
    if (!llmStream) problems.push('llm.stream')
  }

  // ── agents (essencial) + sessão viva (deferred sem agente) ─────────────
  const agentsRead = readService(ctx, 'agents')
  if (agentsRead.failed) problems.push('probe-error:agents')
  else if (agentsRead.value === undefined) problems.push('service:agents')
  const agentsGet = hasMethod(agentsRead.value, 'get')
  const agentsList = hasMethod(agentsRead.value, 'list')
  const turnBoundaryOf = hasMethod(agentsRead.value, 'turnBoundaryOf')
  if (!agentsRead.failed && agentsRead.value !== undefined && !agentsGet) problems.push('agents.get')
  if (!turnBoundaryOf) warnings.push('agents.turnBoundaryOf')

  let requestHeader: boolean | 'deferred' = 'deferred'
  let deriveMessages: boolean | 'deferred' = 'deferred'
  let toolHistory: boolean | 'deferred' = 'deferred'
  if (agentsList) {
    const liveAgent = firstLiveAgent(agentsRead.value)
    if (liveAgent !== undefined) {
      const session = readMember(liveAgent, 'session')
      requestHeader = hasMethod(session, 'requestHeader')
      deriveMessages = hasMethod(session, 'deriveMessages')
      toolHistory = hasMethod(session, 'toolHistory')
      if (!requestHeader) problems.push('session.requestHeader')
      if (!deriveMessages) problems.push('session.deriveMessages')
      if (!toolHistory) problems.push('session.toolHistory')
    }
  }

  // ── opcionais (warnings; nunca invalidam) ──────────────────────────────
  const subagentsRead = readService(ctx, 'subagents')
  if (subagentsRead.failed) problems.push('probe-error:subagents')
  const subagents = subagentsOf(subagentsRead.value)
  if (subagents === undefined) warnings.push('subagents.startActivation')

  const sessionLogRead = readService(ctx, 'sessionLogDeepSeek')
  if (sessionLogRead.failed) problems.push('probe-error:sessionLogDeepSeek')
  const sessionLogDeepSeek = sessionLogOf(sessionLogRead.value)
  if (sessionLogDeepSeek === undefined) warnings.push('sessionLogDeepSeek.registerExclusion')

  const gatewayRead = readService(ctx, 'typertGateway')
  if (gatewayRead.failed) problems.push('probe-error:typertGateway')
  const typertRemote = !gatewayRead.failed && gatewayRead.value !== undefined
  if (!typertRemote) warnings.push('service:typertGateway')

  return {
    ok: problems.length === 0,
    features: {
      llmPrepareCall,
      llmStream,
      agentsGet,
      agentsList,
      turnBoundaryOf,
      requestHeader,
      deriveMessages,
      toolHistory,
      subagentsStartActivation: subagents !== undefined,
      sessionLogDeepSeek: sessionLogDeepSeek !== undefined,
      typertRemote,
    },
    version: readDshVersion(deps),
    problems,
    warnings,
  }
}

/**
 * Serviço `llm` utilizável (só com `prepareCall` e `stream` funções).
 * @param ctx - contexto Cordis.
 * @returns o próprio serviço (com `this` preservado), ou `undefined`.
 */
export function getLlm(ctx: unknown): DshLlm | undefined {
  const service = readService(ctx, 'llm').value
  if (!hasMethod(service, 'prepareCall') || !hasMethod(service, 'stream')) return undefined
  return service as DshLlm
}

/**
 * Agente vivo por id de sessão (`ctx.agents.get(id)`).
 * @param ctx - contexto Cordis.
 * @param sessionId - id da sessão (string, como o DSH expõe na API).
 * @returns o agente, ou `undefined` se desconhecido/serviço ausente/`get` lança.
 */
export function getAgent(ctx: unknown, sessionId: string): DshAgent | undefined {
  const agents = readService(ctx, 'agents').value
  const get = readMember(agents, 'get')
  if (typeof get !== 'function') return undefined
  try {
    const agent = (get as (id: string) => unknown).call(agents, sessionId)
    return isRecord(agent) ? agent as DshAgent : undefined
  } catch {
    return undefined
  }
}

/**
 * Serviço `subagents` utilizável (só se os 3 membros forem funções).
 * @param ctx - contexto Cordis.
 * @returns o próprio serviço (com `this` preservado), ou `undefined`.
 */
export function getSubagents(ctx: unknown): DshSubagents | undefined {
  return subagentsOf(readService(ctx, 'subagents').value)
}

/**
 * Serviço `sessionLogDeepSeek` utilizável (só com `registerExclusion`).
 * @param ctx - contexto Cordis.
 * @returns o próprio serviço, ou `undefined` (sem serviço/registro indisponível).
 */
export function getSessionLogDeepSeek(ctx: unknown): DshSessionLogDeepSeek | undefined {
  return sessionLogOf(readService(ctx, 'sessionLogDeepSeek').value)
}

/**
 * Serviço `deepseekLlmApiExtensions` utilizável (só com `register` função) —
 * F4-02. É o ÚNICO caminho do plugin até o registro de campos de corpo do
 * adaptador DeepSeek oficial; o `tool_choice: none` opt-in é o único uso e o
 * tipo estrutural fica aqui para não fazer *declaration-merge* global (G5/N3).
 * @param ctx - contexto Cordis.
 * @returns o próprio serviço, ou `undefined` (ausente/sem `register`/getter lançando).
 */
export function getDeepSeekApiExtensions(ctx: unknown): DeepSeekApiExtensionsLike | undefined {
  const service = readService(ctx, 'deepseekLlmApiExtensions').value
  if (!hasMethod(service, 'register')) return undefined
  return service as unknown as DeepSeekApiExtensionsLike
}

/**
 * Serviço `commands` utilizável (só com `register` função) — F4-01.
 *
 * O Host NÃO enxerga serviços do Cliente (`ui-input-trigger`): o comando
 * registrado aqui é um comando HOST e, por isso, o `CommandRuntime` grava
 * `command/run`/`command/done` no log da sessão-pai (RC-14 ⇒ R2 violado por
 * design; ver `src/host/fallback-command.ts`).
 * @param ctx - contexto Cordis.
 * @returns o próprio serviço, ou `undefined` (ausente/sem `register`/getter lançando).
 */
export function getCommands(ctx: unknown): CommandsLike | undefined {
  const service = readService(ctx, 'commands').value
  if (!hasMethod(service, 'register')) return undefined
  return service as unknown as CommandsLike
}

/**
 * Detecta a presença de superfície Web no Host (F4-01; ADR-09).
 *
 * Heurística declarada: os serviços `webApp` (`packages/bundle/web-app`) e
 * `clientModules` (`packages/client/modules`) só existem em perfis com o
 * bundle `web-app`; em `headless`/`sdk`/`acp` eles nunca aparecem. Limite
 * conhecido: um perfil Web cujo cliente do plugin falhou ao carregar **não**
 * ativa o fallback, e um perfil custom que monte `clientModules` sem navegador
 * o ativa. Não há opção `force` (um comando Host ao lado da fonte de cliente
 * poderia ser reclamado pela fonte `command` e gravar o log: RC-27/R22).
 * @param ctx - contexto Cordis.
 * @returns `present` + os serviços que provaram a presença (nunca lança).
 */
export function detectWebSurface(ctx: unknown): WebSurface {
  const via: ('webApp' | 'clientModules')[] = []
  for (const name of ['webApp', 'clientModules'] as const) {
    const read = readService(ctx, name)
    if (!read.failed && read.value !== undefined) via.push(name)
  }
  return { present: via.length > 0, via }
}

/**
 * Espera a árvore de plugins assentar (`ctx.get('loader')?.await()`) — F4-01.
 *
 * `webApp`/`clientModules` podem aparecer DEPOIS do `apply` do plugin; o
 * fallback decide só depois deste ponto (estado `pending-settle` no meio).
 * Precedente: `packages/experimental/im/src/index.ts:252`. Sem `loader`,
 * resolve imediatamente; erro do `await` é engolido (assentar é best-effort e
 * never derruba o boot). **Nunca lança.**
 * @param ctx - contexto Cordis.
 */
export async function whenSettled(ctx: unknown): Promise<void> {
  const loader = readService(ctx, 'loader').value
  const wait = readMember(loader, 'await')
  if (typeof wait !== 'function') return
  try {
    const pending = (wait as () => unknown).call(loader)
    if (isThenable(pending)) await pending
  } catch {
    /* loader.await() rejeitando é diagnóstico: o fallback decide mesmo assim */
  }
}

/**
 * Traduz `agents.turnBoundaryOf(session)` em duas flags de turno/passo.
 * `turnOpen` é `openTurnStartSeq !== null`; `stepOpen` é
 * `lastStepBoundary?.kind === 'start'`. Diz se há turno/passo ABERTO (não se há
 * tool-calls pendentes).
 * @param ctx - contexto Cordis.
 * @param session - sessão do DSH (`DshSession`).
 * @returns as flags, ou `undefined` se `turnBoundaryOf` faltar/lançar.
 */
export function getTurnBoundary(ctx: unknown, session: DshSession): { turnOpen: boolean, stepOpen: boolean } | undefined {
  const agents = readService(ctx, 'agents').value
  const turnBoundaryOf = readMember(agents, 'turnBoundaryOf')
  if (typeof turnBoundaryOf !== 'function') return undefined
  try {
    const projection = (turnBoundaryOf as (session: unknown) => unknown).call(agents, session)
    if (!isRecord(projection)) return undefined
    const openTurnStartSeq = readMember(projection, 'openTurnStartSeq')
    const lastStepBoundary = readMember(projection, 'lastStepBoundary')
    const stepKind = readMember(lastStepBoundary, 'kind')
    return {
      turnOpen: openTurnStartSeq !== null && openTurnStartSeq !== undefined,
      stepOpen: stepKind === 'start',
    }
  } catch {
    return undefined
  }
}

/**
 * Resolve o *home* do DSH (ADR-04/F3-02): `profileContext.home` →
 * `$DSH_HOME` → `join(homedir(), '.dsh')`. String vazia/só espaços conta como
 * ausente (como `resolveDshHome`).
 * @param ctx - contexto Cordis.
 * @param deps - ambiente/`homedir` injetáveis.
 * @returns o caminho do home (sempre string).
 */
export function getHomeDir(ctx: unknown, deps: ProbeDeps = {}): string {
  const profile = readService(ctx, 'profileContext').value
  const profileHome = readMember(profile, 'home')
  if (typeof profileHome === 'string' && profileHome.trim() !== '') return profileHome
  const env = deps.env ?? process.env
  const envHome = env['DSH_HOME']
  if (typeof envHome === 'string' && envHome.trim() !== '') return envHome
  const resolveHome = deps.homedir ?? homedir
  return join(resolveHome(), '.dsh')
}

/**
 * Lê o estado da sessão-pai de forma SÍNCRONA e consistente na mesma tick.
 *
 * Confere os 3 métodos ANTES de chamar qualquer um (faltou ⇒ `missing` sem
 * nenhuma chamada) e chama na ordem `requestHeader → deriveMessages →
 * toolHistory`; `header` pode ser `undefined` (quem decide `btw/no-header` é o
 * serviço). Exceção ⇒ `{ ok:false, missing:[], error }` — nunca lança.
 * @param session - sessão do DSH (aceita `unknown`: o serviço revalida).
 * @returns o snapshot ou os métodos ausentes/erro da leitura.
 */
export function readSessionSnapshot(session: unknown): SnapshotResult {
  const missing: string[] = []
  for (const name of PROBLEM_SESSION_READS) {
    if (!hasMethod(session, name)) missing.push(name)
  }
  if (missing.length > 0) return { ok: false, missing }
  try {
    const requestHeader = readMember(session, 'requestHeader') as () => EpochHeader | undefined
    const deriveMessages = readMember(session, 'deriveMessages') as () => Message[]
    const toolHistory = readMember(session, 'toolHistory') as () => ToolHistory
    const header = requestHeader.call(session)
    const derived = deriveMessages.call(session)
    const tools = toolHistory.call(session)
    return { ok: true, snapshot: { header, derived, toolHistory: tools } }
  } catch (error) {
    return { ok: false, missing: [], error: messageOf(error) }
  }
}

/** Igualdade campo a campo de `LlmCallConfig` (inclui `stop` elemento a elemento). */
function callConfigsEqual(a: EpochHeader['config'], b: EpochHeader['config']): boolean {
  if (a.provider !== b.provider || a.model !== b.model) return false
  if (a.reasoningEffort !== b.reasoningEffort) return false
  if (a.temperature !== b.temperature) return false
  if (a.maxTokens !== b.maxTokens) return false
  if (a.stop === undefined || b.stop === undefined) return a.stop === b.stop
  if (a.stop.length !== b.stop.length) return false
  return a.stop.every((entry, index) => entry === b.stop?.[index])
}

/**
 * Réplica estrutural de `headerEquals` do DSH (`core/session/src/request-header.ts`)
 * — o plugin NÃO pode importar o valor em runtime (ADR-11). Usada pela F1-07
 * para refazer o pedido se o header mudou durante o `prepareCall`.
 *
 * Regras: `undefined` só é igual a `undefined`; `config` campo a campo;
 * `adapterDefaults.reasoningEffort`/`.maxTokens` estritos; `tools` (ausente =
 * `[]`) com mesmo tamanho e, em ordem, JSON idêntico.
 * @param a - um cabeçalho (ou `undefined`).
 * @param b - o outro.
 * @returns `true` quando os dois cabeçalhos são iguais.
 */
export function headersEqual(a: EpochHeader | undefined, b: EpochHeader | undefined): boolean {
  if (a === undefined && b === undefined) return true
  if (a === undefined || b === undefined) return false
  if (!callConfigsEqual(a.config, b.config)) return false
  if (a.adapterDefaults?.reasoningEffort !== b.adapterDefaults?.reasoningEffort) return false
  if (a.adapterDefaults?.maxTokens !== b.adapterDefaults?.maxTokens) return false
  const toolsA = a.tools ?? []
  const toolsB = b.tools ?? []
  if (toolsA.length !== toolsB.length) return false
  for (let index = 0; index < toolsA.length; index += 1) {
    if (JSON.stringify(toolsA[index]) !== JSON.stringify(toolsB[index])) return false
  }
  return true
}

/**
 * Registra um observador de evento Cordis com listener BLINDADO: exceção do
 * `handler` não propaga (o `agent/assistant-stream` roda no *hot path* do
 * stream) e o disposer devolvido é idempotente e nunca lança.
 */
function observeEvent(
  ctx: unknown,
  event: string,
  deliver: (args: readonly unknown[]) => void,
  onError: ((message: string) => void) | undefined,
): Disposer {
  const on = readMember(ctx, 'on')
  if (typeof on !== 'function') {
    reportError(onError, `dsh-compat: ctx.on ausente; evento "${event}" não observado`)
    return () => {}
  }
  let active = true
  let registered: unknown
  try {
    registered = on.call(ctx, event, (...args: unknown[]) => {
      if (!active) return
      try {
        deliver(args)
      } catch (error) {
        reportError(onError, messageOf(error))
      }
    })
  } catch (error) {
    reportError(onError, messageOf(error))
    return () => {}
  }
  return () => {
    if (!active) return
    active = false
    try {
      if (typeof registered === 'function') (registered as () => unknown)()
      else {
        const dispose = readMember(registered, 'dispose')
        if (typeof dispose === 'function') dispose.call(registered)
      }
    } catch {
      /* o disposer do observador nunca lança */
    }
  }
}

/**
 * Observa `agent/assistant-stream` (`payload = { agent, frame }`) — a ÚNICA
 * fonte do texto parcial do assistente em curso. O `handler` roda no hot path;
 * nunca deixa exceção escapar nem bloqueia.
 * @param ctx - contexto Cordis.
 * @param handler - recebe o payload intacto.
 * @param onError - diagnóstico de falha de registro/handler (opcional).
 * @returns disposer idempotente.
 */
export function observeAssistantStream(
  ctx: unknown,
  handler: (payload: unknown) => void,
  onError?: (message: string) => void,
): Disposer {
  return observeEvent(ctx, 'agent/assistant-stream', (args) => { handler(args[0]) }, onError)
}

/**
 * Observa `session/event` (`(session, event)`), não escopado: recebe todos os
 * agentes/sessões — o consumidor filtra por `sessionId`.
 * @param ctx - contexto Cordis.
 * @param handler - recebe `session` e `event` intactos.
 * @param onError - diagnóstico de falha de registro/handler (opcional).
 * @returns disposer idempotente.
 */
export function observeSessionEvents(
  ctx: unknown,
  handler: (session: unknown, event: unknown) => void,
  onError?: (message: string) => void,
): Disposer {
  return observeEvent(ctx, 'session/event', (args) => { handler(args[0], args[1]) }, onError)
}

/**
 * Observa `agent/disposed` (`payload = { agent }`) para limpar o estado do fio
 * lateral quando o agente do pai é descartado.
 * @param ctx - contexto Cordis.
 * @param handler - recebe o payload intacto.
 * @param onError - diagnóstico de falha de registro/handler (opcional).
 * @returns disposer idempotente.
 */
export function observeAgentDisposed(
  ctx: unknown,
  handler: (payload: unknown) => void,
  onError?: (message: string) => void,
): Disposer {
  return observeEvent(ctx, 'agent/disposed', (args) => { handler(args[0]) }, onError)
}

/** Embrulha o disposer ASSÍNCRONO do DSH em um disposer síncrono idempotente. */
function syncDisposer(raw: unknown): Disposer {
  let done = false
  return () => {
    if (done) return
    done = true
    try {
      if (typeof raw !== 'function') return
      const result = (raw as () => unknown)()
      if (isThenable(result)) void Promise.resolve(result).then(undefined, () => {})
    } catch {
      /* rejeição/erro do disposer assíncrono é engolido: sem unhandledRejection */
    }
  }
}

/**
 * Registra a EXCLUSÃO do pedido lateral no *upload* do log
 * (`sessionLogDeepSeek.registerExclusion`) — ADR-04. O predicado é síncrono e
 * só marca `purpose === purpose` (padrão `'btw'`); o disposer real é
 * assíncrono e é embrulhado para `void` engolindo a rejeição.
 * @param ctx - contexto Cordis.
 * @param purpose - propósito declarado no `GenerateOptions` (padrão `'btw'`).
 * @returns `{ registered, dispose }`; sem serviço ⇒ `registered:false` + noop.
 */
export function registerBtwExclusion(
  ctx: unknown,
  purpose = 'btw',
): { registered: boolean, dispose: Disposer } {
  const service = readService(ctx, 'sessionLogDeepSeek').value
  const register = readMember(service, 'registerExclusion')
  if (typeof register !== 'function') return { registered: false, dispose: () => {} }
  try {
    const raw = (register as (pred: (req: { readonly sessionId?: unknown, readonly purpose?: unknown }) => boolean) => unknown)
      .call(service, (request: { readonly sessionId?: unknown, readonly purpose?: unknown }) =>
        isRecord(request) && request['purpose'] === purpose)
    return { registered: true, dispose: syncDisposer(raw) }
  } catch {
    return { registered: false, dispose: () => {} }
  }
}

/** Resolve o logger de uma linha: `options.logger` → `ctx.logger` → `console`. */
function resolveWarnLogger(ctx: unknown, options: InitDshCompatOptions): { warn(line: string): void } {
  const provided = options.logger
  if (provided !== undefined && typeof provided.warn === 'function') return provided
  const logger = readMember(ctx, 'logger')
  const warn = readMember(logger, 'warn')
  if (typeof warn === 'function') {
    return {
      warn: (line: string) => {
        (warn as (line: string) => void).call(logger, line)
      },
    }
  }
  return { warn: (line: string) => { console.warn(line) } }
}

/** Emite a linha de diagnóstico engolindo qualquer falha do logger. */
function warnLine(logger: { warn(line: string): void }, line: string): void {
  try {
    logger.warn(line)
  } catch {
    /* um logger que lança não pode derrubar o boot */
  }
}

/** Registra a limpeza na fibra do Cordis sem lançar (ctx já morto conta). */
function registerCleanup(ctx: unknown, handle: CompatHandle): void {
  const effect = readMember(ctx, 'effect')
  if (typeof effect !== 'function') return
  try {
    effect.call(ctx, () => () => { handle.dispose() })
  } catch {
    /* INACTIVE_EFFECT / ctx descartado: nunca lança */
  }
}

/** Estado interno do {@link CompatHandle}. */
interface CompatState {
  probe: DshProbe
  degraded: boolean
  diagnostic: string
  problemSummary: string
  disposed: boolean
}

/**
 * Inicializa o compat no boot: faz o probe, emite **uma** linha `[dsh-btw]`
 * acionável se faltar algo essencial, registra a limpeza via `ctx.effect` e
 * expõe o {@link CompatHandle}. Nunca lança (ctx hostil, logger que lança,
 * `effect` morto).
 * @param ctx - contexto Cordis (aceita `unknown` hostil).
 * @param options - logger e dependências injetáveis.
 * @returns o handle com probe/degraded/diagnóstico, `compatError`, `reprobe` e `dispose`.
 */
export function initDshCompat(ctx: unknown, options: InitDshCompatOptions = {}): CompatHandle {
  const deps = options.deps ?? {}
  const state: CompatState = {
    probe: probeDsh(ctx, deps),
    degraded: false,
    diagnostic: '',
    problemSummary: '',
    disposed: false,
  }

  const refresh = (log: boolean): void => {
    state.degraded = !state.probe.ok
    state.problemSummary = summaryOf(state.probe.problems)
    state.diagnostic = buildDiagnostic(state.probe, state.degraded)
    if (log && state.degraded) warnLine(resolveWarnLogger(ctx, options), state.diagnostic)
  }
  refresh(true)

  const handle: CompatHandle = {
    get probe() { return state.probe },
    get degraded() { return state.degraded },
    get diagnostic() { return state.diagnostic },
    get problemSummary() { return state.problemSummary },
    get disposed() { return state.disposed },
    compatError() {
      if (!state.degraded) return undefined
      return Object.freeze({
        code: 'btw/compat' as const,
        message: `DSH seam missing: ${state.problemSummary}. /btw answers are unavailable on this DSH build; `
          + 'update the plugin for this DSH (docs/CONTRACTS.md) or check the DSH log.',
        retryable: false as const,
      })
    },
    reprobe() {
      state.probe = probeDsh(ctx, deps)
      refresh(false)
      return state.probe
    },
    dispose() {
      state.disposed = true
    },
  }

  registerCleanup(ctx, handle)
  return handle
}
