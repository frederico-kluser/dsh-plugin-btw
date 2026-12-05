#!/usr/bin/env node
/**
 * scripts/e2e/ui-e2e.mjs — esqueleto Playwright do E2E de browser do dsh-plugin-btw.
 *
 * Roda contra um `dsh web` REAL e ISOLADO (startado por `scripts/e2e/with-server.sh`)
 * com o provider falso `e2e-mock`, sem chave de API:
 *
 *   PHASE=smoke scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs
 *   PHASE=discover scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs
 *
 * Ambiente (lido em start()/main(), nunca na importação do módulo):
 *   DSH_URL          URL autenticada do servidor efêmero (obrigatória; ausente ⇒ exit 2).
 *                    O token vai nela: nunca imprima/store (todo texto sai por `sanitize`).
 *   OUT_DIR          relatórios/screenshots (default: '.'; criado com mkdir -p).
 *   PHASE            default 'smoke'; fase desconhecida ⇒ erro listando PHASES.
 *   PHASES_DIR       diretório das fases em ARQUIVO (default `scripts/e2e/phases`;
 *                    aceita caminho relativo à RAIZ DO REPO ou absoluto). A suíte
 *                    da F5-02 usa `scripts/e2e/suite/phases`; nada mais muda no
 *                    contrato do carregador.
 *   E2E_MOCK_LOG     JSONL do provider falso (readMockLog/waitForMock).
 *   E2E_SERVER_LOG   log do servidor (serverLogCount; tem o token: só contagem).
 *   E2E_BROWSER_PATH / CHROME_PATH   binário do browser (executablePath --no-sandbox);
 *   PLAYWRIGHT_BROWSERS_PATH         Chromium do Playwright (preferido no Mac);
 *                    fallback `channel: 'chrome'`; nenhum ⇒ Erro com a Solução.
 *   E2E_COLOR_SCHEME default 'dark'.
 *
 * Contrato exportado (consumido por F2-08, F4-04, F5-02, F5-05 — não renomeie):
 *   PHASES = { smoke, discover }      (objeto MUTÁVEL: os spikes F0-07/F0-10
 *                                     registram chaves nele; a F2-08 acrescenta o
 *                                     carregador `scripts/e2e/phases/<nome>.mjs`)
 *   start(options?) ⇒ { browser, context, page }
 *   track(page)                       liga pageerror/console/response de uma página
 *                                     EXTRA aos coletores que finish() lê
 *   newPage(options?) ⇒ { context, page }  = lib/btw-page.newBtwPage + track()
 *   check(name, ok, detail='')        PASS|FAIL, guarda ≤ 400 caracteres
 *   shot(name)                        <OUT_DIR>/<fase>-<name>.png
 *   trace(step)                       linha TRACE + entrada na timeline da página
 *   readMockLog()                    linhas JSON válidas do log do mock
 *   waitForMock(pred, ms=15000)       polling de 100 ms; timeout ⇒ Erro/Solução
 *   serverLogCount(regex)             conta linhas do log do servidor sem imprimi-las
 *   composer(page)                    page.locator('[data-composer-input]').first()
 *   finish()                          grava <fase>.report.json e sai 0/1
 *   crash(err, where='')              grava <fase>.crash.json + png e sai 1
 *
 * F2-08 — fases em arquivo: `PHASE=<nome>` carrega DINAMICAMENTE
 * `<PHASES_DIR>/<nome>.mjs` (se `PHASES[nome]` ainda não foi registrado);
 * `PHASES_DIR` foi acrescentado pela F5-02 (default `scripts/e2e/phases`).
 * Cada arquivo exporta `meta = { name, budgetMs }` (watchdog padrão 90 000 ms) e
 * `run(h)`; o runner aplica o watchdog (crash com diagnóstico), monta o handle
 * `h = { browser, context, page, env, check, shot, trace, readMockLog, waitForMock,
 * track, newPage }` com `env = { DSH_URL, E2E_ROOT, E2E_WS, E2E_SESSIONS_DIR,
 * E2E_MOCK_LOG, OUT_DIR, DSH_CHECKOUT }` e chama `finish()` no fim. A lista
 * ORDENADA das fases da suíte vive em `scripts/e2e/phases.txt` e o runner da
 * suíte é `scripts/e2e/run-ui-suite.sh` (uma instância limpa por fase).
 * Cabeçalho das fases: todas as fases atuais exigem um servidor limpo por
 * execução (a F5-02 agrupa fases por servidor; ver `phases.txt`).
 *
 * `finish()` sai 1 se algum check falhou OU houve pageErrors/bootWarnings; console
 * errors são reportados, não reprovam. Aviso do Mac: com o Chrome do SISTEMA o
 * `page.close()`/`context.close()` derrubam o Chrome inteiro — prefira o Chromium
 * do Playwright, não feche página/contexto no meio da fase (navegue a about:blank)
 * e feche o browser só em finish()/crash().
 */
