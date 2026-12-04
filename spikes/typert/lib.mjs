/** Helpers de página do spike F0-07: conectar workspace e obter o sessionId vivo. */

/**
 * Conecta o workspace do E2E pela UI, replicando
 * `apps/web/tests/support.ts:340-385` com os rótulos em inglês que a F0-06 usa
 * (o diálogo "Select Workspace Directory" é o seletor `browse` fixado no
 * perfil `web` — sem esse pino o macOS abriria o chooser NATIVO).
 * @param page página do Playwright.
 * @param workspacePath diretório absoluto do repo de brinquedo ($E2E_WS).
 * @returns `{ connected, alreadyOpen }`.
 */
export async function connectWorkspace(page, workspacePath) {
  const composer = page.locator('[data-composer-input][contenteditable="true"]')
  // A shell pode já abrir com workspace (execuções reaproveitando o home).
  if (await composer.count().catch(() => 0) > 0) {
    await composer.first().waitFor({ timeout: 30_000 })
    return { connected: true, alreadyOpen: true }
  }
  const drawer = await page.evaluate(() =>
    window.innerWidth < 768 && !document.documentElement.hasAttribute('data-windows-titlebar'))
  await page.waitForFunction((expected) => Boolean(document.querySelector('[data-sidebar-drawer]')) === expected, drawer, { timeout: 30_000 })
  const closedDrawer = page.locator('[data-sidebar-drawer][data-sidebar-collapsed]')
  if (await closedDrawer.count() > 0) {
    await page.locator('[data-shell-leading]').getByRole('button', { name: 'Open sidebar', exact: true }).click()
    await closedDrawer.waitFor({ state: 'detached', timeout: 15_000 })
  }
  const addWorkspace = page.getByRole('button', { name: 'Add workspace', exact: true })
  await addWorkspace.waitFor({ timeout: 30_000 })
  await addWorkspace.click()
  const dialog = page.getByRole('dialog', { name: 'Select Workspace Directory' })
  await dialog.waitFor({ timeout: 15_000 })
  await dialog.getByRole('button', { name: 'Edit path' }).click()
  const pathInput = dialog.getByRole('textbox', { name: 'Edit path' })
  await pathInput.fill(workspacePath)
  await pathInput.press('Enter')
  await dialog.getByRole('button', { name: 'Open', exact: true }).click()
  await composer.first().waitFor({ timeout: 30_000 })
  return { connected: true, alreadyOpen: false }
}

/** Valor de `data-conversation-session` do 1º marcador da página. */
export async function sessionIdOf(page) {
  return await page.evaluate(() => {
    const node = document.querySelector('[data-conversation-session]')
    return node === null ? '' : (node.getAttribute('data-conversation-session') ?? '')
  })
}

/** Espera a API do spike aparecer (o plugin carregou e montou o Remote). */
export async function waitForSpike(page, timeout = 60_000) {
  await page.waitForFunction(() => typeof globalThis.__btwSpike?.ask === 'function', null, { timeout })
  return true
}

/**
 * Garante uma sessão VIVA: a sessão em branco já tem agente vivo, mas se o
 * eco responder `btw/invalid-request` enviamos antes uma mensagem comum ao pai
 * (o `e2e-mock` responde `PARENT-OK`) e relemos o sessionId.
 * @returns o sessionId confirmado pelo Host.
 */
export async function ensureLiveSession(page, composer) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const sessionId = await sessionIdOf(page)
    if (sessionId !== '') {
      const probe = await page.evaluate(async (sid) => {
        const result = await globalThis.__btwSpike.ask(sid, 'echo:1:0', { stateKey: 'ensure' })
        return { terminal: result.terminal, chunks: result.chunks.length }
      }, sessionId)
      if (probe.terminal?.code !== 'btw/invalid-request') return sessionId
    }
    // Envia uma mensagem comum ao pai para o agente existir.
    await composer.first().click()
    await page.keyboard.type('E2E hello')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(2000)
  }
  const last = await sessionIdOf(page)
  if (last === '') throw new Error('spike: nenhum sessionId na página (data-conversation-session ausente)')
  return last
}

