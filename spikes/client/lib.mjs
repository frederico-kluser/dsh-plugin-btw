/**
 * Helpers do driver do spike F0-10 (Playwright + a instância efêmera da F0-06).
 *
 * Regras herdadas de `apps/web/tests/support.ts` (alpha.3):
 * - o editor é Lexical: `fill()` é descartado ⇒ `page.keyboard.type` (rascunho
 *   normal) e `page.keyboard.insertText` (linha inteira de uma vez);
 * - `ControlOrMeta+A` no macOS = Meta+A; o rascunho limpa com Backspace;
 * - âncoras SEMPRE `data-*`/roles: as classes são CSS Modules hasheadas.
 */
import { createServer } from 'node:http'
import { composer, readMockLog } from '../../scripts/e2e/ui-e2e.mjs'

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Espera `pred()` (síncrono ou assíncrono) devolver verdade; `false` no timeout. */
export async function waitFor(pred, ms = 15000, interval = 100) {
  const deadline = Date.now() + ms
  for (;;) {
    try {
      if (await pred()) return true
    } catch {
      /* ainda não */
    }
    if (Date.now() >= deadline) return false
    await sleep(interval)
  }
}

/**
 * Coletores próprios do driver (o ui-e2e guarda os dele em privado): é o
 * oráculo do E11 (0 `pageerror`, 0 `web boot: warning`).
 * @param page - página do Playwright.
 * @returns registros acumulados.
 */
export function attachCollectors(page) {
  const bucket = { pageErrors: [], bootWarnings: [], consoleErrors: [], console: [] }
  page.on('pageerror', (error) => bucket.pageErrors.push(String(error?.stack ?? error).slice(0, 400)))
  page.on('console', (message) => {
    const text = String(message.text())
    bucket.console.push(`${message.type()}: ${text}`)
    if (message.type() === 'error') bucket.consoleErrors.push(text.slice(0, 400))
    if (/connection lost|gap repair|discontinuous|web boot: warning/i.test(text)) {
      bucket.bootWarnings.push(text.slice(0, 400))
    }
  })
  return bucket
}

/** Espera a shell renderizar (body com texto), até `ms`. */
export async function waitShell(page, ms = 60000) {
  return waitFor(async () => (await page.evaluate(() => (document.body?.innerText ?? '').length)) > 20, ms, 250)
}

/** Espera o compositor montar (sem reprovar). */
export async function waitComposer(page, ms = 30000) {
  return waitFor(async () => (await page.locator('[data-composer-input]').count()) > 0, ms, 250)
}

/**
 * Fecha o modal "Preview Notice" que o perfil web mostra no primeiro boot
 * (a máscara dele intercepta todo clique da página).
 * @param page - página com a shell montada.
 * @returns `{ shown }` — se o modal estava aberto.
 */
export async function dismissBootNotice(page) {
  const button = page.getByRole('button', { name: 'Continue', exact: true }).first()
  if ((await button.count()) === 0) return { shown: false }
  if (!(await button.isVisible().catch(() => false))) return { shown: false }
  await button.click({ timeout: 8000 }).catch(() => {})
  await sleep(300)
  return { shown: true }
}

/** `[data-composer-input]` está editável? */
export async function composerEditable(page) {
  return (await page.locator('[data-composer-input][contenteditable="true"]').count()) > 0
}

/**
 * Conecta um workspace (réplica de `connectFreshWorkspace` de
 * `apps/web/tests/support.ts` com os rótulos em inglês): o diálogo
 * "Select Workspace Directory" é o seletor `browse` que os pinos da F0-06
 * tornam acionável (sem eles o macOS abriria o chooser NATIVO).
 * @param page - página com a shell montada.
 * @param root - diretório a adotar como workspace (normalmente `$E2E_WS`).
 */
