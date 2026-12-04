/**
 * Corte balanceado puro do histórico do pai, réplica das validações de
 * tool-call do serializador DeepSeek e saneamento de órfãos em turnos
 * fechados (ROADMAP F1-02; ADR-08; RC-02/RC-10; requisitos R5, P2, A3, N3).
 *
 * Funções PURAS: sem `await`, sem sessão, sem rede e sem import de runtime do
 * DSH — só `import type` (o contrato fica em `contracts/dsh-contract.lock.json`
 * e nos testes de contrato T3/T4). O prefixo devolvido é
 * `messages.slice(0, cut)` com as MESMAS referências das mensagens do pai
 * (paridade byte-a-byte para o KV-cache); o sufixo do pedido lateral é o único
 * ponto que varia.
 *
 * Regras replicadas do serializador (`llm-deepseek/src/serialize.ts`):
 * `developer`/`system` são adiados e não participam do pareamento; `user` e
 * `assistant` sem conteúdo de fio são pulados; turnos adjacentes do mesmo papel
 * de fio fundem; e as quatro validações (linhas 136/140/142/146) são aplicadas
 * sobre a projeção. As guardas `UNSUPPORTED_CONTENT` do serializador real ficam
 * fora deste módulo de propósito (cobertas pela F1-09).
 */

import type {
  AssistantMessage,
  ContentBlock,
  Message,
  RequestMessage,
  ToolCallBlock,
  ToolResultMessage,
} from '@deepseek-ai/dsh-llm'

/** Um `tool-call` reconhecido por `type` (sem `switch` exaustivo: o V4 é extensível). */
const isCall = (block: { readonly type: string }): block is ToolCallBlock => block.type === 'tool-call'

/** Índice da primeira mensagem `tool` a partir de `from`, ou `messages.length` quando não há. */
const firstToolIndex = (messages: readonly Message[], from: number): number => {
  for (let index = from; index < messages.length; index++) {
    if (messages[index]!.role === 'tool') return index
  }
  return messages.length
}

/** Uma chamada do assistant que ainda não tem `tool` correspondente na cauda descartada. */
export interface PendingCall {
  /** Id emitido pelo modelo (`ToolCallId` como string). */
  readonly id: string
  /** Nome da ferramenta pedida (ex.: `bash`). */
  readonly name: string
}

/** Resultado do corte: prefixo estável, cauda descartada e chamadas ainda pendentes. */
export interface BalancedPrefix {
  /** `messages.slice(0, cut)` — as MESMAS referências (prefixo byte-idêntico ao do pai). */
  readonly prefix: readonly Message[]
  /** Quantidade de mensagens enviadas (`prefix.length`). */
  readonly cut: number
  /** `messages.slice(cut)` — o descartado (assistant aberto, resultados parciais, órfãos finais). */
  readonly tail: readonly Message[]
  /** `tail.length`. */
  readonly droppedTail: number
  /** Calls do ÚLTIMO assistant de `tail`, na ordem do modelo, 1ª ocorrência por id, sem `tool` em `tail`. */
  readonly pendingCalls: readonly PendingCall[]
}

/** Resultado da validação: `ok` ou a primeira falha, com a linha e o texto exatos do serializador. */
export type ValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly line: 136 | 140 | 142 | 146; readonly reason: string }

/** Resultado detalhado do saneamento de órfãos em turnos fechados (contagens para asserções). */
export interface SanitizeResult {
  /** Mensagens saneadas; é o PRÓPRIO array de entrada quando nada mudou. */
  readonly messages: readonly Message[]
  /** `false` quando nenhuma mensagem foi removida, descartada ou clonada. */
  readonly changed: boolean
  /** Blocos `tool-call` removidos de assistants (respostas ausentes/duplicadas). */
  readonly removedCalls: number
  /** Mensagens `tool` removidas (órfãs soltas, respostas sem call e duplicatas). */
  readonly removedResults: number
  /** Assistants descartados por ficarem sem conteúdo (`content.length === 0`). */
  readonly droppedAssistants: number
}

