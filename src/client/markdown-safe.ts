/**
 * Sanitizador de Markdown do cartão `/btw` (F2-04, PASSO 1; N5/RC-35/ADR-14).
 *
 * O renderizador do DSH bloqueia HTML cru e protocolos perigosos, mas **imagens
 * `http(s)` absolutas CARREGAM** (rastreamento; `MarkdownText.tsx:185-187`), e
 * protocolos como `ftp:`/`tel:` passam pelo `sanitizeUrl`. Por isso a
 * pré-sanitização é NOSSA: a entrada do renderizador nunca contém nó `image`,
 * `imageReference` nem `html`, e todo `link`/`definition` sobrevivente tem URL
 * absoluta `http`/`https`/`mailto` sem credenciais.
 *
 * O algoritmo trabalha por **edições locais no FONTE** (nunca re-serializa o
 * mdast): preserva a formatação e muda o mínimo. Até {@link MAX_ROUNDS} rodadas
 * até o ponto fixo; cada rodada reparseia com a MESMA base GFM do DSH
 * (`mdast-util-from-markdown` + GFM). A segunda passada de cada rodada é um
 * passe de documento que escapa `<` e `![` em texto vivo — cobre tag parcial
 * no meio do *stream* e o texto que um bloco `html` engolia (ao ser escapado
 * ele vira parágrafo e expõe construções Markdown que a rodada seguinte
 * neutraliza).
 *
 * Propriedades obrigatórias: **total** (nunca lança), determinística,
 * **idempotente** (`sanitize(sanitize(x)) === sanitize(x)`), texto benigno
 * inalterado byte a byte e custo ≈ 1 parse no caso comum. Qualquer falha
 * (edição sobreposta, árvore que não verifica, 4 rodadas sem ponto fixo) cai
 * na **falha fechada**: o texto inteiro vira um bloco de código cercado, que o
 * renderizador exibe como texto literal.
 */

import type { Root, RootContent } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'

/** Rodadas máximas até o ponto fixo (o protótipo precisou de 2 no pior caso). */
export const MAX_ROUNDS = 4

/** Teto de uma URL sobrevivente (destinos maiores são inertes e viram texto). */
const MAX_URL_LENGTH = 4096

/** Caracteres de controle C0/C1 + DEL: uma URL com qualquer um é recusada. */
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u

/** Protocolos permitidos em links e definições. */
const SAFE_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:', 'mailto:'])

/** Opções internas (só os testes injetam um parser falso — MS6). */
export interface SanitizeOptions {
  /** Parser alternativo (testes de falha fechada); o padrão é a base GFM do DSH. */
  readonly parser?: (text: string) => Root
}

/** Contadores da sanitização (os de edição são da 1.ª rodada). */
export interface SanitizeReport {
  /** Nós `image`/`imageReference` encontrados na 1.ª rodada. */
  readonly images: number
  /** Nós `html` (bloco ou inline) encontrados na 1.ª rodada. */
  readonly html: number
  /** Nós `link` cujos delimitadores foram removidos por URL insegura. */
  readonly links: number
  /** Definições removidas por URL insegura. */
  readonly definitions: number
  /** Rodadas executadas até o ponto fixo (ou {@link MAX_ROUNDS} na falha). */
  readonly rounds: number
  /** `true` quando o resultado é a falha fechada (bloco de código). */
  readonly failedClosed: boolean
}

/** Resultado da sanitização com o relatório. */
export interface SanitizeResult {
  /** Texto seguro para o renderizador de Markdown. */
  readonly text: string
  /** Contadores da sanitização. */
  readonly report: SanitizeReport
}

/** Uma substituição local no fonte. */
interface Edit {
  readonly start: number
  readonly end: number
  readonly text: string
}

/** Intervalo de offsets protegido do passe de documento. */
interface Range {
  readonly start: number
  readonly end: number
}

/** Contadores acumulados da 1.ª rodada. */
interface RoundCounters {
  images: number
  html: number
  links: number
  definitions: number
}