export async function connectWorkspace(page, root) {
  const notice = await dismissBootNotice(page)
  if (await composerEditable(page)) return { ok: true, skipped: true }
  // O alpha.3 cria um "default workspace" no primeiro uso do perfil: se ele
  // destravar o compositor em ~4 s, não é preciso escolher diretório.
  const auto = await waitFor(() => composerEditable(page), 4000, 100)
  if (auto) return { ok: true, skipped: true, autoWorkspace: true, notice }
  const drawerExpected = await page.evaluate(
    () => window.innerWidth < 768 && !document.documentElement.hasAttribute('data-windows-titlebar'),
  )
  if (drawerExpected) {
    const closed = page.locator('[data-sidebar-drawer][data-sidebar-collapsed]')
    if ((await closed.count()) > 0) {
      await page
        .locator('[data-shell-leading]')
        .getByRole('button', { name: 'Open sidebar', exact: true })
        .click()
      await closed.waitFor({ state: 'detached' })
    }
  }
  const addWorkspace = page.getByRole('button', { name: 'Add workspace', exact: true }).first()
  await addWorkspace.click({ timeout: 15000 })
  const dialog = page.getByRole('dialog', { name: 'Select Workspace Directory' })
  await dialog.waitFor({ timeout: 15000 })
  await dialog.getByRole('button', { name: 'Edit path' }).click()
  const pathInput = dialog.getByRole('textbox', { name: 'Edit path' })
  await pathInput.fill(root)
  await pathInput.press('Enter')
  await dialog.getByRole('button', { name: 'Open', exact: true }).click()
  const editable = await waitFor(() => composerEditable(page), 30000, 250)
  return { ok: editable, skipped: false, autoWorkspace: false, notice }
}

/** Garante compositor editável (reconecta o workspace se preciso). */
export async function ensureComposer(page, root) {
  if (await composerEditable(page)) return { ok: true, skipped: true }
  return connectWorkspace(page, root)
}

/** `data-conversation-session` da 1ª ocorrência (o sessionId em tela). */
export async function sessionIdOf(page) {
  const value = await page.evaluate(
    () => document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') ?? null,
  )
  return value
}

/** Espera o sessionId em tela mudar (troca de sessão). */
export async function waitSessionChange(page, previous, ms = 15000) {
  const found = await waitFor(async () => {
    const current = await sessionIdOf(page)
    return current !== null && current !== previous
  }, ms, 150)
  return found ? sessionIdOf(page) : null
}

/**
 * Cria uma sessão nova e devolve o sessionId em tela.
 *
 * O header tem mais de um botão com nome acessível "New session" (header da
 * sidebar e ação do workspace) e clicar no errado não cria nada: tenta o atalho
 * do produto (`Alt+Meta+N`), depois os candidatos, conferindo a TROCA de
 * `data-conversation-session` a cada tentativa.
 */
export async function newSession(page) {
  const before = await sessionIdOf(page)
  const changed = async (ms) => {
    const found = await waitSessionChange(page, before, ms)
    if (found === null) return null
    await waitComposer(page, 15000)
    return found
  }
  await page.keyboard.press('Alt+Meta+N')
  const viaShortcut = await changed(8000)
  if (viaShortcut !== null) return { sessionId: viaShortcut, previous: before, via: 'shortcut' }
  const candidates = page.getByRole('button', { name: /new session/i })
  const count = await candidates.count()
  for (let index = 0; index < Math.min(count, 4); index += 1) {
    try {
      await candidates.nth(index).click({ timeout: 5000 })
    } catch {
      continue
    }
    const created = await changed(6000)
    if (created !== null) return { sessionId: created, previous: before, via: `button:${index}` }
  }
  for (const shortcut of ['Alt+Meta+N', 'Control+Meta+N']) {
    await page.keyboard.press(shortcut).catch(() => {})
    const created = await changed(6000)
    if (created !== null) return { sessionId: created, previous: before, via: shortcut }
  }
  return { sessionId: before, previous: before, via: 'none' }
}

