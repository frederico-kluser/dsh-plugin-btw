#!/usr/bin/env node
/**
 * Gerador do *contract lock* do DSH (F0-05; ROADMAP §4.4/§4.5).
 *
 * Extrai do checkout do DSH (somente leitura) o trecho de código de cada *seam*
 * que o plugin consome e grava dois artefatos determinísticos:
 *
 * - `contracts/dsh-contract.lock.json` — o lock consumido pelo T3/T4;
 * - `docs/CONTRACTS.md` — a versão humana, com os seams e as proibições (RULES).
 *
 * Uso:
 *
 *   node scripts/gen-contract-lock.mjs [--checkout DIR] [--print] [--shadow DIR]
 *
 * - `--checkout DIR` sobrepõe `DSH_CHECKOUT` (padrão: o checkout do Mac mini).
 * - `--print` só imprime o lock em stdout (não grava nada).
 * - `--shadow DIR` copia para `DIR` uma cópia MÍNIMA do checkout (package.json
 *   raiz + cada arquivo citado no lock) para provas de adulteração; recusa `DIR`
 *   existente e não vazio e não grava os artefatos do repositório.
 *
 * Sem pino de versão: o `dsh` do lock é apenas informativo; quem decide a faixa
 * é `engines.dsh` do nosso package.json, avaliado pelo T3 com o `semver` do
 * PRÓPRIO checkout (DSH_CONTRACT_SKIP_RANGE=1 desliga só essa checagem).
 *
 * Sempre que um seam falhar, o exit é 1 listando TODOS os problemas, sem gravar.
 * Exit 2 = uso/ambiente inválido.
 *
 * Exporta `SEAMS`, `GROUP_WHY`, `stripComments`, `extractSeam` e `renderDoc`
 * (os testes importam; `main()` só roda como CLI).
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { RULES, stripComments } from './lint-banned-apis.mjs'

export { stripComments }

/** Raiz do repositório do plugin. */
const ROOT = dirname(fileURLToPath(new URL('../package.json', import.meta.url)))
/** Caminho do lock gerado. */
export const LOCK_PATH = join(ROOT, 'contracts', 'dsh-contract.lock.json')
/** Caminho do documento gerado. */
export const DOC_PATH = join(ROOT, 'docs', 'CONTRACTS.md')
/** Checkout padrão do DSH (Mac mini, buildado); o Acer usa `DSH_CHECKOUT`. */
const DEFAULT_CHECKOUT = '/Volumes/Ext2TB/Projects/deepseek-harness'

/**
 * Justificativa de cada grupo de seams (uma frase de <= 90 caracteres; um seam
 * pode sobrescrever com `why` próprio).
 */
export const GROUP_WHY = Object.freeze({
  session: 'F1-01/F1-03: leitura síncrona do estado da sessão-pai (ADR-03)',
  llm: 'F1-03/F1-07: pedido lateral por prepareCall/stream (ADR-03)',
  deepseek: 'F0-08/F1-08: o que o adaptador faz com prefixo e headers (RC-04/07)',
  sessionLog: 'ADR-04: sessionId e upload do log (RC-07)',
  checkpoint: 'ADR-04: flush fail-closed quando há sessionId (RC-07)',
  loop: 'ADR-03: espelho do pedido do loop',
  agents: 'F1-01/F1-07: agente, estado e stream parcial',
  subagents: 'F3-04: promoção por startActivation (ADR-10, RC-13)',
  commands: 'ADR-02/09: comando Host grava command/run e done (RC-14)',
  typert: 'F2-01: Remote em stream (ADR-02)',
  client: 'F2-02/F2-03: gatilho de entrada e slots (RC-25…29)',
})

/**
 * Catálogo de seams (formato: `arquivo :: id = âncora`, itens separados por
 * ` ;; `; prefixo `I:` = interface, `T:` = type alias, `R:` = regex; o resto é
 * literal). Fonte: ROADMAP §F0-05, conferido 1x por arquivo no alpha.3.
 * Quem passar a depender de um símbolo novo do DSH acrescenta o seam aqui no
 * MESMO PR e regenera o lock.
 */
