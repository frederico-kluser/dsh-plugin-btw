/**
 * scripts/e2e/lib/btw-locale.mjs — textos EN do plugin para os oráculos do E2E.
 *
 * As fases avançadas da F2-09 precisam do texto REAL que o produto exibe (não
 * de uma cópia que pode divergir): `light` (tema não muda o texto), `reload`
 * (cartão vazio), `tool-attempt` (degradação por tool-call). O dicionário `en`
 * é lido do FONTE `src/client/locales.ts` por regex — o cliente roda com
 * `en-US` no contexto do Playwright, então o texto esperado é o inglês.
 *
 * @module btw-locale
 */

import { readFileSync } from 'node:fs'

/** Fonte do dicionário (o cliente do E2E roda com `en-US`). */
const LOCALES_URL = new URL('../../../src/client/locales.ts', import.meta.url)

/** Cache do texto do arquivo (uma leitura por processo de fase). */
let sourceCache

/** Fonte de `src/client/locales.ts` (cacheada). */
function source() {
  if (sourceCache === undefined) sourceCache = readFileSync(LOCALES_URL, 'utf8')
  return sourceCache
}

/**
 * Texto INGLÊS de uma chave do namespace `dsh-btw`.
 *
 * A chave é interpolada como TEXTO LITERAL na busca (nunca vira regex: o `.` de
 * `btw.degraded.tool` é casado literalmente).
 * @param {string} key - chave (`btw.card.empty`, `btw.degraded.tool`, …).
 * @returns {string} o texto do dicionário `en`.
 * @throws {Error} chave ausente (formato de erro do projeto).
 */
export function englishText(key) {
  const pattern = new RegExp(`'${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}':\\s*'((?:[^'\\\\]|\\\\.)*)'`, 'u')
  const match = pattern.exec(source())
  if (match === null) {
    throw new Error(`Erro: chave ${key} ausente em src/client/locales.ts — Solução: confira o locales.ts do cliente`)
  }
  return match[1].replace(/\\'/gu, "'")
}