/** Cria a árvore mdast com a base GFM do DSH (`singleTilde: false`). */
function parseGfm(text: string): Root {
  return fromMarkdown(text, {
    extensions: [gfm({ singleTilde: false })],
    mdastExtensions: [gfmFromMarkdown()],
  })
}

/**
 * Converte um destino de link/imagem em URL segura absoluta, ou `undefined`.
 *
 * `trim`; recusa vazio, mais de 4096 caracteres, qualquer caractere de
 * controle C0/C1, URL não absoluta (`new URL` SEM base: relativa e `//host`
 * caem), protocolo fora de `http`/`https`/`mailto`, credenciais no *userinfo*
 * e `http(s)` sem hostname. Devolve o `href` normalizado do parser de URL.
 * @param dest - destino vindo do mdast (entidades já decodificadas).
 * @returns a URL segura, ou `undefined`.
 */
export function toSafeUrl(dest: string): string | undefined {
  if (typeof dest !== 'string') return undefined
  const trimmed = dest.trim()
  if (trimmed === '' || trimmed.length > MAX_URL_LENGTH) return undefined
  if (CONTROL_CHARS.test(trimmed)) return undefined
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return undefined
  }
  if (!SAFE_PROTOCOLS.has(url.protocol)) return undefined
  if (url.username !== '' || url.password !== '') return undefined
  if ((url.protocol === 'http:' || url.protocol === 'https:') && url.hostname === '') return undefined
  return url.href
}

/**
 * Escapa um texto da **gramática inline** do Markdown (individualmente cada
 * caractere de sintaxe recebe uma barra invertida).
 * @param value - texto cru (ex.: `alt` de uma imagem).
 * @returns o texto que o parser lê como texto literal.
 */