const CATALOG = String.raw`packages/core/session/src/index.ts :: session.requestHeader = requestHeader(): EpochHeader | undefined { ;; session.deriveMessages = deriveMessages(): Message[] { ;; session.toolHistory = toolHistory(): ToolHistory { ;; session.seq = get seq(): SessionLogOffset { ;; session.create = static create( id: SessionId, seed?: readonly SessionEvent[], header?: SessionHeader,
packages/core/session/src/types.ts :: session.EpochHeader = I:EpochHeader ;; session.SessionHeader = I:SessionHeader ;; session.formatVersion = export const SESSION_FORMAT_VERSION = 4
packages/core/session/src/request-header.ts :: session.headerEquals = export function headerEquals(a: EpochHeader, b: EpochHeader): boolean {
packages/llm/llm/src/index.ts :: llm.prepareCall = async prepareCall( config: LlmCallConfig, signal?: AbortSignal, configure?: ConfigureCall, ): Promise<PreparedLlmCall> { ;; llm.stream = stream(options: GenerateOptions): AsyncIterable<StreamChunk> { return this.streamWithRegistration(options) ;; llm.PreparedLlmCall = I:PreparedLlmCall ;; llm.prepared-dispatch-once = a prepared LLM call can only be dispatched once ;; llm.prepared-config-match = if (!callConfigEquals(options, resolvedConfig)) { throw new LlmError( 'prepared LLM call config changed before adapter dispatch', ;; llm.fromFailure = static fromFailure(failure: LlmFailure, options?: ErrorOptions): LlmError { ;; llm.LlmAdapter.stream = abstract stream(options: GenerateOptions): AsyncIterable<StreamChunk> ;; llm.LlmAdapter.resolveModel = resolveModel( provider: string, model: string, _signal?: AbortSignal, ): Promise<LlmResolvedModelInfo> { ;; llm.LlmAdapter.listModels = listModels(_provider: string): Promise<readonly LlmModelInfo[]> { ;; llm.registerAdapter = registerAdapter(providers: string[], adapter: LlmAdapter): AdapterRegistrationHandle { ;; llm.LlmRuntime = export class LlmRuntime extends TypertRemoteService {
packages/llm/llm/src/types.ts :: llm.GenerateOptions = I:GenerateOptions ;; llm.RequestUserInput = I:RequestUserInput ;; llm.StreamChunk = T:StreamChunk ;; llm.TokenUsage = I:TokenUsage ;; llm.FinishReasonMap = I:FinishReasonMap ;; llm.LlmFailure = I:LlmFailure ;; llm.ToolHistory = I:ToolHistory ;; llm.LlmRequestPurposeMap = export interface LlmRequestPurposeMap {}
packages/llm/llm/src/call-config.ts :: llm.LlmCallConfig = I:LlmCallConfig ;; llm.callConfigEquals = export function callConfigEquals(a: LlmCallConfig, b: LlmCallConfig): boolean {
packages/llm/llm/src/assembler.ts :: llm.BlockAssembler = export class BlockAssembler { ;; llm.assembler.push = push(chunk: StreamChunk): void { ;; llm.assembler.usage = get usage(): TokenUsage | undefined { ;; llm.assembler.finish = get finish(): FinishReason {
packages/llm/llm/src/retry-policy.ts :: llm.retry-defaults = const DEFAULT_RETRYABLE_CODES: readonly BuiltinLlmFailureCode[] = Object.freeze([ EMPTY_RESPONSE_CODE, 'INVALID_TOOL_ARGUMENTS', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', ])
packages/llm/llm-deepseek/src/serialize.ts :: deepseek.serialize.duplicate-id = DeepSeek Messages duplicate tool call id ;; deepseek.serialize.no-matching-call = DeepSeek Messages tool result has no matching call ;; deepseek.serialize.immediate-results = DeepSeek Messages tool calls need immediate results ;; deepseek.serialize.unresolved-tools = DeepSeek Messages history ends with unresolved tools ;; deepseek.serialize.merge-by-role = if (previous?.role === wireRole) previous.content.push(...content)
packages/llm/llm-deepseek/src/adapter.ts :: deepseek.header.session-id = ...options.sessionId === undefined ? {} : { 'x-deepseek-harness-session-id': String(options.sessionId) }, ;; deepseek.header.compact = ...requestIdentity.purpose === 'compaction' ? { 'x-deepseek-harness-compact': '1' } : {}, ;; deepseek.accept-after-ok = await extensions.accept()
packages/session/session-log-deepseek/src/index.ts :: sessionLog.registerExclusion = registerExclusion(exclude: SessionLogUploadExclusion): () => Promise<void> { ;; sessionLog.delivery-accepted = session.append('session-log-deepseek/delivery-accepted' ;; sessionLog.extension-field = ctx.deepseekLlmApiExtensions.register('dsh_session_log', {
packages/session/session-checkpoint-policy/src/index.ts :: checkpoint.skip-without-session-id = if (options.sessionId === undefined) return next() ;; checkpoint.flush-before-stream = await ctx.sessions.flush(session)
packages/core/agent-loop/src/agent.ts :: loop.request-shape = ...header.config, messages: boundaryMessages, toolHistory: session.toolHistory(), ...header.tools !== undefined ? { tools: header.tools } : {}, sessionId: this.session.id, signal,
packages/core/agent/src/index.ts :: agents.get = get(id: SessionId): Agent | undefined { ;; agents.list = list(): Agent[] { ;; agents.turnBoundaryOf = turnBoundaryOf(session: Session): TurnBoundaryProjection {
packages/core/agent/src/types.ts :: agents.TurnBoundaryProjection = I:TurnBoundaryProjection
packages/core/agent/src/runtime-types.ts :: agents.status = export type AgentStatus = 'idle' | 'running' ;; agents.assistant-stream = 'agent/assistant-stream'(this: Scoped<Agent>, payload: { agent: Agent; frame: AssistantStreamFrame }): void
packages/subagent/subagent/src/index.ts :: subagents.startActivation = async startActivation(spec: SubagentActivationSpec): Promise<SubagentActivation> { ;; subagents.rootOf = rootOf(caller: Agent): Agent { ;; subagents.getProvider = getProvider(name: string): SubagentProvider | undefined { ;; subagents.resolveMaxDepth = resolveMaxDepth(configured?: number | 'provider-managed'): number | undefined {
packages/subagent/subagent/src/types.ts :: subagents.SubagentActivationSpec = I:SubagentActivationSpec ;; subagents.SubagentActivation = I:SubagentActivation
packages/subagent/subagent-fork-in-process/src/index.ts :: subagents.fork.inherits-context = readonly inheritsParentContext = true ;; subagents.fork.no-agent-preset = agentPreset: false, ;; subagents.fork.seed-last-turn-end = const lastEnd = events.findLast(e => e.type === 'turn/end')
packages/interaction/commands/src/index.ts :: commands.logs-run = this.appendLifecycle(agent.session, 'command/run', { ;; commands.logs-done = this.appendLifecycle(agent.session, 'command/done', {
packages/typert/protocol/src/index.ts :: typert.TypertRemoteService = export abstract class TypertRemoteService<out T = never> extends Service<T> { ;; typert.Remote.name = export function Remote(name: string): RemoteMethodDecorator ;; typert.Remote.options = const REMOTE_OPTION_KEYS: ReadonlySet<string> = new Set(['name', 'mode', 'resources']) ;; typert.RemoteError = export { RemoteError, remoteErrorOf } from './remote-error.ts'
packages/typert/protocol/src/remote-info.ts :: typert.createTypertRemoteInfo = export function createTypertRemoteInfo(spec: TypertRemoteSpec, zod: typeof z): TypertRemoteInfo {
packages/client/ui-input-trigger/src/client/contract.ts :: client.registerSource = registerSource(src: InputTriggerSource): () => void
packages/client/ui-conversation/src/client/input/machine.ts :: client.matchEnter-slash-only = if (trimmed.startsWith('/')) { this.phase = 'adjudicating' ;; client.claim-success-clears-draft = if (ev.ok) { this.phase = 'plain' this.claim = undefined const effects: InputEffect[] = [{ type: 'commit-draft', retainSuffixOf: flight.attempt.draftSnapshot }] ;; client.handled-keeps-draft = if (outcome === undefined) return this.send(attempt) this.inflight = undefined this.phase = 'plain' return []
packages/extensions/cordis-client-runner/src/client/slot-catalog.ts :: client.slot.input-dock = key: 'conversation.input.dock', kind: 'list', scope: 'session', ;; client.slot.shell-overlay = key: 'shell.overlay', kind: 'list', scope: 'root',
packages/client/web/src/platform.ts :: client.platform-modules = R:export const PLATFORM_MODULES = \[[^\]]*\] as const`