import { chromium } from 'playwright-core'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
// O leitor do log do mock vive na lib da F2-08 (btw-mock.mjs) e é reexportado
// aqui para o contrato da F0-06 não mudar: a lib não pode importar este runner
// (o CLI tem top-level await — uma importação de volta fecharia um ciclo morto).
import { readMockLog } from './lib/btw-mock.mjs'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Um `token=<valor>` nunca chega a relatório, tela ou detail de check. */
const TOKEN_RE = /(token=)[^\s&"']+/g
/** Tripwire do DSH (apps/web/tests/scaffold.ts): console que reprova a fase. */
const BOOT_WARNING_RE = /connection lost|gap repair|discontinuous|web boot: warning/i
/** Atributo do compositor usado pelos E2E do próprio DSH (nunca o placeholder localizado). */
const COMPOSER_SELECTOR = '[data-composer-input]'

const sanitize = (value) => String(value ?? '').replace(TOKEN_RE, '$1REDACTED')
/** A URL sem query: o token vive nela e nunca é escrito. */
const cleanUrl = (value) => {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return `${parsed.protocol}${parsed.pathname}`
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return '<url>'
  }
}

// --- estado do módulo --------------------------------------------------------
let browser
let context
let page
let started = false
let checks = []
let pageErrors = []
let bootWarnings = []
let consoleErrors = []
let consoleMessages = []
let failedResponses = []
let reportExtra = {}

const outDir = () => process.env.OUT_DIR ?? '.'
const phaseName = () => process.env.PHASE ?? 'smoke'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** Raiz do repo (`scripts/e2e/ui-e2e.mjs` → dois níveis acima). */
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))

/**
 * Diretório das fases em arquivo, resolvido a cada chamada.
 *
 * `PHASES_DIR` relativo é resolvido contra a RAIZ DO REPO (o runner roda com cwd
 * na raiz, mas o contrato não depende disso); absoluto é usado como veio.
 * @returns {URL} a URL com barra final, própria para `new URL('<fase>.mjs', base)`.
 */
function phasesDirUrl() {
  const raw = process.env.PHASES_DIR ?? 'scripts/e2e/phases'
  const base = isAbsolute(raw) ? raw : resolve(REPO_ROOT, raw)
  return pathToFileURL(`${base}${base.endsWith('/') ? '' : '/'}`)
}

/** Erro com o formato obrigatório do projeto (exit code explícito). */
function die(what, solution, code = 3) {
  console.error(`Erro: ${what} — Solução: ${solution}`)
  process.exit(code)
}

async function readTimeline() {
  if (page === undefined) return []
  try {
    return await page.evaluate(() => window.__e2eTimeline ?? [])
  } catch {
    return []
  }
}

/** A forma da página agora, sem query/token (evidência de crash). */
async function pageShape() {
  if (page === undefined) return null
  return {
    url: cleanUrl(page.url()),
    title: await page.title().catch(() => '<none>'),
    composers: await page.locator(COMPOSER_SELECTOR).count().catch(() => -1),
    dialogs: await page.locator('[role=dialog]').count().catch(() => -1),
  }
}

