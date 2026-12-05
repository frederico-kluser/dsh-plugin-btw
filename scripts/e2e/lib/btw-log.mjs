/**
 * scripts/e2e/lib/btw-log.mjs — oráculos de MUNDO sobre o JSONL persistido do pai.
 *
 * O JSONL do DSH (`session.v<N>.jsonl[.zstd]`, layout
 * `<root>/<projeto>/<idDaSessão>/session.v4.jsonl.zstd`) é a prova de que o
 * `/btw` NÃO escreveu na sessão-pai (R2/G7): as fases guardam o `sha256` do
 * texto descomprimido antes e depois da pergunta lateral e exigem igualdade.
 *
 * ## Por que não basta `zlib.zstdDecompressSync(buffer)` (achado da F2-08)
 *
 * O backend de persistência do DSH 0.2.3-alpha.3 usa um container de FRAMES
 * Zstandard CONCATENADOS (um frame por *batch* durável — cabeçalho + lotes;
 * `packages/session/session-persistence-jsonl/src/zstd.ts`). Medido no Mac:
 * em um log com vários lotes (32 842 B) o `zstdDecompressSync` da API pública
 * devolve SÓ o primeiro frame (238 B / 1 linha), enquanto `zstd -dc` devolve os
 * 113 243 B completos — sem erro, portanto um "fallback no catch" não corrige.
 * `readLogText()` escaneia a estrutura de frames (mesmo scanner do DSH,
 * reimplementado aqui porque o checkout é somente leitura e a API pública do
 * Node não expõe os bytes consumidos), descomprime cada frame completo e
 * IGNORA um frame final truncado (leitura concorrente com a escrita). O
 * binário `zstd -dc` fica como último recurso quando a estrutura não é
 * reconhecida. Coberto por `test/e2e/sessions.test.ts` (frames concatenados e
 * frame truncado).
 *
 * ## `stableLog` e a corrida da persistência
 *
 * O arquivo atrasa em relação à memória: `stableLog(root, id)` relê até
 * `reads` leituras IGUAIS (padrão 3, a cada `quietMs` = 500 ms, teto
 * `timeoutMs` = 15 s) e devolve `{ id, sha256, text, events, types }`. Nenhuma
 * fase compara `sha256` logo depois de um evento: espera `settled()` do mock
 * (inclui auxiliares, p.ex. o título) e o log estável.
 *
 * @module btw-log
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { zstdDecompressSync } from 'node:zlib'

/** Nome de um log de sessão reconhecido por {@link listSessionLogs}. */
const LOG_NAME = /^session\.v\d+\.jsonl(\.zstd)?$/
/** Magic do frame Zstandard (`ZSTD_MAGICNUMBER`). */
const ZSTD_MAGIC = 0xfd2fb528
/** Teto de bytes descomprimidos de UM log (um JSONL de sessão real fica bem abaixo). */
const MAX_TEXT_BYTES = 64 * 1024 * 1024

/**
 * Lista recursivamente os arquivos de um diretório (nunca lança: diretório
 * ausente/inacessível devolve lista vazia — a fase decide se é falha).
 * @param {string} dir - diretório.
 * @returns {string[]} caminhos completos.
 */
function walk(dir) {
  /** @type {string[]} */
  const files = []
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return files
  }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walk(full))
    else files.push(full)
  }
  return files.sort()
}

/**
 * Lista os logs de sessão sob `root` (recursivo; um por sessão materializada).
 * @param {string} root - `$E2E_SESSIONS_DIR`.
 * @returns {{ id: string, dir: string, file: string, compressed: boolean }[]}
 *   `id` = nome do diretório da sessão (`session-…`), que é o próprio
 *   `sessionId` do DSH (valor de `[data-conversation-session]`).
 */
export function listSessionLogs(root) {
  /** @type {{ id: string, dir: string, file: string, compressed: boolean }[]} */
  const logs = []
  for (const file of walk(root)) {
    const name = basename(file)
    if (!LOG_NAME.test(name)) continue
    logs.push({ id: basename(dirname(file)), dir: dirname(file), file, compressed: name.endsWith('.zstd') })
  }
  return logs
}

/**
 * Varre a estrutura de frames Zstandard CONCATENADOS sem descomprimir os blocos.
 * Cópia adaptada de `scanZstdFrames` do DSH (checkout somente leitura): um frame
 * final truncado (leitura durante a escrita) NÃO é erro — o prefixo completo é
 * usado e o resto ignorado.
 * @param {Buffer} buffer - bytes atuais do arquivo.
 * @returns {{ frames: { start: number, end: number }[], tornStart?: number }}
 * @throws {Error} estrutura corrompida (magic/bloco reservado inválido).
 */
