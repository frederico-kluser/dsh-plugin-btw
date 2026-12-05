/**
 * scripts/e2e/lib/btw-page.mjs — driver de página do E2E de browser do `/btw`.
 *
 * Estende o `start()` da F0-06 (`scripts/e2e/ui-e2e.mjs`) sem o substituir:
 * contexto de página nas condições do spike F0-10 (viewport 1440×900,
 * `locale: 'en-US'`, painel da sessão desafixado), tripwire de console próprio
 * (`[dsh-btw]`, `slot entry crashed`, `web boot: warning`, `connection lost`,
 * `gap repair`, `discontinuous`), trilha de `data-btw-state` por
 * MutationObserver e os gestos reais do alpha.3:
 *
 * - `openApp`: `goto` na URL autenticada (nunca impressa), dispensa do modal
 *   **Preview Notice** (a máscara dele intercepta todo clique — pegadinha do
 *   primeiro boot) e, se o workspace padrão não destravar o compositor em ~4 s,
 *   conexão do workspace pelo seletor `browse` (pinos de
 *   `setup-isolated-home.sh`; o chooser NATIVO do macOS não é acionável);
 * - `typeDraft`: o editor é Lexical — `fill()` é descartado. `focus()` (NUNCA
 *   `click()`: o float do expandido pode cobrir parte da tela),
 *   `ControlOrMeta+A` + `Backspace`, depois `keyboard.type` (rascunho normal;
 *   digitar `/btw ` cria o CHIP pelo `matchSpace`) ou `keyboard.insertText`
 *   (`paste: true`: a linha inteira de uma vez ⇒ `adjudicate`/`matchEnter`);
 * - `sendParent`: entrega ao agente-pai com VERIFICAÇÃO no log do mock. A
 *   PRIMEIRA submissão de uma sessão leva um `<system-reminder>` como último
 *   *user message* e a sentinela `E2E_*` se perde (F0-10): quando o último
 *   pedido do pai não carrega a sentinela esperada, a fase espera o turno
 *   ficar ocioso e REENVIA (a 2.ª submissão já vai limpa) — sem `sleep` fixo;
 * - `sendBtw`: a linha `/btw …` + Enter, com as mesmas opções de `typeDraft`;
 * - barreira própria de estado (`data-btw-state`), jamais `whenTurnSettled`.
 *
 * Toda espera é por estado/arquivo com *timeout*, com `delay` de
 * `node:timers/promises` só dentro do laço de condição (nada de
 * os padrões banidos de timer fixo — `phases-contract.test.ts` cobra).
 *
 * @module btw-page
 */

import { setTimeout as delay } from 'node:timers/promises'
import { lastParentRequest, parentRequests, readMockLog, terminalOf } from './btw-mock.mjs'
import { SEL } from './btw-sel.mjs'

/** Compositor por atributo (nunca pelo placeholder localizado). */
const COMPOSER = SEL.composer
/** Botão de parada do turno do agente (en; `input.stop` do alpha.3). */
const STOP = '[aria-label="Stop generating"]'
/** Rótulo acessível do botão de sessão nova (en; `session.new.label`). */
const NEW_SESSION = 'New session'
/** Textos de console que reprovam a fase (tripwire do DSH + avisos do plugin). */
const TRIPWIRE_RE = /\[dsh-btw\]|slot entry crashed|web boot: warning|connection lost|gap repair|discontinuous/i
/** Sentinela de conexão perdida: tolerada SÓ depois de um reload intencional. */
const CONNECTION_LOST_RE = /connection lost/i
/** Sentinelas conhecidas do `e2e-mock` (as que o teste pode aguardar no log). */
const KNOWN_SENTINELS = new Set([
  'E2E_PARENT_SLEEP',
  'E2E_PARENT_ASK',
  'E2E_PARENT_EDIT',
  'E2E_SLOW',
  'E2E_TOOL',
  'E2E_HANG',
  'E2E_ERR429',
  'E2E_ERR503',
  'E2E_ERR503_ALWAYS',
  'E2E_ERR401',
])

/** Erro com o formato obrigatório do projeto (nunca vaza URL/token). */
function fail(what, solution) {
  const error = new Error(`Erro: ${what} — Solução: ${solution}`)
  error.name = 'BtwE2eError'
  throw error
}

