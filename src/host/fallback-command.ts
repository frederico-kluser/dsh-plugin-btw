/**
 * Comando de fallback `/btw` para superfícies SEM a UI Web/Desktop (TUI, CLI,
 * harnesses headless) — ROADMAP F4-01; ADR-09; requisitos N1 e R2.
 *
 * **Isto é uma DEGRADAÇÃO documentada, nunca o caminho recomendado.**
 * O caminho recomendado para TUI/CLI é consumir `ctx.btw.ask()` direto
 * (veja `src/shared/api.ts`). Este módulo existe só para quem insiste em usar
 * comandos e tem quatro propriedades por contrato:
 *
 * 1. **opt-in** — `fallbackCommand.enabled` é `false` por padrão; desligado,
 *    nenhum registro e nenhum timer existem;
 * 2. **só sem superfície Web** — se o perfil monta `webApp`/`clientModules`,
 *    o comando é ignorado com UM aviso (o gatilho de cliente não grava no
 *    log; o comando gravaria `command/run`/`command/done`);
 * 3. **viola o R2 por design** — o `CommandRuntime` do DSH grava
 *    `command/run` ANTES do handler e `command/done` DEPOIS, sempre, log-only,
 *    sem modo silencioso (RC-14; `packages/interaction/commands/src/index.ts`).
 *    O `command/done.text` guarda a RESPOSTA no JSONL da sessão e, com
 *    `session-log-deepseek` ativo, o log segue ao provedor como metadado
 *    `dsh_session_log`;
 * 4. **privacidade por padrão** — `recordInput: false` (a PERGUNTA não vai em
 *    `command/run.args`) e `maxResultChars` (padrão 4000) limita a resposta
 *    gravada.
 *
 * O Host NÃO enxerga serviços do Cliente (`ui-input-trigger`) — por isso a
 * detecção de superfície é uma heurística de PRESENÇA de serviço (ADR-09);
 * o limite está no TSDoc de `detectWebSurface` (`src/host/dsh-compat.ts`).
 *
 * Regras do arquivo (G5/ADR-11): **zero import de `@deepseek-ai/*`** e nenhum
 * acesso a serviço do DSH — tudo chega por injeção (`FallbackCommandDeps`) a
 * partir do único ponto de contato (`src/host/dsh-compat.ts`, via
 * `src/index.ts`). O módulo é puro o bastante para rodar com `node --test`
 * direto no fonte, sem checkout.
 */

import type { BtwApi, FallbackCommandReason } from '../shared/api.ts'
import type { BtwConfig } from '../shared/config.ts'
import type { BtwExchange, BtwUsage } from '../shared/wire.ts'
import type {
  CommandDefinitionLike,
  CommandInvocationLike,
  CommandResultLike,
  CommandsLike,
  WebSurface,
} from './dsh-compat.ts'

/** Configuração do fallback (bloco `fallbackCommand` do `BtwConfig`). */
export type FallbackCommandConfig = BtwConfig['fallbackCommand']

/** Estado observável do fallback (`BtwApiStatus.fallbackCommand`). */
export interface FallbackCommandState {
  /** `true` somente quando o comando foi registrado em `ctx.commands`. */
  readonly registered: boolean
  /** Por que NÃO foi registrado (ausente quando `registered: true`). */
  readonly reason?: FallbackCommandReason
}

/**
 * Dependências injetáveis do {@link installFallbackCommand}. Tudo estrutural:
 * o módulo não conhece Cordis nem o DSH.
 */
export interface FallbackCommandDeps {
  /** `ctx.get('commands')` estrutural (F4-01 `dsh-compat.getCommands`). */
  readonly getCommands: () => CommandsLike | undefined
  /** Presença de superfície Web (F4-01 `dsh-compat.detectWebSurface`). */
  readonly detectWebSurface: () => WebSurface
  /** `loader.await()` (F4-01 `dsh-compat.whenSettled`). */
  readonly whenSettled: () => Promise<void>
  /** API pública usada pelo handler: só `ask` e `list` (nunca escreve no pai). */
  readonly btw: Pick<BtwApi, 'ask' | 'list'>
  /** Logger de 1 linha (`ctx.logger.warn`); nunca derruba o fluxo. */
  readonly logger: { warn(message: string): void }
  /** Registro de limpeza na fibra do Cordis (`ctx.effect(() => disposer)`). */
  readonly effect: (body: () => () => void) => unknown
}