/**
 * `forbid` por seam: regex que NÃO pode casar no trecho extraído (o DSH não
 * pode ganhar esse campo sem o plugin rever a decisão). Para `lit`, a checagem
 * vale no arquivo inteiro; para `iface`/`type`, no trecho.
 */
const SEAM_FORBID = Object.freeze({
  'llm.GenerateOptions': String.raw`tool_?[cC]hoice`,
})

/**
 * @typedef {'lit' | 'iface' | 'type' | 'regex'} SeamKind
 * @typedef {{
 *   id: string,
 *   group?: string,
 *   file: string,
 *   kind: SeamKind,
 *   anchor: string,
 *   forbid?: string,
 *   why?: string,
 * }} Seam
 * @typedef {Seam & { line: number, text: string }} LockedSeam
 * @typedef {{
 *   schema: number,
 *   generator: string,
 *   dsh: { version: string, describe: string | null, commit: string | null },
 *   seams: LockedSeam[],
 * }} ContractLock
 * @typedef {{ index: number, length: number }} MatchSpan
 * @typedef {{ text: string, positions: number[] }} AnalyzedSource
 */

/**
 * Colapsa todo espaço em 1, guardando para cada caractere a posição no texto
 * original (para reconstruir a linha).
 * @param {string} source - texto com comentários já removidos (mesmo comprimento).
 * @returns {AnalyzedSource} texto colapsado e mapa de posições.
 */