/** Clica as linhas da sidebar até a sessão `sessionId` ficar em tela. */
export async function clickSession(page, sessionId) {
  const rows = page.locator('[role="treeitem"]')
  const count = await rows.count()
  for (let index = 0; index < count; index += 1) {
    try {
      await rows.nth(index).click({ timeout: 2000 })
    } catch {
      continue
    }
    await sleep(250)
    if ((await sessionIdOf(page)) === sessionId) return true
  }
  return false
}

/** Rascunho atual: `contenteditable`, texto e o dono do chip de comando. */
export async function draft(page) {
  return page.evaluate(() => {
    const input = document.querySelector('[data-composer-input]')
    const command = document.querySelector('[data-composer-command]')
    const reference = document.querySelector('[data-composer-chip]')
    return {
      editable: input?.getAttribute('contenteditable') ?? null,
      text: (input?.innerText ?? '').slice(0, 400),
      command: command?.getAttribute('data-composer-command') ?? null,
      reference: reference?.getAttribute('data-composer-chip') ?? null,
    }
  })
}

/** Digita como o usuário (rascunho normal: cada tecla passa pela máquina). */
export async function typeText(page, text) {
  await composer(page).click()
  await page.keyboard.type(text)
}

/** Insere uma linha de uma vez (sem adjudicação de Espaço; Enter vai ao matchEnter). */
export async function insertLine(page, text) {
  await composer(page).click()
  await page.keyboard.insertText(text)
}

/**
 * Limpa o rascunho (Meta+A + Backspace, com verificação) — chip de comando
 * incluído. @returns `true` quando o rascunho está vazio e sem chip.
 */
export async function clearDraft(page) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const current = await draft(page)
    if (current.text.trim() === '' && current.command === null && current.reference === null) return true
    await composer(page).click()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('Backspace')
    await sleep(120)
  }
  const current = await draft(page)
  return current.text.trim() === '' && current.command === null
}

/**
 * Espera o rascunho limpar e o editor ficar editável (E1/E2 ≤ 500 ms).
 * @returns milissegundos, ou `null` se não limpou em `ms`.
 */
export async function waitDraftCleared(page, ms = 3000) {
  const started = Date.now()
  const cleared = await waitFor(async () => {
    const current = await draft(page)
    return current.editable === 'true' && current.text.trim() === '' && current.command === null
  }, ms, 25)
  return cleared ? Date.now() - started : null
}

/** Estado `data-btw-state` do cartão (ou `null` se ele não está montado). */
export async function cardAttr(page, name) {
  return page.evaluate(
    (attribute) => document.querySelector('[data-btw-card]')?.getAttribute(attribute) ?? null,
    name,
  )
}

/** `innerText` do cartão. */
export async function cardText(page) {
  return page.evaluate(() => document.querySelector('[data-btw-card]')?.innerText ?? '')
}

/** Espera o cartão atingir um dos estados. */
export async function waitCardState(page, expected, ms = 8000) {
  return waitFor(async () => {
    const state = await cardAttr(page, 'data-btw-state')
    return state !== null && expected.includes(state)
  }, ms, 50)
}

/**
 * Instala um MutationObserver que registra a trilha de `data-btw-state` do
 * cartão (`window.__btwCardTrail`) — oráculo de DOM do E1.
 */
export async function installCardTrail(page) {
  await page.evaluate(() => {
    window.__btwCardTrail = []
    const root = document.querySelector('[data-btw-card]')
    if (root === null) return
    const push = () => {
      const state = root.getAttribute('data-btw-state')
      const trail = window.__btwCardTrail
      if (trail[trail.length - 1] !== state) trail.push(state)
    }
    push()
    new MutationObserver(push).observe(root, { attributes: true, attributeFilter: ['data-btw-state'] })
  })
}

/** Trilha de estados observada no DOM. */
export async function cardStateTrail(page) {
  return page.evaluate(() => window.__btwCardTrail ?? [])
}

/** Texto dos avisos visíveis (`[role="alert"]` é o Toast do InputBar). */
export async function alertText(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('[role="alert"]')].map((node) => node.innerText ?? '').join(' | '),
  )
}

