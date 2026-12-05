#!/usr/bin/env node
/**
 * Contrato do artefato cliente (F2-02, PASSO 7): valida `lib/client.cjs` — o
 * arquivo CJS que o `client-modules` do DSH serve como
 * `window.__ModuleLoader__.load({ id, factory })`.
 *
 * Zero dependências de runtime (só `node:` + `PLATFORM_MODULES` do
 * `tsdown.config.ts`). Sai 1 com `Erro: … — Solução: …` quando:
 * - o banner/rodapé do `__ModuleLoader__` não são exatos;
 * - `id` ≠ nome do pacote (o shell indexa a linha pelo nome do pacote);
 * - `module.exports` não tem exatamente `{ inject, apply }`, com `inject` igual
 *   à lista de serviços do PASSO 1 e `apply` função;
 * - algum `require()` pedido pelo bundle não está em {@link PLATFORM_MODULES};
 * - o bundle contém React inlinado (`react.transitional.element` /
 *   `ReactCurrentDispatcher`);
 * - há API proibida (`randomUUID`, `eval(`, `new Function(`) — R06/R14;
 * - o artefato passa de 900 KiB (guarda contra inlinar `react-dom`).
 *
 * Uso:
 *   node scripts/check-client-bundle.mjs [--file lib/client.cjs]
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { PLATFORM_MODULES } from '../tsdown.config.ts'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DEFAULT_FILE = resolve(ROOT, 'lib/client.cjs')

/** Teto do artefato (guarda contra inlinar `react-dom`). */
const MAX_BYTES = 900 * 1024

/** Lista do `inject` de módulo do PASSO 1 (serviços-base reais mais o Remote). */
const EXPECTED_INJECT = ['remote', 'slots', 'locale']

/** Banner exato gerado pelo `banner` do tsdown. */
const BANNER_PREFIX = 'window.__ModuleLoader__.load({ id: "dsh-btw-sidecar"'
/** Rodapé exato gerado pelo `footer` do tsdown. */
const FOOTER = 'return module.exports; } });'

/**
 * Falha do contrato no formato da casa e encerra o processo.
 * @param {string} problem - o que falhou.
 * @param {string} solution - o que fazer.
 * @returns {never}
 */
function fail(problem, solution) {
  console.error(`Erro: ${problem} — Solução: ${solution}`)
  process.exit(1)
}

/**
 * Lê `--file <caminho>` (ou o padrão `lib/client.cjs`).
 * @param {string[]} argv - argumentos do processo (sem `node`/script).
 * @returns {string} caminho absoluto do artefato.
 */
function fileFromArgs(argv) {
  let file = DEFAULT_FILE
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--file') {
      const next = argv[index + 1]
      if (next === undefined || next === '') {
        fail('--file exige um caminho', 'use --file lib/client.cjs (ou omita a opção)')
      }
      file = resolve(process.cwd(), next)
      index += 1
      continue
    }
    if (argument === '-h' || argument === '--help') {
      console.log('uso: node scripts/check-client-bundle.mjs [--file lib/client.cjs]')
      process.exit(0)
    }
    fail(`argumento inesperado: ${argument}`, 'use --file <caminho> (veja --help)')
  }
  return file
}

/**
 * Cria a função inerte usada como `require` falso: um Proxy que devolve a si
 * mesmo em `get`/`apply`/`construct`, para o código de nível de módulo
 * (`createTypertRemoteInfo(…)`, `React.memo(…)`) não quebrar o carregamento.
 * @returns {Function} o `require` inerte.
 */
function inertRequire() {
  const target = function inertValue() {}
  const proxy = new Proxy(target, {
    get() { return proxy },
    apply() { return proxy },
    construct() { return proxy },
  })
  return proxy
}

/**
 * Emula o `document` do shell para o bundle poder carregar fora do navegador.
 *
 * O build resolve a condição `browser` e `decode-named-character-reference`
 * usa `document.createElement('i')` no nível do módulo (decodificador DOM,
 * mesma semântica, bundle menor). O shell real sempre tem `document`; este
 * harness (Node) precisa do mínimo para a avaliação dos módulos.
 * @returns {{ createElement: () => { innerHTML: string, textContent: string } }}
 *   um `document` mínimo.
 */
function documentStub() {
  return { createElement: () => ({ innerHTML: '', textContent: '' }) }
}

/**
 * Executa o bundle num `window` falso e devolve o que o loader recebeu.
 * @param {string} source - conteúdo de `lib/client.cjs`.
 * @returns {{ id: string, factory: Function }} o spec capturado.
 */
function loadBundle(source) {
  const calls = []
  const previousWindow = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load(spec) {
        calls.push(spec)
      },
    },
  }
  try {
    vm.runInThisContext(source, { filename: 'lib/client.cjs' })
  } catch (error) {
    fail(
      `o bundle lançou ao carregar: ${error instanceof Error ? error.name : String(error)}`,
      'rode "pnpm run build" e confira se o tsdown emitiu um artefato CJS válido',
    )
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
  if (calls.length !== 1) {
    fail(
      `window.__ModuleLoader__.load foi chamado ${calls.length} vez(es); esperado exatamente 1`,
      'confira o banner/footer do tsdown.config.ts',
    )
  }
  return calls[0]
}