/**
 * Espera `pred()` devolver valor verdadeiro; resolve o valor ou `false` no
 * timeout (espera de CONDIÇÃO — o único lugar onde este módulo toca o relógio).
 * @template T
 * @param {() => T | Promise<T>} pred - predicado.
 * @param {number} [ms] - teto.
 * @param {number} [interval] - intervalo entre leituras.
 * @returns {Promise<Awaited<T> | false>} o valor devolvido por `pred`.
 */
export async function waitFor(pred, ms = 15000, interval = 100) {
  const deadline = Date.now() + ms
  for (;;) {
    try {
      const value = await pred()
      if (value !== false && value !== undefined && value !== null) return value
    } catch {
      /* ainda não */
    }
    if (Date.now() >= deadline) return false
    await delay(interval)
  }
}

/**
 * Cria um contexto+página com as opções do E2E de browser do `/btw`.
 *
 * Tudo é aplicado ANTES do primeiro `goto` (o `openApp` é de quem navega):
 * `addInitScript` com `localStorage['dsh.sessionPanel.pinned'] = 'false'` (o
 * painel da sessão começa recolhido; CSS não muda o DOM).
 * @param {import('playwright-core').Browser} browser - browser do `ui-e2e`.
 * @param {{ colorScheme?: 'dark' | 'light' | 'no-preference' }} [options] -
 *   tema do contexto (o padrão `dark` acompanha o `E2E_COLOR_SCHEME` da F0-06).
 * @returns {Promise<{ context: import('playwright-core').BrowserContext,
 *   page: import('playwright-core').Page }>} o contexto e a página.
 */
export async function newBtwPage(browser, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
    colorScheme: options.colorScheme ?? 'dark',
  })
  await context.addInitScript(() => {
    try {
      localStorage.setItem('dsh.sessionPanel.pinned', 'false')
    } catch {
      /* localStorage indisponível: a página decide o layout padrão */
    }
  })
  const page = await context.newPage()
  return { context, page }
}

/**
 * Instala o tripwire de console da fase.
 *
 * Reprova a fase com qualquer `pageerror` e com textos
 * `/\[dsh-btw\]|slot entry crashed|web boot: warning|connection lost|gap repair|
 * discontinuous/i`; `console.error` é COLETADO (vai para o `detail` do check) e
 * não reprova sozinho — a política da F0-06 é "console errors são reportados".
 * `connection lost` só é tolerado quando `acknowledgeReload()` foi chamado
 * (reload intencional da fase `reload` da F2-09).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {{ ok(): boolean, detail(): string, acknowledgeReload(): void,
 *   pageErrors: string[], consoleErrors: string[], warnings: string[] }} o handle.
 */
export function installBtwTripwire(page) {
  /** @type {{ pageErrors: string[], consoleErrors: string[], warnings: string[], tolerateConnectionLost: boolean }} */
  const state = { pageErrors: [], consoleErrors: [], warnings: [], tolerateConnectionLost: false }
  page.on('pageerror', (error) => {
    state.pageErrors.push(String(error?.stack ?? error).slice(0, 400))
  })
  page.on('console', (message) => {
    const text = String(message.text())
    if (message.type() === 'error') state.consoleErrors.push(text.slice(0, 400))
    if (TRIPWIRE_RE.test(text)) state.warnings.push(text.slice(0, 400))
  })
  return {
    pageErrors: state.pageErrors,
    consoleErrors: state.consoleErrors,
    warnings: state.warnings,
    acknowledgeReload() {
      state.tolerateConnectionLost = true
    },
    ok() {
      if (state.pageErrors.length > 0) return false
      return state.warnings.every(
        (warning) => state.tolerateConnectionLost && CONNECTION_LOST_RE.test(warning),
      )
    },
    detail() {
      return `pageErrors=${state.pageErrors.length} warnings=${state.warnings.length} consoleErrors=${state.consoleErrors.length}`
    },
  }
}

/**
 * Instala a trilha de `data-btw-state` (`window.__btwTrail`) ANTES do `goto`.
 *
 * Um MutationObserver no documento registra o valor de `data-btw-state` a cada
 * mutação do cartão (montagem, troca de atributo) sem repetir o vizinho. É a
 * barreira de estado das fases (nunca `whenTurnSettled`).
 * @param {import('playwright-core').Page} page - página ainda em `about:blank`.
 * @returns {Promise<void>} resolve quando o script de init está instalado.
 */
