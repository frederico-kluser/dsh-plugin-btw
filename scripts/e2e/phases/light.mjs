/**
 * scripts/e2e/phases/light.mjs — fase `light` do E2E de browser (tema claro/escuro).
 *
 * O tema padrão do DSH é `system` e segue `prefers-color-scheme`, aplicando
 * `body[data-ds-dark-theme]` no escuro (README do `ui-theme`). A fase cria DOIS
 * contextos isolados com `h.newPage({ colorScheme: 'dark' })` e `'light'` e, em
 * cada um: "New session", turno do pai, `/btw E2E_Q_LT<n>`, `done` e screenshot.
 *
 * Oráculos:
 * - `body[data-ds-dark-theme]` ALTERNA entre os contextos (se não alternar, o
 *   `$DSH_HOME` não está no padrão e a fase FALHA com diagnóstico);
 * - o contraste do texto de `btw-answer` contra o fundo EFETIVO (sobe os
 *   ancestrais até um `background-color` não transparente, `getComputedStyle`,
 *   luminância relativa WCAG) é ≥ 4,5 nos dois temas;
 * - a cor do texto DIFERE entre claro e escuro;
 * - 0 textos `slot entry crashed` no console (tripwire de cada página).
 *
 * @module phases/light
 */

import { join } from 'node:path'
import {
  clickNewSession,
  installBtwTripwire,
  installStateTrail,
  openApp,
  parentIdle,
  sendBtw,
  sendParent,
  waitBtwState,
  waitChatContains,
} from '../lib/btw-page.mjs'
import { SEL } from '../lib/btw-sel.mjs'

/** Contrato de uma fase (lido pelo carregador do `ui-e2e.mjs`). */
export const meta = { name: 'light', budgetMs: 120000 }

/**
 * Mede o tema e o contraste WCAG do texto de `btw-answer` no navegador.
 *
 * O fundo efetivo é o primeiro `background-color` não transparente subindo os
 * ancestrais (o cartão usa tokens do DSH; `body` é o piso). Só o texto de
 * `btw-answer` conta: é o conteúdo que o usuário lê.
 * @param {import('playwright-core').Page} page - página do contexto.
 * @returns {Promise<{ found: boolean, darkTheme: boolean, color: string,
 *   background: string, ratio: number }>} a medição (ratio -1 sem elemento).
 */
async function contrastOf(page) {
  return page.evaluate(() => {
    /** @param {string} value - cor CSS. */
    const parse = (value) => {
      const match = /^rgba?\(([^)]+)\)$/iu.exec(String(value).trim())
      if (match === null) return null
      const parts = match[1].split(',').map((part) => Number.parseFloat(part))
      if (parts.length < 3 || parts.some((part) => !Number.isFinite(part))) return null
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }
    }
    /** Luminância relativa WCAG. */
    const luminance = (color) => {
      const channel = (value) => {
        const normalized = value / 255
        return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
    }
    const format = (color) => `rgb(${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(color.b)})`
    const answer = document.querySelector('[data-testid="btw-answer"]')
    if (answer === null) return { found: false, darkTheme: false, color: '', background: '', ratio: -1 }
    const color = parse(getComputedStyle(answer).color) ?? { r: 0, g: 0, b: 0, a: 1 }
    let background = null
    let node = answer
    while (node !== null) {
      const candidate = parse(getComputedStyle(node).backgroundColor)
      if (candidate !== null && candidate.a > 0) {
        background = candidate
        break
      }
      node = node.parentElement
    }
    if (background === null) background = { r: 255, g: 255, b: 255, a: 1 }
    const textLuminance = luminance(color)
    const backgroundLuminance = luminance(background)
    const ratio = (Math.max(textLuminance, backgroundLuminance) + 0.05)
      / (Math.min(textLuminance, backgroundLuminance) + 0.05)
    return {
      found: true,
      darkTheme: document.body.hasAttribute('data-ds-dark-theme'),
      color: format(color),
      background: format(background),
      ratio,
    }
  })
}

/**
 * Executa o cenário completo num contexto de tema.
 * @param {object} h - handle da fase.
 * @param {'dark' | 'light'} scheme - `prefers-color-scheme` do contexto.
 * @param {string} token - pergunta única daquele contexto.
 * @returns {Promise<{ done: boolean, media: object, tripwire: object }>} o resultado.
 */
async function runTheme(h, scheme, token) {
  const { page } = await h.newPage({ colorScheme: scheme })
  const tripwire = installBtwTripwire(page)
  await installStateTrail(page)
  await openApp(page)
  // Sessão nova (o boot pode restaurar a última): estado conhecido e limpo.
  if ((await page.getByRole('button', { name: 'New session', exact: true }).count()) > 0) {
    await clickNewSession(page, { expectChange: false })
  }
  h.trace(`light:${scheme} turno do pai`)
  const parent = await sendParent(page, `E2E: turno do pai (light ${scheme})`)
  const parentOk = await waitChatContains(page, 'PARENT-OK', 30000)
  await parentIdle(page)
  h.check(`light: ${scheme} turno do pai concluído (PARENT-OK)`, parent.ok && parentOk, `attempts=${parent.attempts}`)

  h.trace(`light:${scheme} /btw`)
  await sendBtw(page, `/btw ${token}`)
  const done = await waitBtwState(page, 'done', 20000)
  const answer = await page.locator(SEL.tid('btw-answer')).first().innerText().catch(() => '')
  h.check(
    `light: ${scheme} /btw em done`,
    done === 'done' && answer.includes('BTW-ANSWER-'),
    `estado=${done} resposta=${JSON.stringify(answer.slice(0, 40))}`,
  )
  try {
    await page.screenshot({ path: join(h.env.OUT_DIR, `light-${scheme}.png`) })
  } catch {
    /* evidência acessória */
  }
  const media = await contrastOf(page)
  return { done: done === 'done', media, tripwire }
}

/**
 * Executa a fase `light`.
 * @param {object} h - handle da fase.
 * @returns {Promise<void>} resolve com os checks registrados.
 */
export default async function run(h) {
  const dark = await runTheme(h, 'dark', 'E2E_Q_LT1')
  const light = await runTheme(h, 'light', 'E2E_Q_LT2')

  h.check(
    'light: body[data-ds-dark-theme] alterna entre os contextos',
    dark.media.found && light.media.found && dark.media.darkTheme === true && light.media.darkTheme === false,
    `dark=${String(dark.media.darkTheme)} light=${String(light.media.darkTheme)} — se não alternar, o $DSH_HOME não está no padrão`,
  )
  h.check(
    'light: contraste WCAG do texto de btw-answer ≥ 4.5 nos dois temas',
    dark.media.ratio >= 4.5 && light.media.ratio >= 4.5,
    `dark=${dark.media.ratio.toFixed(2)} (${dark.media.color} sobre ${dark.media.background}) light=${light.media.ratio.toFixed(2)} (${light.media.color} sobre ${light.media.background})`,
  )
  h.check(
    'light: a cor do texto difere entre claro e escuro',
    dark.media.color !== light.media.color,
    `dark=${dark.media.color} light=${light.media.color}`,
  )
  h.check(
    'light: 0 slot entry crashed / tripwire limpo nos dois contextos',
    dark.tripwire.ok() && light.tripwire.ok()
      && !dark.tripwire.warnings.some((line) => line.includes('slot entry crashed'))
      && !light.tripwire.warnings.some((line) => line.includes('slot entry crashed')),
    `dark[${dark.tripwire.detail()}] light[${light.tripwire.detail()}]`,
  )
}
