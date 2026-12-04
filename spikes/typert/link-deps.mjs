#!/usr/bin/env node
/**
 * Liga os pacotes do CHECKOUT do DSH (e o `zod` do checkout) em
 * `spikes/typert/node_modules/` — só para TIPOS e para o gerador; nada é
 * instalado do npm (ADR-11: uma 2ª cópia dos singletons quebraria o runtime).
 *
 * Os links nascem no diretório do spike (gitignored) para que o gerador, o
 * `tsc` e o bundle do cliente resolvam `@deepseek-ai/*` a partir daqui. Se o
 * `pnpm run setup:dev` do repo já criou os mesmos nomes em `node_modules/` do
 * repo, o que vale é esta cópia mais próxima — o realpath é o MESMO arquivo do
 * checkout, então não há duplicação de módulo.
 *
 * Idempotente: confere `realpath` e só recria o link quando diverge.
 * Uso: `DSH_CHECKOUT=… node spikes/typert/link-deps.mjs`.
 */

import { existsSync, lstatSync, mkdirSync, realpathSync, unlinkSync, symlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SELF = dirname(fileURLToPath(import.meta.url))
export const DSH_CHECKOUT = process.env.DSH_CHECKOUT ?? '/Volumes/Ext2TB/Projects/deepseek-harness'
export const SPIKE_NODE_MODULES = join(SELF, 'node_modules')

/**
 * Alvos relativos ao checkout: o `name` do package.json de cada um é lido, nunca
 * adivinhado. `zod` é o runtime do pacote instalado (o `link:` do perfil não
 * instala dependências, então o pacote construído precisa do symlink).
 */
const LINKS = [
  'packages/typert/protocol',
  'packages/typert/generator',
  'packages/core/agent',
  'packages/core/session',
  'vendor/cordis',
  'node_modules/zod',
]

function real(path) {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}

function removeEntry(path) {
  try {
    if (lstatSync(path).isSymbolicLink()) unlinkSync(path)
  } catch {
    /* não existe */
  }
}

function packageName(target) {
  const manifest = join(target, 'package.json')
  if (!existsSync(manifest)) throw new Error(`link-deps: ${target} não tem package.json`)
  return JSON.parse(String(require('node:fs').readFileSync(manifest, 'utf8'))).name
}

// `require` não existe em ESM: leitura via import síncrono do node:module.
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)

/** Garante os links; devolve um relatório legível. */
export function ensureLinks() {
  if (!existsSync(join(DSH_CHECKOUT, 'package.json'))) {
    throw new Error(
      `Erro: checkout do DSH ausente em ${DSH_CHECKOUT} — Solução: exporte DSH_CHECKOUT para o checkout buildado do Mac`,
    )
  }
  mkdirSync(SPIKE_NODE_MODULES, { recursive: true })
  const report = []
  for (const relative of LINKS) {
    const target = join(DSH_CHECKOUT, relative)
    if (!existsSync(target)) {
      throw new Error(`Erro: ${target} não existe no checkout — Solução: confira DSH_CHECKOUT/versão do DSH`)
    }
    const name = packageName(target)
    const linkPath = join(SPIKE_NODE_MODULES, name)
    const wanted = real(target) ?? resolve(target)
    if (real(linkPath) === wanted) {
      report.push(`ok       ${name} -> ${wanted}`)
      continue
    }
    mkdirSync(dirname(linkPath), { recursive: true })
    removeEntry(linkPath)
    symlinkSync(wanted, linkPath, 'dir')
    report.push(`criado   ${name} -> ${wanted}`)
  }
  return report
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const line of ensureLinks()) console.log(line)
  console.log(`link-deps: ${LINKS.length} links conferidos em ${SPIKE_NODE_MODULES}`)
}

