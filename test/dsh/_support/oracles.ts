/**
 * Oráculos de MUNDO da matriz F5-01 (ROADMAP F5-01, PASSO 1): assinatura
 * estável de eventos de sessão, regras do serializador reimplementadas a
 * partir da FONTE (`llm-deepseek/src/serialize.ts:131-146`, traduzidas para as
 * mensagens do DSH) e leitura de árvore de arquivos com hash.
 *
 * Regras:
 * - **nada do `src/host/snapshot.ts`** é importado: `serializerRulesOk` é um
 *   oráculo INDEPENDENTE (a matriz existe para pegar o plugin em falta);
 * - `eventSignature` remove `time`/ids gerados (eventos de duas execuções do
 *   MESMO cenário são comparáveis) preservando o que o turno decide: tipo,
 *   nome de ferramenta, texto, `toolCallId` e `reason.kind`;
 * - leitura de disco apenas leitura (nunca escreve).
 */

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/** Evento de sessão estrutural (o que o teste precisa; sem valor do DSH). */
export interface RecordedEvent {
  /** Tipo durável (`turn/start`, `tool/call`, …). */
  readonly type: string
  /** Payload durável (JSON). */
  readonly data: Record<string, unknown>
}

/** Tipo de mensagem no nível pré-serializador (subconjunto de `RequestMessage`). */
export interface WireMessageLike {
  readonly role?: unknown
  readonly content?: unknown
  readonly toolCallId?: unknown
  readonly tool_use_id?: unknown
}

/** Resultado do oráculo de regras do serializador. */
export type SerializerVerdict = { readonly ok: true } | { readonly ok: false; readonly reason: string }

/** Hex sha256 de um texto UTF-8. */
export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Extrai um texto de bloco `text` (vazio quando não é texto). */
function textOf(block: unknown): string {
  if (typeof block !== 'object' || block === null) return ''
  const shape = block as { readonly type?: unknown; readonly text?: unknown }
  return shape.type === 'text' && typeof shape.text === 'string' ? shape.text : ''
}

/**
 * Extrai os fatos ESTÁVEIS de um evento de sessão: tipo + o que o turno
 * decidiu (nome de ferramenta, texto, `toolCallId`, `reason.kind`), sem
 * `time`, `seq`, ids de assistente/mensagem nem timestamps.
 * @param event - evento capturado por `ctx.on('session/event')`.
 * @returns a assinatura de uma linha.
 */
export function eventSignature(event: RecordedEvent): string {
  const data = event.data
  switch (event.type) {
    case 'tool/call': {
      return `${event.type}:${String(data['name'])}:${String(data['callId'])}`
    }
    case 'tool/result': {
      const message = (data['message'] ?? {}) as { readonly toolCallId?: unknown }
      return `${event.type}:${String(message.toolCallId)}`
    }
    case 'assistant/message': {
      const message = (data['message'] ?? {}) as { readonly content?: unknown }
      const blocks = Array.isArray(message.content) ? message.content : []
      const text = blocks.map(textOf).join('')
      const interrupted = data['interrupted'] === true ? ':interrupted' : ''
      return `${event.type}:${text}${interrupted}`
    }
    case 'user/message': {
      const content = data['content']
      const blocks = Array.isArray(content) ? content : []
      const text = blocks.map(textOf).join('')
      const source = (data['source'] ?? {}) as { readonly kind?: unknown }
      return `${event.type}:${String(source.kind ?? '')}:${text}`
    }
    case 'turn/end': {
      const reason = (data['reason'] ?? {}) as { readonly kind?: unknown }
      return `${event.type}:${String(reason.kind ?? '')}`
    }
    case 'turn/start':
    case 'step/start':
    case 'step/end':
    case 'request/header':
    case 'system/message':
    case 'developer/message':
    default:
      return event.type
  }
}

/** Assinaturas de uma lista de eventos, na ordem. */
export function eventSignatures(events: readonly RecordedEvent[]): string[] {
  return events.map(eventSignature)
}

/** Chamadas `tool-call` de UM assistant (conteúdo de mensagem do DSH). */
function callIdsOf(message: { readonly content?: unknown }): string[] {
  const blocks = Array.isArray(message.content) ? message.content : []
  const ids: string[] = []
  for (const block of blocks) {
    if (typeof block !== 'object' || block === null) continue
    const shape = block as { readonly type?: unknown; readonly id?: unknown }
    if (shape.type === 'tool-call') ids.push(String(shape.id))
  }
  return ids
}

