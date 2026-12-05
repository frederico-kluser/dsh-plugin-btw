/**
 * Transpila `src/**\/*.ts(x)` com `ts.transpileModule` para um diretório
 * temporário e carrega os módulos por file URL — infraestrutura de teste da
 * F2-01 (reutilizada por F2-02/F2-04).
 *
 * Por que assim: os testes de integração precisam do código-fonte REAL do
 * plugin (decoradores `@Remote` incluídos) rodando sobre os singletons do
 * checkout do DSH. `ts.transpileModule` baixa decoradores standard (target
 * ES2022) e reescreve `import './x.ts'` → `'./x.js'`; o `node_modules` do
 * repositório é ligado por symlink no diretório temporário (uma `Context` só,
 * ADR-11). Nada é compilado no Acer: roda no Mac/CI.
 *
 * API fixa: `transpileSrc(): { load<T>(rel): Promise<T>; dispose(): void }`.
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

/** Raiz do repositório (`test/helpers/transpile-src.ts` → três níveis acima). */
export const REPO_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

/** Handle de uma árvore transpilada; `dispose()` é idempotente. */
export interface TranspiledSrc {
  /** Diretório temporário com `src/` transpilado (e `node_modules` por symlink). */
  readonly dir: string
  /** Importa um módulo de `src/` pela extensão `.ts` (ex.: `src/index.ts`). */
  load<T = Record<string, unknown>>(relativePath: string): Promise<T>
  /** Remove o diretório temporário. */
  dispose(): void
}

/** Opções que baixam decoradores e preservam os caminhos relativos. */
const COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  rewriteRelativeImportExtensions: true,
  allowImportingTsExtensions: true,
  sourceMap: false,
  inlineSourceMap: false,
  inlineSources: false,
  esModuleInterop: true,
  useDefineForClassFields: true,
}

/** Lista recursiva de arquivos `.ts`/`.tsx` (nunca `.d.ts`) sob `dir`. */
function sourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...sourceFiles(full))
      continue
    }
    if (entry.name.endsWith('.d.ts')) continue
    if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) files.push(full)
  }
  return files.sort()
}

/**
 * Transpila a árvore `src/` do repositório para um diretório temporário.
 * @param root - raiz do repositório (padrão: o próprio repositório).
 * @returns o handle com `load()`/`dispose()`.
 */
export function transpileSrc(root = REPO_ROOT): TranspiledSrc {
  const sourceRoot = join(root, 'src')
  if (!existsSync(sourceRoot)) throw new Error(`Erro: ${sourceRoot} não existe — Solução: rode na raiz do repositório`)
  const dir = mkdtempSync(join(tmpdir(), 'btw-src-'))
  for (const file of sourceFiles(sourceRoot)) {
    const target = join(dir, 'src', relative(sourceRoot, file)).replace(/\.tsx?$/u, '.js')
    mkdirSync(dirname(target), { recursive: true })
    const result = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file, compilerOptions: COMPILER_OPTIONS })
    writeFileSync(target, result.outputText)
  }
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name: 'btw-transpiled-src', private: true, type: 'module' })}\n`)
  // F3-06: `src/host/config.ts` importa o schema Cordis VENDORIZADO
  // (`vendor/schemastery/index.mjs`, cópia MIT commitada) por caminho relativo;
  // a árvore temporária precisa da MESMA estrutura de diretórios.
  const vendor = join(root, 'vendor')
  if (existsSync(vendor)) cpSync(vendor, join(dir, 'vendor'), { recursive: true })
  const modules = join(root, 'node_modules')
  if (existsSync(modules)) symlinkSync(modules, join(dir, 'node_modules'), 'dir')
  let disposed = false
  return {
    dir,
    async load<T = Record<string, unknown>>(relativePath: string): Promise<T> {
      const target = join(dir, relativePath.replace(/\.tsx?$/u, '.js'))
      return (await import(pathToFileURL(target).href)) as T
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
