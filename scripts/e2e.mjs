#!/usr/bin/env node
/**
 * scripts/e2e.mjs — runner do E2E HEADLESS keyless da F4-05 (ROADMAP §7.2 T9).
 *
 *   pnpm run test:e2e --dsh-root /Volumes/Ext2TB/Projects/deepseek-harness
 *   pnpm run test:e2e -- --dsh-root …          # aceito: o `--` isolado é descartado
 *
 * O runner:
 * 1. resolve/valida o checkout do DSH (`--dsh-root` → `$DSH_CHECKOUT` →
 *    `~/Projects/deepseek-harness` → `/Volumes/Ext2TB/Projects/deepseek-harness`);
 * 2. valida que o repo tem `lib/index.js` buildado e que os symlinks
 *    `node_modules/@deepseek-ai/*` apontam para o MESMO checkout (uma 2.ª cópia
 *    dos singletons derrubaria o plugin — ADR-11);
 * 3. prepara uma raiz de trabalho descartável (padrão: HD externo;
 *    `--work` para reaproveitar; `--keep` para preservar);
 * 4. exporta `DSH_CHECKOUT`, `BTW_E2E_DSH_ROOT`, `BTW_E2E_WORK`,
 *    `BTW_E2E_KEEP` e `BTW_E2E_INSTALL` e roda
 *    `node --test --test-concurrency=1 "test/e2e/headless-*.test.ts"`,
 *    propagando o exit code.
 *
 * IMPORTANTE (pnpm 11): `pnpm run test:e2e -- --dsh-root X` entrega ao script um
 * `--` LITERAL em argv; `util.parseArgs` do Node o trataria como fim das flags
 * e a flag seria ignorada em silêncio. {@link parseE2eArgs} DESCARTA um `--`
 * isolado antes de interpretar (coberto por `test/e2e/headless-docs.test.ts`).
 * Documente sempre `pnpm run test:e2e --dsh-root X` (sem `--`).
 *
 * G2: nada novo no disco interno do Mac — a raiz padrão é
 * `/Volumes/Ext2TB/State/dsh-plugin-btw/runs/…` quando o HD externo existe.
 * G3: nenhum segredo é impresso; o runner não lê chave de API.
 */

import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

import {
  REPO_ROOT,
  assertDevSymlinks,
  die,
  makeWorkDir,
  removeCase,
  validateDshRoot,
} from '../examples/headless/harness.mjs'

/** Flags aceitas pelo runner. */
const FLAG_NAMES = new Set(['--dsh-root', '--work', '--install'])

/** Flags booleanas aceitas pelo runner. */
const BOOLEAN_FLAGS = new Set(['--keep'])

/**
 * Interpreta argv DESCARTANDO elementos `--` isolados (pnpm 11 os repassa ao
 * script), para `['--', '--dsh-root', 'X']` ser idêntico a
 * `['--dsh-root', 'X']`.
 * @param {string[]} argv - `process.argv.slice(2)`.
 * @returns {{ dshRoot: string | undefined, work: string | undefined, install: string | undefined, keep: boolean, help: boolean }} flags.
 */
export function parseE2eArgs(argv) {
  const values = { dshRoot: undefined, work: undefined, install: undefined, keep: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token === '--') continue
    if (token === '--help' || token === '-h') {
      values.help = true
      continue
    }
    if (BOOLEAN_FLAGS.has(token)) {
      values.keep = true
      continue
    }
    if (FLAG_NAMES.has(token)) {
      const value = argv[index + 1]
      if (value === undefined || value === '' || value === '--' || value.startsWith('--')) {
        die(`a flag ${token} exige um valor`, `ex.: pnpm run test:e2e ${token} <valor>`)
      }
      index += 1
      if (token === '--dsh-root') values.dshRoot = value
      else if (token === '--work') values.work = value
      else values.install = value
      continue
    }
    if (token.startsWith('-')) {
      die(
        `argumento desconhecido: ${token}`,
        'use --dsh-root <checkout>, --work <dir>, --install <spec> e --keep (sem `--` antes das flags)',
      )
    }
    die(`argumento posicional inesperado: ${token}`, 'o runner não aceita posicionais; veja o cabeçalho do script')
  }
  return values
}