function analyzeSource(source) {
  let text = ''
  /** @type {number[]} */
  const positions = []
  let pendingSpace = false
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (/\s/.test(char)) {
      if (text.length > 0) pendingSpace = true
      continue
    }
    if (pendingSpace) {
      text += ' '
      positions.push(index - 1)
      pendingSpace = false
    }
    text += char
    positions.push(index)
  }
  return { text, positions }
}

/**
 * Escapa um literal para uso em `RegExp`.
 * @param {string} text - literal.
 * @returns {string} literal escapado.
 */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Avança do abre-chaves até o fecha-chaves correspondente, ignorando strings.
 * @param {string} text - texto colapsado.
 * @param {number} openIndex - índice do `{`.
 * @returns {number | undefined} índice do `}` correspondente.
 */
function matchingBrace(text, openIndex) {
  let depth = 0
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index]
    if (char === '"' || char === "'" || char === '`') {
      const quote = char
      index += 1
      while (index < text.length && text[index] !== quote) {
        if (text[index] === '\\') index += 1
        index += 1
      }
      continue
    }
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return undefined
}

/**
 * Calcula a linha (1-based) de um offset do texto ORIGINAL.
 * @param {string} sourceText - texto original do arquivo.
 * @param {number} offset - offset.
 * @returns {number} linha 1-based.
 */
function lineAt(sourceText, offset) {
  let line = 1
  const limit = Math.min(offset, sourceText.length)
  for (let index = 0; index < limit; index += 1) {
    if (sourceText[index] === '\n') line += 1
  }
  return line
}

/**
 * Extrai um seam de um texto-fonte. O texto analisado é o arquivo SEM
 * comentários com todo espaço colapsado em 1; a âncora precisa casar EXATAMENTE
 * 1x. O `forbid` do seam não pode casar. Erros nomeiam o seam.
 * @param {string} sourceText - conteúdo original do arquivo.
 * @param {Seam} seam - seam do catálogo.
 * @returns {{ text: string, line: number }} trecho atual e linha do início no arquivo original.
 */
export function extractSeam(sourceText, seam) {
  const source = stripComments(sourceText)
  const { text, positions } = analyzeSource(source)
  const fail = (reason) => new Error(`seam '${seam.id}' (${seam.file}): ${reason}`)
  /** @type {number} */
  let start
  /** @type {number} */
  let end
  /** @type {string} */
  let extracted

  if (seam.kind === 'lit') {
    const needle = seam.anchor.replace(/\s+/g, ' ').trim()
    const first = text.indexOf(needle)
    let count = 0
    for (let index = first; index !== -1; index = text.indexOf(needle, index + 1)) count += 1
    if (count === 0) throw fail(`âncora literal não encontrada no checkout (esperado «${needle}»)`)
    if (count > 1) throw fail(`âncora literal ambígua: ${count} ocorrências (esperado exatamente 1)`)
    start = first
    end = first + needle.length
    extracted = text.slice(start, end)
  } else if (seam.kind === 'iface') {
    const pattern = new RegExp(String.raw`\bexport interface ${escapeRegExp(seam.anchor)}\b`)
    const matches = [...text.matchAll(new RegExp(pattern.source, 'g'))]
    if (matches.length === 0) throw fail(`interface não encontrada: export interface ${seam.anchor}`)
    if (matches.length > 1) throw fail(`interface ambígua: ${matches.length} declarações de ${seam.anchor}`)
    const match = matches[0]
    start = match.index
    const brace = text.indexOf('{', start + match[0].length)
    if (brace === -1) throw fail(`interface ${seam.anchor} sem corpo {`)
    const close = matchingBrace(text, brace)
    if (close === undefined) throw fail(`interface ${seam.anchor} com chaves desbalanceadas`)
    end = close + 1
    extracted = text.slice(start, end)
  } else if (seam.kind === 'type') {
    const pattern = new RegExp(String.raw`\bexport type ${escapeRegExp(seam.anchor)}\s*=`)
    const matches = [...text.matchAll(new RegExp(pattern.source, 'g'))]
    if (matches.length === 0) throw fail(`type alias não encontrado: export type ${seam.anchor} =`)
    if (matches.length > 1) throw fail(`type alias ambíguo: ${matches.length} declarações de ${seam.anchor}`)
    const match = matches[0]
    start = match.index
    const next = text.indexOf(' export ', match.index + match[0].length)
    end = next === -1 ? text.length : next
    extracted = text.slice(start, end).trim()
    end = start + extracted.length
  } else if (seam.kind === 'regex') {
    const pattern = new RegExp(seam.anchor, 'gs')
    const matches = [...text.matchAll(pattern)]
    if (matches.length === 0) throw fail(`regex não casou no checkout: /${seam.anchor}/`)
    if (matches.length > 1) throw fail(`regex ambíguo: ${matches.length} casamentos (esperado exatamente 1)`)
    const match = matches[0]
    start = match.index
    extracted = match[0]
    end = start + extracted.length
  } else {
    throw fail(`kind desconhecido: ${String(seam.kind)}`)
  }

  if (seam.forbid !== undefined) {
    const target = seam.kind === 'lit' ? text : extracted
    if (new RegExp(seam.forbid, 'u').test(target)) {
      throw fail(`forbid /${seam.forbid}/ casou (o DSH ganhou um campo que o plugin proíbe)`)
    }
  }

  return { text: extracted, line: lineAt(sourceText, positions[start] ?? 0) }
}

