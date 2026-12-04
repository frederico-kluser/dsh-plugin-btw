/**
 * Gerador determinístico (PRNG seedado) de históricos de sessão do pai para os
 * testes de `src/host/snapshot.ts` (ROADMAP F1-02/§7.5; KPI K5). Zero
 * dependências de runtime do DSH — só `import type`; os casts
 * `as unknown as Message` ficam confinados a este helper de teste.
 *
 * `genHistory` monta históricos com as MESMAS formas que `deriveMessages()`
 * produz (nó 0 `system`, atualizações de `system`, `developer`, `user`,
 * `assistant` com `reasoning`/texto/`tool-call` e `tool` com `toolCallId`) e
 * cobre os cinco estados de cauda: ocioso, pedido em voo, assistant aberto sem
 * resultados, lote paralelo parcial e lote completo. `expectedCut` é um
 * segundo oráculo, independente da força bruta, do corte esperado.
 *
 * `corruptHistory` injeta exatamente uma corrupção por grupo fechado sorteado
 * (`drop-result`, `dup-result`, `dup-call`) e 0–2 `tool` órfãs em posições
 * aleatórias; `injected` conta cada unidade removível por
 * `sanitizeClosedOrphansDetailed`. `bruteForceMaxPrefix` é o oráculo O(n²) do
 * maior prefixo válido (só para teste).
 */

import type { Message, RequestMessage } from '@deepseek-ai/dsh-llm'
import { validateAgainstSerializerRules } from '../../src/host/snapshot.ts'

/** Estado da cauda do histórico gerado. */
export type TailKind =
  | 'idle'
  | 'in-flight-request'
  | 'open-no-results'
  | 'open-partial'
  | 'open-complete'

/** Os cinco estados de cauda, na ordem em que os testes alternam. */
export const TAIL_KINDS: readonly TailKind[] = [
  'idle',
  'in-flight-request',
  'open-no-results',
  'open-partial',
  'open-complete',
]

/** Um passo fechado: assistant com 1–4 calls + uma `tool` por call, em ordem. */
export interface ClosedGroup {
  /** Índice do assistant no array `messages`. */
  readonly start: number
  /** Ids das calls, na ordem do modelo. */
  readonly callIds: string[]
}

/** Histórico gerado + os oráculos que os testes usam. */
export interface GeneratedHistory {
  /** Mensagens na ordem da sessão (todas `Message` válidas do V4). */
  readonly messages: Message[]
  /** Cauda efetivamente gerada (sorteada quando não foi pedida). */
  readonly tailKind: TailKind
  /** Semente do PRNG (para reproduzir uma falha). */
  readonly seed: number
  /** Corte esperado do turno aberto, por construção. */
  readonly expectedCut: number
  /** Passos FECHADOS do histórico, para `corruptHistory`. */
  readonly closedGroups: ClosedGroup[]
}

/** Histórico corrompido + o número de unidades que a saneação deve remover. */
export interface CorruptedHistory {
  /** Mensagens corrompidas (cópias; o histórico de origem não é mutado). */
  readonly messages: Message[]
  /** Número de remoções esperadas em `sanitizeClosedOrphansDetailed`. */
  readonly injected: number
}

/**
 * PRNG mulberry32 padrão (determinístico e barato). A F1-06 pode passar a
 * exportar o mesmo helper em `test/helpers/prng.ts`; até lá, esta é a cópia
 * canônica do projeto para os testes.
 *
 * @param seed - semente inteira (32 bits).
 * @returns gerador uniforme em `[0, 1)`.
 */
