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
import type { UserConfig } from 'tsdown'

/** Id do pacote na tabela de módulos do cliente (nome do pacote). */
const PLUGIN_ID = 'dsh-btw-sidecar'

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
 * Gancho para o `decoratorPlugin()` do typert-generator / decoradores
 * standard no Host (decidido na F0-07, aplicado na F2-01).
 */
const HOST_PLUGINS: NonNullable<UserConfig['plugins']> = []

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
    neverBundle: [/^node:/, /^@deepseek-ai\//],
    alwaysBundle: (specifier: string) => !(specifier.startsWith('node:') || specifier.startsWith('@deepseek-ai/')),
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