/** Textos EXATOS das validações de pareamento do serializador DeepSeek. */
const REASON_DUPLICATE_CALL_ID = 'DeepSeek Messages duplicate tool call id'
const REASON_RESULT_WITHOUT_CALL = 'DeepSeek Messages tool result has no matching call'
const REASON_CALLS_NEED_RESULTS = 'DeepSeek Messages tool calls need immediate results'
const REASON_UNRESOLVED_TOOLS = 'DeepSeek Messages history ends with unresolved tools'

/**
 * Maior prefixo de `messages` que o serializador DeepSeek aceita com um
 * `user` final anexado — o corte balanceado do turno aberto (R5, ADR-08).
 *
 * Precondição documentada: tudo ANTES do último `assistant` já é um prefixo
 * válido (é o que `deriveMessages()` garante em repouso). Olha só a cauda a
 * partir do último `assistant`, então o custo é O(k), k = mensagens depois
 * dele — nunca O(n) para o histórico fechado. Um id repetido no próprio
 * assistant (linha 136), um assistant sem calls (fechado) e um `tool` órfão
 * são tratados: nada depois do primeiro defeito é válido.
 *
 * @param messages - histórico derivado do pai, na ordem da sessão.
 * @returns o comprimento do prefixo válido (`0..messages.length`).
 */
export function balancedPrefixLength(messages: readonly Message[]): number {
  const n = messages.length
  let last = n - 1
  while (last >= 0 && messages[last]!.role !== 'assistant') last--
  if (last < 0) return firstToolIndex(messages, 0)
  const ids = (messages[last] as AssistantMessage).content.filter(isCall).map(block => block.id as string)
  const wanted = new Set(ids)
  if (wanted.size !== ids.length) return last
  if (ids.length === 0) return firstToolIndex(messages, last + 1)
  const answered = new Set<string>()
  let best = last
  for (let index = last + 1; index < n; index++) {
    const message = messages[index]!
    if (message.role === 'tool') {
      if (!wanted.has(message.toolCallId) || answered.has(message.toolCallId)) break
      answered.add(message.toolCallId)
    }
    if (answered.size === wanted.size) best = index + 1
  }
  return best
}

/**
 * `balancedPrefixLength` mais os dados que o pedido lateral precisa: o
 * prefixo (mesmas referências), a cauda descartada e as calls ainda pendentes
 * (para o resumo factual da mensagem final, R5).
 *
 * @param messages - histórico derivado do pai, na ordem da sessão.
 * @returns o corte, o prefixo, a cauda e as calls pendentes do último assistant da cauda.
 */
export function balancedPrefix(messages: readonly Message[]): BalancedPrefix {
  const cut = balancedPrefixLength(messages)
  const prefix = messages.slice(0, cut)
  const tail = messages.slice(cut)
  const pendingCalls: PendingCall[] = []
  let lastAssistant = -1
  for (let index = tail.length - 1; index >= 0; index--) {
    if (tail[index]!.role === 'assistant') {
      lastAssistant = index
      break
    }
  }
  if (lastAssistant >= 0) {
    const answered = new Set<string>()
    for (const message of tail) {
      if (message.role === 'tool') answered.add(message.toolCallId)
    }
    const seen = new Set<string>()
    const assistant = tail[lastAssistant] as AssistantMessage
    for (const block of assistant.content) {
      if (!isCall(block)) continue
      const id = block.id as string
      if (seen.has(id)) continue
      seen.add(id)
      if (answered.has(id)) continue
      pendingCalls.push({ id, name: block.name })
    }
  }
  return { prefix, cut, tail, droppedTail: tail.length, pendingCalls }
}

/** Turno de fio projetado: `tool` vira `user` e o papel oposto inicia um turno novo. */
interface WireTurn {
  readonly role: 'assistant' | 'user'
  readonly calls: string[]
  readonly results: string[]
}

/**
 * `true` quando o assistant projeta conteúdo de fio (texto não vazio,
 * `reasoning` ou `tool-call`). Bloco imagem/arquivo/`plugin:*` conta como
 * conteúdo: o serializador real ou o emite ou o recusa com `UNSUPPORTED_CONTENT`
 * — nunca o "pula" como faz com texto vazio.
 */
