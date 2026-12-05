/**
 * CSS do cartão do `/btw` (F2-04, PASSO 2; redesign de UX).
 *
 * Sem dependência nenhuma: uma string exportada e renderizada pelo próprio
 * cartão como `<style data-btw-style="">` (o desmonte remove). Só tokens do
 * tema do DSH (`--dsw-*`, `--dsh-*`) — nenhum literal de cor —, para claro/escuro
 * seguirem o shell e uma renomeação de token degradar só a aparência.
 *
 * Geometria nativa: o cartão é um *standalone dock card* da pilha do compositor
 * e usa a MESMA conta de largura do Todo do DSH (`TodoPanel.module.css`): fica
 * alinhado à coluna da conversa, com a superfície de menu, `radius-lg` e a
 * elevação de painel do tema.
 *
 * O corpo rola dentro do cartão (`max-height: min(40vh, 420px)`,
 * `overscroll-behavior: contain`) para a resposta longa não empurrar o
 * compositor; a barra de progresso é indeterminada e respeita
 * `prefers-reduced-motion`.
 */

/** Folha de estilo do cartão (classe raiz `dsh-btw-card`, demais `dsh-btw-*`). */
export const CARD_CSS = `
.dsh-btw-card {
  --dsh-btw-pad-x: 12px;
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
  container: dsh-btw / inline-size;
  position: relative;
  box-sizing: border-box;
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 6px;
  width: calc(
    100% - 2 * var(--dsh-composer-side-clearance, 16px) - 4 * var(--dsh-composer-dock-inset, 8px)
  );
  max-width: calc(var(--dsh-composer-card-max-width, 100%) - 4 * var(--dsh-composer-dock-inset, 8px));
  margin: 0 auto;
  padding: 4px var(--dsh-btw-pad-x) 10px;
  border: 0;
  border-radius: var(--dsw-radius-lg, 16px);
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-layer-1));
  backdrop-filter: var(--dsw-menu-backdrop-filter, none);
  box-shadow: var(--dsw-elevation-panel, 0 0 0 1px var(--dsw-alias-border-l1));
  color: var(--dsw-alias-label-primary);
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: 20px;
  text-align: start;
  outline: none;
}
.dsh-btw-card[data-btw-state='error'] {
  --dsw-elevation-stroke-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 55%, transparent);
}
.dsh-btw-card[data-btw-state='degraded'] {
  --dsw-elevation-stroke-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, transparent);
}
.dsh-btw-card :focus-visible {
  outline-style: solid;
  outline-offset: 1px;
}
.dsh-btw-sr,
.dsh-btw-btn-label-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
.dsh-btw-glyph {
  display: block;
  flex: none;
}
.dsh-btw-glyph-accent {
  fill: var(--dsw-alias-link);
}

/* ── cabeçalho ─────────────────────────────────────────────────────────── */
.dsh-btw-header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 32px;
}
.dsh-btw-lead {
  display: grid;
  flex: none;
  place-items: center;
  width: 16px;
  height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-btw-title {
  flex: none;
  font-weight: 500;
  line-height: 24px;
  color: var(--dsw-alias-label-primary);
  white-space: nowrap;
}
.dsh-btw-subtle {
  color: var(--dsw-alias-label-tertiary);
}
.dsh-btw-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 0 8px;
  border-radius: 999px;
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 20px;
}
.dsh-btw-chip::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-warn-primary);
}
.dsh-btw-chip-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-btw-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
  margin-inline-start: auto;
  margin-inline-end: -6px;
}

/* ── botões ────────────────────────────────────────────────────────────── */
.dsh-btw-btn,
.dsh-btw-icon {
  position: relative;
  box-sizing: border-box;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  font: inherit;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.dsh-btw-btn {
  gap: 6px;
  height: 26px;
  padding: 0 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
}
.dsh-btw-icon {
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-btw-btn:disabled,
.dsh-btw-icon:disabled {
  opacity: 0.4;
  cursor: default;
}
.dsh-btw-btn:active:not(:disabled),
.dsh-btw-icon:active:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-active);
}
.dsh-btw-btn-outline {
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3);
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-btn-primary {
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
  font-weight: 500;
}
.dsh-btw-btn[data-btw-emphasis='primary'] {
  box-shadow: inset 0 0 0 1px var(--dsw-alias-link);
  color: var(--dsw-alias-label-primary);
  font-weight: 500;
}
.dsh-btw-btn[data-btw-emphasis='primary'] .dsh-btw-glyph {
  color: var(--dsw-alias-link);
}
@media (hover: hover) {
  .dsh-btw-btn:hover:not(:disabled),
  .dsh-btw-icon:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
  .dsh-btw-btn-primary:hover:not(:disabled) {
    background: var(--dsw-alias-button-primary-hover);
    color: var(--dsw-alias-label-primary-foreground);
  }
  .dsh-btw-icon[data-btw-tone='danger']:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover-danger);
    color: var(--dsw-alias-state-error-primary);
  }
}

/* ── progresso e banner de espera ──────────────────────────────────────── */
.dsh-btw-progress {
  position: relative;
  height: 2px;
  margin: -2px calc(-1 * var(--dsh-btw-pad-x)) 0;
  overflow: hidden;
  background: transparent;
}
.dsh-btw-progress::before {
  content: '';
  position: absolute;
  inset-block: 0;
  inline-size: 40%;
  background: linear-gradient(90deg, transparent, var(--dsw-alias-link), transparent);
  animation: dsh-btw-progress 1.4s ease-in-out infinite;
}
@keyframes dsh-btw-progress {
  from {
    inset-inline-start: -40%;
  }
  to {
    inset-inline-start: 100%;
  }
}
.dsh-btw-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.dsh-btw-banner::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-link);
  animation: dsh-btw-pulse 1.6s ease-in-out infinite;
}
.dsh-btw-banner[data-tone='warn']::before {
  background: var(--dsw-alias-state-warn-primary);
}
.dsh-btw-banner[data-tone='error']::before {
  background: var(--dsw-alias-state-error-primary);
  animation: none;
}
@keyframes dsh-btw-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

/* ── fio lateral (a partir de 2 trocas; com 1 ele só repetiria a pergunta) ── */
.dsh-btw-thread {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-inline: -6px;
}
.dsh-btw-thread[data-btw-thread-count='1'] {
  display: none;
}
.dsh-btw-thread-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-inline: 8px;
  font-size: 11px;
  line-height: 18px;
}
.dsh-btw-thread-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  max-height: 136px;
  overflow: auto;
  overscroll-behavior: contain;
}
.dsh-btw-row {
  box-sizing: border-box;
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.dsh-btw-row::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.45;
}
.dsh-btw-row-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-btw-row .dsh-btw-glyph {
  color: var(--dsw-alias-link);
}
@media (hover: hover) {
  .dsh-btw-row:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-secondary);
  }
}
.dsh-btw-row[data-btw-focused='true'] {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-row[data-btw-focused='true']::before {
  background: var(--dsw-alias-link);
  opacity: 1;
}
.dsh-btw-older,
.dsh-btw-counter {
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.dsh-btw-counter {
  margin-inline-start: auto;
  text-align: end;
}

/* ── pergunta, raciocínio e resposta ───────────────────────────────────── */
.dsh-btw-question {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  overflow: hidden;
  padding-inline-start: 10px;
  border-inline-start: 2px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-btw-question[data-btw-empty] {
  padding-inline-start: 0;
  border: 0;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-btw-question:empty {
  display: none;
}
.dsh-btw-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: min(40vh, 420px);
  overflow: auto;
  overscroll-behavior: contain;
}
.dsh-btw-reasoning {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}
.dsh-btw-reasoning-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  margin-inline-start: -4px;
  padding: 0 6px 0 4px;
  border: 0;
  border-radius: var(--dsw-radius-xs, 4px);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.dsh-btw-chevron {
  transition: transform 120ms ease;
}
.dsh-btw-reasoning[data-open='true'] .dsh-btw-chevron {
  transform: rotate(90deg);
}
@media (hover: hover) {
  .dsh-btw-reasoning-toggle:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-secondary);
  }
}
.dsh-btw-reasoning-body {
  align-self: stretch;
  margin-block: 2px 4px;
  padding-inline-start: 10px;
  border-inline-start: 2px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-tertiary);
}
.dsh-btw-thinking {
  color: var(--dsw-alias-label-tertiary);
  animation: dsh-btw-pulse 1.6s ease-in-out infinite;
}
.dsh-btw-answer {
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
/* O Factory de Markdown do DSH usa a variante compact (cor terciária, feita
   para o raciocínio). Aqui é a RESPOSTA: volta ao rótulo primário. */
.dsh-btw-answer [data-markdown-variant] {
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-plain {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* ── avisos (degradação, erro, interrupção) ────────────────────────────── */
.dsh-btw-callout {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.dsh-btw-callout .dsh-btw-glyph {
  margin-block-start: 1px;
}
.dsh-btw-callout-text {
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-btw-degraded .dsh-btw-glyph {
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-btw-error {
  background: var(--dsw-alias-interactive-bg-hover-danger);
}
.dsh-btw-error .dsh-btw-glyph {
  color: var(--dsw-alias-state-error-primary);
}
.dsh-btw-error-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.dsh-btw-error-row > .dsh-btw-error {
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-btw-cancelled {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
}
.dsh-btw-cancelled::before {
  content: '';
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 2px;
  background: var(--dsw-alias-state-warn-primary);
}

/* ── barra de ações da resposta + métricas ─────────────────────────────── */
.dsh-btw-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  min-height: 28px;
}
.dsh-btw-footer {
  display: inline-flex;
  flex: 1 1 auto;
  align-items: center;
  min-width: 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
}
.dsh-btw-footer-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-btw-tools {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
  margin-inline: auto -6px;
}
.dsh-btw-tools-sep {
  flex: none;
  width: 1px;
  height: 14px;
  margin-inline: 4px;
  background: var(--dsw-alias-border-l2);
}

/* ── promoção f: aviso persistente logo abaixo do botão ────────────────── */
.dsh-btw-promote {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.dsh-btw-promote > .dsh-btw-glyph {
  margin-block-start: 1px;
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-btw-promote-text {
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-btw-promote[data-btw-promote-state='done'] {
  align-items: center;
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-promote[data-btw-promote-state='done'] > .dsh-btw-glyph {
  margin-block-start: 0;
  color: var(--dsw-alias-state-success-primary);
}
.dsh-btw-promote-busy {
  color: var(--dsw-alias-label-secondary);
}
.dsh-btw-spin {
  animation: dsh-btw-spin 0.9s linear infinite;
}
@keyframes dsh-btw-spin {
  to {
    transform: rotate(360deg);
  }
}

/* ── follow-up: campo do fio lateral (não é o compositor) ──────────────── */
.dsh-btw-compose {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  margin-block-start: 2px;
  padding: 4px 4px 4px 12px;
  border-radius: var(--dsw-radius-md, 12px);
  background: var(--dsw-alias-interactive-bg-hover);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2);
}
.dsh-btw-compose:focus-within {
  box-shadow: inset 0 0 0 1px var(--dsw-alias-border-l4);
}
.dsh-btw-followup {
  box-sizing: border-box;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 26px;
  max-height: 120px;
  padding: 3px 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  line-height: 20px;
  resize: none;
  outline: none;
  field-sizing: content;
}
.dsh-btw-followup::placeholder {
  color: var(--dsw-alias-label-tertiary);
}
.dsh-btw-followup:disabled {
  cursor: default;
}
.dsh-btw-compose:has(.dsh-btw-followup:disabled) {
  opacity: 0.6;
}
.dsh-btw-send {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
.dsh-btw-send:disabled {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-tertiary);
  opacity: 1;
}
@media (hover: hover) {
  .dsh-btw-send:hover:not(:disabled) {
    background: var(--dsw-alias-button-primary-hover);
    color: var(--dsw-alias-label-primary-foreground);
  }
}

/* ── região viva (acima da barra de ações) e dica de teclas ─────────────── */
.dsh-btw-live {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.dsh-btw-live[data-btw-tone='warn'] {
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-live[data-btw-tone='warn']::before,
.dsh-btw-live[data-btw-tone='error']::before {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-inline-end: 6px;
  border-radius: 50%;
  vertical-align: middle;
  background: var(--dsw-alias-state-warn-primary);
}
.dsh-btw-live[data-btw-tone='error']::before {
  background: var(--dsw-alias-state-error-primary);
}
.dsh-btw-live:empty {
  display: none;
}
/* Fatia de estado da barra de ações: o uso e a dica de teclas ocupam a MESMA
   célula e o foco só troca a visibilidade. O cartão cresce para cima a partir
   do compositor: uma linha que surgisse no foco empurraria os botões para cima
   entre o mousedown e o mouseup, e o 1.º clique se perderia. */
.dsh-btw-status {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  flex: 1 1 0;
  align-items: center;
  min-width: 0;
}
.dsh-btw-status > * {
  grid-area: 1 / 1;
}
.dsh-btw-keys-hint {
  visibility: hidden;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 18px;
  letter-spacing: 0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Só com foco de TECLADO no cartão ou num controle dele: os atalhos de uma
   letra não valem no campo de follow-up, e o clique do mouse não mostra a dica. */
.dsh-btw-card:focus-visible .dsh-btw-keys-hint {
  visibility: visible;
}
.dsh-btw-card:focus-visible .dsh-btw-status > .dsh-btw-footer {
  visibility: hidden;
}
.dsh-btw-card:has(:focus-visible:not(textarea)) .dsh-btw-keys-hint {
  visibility: visible;
}
.dsh-btw-card:has(:focus-visible:not(textarea)) .dsh-btw-status > .dsh-btw-footer {
  visibility: hidden;
}

/* ── modo expandido (sidebar float): ocupa o painel, sem moldura própria ── */
.dsh-btw-expanded {
  width: 100%;
  max-width: none;
  min-height: 100%;
  margin: 0;
  padding: 4px 14px 14px;
  border-radius: 0;
  background: transparent;
  backdrop-filter: none;
  box-shadow: none;
}
.dsh-btw-expanded .dsh-btw-body {
  flex: 1 1 auto;
  max-height: none;
}
.dsh-btw-expanded .dsh-btw-question {
  display: block;
  -webkit-line-clamp: unset;
}

/* ── larguras estreitas: rótulos viram só ícone (o nome acessível fica) ── */
@container dsh-btw (max-width: 460px) {
  .dsh-btw-btn-label {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .dsh-btw-btn:has(.dsh-btw-btn-label) {
    width: 28px;
    padding: 0;
  }
  .dsh-btw-chip-text {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-btw-progress::before {
    animation: none;
    inline-size: 100%;
    opacity: 0.6;
  }
  .dsh-btw-banner::before,
  .dsh-btw-thinking,
  .dsh-btw-spin,
  .dsh-btw-indicator::before {
    animation: none;
  }
  .dsh-btw-chevron {
    transition: none;
  }
}
`.trim()

/**
 * CSS do indicador "BTW em andamento…" no `conversation.composer.dock`.
 *
 * O indicador só aparece com o cartão OCULTO — e o `<style>` do cartão não
 * existe nesse momento —, por isso ele traz a própria folha. Segue a pílula de
 * estatística do DSH (`StatsPills`): terciária, sem moldura, hover discreto.
 */
export const INDICATOR_CSS = `
.dsh-btw-indicator {
  position: relative;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 1px 8px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px);
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-btw-indicator::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-link);
  animation: dsh-btw-indicator-pulse 1.6s ease-in-out infinite;
}
.dsh-btw-indicator .dsh-btw-glyph-accent {
  fill: var(--dsw-alias-link);
}
.dsh-btw-indicator:focus-visible {
  outline-style: solid;
  outline-offset: 1px;
}
@media (hover: hover) {
  .dsh-btw-indicator:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
}
@keyframes dsh-btw-indicator-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.3;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-btw-indicator::before {
    animation: none;
  }
}
`.trim()
