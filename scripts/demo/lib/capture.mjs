/**
 * scripts/demo/lib/capture.mjs — prints e quadros da demonstração do README.
 *
 * Contexto próprio (escala e viewport da demo), prints com recorte, digitação
 * em ritmo humano, cursor visível nas gravações (`installCursor` + `glideTo`)
 * e gravação por *screencast* do CDP: cada quadro chega com o
 * carimbo de tempo do compositor e vira uma entrada `ffconcat` com a duração
 * real até o quadro seguinte (o GIF reproduz o tempo de verdade, sem `sleep`
 * fixo entre capturas).
 *
 * @module demo/lib/capture
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { waitFor } from '../../e2e/lib/btw-page.mjs'

/** A tarefa longa do agente-pai (casa com a entrada `async/await` do roteiro). */
export const PROMPT = 'Migrate the payments service from callbacks to async/await and keep the tests green.'
/** Perguntas laterais (casam com as entradas `side` do roteiro, nesta ordem). */
export const QUESTIONS = Object.freeze([
  'how does withRetry handle a 429 from the gateway?',
  'where is maxDelayMs set?',
  'run the refund tests and tell me which one is flaky',
  'summarize what changed in the migration',
])

/** Pausa de ritmo da demo (o que o espectador lê), nunca sincronização. */
export const hold = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Página num contexto próprio da demo (o `ui-e2e` padrão é 1× e 1440×900).
 * @param {object} h - handle da fase.
 * @param {{ width?: number, height?: number, scale?: number, colorScheme?: 'dark' | 'light' }} [options] - viewport, escala e tema.
 * @returns {Promise<{ context: object, page: object }>} o contexto e a página (já rastreada pelo runner).
 */
export async function demoPage(h, options = {}) {
  const context = await h.browser.newContext({
    viewport: { width: options.width ?? 1440, height: options.height ?? 900 },
    deviceScaleFactor: options.scale ?? 1,
    locale: 'en-US',
    colorScheme: options.colorScheme ?? 'dark',
  })
  await context.addInitScript(() => {
    try {
      localStorage.setItem('dsh.sessionPanel.pinned', 'false')
    } catch {
      /* sem localStorage: a página decide o layout */
    }
  })
  const page = await context.newPage()
  h.track(page)
  return { context, page }
}

/**
 * Retângulo do cartão com margem, limitado ao viewport.
 * @param {object} page - página da demo.
 * @param {{ margin?: number, below?: number }} [options] - margem e altura extra abaixo (compositor).
 * @returns {Promise<{ x: number, y: number, width: number, height: number }>} o recorte em px CSS.
 */
export async function cardClip(page, options = {}) {
  const margin = options.margin ?? 20
  const box = await page.locator('[data-btw-card]').first().boundingBox()
  if (box === null) throw new Error('Erro: cartão ausente para o recorte — Solução: confira o estado do /btw antes do print')
  const viewport = page.viewportSize() ?? { width: 1440, height: 900 }
  const x = Math.max(0, Math.floor(box.x - margin))
  const y = Math.max(0, Math.floor(box.y - margin))
  return {
    x,
    y,
    width: Math.min(viewport.width - x, Math.ceil(box.width + margin * 2)),
    height: Math.min(viewport.height - y, Math.ceil(box.height + margin * 2 + (options.below ?? 0))),
  }
}

/**
 * Fundo da barra de abas da conversa (`Chat` / `Trajectory`) em px CSS: o
 * topo útil dos recortes de coluna (sem o título da sessão cortado ao meio).
 * @param {object} page - página da demo.
 * @returns {Promise<number>} o `y` do recorte, ou 0 sem a barra.
 */
export async function chatTop(page) {
  return page.evaluate(() => {
    let best = null
    for (const node of document.body.querySelectorAll('*')) {
      const text = node.textContent ?? ''
      if (text.length > 200 || !text.includes('Chat') || !text.includes('Trajectory')) continue
      const box = node.getBoundingClientRect()
      if (box.height === 0 || box.top > 200) continue
      if (best === null || box.width * box.height < best.width * best.height) best = box
    }
    return best === null ? 0 : Math.min(160, Math.ceil(best.bottom) + 1)
  })
}