const hasAssistantWireContent = (content: readonly ContentBlock[]): boolean => {
  for (const block of content) {
    if (block.type === 'reasoning') return true
    if (block.type === 'tool-call') return true
    if (block.type === 'text') {
      if (block.text.length > 0) return true
      continue
    }
    return true
  }
  return false
}

/**
 * `true` quando o `user` projeta conteúdo de fio: texto não vazio, ou bloco
 * imagem/arquivo/desconhecido. `reasoning`, `tool-call` e texto vazio são
 * pulados pelo serializador e não geram mensagem de fio.
 */
const hasUserWireContent = (content: readonly ContentBlock[]): boolean => {
  for (const block of content) {
    if (block.type === 'reasoning') continue
    if (block.type === 'tool-call') continue
    if (block.type === 'text') {
      if (block.text.length > 0) return true
      continue
    }
    return true
  }
  return false
}

/** Acrescenta (ou funde, quando o papel de fio repete) um turno na projeção. */
const appendWireTurn = (
  turns: WireTurn[],
  role: 'assistant' | 'user',
  calls: string[],
  results: string[],
): void => {
  const previous = turns[turns.length - 1]
  if (previous !== undefined && previous.role === role) {
    previous.calls.push(...calls)
    previous.results.push(...results)
    return
  }
  turns.push({ role, calls: [...calls], results: [...results] })
}

/** Projeta o histórico para a sequência de turnos de fio que o serializador valida. */
const projectWireTurns = (messages: readonly RequestMessage[]): WireTurn[] => {
  const turns: WireTurn[] = []
  for (const message of messages) {
    if (message.role === 'system' || message.role === 'developer') continue
    if (message.role === 'tool') {
      appendWireTurn(turns, 'user', [], [message.toolCallId as string])
      continue
    }
    if (message.role === 'user') {
      if (hasUserWireContent(message.content)) appendWireTurn(turns, 'user', [], [])
      continue
    }
    if (hasAssistantWireContent(message.content)) {
      const calls: string[] = []
      for (const block of message.content) {
        if (isCall(block)) calls.push(block.id as string)
      }
      appendWireTurn(turns, 'assistant', calls, [])
    }
  }
  return turns
}

/**
 * Réplica em duas fases das validações de tool-call do serializador DeepSeek
 * (`serialize.ts:118-146`): (a) projeta o histórico para mensagens de fio
 * (descarta `system`/`developer`, pula mensagens sem conteúdo de fio, funde
 * adjacentes do mesmo papel e converte `tool` em resultado de `user`); (b)
 * varre a sequência aplicando as linhas 136 (id duplicado), 140 (resultado sem
 * call), 142 (calls sem resultado imediato) e 146 (histórico termina com calls
 * pendentes), devolvendo a PRIMEIRA falha com o texto exato do serializador.
 *
 * `ok` significa apenas "sem violação de pareamento de tool-call": as guardas
 * de conteúdo não representável (`UNSUPPORTED_CONTENT`) ficam fora do escopo
 * (F1-09). A projeção espelha o serializador inclusive na fusão de
 * `RequestUserInput` no último `user`.
 *
 * @param messages - histórico + `RequestUserInput` final (o pedido lateral completo).
 * @returns `ok` ou a primeira falha, com linha e texto do serializador.
 */
export function validateAgainstSerializerRules(messages: readonly RequestMessage[]): ValidationResult {
  const turns = projectWireTurns(messages)
  let pending = new Set<string>()
  for (const turn of turns) {
    if (turn.role === 'assistant') {
      pending = new Set(turn.calls)
      if (pending.size !== turn.calls.length) {
        return { ok: false, line: 136, reason: REASON_DUPLICATE_CALL_ID }
      }
      continue
    }
    for (const id of turn.results) {
      if (!pending.delete(id)) return { ok: false, line: 140, reason: REASON_RESULT_WITHOUT_CALL }
    }
    if (pending.size > 0) return { ok: false, line: 142, reason: REASON_CALLS_NEED_RESULTS }
  }
  if (pending.size > 0) return { ok: false, line: 146, reason: REASON_UNRESOLVED_TOOLS }
  return { ok: true }
}

