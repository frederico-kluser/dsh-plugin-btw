/**
 * scripts/e2e/lib/suite-trail.mjs — trilhas instrumentadas da suíte F5 (`lane B`).
 *
 * Duas observações que as fases da F5 precisam e as libs da F2 não expõem:
 *
 * - {@link installSubstateTrail}/{@link readSubstateTrail}: a sequência de
 *   `data-btw-substate` (o banner `btw-banner` da F4-03) vista pela página. É a
 *   prova de que o chunk `status{retrying}` chegou ao cliente (`retry-ux`);
 * - {@link installEscapeProbe}/{@link readEscapeProbe}: quantos `Escape` chegam
 *   ao `window` e quantos chegam com `defaultPrevented === true` — o mesmo
 *   oráculo da fase `cancel` da F2-08, que separa "o cartão consumiu a tecla"
 *   de "a sequência Esc-Esc do shell parou o agente" (`esc-parent`).
 *
 * Ambas as instalações são `addInitScript` e valem para o primeiro `goto`: a
 * fase chama ANTES do `openApp`. As leituras são `page.evaluate` puro — nenhum
 * estado no processo Node, nenhum timer fixo.
 *
 * @module suite-trail
 */

/**
 * Instala a trilha de `data-btw-substate` (`window.__btwSubTrail`) antes do `goto`.
 *
 * Um `MutationObserver` no documento lê o banner `[data-btw-substate]` a cada
 * mutação (inclusive remoção: o banner some no 1.º conteúdo e no `done`) e
 * registra cada VALOR novo uma vez, na ordem. Valores repetidos consecutivos
 * não duplicam; a trilha é limitada a 64 entradas.
 * @param {import('playwright-core').Page} page - página ainda em `about:blank`.
 * @returns {Promise<void>} resolve quando o script de init está instalado.
 */
export async function installSubstateTrail(page) {
  await page.addInitScript(() => {
    const root = { trail: [] }
    Object.defineProperty(window, '__btwSubTrail', { configurable: true, get: () => root.trail })
    const record = () => {
      const node = document.querySelector('[data-btw-substate]')
      const value = node === null ? null : node.getAttribute('data-btw-substate')
      if (value === null || value === '') return
      if (root.trail[root.trail.length - 1] === value) return
      root.trail.push(value)
      if (root.trail.length > 64) root.trail.shift()
    }
    new MutationObserver(record).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-btw-substate'],
    })
    record()
  })
}

/**
 * Trilha observada de `data-btw-substate` (vazia quando nenhum banner apareceu).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<string[]>} os subestados na ordem em que apareceram.
 */
export async function readSubstateTrail(page) {
  return page.evaluate(() => window.__btwSubTrail ?? [])
}

/**
 * Instala a sonda de `Escape` (`window.__btwEsc`) antes do `goto`.
 *
 * A sonda mais útil é a de BORBULHA (default), a mesma da fase `cancel` da
 * F2-08: o handler React do cartão roda no elemento raiz, então quando o evento
 * chega ao `window` em borbulha o `defaultPrevented` já reflete o
 * `event.preventDefault()` do cartão. A captura em `window` é registrada à
 * parte (`captured`) porque nela `defaultPrevented` ainda é falso por
 * construção — serve só para contar as teclas.
 * @param {import('playwright-core').Page} page - página ainda em `about:blank`.
 * @returns {Promise<void>} resolve quando o script de init está instalado.
 */
export async function installEscapeProbe(page) {
  await page.addInitScript(() => {
    const root = { bubble: [], captured: [] }
    Object.defineProperty(window, '__btwEsc', { configurable: true, get: () => root })
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      root.captured.push(event.defaultPrevented === true)
    }, true)
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      root.bubble.push(event.defaultPrevented === true)
    })
  })
}

/**
 * Sonda de `Escape` observada: `bubble` é a lista autoritativa (pós-dispatch,
 * com o `defaultPrevented` do cartão), `captured` é a contagem bruta.
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<{ bubble: boolean[], captured: boolean[] }>} a sonda.
 */
export async function readEscapeProbe(page) {
  return page.evaluate(() => window.__btwEsc ?? { bubble: [], captured: [] })
}

/**
 * Contagem de `Escape` consumidos (chegaram ao `window` com `defaultPrevented`).
 * @param {{ bubble: boolean[] } | { [key: string]: boolean[] }} probe - leitura da sonda.
 * @returns {number} quantos `Escape` o cartão consumiu.
 */
export function escapeHandledCount(probe) {
  return Array.isArray(probe?.bubble) ? probe.bubble.filter((prevented) => prevented === true).length : 0
}