function escapeInline(value: string): string {
  return value.replace(/[\\`*_\[\]<>&!~|]/gu, (char) => `\\${char}`)
}

/**
 * Codifica os caracteres que quebrariam um destino entre parênteses.
 * @param href - URL absoluta já validada por {@link toSafeUrl}.
 * @returns o destino seguro para `[texto](destino)`.
 */
function encodeDestination(href: string): string {
  return href.replace(/\(/gu, '%28').replace(/\)/gu, '%29').replace(/\|/gu, '%7C')
}

/**
 * Offsets de um nó **com `position`** (nós criados por transformação de
 * autolink literal não têm — pular é obrigatório para não duplicar o texto).
 * @param node - nó mdast.
 * @param sourceLength - comprimento do fonte (sanidade do intervalo).
 * @returns os offsets, ou `undefined` quando o nó não é editável.
 */
function offsetsOf(node: Root | RootContent, sourceLength: number): Range | undefined {
  const position = node.position
  const start = position?.start.offset
  const end = position?.end.offset
  if (typeof start !== 'number' || typeof end !== 'number') return undefined
  if (start < 0 || end > sourceLength || end < start) return undefined
  return { start, end }
}

/**
 * Offsets dos filhos editáveis (com `position`) de um nó, em ordem.
 * @param children - filhos do nó.
 * @param sourceLength - comprimento do fonte.
 * @returns os intervalos posicionados.
 */
function positionedChildren(children: readonly RootContent[], sourceLength: number): readonly Range[] {
  const ranges: Range[] = []
  for (const child of children) {
    const range = offsetsOf(child, sourceLength)
    if (range !== undefined) ranges.push(range)
  }
  return ranges
}

/**
 * Coleta uma edição por nó, descendo a árvore.
 *
 * Regras (ROADMAP F2-04/PASSO 1): `html` escapa cada `<` do trecho; `image` fora
 * de link vira link (URL válida) ou só o `alt` escapado; `image` dentro de link
 * vira só o `alt`; `imageReference` perde o `!`; `definition` insegura é
 * apagada; `link` inseguro perde só os delimitadores e segue visitando o texto;
 * `code`/`inlineCode` nunca são alterados nem descidos. Nós sem `position` são
 * pulados mas os filhos continuam sendo visitados.
 * @param node - nó atual.
 * @param source - fonte completo.
 * @param edits - saída das edições.
 * @param counters - contadores (só na 1.ª rodada).
 * @param inLink - `true` dentro de `link`/`linkReference`.
 */
function collectEdits(
  node: Root | RootContent,
  source: string,
  edits: Edit[],
  counters: RoundCounters | undefined,
  inLink: boolean,
): void {
  if (node.type === 'code' || node.type === 'inlineCode') return
  const span = offsetsOf(node, source.length)
  switch (node.type) {
    case 'html': {
      if (counters !== undefined) counters.html += 1
      if (span !== undefined) {
        edits.push({
          start: span.start,
          end: span.end,
          text: source.slice(span.start, span.end).replace(/</gu, '&lt;'),
        })
      }
      return
    }
    case 'image': {
      if (counters !== undefined) counters.images += 1
      const alt = typeof node.alt === 'string' ? node.alt : ''
      if (span === undefined) return
      if (inLink) {
        edits.push({ start: span.start, end: span.end, text: escapeInline(alt) })
        return
      }
      const safe = toSafeUrl(node.url)
      if (safe === undefined) {
        edits.push({ start: span.start, end: span.end, text: escapeInline(alt) })
        return
      }
      const label = alt === '' ? safe : alt
      edits.push({
        start: span.start,
        end: span.end,
        text: `[${escapeInline(label)}](${encodeDestination(safe)})`,
      })
      return
    }
    case 'imageReference': {
      if (counters !== undefined) counters.images += 1
      if (span === undefined) return
      const raw = source.slice(span.start, span.end)
      edits.push({ start: span.start, end: span.end, text: raw.startsWith('!') ? raw.slice(1) : raw })
      return
    }
    case 'definition': {
      if (span !== undefined && toSafeUrl(node.url) === undefined) {
        if (counters !== undefined) counters.definitions += 1
        edits.push({ start: span.start, end: span.end, text: '' })
      }
      return
    }
    case 'link': {
      if (span !== undefined && toSafeUrl(node.url) === undefined) {
        if (counters !== undefined) counters.links += 1
        const children = positionedChildren(node.children, source.length)
        const first = children[0]
        const last = children[children.length - 1]
        if (first === undefined || last === undefined) {
          edits.push({ start: span.start, end: span.end, text: '' })
          return
        }
        // Remove só `[` e `](url)`/`<` e `>`: o texto filho continua vivo.
        if (first.start > span.start) edits.push({ start: span.start, end: first.start, text: '' })
        if (last.end < span.end) edits.push({ start: last.end, end: span.end, text: '' })
      }
      for (const child of node.children) collectEdits(child, source, edits, counters, true)
      return
    }
    case 'linkReference': {
      for (const child of node.children) collectEdits(child, source, edits, counters, true)
      return
    }
    default: {
      const children = (node as { readonly children?: readonly RootContent[] }).children
      if (!Array.isArray(children)) return
      for (const child of children) collectEdits(child, source, edits, counters, inLink)
      return
    }
  }
}

/**
 * Aplica edições em uma passada (ordem crescente); sobreposição é erro
 * (⇒ falha fechada).
 * @param source - fonte original.
 * @param edits - edições coletadas.
 * @returns o texto editado.
 */
function applyEdits(source: string, edits: readonly Edit[]): string {
  const sorted = [...edits].sort((left, right) => left.start - right.start || left.end - right.end)
  const parts: string[] = []
  let cursor = 0
  for (const edit of sorted) {
    if (edit.start < 0 || edit.end > source.length || edit.end < edit.start) {
      throw new Error('edição inválida')
    }
    if (edit.start < cursor) throw new Error('edição sobreposta')
    parts.push(source.slice(cursor, edit.start), edit.text)
    cursor = edit.end
  }
  parts.push(source.slice(cursor))
  return parts.join('')
}

/**
 * Intervalos protegidos do passe de documento: `code`/`inlineCode` e links
 * cuja fonte começa por `<` (autolink angular legítimo).
 * @param node - nó atual.
 * @param source - fonte correspondente à árvore.
 * @param ranges - saída dos intervalos.
 */
function collectProtectedRanges(
  node: Root | RootContent,
  source: string,
  ranges: Range[],
): void {
  if (node.type === 'code' || node.type === 'inlineCode') {
    const span = offsetsOf(node, source.length)
    if (span !== undefined) ranges.push(span)
    return
  }
  if (node.type === 'link') {
    const span = offsetsOf(node, source.length)
    if (span !== undefined && source.startsWith('<', span.start)) {
      ranges.push(span)
      return
    }
  }
  const children = (node as { readonly children?: readonly RootContent[] }).children
  if (!Array.isArray(children)) return
  for (const child of children) collectProtectedRanges(child, source, ranges)
}

/**
 * Ordena e funde intervalos (robustez para intervalos aninhados).
 * @param ranges - intervalos candidatos.
 * @returns intervalos disjuntos em ordem crescente.
 */
function mergeRanges(ranges: readonly Range[]): readonly Range[] {
  if (ranges.length < 2) return ranges
  const sorted = [...ranges].sort((left, right) => left.start - right.start || left.end - right.end)
  const merged: Range[] = []
  let current = sorted[0]
  if (current === undefined) return merged
  for (let index = 1; index < sorted.length; index += 1) {
    const next = sorted[index]
    if (next === undefined) continue
    if (next.start <= current.end) {
      current = { start: current.start, end: Math.max(current.end, next.end) }
      continue
    }
    merged.push(current)
    current = next
  }
  merged.push(current)
  return merged
}

/**
 * Conta as barras invertidas imediatamente antes de `index`.
 * @param text - fonte.
 * @param index - posição do caractere.
 * @returns o número de barras consecutivas.
 */
function backslashesBefore(text: string, index: number): number {
  let count = 0
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) count += 1
  return count
}

/**
 * Passe de documento: fora dos intervalos protegidos, escapa todo `<` seguido
 * de `[A-Za-z!/?]` para `&lt;` e todo `![` ainda não escapado (número PAR de
 * barras antes — nunca duplicar a barra de um `\![` já escapado) para `\![`.
 * @param text - fonte da rodada.
 * @param ranges - intervalos protegidos (disjuntos).
 * @returns o texto com os escapes do passe.
 */
function escapeDocument(text: string, ranges: readonly Range[]): string {
  const parts: string[] = []
  let last = 0
  let rangeIndex = 0
  for (let index = 0; index < text.length; index += 1) {
    while (rangeIndex < ranges.length && (ranges[rangeIndex]?.end ?? 0) <= index) rangeIndex += 1
    const range = ranges[rangeIndex]
    if (range !== undefined && index >= range.start && index < range.end) continue
    const char = text[index]
    const next = text[index + 1]
    if (char === '<' && next !== undefined && /[A-Za-z!/?]/u.test(next)) {
      parts.push(text.slice(last, index), '&lt;')
      last = index + 1
      continue
    }
    if (char === '!' && next === '[' && backslashesBefore(text, index) % 2 === 0) {
      parts.push(text.slice(last, index), '\\!')
      last = index + 1
    }
  }
  parts.push(text.slice(last))
  return parts.join('')
}

/**
 * Verifica a árvore: nenhum `image`/`imageReference`/`html`, e todo
 * `link`/`definition` cuja URL parseia como absoluta passa por
 * {@link toSafeUrl}. URL que NÃO parseia (relativa, vazia, malformada) é
 * inerte no renderizador do DSH e é aceita.
 * @param node - nó atual.
 */
function verifyTree(node: Root | RootContent): void {
  switch (node.type) {
    case 'image':
    case 'imageReference':
    case 'html':
      throw new Error(`nó ${node.type} sobreviveu à sanitização`)
    case 'link':
    case 'definition': {
      let absolute = false
      try {
        // `new URL` sem base: relativa e malformada lançam (⇒ inertes).
        void new URL(node.url)
        absolute = true
      } catch {
        absolute = false
      }
      if (absolute && toSafeUrl(node.url) === undefined) {
        throw new Error('link inseguro sobreviveu à sanitização')
      }
      break
    }
    default:
      break
  }
  const children = (node as { readonly children?: readonly RootContent[] }).children
  if (!Array.isArray(children)) return
  for (const child of children) verifyTree(child)
}

/**
 * Monta a falha fechada: bloco de código cercado com cerca maior que qualquer
 * sequência de crases do texto.
 * @param text - texto original.
 * @returns o bloco seguro (o renderizador exibe tudo como literal).
 */
function fallbackCodeBlock(text: string): string {
  let longest = 0
  const runs = text.match(/`+/gu)
  if (runs !== null) {
    for (const run of runs) longest = Math.max(longest, run.length)
  }
  const fence = '`'.repeat(Math.max(3, longest + 1))
  const body = text.endsWith('\n') ? text : `${text}\n`
  return `${fence}\n${body}${fence}\n`
}

/**
 * Laço de sanitização (total só quando o chamador captura; a API pública
 * sempre devolve um resultado).
 * @param source - fonte original.
 * @param parser - parser da gramática (injetável nos testes).
 * @returns texto sanitizado + relatório.
 */
function sanitizeInternal(source: string, parser: (text: string) => Root): SanitizeResult {
  const counters: RoundCounters = { images: 0, html: 0, links: 0, definitions: 0 }
  let text = source
  /** Árvore já parseada do texto da próxima rodada (evita reparse idêntico). */
  let cachedTree: Root | undefined
  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    const tree = cachedTree ?? parser(text)
    cachedTree = undefined
    const edits: Edit[] = []
    collectEdits(tree, text, edits, round === 1 ? counters : undefined, false)
    let candidate = text
    let candidateTree = tree
    if (edits.length > 0) {
      candidate = applyEdits(text, edits)
      candidateTree = parser(candidate)
    }
    const ranges = mergeRanges(collectRanges(candidateTree, candidate))
    const escaped = escapeDocument(candidate, ranges)
    if (escaped === text) {
      // Ponto fixo: a árvore DESTA rodada é a árvore do texto devolvido.
      verifyTree(tree)
      return {
        text: escaped,
        report: { ...counters, rounds: round, failedClosed: false },
      }
    }
    // A próxima rodada reprocessa o MESMO texto que acabou de ser parseado:
    // se o passe de documento não mudou nada, reaproveita a árvore; se além
    // disso não há edição pendente e a árvore verifica, o ponto fixo já foi
    // alcançado e a rodada seguinte seria uma repetição exata.
    if (escaped === candidate) {
      const pending: Edit[] = []
      collectEdits(candidateTree, candidate, pending, undefined, false)
      if (pending.length === 0) {
        verifyTree(candidateTree)
        return {
          text: candidate,
          report: { ...counters, rounds: Math.min(MAX_ROUNDS, round + 1), failedClosed: false },
        }
      }
      cachedTree = candidateTree
    }
    text = escaped
  }
  throw new Error('sanitização sem ponto fixo')
}

/**
 * Atalho para {@link collectProtectedRanges} num array novo.
 * @param tree - árvore do texto.
 * @param source - fonte correspondente.
 * @returns os intervalos protegidos disjuntos.
 */
function collectRanges(tree: Root, source: string): readonly Range[] {
  const ranges: Range[] = []
  collectProtectedRanges(tree, source, ranges)
  return ranges
}

/**
 * Sanitiza Markdown e devolve os contadores (úteis nos testes/diagnóstico).
 * Nunca lança: qualquer falha vira a falha fechada (bloco de código).
 * @param source - Markdown de entrada.
 * @param options - opções internas (parser injetável).
 * @returns o texto seguro e o relatório.
 */
export function sanitizeMarkdownWithReport(source: string, options: SanitizeOptions = {}): SanitizeResult {
  const text = typeof source === 'string' ? source : ''
  try {
    return sanitizeInternal(text, options.parser ?? parseGfm)
  } catch {
    return {
      text: fallbackCodeBlock(text),
      report: { images: 0, html: 0, links: 0, definitions: 0, rounds: MAX_ROUNDS, failedClosed: true },
    }
  }
}

/**
 * Sanitiza Markdown para o renderizador do cartão.
 * @param source - Markdown de entrada.
 * @returns o texto seguro (idempotente e benigno-preservante).
 */
export function sanitizeMarkdown(source: string): string {
  return sanitizeMarkdownWithReport(source).text
}