export async function installStateTrail(page) {
  await page.addInitScript(() => {
    const root = { trail: [] }
    Object.defineProperty(window, '__btwTrail', {
      configurable: true,
      get: () => root.trail,
    })
    const record = () => {
      const node = document.querySelector('[data-btw-card]')
      const state = node === null ? null : node.getAttribute('data-btw-state')
      if (state === null) return
      if (root.trail[root.trail.length - 1] !== state) root.trail.push(state)
    }
    new MutationObserver(record).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-btw-state'],
    })
  })
}

/**
 * Trilha observada de `data-btw-state` (vazia antes da primeira montagem).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<string[]>} os estados na ordem em que apareceram.
 */
export async function stateTrail(page) {
  return page.evaluate(() => window.__btwTrail ?? [])
}

/**
 * Coleta os frames de TEXTO **enviados** pela página em WebSockets (F2-09).
 *
 * O mux de Remote streams do DSH (`/api/remote.mux`) fala JSON em frames de
 * texto por conexão (`stream-protocol.ts`): `{"type":"open","streamId":…,
 * "endpoint":…,"payload":…}` e `{"type":"item",…}`. O `open` do `start` do
 * `/btw` carrega o `clientRequestId` no payload — é o oráculo da fase `lan`
 * (R7/N6: id por `getRandomValues` em HTTP de LAN). Precisa ser chamado ANTES
 * do `goto`/`openApp` (o listener só vale para sockets criados depois).
 * @param {import('playwright-core').Page} page - página ainda em `about:blank`.
 * @returns {{ frames: string[] }} o coletor (array VIVO; só frames de texto).
 */
export function collectWsFrames(page) {
  /** @type {string[]} */
  const frames = []
  page.on('websocket', (socket) => {
    socket.on('framesent', (event) => {
      // `payload` é string em frame de TEXTO e Buffer no binário: só texto conta.
      if (typeof event.payload === 'string') frames.push(event.payload)
    })
  })
  return { frames }
}

/**
 * `true` quando o compositor está `contenteditable="true"`.
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<boolean>} a condição.
 */
export async function composerEditable(page) {
  return (await page.locator(`${COMPOSER}[contenteditable="true"]`).count()) > 0
}

/**
 * Fotografia do rascunho do compositor (texto, chip de comando e se é editável).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<{ editable: string | null, text: string, command: string | null }>} o rascunho.
 */
export async function draftOf(page) {
  return page.evaluate(() => {
    const input = document.querySelector('[data-composer-input]')
    const command = document.querySelector('[data-composer-command]')
    return {
      editable: input?.getAttribute('contenteditable') ?? null,
      text: (input?.innerText ?? '').slice(0, 400),
      command: command?.getAttribute('data-composer-command') ?? null,
    }
  })
}

/**
 * Limpa o rascunho (chip incluído) com tentativas verificadas.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {number} [ms] - teto.
 * @returns {Promise<boolean>} `true` quando o rascunho está vazio e sem chip.
 */
export async function clearDraft(page, ms = 5000) {
  const input = page.locator(COMPOSER).first()
  return Boolean(await waitFor(async () => {
    const current = await draftOf(page)
    if (current.text.trim() === '' && current.command === null) return true
    await input.focus()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('Backspace')
    return false
  }, ms, 150))
}

/**
 * Espera o rascunho limpar e o editor ficar editável (o ACK do `/btw` libera o
 * compositor em ≤ 1 *round-trip*).
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {number} [ms] - teto (≤ 3 s nos oráculos).
 * @returns {Promise<number | null>} milissegundos até limpar, ou `null`.
 */
export async function waitDraftCleared(page, ms = 3000) {
  const started = Date.now()
  const cleared = await waitFor(async () => {
    const current = await draftOf(page)
    return current.editable === 'true' && current.text.trim() === '' && current.command === null
  }, ms, 25)
  return cleared ? Date.now() - started : null
}

/**
 * Digita no compositor (gesto de usuário real): espera `contenteditable="true"`,
 * `focus()` (NUNCA `click()`), limpa com `ControlOrMeta+A` + `Backspace` e
 * digita. `paste: true` usa `keyboard.insertText` (a linha inteira de uma vez:
 * o Enter vai para `adjudicate`/`matchEnter`; sem o Espaço não nasce o chip).
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {string} text - texto a digitar/colar.
 * @param {{ paste?: boolean }} [options] - modo de digitação.
 * @returns {Promise<void>} resolve com o texto no editor.
 */
