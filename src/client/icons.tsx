/**
 * Glifos do cartão do `/btw` (redesign de UX): SVG inline, 16×16, traço
 * `currentColor` de 1,25 px com pontas arredondadas — a mesma gramática visual
 * dos ícones de produto do DSH, mas **desenhados aqui**. O plugin não depende do
 * *sprite* do tema (ids `dsw-icon-*` não são API pública — G5): se o tema mudar,
 * os botões continuam com ícone.
 *
 * Só elementos React (nada de `dangerouslySetInnerHTML`, nada de URL), sempre
 * `aria-hidden`: o nome acessível de cada botão vem do texto do próprio botão
 * (rótulo visível ou `.dsh-btw-sr`).
 */

import type { ReactNode } from 'react'

/** Nome de um glifo do cartão. */
export type GlyphName =
  | 'side'
  | 'copy'
  | 'insert'
  | 'trash'
  | 'branch'
  | 'expand'
  | 'collapse'
  | 'hide'
  | 'show'
  | 'close'
  | 'stop'
  | 'retry'
  | 'chevron'
  | 'think'
  | 'warning'
  | 'check'
  | 'open'
  | 'send'
  | 'spinner'

/**
 * Desenho de cada glifo (filhos do `<svg>`). Elementos React são descritores
 * imutáveis: a mesma instância pode ser renderizada em vários lugares.
 */
const ARTWORK: Readonly<Record<GlyphName, ReactNode>> = {
  // Marca do plugin: balão contornado + balão preenchido (eco do icon.svg).
  side: (
    <>
      <path d="M4.25 2.75h5.5a2 2 0 0 1 2 2v2.5a2 2 0 0 1-2 2H7.1L4.75 11V9.25h-.5a2 2 0 0 1-2-2v-2.5a2 2 0 0 1 2-2z" />
      <path
        className="dsh-btw-glyph-accent"
        d="M9.75 7.75h2.5a2 2 0 0 1 2 2v1.5a2 2 0 0 1-2 2H12v1.5l-2-1.5h-.25a2 2 0 0 1-2-2v-1.5a2 2 0 0 1 2-2z"
        fill="currentColor"
        stroke="none"
      />
    </>
  ),
  copy: (
    <>
      <rect x="2.25" y="5.25" width="8.5" height="8.5" rx="1.75" />
      <path d="M5.25 5.25V4A1.75 1.75 0 0 1 7 2.25h5A1.75 1.75 0 0 1 13.75 4v5A1.75 1.75 0 0 1 12 10.75h-1.25" />
    </>
  ),
  // Inserir no rascunho: a seta entra num CAMPO de texto fechado (com uma linha
  // de texto), não numa bandeja aberta — a bandeja leria como "baixar arquivo".
  insert: (
    <>
      <path d="M8 1.75v5.75" />
      <path d="M5.75 5.25L8 7.5l2.25-2.25" />
      <rect x="2.25" y="9.5" width="11.5" height="4.75" rx="1.5" />
      <path d="M4.75 11.875h4" />
    </>
  ),
  trash: (
    <>
      <path d="M2.75 4.25h10.5" />
      <path d="M6.25 4.25V3c0-.41.34-.75.75-.75h2c.41 0 .75.34.75.75v1.25" />
      <path d="M4 4.25l.62 8.25c.06.7.64 1.25 1.35 1.25h4.06c.7 0 1.29-.55 1.35-1.25L12 4.25" />
      <path d="M6.75 7v4M9.25 7v4" />
    </>
  ),
  // "Continuar noutro lugar": o fio desvia para um subagente.
  branch: (
    <>
      <path d="M4 2.25v4.5a3.5 3.5 0 0 0 3.5 3.5h6" />
      <path d="M10.75 7.5l2.75 2.75L10.75 13" />
    </>
  ),
  expand: (
    <>
      <path d="M9.5 2.75h3.75V6.5" />
      <path d="M13.25 2.75L9 7" />
      <path d="M6.5 13.25H2.75V9.5" />
      <path d="M2.75 13.25L7 9" />
    </>
  ),
  // Recolher o expandido: o inverso exato do `expand` (setas para dentro).
  collapse: (
    <>
      <path d="M9 3.25V7h3.75" />
      <path d="M13.25 2.75L9 7" />
      <path d="M7 12.75V9H3.25" />
      <path d="M2.75 13.25L7 9" />
    </>
  ),
  // Ocultar = recolher (o estado fica guardado), como o chevron do Todo do DSH.
  hide: <path d="M4 6.25l4 4 4-4" />,
  // Mostrar de novo (indicador): o inverso do recolher.
  show: <path d="M4 9.75l4-4 4 4" />,
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  stop: <rect x="4.25" y="4.25" width="7.5" height="7.5" rx="1.5" fill="currentColor" stroke="none" />,
  retry: (
    <>
      <path d="M2.75 8a5.25 5.25 0 0 1 9.1-3.58l1.4 1.33" />
      <path d="M13.25 2.5v3.25H10" />
      <path d="M13.25 8a5.25 5.25 0 0 1-9.1 3.58l-1.4-1.33" />
      <path d="M2.75 13.5v-3.25H6" />
    </>
  ),
  chevron: <path d="M6.25 4l4 4-4 4" />,
  think: (
    <>
      <path d="M6.5 2.5c.35 2.6 1.4 3.65 4 4-2.6.35-3.65 1.4-4 4-.35-2.6-1.4-3.65-4-4 2.6-.35 3.65-1.4 4-4z" />
      <path d="M12 9.5c.17 1.2.65 1.68 1.85 1.85-1.2.17-1.68.65-1.85 1.85-.17-1.2-.65-1.68-1.85-1.85 1.2-.17 1.68-.65 1.85-1.85z" />
    </>
  ),
  warning: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 5v3.5" />
      <path d="M8 10.75v.25" />
    </>
  ),
  check: <path d="M3.25 8.5l3 3 6.5-7" />,
  open: (
    <>
      <path d="M5 11l6-6" />
      <path d="M6.25 5H11v4.75" />
    </>
  ),
  send: (
    <>
      <path d="M8 12.75V3.5" />
      <path d="M4.25 7.25L8 3.5l3.75 3.75" />
    </>
  ),
  spinner: <path d="M8 2.25A5.75 5.75 0 1 0 13.75 8" />,
}

/** Props de {@link Glyph}. */
export interface GlyphProps {
  /** Qual glifo desenhar. */
  readonly name: GlyphName
  /** Classe extra (ex.: rotação do chevron, giro do spinner). */
  readonly className?: string
  /** Lado em px (padrão 16). */
  readonly size?: number
}

/**
 * Um glifo do cartão: decorativo (`aria-hidden`), herda a cor do texto.
 * @param props - nome, classe e tamanho.
 * @returns o `<svg>` do glifo.
 */
export function Glyph(props: GlyphProps): ReactNode {
  const size = props.size ?? 16
  return (
    <svg
      className={props.className === undefined ? 'dsh-btw-glyph' : `dsh-btw-glyph ${props.className}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-btw-glyph={props.name}
    >
      {ARTWORK[props.name]}
    </svg>
  )
}