/** `__btwSpike.state(sessionId)`. */
export async function spikeState(page, sessionId) {
  return page.evaluate((id) => globalThis.__btwSpike?.state(id) ?? null, sessionId)
}

/** `__btwSpike.trail(sessionId)`. */
export async function spikeTrail(page, sessionId) {
  return page.evaluate((id) => globalThis.__btwSpike?.trail(id) ?? [], sessionId)
}

/** `__btwSpike.introspect()`. */
export async function introspect(page) {
  return page.evaluate(() => globalThis.__btwSpike?.introspect() ?? null)
}

/** Quantas linhas `event:"request"` o LLM falso já registrou. */
export function mockRequestCount() {
  return readMockLog().filter((event) => event.event === 'request').length
}

/** Foca o compositor (Esc-Esc no compositor é o controle do E7). */
export async function focusComposer(page) {
  await composer(page).click()
}

/** Foca o cartão (o `Esc` precisa nascer DENTRO dele para o E7). */
export async function focusCard(page) {
  await page.locator('[data-btw-card]').focus()
  return page.evaluate(() => document.activeElement?.hasAttribute('data-btw-card') ?? false)
}

/** Pressiona `Escape` `times` vezes com intervalo curto (60 ms < 500 ms do DSH). */
export async function pressEscape(page, times = 2) {
  for (let index = 0; index < times; index += 1) {
    await page.keyboard.press('Escape')
    if (index < times - 1) await sleep(60)
  }
}

/** `true` enquanto o turno em tela está rodando (botão de parada presente). */
export async function turnRunning(page) {
  return (await page.locator('[aria-label="Stop generating"]').count()) > 0
}

/** Espera o turno em tela terminar (sem botão de parada), até `ms`. */
export async function waitTurnIdle(page, ms = 45000) {
  return waitFor(async () => !(await turnRunning(page)), ms, 150)
}

/**
 * Envia uma mensagem ao agente-pai pelo compositor (sentinela do mock da F0-06).
 *
 * O alpha.3 às vezes engole a PRIMEIRA submissão de uma sessão recém-criada (o
 * turno automático de contexto ainda está fechando e a mensagem vira apenas
 * histórico, sem pedido ao modelo). Por isso a entrega é verificada e
 * re-tentada: com `expectTurn`, "entregue" = botão de parada presente.
 * @param page - página com a comissão montada.
 * @param text - sentinela do mock.
 * @param options.expectTurn - exige o turno em execução (padrão: turno OU texto no transcript).
 */
export async function sendParent(page, text, options = {}) {
  const expectTurn = options.expectTurn === true
  await waitTurnIdle(page, 20000)
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await clearDraft(page)
    await composer(page).click()
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
    if (expectTurn) {
      if (await waitFor(() => turnRunning(page), 5000, 150)) {
        await sleep(200)
        return { delivered: true, attempt }
      }
    } else if (await waitFor(async () => {
      if (await turnRunning(page)) return true
      const chat = await page.evaluate(
        () => document.querySelector('[data-conversation-region="chat"]')?.innerText ?? '',
      )
      return chat.includes(text)
    }, 4000, 150)) {
      await sleep(200)
      return { delivered: true, attempt }
    }
  }
  return { delivered: false, attempt: 3 }
}

/**
 * "Primer" de sessão: a PRIMEIRA submissão de uma sessão carrega um
 * `<system-reminder>` como último user message, então a sentinela do mock não é
 * detectada (resposta PARENT-OK, sem tool-call). Um turno curto de aquecimento
 * absorve isso; o `E2E_PARENT_SLEEP` seguinte chega limpo (ver E7).
 */
export async function primeParent(page) {
  await waitTurnIdle(page, 20000)
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await clearDraft(page)
    await composer(page).click()
    await page.keyboard.type('E2E_PARENT_PRIMER')
    await page.keyboard.press('Enter')
    const started = await waitFor(() => turnRunning(page), 6000, 100)
    if (started || (await waitTurnIdle(page, 12000))) break
  }
  await waitTurnIdle(page, 20000)
  await sleep(300)
  return true
}