// --- contrato exportado ------------------------------------------------------
export const PHASES = { smoke: runSmoke, discover: runDiscover }

/** Imprime PASS|FAIL e guarda o check (detail sanitizado, ≤ 400 caracteres). */
export function check(name, ok, detail = '') {
  const clean = sanitize(detail)
  checks.push({ name, ok: Boolean(ok), detail: clean.slice(0, 400) })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  [${clean.slice(0, 200)}]`}`)
}

/** Screenshot em <OUT_DIR>/<fase>-<name>.png. */
export async function shot(name) {
  if (page === undefined) return
  try {
    mkdirSync(outDir(), { recursive: true })
    await page.screenshot({ path: join(outDir(), `${phaseName()}-${name}.png`) })
  } catch {
    /* evidência acessória: um screenshot que falha não derruba a fase */
  }
}

/** Nomeia um passo na timeline da página (e imprime a URL sem query quando TRACE ligado). */
export async function trace(step) {
  const url = page === undefined ? '<none>' : cleanUrl(page.url())
  console.log(`TRACE ${step} ${url}`)
  if (page === undefined) return
  try {
    await page.evaluate((nome) => {
      ;(window.__e2eTimeline ??= []).push({ at: Math.round(performance.now()), step: nome })
    }, step)
  } catch {
    /* a timeline é evidência de crash: indisponível depois de navegar para fora */
  }
}

/** Linhas JSON válidas do log do provider falso (contrato F0-06; leitor em `btw-mock.mjs`). */
export { readMockLog }

/** Polling de 100 ms até `pred(log)` devolver algo verdadeiro; senão Erro/Solução. */
export async function waitForMock(pred, ms = 15000) {
  const deadline = Date.now() + ms
  for (;;) {
    const log = readMockLog()
    try {
      const value = pred(log)
      if (value) return value
    } catch {
      /* predicado que lança conta como "ainda não" */
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `Erro: timeout de ${ms} ms esperando o log do mock (${process.env.E2E_MOCK_LOG ?? '<sem E2E_MOCK_LOG>'}) — Solução: confira o provider e2e-mock no perfil e o cordis.patch.yml do home`,
      )
    }
    await sleep(100)
  }
}

/** Conta as linhas do log do SERVIDOR que casam com `regex`, SEM imprimi-las. */
export function serverLogCount(regex) {
  const path = process.env.E2E_SERVER_LOG
  if (path === undefined || path === '') {
    throw new Error(
      'Erro: E2E_SERVER_LOG não definido — Solução: rode via scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs',
    )
  }
  const flags = regex.flags.replace('g', '')
  const test = new RegExp(regex.source, flags)
  let count = 0
  for (const line of readFileSync(path, 'utf8').split('\n')) if (test.test(line)) count += 1
  return count
}

/** O compositor NUNCA se ancora no placeholder localizado: atributo data-* do DSH. */
export function composer(targetPage) {
  return targetPage.locator(COMPOSER_SELECTOR).first()
}

/**
 * Liga os coletores do runner a uma página (a principal e as EXTRA das fases).
 *
 * `pageerror`/`console`/`response` alimentam os arrays que `finish()` e
 * `crash()` gravam no relatório; `bootWarnings` reprova a fase.
 * @param {import('playwright-core').Page} targetPage - página a acompanhar.
 */
function attachCollectors(targetPage) {
  targetPage.on('pageerror', (error) => {
    pageErrors.push(sanitize(error.stack ?? error).slice(0, 400))
  })
  targetPage.on('console', (message) => {
    const text = sanitize(message.text())
    consoleMessages.push(`console.${message.type()}: ${text}`)
    if (message.type() === 'error') consoleErrors.push(text.slice(0, 400))
    if (BOOT_WARNING_RE.test(text)) bootWarnings.push(text.slice(0, 400))
  })
  targetPage.on('response', (response) => {
    if (response.status() < 400) return
    try {
      failedResponses.push(`${response.request().method()} ${new URL(response.url()).pathname}`)
    } catch {
      /* URL sintética: sem pathname legível */
    }
  })
}

