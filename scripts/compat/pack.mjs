#!/usr/bin/env node
/**
 * scripts/compat/pack.mjs — empacota o plugin e imprime o diretório do pacote.
 *
 *   node scripts/compat/pack.mjs [--stamp <carimbo>] [--checkout <checkout>]
 *
 * `pnpm pack --pack-destination <stateRoot>/pkg/<carimbo>` + `tar -xzf` gera
 * `<stateRoot>/pkg/<carimbo>/package/` com SÓ os arquivos publicáveis (sem
 * `node_modules` do repo, cujos symlinks apontam para o checkout principal) e
 * liga `@deepseek-ai/dsh-typert-protocol`/`zod` ao checkout SOB TESTE.
 * A última linha do stdout é o diretório do pacote (para scripts).
 */
import { join } from 'node:path'
import {
  TMP_ROOT, fail, linkPackedDependencies, loadMatrix, packPlugin, stamp,
} from './lib.mjs'

function parseArgs(argv) {
  const options = { stamp: stamp(), checkout: process.env.DSH_CHECKOUT }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--stamp') options.stamp = argv[++index]
    else if (argument.startsWith('--stamp=')) options.stamp = argument.slice('--stamp='.length)
    else if (argument === '--checkout') options.checkout = argv[++index]
    else if (argument.startsWith('--checkout=')) options.checkout = argument.slice('--checkout='.length)
    else if (argument === '-h' || argument === '--help') {
      process.stdout.write('uso: node scripts/compat/pack.mjs [--stamp <carimbo>] [--checkout <checkout>]\n')
      process.exit(0)
    } else fail(`argumento desconhecido: ${argument}`, 'use --stamp/--checkout (veja --help)')
  }
  return options
}

try {
  const options = parseArgs(process.argv.slice(2))
  const matrix = loadMatrix()
  const checkout = options.checkout ?? matrix.primaryCheckout
  const packed = packPlugin(matrix, { stamp: options.stamp, env: { TMPDIR: TMP_ROOT } })
  const links = linkPackedDependencies(packed.packageDir, checkout)
  process.stderr.write(`pack: tarball=${packed.tarball}\n`)
  process.stderr.write(`pack: pacote=${packed.packageDir}\n`)
  process.stderr.write(`pack: typert-protocol=${links.protocol}\npack: zod=${links.zod}\n`)
  process.stdout.write(`${join(packed.dir, 'package')}\n`)
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
}
