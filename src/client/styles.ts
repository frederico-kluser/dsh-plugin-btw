/**
 * CSS do cartão do `/btw` (F2-04, PASSO 2).
 *
 * Sem dependência nenhuma: uma string exportada e renderizada pelo próprio
 * cartão como `<style data-btw-style="">` (o desmonte remove). Só tokens do
 * tema do DSH (`--dsw-alias-*`) — nenhum literal de cor —, para claro/escuro
 * seguirem o shell e uma renomeação de token degradar só a aparência.
 *
 * O corpo rola dentro do cartão (`max-height: min(40vh, 420px)`,
 * `overscroll-behavior: contain`) para a resposta longa não empurrar o
 * compositor; a barra de progresso é indeterminada e respeita
 * `prefers-reduced-motion`.
 */

/** Folha de estilo do cartão (classe raiz `dsh-btw-card`, demais `dsh-btw-*`). */
export const CARD_CSS = `
.dsh-btw-card {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.45;
  outline: none;
}
.dsh-btw-card[data-btw-state='error'] {
  border-color: var(--dsw-alias-state-error-primary);
}
.dsh-btw-card[data-btw-state='degraded'] {
  border-color: var(--dsw-alias-state-warn-primary);
}
.dsh-btw-header {
  display: flex;
  align-items: center;
  gap: 8px;
}
.dsh-btw-title {
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-subtle {
  color: var(--dsw-alias-label-secondary);
}
.dsh-btw-actions {
  display: flex;
  gap: 6px;
  margin-inline-start: auto;
}
.dsh-btw-btn {
  box-sizing: border-box;
  padding: 1px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  cursor: pointer;
}
.dsh-btw-btn:hover {
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-btn-primary {
  border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-brand-primary);
}
.dsh-btw-progress {
  position: relative;
  height: 2px;
  overflow: hidden;
  background: var(--dsw-alias-border-l1);
}
.dsh-btw-progress::before {
  content: '';
  position: absolute;
  inset-block: 0;
  inline-size: 40%;
  background: var(--dsw-alias-brand-primary);
  animation: dsh-btw-progress 1.2s linear infinite;
}
@keyframes dsh-btw-progress {
  from {
    inset-inline-start: -40%;
  }
  to {
    inset-inline-start: 100%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-btw-progress::before {
    animation: none;
    inline-size: 100%;
  }
}
.dsh-btw-banner {
  color: var(--dsw-alias-label-secondary);
  font-size: 0.92em;
  padding-block: 2px;
}
.dsh-btw-banner[data-tone='warn'] {
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-banner[data-tone='error'] {
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-question {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-body {
  max-height: min(40vh, 420px);
  overflow: auto;
  overscroll-behavior: contain;
}
.dsh-btw-reasoning {
  margin-block-end: 4px;
}
.dsh-btw-reasoning-toggle {
  background: transparent;
  border: 0;
  padding: 0;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  cursor: pointer;
}
.dsh-btw-reasoning-toggle:hover {
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-reasoning-body {
  margin-block-start: 4px;
  padding-inline-start: 8px;
  border-inline-start: 2px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-secondary);
}
.dsh-btw-answer {
  overflow-wrap: anywhere;
}
.dsh-btw-plain {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-btw-degraded {
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-btw-error {
  color: var(--dsw-alias-state-error-primary);
  overflow-wrap: anywhere;
}
.dsh-btw-footer {
  display: flex;
  gap: 8px;
  align-items: baseline;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.dsh-btw-cancelled {
  color: var(--dsw-alias-state-warn-primary);
  font-size: 12px;
}
/* F3-03 — fio lateral, follow-up, cópia/inserção e dica de teclas.
   Só tokens do tema: nada de literal de cor (C12/F5-04). */
.dsh-btw-thread {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 120px;
  overflow: auto;
  overscroll-behavior: contain;
}
.dsh-btw-row {
  box-sizing: border-box;
  display: block;
  width: 100%;
  padding: 2px 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: start;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  cursor: pointer;
}
.dsh-btw-row:hover {
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-row[data-btw-focused='true'] {
  border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-older,
.dsh-btw-counter {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.dsh-btw-counter {
  text-align: end;
}
.dsh-btw-followup {
  box-sizing: border-box;
  width: 100%;
  padding: 4px 6px;
  resize: none;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
}
.dsh-btw-followup:disabled {
  opacity: 0.6;
}
.dsh-btw-live {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.dsh-btw-live:empty {
  display: none;
}
.dsh-btw-keys-hint {
  display: none;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
}
.dsh-btw-card:focus-within .dsh-btw-keys-hint {
  display: block;
}
/* F3-05 — promoção f: avisos persistentes junto do botão, selo da troca
   promovida e destaque do botão quando a troca degradou por tool-call.
   Só tokens do tema (C12/F5-04); nada de literal de cor. */
.dsh-btw-promote {
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.dsh-btw-promote-created {
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-promote-busy {
  color: var(--dsw-alias-brand-primary);
}
.dsh-btw-btn[data-btw-emphasis='primary'] {
  border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-brand-primary);
  font-weight: 600;
}
.dsh-btw-row[data-btw-promoted]::after {
  content: '★';
  margin-inline-start: 6px;
  color: var(--dsw-alias-brand-primary);
}
`.trim()