/**
 * Recorte da coluna da conversa: do fundo das abas ao fim do viewport, com o
 * cartão centrado e `margin` px CSS de cada lado (cartão e compositor ficam
 * alinhados na mesma coluna). Meça com o cartão visível e reuse o recorte.
 * @param {object} page - página da demo.
 * @param {{ margin?: number }} [options] - margem lateral.
 * @returns {Promise<{ x: number, y: number, width: number, height: number }>} o recorte em px CSS.
 */
export async function columnClip(page, options = {}) {
  const margin = options.margin ?? 56
  const box = await page.locator('[data-btw-card]').first().boundingBox()
  if (box === null) throw new Error('Erro: cartão ausente para medir a coluna — Solução: meça com o cartão visível')
  const viewport = page.viewportSize() ?? { width: 1440, height: 900 }
  const y = await chatTop(page)
  const x = Math.max(0, Math.floor(box.x - margin))
  return { x, y, width: Math.min(viewport.width - x, Math.ceil(box.width + margin * 2)), height: viewport.height - y }
}

/**
 * Esconde o cartão pelo botão `btw-hide` (o fio continua na memória).
 * @param {object} page - página da demo.
 * @returns {Promise<boolean>} `true` quando o cartão saiu da tela.
 */
export async function hideCard(page) {
  await page.locator('[data-testid="btw-hide"]').first().click()
  return Boolean(await waitFor(async () => {
    const card = page.locator('[data-btw-card]').first()
    return (await card.count()) === 0 || !(await card.isVisible())
  }, 10000, 100))
}

/**
 * Reabre o fio com `/btw` vazio pelo caminho do CHIP (`/btw` + Espaço +
 * Enter, como a fase `reload` do E2E): o Enter direto não envia o gatilho.
 * @param {object} page - página da demo.
 * @returns {Promise<boolean>} `true` quando o cartão voltou à tela.
 */
export async function reopenCard(page) {
  const input = page.locator('[data-composer-input]').first()
  await waitFor(async () => (await input.getAttribute('contenteditable')) === 'true', 30000, 100)
  await input.focus()
  await page.keyboard.type('/btw')
  await page.keyboard.press('Space')
  await page.keyboard.press('Enter')
  return Boolean(await waitFor(async () => {
    const card = page.locator('[data-btw-card]').first()
    return (await card.count()) > 0 && (await card.isVisible())
  }, 10000, 100))
}

/**
 * Rola o transcript até o fim (roda do mouse sobre a coluna).
 * @param {object} page - página da demo.
 * @param {{ x: number, y: number, width: number }} column - recorte da coluna.
 * @returns {Promise<void>} resolve com a rolagem assentada.
 */
export async function scrollChatToEnd(page, column) {
  await page.mouse.move(column.x + column.width / 2, column.y + 160)
  for (let step = 0; step < 6; step += 1) {
    await page.mouse.wheel(0, 2400)
    await hold(60)
  }
  await hold(500)
}

/**
 * Centro do botão redondo de "ir para o fim" do DSH, quando visível: surge
 * acima do compositor quando a conversa muda de altura (o cartão saiu) sem
 * rolagem nova. O DSH não dá rótulo estável a ele, então a busca é pela
 * geometria: botão de até 48 px fora do cartão, na metade direita da coluna,
 * nos 140 px acima do campo do compositor.
 * @param {object} page - página da demo.
 * @param {{ x: number, width: number }} column - recorte da coluna.
 * @returns {Promise<{ x: number, y: number } | null>} o centro, ou `null`.
 */
export async function scrollDownButton(page, column) {
  return page.evaluate(({ left, right }) => {
    const input = document.querySelector('[data-composer-input]')
    if (input === null) return null
    const top = input.getBoundingClientRect().top
    for (const button of document.querySelectorAll('button')) {
      if (button.closest('[data-btw-card]') !== null) continue
      const box = button.getBoundingClientRect()
      if (box.width === 0 || box.width > 48 || box.height > 48) continue
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      if (x < (left + right) / 2 || x > right || y > top || y < top - 140) continue
      return { x, y }
    }
    return null
  }, { left: column.x, right: column.x + column.width })
}