/**
 * Converte o catálogo compacto em objetos de seam (com `group` e `why`).
 * @param {string} catalog - catálogo `arquivo :: id = âncora ;; ...`.
 * @returns {Seam[]} seams resolvidos, na ordem do catálogo.
 */
function parseCatalog(catalog) {
  /** @type {Seam[]} */
  const seams = []
  for (const rawLine of catalog.trim().split('\n')) {
    const line = rawLine.trim()
    if (line === '') continue
    const fileSeparator = line.indexOf(' :: ')
    if (fileSeparator === -1) throw new Error(`catálogo inválido (sem " :: "): ${line.slice(0, 60)}`)
    const file = line.slice(0, fileSeparator)
    const items = line.slice(fileSeparator + 4).split(' ;; ')
    for (const item of items) {
      const equals = item.indexOf(' = ')
      if (equals === -1) throw new Error(`catálogo inválido (item sem " = "): ${item.slice(0, 60)}`)
      const id = item.slice(0, equals).trim()
      let anchor = item.slice(equals + 3).trim()
      /** @type {SeamKind} */
      let kind = 'lit'
      if (anchor.startsWith('I:')) {
        kind = 'iface'
        anchor = anchor.slice(2).trim()
      } else if (anchor.startsWith('T:')) {
        kind = 'type'
        anchor = anchor.slice(2).trim()
      } else if (anchor.startsWith('R:')) {
        kind = 'regex'
        anchor = anchor.slice(2).trim()
      } else {
        anchor = anchor.replace(/\s+/g, ' ').trim()
      }
      const group = id.slice(0, id.indexOf('.'))
      const why = GROUP_WHY[group]
      if (why === undefined) throw new Error(`catálogo inválido (grupo sem GROUP_WHY): ${id}`)
      /** @type {Seam} */
      const seam = { id, group, file, kind, anchor, why }
      const forbid = SEAM_FORBID[id]
      if (forbid !== undefined) seam.forbid = forbid
      seams.push(seam)
    }
  }
  return seams
}

/**
 * Catálogo de seams do plugin (a fonte do lock; ordem preservada).
 * @type {readonly Seam[]}
 */
export const SEAMS = Object.freeze(parseCatalog(CATALOG).map((seam) => Object.freeze(seam)))

/**
 * Lê a versão/describe/commit do checkout (informativo; nenhum teste a afirma).
 * @param {string} checkout - diretório do checkout do DSH.
 * @returns {ContractLock['dsh']} metadados informativos do DSH.
 */
function readDshInfo(checkout) {
  const manifest = JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8'))
  /** @param {string[]} args */
  const git = (args) => {
    try {
      return execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    } catch {
      return null
    }
  }
  return {
    version: typeof manifest.version === 'string' ? manifest.version : 'desconhecida',
    describe: git(['describe', '--tags', '--always']),
    commit: git(['rev-parse', 'HEAD']),
  }
}