function scanZstdFrames(buffer) {
  /** @type {{ start: number, end: number }[]} */
  const frames = []
  let offset = 0
  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 4) return { frames, tornStart: start }
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) {
      throw new Error(`frame Zstandard inválido no byte ${offset}`)
    }
    offset += 4
    if (offset === buffer.length) return { frames, tornStart: start }
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 0x18) !== 0) throw new Error(`bit reservado do frame no byte ${offset - 1}`)
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 0x20) !== 0
    const checksum = (descriptor & 0x04) !== 0
    const dictionaryFlag = descriptor & 0x03
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    if (buffer.length - offset < remainingHeaderBytes) return { frames, tornStart: start }
    offset += remainingHeaderBytes
    for (;;) {
      if (buffer.length - offset < 3) return { frames, tornStart: start }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 0x03
      const blockSize = blockHeader >>> 3
      if (blockType === 0x03) throw new Error(`tipo de bloco reservado no byte ${offset - 3}`)
      const payloadBytes = blockType === 0x01 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) return { frames, tornStart: start }
      offset += payloadBytes
      if (lastBlock) break
    }
    if (checksum) {
      if (buffer.length - offset < 4) return { frames, tornStart: start }
      offset += 4
    }
    frames.push({ start, end: offset })
  }
  return { frames }
}

/**
 * Texto descomprimido do log: frames completos concatenados (um frame truncado
 * no fim é ignorado), com `zstd -dc` como último recurso.
 * @param {string} file - caminho do `.jsonl[.zstd]`.
 * @returns {string} o texto (vazio se o arquivo ainda não tem frame completo).
 */
export function readLogText(file) {
  if (!file.endsWith('.zstd')) {
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return ''
    }
  }
  let buffer
  try {
    buffer = readFileSync(file)
  } catch {
    return ''
  }
  let scan
  try {
    scan = scanZstdFrames(buffer)
  } catch {
    scan = undefined
  }
  if (scan !== undefined) {
    /** @type {Buffer[]} */
    const chunks = []
    for (const frame of scan.frames) {
      try {
        chunks.push(zstdDecompressSync(buffer.subarray(frame.start, frame.end)))
      } catch {
        // Frame estruturalmente completo mas ilegível: trata como fim instável
        // (a próxima leitura, já estável, o recupera quando o lote fechar).
        break
      }
    }
    const text = Buffer.concat(chunks).toString('utf8')
    return text.length > MAX_TEXT_BYTES ? text.slice(0, MAX_TEXT_BYTES) : text
  }
  // Estrutura não reconhecida: o binário concatena frames; se ele também não
  // conseguir, resta a leitura single-frame (logs pequenos de uma escrita só).
  try {
    return execFileSync('zstd', ['-dcq', file], { encoding: 'utf8', maxBuffer: MAX_TEXT_BYTES })
  } catch {
    try {
      return zstdDecompressSync(buffer).toString('utf8')
    } catch {
      return ''
    }
  }
}

/**
 * Eventos de um log: uma linha JSON por evento; linha inválida/parcial vira
 * `{ type: '__invalid__' }` (nunca lança — é leitura concorrente com a escrita).
 * @param {string} file - caminho do `.jsonl[.zstd]`.
 * @returns {{ type: string, [key: string]: unknown }[]} os eventos.
 */
export function readEvents(file) {
  const text = readLogText(file)
  /** @type {{ type: string, [key: string]: unknown }[]} */
  const events = []
  for (const line of text.split('\n')) {
    if (line === '') continue
    try {
      const event = JSON.parse(line)
      if (event !== null && typeof event === 'object' && typeof event.type === 'string') events.push(event)
      else events.push({ type: '__invalid__' })
    } catch {
      events.push({ type: '__invalid__' })
    }
  }
  return events
}

/**
 * Localiza o log de UMA sessão pelo id (nome do diretório da sessão).
 * @param {string} root - `$E2E_SESSIONS_DIR`.
 * @param {string} id - `sessionId` (`session-<uuid>`).
 * @returns {{ id: string, dir: string, file: string, compressed: boolean } | undefined}
 *   a entrada (a última encontrada, caso o projeto tenha mudado).
 */
