/**
 * Build do `dsh-btw-sidecar` (ADR-13): dois artefatos, ambos COMMITADOS em
 * `lib/` para que `dsh plugin add` funcione sem rodar build na máquina que
 * instala.
 *
 * - `lib/index.js`   — metade Host: um bundle ESM para Node. Importa apenas
 *   `node:` e `@deepseek-ai/*` (os peers resolvidos pelo runtime do DSH).
 * - `lib/client.cjs` — metade Client: um artefato CJS que abre
 *   `window.__ModuleLoader__.load({ id, factory })`, o formato que a tabela de
 *   módulos do cliente do DSH espera. Os especificadores de
 *   {@link PLATFORM_MODULES} ficam como `require()` respondido pelo shell;
 *   todo o resto é embutido.
 *
 * O Host NÃO é minificado: o Typert da F2-01 lê nomes de parâmetros em runtime.
 */
import ts from 'typescript'
import type { UserConfig } from 'tsdown'
import { fileURLToPath } from 'node:url'

/** Id do pacote na tabela de módulos do cliente (nome do pacote). */
const PLUGIN_ID = 'dsh-btw-sidecar'

/**
 * Artefato Remote gerado pelo `gen:typert` (Plano A do ADR-02), embutido no
 * bundle do cliente por auto-referência (`import remote from
 * 'dsh-btw-sidecar/remote'`). O alias resolve a auto-referência do pacote de
 * forma determinística no rolldown, sem depender da resolução de `exports` do
 * Node: o `gen:typert` roda ANTES do tsdown no `build`.
 */
const REMOTE_CLIENT_ARTIFACT = fileURLToPath(new URL('./lib/typert.remote-client.js', import.meta.url))

/**
 * Runtime do protocolo copiado do checkout pelo `gen:typert` (arquivo
 * autocontido, sem imports). O bundle do cliente INLINE esse runtime (o shell
 * não serve `@deepseek-ai/*` como módulo de plataforma); apontar o alias para o
 * arquivo commitado faz o build ser determinístico TAMBÉM no CI, que roda o
 * `check:lib` sem o checkout do DSH.
 */
const REMOTE_INFO_ARTIFACT = fileURLToPath(new URL('./lib/typert.remote-info.js', import.meta.url))

/**
 * Tabela REAL de módulos da plataforma do shell
 * (`packages/client/web/src/platform.ts` do checkout do DSH, alpha.3).
 */
export const PLATFORM_MODULES = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
] as const

/** Camadas de fio que podem ser EMBUTIDAS no bundle do cliente. */
const INLINE_SAFE = /^@deepseek-ai\/dsh-typert-protocol(?:\/|$)/

/**
 * Pacotes `@deepseek-ai/*` EMPACOTADOS no bundle do Host (F3-06): cópias
 * vendorizadas do checkout (`vendor/`) do schema Cordis e do protocolo de
 * referências voláteis. O Loader os reconhece por *duck-typing*
 * (`Symbol.for('schemastery')` / `Symbol.for('cosmokit.volatile.write')`), então
 * uma cópia embutida funciona; ambos são MIT (© Shigma) e entram em
 * `THIRD_PARTY_NOTICES.md` na F5-06. O resto de `@deepseek-ai/*` continua
 * EXTERNO (peers do runtime do DSH).
 */
export const BUNDLED_DSH = ['@deepseek-ai/schemastery', '@deepseek-ai/cosmokit'] as const

/** `true` para um pacote empacotado ou seus subpaths (`<nome>/…`). */
function isBundledDsh(specifier: string): boolean {
  return BUNDLED_DSH.some(name => specifier === name || specifier.startsWith(`${name}/`))
}

/**
 * Baixa decoradores *standard* (`@Remote`) dos módulos TypeScript antes do
 * bundle — a MESMA transformação de `decoratorPlugin()` do
 * `@deepseek-ai/dsh-typert-generator/tsdown` (receita do spike F0-07). Fica
 * inlinada aqui porque o `check:lib` roda no CI **sem** o checkout do DSH; é
 * `ts.transpileModule` puro, determinístico nas duas máquinas, sem metadata.
 * @returns o plugin de transform do rolldown.
 */