/**
 * Print em `<OUT_DIR>/demo/<name>.png` (viewport inteiro ou recorte), com
 * animações congeladas e sem cursor de texto.
 * @param {object} h - handle da fase.
 * @param {object} page - página da demo.
 * @param {string} name - nome do arquivo (sem extensão).
 * @param {{ x: number, y: number, width: number, height: number }} [clip] - recorte opcional.
 * @returns {Promise<string>} o caminho gravado.
 */
export async function snap(h, page, name, clip) {
  const dir = join(h.env.OUT_DIR, 'demo')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${name}.png`)
  await page.screenshot({ path, animations: 'disabled', caret: 'hide', ...(clip === undefined ? {} : { clip }) })
  return path
}

/**
 * Digita no campo de follow-up do cartão e envia com Enter.
 * @param {object} page - página da demo.
 * @param {string} text - pergunta.
 * @param {number} [delay] - ms por tecla (0 = instantâneo).
 * @returns {Promise<void>} resolve com o Enter pressionado.
 */
export async function askFollowUp(page, text, delay = 0) {
  const field = page.locator('[data-testid="btw-followup"]').first()
  await field.click()
  if (delay > 0) await hold(220)
  await page.keyboard.type(text, { delay })
  if (delay > 0) await hold(200)
  await page.keyboard.press('Enter')
}

/** Posição atual do cursor da demo, por página (o Playwright não a expõe). */
const cursorAt = new WeakMap()

/**
 * Cursor visível nos quadros da gravação. O *screencast* do CDP não desenha o
 * ponteiro do sistema: uma seta numa camada fixa (sem eventos de ponteiro)
 * segue o `mousemove` e um anel marca cada `mousedown`. Só as fases de GIF o
 * instalam; os prints nunca o mostram.
 * @param {object} page - página da demo.
 * @param {{ x: number, y: number }} start - posição inicial em px CSS.
 * @returns {Promise<void>} resolve com o cursor na tela.
 */
export async function installCursor(page, start) {
  // Estilo só por CSSOM e animação pela Web Animations API: a CSP da página
  // pode recusar `<style>` injetado, nunca `element.style`.
  await page.evaluate(() => {
    if (document.getElementById('demo-cursor') !== null) return
    const svg = 'http://www.w3.org/2000/svg'
    const arrow = document.createElementNS(svg, 'svg')
    arrow.setAttribute('id', 'demo-cursor')
    arrow.setAttribute('width', '22')
    arrow.setAttribute('height', '26')
    arrow.setAttribute('viewBox', '0 0 22 26')
    arrow.setAttribute('aria-hidden', 'true')
    Object.assign(arrow.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      zIndex: '2147483647',
      pointerEvents: 'none',
      filter: 'drop-shadow(0 1px 1.5px rgba(0,0,0,.55))',
    })
    const path = document.createElementNS(svg, 'path')
    path.setAttribute('d', 'M2.5 2v18.2l4.7-4.4 3.3 7.4 3.2-1.4-3.3-7.3h6.6z')
    path.setAttribute('fill', '#fff')
    path.setAttribute('stroke', '#0b0b0c')
    path.setAttribute('stroke-width', '1.5')
    path.setAttribute('stroke-linejoin', 'round')
    arrow.append(path)
    document.body.append(arrow)
    document.addEventListener('mousemove', (event) => {
      arrow.style.transform = `translate(${event.clientX - 2.5}px, ${event.clientY - 2}px)`
    }, true)
    document.addEventListener('mousedown', (event) => {
      const ring = document.createElement('div')
      Object.assign(ring.style, {
        position: 'fixed',
        left: `${event.clientX - 15}px`,
        top: `${event.clientY - 15}px`,
        width: '30px',
        height: '30px',
        boxSizing: 'border-box',
        borderRadius: '50%',
        border: '2px solid rgba(96,165,250,.95)',
        background: 'rgba(96,165,250,.2)',
        zIndex: '2147483646',
        pointerEvents: 'none',
      })
      document.body.append(ring)
      const pulse = ring.animate(
        [{ transform: 'scale(.35)', opacity: 1 }, { transform: 'scale(1.25)', opacity: 0 }],
        { duration: 420, easing: 'ease-out', fill: 'forwards' },
      )
      pulse.onfinish = () => ring.remove()
    }, true)
  })
  await page.mouse.move(start.x, start.y)
  cursorAt.set(page, { x: start.x, y: start.y })
}

/**
 * Leva o cursor ao alvo num trajeto suave (ease-in-out), para o clique do
 * Playwright que vem depois cair no mesmo ponto: o centro do elemento.
 * @param {object} page - página da demo.
 * @param {object | { x: number, y: number }} target - locator ou ponto em px CSS.
 * @param {{ ms?: number }} [options] - duração do trajeto (padrão: pela distância).
 * @returns {Promise<{ x: number, y: number }>} o ponto de chegada.
 */
export async function glideTo(page, target, options = {}) {
  let point = target
  if (typeof target.boundingBox === 'function') {
    const box = await target.boundingBox()
    if (box === null) throw new Error('Erro: alvo do cursor sem caixa — Solução: espere o elemento aparecer antes do trajeto')
    point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const from = cursorAt.get(page) ?? point
  const distance = Math.hypot(point.x - from.x, point.y - from.y)
  const ms = options.ms ?? Math.min(850, Math.max(300, distance * 1.2))
  const steps = Math.max(6, Math.round(ms / 20))
  for (let step = 1; step <= steps; step += 1) {
    const t = step / steps
    const eased = t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2
    await page.mouse.move(from.x + (point.x - from.x) * eased, from.y + (point.y - from.y) * eased)
    await hold(ms / steps)
  }
  cursorAt.set(page, point)
  return point
}

/**
 * Grava a página por *screencast* (quadros PNG em disco + `frames.ffconcat`).
 * @param {object} h - handle da fase.
 * @param {object} page - página da demo.
 * @param {string} name - subpasta em `<OUT_DIR>/demo/`.
 * @returns {Promise<{ stop: (tailMs?: number) => Promise<{ dir: string, count: number, seconds: number }> }>} o gravador.
 */
export async function startRecording(h, page, name) {
  const dir = join(h.env.OUT_DIR, 'demo', name)
  mkdirSync(dir, { recursive: true })
  const session = await page.context().newCDPSession(page)
  /** @type {{ file: string, t: number }[]} */
  const frames = []
  session.on('Page.screencastFrame', (event) => {
    const file = `${String(frames.length).padStart(5, '0')}.png`
    frames.push({ file, t: event.metadata.timestamp })
    writeFileSync(join(dir, file), Buffer.from(event.data, 'base64'))
    session.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => {})
  })
  await session.send('Page.startScreencast', { format: 'png', everyNthFrame: 2 })
  return {
    async stop(tailMs = 2000) {
      await session.send('Page.stopScreencast').catch(() => {})
      await session.detach().catch(() => {})
      const lines = ['ffconcat version 1.0']
      for (let index = 0; index < frames.length; index += 1) {
        const next = frames[index + 1]
        const seconds = next === undefined ? tailMs / 1000 : Math.max(0.001, next.t - frames[index].t)
        lines.push(`file '${frames[index].file}'`, `duration ${seconds.toFixed(4)}`)
      }
      // O demuxer concat só respeita a duração do último arquivo se ele se repetir.
      if (frames.length > 0) lines.push(`file '${frames[frames.length - 1].file}'`)
      writeFileSync(join(dir, 'frames.ffconcat'), `${lines.join('\n')}\n`)
      const total = frames.length < 2 ? 0 : frames[frames.length - 1].t - frames[0].t + tailMs / 1000
      return { dir, count: frames.length, seconds: Math.round(total * 10) / 10 }
    },
  }
}

/**
 * Grava `<OUT_DIR>/demo/<name>.json` (recortes e metadados para o ffmpeg).
 * @param {object} h - handle da fase.
 * @param {string} name - nome do arquivo.
 * @param {object} data - conteúdo.
 * @returns {void}
 */
export function writeLayout(h, name, data) {
  const dir = join(h.env.OUT_DIR, 'demo')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${name}.json`), `${JSON.stringify(data, null, 2)}\n`)
}