/**
 * Confere banner, rodapé e o formato textual do artefato.
 * @param {string} source - conteúdo do artefato.
 * @param {string} file - caminho (mensagem de erro).
 */
function checkText(source, file) {
  if (!source.startsWith(BANNER_PREFIX)) {
    fail(`banner do __ModuleLoader__ ausente/errado em ${file}`, 'confira o "banner" do client no tsdown.config.ts')
  }
  if (!source.trimEnd().endsWith(FOOTER)) {
    fail(`rodapé do __ModuleLoader__ ausente/errado em ${file}`, 'confira o "footer" do client no tsdown.config.ts')
  }
  if (source.includes('react.transitional.element') || source.includes('ReactCurrentDispatcher')) {
    fail(
      `React foi inlinado em ${file}`,
      'mantenha react/react-dom/react/jsx-runtime como externals (PLATFORM_MODULES)',
    )
  }
  if (/\brandomUUID\b/.test(source)) {
    fail(`o bundle contém randomUUID (indefinido em HTTP de LAN, RC-38/N6) em ${file}`, 'use crypto.getRandomValues')
  }
  if (/\beval\s*\(/.test(source)) {
    fail(`o bundle contém eval( (R14) em ${file}`, 'remova o código dinâmico')
  }
  if (/new\s+Function\s*\(/.test(source)) {
    fail(`o bundle contém new Function( (R14) em ${file}`, 'remova o código dinâmico')
  }
  const size = Buffer.byteLength(source)
  if (size > MAX_BYTES) {
    fail(
      `artefato com ${(size / 1024).toFixed(1)} KiB (> ${MAX_BYTES / 1024} KiB) em ${file}`,
      'verifique um pacote inlinado indevidamente (react-dom?) e ajuste os externals',
    )
  }
  return size
}

/**
 * Ponto de entrada do contrato.
 */
function main() {
  if (globalThis.document === undefined) globalThis.document = documentStub()
  const file = fileFromArgs(process.argv.slice(2))
  if (!existsSync(file)) {
    fail(`artefato ausente: ${file}`, 'rode "pnpm run build" antes de "pnpm run check:client-bundle"')
  }
  const manifest = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))
  const packageName = manifest.name
  if (typeof packageName !== 'string' || packageName === '') {
    fail('package.json sem "name"', 'confira o nome do pacote')
  }
  const source = readFileSync(file, 'utf8')
  const size = checkText(source, file)

  const spec = loadBundle(source)
  if (spec.id !== packageName) {
    fail(
      `id do bundle "${String(spec.id)}" ≠ nome do pacote "${packageName}"`,
      'o id do __ModuleLoader__ deve ser o nome de pacote nu',
    )
  }
  const requires = new Set()
  let exported
  try {
    exported = spec.factory((specifier) => {
      requires.add(specifier)
      return inertRequire()
    })
  } catch (error) {
    fail(
      `o factory do bundle lançou: ${error instanceof Error ? error.name : String(error)}`,
      'o require falso é inerte; se quebrou, há código de nível de módulo incompatível',
    )
  }
  if (exported === null || typeof exported !== 'object') {
    fail('o factory do bundle não devolveu module.exports', 'confira o "intro"/"footer" do client no tsdown.config.ts')
  }
  const keys = Object.keys(exported).sort()
  if (keys.join(',') !== 'apply,inject') {
    fail(
      `module.exports do bundle tem [${keys.join(', ')}]; esperado exatamente [apply, inject]`,
      'exporte só { inject, apply } em src/client/index.ts',
    )
  }
  if (!Array.isArray(exported.inject) || JSON.stringify(exported.inject) !== JSON.stringify(EXPECTED_INJECT)) {
    fail(
      `inject do módulo = ${JSON.stringify(exported.inject)}; esperado ${JSON.stringify(EXPECTED_INJECT)}`,
      'declare os serviços-base de src/client/index.ts como [remote, slots, locale]',
    )
  }
  if (typeof exported.apply !== 'function') {
    fail('apply do módulo não é função', 'exporte apply(ctx) em src/client/index.ts')
  }
  for (const specifier of requires) {
    if (!PLATFORM_MODULES.includes(specifier)) {
      fail(
        `require("${specifier}") fora de PLATFORM_MODULES`,
        'só o shell responde os módulos da plataforma; embuta o resto (ou mova para INLINE_SAFE)',
      )
    }
  }
  const found = [...requires].sort()
  console.log(`OK ${packageName} client bundle: ${(size / 1024).toFixed(1)} KiB, requires: ${found.join(', ') || '(nenhum)'}`)
}

main()
