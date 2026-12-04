/** Helpers de página do spike F0-07: conectar workspace e obter o sessionId vivo. */

/** Espera `pred()` (async) devolver algo verdadeiro, até `ms`. */
async function waitUntil(pred, ms, interval = 250) {
  const deadline = Date.now() + ms
  for (;;) {
    try {
      if (await pred()) return true
    } catch {
      /* ainda não */
    }
    if (Date.now() >= deadline) return false
    await new Promise(resolve => setTimeout(resolve, interval))
  }
}

/**
 * Fecha o aviso de PREVIEW do alpha.3 ("Continue" no rodapé do diálogo), que
 * modaliza a página e intercepta qualquer clique antes do workspace.
 * @param page página do Playwright.
 */
export async function dismissPreview(page) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (await page.locator('[role=dialog]').count() === 0) return true
    const continueButton = page.getByRole('button', { name: 'Continue', exact: true })
    if (await continueButton.count() > 0) {
      await continueButton.first().click({ timeout: 8000 }).catch(async () => {
        await page.evaluate(() => {
          for (const button of document.querySelectorAll('button')) {
            if ((button.textContent ?? '').trim() === 'Continue') button.click()
          }
        })
      })
      await page.waitForTimeout(600)
      continue
    }
    await page.keyboard.press('Escape').catch(() => {})
    await page.waitForTimeout(400)
  }
  return await page.locator('[role=dialog]').count() === 0
}

/**
 * Conecta o workspace do E2E pela UI, adaptando
 * `apps/web/tests/support.ts:340-385` ao alpha.3 (rótulos em inglês, seletor
 * `browse` fixado no perfil `web`). Ordem tolerante:
 *   1. a shell já abre com compositor editável ⇒ pronto;
 *   2. fecha o modal de Preview;
 *   3. "Choose workspace" (hero) / "Add workspace" (sidebar) → diálogo
 *      "Select Workspace Directory" → "Edit path" ← $E2E_WS → "Open";
 *   4. fallback: nova sessão no workspace default que o app criou sozinho.
 * @param page página do Playwright.
 * @param workspacePath diretório absoluto do repo de brinquedo ($E2E_WS).
 * @returns `{ connected, alreadyOpen, route }`.
 */
export async function connectWorkspace(page, workspacePath) {
  const composer = page.locator('[data-composer-input][contenteditable="true"]')
  if (await composer.count().catch(() => 0) > 0) {
    await composer.first().waitFor({ timeout: 30_000 })
    return { connected: true, alreadyOpen: true, route: 'composer' }
  }
  await dismissPreview(page)
  const choose = page.getByRole('button', { name: 'Choose workspace' })
  if (await choose.count() > 0) await choose.first().click({ timeout: 10_000 }).catch(() => {})
  let dialog = page.getByRole('dialog', { name: 'Select Workspace Directory' })
  if (await dialog.count() === 0) {
    const add = page.getByRole('button', { name: 'Add workspace', exact: true })
    if (await add.count() > 0) await add.first().click({ timeout: 10_000 }).catch(() => {})
  }
  await waitUntil(async () => await page.locator('[role=dialog]').count() > 0, 10_000)
  dialog = page.getByRole('dialog', { name: 'Select Workspace Directory' })
  if (await dialog.count() > 0) {
    await dialog.getByRole('button', { name: 'Edit path' }).click({ timeout: 10_000 }).catch(() => {})
    const pathInput = dialog.getByRole('textbox', { name: 'Edit path' })
    if (await pathInput.count() > 0) {
      await pathInput.fill(workspacePath)
      await pathInput.press('Enter')
      await dialog.getByRole('button', { name: 'Open', exact: true }).click({ timeout: 10_000 }).catch(() => {})
    }
    await waitUntil(async () => await composer.count() > 0, 30_000)
    if (await composer.count() > 0) {
      await composer.first().waitFor({ timeout: 30_000 })
      return { connected: true, alreadyOpen: false, route: 'picker' }
    }
  }
  // Fallback: o app cria um workspace default no 1º boot; abrir uma sessão nele.
  const newSession = page.getByRole('button', { name: /New session in .*workspace/ })
  if (await newSession.count() > 0) await newSession.first().click({ timeout: 10_000 }).catch(() => {})
  await waitUntil(async () => await composer.count() > 0, 30_000)
  if (await composer.count() > 0) {
    await composer.first().waitFor({ timeout: 30_000 })
    return { connected: true, alreadyOpen: false, route: 'default-workspace' }
  }
  throw new Error('spike: não foi possível conectar workspace (sem compositor editável)')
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
  if (await sessionIdOf(page) === '') {
    // A sessão em branco nasce ao abrir o app; se a hero ainda não tem marcador,
    // cria uma sessão explicitamente.
    const newSession = page.getByRole('button', { name: /New session/ }).first()
    if (await newSession.count() > 0) await newSession.click({ timeout: 10_000 }).catch(() => {})
    await waitUntil(async () => await sessionIdOf(page) !== '', 20_000)
  }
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
