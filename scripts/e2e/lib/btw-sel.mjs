/**
 * scripts/e2e/lib/btw-sel.mjs — seletores estáveis do E2E do `/btw` (F2-08).
 *
 * UMA fonte dos seletores, para os testes de fase e o `selectors.test.ts` não
 * divergirem do markup real do plugin. Ancoras SÓ `data-*`, `data-testid` e
 * roles (as classes são CSS Modules hasheadas — ROADMAP §F2-08 Riscos):
 *
 * - DSH (medidos na F0-10, `docs/spikes/client-seams.md`):
 *   `[data-composer-input]`, `[data-question-key]`, `[data-queue-dock]`;
 * - plugin (contrato F2-04/F2-05, `src/client/{BtwCard,BtwExpanded}.tsx`):
 *   `[data-btw-card]`, `data-btw-state`, `[data-btw-expanded]`,
 *   `[data-btw-indicator]` e os `data-testid` de {@link PLUGIN_TESTIDS}.
 *
 * @module btw-sel
 */

/**
 * Seletores usados pelas fases (funções só onde o seletor depende do argumento).
 * `tid` devolve o seletor do `data-testid` do plugin; `cardState` restringe o
 * cartão a um estado de `data-btw-state`.
 */
export const SEL = {
  /** Raiz do cartão no dock (`role="region"`, tabIndex −1). */
  card: '[data-btw-card]',
  /**
   * Cartão em um estado específico.
   * @param {string} state - `idle|accepting|streaming|done|error|degraded`.
   * @returns {string} o seletor.
   */
  cardState(state) {
    return `[data-btw-card][data-btw-state="${state}"]`
  },
  /** Corpo do modo expandido (sidebar float; ausente se o ADR-07 for só o dock). */
  expanded: '[data-btw-expanded]',
  /** Indicador "BTW em andamento…" (`conversation.composer.dock`). */
  indicator: '[data-btw-indicator]',
  /**
   * Elemento do plugin por `data-testid` (contrato F2-04/F2-05).
   * @param {string} id - valor de `BTW_TEST_IDS`/`BTW_EXPANDED_TEST_IDS`.
   * @returns {string} o seletor.
   */
  tid(id) {
    return `[data-testid="${id}"]`
  },
  /** Compositor sempre por atributo (nunca pelo placeholder localizado). */
  composer: '[data-composer-input]',
  /** Pergunta pendente do `ask_user_question` (botão Skip dentro). */
  question: '[data-question-key]',
  /** Fila de mensagens do DSH (R1: o `/btw` não entra no inbox). */
  queueDock: '[data-queue-dock]',
}

/**
 * `data-testid` DO PLUGIN = `Object.values(BTW_TEST_IDS)` (F2-04 + fio/promoção
 * da F3-03/F3-05) ∪ `Object.values(BTW_EXPANDED_TEST_IDS)` (F2-05). O
 * `selectors.test.ts` exige IGUALDADE com as constantes do código-fonte e que
 * cada id seja renderizado.
 *
 * ATENÇÃO upstream: quem acrescentar `data-testid` a `BTW_TEST_IDS`/
 * `BTW_EXPANDED_TEST_IDS` precisa acrescentá-lo aqui e garantir o render no
 * `selectors.test.ts` (item do F2-GATE para a F3/F4).
 */
export const PLUGIN_TESTIDS = Object.freeze([
  'btw-question',
  'btw-reasoning',
  'btw-reasoning-toggle',
  'btw-answer',
  'btw-usage',
  'btw-degraded',
  'btw-error',
  'btw-stop',
  'btw-hide',
  'btw-expand',
  'btw-thread',
  'btw-thread-row',
  'btw-older',
  'btw-counter',
  'btw-followup',
  'btw-copy',
  'btw-insert',
  'btw-clear',
  'btw-live',
  'btw-keys-hint',
  'btw-promote',
  'btw-open-subagent',
  'btw-promote-note',
  'btw-promote-retry',
  'btw-banner',
  'btw-retry',
  'btw-expanded-close',
  'btw-indicator',
])