export async function typeDraft(page, text, options = {}) {
  const input = page.locator(COMPOSER).first()
  const editable = await waitFor(async () => (await input.getAttribute('contenteditable')) === 'true', 30000, 100)
  if (!editable) fail('compositor não ficou editável em 30 s', 'confira o workspace do home isolado (setup-isolated-home.sh) e o relatório da fase')
  await input.focus()
  if (!(await clearDraft(page))) fail('rascunho não limpou (ControlOrMeta+A + Backspace)', 'confira o foco do compositor; o float do expandido pode estar cobrindo a tela')
  if (options.paste === true) await page.keyboard.insertText(text)
  else await page.keyboard.type(text)
}

/**
 * Última sentinela conhecida do `e2e-mock` presente no texto (a de trás, como o
 * próprio mock escolhe).
 * @param {string} text - mensagem digitada.
 * @returns {string | null} a sentinela, ou `null`.
 */
function sentinelIn(text) {
  const matches = String(text).match(/E2E_[A-Z0-9_]+/g) ?? []
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    if (KNOWN_SENTINELS.has(matches[index])) return matches[index]
  }
  return null
}

/**
 * Envia uma mensagem ao agente-pai pelo compositor.
 *
 * Sem sentinela, só espera o pedido novo aparecer no log do mock (o turno do
 * pai padrão responde `PARENT-OK`). Com sentinela, confere `event:"request"` do
 * mock: a primeira submissão de uma sessão leva `<system-reminder>` como último
 * user message e a sentinela se perde — nesse caso espera o turno ocioso e
 * REENVIA (até 3 tentativas), sem `sleep` fixo.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {string} text - mensagem (sentinela `E2E_*` opcional).
 * @param {{ attempts?: number }} [options] - tentativas.
 * @returns {Promise<{ ok: boolean, attempts: number, sentinel: string | null,
 *   request: { n: number, sentinel: string | null } | null }>} o resultado.
 */
export async function sendParent(page, text, options = {}) {
  const expected = sentinelIn(text)
  const maxAttempts = options.attempts ?? 3
  let attempts = 0
  let request = null
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attempts = attempt
    await parentIdle(page, 60000)
    const before = parentRequests(readMockLog()).length
    await typeDraft(page, text)
    await page.keyboard.press('Enter')
    const found = await waitFor(() => {
      const parents = parentRequests(readMockLog())
      return parents.length > before ? parents[parents.length - 1] : false
    }, 20000, 100)
    if (found === false) {
      // Enter não produziu pedido: uma sessão recém-criada pode engolir a
      // primeira submissão enquanto o turno de contexto fecha. Reenvia.
      await parentIdle(page, 60000)
      continue
    }
    request = found
    if (expected === null || request.sentinel === expected) {
      return { ok: true, attempts, sentinel: expected, request }
    }
    // `<system-reminder>` engoliu a sentinela: o turno já rodou como default;
    // espera ficar ocioso e reenvia (2.ª submissão vai limpa).
    await parentIdle(page, 60000)
  }
  return { ok: expected === null, attempts, sentinel: expected, request }
}

/**
 * Clica num elemento com o layout ASSENTADO (gesto real, sem perder o clique).
 *
 * Achado da F2-08 no cliente F3: o primeiro clique do mouse num botão do cartão
 * pode ser perdido porque o `mousedown` FOCA o botão e o scroll do foco move o
 * cartão ANTES do `mouseup` (o `click` vira o ancestral comum dos dois alvos —
 * a seção). A cura no teste: focar por `focus()` (o scroll acontece antes),
 * esperar o `boundingBox` ficar igual em duas leituras e só então clicar.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {string} selector - seletor do elemento.
 * @param {{ stableMs?: number }} [options] - teto da espera de estabilidade.
 * @returns {Promise<boolean>} `true` quando o clique foi disparado.
 */
export async function clickWhenStable(page, selector, options = {}) {
  const locator = page.locator(selector).first()
  if ((await locator.count()) === 0) return false
  await locator.focus().catch(() => {})
  let previous = null
  const stable = await waitFor(async () => {
    const box = await locator.boundingBox().catch(() => null)
    if (box === null) return false
    const key = `${Math.round(box.x)}:${Math.round(box.y)}:${Math.round(box.width)}:${Math.round(box.height)}`
    const same = previous === key
    previous = key
    return same
  }, options.stableMs ?? 3000, 120)
  if (!stable) return false
  await locator.click({ timeout: 5000 })
  return true
}