/** `role` de uma mensagem (string ou vazio). */
function roleOf(message: WireMessageLike): string {
  return typeof message.role === 'string' ? message.role : ''
}

/**
 * Oráculo INDEPENDENTE das quatro validações de pareamento do serializador
 * DeepSeek (`llm-deepseek/src/serialize.ts:131-146`), traduzidas para as
 * mensagens do DSH:
 *
 * 1. id de chamada duplicado ⇒ falha (`duplicate tool call id`);
 * 2. resultado `role:'tool'` sem chamada pendente ⇒ falha (`tool result has no
 *    matching call`);
 * 3. chamadas de um assistant precisam de resultados IMEDIATOS: um assistant
 *    com chamadas pendentes seguido de mensagem não-`tool` ⇒ falha;
 * 4. histórico termina com chamadas pendentes ⇒ falha (`ends with unresolved
 *    tools`).
 * @param messages - mensagens do pedido (sem o prompt lateral de sufixo).
 * @returns `ok` ou a razão da primeira violação.
 */
export function serializerRulesOk(messages: readonly WireMessageLike[]): SerializerVerdict {
  let pending = new Set<string>()
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index] as WireMessageLike
    const role = roleOf(message)
    if (role === 'assistant') {
      if (pending.size > 0) {
        return { ok: false, reason: `assistant at ${index} while calls pending: ${[...pending].join(',')}` }
      }
      const ids = callIdsOf(message as { readonly content?: unknown })
      const next = new Set<string>()
      for (const id of ids) {
        if (next.has(id)) return { ok: false, reason: `duplicate tool call id "${id}"` }
        next.add(id)
      }
      pending = next
      continue
    }
    if (role === 'tool') {
      const id = String(message.toolCallId)
      if (!pending.delete(id)) return { ok: false, reason: `tool result has no matching call "${id}"` }
      continue
    }
    if (pending.size > 0) {
      return { ok: false, reason: `tool calls need immediate results (pending ${[...pending].join(',')} at ${index})` }
    }
  }
  if (pending.size > 0) return { ok: false, reason: `history ends with unresolved tools (${[...pending].join(',')})` }
  return { ok: true }
}

/** Um arquivo da árvore: caminho relativo, modo POSIX, bytes e sha256. */
export interface TreeFile {
  /** Caminho relativo à raiz (separador `/`). */
  readonly path: string
  /** Modo POSIX (`stat.mode & 0o777`). */
  readonly mode: number
  /** Tamanho em bytes. */
  readonly bytes: number
  /** sha256 do conteúdo (lido como UTF-8). */
  readonly sha256: string
}

/**
 * Lista recursivamente TUDO sob um diretório (arquivos e subdiretórios), com
 * modo, tamanho e hash — o oráculo de "nenhum arquivo novo" (K4) e do diretório
 * privado do C8.
 * @param dir - raiz (ausente ⇒ lista vazia).
 * @returns entradas ordenadas por caminho.
 */
export function readdirTree(dir: string): TreeFile[] {
  const out: TreeFile[] = []
  const walk = (absolute: string): void => {
    let entries
    try {
      entries = readdirSync(absolute, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(absolute, entry.name)
      const path = relative(dir, full).split('\\').join('/')
      if (entry.isDirectory()) {
        out.push({ path: `${path}/`, mode: statSync(full).mode & 0o777, bytes: 0, sha256: '' })
        walk(full)
        continue
      }
      const stat = statSync(full)
      out.push({ path, mode: stat.mode & 0o777, bytes: stat.size, sha256: sha256(readFileSync(full, 'utf8')) })
    }
  }
  walk(dir)
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/**
 * Hash estável de uma árvore: `sha256` de `(caminho relativo + '\\0' + bytes)`
 * de cada arquivo, em ordem — o `persistedSha256` do `fingerprint()`.
 * @param dir - raiz (ausente ⇒ hash da lista vazia).
 * @returns o sha256 agregado.
 */
export function treeSha256(dir: string): string {
  const hash = createHash('sha256')
  for (const file of readdirTree(dir)) {
    if (file.path.endsWith('/')) continue
    hash.update(file.path, 'utf8')
    hash.update('\0', 'utf8')
    hash.update(readFileSync(join(dir, file.path), 'utf8'), 'utf8')
    hash.update('\0', 'utf8')
  }
  return hash.digest('hex')
}
