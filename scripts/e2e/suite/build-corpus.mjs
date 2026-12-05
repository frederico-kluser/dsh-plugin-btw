#!/usr/bin/env node
/**
 * scripts/e2e/suite/build-corpus.mjs — mescla o corpus de segurança da F5-04.
 *
 * Lê `test/fixtures/security/{xss,markdown-images}.json` e imprime UM array
 * JSON com as entradas dos dois arquivos (ids ÚNICOS; a ordem é a das fixtures).
 * O runner grava o resultado em `<RUNS_ROOT>/corpus.json` (0600) e o passa ao
 * servidor por `BTW_E2E_PAYLOADS`; o mock lê o arquivo NO MOMENTO de cada
 * pedido (fase `xss-corpus`) e o relatório prova cobertura por id.
 *
 *   node scripts/e2e/suite/build-corpus.mjs > corpus.json
 *
 * Erros vão para o stderr (stdout é só o JSON).
 *
 * @module suite/build-corpus
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Raiz do repositório (`scripts/e2e/suite/build-corpus.mjs` → três níveis). */
const REPO_ROOT = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))))

/** Arquivos de fixture mesclados, na ordem em que entram no corpus. */
export const CORPUS_FILES = ['xss.json', 'markdown-images.json']

/**
 * Valida e mescla listas de payloads; ids duplicados são erro (o relatório e o
 * oráculo são por id — duplicata tornaria a cobertura ambígua).
 * @param {{ name: string, entries: unknown }[]} lists - fixtures lidas.
 * @returns {{ id: string, md: string, [key: string]: unknown }[]} o corpus mesclado.
 * @throws {Error} entrada sem `id`/`md` ou id repetido (formato do projeto).
 */
export function mergeCorpora(lists) {
  /** @type {Set<string>} */
  const seen = new Set()
  /** @type {{ id: string, md: string, [key: string]: unknown }[]} */
  const merged = []
  for (const { name, entries } of lists) {
    if (!Array.isArray(entries)) {
      throw new Error(`Erro: ${name} não é um array de payloads — Solução: confira o fixture em test/fixtures/security/`)
    }
    for (const entry of entries) {
      if (entry === null || typeof entry !== 'object'
        || typeof entry.id !== 'string' || entry.id === ''
        || typeof entry.md !== 'string') {
        throw new Error(`Erro: entrada inválida em ${name} (id/md obrigatórios) — Solução: corrija o fixture de segurança`)
      }
      if (seen.has(entry.id)) {
        throw new Error(`Erro: id duplicado no corpus: ${entry.id} — Solução: renomeie um dos payloads`)
      }
      seen.add(entry.id)
      merged.push(entry)
    }
  }
  if (merged.length === 0) throw new Error('Erro: corpus vazio — Solução: confira test/fixtures/security/')
  return merged
}

/**
 * Monta o corpus a partir das fixtures do repositório.
 * @param {string} [root] - raiz do repo (testes usam uma cópia sintética).
 * @returns {{ id: string, md: string, [key: string]: unknown }[]} o corpus.
 */
export function buildCorpus(root = REPO_ROOT) {
  return mergeCorpora(CORPUS_FILES.map((name) => ({
    name,
    entries: JSON.parse(readFileSync(join(root, 'test', 'fixtures', 'security', name), 'utf8')),
  })))
}

/**
 * CLI: imprime o corpus JSON no stdout.
 * @returns {void}
 */
function main() {
  try {
    process.stdout.write(`${JSON.stringify(buildCorpus(), null, 2)}\n`)
  } catch (error) {
    console.error(String(error?.message ?? error))
    process.exit(1)
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main()