/**
 * Monta o lock a partir do checkout, coletando TODOS os problemas.
 * @param {string} checkout - diretório do checkout do DSH.
 * @returns {{ lock?: ContractLock, problems: string[] }} lock ou problemas.
 */
function buildLock(checkout) {
  /** @type {LockedSeam[]} */
  const seams = []
  /** @type {string[]} */
  const problems = []
  for (const seam of SEAMS) {
    const filePath = join(checkout, seam.file)
    if (!existsSync(filePath)) {
      problems.push(`seam '${seam.id}' (${seam.file}): arquivo não existe no checkout`)
      continue
    }
    try {
      const { text, line } = extractSeam(readFileSync(filePath, 'utf8'), seam)
      seams.push({ id: seam.id, group: seam.group, file: seam.file, kind: seam.kind, anchor: seam.anchor, ...seam.forbid === undefined ? {} : { forbid: seam.forbid }, why: seam.why, line, text })
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
    }
  }
  if (problems.length > 0) return { problems }
  return {
    lock: { schema: 1, generator: 'scripts/gen-contract-lock.mjs', dsh: readDshInfo(checkout), seams },
    problems: [],
  }
}

/**
 * Quebra um texto longo em linhas de no máximo `width` caracteres (sem tabelas
 * GFM; a quebra só precisa ser determinística).
 * @param {string} text - texto.
 * @param {number} width - largura máxima.
 * @returns {string[]} linhas.
 */
function wrap(text, width) {
  /** @type {string[]} */
  const lines = []
  let current = ''
  for (const word of text.split(' ')) {
    if (current === '') current = word
    else if (`${current} ${word}`.length <= width) current += ` ${word}`
    else {
      lines.push(current)
      current = word
    }
  }
  if (current !== '') lines.push(current)
  return lines.length === 0 ? [''] : lines
}

/**
 * Gera `docs/CONTRACTS.md` de forma determinística a partir do lock e das
 * regras do lint. Sem tabelas GFM (os textos dos seams contêm `|`).
 * @param {ContractLock} lock - lock do contrato.
 * @param {readonly any[]} rules - catálogo do lint (`RULES`).
 * @returns {string} documento completo (termina em `\n`).
 */