/**
 * Envia uma pergunta lateral (`/btw …`) + Enter.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {string} text - linha completa (ex.: `/btw E2E_Q_B1`).
 * @param {{ paste?: boolean }} [options] - repassado a {@link typeDraft}.
 * @returns {Promise<void>} resolve com o Enter pressionado.
 */
export async function sendBtw(page, text, options = {}) {
  await typeDraft(page, text, options)
  await page.keyboard.press('Enter')
}

/**
 * Barreira de "pai ocioso": sem "Stop generating" E o último pedido do pai com
 * `finished`/`aborted` no log do mock.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {number} [ms] - teto.
 * @returns {Promise<boolean>} `true` quando ocioso.
 */
export async function parentIdle(page, ms = 45000) {
  return Boolean(await waitFor(async () => {
    if ((await page.locator(STOP).count()) > 0) return false
    const log = readMockLog()
    const last = lastParentRequest(log)
    if (last === null) return true
    return terminalOf(log, last.n) !== null
  }, ms, 150))
}

/**
 * `data-conversation-session` da conversa principal (o `sessionId` em tela).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<string | null>} o id, ou `null`.
 */
export async function sessionIdOf(page) {
  return page.evaluate(
    () => document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') ?? null,
  )
}

/**
 * Estado atual de `data-btw-state` do cartão (ou `null` se não está montado).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<string | null>} o estado.
 */
export async function btwState(page) {
  return page.evaluate(
    () => document.querySelector('[data-btw-card]')?.getAttribute('data-btw-state') ?? null,
  )
}

/**
 * Espera o cartão atingir um dos estados (barreira própria, nunca
 * `whenTurnSettled`).
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {string | string[]} states - estado(s) aceitos.
 * @param {number} [ms] - teto.
 * @returns {Promise<string | null>} o estado atingido, ou `null` no timeout.
 */
export async function waitBtwState(page, states, ms = 10000) {
  const accepted = Array.isArray(states) ? states : [states]
  const found = await waitFor(async () => {
    const state = await btwState(page)
    return state !== null && accepted.includes(state) ? state : false
  }, ms, 50)
  return found === false ? null : String(found)
}

/**
 * Texto do transcript da conversa principal (para esperar `PARENT-OK` etc.).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<string>} o texto da região de chat.
 */
export async function chatText(page) {
  return page.evaluate(
    () => document.querySelector('[data-conversation-region="chat"]')?.innerText ?? '',
  )
}

/**
 * Espera um texto aparecer no transcript da conversa.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {string} text - texto esperado.
 * @param {number} [ms] - teto.
 * @returns {Promise<boolean>} `true` quando apareceu.
 */
export async function waitChatContains(page, text, ms = 30000) {
  return Boolean(await waitFor(async () => (await chatText(page)).includes(text), ms, 150))
}

/**
 * Fase atual de `[data-content-phase]` (`hero|active|settling`).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<string | null>} a fase.
 */
export async function contentPhase(page) {
  return page.evaluate(
    () => document.querySelector('[data-content-phase]')?.getAttribute('data-content-phase') ?? null,
  )
}

/**
 * Espera `[data-content-phase]` valer uma das fases pedidas.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {string | string[]} phases - fase(s) aceitas.
 * @param {number} [ms] - teto.
 * @returns {Promise<string | null>} a fase atingida, ou `null`.
 */
export async function waitContentPhase(page, phases, ms = 15000) {
  const accepted = Array.isArray(phases) ? phases : [phases]
  const found = await waitFor(async () => {
    const phase = await contentPhase(page)
    return phase !== null && accepted.includes(phase) ? phase : false
  }, ms, 100)
  return found === false ? null : String(found)
}

/**
 * Fecha o modal "Preview Notice" do primeiro boot (a máscara dele intercepta
 * todo clique da página) e espera a interface ficar utilizável.
 *
 * O modal é montado DEPOIS da shell (carrega o ack das settings): um único
 * `getByRole` logo após o `goto` pode não achar o botão e a máscara fica — por
 * isso a espera é por CONDIÇÃO (até `ms`): clica em Continue enquanto ele
 * estiver visível e só devolve pronto quando não há diálogo e o compositor
 * está editável.
 * @param {import('playwright-core').Page} page - página com a shell montada.
 * @param {number} [ms] - teto.
 * @returns {Promise<{ shown: boolean, ready: boolean }>} se o aviso apareceu e
 *   se a interface ficou pronta (sem diálogo e compositor editável).
 */