function hostPlugins(): NonNullable<UserConfig['plugins']> {
  const typescriptModule = /^[^?]*\.[cm]?tsx?(?:\?|$)/
  const decoratorSyntax = /^\s*@[A-Za-z_$][\w$]*/m
  const plugin = {
    name: 'dsh-btw-decorators',
    transform: {
      filter: { id: typescriptModule },
      handler(code: string, id: string): { code: string; map: string | undefined } | undefined {
        if (!typescriptModule.test(id) || !decoratorSyntax.test(code)) return undefined
        const file = id.replace(/\?.*$/su, '')
        const result = ts.transpileModule(code, {
          fileName: file,
          compilerOptions: {
            target: ts.ScriptTarget.ES2024,
            module: ts.ModuleKind.ESNext,
            ...(file.endsWith('x') ? { jsx: ts.JsxEmit.ReactJSX } : {}),
            sourceMap: true,
          },
        })
        return {
          code: result.outputText.replace(/\n?\/\/# sourceMappingURL=.*$/u, '\n'),
          map: result.sourceMapText,
        }
      },
    },
  }
  return [plugin] as unknown as NonNullable<UserConfig['plugins']>
}

/** Gancho de plugins do bundle Host (F0-07 → F2-01). */
const HOST_PLUGINS: NonNullable<UserConfig['plugins']> = hostPlugins()

const COMMON = {
  outDir: 'lib',
  dts: false,
  sourcemap: false,
  minify: false,
  clean: false,
} as const

const host: UserConfig = {
  name: `${PLUGIN_ID}/host`,
  entry: { index: 'src/index.ts' },
  format: 'esm',
  platform: 'node',
  target: 'es2024',
  ...COMMON,
  outExtensions: () => ({ js: '.js' }),
  plugins: HOST_PLUGINS,
  deps: {
    // Exceção DECLARADA ao ADR-11 só para os pacotes de {@link BUNDLED_DSH}.
    neverBundle: [/^node:/, /^@deepseek-ai\/(?!schemastery(?:\/|$)|cosmokit(?:\/|$))/],
    alwaysBundle: (specifier: string) => isBundledDsh(specifier)
      || !(specifier.startsWith('node:') || specifier.startsWith('@deepseek-ai/')),
  },
}

const client: UserConfig = {
  name: `${PLUGIN_ID}/client`,
  entry: { client: 'src/client/index.ts' },
  format: 'cjs',
  platform: 'browser',
  target: 'es2024',
  ...COMMON,
  outputOptions: {
    entryFileNames: 'client.cjs',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(PLUGIN_ID)}, factory: (require) => {`,
    intro: 'var module = { exports: {} }; var exports = module.exports;',
    footer: 'return module.exports; } });',
    // Sem comentários no artefato: o Remote gerado (embutido) traz o banner do
    // gerador do DSH; o `test/unit/client-bundle.test.ts` proíbe qualquer
    // string `@deepseek-ai/*` fora da tabela de módulos da plataforma.
    comments: false,
  },
  deps: {
    neverBundle: [...PLATFORM_MODULES],
    alwaysBundle: (specifier: string) => !(PLATFORM_MODULES as readonly string[]).includes(specifier),
  },
  define: {
    'process.env.NODE_ENV': '"production"',
    'import.meta.env.MODE': '"production"',
    'import.meta.env': '{"MODE":"production"}',
    'process.env': '{}',
  },
  inputOptions: {
    resolve: {
      conditionNames: ['production', 'browser', 'import', 'module', 'default'],
      alias: {
        // Auto-referência do pacote → artefato Remote gerado (inlinado).
        'dsh-btw-sidecar/remote': REMOTE_CLIENT_ARTIFACT,
        // Runtime do protocolo → cópia commitada do checkout (inlinada).
        '@deepseek-ai/dsh-typert-protocol/remote-info': REMOTE_INFO_ARTIFACT,
      },
    },
  },
  plugins: [
    {
      // Purity gate: importar o VALOR de um @deepseek-ai/* fora da tabela de
      // módulos (ou de uma camada de fio inline-safe) é erro de build — evita
      // duplicar uma instância de runtime ou pedir um specifier que o shell
      // não sabe responder. Colaboração se dá por serviços Cordis ou slots.
      name: 'dsh-btw-client-purity',
      resolveId(source: string) {
        if (!source.startsWith('@deepseek-ai/')) return null
        if ((PLATFORM_MODULES as readonly string[]).includes(source)) return null
        if (INLINE_SAFE.test(source)) return null
        throw new Error(
          `Erro: o cliente importa o VALOR "${source}" — Solução: use import type, um serviço Cordis ou slots`,
        )
      },
    },
  ],
}

export default [host, client] satisfies UserConfig[]