/** Último pedido PAI registrado no log do mock (purpose ausente/null). */
export function lastParentRequest() {
  const requests = readMockLog().filter(
    (event) => event.event === 'request' && (event.purpose === null || event.purpose === undefined),
  )
  return requests[requests.length - 1] ?? null
}

/**
 * Envia uma sentinela ao agente-pai e SÓ aceita a entrega quando o log do mock
 * mostra que ELA foi o último pedido pai (o alpha.3 às vezes troca a mensagem
 * por um `<system-reminder>` como último user message e a sentinela se perde).
 * Re-tenta com um primer de sessão enquanto o pedido não for o esperado.
 * @param page - página com a sessão em tela.
 * @param sentinel - sentinela da tabela BEHAVIORS do e2e-mock.
 * @param options.prime - envia um turno de aquecimento antes (padrão: true).
 */
export async function sendSentinel(page, sentinel, options = {}) {
  const prime = options.prime !== false
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    if (prime && attempt === 1) await primeParent(page)
    await waitTurnIdle(page, 20000)
    await sendParent(page, sentinel, { expectTurn: true })
    const acted = await waitFor(() => lastParentRequest()?.sentinel === sentinel, 8000, 150)
    if (acted) return { acted: true, attempt, sentinel }
    await waitTurnIdle(page, 20000)
  }
  return { acted: false, attempt: 4, sentinel }
}

/** Espera uma pergunta pendente (`[data-question-key]`) aparecer. */
export async function waitQuestion(page, ms = 15000) {
  return waitFor(async () => (await page.locator('[data-question-key]').count()) > 0, ms, 150)
}

/** Responde a pergunta do `E2E_PARENT_ASK` (radio "Sim" + Submit do QuestionComposer). */
export async function answerQuestion(page) {
  const question = page.locator('[data-question-key]').first()
  await question.getByRole('radio', { name: 'Sim' }).click()
  await question.getByRole('button', { name: 'Submit', exact: true }).click()
  return waitFor(async () => (await page.locator('[data-question-key]').count()) === 0, 15000)
}

/** Retrato da UI de turno/compositor (evidência de E7). */
export async function turnSnapshot(page) {
  return page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button[aria-label]')].map((node) => ({
      label: node.getAttribute('aria-label'),
      sending: node.hasAttribute('data-sending'),
      disabled: node.disabled === true,
    }))
    return {
      stopButtons: buttons.filter((button) => button.label === 'Stop generating').length,
      labels: buttons.map((button) => button.label).slice(0, 14),
      draft: (document.querySelector('[data-composer-input]')?.innerText ?? '').slice(0, 120),
      streamingElements: document.querySelectorAll('[data-streaming]').length,
      toast: [...document.querySelectorAll('[role="alert"]')].map((node) => node.innerText ?? '').join(' | ').slice(0, 200),
      chatText: (document.querySelector('[data-conversation-region="chat"]')?.innerText ?? '').slice(-300),
      approval: document.querySelectorAll('[data-approval-key]').length,
      question: document.querySelectorAll('[data-question-key]').length,
      card: document.querySelectorAll('[data-btw-card]').length,
    }
  })
}

/** Botão de parada do turno em execução. */
export function stopButton(page) {
  return page.locator('[aria-label="Stop generating"]').first()
}

/**
 * Servidor-canário do E9: conta requisições de imagem que o navegador faria.
 * @returns porta, URLs tentadas e fechamento.
 */
export async function startCanary() {
  const hits = []
  const server = createServer((request, response) => {
    hits.push(request.url ?? '/')
    response.writeHead(204)
    response.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return {
    hits,
    url: `http://127.0.0.1:${port}/canary`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

/** Lista os `data-testid` montados dentro do cartão. */
export async function cardTestIds(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-btw-card] [data-testid]')].map((node) =>
      node.getAttribute('data-testid'),
    ),
  )
}