/** Texto de ajuda. */
function helpText() {
  return [
    'uso: pnpm run test:e2e [--dsh-root <checkout>] [--work <dir>] [--keep] [--install <spec>]',
    '',
    '  --dsh-root <checkout>  checkout buildado do DSH (padrão: $DSH_CHECKOUT, ~/Projects/deepseek-harness,',
    '                         /Volumes/Ext2TB/Projects/deepseek-harness)',
    '  --work <dir>           raiz de trabalho reaproveitável (padrão: /Volumes/Ext2TB/State/dsh-plugin-btw/runs/…)',
    '  --keep                 preserva a raiz de trabalho (evidências de falha)',
    '  --install <spec>       esp. de instalação do E7 (padrão: link:<work>/pkg/package)',
    '',
    'NÃO use `--` antes das flags: o pnpm 11 o repassa e o script o descarta.',
  ].join('\n')
}

/**
 * Retorna `true` quando o módulo é o entrypoint (`node scripts/e2e.mjs`).
 * @returns {boolean}
 */
function isMain() {
  const entry = process.argv[1]
  if (entry === undefined) return false
  return resolve(entry) === fileURLToPath(import.meta.url)
}

/** Executa o runner e devolve o exit code. */
function main() {
  let values
  try {
    values = parseE2eArgs(process.argv.slice(2))
  } catch (error) {
    // `die` lança HarnessEnvironmentError; o main converte em exit 2.
    console.error(error instanceof Error ? error.message : String(error))
    return 2
  }
  if (values.help) {
    console.log(helpText())
    return 0
  }

  let dshRoot
  let createdWork = false
  let work
  try {
    dshRoot = validateDshRoot(values.dshRoot)
    assertDevSymlinks(dshRoot)
    work = values.work ?? process.env.BTW_E2E_WORK
    if (work === undefined || work === '') {
      work = makeWorkDir('headless-e2e')
      createdWork = true
    } else {
      mkdirSync(work, { recursive: true })
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 2
  }

  console.log(`[e2e] DSH_CHECKOUT=${dshRoot}`)
  console.log(`[e2e] work=${work}`)
  console.log(`[e2e] install=${values.install ?? '(padrão link:<work>/pkg/package)'}`)
  console.log('[e2e] keyless: o ambiente de cada filho é filtrado (sem *_API_KEY/TOKEN/SECRET)')

  /** @type {NodeJS.ProcessEnv} */
  const env = {
    ...process.env,
    DSH_CHECKOUT: dshRoot,
    BTW_E2E_DSH_ROOT: dshRoot,
    BTW_E2E_WORK: work,
    BTW_E2E_KEEP: values.keep ? '1' : '0',
  }
  if (values.install !== undefined) env.BTW_E2E_INSTALL = values.install

  let rc = 1
  try {
    const result = spawnSync(
      process.execPath,
      ['--test', '--test-concurrency=1', 'test/e2e/headless-*.test.ts'],
      { cwd: REPO_ROOT, env, stdio: 'inherit' },
    )
    if (result.error !== undefined) {
      console.error(`Erro: não foi possível executar node --test (${String(result.error)}) — Solução: confira o Node >= 24`)
      rc = 4
    } else {
      rc = result.status ?? (result.signal === null ? 1 : 3)
    }
  } finally {
    if (!values.keep) {
      try {
        if (createdWork) removeCase(work, work)
      } catch {
        /* a limpeza nunca muda o veredito do teste */
      }
    } else {
      console.log(`[e2e] work preservado (--keep): ${work}`)
    }
  }
  return rc
}

if (isMain()) {
  process.exitCode = main()
}