/** Handle devolvido por {@link installFallbackCommand}. */
export interface FallbackCommandHandle {
  /** Estado ATUAL do fallback (`disabled` → `pending-settle` → final). */
  state(): FallbackCommandState
}

/** Descrição do comando (mesmo texto nos perfis TUI/CLI; concisa e honesta). */
export const FALLBACK_COMMAND_DESCRIPTION =
  'Side question (ephemeral, no tools; logs command/run and command/done)'

/** Dica do input livre mostrada pelo compositor. */
const FALLBACK_COMMAND_HINT = '<question>'

/** Texto exato do aviso de perfil Web (a F4-GATE conta esta linha). */
export const FALLBACK_WEB_SURFACE_WARNING =
  '[dsh-btw] fallbackCommand ignorado: superfície web detectada (webApp/clientModules); '
  + 'o gatilho de cliente não grava no log, o comando gravaria command/run e command/done'

/** Prefixo do aviso de conflito de nome (`<nome>` já registrado por outro plugin). */
const NAME_CONFLICT_PREFIX = '[dsh-btw] fallbackCommand ignorado: nome'

/** Resposta reaberta quando `/btw` vem vazio e não há troca no fio (paridade R7). */
export const FALLBACK_USAGE_TEXT = 'Uso: /btw <pergunta>'

/** Marcador anexado quando a resposta tentou chamar ferramenta (ADR-05). */
export const FALLBACK_NO_TOOLS_SUFFIX = '[esta pergunta exige ferramentas; use um subagente]'

/** Marcador anexado quando a resposta bateu no teto de tokens. */
export const FALLBACK_MAX_TOKENS_SUFFIX = '[resposta truncada: limite de tokens]'

/** Marcador de corte por `maxResultChars`. */
export const FALLBACK_TRUNCATED_SUFFIX = '[truncated]'

/**
 * Formata o `usage` de uma troca na linha final do fallback (`showUsage`).
 * `n/d` quando o derivado é nulo (custo desligado/modelo fora da tabela).
 * @param usage - uso da troca concluída.
 * @returns a linha `— tokens in/cache/out: a/b/c · cache N% · custo ≈ US$ X`.
 */
function usageLine(usage: BtwUsage): string {
  const cache = usage.cacheHitRatio === null ? 'n/d' : `${Math.round(usage.cacheHitRatio * 100)}%`
  const cost = usage.costUsd === null ? 'n/d' : `US$ ${usage.costUsd.toFixed(6)}`
  return `— tokens in/cache/out: ${usage.inputTokens}/${usage.cacheReadTokens}/${usage.outputTokens}`
    + ` · cache ${cache} · custo ≈ ${cost}`
}

/**
 * Aplica os marcadores de degradação e a linha de uso à resposta (ordem:
 * marcadores → corte por `maxResultChars` → linha de uso final).
 * @param answer - resposta crua da troca.
 * @param exchange - troca concluída (fonte do `degraded`/`usage`), se houver.
 * @param config - bloco `fallbackCommand` efetivo.
 * @returns o texto final do resultado do comando.
 */
function formatAnswer(answer: string, exchange: BtwExchange | undefined, config: FallbackCommandConfig): string {
  let text = answer
  if (exchange?.degraded === 'tool-call-attempt') text += `\n${FALLBACK_NO_TOOLS_SUFFIX}`
  if (exchange?.degraded === 'max-tokens') text += `\n${FALLBACK_MAX_TOKENS_SUFFIX}`
  if (text.length > config.maxResultChars) {
    text = `${text.slice(0, config.maxResultChars)}\n${FALLBACK_TRUNCATED_SUFFIX}`
  }
  if (config.showUsage && exchange?.usage !== undefined) text += `\n${usageLine(exchange.usage)}`
  return text
}

/**
 * Instala o comando de fallback opt-in (0 ou 1 comando global).
 *
 * Máquina de estados (exatamente uma transição depois do `apply`):
 *
 * | Situação                                   | `state()`                                  |
 * |--------------------------------------------|--------------------------------------------|
 * | `enabled: false` (padrão)                  | `{ registered: false, reason: 'disabled' }` |
 * | ligado, antes do `loader.await()` assentar | `{ registered: false, reason: 'pending-settle' }` |
 * | sem `ctx.commands`                         | `{ registered: false, reason: 'commands-unavailable' }` |
 * | com `webApp`/`clientModules`               | `{ registered: false, reason: 'web-surface' }` + 1 aviso |
 * | nome já registrado (register lança)        | `{ registered: false, reason: 'name-conflict' }` + 1 aviso |
 * | registrado                                 | `{ registered: true }`                     |
 *
 * Descarregar a fibra remove o comando (o disposer do `register` é guardado
 * pelo `effect`) e impede um registro tardio (flag `disposed`). NUNCA lança.
 * @param deps - seams injetados (commands, superfície, settle, btw, log, effect).
 * @param config - bloco `fallbackCommand` efetivo (`resolveConfig`).
 * @returns o handle com `state()`.
 */