/**
 * Liga uma página EXTRA aos coletores que o `finish()` lê (`h.track(page)`).
 * @param {import('playwright-core').Page} targetPage - página da fase.
 * @returns {import('playwright-core').Page} a mesma página (para encadear).
 */
export function track(targetPage) {
  attachCollectors(targetPage)
  return targetPage
}

/**
 * Cria um contexto+página com as opções do E2E de browser (`h.newPage`).
 *
 * Usa o `newBtwPage` da lib da F2-08 (viewport 1440×900, `locale: 'en-US'`,
 * painel da sessão desafixado, `colorScheme` opcional) e liga a página aos
 * coletores do runner com {@link track}. Precisa de `start()` já executado (o
 * browser é dele).
 * @param {{ colorScheme?: 'dark' | 'light' | 'no-preference' }} [options] - tema.
 * @returns {Promise<{ context: import('playwright-core').BrowserContext,
 *   page: import('playwright-core').Page }>} o contexto e a página.
 */
export async function newPage(options = {}) {
  if (!started) await start()
  // Import dinâmico: a lib da F2-08 importa `readMockLog` deste módulo (sem ciclo
  // estático — este arquivo é o "host" do runner, a lib é a camada de cima).
  const { newBtwPage } = await import('./lib/btw-page.mjs')
  const { context: extraContext, page: extraPage } = await newBtwPage(browser, options)
  track(extraPage)
  return { context: extraContext, page: extraPage }
}

/** Sobe o browser e instala os coletores + a timeline da página. */
export async function start(options = {}) {
  if (started) return { browser, context, page }
  const url = process.env.DSH_URL
  if (url === undefined || url === '') {
    die('DSH_URL ausente', 'rode via scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs', 2)
  }
  mkdirSync(outDir(), { recursive: true })

  const executablePath = process.env.E2E_BROWSER_PATH ?? process.env.CHROME_PATH
  if (executablePath !== undefined && executablePath !== '') {
    browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] })
  } else {
    try {
      // Chromium do Playwright (PLAYWRIGHT_BROWSERS_PATH já aponta para o HD externo).
      browser = await chromium.launch({ headless: true })
    } catch (firstError) {
      try {
        browser = await chromium.launch({ channel: 'chrome', headless: true })
      } catch (secondError) {
        die(
          `nenhum browser utilizável para o Playwright (${sanitize(firstError).split('\n')[0]}; ${sanitize(secondError).split('\n')[0]})`,
          'PLAYWRIGHT_BROWSERS_PATH=/Volumes/Ext2TB/Caches/Library-Caches/ms-playwright pnpm exec playwright-core install chromium',
          3,
        )
      }
    }
  }

  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
    colorScheme: process.env.E2E_COLOR_SCHEME ?? 'dark',
  })
  page = await context.newPage()
  track(page)

  // Timeline própria do teste: o compositor e um diálogo entrando/saindo é a única
  // diferença entre "o produto fechou" e "o script errou" num crash.
  await page.addInitScript(() => {
    window.__e2eTimeline = []
    const interest = (node) =>
      node instanceof Element &&
      (node.matches('[data-composer-input],[role=dialog]') ||
        node.querySelector('[data-composer-input],[role=dialog]') !== null)
    const note = (kind, node) => {
      if (!interest(node)) return
      window.__e2eTimeline.push({
        at: Math.round(performance.now()),
        kind,
        dialogs: document.querySelectorAll('[role=dialog]').length,
        composers: document.querySelectorAll('[data-composer-input]').length,
      })
      if (window.__e2eTimeline.length > 400) window.__e2eTimeline.shift()
    }
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) note('added', node)
        for (const node of record.removedNodes) note('removed', node)
      }
    }).observe(document, { childList: true, subtree: true })
  })

  started = true
  return { browser, context, page }
}

