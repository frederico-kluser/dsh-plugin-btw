#!/usr/bin/env node
/**
 * scripts/compat/web-smoke.mjs — S5 (`smoke-web`) da matriz de compatibilidade.
 *
 * Roda SOB `scripts/e2e/with-server.sh` (env `DSH_URL` autenticada, `DSH_HOME`
 * isolado, cwd num repo de brinquedo). Nunca imprime a URL nem o token.
 *
 * Passos: troca o `?token=` pelo cookie (303 + Set-Cookie), GET da página
 * autenticada, extrai `globalThis["__DSH_BOOT__"]`/`window.__DSH_BOOT__`, exige
 * a entrada `dsh-btw-sidecar`, busca o `url` do módulo (resolvido contra o
 * documento) ⇒ 200 + JavaScript + corpo com `__ModuleLoader__` e, quando
 * `graph.release` existe, confere `graph.release.version`.
 *
 * Saída: linhas `web-smoke: …` e um marcador final `WEB_SMOKE=PASS|INACTIVE|FAIL`.
 * `INACTIVE` (exit 0) só é aceito com `BTW_COMPAT_EXPECT_DEGRADED=1` (tag que
 * precisou de `allow-version`): registra a ausência da entrada e um aviso.
 */
import { fail } from './lib.mjs'

const ENTRY_ID = 'dsh-btw-sidecar'
const EXPECT_DEGRADED = process.env.BTW_COMPAT_EXPECT_DEGRADED === '1'
const EXPECT_VERSION = process.env.BTW_COMPAT_VERSION

