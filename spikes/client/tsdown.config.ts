/**
 * Build do spike da F0-10 — receita da F0-04 aplicada a um pacote autocontido.
 *
 * Roda a partir da raiz do repo (`pnpm exec tsdown --config spikes/client/tsdown.config.ts`)
 * e emite `spikes/client/pkg/lib/client.js`: CJS que abre
 * `window.__ModuleLoader__.load({ id, factory })`, com os módulos de plataforma
 * (`PLATFORM_MODULES` do shell) como externals `require()` e todo o resto embutido.
 * Sem minificar; `SPIKE_REV` entra por `define` para o experimento E8 (HMR).
 */
import type { UserConfig } from 'tsdown'
import { fileURLToPath } from 'node:url'

/** Id do pacote na tabela de módulos do cliente = `name` do pacote. */
const PLUGIN_ID = 'dsh-btw-spike-client'

/** Tabela real de módulos da plataforma (`packages/client/web/src/platform.ts`, alpha.3). */
const PLATFORM_MODULES = [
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

const abs = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url))

const config: UserConfig = {
  name: `${PLUGIN_ID}/client`,
  entry: { client: abs('./pkg/src/client/index.ts') },
  outDir: abs('./pkg/lib'),
  format: 'cjs',
  platform: 'browser',
  target: 'es2024',
  dts: false,
  sourcemap: false,
  minify: false,
  clean: false,
  outputOptions: {
    entryFileNames: 'client.js',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(PLUGIN_ID)}, factory: (require) => {`,
    intro: 'var module = { exports: {} }; var exports = module.exports;',
    footer: 'return module.exports; } });',
  },
  deps: {
    neverBundle: [...PLATFORM_MODULES],
    alwaysBundle: (specifier: string) => !(PLATFORM_MODULES as readonly string[]).includes(specifier),
  },
  define: {
    __SPIKE_REV__: JSON.stringify(process.env['SPIKE_REV'] ?? 'rev1'),
    'process.env.NODE_ENV': '"production"',
    'process.env': '{}',
  },
  inputOptions: {
    resolve: {
      conditionNames: ['production', 'browser', 'import', 'module', 'default'],
    },
  },
}

export default config