/** Grava <fase>.report.json, imprime o resumo e sai 0/1. */
export async function finish() {
  const report = {
    phase: phaseName(),
    checks,
    pageErrors,
    bootWarnings,
    consoleErrors,
    failedResponses,
    timeline: await readTimeline(),
    ...sanitizeReportExtra(reportExtra),
  }
  const failed = checks.filter((item) => !item.ok).length
  try {
    mkdirSync(outDir(), { recursive: true })
    writeFileSync(join(outDir(), `${phaseName()}.report.json`), JSON.stringify(sanitizeDeep(report), null, 2))
  } catch {
    /* sem relatório não há veredito auditável: o resumo abaixo ainda diz o essencial */
  }
  console.log(
    `\n${phaseName()}: ${checks.length - failed}/${checks.length} checks; pageErrors=${pageErrors.length} bootWarnings=${bootWarnings.length}`,
  )
  if (browser !== undefined) await browser.close().catch(() => {})
  process.exit(failed === 0 && pageErrors.length === 0 && bootWarnings.length === 0 ? 0 : 1)
}

/** Erro fatal: relatório de crash + screenshot + pilha sanitizada e sai 1. */
export async function crash(err, where = '') {
  const detail = {
    phase: phaseName(),
    where,
    error: sanitize(err?.stack ?? err).slice(0, 4000),
    shape: await pageShape(),
    timeline: await readTimeline(),
    checks,
  }
  console.log(`\nCRASH ${phaseName()}${where === '' ? '' : ` em ${where}`}: ${sanitize(err?.message ?? err).slice(0, 400)}`)
  try {
    mkdirSync(outDir(), { recursive: true })
    writeFileSync(join(outDir(), `${phaseName()}.crash.json`), JSON.stringify(sanitizeDeep(detail), null, 2))
    writeFileSync(
      join(outDir(), `${phaseName()}.report.json`),
      JSON.stringify(sanitizeDeep({ phase: phaseName(), crashed: where, checks, pageErrors, bootWarnings, consoleErrors, failedResponses }), null, 2),
    )
  } catch {
    /* a linha CRASH impressa acima já carrega o essencial */
  }
  await shot('crash')
  if (browser !== undefined) await browser.close().catch(() => {})
  process.exit(1)
}

/** Sanitiza strings dentro de objetos simples (relatório e detalhes). */
function sanitizeDeep(value) {
  if (typeof value === 'string') return sanitize(value)
  if (Array.isArray(value)) return value.map(sanitizeDeep)
  if (value !== null && typeof value === 'object') {
    const out = {}
    for (const [key, item] of Object.entries(value)) out[key] = sanitizeDeep(item)
    return out
  }
  return value
}

const sanitizeReportExtra = (extra) => sanitizeDeep(extra)