/** Remove qualquer `?token=` de um texto antes de imprimir. */
function redact(text) {
  return String(text)
    .replace(/([?&]token=)[^&\s"']+/gi, '$1REDACTED')
    .replace(/(dsh[_-]?token["'=:\s]+)[A-Za-z0-9._-]{8,}/gi, '$1REDACTED')
}

/** Imprime uma linha do smoke (sempre redigida). */
function note(message) {
  process.stdout.write(`web-smoke: ${redact(message)}\n`)
}

/** `fetch` com timeout explícito; devolve a resposta (sem seguir redirect por padrão). */
async function request(url, options = {}) {
  const { timeoutMs = 30000, ...rest } = options
  return fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) })
}

/**
 * Extrai o grafo `__DSH_BOOT__` do HTML servido. O formato é
 * `<script>globalThis["__DSH_BOOT__"] = {…}</script>` (com `<` escapado como
 * `\u003c`); aceitamos também `window.__DSH_BOOT__ = {…}`.
 */
function parseBoot(html) {
  const candidates = [
    /globalThis\["__DSH_BOOT__"\]\s*=\s*(\{[\s\S]*?\})\s*<\/script>/u,
    /window\.__DSH_BOOT__\s*=\s*(\{[\s\S]*?\})\s*<\/script>/u,
  ]
  for (const pattern of candidates) {
    const match = pattern.exec(html)
    if (match === null) continue
    try {
      return JSON.parse(match[1])
    } catch (error) {
      fail(`__DSH_BOOT__ não é JSON válido (${error.message})`, 'formato do HTML do DSH mudou: atualize web-smoke.mjs')
    }
  }
  fail('__DSH_BOOT__ não encontrado no HTML servido', 'confira a injeção em packages/host/webserver/src/injections.ts do tag')
}

async function main() {
  const launchUrl = process.env.DSH_URL
  if (launchUrl === undefined || launchUrl.length === 0) {
    fail('DSH_URL ausente', 'rode sob scripts/e2e/with-server.sh (é ele que sobe o servidor isolado)')
  }
  const launch = new URL(launchUrl)

  // 1) troca do token pelo cookie (303 + Set-Cookie), como o navegador faz.
  const exchange = await request(launch, { redirect: 'manual', headers: { accept: 'text/html' } })
  let cookie
  let pageUrl
  if (exchange.status === 303) {
    const setCookie = exchange.headers.get('set-cookie')
    if (setCookie === null) fail('troca do token não devolveu Set-Cookie', 'fluxo de auth do DSH mudou: atualize web-smoke.mjs')
    cookie = setCookie.split(';', 1)[0]
    const location = exchange.headers.get('location') ?? './'
    pageUrl = new URL(location, launch)
    note(`token trocado por cookie (HTTP 303; cookie ${cookie.split('=', 1)[0]}=REDACTED)`)
  } else if (exchange.status === 200) {
    pageUrl = new URL('./', launch)
    note('token trocado sem redirect (HTTP 200)')
  } else {
    fail(`troca do token devolveu HTTP ${exchange.status}`, 'confira a autenticação do dsh web (apps/cli/tests/web-auth.e2e.ts)')
  }

  // 2) página autenticada.
  const page = await request(pageUrl, { headers: cookie === undefined ? {} : { cookie } })
  if (page.status !== 200) fail(`página autenticada devolveu HTTP ${page.status}`, 'a sessão do with-server.sh existe? não imprima a URL')
  const html = await page.text()
  if (!html.includes('__DSH_BOOT__')) fail('HTML da página não injeta __DSH_BOOT__', 'o Host do tag mudou a injeção: atualize web-smoke.mjs')
  note(`página autenticada: HTTP 200 (${html.length} bytes)`)

  // 3) grafo de boot.
  const graph = parseBoot(html)
  if (typeof graph !== 'object' || graph === null || !Array.isArray(graph.entries)) {
    fail('__DSH_BOOT__ sem array entries', 'formato do WebBootGraph mudou: atualize web-smoke.mjs')
  }
  note(`graph.rev=${String(graph.rev).slice(0, 12)} entries=${graph.entries.length}`)
  if (graph.release !== undefined && graph.release !== null) {
    if (EXPECT_VERSION !== undefined && graph.release.version !== EXPECT_VERSION) {
      fail(`graph.release.version=${graph.release.version} != versão da tag ${EXPECT_VERSION}`, 'o bin.js não é do tag esperado; confira o build')
    }
    note(`graph.release.version=${String(graph.release.version)}`)
  }

  // 4) a entrada do plugin.
  const entry = graph.entries.find((candidate) => candidate?.id === ENTRY_ID)
  if (entry === undefined) {
    if (EXPECT_DEGRADED) {
      note(`AVISO: entrada '${ENTRY_ID}' ausente (variante degradada); o shell não ativa o cliente do plugin`)
      process.stdout.write('WEB_SMOKE=INACTIVE\n')
      return 0
    }
    fail(`entrada '${ENTRY_ID}' ausente do __DSH_BOOT__`, 'o plugin não foi instalado no perfil web ou o dsh.client não foi reconhecido neste tag')
  }
  if (typeof entry.url !== 'string' || entry.url.length === 0) {
    fail(`entrada '${ENTRY_ID}' sem url`, 'formato do WebBootEntry mudou: atualize web-smoke.mjs')
  }
  note(`entrada '${ENTRY_ID}' presente (inject=${(entry.inject ?? []).length}, external=${JSON.stringify(entry.external ?? [])})`)

  // 5) o módulo servido (document-relative).
  const moduleUrl = new URL(entry.url, pageUrl)
  const module = await request(moduleUrl, { headers: cookie === undefined ? {} : { cookie } })
  if (module.status !== 200) fail(`módulo do cliente devolveu HTTP ${module.status}`, 'a rota /plugins do tag não serviu o bundle; veja o log do servidor (sem token)')
  const contentType = module.headers.get('content-type') ?? ''
  const body = await module.text()
  if (!/javascript|ecmascript/iu.test(contentType)) fail(`módulo com content-type inesperado: ${contentType}`, 'o client-modules do tag mudou o content-type')
  if (!body.includes('__ModuleLoader__')) fail('módulo servido não contém __ModuleLoader__', 'o bundle do cliente não é o artefato CJS esperado (lib/client.cjs)')
  note(`módulo do cliente: HTTP 200, ${contentType.split(';', 1)[0]}, ${body.length} bytes, __ModuleLoader__ ok`)

  process.stdout.write('WEB_SMOKE=PASS\n')
  return 0
}

try {
  process.exitCode = await main()
} catch (error) {
  process.stdout.write(`web-smoke: FAIL ${redact(error.message)}\n`)
  process.stdout.write('WEB_SMOKE=FAIL\n')
  process.exitCode = 1
}