export function renderDoc(lock, rules) {
  /** @type {string[]} */
  const lines = []
  const groups = [...new Set(lock.seams.map((seam) => seam.group))]
  lines.push('# Contratos do DSH (lock)')
  lines.push('')
  lines.push('> **Gerado por `scripts/gen-contract-lock.mjs` — não edite à mão.**')
  lines.push('>')
  lines.push('> Este documento e `contracts/dsh-contract.lock.json` são a forma executável do contrato')
  lines.push('> entre o plugin e o DSH (ROADMAP §4.4/§4.5): o T3 (`test/contract/dsh-source.test.ts`)')
  lines.push('> falha nomeando o *seam* quando o checkout muda, e `pnpm run lint:banned` impõe as')
  lines.push('> proibições da seção final sobre `src/`. O lock é a referência da F1-01 (`dsh-compat`),')
  lines.push('> da F4-04 (outros checkouts) e do F0-GATE.')
  lines.push('')
  lines.push('## Como regenerar')
  lines.push('')
  lines.push('Com um checkout do DSH **buildado** (somente leitura):')
  lines.push('')
  lines.push('```bash')
  lines.push('DSH_CHECKOUT=/caminho/do/checkout pnpm run gen:contract-lock')
  lines.push('git diff -- contracts/dsh-contract.lock.json docs/CONTRACTS.md   # revise CADA mudança')
  lines.push('```')
  lines.push('')
  lines.push('Regenerar é ato humano: revise o diff do lock antes de aceitar. Nunca edite este')
  lines.push('arquivo à mão — `test/unit/contract-lock-sync.test.ts` (roda no `pnpm test`, sem DSH)')
  lines.push('compara este documento byte a byte com `renderDoc(lock, RULES)`.')
  lines.push('')
  lines.push('Opções do gerador: `--checkout DIR` (sobrepõe `DSH_CHECKOUT`), `--print` (só imprime')
  lines.push('o lock) e `--shadow DIR` (cópia mínima do checkout para provas de adulteração).')
  lines.push('')
  lines.push('## Como ler uma falha do T3')
  lines.push('')
  lines.push('`pnpm run test:contract` roda com `DSH_CONTRACT_REQUIRED=1` e falha assim quando um')
  lines.push('seam muda no DSH:')
  lines.push('')
  lines.push("    Erro: seam '<id>' (<arquivo>) mudou no DSH — esperado «<texto do lock>» achado")
  lines.push('    «<texto atual>» — Solução: releia o contrato no checkout, ajuste')
  lines.push('    src/host/dsh-compat.ts (e as tarefas que o usam) e regenere com')
  lines.push('    pnpm run gen:contract-lock revisando o diff')
  lines.push('')
  lines.push('O teste T4 (`test/contract/dsh-runtime.test.ts`) confirma o comportamento em runtime')
  lines.push('real, importando o `lib/` do próprio checkout. Nenhum teste fixa a versão do DSH.')
  lines.push('')
  lines.push('## Ambiente')
  lines.push('')
  lines.push('- `DSH_CHECKOUT` — checkout do DSH usado pelo gerador e pelos testes de contrato')
  lines.push(`  (padrão: \`${DEFAULT_CHECKOUT}\`).`)
  lines.push('- `DSH_CONTRACT_CHECKOUT` — sobrepõe `DSH_CHECKOUT` nos testes de contrato (a F4-04')
  lines.push('  usa para rodar a matriz contra outros checkouts/versões).')
  lines.push('- `DSH_CONTRACT_REQUIRED=1` — checkout ausente/inválido ou sem `lib/` **falha** o teste')
  lines.push('  em vez de pular (é o que `pnpm run test:contract` define; o CI roda `pnpm test`')
  lines.push('  sem DSH e os arquivos de contrato pulam com mensagem).')
  lines.push('- `DSH_CONTRACT_SKIP_RANGE=1` — desliga SÓ a checagem de `engines.dsh` (não afeta os')
  lines.push('  seams); útil sem o `semver` do checkout (ex.: cópia `--shadow`).')
  lines.push('')
  lines.push('## Checkout de referência')
  lines.push('')
  lines.push(`- \`dsh.version\`: ${lock.dsh.version} — **informativo**; nenhum teste o afirma (sem pino de versão).`)
  lines.push(`- \`dsh.describe\`: ${lock.dsh.describe ?? '(sem git)'}`)
  lines.push(`- \`dsh.commit\`: ${lock.dsh.commit ?? '(sem git)'}`)
  lines.push(`- Seams: **${lock.seams.length}** em **${groups.length}** grupos.`)
  lines.push('')
  lines.push('## Grupos e seams')
  for (const group of groups) {
    const groupSeams = lock.seams.filter((seam) => seam.group === group)
    lines.push('')
    lines.push(`### ${group} — ${groupSeams[0]?.why ?? ''}`)
    lines.push('')
    for (const seam of groupSeams) {
      lines.push(`- \`${seam.id}\` — ${seam.file}:${seam.line} — \`${seam.text}\` — ${seam.why}`)
    }
  }
  lines.push('')
  lines.push('## Proibições (lint)')
  lines.push('')
  lines.push('Fonte: `RULES` em `scripts/lint-banned-apis.mjs`; impostas por `pnpm run lint:banned`')
  lines.push('em `src/**/*.{ts,tsx,js,mjs}` (exceto `*.d.ts`). A análise é por regex sobre o texto')
  lines.push('SEM comentários — não é análise semântica: alias de variável pode escapar e um `//`')
  lines.push('dentro de regex literal pode confundir o removedor. Waiver válido:')
  lines.push('`// lint-banned-ok(Rxx): <motivo com no mínimo 10 caracteres>` na mesma linha do')
  lines.push('achado ou na anterior. Não trate o lint como garantia: a prova comportamental é o T4.')
  lines.push('')
  lines.push('Escopos: `src` = todo `src/`; `host` = `src/index.ts`, `src/host/**` e `src/shared/**`.')
  for (const rule of rules) {
    lines.push('')
    lines.push(`### ${rule.id} — ${rule.name}`)
    lines.push('')
    if (rule.regex !== undefined) lines.push(`- Padrão: \`${rule.regex}\``)
    else lines.push(`- Verificação: ${rule.description ?? '(check sem descrição)'}`)
    lines.push(`- Escopo: \`${rule.scope}\``)
    lines.push(`- Allowlist: ${rule.allow.length === 0 ? '—' : rule.allow.map((path) => `\`${path}\``).join(', ')}`)
    lines.push(`- Solução: ${rule.fix}`)
    lines.push(`- Referência: ${rule.rc}`)
  }
  lines.push('')
  const text = lines.join('\n')
  return `${text}\n`
}

/**
 * Grava o lock e o documento no repositório.
 * @param {ContractLock} lock - lock.
 * @returns {void}
 */
function writeArtifacts(lock) {
  mkdirSync(dirname(LOCK_PATH), { recursive: true })
  mkdirSync(dirname(DOC_PATH), { recursive: true })
  writeFileSync(LOCK_PATH, `${JSON.stringify(lock, null, 2)}\n`, 'utf8')
  writeFileSync(DOC_PATH, renderDoc(lock, RULES), 'utf8')
}

/**
 * Copia a árvore mínima do checkout para provas de adulteração.
 * @param {string} checkout - checkout do DSH.
 * @param {ContractLock} lock - lock gerado.
 * @param {string} target - diretório de destino.
 * @returns {number} quantidade de arquivos copiados (sem contar o package.json).
 */
function writeShadow(checkout, lock, target) {
  if (existsSync(target) && readdirSync(target).length > 0) {
    throw new Error(`--shadow recusa diretório existente e não vazio: ${target}`)
  }
  mkdirSync(target, { recursive: true })
  copyFileSync(join(checkout, 'package.json'), join(target, 'package.json'))
  const files = [...new Set(lock.seams.map((seam) => seam.file))]
  for (const file of files) {
    const destination = join(target, file)
    mkdirSync(dirname(destination), { recursive: true })
    copyFileSync(join(checkout, file), destination)
  }
  return files.length
}

/** Mensagem de uso. */
const USAGE = `Uso: node scripts/gen-contract-lock.mjs [--checkout DIR] [--print] [--shadow DIR]

  --checkout DIR  checkout do DSH (padrão: DSH_CHECKOUT ou ${DEFAULT_CHECKOUT})
  --print         imprime o lock em stdout e não grava nada
  --shadow DIR    copia para DIR a árvore mínima do checkout (provas de adulteração)

Exit: 0 ok · 1 seam não casou (lista todos os problemas, sem gravar) · 2 uso/ambiente inválido`

/**
 * Ponto de entrada da CLI.
 * @param {string[]} argv - argumentos após o nome do script.
 * @returns {number} exit code.
 */
function main(argv) {
  /** @type {{ checkout?: string, print: boolean, shadow?: string }} */
  const options = { print: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--print') {
      options.print = true
    } else if (arg === '--checkout' || arg === '--shadow') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) {
        console.error(`Erro: ${arg} exige um diretório — Solução: use ${arg} <diretório>`)
        return 2
      }
      if (arg === '--checkout') options.checkout = value
      else options.shadow = value
      index += 1
    } else if (arg === '-h' || arg === '--help') {
      console.log(USAGE)
      return 0
    } else {
      console.error(`Erro: argumento inesperado: ${arg} — Solução: veja --help`)
      return 2
    }
  }
  if (options.print && options.shadow !== undefined) {
    console.error('Erro: --print e --shadow são exclusivos — Solução: escolha um modo de saída')
    return 2
  }

  const checkout = options.checkout ?? process.env.DSH_CHECKOUT ?? DEFAULT_CHECKOUT
  if (!existsSync(join(checkout, 'package.json'))) {
    console.error(`Erro: checkout do DSH não encontrado em ${checkout} — Solução: exporte DSH_CHECKOUT=<checkout buildado> ou use --checkout DIR`)
    return 2
  }

  const { lock, problems } = buildLock(checkout)
  if (lock === undefined) {
    console.error(`Erro: ${problems.length} seam(s) do catálogo não casaram no checkout ${checkout}:`)
    for (const problem of problems) console.error(`  - ${problem}`)
    console.error(' — Solução: releia o contrato no checkout; se o DSH mudou, ajuste SEAMS e regenere com pnpm run gen:contract-lock')
    return 1
  }

  if (options.print) {
    process.stdout.write(`${JSON.stringify(lock, null, 2)}\n`)
    return 0
  }
  if (options.shadow !== undefined) {
    try {
      const copied = writeShadow(checkout, lock, options.shadow)
      console.log(`gen-contract-lock: cópia mínima em ${options.shadow} (package.json + ${copied} arquivo(s))`)
      return 0
    } catch (error) {
      console.error(`Erro: ${error instanceof Error ? error.message : String(error)} — Solução: use um diretório novo/vazio`)
      return 2
    }
  }

  writeArtifacts(lock)
  const groups = new Set(lock.seams.map((seam) => seam.group)).size
  console.log(`gen-contract-lock: ${lock.seams.length} seams em ${groups} grupos → contracts/dsh-contract.lock.json, docs/CONTRACTS.md`)
  return 0
}

const isCli = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (isCli) process.exitCode = main(process.argv.slice(2))
