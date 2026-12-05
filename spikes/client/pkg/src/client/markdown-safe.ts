/**
 * Pré-sanitizador de Markdown do cartão (RC-35/E9, ADR-14): o `MarkdownText`
 * do DSH já bloqueia HTML cru e protocolos perigosos, MAS imagens `http(s)`
 * absolutas CARREGAM. Este módulo roda ANTES do render e remove o vetor:
 *
 * - nós-imagem Markdown e tags `<img>` (o canário do E9 provou o carregamento);
 * - `data:`, `javascript:`, `vbscript:` e `blob:` em destinos de link;
 * - blocos `<script>`/HTML cru (virariam texto literal no render, mas o spike
 *   não deixa o parser nem ver a tag).
 *
 * A defesa é em profundidade: o E9 também inspeciona o DOM (`img`/`script`/
 * `a[href^="javascript:"]` dentro de `[data-btw-card]`).
 */
export function sanitizeMarkdown(text: string): string {
  let out = text
  // Imagem Markdown: `![alt](destino)` — inclusive título opcional entre aspas.
  out = out.replace(/!\[[^\]]*\]\([^)]*\)/gu, '[imagem removida]')
  // HTML de imagem (o vetor real do RC-35).
  out = out.replace(/<img\b[^>]*>/giu, '[imagem removida]')
  // Blocos de script inteiros.
  out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, '[script removido]')
  // Qualquer outra tag HTML crua deixa de ser tag: vira texto literal.
  out = out.replace(/<\/?[a-z][^>]*>/giu, (tag) => tag.replace(/</gu, '&lt;').replace(/>/gu, '&gt;'))
  // Destinos de link perigosos.
  out = out.replace(/\]\(\s*(?:data|javascript|vbscript|blob):[^)]*\)/giu, '](#)')
  // Definições de link em referência + autolinks com protocolo perigoso.
  out = out.replace(/^\[[^\]]+\]:\s*(?:data|javascript|vbscript|blob):.*$/gimu, '[link removido]')
  out = out.replace(/<(?:data|javascript|vbscript|blob):[^>]*>/giu, '')
  return out
}