export async function dismissBootNotice(page, ms = 20000) {
  let shown = false
  const ready = await waitFor(async () => {
    const button = page.getByRole('button', { name: 'Continue', exact: true }).first()
    if ((await button.count()) > 0 && (await button.isVisible().catch(() => false))) {
      shown = true
      await button.click({ timeout: 8000 }).catch(() => {})
      return false
    }
    if ((await page.locator('[role="dialog"]').count()) > 0) return false
    return (await composerEditable(page)) ? true : false
  }, ms, 100)
  return { shown, ready: Boolean(ready) }
}

/**
 * Conecta um workspace pelo seletor `browse` (pinos da F0-06; o chooser NATIVO
 * do macOS não é acionável por Playwright).
 * @param {import('playwright-core').Page} page - página com a shell montada.
 * @param {string} root - diretório a adotar (normalmente `$E2E_WS`).
 * @returns {Promise<void>} resolve com o compositor editável.
 */
async function connectWorkspace(page, root) {
  const addWorkspace = page.getByRole('button', { name: 'Add workspace', exact: true }).first()
  if ((await addWorkspace.count()) === 0) {
    fail('botão "Add workspace" ausente', 'confira o perfil web e o home isolado; o modal Preview Notice ainda está aberto?')
  }
  await addWorkspace.click({ timeout: 15000 })
  const dialog = page.getByRole('dialog', { name: 'Select Workspace Directory' })
  await dialog.waitFor({ timeout: 15000 })
  await dialog.getByRole('button', { name: 'Edit path' }).click()
  const pathInput = dialog.getByRole('textbox', { name: 'Edit path' })
  await pathInput.fill(root)
  await pathInput.press('Enter')
  await dialog.getByRole('button', { name: 'Open', exact: true }).click()
}

/**
 * Abre o app no servidor efêmero e deixa a sessão pronta para digitar.
 *
 * `goto` na `DSH_URL` (contém o token: nunca impressa), espera da shell, dispensa
 * do **Preview Notice**, espera do workspace padrão auto-criado (o perfil novo
 * cria `default-workspace` no primeiro uso) e, se ele não destravar o compositor
 * em ~4 s, conexão do workspace de brinquedo (`$E2E_WS`).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<void>} resolve com o compositor editável.
 */
export async function openApp(page) {
  const url = process.env.DSH_URL
  if (url === undefined || url === '') fail('DSH_URL ausente', 'rode via scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs')
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  const shell = await waitFor(
    async () => (await page.evaluate(() => (document.body?.innerText ?? '').length)) > 20,
    60000,
    250,
  )
  if (!shell) fail('a shell do DSH não renderizou em 60 s', 'veja o log do servidor e o build do DSH (apps/cli/lib/bin.js)')
  const notice = await dismissBootNotice(page)
  if (notice.ready) return
  const workspace = process.env.E2E_WS
  if (workspace === undefined || workspace === '') fail('compositor não editável e E2E_WS ausente', 'rode via scripts/e2e/with-server.sh')
  await connectWorkspace(page, workspace)
  const ready = await waitFor(() => composerEditable(page), 30000, 250)
  if (!ready) fail('compositor não ficou editável em 30 s', 'confira o workspace/pinos do seletor no home isolado')
}

/**
 * Clica em "New session" (o ÚLTIMO botão com esse nome acessível; o header tem
 * mais de um candidato) e espera a troca de sessão, quando exigida.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {{ expectChange?: boolean, waitPhase?: string | string[] }} [options] -
 *   exigir id novo e/ou esperar uma fase de conteúdo.
 * @returns {Promise<string | null>} o sessionId em tela.
 */
export async function clickNewSession(page, options = {}) {
  const before = await sessionIdOf(page)
  await page.getByRole('button', { name: NEW_SESSION, exact: true }).last().click({ timeout: 15000 })
  if (options.expectChange === true) {
    const changed = await waitFor(async () => {
      const current = await sessionIdOf(page)
      return current !== null && current !== before ? current : false
    }, 15000, 150)
    if (changed === false) fail('"New session" não trocou de sessão', 'confira o botão (o header tem mais de um) e o relatório da fase')
  }
  if (options.waitPhase !== undefined) await waitContentPhase(page, options.waitPhase)
  const ready = await waitFor(() => composerEditable(page), 15000, 150)
  if (!ready) fail('compositor não ficou editável depois de "New session"', 'veja o relatório e o log do servidor')
  return sessionIdOf(page)
}