// --- esperas -----------------------------------------------------------------
/** Espera `pred()` (sincrono ou async) devolver algo verdadeiro; resolve false no timeout. */
async function waitFor(pred, ms, interval = 100) {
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

/** Espera a shell renderizar (body com texto > 20 caracteres), até 60 s. */
async function waitShell() {
  return waitFor(
    async () => {
      const length = await page.evaluate(() => (document.body?.innerText ?? '').length)
      return length > 20
    },
    60000,
    250,
  )
}

/**
 * Espera o compositor aparecer (sem reprovar se não aparecer): o `discover` fica inútil
 * se fotografar a tela "Loading plugins…". É espera de observação, não check.
 */
async function waitComposer(ms = 30000) {
  return waitFor(async () => (await page.locator(COMPOSER_SELECTOR).count()) > 0, ms, 250)
}

// --- fases -------------------------------------------------------------------
/**
 * smoke: a página responde (HTTP < 400), a shell renderiza, o cliente REAL da F2-02
 * NÃO emite aviso `[dsh-btw]` no console (o check `STUB-ONLY` do cliente-esqueleto
 * da F0-04 foi removido na F2-08), o log do servidor não tem erro do plugin e o
 * tripwire (pageErrors/bootWarnings) está limpo.
 */
async function runSmoke() {
  const bound = await start()
  await trace('smoke:goto')
  const response = await bound.page.goto(process.env.DSH_URL, { waitUntil: 'domcontentloaded', timeout: 60000 })
  const status = response === null ? 0 : response.status()
  check('a página responde (HTTP < 400)', status > 0 && status < 400, `HTTP ${status}`)

  const rendered = await waitShell()
  check('a shell renderiza', rendered, rendered ? 'body com texto' : 'body vazio após 60 s')
  // Espera de observação (não é check): o plugin monta com o compositor, e um
  // aviso de degradação só pode ser julgado depois disso.
  await waitComposer()

  // O cliente real degrada com `console.warn('[dsh-btw] …')` (createWarner); um
  // boot saudável não emite nenhum aviso do plugin.
  const warnings = consoleMessages.filter((line) => line.includes('[dsh-btw]'))
  check(
    'nenhum aviso [dsh-btw] no console depois que a shell renderiza',
    warnings.length === 0,
    warnings.length === 0 ? '0 avisos do plugin' : warnings.slice(0, 3).join(' | ').slice(0, 200),
  )

  const serverErrors = serverLogCount(/dsh-btw.*(error|fail|cannot)|Full diagnostics/i)
  check('log do servidor sem erro do plugin', serverErrors === 0, `${serverErrors} linha(s)`)

  await shot('shell')
  check(
    'tripwire: sem pageErrors nem bootWarnings',
    pageErrors.length === 0 && bootWarnings.length === 0,
    `pageErrors=${pageErrors.length} bootWarnings=${bootWarnings.length}`,
  )
  await finish()
}

/**
 * discover: o que o DOM real do alpha.3 mostra sem sessão (compositor, controles,
 * data-* e landmarks). Serve à F2-08 para o `openApp`; nenhum check obrigatório
 * além de "a página responde".
 */
async function runDiscover() {
  const bound = await start()
  await trace('discover:goto')
  const response = await bound.page.goto(process.env.DSH_URL, { waitUntil: 'domcontentloaded', timeout: 60000 })
  const status = response === null ? 0 : response.status()
  check('a página responde (HTTP < 400)', status > 0 && status < 400, `HTTP ${status}`)
  await waitShell()
  await waitComposer()

  const discovery = await bound.page.evaluate(() => {
    const controlSelectors = 'button,[role=button],textarea,input,[contenteditable=true],[role=textbox],[role=combobox]'
    const controls = [...document.querySelectorAll(controlSelectors)].slice(0, 60).map((element) => ({
      tag: element.tagName.toLowerCase(),
      role: element.getAttribute('role'),
      'aria-label': element.getAttribute('aria-label'),
      placeholder: element.getAttribute('placeholder'),
      text: (element.textContent ?? '').trim().slice(0, 40),
    }))
    const counts = new Map()
    for (const element of document.querySelectorAll('*')) {
      for (const attribute of element.attributes) {
        if (!attribute.name.startsWith('data-')) continue
        counts.set(attribute.name, (counts.get(attribute.name) ?? 0) + 1)
      }
    }
    const dataAttributes = {}
    for (const [name, count] of [...counts.entries()].sort((left, right) => right[1] - left[1]).slice(0, 80)) dataAttributes[name] = count
    const countOf = (selector) => document.querySelectorAll(selector).length
    const phaseNode = document.querySelector('[data-content-phase]')
    const landmarks = {
      composer: countOf('[data-composer-input]'),
      conversationSession: countOf('[data-conversation-session]'),
      dialogs: countOf('[role=dialog]'),
      queueDock: countOf('[data-queue-dock]'),
      questionKey: countOf('[data-question-key]'),
      contentPhase: phaseNode === null ? null : phaseNode.getAttribute('data-content-phase'),
    }
    return {
      title: document.title,
      bodyText: (document.body?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 1500),
      controls,
      dataAttributes,
      landmarks,
    }
  })

  reportExtra = {
    title: sanitize(discovery.title),
    urlPath: cleanUrl(bound.page.url()),
    bodyText: discovery.bodyText,
    controls: discovery.controls,
    dataAttributes: discovery.dataAttributes,
    landmarks: discovery.landmarks,
    consoleHead: consoleMessages.slice(0, 20),
  }
  await shot('01')
  await finish()
}

// --- CLI ---------------------------------------------------------------------
/**
 * Resolve a fase: registro no `PHASES` (smoke/discover/spikes) ou IMPORT
 * DINÂMICO de `scripts/e2e/phases/<nome>.mjs` (fases da F2-08+).
 * @param {string} phase - nome da fase (`PHASE`).
 * @returns {Promise<{ run: (h?: object) => Promise<void>, meta: { name: string, budgetMs?: number } }>}
 */
async function resolvePhase(phase) {
  const registered = PHASES[phase]
  if (registered !== undefined) return { run: registered, meta: { name: phase } }
  const dir = phasesDirUrl()
  let module
  try {
    module = await import(new URL(`${phase}.mjs`, dir))
  } catch (error) {
    die(
      `fase desconhecida: ${phase} (${sanitize(error?.message ?? error).slice(0, 120)})`,
      `use PHASE com uma destas: ${Object.keys(PHASES).join(' | ')} ou um arquivo de ${dir.pathname}`,
      2,
    )
  }
  if (typeof module.default !== 'function') {
    die(`fase ${phase} sem export default função`, `${dir.pathname}${phase}.mjs exporta meta e default run(h)`, 2)
  }
  // Os spikes registram a chave antes de start(): manter o objeto mutável.
  PHASES[phase] = module.default
  return { run: module.default, meta: module.meta ?? { name: phase } }
}

/**
 * Executa uma fase com o handle do contrato (`h`) e o watchdog de `meta.budgetMs`.
 * @param {{ run: (h: object) => Promise<void>, meta: { name: string, budgetMs?: number } }} resolved -
 *   fase resolvida + meta.
 * @returns {Promise<void>} resolve com o relatório gravado; erro ⇒ `crash()`.
 */
async function runPhase(resolved) {
  const bound = await start()
  const env = {
    DSH_URL: process.env.DSH_URL ?? '',
    E2E_ROOT: process.env.E2E_ROOT ?? '',
    E2E_WS: process.env.E2E_WS ?? '',
    E2E_SESSIONS_DIR: process.env.E2E_SESSIONS_DIR ?? '',
    E2E_MOCK_LOG: process.env.E2E_MOCK_LOG ?? '',
    OUT_DIR: process.env.OUT_DIR ?? '',
    DSH_CHECKOUT: process.env.DSH_CHECKOUT ?? '',
  }
  const h = {
    browser: bound.browser,
    context: bound.context,
    page: bound.page,
    env,
    check,
    shot,
    trace,
    readMockLog,
    waitForMock,
    track,
    newPage,
  }
  const budgetMs = typeof resolved.meta.budgetMs === 'number' && resolved.meta.budgetMs > 0 ? resolved.meta.budgetMs : 90000
  let watchdog
  const timeout = new Promise((_, reject) => {
    watchdog = setTimeout(
      () => reject(new Error(`watchdog de ${budgetMs} ms estourado na fase ${resolved.meta.name}`)),
      budgetMs,
    )
  })
  try {
    await Promise.race([resolved.run(h), timeout])
  } finally {
    clearTimeout(watchdog)
  }
  await finish()
}

async function main() {
  process.on('unhandledRejection', (error) => {
    void crash(error, 'unhandledRejection')
  })
  process.on('uncaughtException', (error) => {
    void crash(error, 'uncaughtException')
  })
  if (process.env.DSH_URL === undefined || process.env.DSH_URL === '') {
    die('DSH_URL ausente', 'rode via scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs', 2)
  }
  const phase = process.env.PHASE ?? 'smoke'
  const resolved = await resolvePhase(phase)
  try {
    await runPhase(resolved)
  } catch (error) {
    await crash(error, `fase ${phase}`)
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