export function installFallbackCommand(
  deps: FallbackCommandDeps,
  config: FallbackCommandConfig,
): FallbackCommandHandle {
  let state: FallbackCommandState = config.enabled
    ? { registered: false, reason: 'pending-settle' }
    : { registered: false, reason: 'disabled' }
  let disposed = false
  let unregister: (() => void) | undefined

  const warn = (line: string): void => {
    try {
      deps.logger.warn(line)
    } catch {
      /* um logger que lança não pode derrubar o boot */
    }
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    const off = unregister
    unregister = undefined
    try {
      off?.()
    } catch {
      /* disposer do register que lança é diagnóstico, não fatal */
    }
    state = { registered: false, reason: 'disabled' }
  }

  /** Handler do comando: `ask()` do núcleo; nunca grava na sessão. */
  const handler = async (invocation: CommandInvocationLike): Promise<CommandResultLike> => {
    const sessionId = String(invocation.agent.session.id)
    const question = invocation.rawInput.trim()
    if (question === '') {
      const last = deps.btw.list(sessionId).at(-1)
      if (last === undefined) return { kind: 'error', text: FALLBACK_USAGE_TEXT }
      return { kind: 'success', text: formatAnswer(last.answer, last, config) }
    }
    let answer = ''
    let exchange: BtwExchange | undefined
    let failure: { readonly code: string; readonly message: string } | undefined
    try {
      for await (const chunk of deps.btw.ask(sessionId, question, { signal: invocation.signal })) {
        if (chunk.kind === 'text-delta') {
          answer += chunk.text
        } else if (chunk.kind === 'done') {
          exchange = chunk.exchange
        } else if (chunk.kind === 'error') {
          failure = { code: chunk.code, message: chunk.message }
        }
        /* `accepted`/`reasoning-delta`/`usage`/`degraded`/desconhecidos: a
         * troca concluída (`done.exchange`) é a fonte de verdade do texto. */
      }
    } catch {
      failure = { code: 'btw/internal', message: 'falha inesperada ao responder a pergunta lateral' }
    }
    if (failure !== undefined) return { kind: 'error', text: `${failure.code}: ${failure.message}` }
    // Prefere a resposta AUTORITATIVA do chunk `done`; os `text-delta` só cobrem
    // um stream encerrado sem troca (não deve acontecer no núcleo real).
    return { kind: 'success', text: formatAnswer(exchange?.answer ?? answer, exchange, config) }
  }

  if (!config.enabled) return { state: () => state }

  try {
    deps.effect(() => dispose)
  } catch {
    /* fibra já descartada: nada a registrar (nunca lança) */
    disposed = true
    return { state: () => state }
  }

  const settleAndRegister = async (): Promise<void> => {
    try {
      await deps.whenSettled()
    } catch {
      /* whenSettled nunca lança; defensivo para um seam que lance */
    }
    if (disposed) return
    const commands = deps.getCommands()
    if (commands === undefined) {
      state = { registered: false, reason: 'commands-unavailable' }
      return
    }
    if (deps.detectWebSurface().present) {
      state = { registered: false, reason: 'web-surface' }
      warn(FALLBACK_WEB_SURFACE_WARNING)
      return
    }
    const definition: CommandDefinitionLike = {
      name: config.name,
      description: FALLBACK_COMMAND_DESCRIPTION,
      input: { hint: FALLBACK_COMMAND_HINT },
      recordInput: false,
      handler,
    }
    try {
      const off = commands.register(definition)
      if (disposed) {
        try {
          off()
        } catch {
          /* corrida com o unload: o comando já não vale */
        }
        return
      }
      unregister = typeof off === 'function' ? () => { off() } : undefined
      state = { registered: true }
    } catch {
      state = { registered: false, reason: 'name-conflict' }
      warn(`${NAME_CONFLICT_PREFIX} '${config.name}' já registrado`)
    }
  }

  void settleAndRegister()
  return { state: () => state }
}