export function mulberry32(seed: number): () => number {
  let a = seed | 0
  return () => {
    a |= 0
    a = a + 0x6D2B79F5 | 0
    let t = Math.imul(a ^ a >>> 15, 1 | a)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}

/** `RequestUserInput` final anexado ao histórico nos testes e no pedido lateral. */
export const USER_PROBE: RequestMessage = {
  role: 'user',
  content: [{ type: 'text', text: 'probe' }],
}

/** Índice inteiro uniforme em `[0, bound)`. */
const pick = (rand: () => number, bound: number): number => Math.floor(rand() * bound)

/**
 * Gera um histórico determinístico a partir da semente.
 *
 * @param options - `seed` obrigatória e `tailKind` opcional (sorteado quando ausente).
 * @returns mensagens, o `tailKind` usado, o corte esperado por construção e os grupos fechados.
 */
export function genHistory(options: { readonly seed: number; readonly tailKind?: TailKind }): GeneratedHistory {
  const { seed } = options
  const rand = mulberry32(seed)
  const tailKind = options.tailKind ?? TAIL_KINDS[pick(rand, TAIL_KINDS.length)]!
  const messages: Message[] = []
  const closedGroups: ClosedGroup[] = []
  let sequence = 0
  const nextId = (): string => `g${seed}-${sequence++}`
  const push = (message: object): void => {
    messages.push(message as unknown as Message)
  }
  const modelSource = (): object => ({ kind: 'model', provider: 'p', model: 'm' })
  const text = (value: string): object => ({ type: 'text', text: value })
  const reasoning = (): object => ({ type: 'reasoning', text: 'thinking' })
  const call = (): { readonly id: string; readonly block: object } => {
    const id = nextId()
    return { id, block: { type: 'tool-call', id, name: 'bash', arguments: '{}' } }
  }
  const pushSystem = (value: string): void => {
    push({ id: nextId(), role: 'system', content: [text(value)], source: { kind: 'system-prompt' } })
  }
  const pushUser = (value: string): void => {
    push({ id: nextId(), role: 'user', content: [text(value)], source: { kind: 'user' } })
  }
  const pushDeveloper = (): void => {
    push({ id: nextId(), role: 'developer', content: [text('tools updated')], source: { kind: 'tool-registry' } })
  }
  const pushTool = (callId: string): void => {
    push({ id: nextId(), role: 'tool', toolCallId: callId, content: [text(`result ${callId}`)], source: { kind: 'tool', callId } })
  }
  const pushAssistantText = (): void => {
    const content: object[] = []
    if (rand() < 0.5) content.push(reasoning())
    content.push(text('answer'))
    push({ id: nextId(), role: 'assistant', content, source: modelSource() })
  }
  const pushAssistantCalls = (count: number): string[] => {
    const content: object[] = []
    if (rand() < 0.5) content.push(reasoning())
    if (rand() < 0.3) content.push(text('calling tools'))
    const callIds: string[] = []
    for (let index = 0; index < count; index++) {
      const created = call()
      callIds.push(created.id)
      content.push(created.block)
    }
    push({ id: nextId(), role: 'assistant', content, source: modelSource() })
    return callIds
  }
  const pushStep = (): void => {
    const start = messages.length
    const callIds = pushAssistantCalls(1 + pick(rand, 4))
    for (const callId of callIds) pushTool(callId)
    closedGroups.push({ start, callIds })
  }

  pushSystem('system prompt')
  const turns = pick(rand, 6)
  for (let turn = 0; turn < turns; turn++) {
    if (rand() < 0.15) pushSystem(`system update ${turn}`)
    pushUser(`question ${turn}`)
    if (rand() < 0.3) pushDeveloper()
    const steps = pick(rand, 4)
    for (let step = 0; step < steps; step++) pushStep()
    pushAssistantText()
  }

  let expectedCut = messages.length
  if (tailKind === 'in-flight-request') {
    if (rand() < 0.5) pushStep()
    pushUser('current question')
    expectedCut = messages.length
  } else if (tailKind === 'open-no-results') {
    pushUser('current question')
    expectedCut = messages.length
    pushAssistantCalls(1 + pick(rand, 4))
  } else if (tailKind === 'open-partial') {
    pushUser('current question')
    expectedCut = messages.length
    const callIds = pushAssistantCalls(2 + pick(rand, 3))
    const answered = 1 + pick(rand, callIds.length - 1)
    for (let index = 0; index < answered; index++) pushTool(callIds[index]!)
  } else if (tailKind === 'open-complete') {
    pushUser('current question')
    const callIds = pushAssistantCalls(1 + pick(rand, 4))
    for (const callId of callIds) pushTool(callId)
    expectedCut = messages.length
  }
  return { messages, tailKind, seed, expectedCut, closedGroups }
}

/**
 * Corrompe um histórico gerado: em ~50% dos grupos fechados aplica UMA
 * corrupção (`drop-result` remove uma `tool`, `dup-result` duplica uma `tool`,
 * `dup-call` repete um bloco `tool-call`) e insere 0–2 `tool` órfãs (id novo)
 * em posições aleatórias. Cada unidade injetada corresponde a exatamente uma
 * remoção na saneação de um histórico fechado.
 *
 * @param history - histórico saído de `genHistory`.
 * @param seed - semente do PRNG das corrupções (reproduz a falha).
 * @returns as mensagens corrompidas e o número de unidades injetadas.
 */
export function corruptHistory(history: GeneratedHistory, seed: number): CorruptedHistory {
  const rand = mulberry32(seed)
  const messages = history.messages
  interface Corruption {
    readonly kind: 'drop-result' | 'dup-result' | 'dup-call'
    readonly index: number
  }
  const corruptions = new Map<number, Corruption>()
  let injected = 0
  for (const group of history.closedGroups) {
    if (rand() >= 0.5) continue
    const roll = rand()
    const kind = roll < 1 / 3 ? 'drop-result' : roll < 2 / 3 ? 'dup-result' : 'dup-call'
    let index = -1
    if (kind !== 'dup-call') {
      const runIndices: number[] = []
      for (let cursor = group.start + 1; cursor < messages.length && messages[cursor]!.role === 'tool'; cursor++) {
        runIndices.push(cursor)
      }
      index = runIndices[pick(rand, runIndices.length)]!
    }
    corruptions.set(group.start, { kind, index })
    injected += 1
  }
  const output: Message[] = []
  let currentGroup: number | undefined
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!
    if (message.role === 'assistant') {
      currentGroup = index
      const corruption = corruptions.get(index)
      if (corruption === undefined || corruption.kind !== 'dup-call') {
        output.push(message)
        continue
      }
      const content = [...message.content]
      const callIndex = content.findIndex(block => block.type === 'tool-call')
      content.push(content[callIndex]!)
      output.push({ ...message, content })
      continue
    }
    if (message.role === 'tool') {
      const corruption = currentGroup === undefined ? undefined : corruptions.get(currentGroup)
      if (corruption !== undefined && corruption.kind === 'drop-result' && corruption.index === index) continue
      output.push(message)
      if (corruption !== undefined && corruption.kind === 'dup-result' && corruption.index === index) output.push(message)
      continue
    }
    currentGroup = undefined
    output.push(message)
  }
  const orphans = pick(rand, 3)
  for (let orphan = 0; orphan < orphans; orphan++) {
    const callId = `orphan-call-${seed}-${orphan}`
    const message = {
      id: `orphan-message-${seed}-${orphan}`,
      role: 'tool',
      toolCallId: callId,
      content: [{ type: 'text', text: 'orphan' }],
      source: { kind: 'tool', callId },
    }
    output.splice(pick(rand, output.length + 1), 0, message as unknown as Message)
    injected += 1
  }
  return { messages: output, injected }
}

/**
 * Oráculo O(n²): maior `k` tal que `validateAgainstSerializerRules([...m.slice(0, k), USER_PROBE]).ok`.
 *
 * @param messages - histórico a testar.
 * @returns o comprimento do maior prefixo válido (`0..messages.length`).
 */
export function bruteForceMaxPrefix(messages: readonly Message[]): number {
  let best = 0
  for (let length = 0; length <= messages.length; length++) {
    if (validateAgainstSerializerRules([...messages.slice(0, length), USER_PROBE]).ok) best = length
  }
  return best
}
