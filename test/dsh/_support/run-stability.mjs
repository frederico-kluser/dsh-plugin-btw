#!/usr/bin/env node
/**
 * `run-stability.mjs` — estabilidade da matriz F5-01 (ROADMAP F5-01, PASSO 6):
 * roda os arquivos `test/dsh/matrix-*.test.ts` N vezes (padrão 3) com
 * `--test-concurrency=1` e compara a LISTA de testes (nome + ok/not ok, sem
 * tempos) entre as execuções.
 *
 * Uso:
 *   DSH_CHECKOUT=<checkout buildado> node test/dsh/_support/run-stability.mjs [--runs N]
 *
 * Saída (uma linha, contrato do ROADMAP):
 *   STABILITY runs=<n> identical=<true|false> tests=<N> failed=<F>
 *
 * Exit codes: 0 tudo verde e listas idênticas · 1 houve falha, listas
 * diferentes ou `DSH_CHECKOUT` ausente/sem build (2 uso inválido).
 *
 * Regras: nenhum `sleep`/rede; os testes escolhem sozinhos o checkout; o script
 * só orquestra processos e compara rótulos.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Raiz do repositório (`test/dsh/_support/run-stability.mjs` → 3 níveis acima). */
const REPO_ROOT = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))))

/** Pasta `test/dsh` (arquivos `matrix-*.test.ts`). */
const DSL_ROOT = join(REPO_ROOT, 'test', 'dsh')

/** Regex do TAP: `ok 1 - nome` / `not ok 1 - nome` (com indentação de subtests). */
const TAP_RESULT = /^\s*(ok|not ok)\s+\d+\s+-\s+(.*?)\s*$/

/** Lê `--runs N` (padrão 3). */
function parseRuns(argv) {
  let runs = 3
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--runs') {
      const value = Number(argv[index + 1])
      if (!Number.isSafeInteger(value) || value <= 0) {
        console.error('Erro: --runs precisa de um inteiro positivo — Solução: --runs 3')
        process.exit(2)
      }
      runs = value
      index += 1
    } else if (arg === '--help' || arg === '-h') {
      console.log('uso: node test/dsh/_support/run-stability.mjs [--runs N]')
      process.exit(0)
    } else {
      console.error(`Erro: argumento desconhecido "${arg}" — Solução: use --runs N`)
      process.exit(2)
    }
  }
  return runs
}

/** Arquivos da matriz (nomes ordenados). */
function matrixFiles() {
  return readdirSync(DSL_ROOT)
    .filter(name => name.startsWith('matrix-') && name.endsWith('.test.ts'))
    .sort()
    .map(name => join('test', 'dsh', name))
}

/** Extrai a lista `{ name, ok }` de uma saída TAP. */
function parseTap(output) {
  const results = []
  for (const line of output.split(/\r?\n/)) {
    const match = TAP_RESULT.exec(line)
    if (match === null) continue
    // `# SKIP`/`# TODO` também aparecem como `ok`/`not ok`; o nome fica limpo.
    const name = (match[2] ?? '').replace(/\s+#\s+(SKIP|TODO).*$/i, '')
    results.push({ name, ok: match[1] === 'ok' })
  }
  return results
}

/** Roda a matriz UMA vez e devolve `{ results, status }`. */
function runOnce(files) {
  const args = [
    '--test',
    '--test-concurrency=1',
    '--test-timeout=120000',
    '--test-reporter=tap',
    ...files,
  ]
  const startedAt = Date.now()
  const execution = spawnSync(process.execPath, args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: process.env,
  })
  const elapsedMs = Date.now() - startedAt
  const output = `${execution.stdout ?? ''}${execution.stderr ?? ''}`
  return { results: parseTap(output), status: execution.status, elapsedMs }
}

/** `true` quando as listas de testes (nome + resultado) são idênticas. */
function identical(lists) {
  const first = JSON.stringify(lists[0])
  return lists.every(list => JSON.stringify(list) === first)
}

function main() {
  const runs = parseRuns(process.argv.slice(2))
  if (process.env['DSH_CHECKOUT'] === undefined || !existsSync(join(process.env['DSH_CHECKOUT'], 'package.json'))) {
    console.error(
      'Erro: DSH_CHECKOUT ausente/sem checkout buildado — Solução: exporte '
      + 'DSH_CHECKOUT=<checkout buildado> antes de rodar a estabilidade',
    )
    process.exit(1)
  }
  const files = matrixFiles()
  if (files.length === 0) {
    console.error('Erro: nenhum test/dsh/matrix-*.test.ts encontrado — Solução: reaproveite a matriz F5-01')
    process.exit(1)
  }

  const lists = []
  let failed = 0
  let status = 0
  for (let run = 1; run <= runs; run += 1) {
    const execution = runOnce(files)
    if (execution.results.length === 0) {
      console.error(`Erro: execução ${run} não produziu linhas TAP — Solução: rode node --test manualmente`)
      status = 1
    }
    const notOk = execution.results.filter(entry => !entry.ok)
    failed = Math.max(failed, notOk.length)
    if (execution.status !== 0 || notOk.length > 0) status = 1
    lists.push(execution.results)
    console.error(`[stability] run=${run}/${runs} rc=${String(execution.status)} tests=${execution.results.length} failed=${notOk.length} elapsedMs=${execution.elapsedMs}`)
  }

  const same = identical(lists)
  const tests = lists[0].length
  if (!same) status = 1
  console.log(`STABILITY runs=${runs} identical=${String(same)} tests=${tests} failed=${failed}`)
  process.exit(status)
}

main()