export function findSessionLog(root, id) {
  let found
  for (const entry of listSessionLogs(root)) if (entry.id === id) found = entry
  return found
}

/**
 * Resolve o log da sessão em tela: igualdade exata do id, sufixo (o atributo
 * `data-conversation-session` pode vir sem o prefixo) e, por último, o log mais
 * recente (instância nova tem uma sessão só).
 * @param {string} root - `$E2E_SESSIONS_DIR`.
 * @param {string | null} [id] - `sessionId` em tela.
 * @returns {{ id: string, dir: string, file: string, compressed: boolean } | undefined}
 *   o log, ou `undefined` quando não há nenhum.
 */
export function resolveSessionLog(root, id) {
  const logs = listSessionLogs(root)
  if (logs.length === 0) return undefined
  if (typeof id === 'string' && id !== '') {
    const exact = logs.filter((entry) => entry.id === id).pop()
    if (exact !== undefined) return exact
    const suffix = logs.filter((entry) => entry.id.endsWith(id)).pop()
    if (suffix !== undefined) return suffix
  }
  return logs[logs.length - 1]
}

/**
 * Relê o log até `reads` leituras IGUAIS (barreira de persistência — nunca um
 * `sleep` fixo).
 * @param {string} root - `$E2E_SESSIONS_DIR`.
 * @param {string} id - `sessionId`.
 * @param {{ quietMs?: number, reads?: number, timeoutMs?: number }} [options] -
 *   intervalo entre leituras, leituras iguais necessárias e teto total.
 * @returns {Promise<{ id: string, file: string, sha256: string, text: string,
 *   events: { type: string, [key: string]: unknown }[], types: string[] }>}
 * @throws {Error} timeout sem estabilizar (com o formato de erro do projeto).
 */
export async function stableLog(root, id, options = {}) {
  const quietMs = options.quietMs ?? 500
  const reads = options.reads ?? 3
  const timeoutMs = options.timeoutMs ?? 15000
  const deadline = Date.now() + timeoutMs
  let previous
  let equal = 0
  for (;;) {
    const entry = findSessionLog(root, id)
    if (entry === undefined) {
      if (Date.now() >= deadline) {
        throw new Error(
          `Erro: log da sessão ${id} não apareceu em ${timeoutMs} ms em ${root} — Solução: a sessão foi materializada? rode a fase de novo com o diagnóstico do relatório`,
        )
      }
      await delay(quietMs)
      continue
    }
    const text = readLogText(entry.file)
    const sha256 = createHash('sha256').update(text).digest('hex')
    if (sha256 === previous) equal += 1
    else {
      previous = sha256
      equal = 1
    }
    if (equal >= reads) {
      const events = readEvents(entry.file)
      return { id, file: entry.file, sha256, text, events, types: events.map((event) => event.type) }
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `Erro: log da sessão ${id} não estabilizou (${reads} leituras iguais) em ${timeoutMs} ms — Solução: confira a persistência do DSH e o relatório da fase`,
      )
    }
    await delay(quietMs)
  }
}

/**
 * Espera o log da sessão satisfazer `pred(events)` (condição com timeout — nunca
 * `sleep` fixo).
 * @param {string} root - `$E2E_SESSIONS_DIR`.
 * @param {string} id - `sessionId`.
 * @param {(events: { type: string, [key: string]: unknown }[]) => unknown} pred -
 *   predicado (valor verdadeiro = condição atingida).
 * @param {number} [timeoutMs] - teto total.
 * @returns {Promise<{ type: string, [key: string]: unknown }[]>} os eventos lidos.
 * @throws {Error} timeout (com o formato de erro do projeto).
 */
export async function waitLog(root, id, pred, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const entry = findSessionLog(root, id)
    const events = entry === undefined ? [] : readEvents(entry.file)
    try {
      if (pred(events)) return events
    } catch {
      /* predicado que lança conta como "ainda não" */
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `Erro: timeout de ${timeoutMs} ms esperando o log da sessão ${id} (${root}) — Solução: confira o servidor e o relatório da fase`,
      )
    }
    await delay(100)
  }
}

/**
 * Quantas sessões têm log materializado sob `root` (R2: o `/btw` não cria nem
 * apaga sessões).
 * @param {string} root - `$E2E_SESSIONS_DIR`.
 * @returns {number} o número de logs.
 */
export function countSessions(root) {
  return listSessionLogs(root).length
}