/**
 * Saneia órfãos de tool-call tratando TODO assistant como turno fechado
 * (ADR-08; caso #13790): remove `tool` que não pertence à corrida contígua
 * imediatamente após um assistant, remove de cada assistant as calls sem
 * resultado nessa corrida (e as duplicadas), remove os resultados duplicados e
 * descarta o assistant que ficar sem conteúdo. Blocos que não são `tool-call`
 * (inclusive `plugin:*` e `reasoning`) ficam intactos.
 *
 * **Padrão de uso:** chame só sobre `balancedPrefix(messages).prefix` — nunca
 * sobre um histórico com passo vivo. O caminho feliz é zero cópias: o prefixo
 * byte-idêntico ao do pai é sempre preferido e esta função só entra se
 * `validateAgainstSerializerRules([...prefix, userInput])` falhar. Sanear
 * quebra a identidade do prefixo a partir do 1º órfão, o que é aceitável
 * porque o pai já está quebrado (e é melhor que truncar tudo depois do órfão).
 *
 * Mensagens alteradas são clonadas (`{ ...m, content }`) porque as originais
 * vêm congeladas; `source.replayState` é preservado como está (o serializador
 * degrada com aviso). Mensagens sem alteração mantêm a MESMA referência e,
 * quando nada muda, o próprio array de entrada é devolvido.
 *
 * @param messages - histórico FECHADO (prefixo já cortado) do pai.
 * @returns mensagens saneadas, o indicador `changed` e as contagens de remoção.
 */
export function sanitizeClosedOrphansDetailed(messages: readonly Message[]): SanitizeResult {
  const output: Message[] = []
  let changed = false
  let removedCalls = 0
  let removedResults = 0
  let droppedAssistants = 0
  let index = 0
  while (index < messages.length) {
    const message = messages[index]!
    if (message.role !== 'assistant') {
      if (message.role === 'tool') {
        // R1: fora da corrida contígua de tool logo após um assistant.
        removedResults += 1
        changed = true
        index += 1
        continue
      }
      output.push(message)
      index += 1
      continue
    }
    const assistant = message
    let runEnd = index + 1
    while (runEnd < messages.length && messages[runEnd]!.role === 'tool') runEnd += 1
    const runIds = new Set<string>()
    for (let runIndex = index + 1; runIndex < runEnd; runIndex++) {
      runIds.add((messages[runIndex] as ToolResultMessage).toolCallId as string)
    }
    // R2: dentro do assistant, manter só a 1ª ocorrência de cada id respondido na corrida.
    const keptCalls = new Set<string>()
    const content: ContentBlock[] = []
    for (const block of assistant.content) {
      if (!isCall(block)) {
        content.push(block)
        continue
      }
      const id = block.id as string
      if (!runIds.has(id) || keptCalls.has(id)) {
        removedCalls += 1
        changed = true
        continue
      }
      keptCalls.add(id)
      content.push(block)
    }
    // R3: na corrida, manter só a 1ª tool de cada id mantido.
    const run: Message[] = []
    const answered = new Set<string>()
    for (let runIndex = index + 1; runIndex < runEnd; runIndex++) {
      const tool = messages[runIndex] as ToolResultMessage
      const id = tool.toolCallId as string
      if (!keptCalls.has(id) || answered.has(id)) {
        removedResults += 1
        changed = true
        continue
      }
      answered.add(id)
      run.push(tool)
    }
    if (content.length === 0) {
      droppedAssistants += 1
      changed = true
    } else if (content.length !== assistant.content.length) {
      changed = true
      output.push({ ...assistant, content })
    } else {
      output.push(assistant)
    }
    output.push(...run)
    index = runEnd
  }
  const result = { changed, removedCalls, removedResults, droppedAssistants }
  if (!changed) return { messages, ...result }
  return { messages: output, ...result }
}

/**
 * Forma curta de `sanitizeClosedOrphansDetailed` (devolve só as mensagens).
 *
 * @param messages - histórico FECHADO (prefixo já cortado) do pai.
 * @returns as mensagens saneadas (o mesmo array quando nada muda).
 */
export function sanitizeClosedOrphans(messages: readonly Message[]): readonly Message[] {
  return sanitizeClosedOrphansDetailed(messages).messages
}
